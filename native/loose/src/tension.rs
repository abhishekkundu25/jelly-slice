//! Surface tension of large drops. The pull between neighbours has to be weak, or they would lock into a crystal that
//! keeps any shape, and a weak pull rounds off only small ones. So the surface is also found on a coarse grid, as the
//! area of the edge of the liquid there, and everything is moved the way that makes the area smaller.

use crate::lane::{V, sqrt};
use crate::world::*;

pub const CELL: f32 = 1.7 * GAP;
/// The grid goes around: a place outside it is on the other side. It is wider than any picture that liquid flies through.
const WIDE: usize = 128;
const N: usize = 64;
const MASK_X: i32 = WIDE as i32 - 1;
const MASK: i32 = N as i32 - 1;
const ALL: usize = WIDE * N * N;
/// Slopes of the filling that are only due to single particles do not count.
const NOISE: f32 = 0.02 / CELL;

pub struct Grid {
    filling: [f32; ALL],
    /// Of the cell above each node: the direction in which the filling grows.
    slope: [V; ALL],
    done: [bool; ALL],
    push: [f32; ALL],
    touched: [u32; ALL],
}
static mut GRID: Grid = unsafe { core::mem::zeroed() };

#[inline(always)]
fn at(x: i32, y: i32, z: i32) -> usize {
    ((x & MASK_X) + ((y & MASK) << 7) + ((z & MASK) << 13)) as usize
}

/// First node of a particle, and its weights along one axis with their slopes.
#[inline(always)]
fn weights(x: f32) -> (i32, [f32; 3], [f32; 3]) {
    let u = x / CELL + 1024.0;
    let first = (u - 0.5) as i32;
    let f = u - first as f32;
    ((first - 1024), [0.5 * (1.5 - f) * (1.5 - f), 0.75 - (f - 1.0) * (f - 1.0), 0.5 * (f - 0.5) * (f - 0.5)],
        [(f - 1.5) / CELL, -2.0 * (f - 1.0) / CELL, (f - 0.5) / CELL])
}

/// Finds the acceleration of each particle for a tension of 1.
#[inline(never)]
pub fn find(w: &mut World) {
    let g = unsafe { &mut *core::ptr::addr_of_mut!(GRID) };
    let mut count = 0;
    for i in 0..w.count {
        let p = w.x[i];
        let (x, y, z) = (p.x(), p.y(), p.z());
        let ((ix, a, _), (iy, b, _), (iz, c, _)) = (weights(x), weights(y), weights(z));
        let much = w.mass[i] * VOLUME / (CELL * CELL * CELL);
        for k in 0..3 {
            for j in 0..3 {
                for l in 0..3 {
                    let n = at(ix + l as i32, iy + j as i32, iz + k as i32);
                    if g.filling[n] == 0.0 {
                        g.touched[count] = n as u32;
                        count += 1;
                    }
                    g.filling[n] += much * a[l] * b[j] * c[k] + 1e-20;
                }
            }
        }
    }
    let near = |n: usize, x: i32, y: i32, z: i32| {
        let n = n as i32;
        at((n & MASK_X) + x, (n >> 7 & MASK) + y, (n >> 13) + z)
    };
    for t in 0..count {
        let n = g.touched[t] as usize;
        for c in 0..8 {
            let (x, y, z) = (c & 1, c >> 1 & 1, c >> 2);
            let cell = near(n, -x, -y, -z);
            if !g.done[cell] {
                g.done[cell] = true;
                let f = |x, y, z| g.filling[near(cell, x, y, z)];
                let v: [f32; 8] = core::array::from_fn(|c| f(c as i32 & 1, c as i32 >> 1 & 1, c as i32 >> 2));
                let scale = 0.25 / CELL;
                let gx = (v[1] - v[0] + v[3] - v[2] + v[5] - v[4] + v[7] - v[6]) * scale;
                let gy = (v[2] - v[0] + v[3] - v[1] + v[6] - v[4] + v[7] - v[5]) * scale;
                let gz = (v[4] - v[0] + v[5] - v[1] + v[6] - v[2] + v[7] - v[3]) * scale;
                g.slope[cell] = V::new(gx, gy, gz) * (1.0 / sqrt(gx * gx + gy * gy + gz * gz + NOISE * NOISE));
            }
            let side = |s: i32| if s == 1 { 0.25 / CELL } else { -0.25 / CELL };
            g.push[n] += g.slope[cell].dot(V::new(side(x), side(y), side(z)));
        }
    }
    let (mut all, mut mass) = (V::ZERO, 0.0);
    for i in 0..w.count {
        let p = w.x[i];
        let (x, y, z) = (p.x(), p.y(), p.z());
        let ((ix, a, da), (iy, b, db), (iz, c, dc)) = (weights(x), weights(y), weights(z));
        let mut sum = V::ZERO;
        for k in 0..3 {
            for j in 0..3 {
                for l in 0..3 {
                    let p = g.push[at(ix + l as i32, iy + j as i32, iz + k as i32)];
                    sum -= V::new(da[l] * b[j] * c[k], a[l] * db[j] * c[k], a[l] * b[j] * dc[k]) * p;
                }
            }
        }
        w.round[i] = sum;
        all += sum * w.mass[i];
        mass += w.mass[i];
    }
    // The steps of the grid leave a small push on the whole, which must not make a drop drift.
    for i in 0..w.count {
        w.round[i] -= all * (1.0 / mass);
    }
    for t in 0..count {
        let n = g.touched[t] as usize;
        g.filling[n] = 0.0;
        g.push[n] = 0.0;
        for c in 0..8 {
            g.done[near(n, -(c & 1), -(c >> 1 & 1), -(c >> 2))] = false;
        }
    }
}
