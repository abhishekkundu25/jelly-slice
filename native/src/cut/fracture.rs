//! The cut surface: a height field over a plane, in world space.

use crate::lane::V;
use crate::number::{Vector, dot, hypot2, minus, sin};
use core::arch::wasm32::*;

/// Written by `fractureOf` in src/geometry/cut.ts, with what needs functions that every engine rounds in its own way.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Fracture {
    pub origin: Vector,
    pub normal: Vector,
    pub tangent_u: Vector,
    pub tangent_v: Vector,
    /// Height of the relief, or 0 for a plane.
    amplitude: f64,
    /// The height is never beyond this.
    pub reach: f64,
    /// Where the ribs spread from.
    focus: [f64; 2],
    /// The cosine and sine of 256 directions.
    directions: *const [f64; 2],
    seed: i32,
}

fn to_int(x: f64) -> i32 {
    x as i64 as i32
}

/// Repeatable integers from 0 to 255 for the four corners of a square whose first corner is (i, j).
#[inline(always)]
fn hash(i: i32, j: i32, seed: i32) -> [usize; 4] {
    const I: i32 = 374761393;
    const J: i32 = 668265263;
    let first = i.wrapping_mul(I).wrapping_add(j.wrapping_mul(J)).wrapping_add(seed.wrapping_mul(1274126177));
    let h = i32x4_add(i32x4_splat(first), i32x4(0, I, J, I.wrapping_add(J)));
    let h = i32x4_mul(v128_xor(h, u32x4_shr(h, 13)), i32x4_splat(1103515245));
    let h = i32x4_mul(v128_xor(h, u32x4_shr(h, 16)), i32x4_splat(2246822519u32 as i32));
    let h = v128_and(v128_xor(h, u32x4_shr(h, 15)), i32x4_splat(255));
    [i32x4_extract_lane::<0>(h), i32x4_extract_lane::<1>(h), i32x4_extract_lane::<2>(h), i32x4_extract_lane::<3>(h)].map(|h| h as usize)
}

impl Fracture {
    pub fn shifted(&self, shift: f64) -> Fracture {
        let mut moved = *self;
        for k in 0..3 {
            moved.origin[k] = self.origin[k] + shift * self.normal[k];
        }
        moved
    }

    /// Broad scoops, faint arcs that spread from a point outside like the ribs of a shell, and grain.
    pub fn height(&self, u: f64, v: f64) -> f64 {
        if self.amplitude == 0.0 {
            return 0.0;
        }
        let noise = |x: [f64; 2], y: [f64; 2], layers: [i32; 2]| self.noise(x, y, layers.map(|layer| self.seed.wrapping_add(layer)));
        let [one, two] = noise([u * 2.3; 2], [v * 2.3; 2], [11, 12]);
        let warp_u = u + 0.12 * one;
        let warp_v = v + 0.12 * two;
        let [scoops, lumps] = noise([warp_u * 1.5, warp_u * 3.7], [warp_v * 1.5, warp_v * 3.7], [13, 14]);
        let [mask, grain] = noise([u * 1.9, warp_u * 8.5], [v * 1.9, warp_v * 8.5], [15, 16]);
        let distance = hypot2(warp_u - self.focus[0], warp_v - self.focus[1]);
        let presence = 0.5 + 0.5 * mask;
        let ribs = sin(distance * 30.0 + 2.5 * lumps) * presence;
        self.amplitude * (0.9 * scoops + 0.3 * lumps + 0.1 * ribs + 0.12 * grain)
    }

    /// Two values of smooth noise at once.
    #[inline(always)]
    fn noise(&self, x: [f64; 2], y: [f64; 2], seed: [i32; 2]) -> [f64; 2] {
        let one = V::splat(1.0);
        let (x, y) = (V::new(x[0], x[1]), V::new(y[0], y[1]));
        let (low_x, low_y) = (V(f64x2_floor(x.0)), V(f64x2_floor(y.0)));
        let corners = [
            hash(to_int(low_x.first()), to_int(low_y.first()), seed[0]),
            hash(to_int(low_x.second()), to_int(low_y.second()), seed[1]),
        ];
        let (fx, fy) = (x - low_x, y - low_y);
        let slope = |corner: usize, x: V, y: V| {
            let [p, q] = [0, 1].map(|i| unsafe { v128_load(self.directions.add(corners[i][corner]) as *const v128) });
            V(i64x2_shuffle::<0, 2>(p, q)) * x + V(i64x2_shuffle::<1, 3>(p, q)) * y
        };
        let ease = |f: V| f * f * f * (f * (V::splat(6.0) * f - V::splat(15.0)) + V::splat(10.0));
        let (sx, sy) = (ease(fx), ease(fy));
        let low = slope(0, fx, fy) * (one - sx) + slope(1, fx - one, fy) * sx;
        let high = slope(2, fx, fy - one) * (one - sx) + slope(3, fx - one, fy - one) * sx;
        let out = V::splat(1.4) * (low * (one - sy) + high * sy);
        [out.first(), out.second()]
    }

    #[inline(always)]
    pub fn above_plane(&self, world: Vector) -> f64 {
        dot(minus(world, self.origin), self.normal)
    }

    #[inline(always)]
    pub fn signed_distance(&self, world: Vector) -> f64 {
        let plain = self.above_plane(world);
        if self.reach == 0.0 || plain.abs() > self.reach + 0.1 {
            return plain;
        }
        let from = minus(world, self.origin);
        plain - self.height(dot(from, self.tangent_u), dot(from, self.tangent_v))
    }

    /// The signed distance, or plus or minus infinity for points that are farther than `margin` beyond the relief.
    #[inline(always)]
    pub fn rough_distance(&self, world: Vector, margin: f64) -> f64 {
        let plain = self.above_plane(world);
        if self.reach > 0.0 && plain.abs() > self.reach + margin { plain * f64::INFINITY } else { self.signed_distance(world) }
    }

    /// The normal at a point of the fracture, not of unit length, towards the positive side.
    pub fn normal_at(&self, world: Vector) -> Vector {
        const STEP: f64 = 2e-3;
        let (mut slope_u, mut slope_v) = (0.0, 0.0);
        if self.reach > 0.0 {
            let from = minus(world, self.origin);
            let (u, v) = (dot(from, self.tangent_u), dot(from, self.tangent_v));
            let here = self.height(u, v);
            slope_u = (self.height(u + STEP, v) - here) / STEP;
            slope_v = (self.height(u, v + STEP) - here) / STEP;
        }
        core::array::from_fn(|k| self.normal[k] - slope_u * self.tangent_u[k] - slope_v * self.tangent_v[k])
    }
}
