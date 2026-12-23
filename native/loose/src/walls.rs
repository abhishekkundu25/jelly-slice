//! The jelly and the table that liquid runs along.

use crate::lane::{V, sqrt};
use crate::world::*;

/// How round the edges of cuts are for liquid.
const EDGE: f32 = 0.08;
/// Liquid sinks this deep into an open pocket before it joins the level there.
const SINK: f32 = 0.2 * GAP;
/// Places come back from TypeScript with an error by rounding, when it counts in other units.
const SAME: f32 = 1e-5;
/// The most a wall moves in a second.
const FASTEST: f32 = 20.0;
/// No grid has more points along one axis.
pub const GRID: usize = 48;

/// One piece of jelly. The same order as in src/liquid/loose.ts.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Solid {
    pub place: [f32; 3],
    /// No part of it is farther from its place.
    pub reach: f32,
    /// To its shape at rest: middle + back * (p - place).
    pub back: [f32; 9],
    pub middle: [f32; 3],
    /// Its speed at a place: drift + turning * (p - place).
    pub turning: [f32; 9],
    pub drift: [f32; 3],
    pub mould: f32,
    /// 0 for a hollow pocket, 1 for one that takes liquid in, 2 for none that is open.
    pub takes: f32,
    /// Its cuts among `World::sides`.
    pub first_side: f32,
    pub side_count: f32,
    /// The same as in the last step if it is the same piece and has not changed.
    pub key: f32,
    /// How far any part of it was put at most between the steps.
    pub jump: f32,
}

/// The shape of a jelly: the distance to its surface on a grid, and the ellipsoids of its pocket.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Mould {
    pub low: [f32; 3],
    pub cell: f32,
    pub size: [f32; 3],
    pub blob_count: f32,
    /// Of each: middle, radii and the radius of the ring.
    pub blobs: [[f32; 7]; 3],
    /// In steps of 1/32000.
    pub grid: [i16; GRID * GRID * GRID],
}
const STEP: f32 = 1.0 / 32000.0;

#[inline(always)]
fn times(m: &[f32; 9], v: V) -> V {
    let (x, y, z) = (v.x(), v.y(), v.z());
    V::new(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z)
}
#[inline(always)]
fn times_turned(m: &[f32; 9], v: V) -> V {
    let (x, y, z) = (v.x(), v.y(), v.z());
    V::new(m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z)
}
#[inline(always)]
fn vector(a: &[f32; 3]) -> V {
    V::new(a[0], a[1], a[2])
}

/// Distance and its slope.
type Field = (f32, V);

/// The larger of two distances, with a round edge where they are alike.
#[inline(always)]
fn both(a: Field, b: Field) -> Field {
    let (high, low) = if a.0 > b.0 { (a, b) } else { (b, a) };
    let h = (1.0 - (high.0 - low.0) / EDGE).max(0.0);
    (high.0 + 0.25 * EDGE * h * h, high.1 * (1.0 - 0.5 * h) + low.1 * (0.5 * h))
}

impl Mould {
    /// Outside the grid, the distance to it is added.
    fn outer(&self, p: V) -> Field {
        let q = [p.x(), p.y(), p.z()];
        let mut cell = [0usize; 3];
        let mut part = [0f32; 3];
        let mut out = [0f32; 3];
        for k in 0..3 {
            let u = (q[k] - self.low[k]) / self.cell;
            let inside = u.max(0.0).min(self.size[k] - 1.001);
            cell[k] = inside as usize;
            part[k] = inside - cell[k] as f32;
            out[k] = (u - inside) * self.cell;
        }
        let nx = self.size[0] as usize;
        let nxy = nx * self.size[1] as usize;
        let c = cell[0] + nx * cell[1] + nxy * cell[2];
        let at = |d: usize| unsafe { *self.grid.get_unchecked((c + d).min(GRID * GRID * GRID - 1)) as f32 * STEP };
        let [fx, fy, fz] = part;
        let (a, b, d, e) = (at(0), at(1), at(nx), at(nx + 1));
        let (f, g, h, i) = (at(nxy), at(nxy + 1), at(nxy + nx), at(nxy + nx + 1));
        let mix = |p: f32, q: f32, t: f32| p + (q - p) * t;
        let (low0, high0, low1, high1) = (mix(a, b, fx), mix(d, e, fx), mix(f, g, fx), mix(h, i, fx));
        let (near, far) = (mix(low0, high0, fy), mix(low1, high1, fy));
        let gx = mix(mix(b - a, e - d, fy), mix(g - f, i - h, fy), fz);
        let gy = mix(high0 - low0, high1 - low1, fz);
        let slope = V::new(gx, gy, far - near) * (1.0 / self.cell);
        let beyond = vector(&out).length();
        (mix(near, far, fz) + beyond, if beyond > 1e-5 { vector(&out) * (1.0 / beyond) } else { slope })
    }

    /// The same as `coreField` in src/geometry/core.ts.
    pub fn core_at(&self, p: V) -> f32 {
        const MELT: f32 = 0.1;
        let mut d = f32::MAX;
        for [ax, ay, az, rx, ry, rz, major] in &self.blobs[..self.blob_count as usize] {
            let (mut x, y, mut z) = (p.x() - ax, (p.y() - ay) / ry, p.z() - az);
            if *major > 0.0 {
                (x, z) = (sqrt(x * x + z * z) - major, 0.0);
            }
            x /= rx;
            z /= rz;
            let k0 = sqrt(x * x + y * y + z * z + 1e-6);
            let k1 = sqrt(x * x / (rx * rx) + y * y / (ry * ry) + z * z / (rz * rz) + 1e-6);
            let one = k0 * (k0 - 1.0) / k1;
            let h = (1.0 - (d - one).abs() / MELT).max(0.0);
            d = if d == f32::MAX { one } else { d.min(one) - 0.25 * MELT * h * h };
        }
        d
    }

    fn core(&self, p: V) -> Field {
        const E: f32 = 0.01;
        let d = self.core_at(p);
        let slope = |x: f32, y: f32, z: f32| (self.core_at(p + V::new(x, y, z)) - d) / E;
        (d, V::new(slope(E, 0.0, 0.0), slope(0.0, E, 0.0), slope(0.0, 0.0, E)))
    }
}

impl Solid {
    #[inline(always)]
    pub fn speed_at(&self, p: V) -> V {
        let v = vector(&self.drift) + times(&self.turning, p - vector(&self.place));
        let fast = v.length();
        if fast > FASTEST { v * (FASTEST / fast) } else { v }
    }

    /// No part of it is faster.
    fn fastest(&self) -> f32 {
        let turning = self.turning.iter().fold(0.0, |sum, a| sum + a * a);
        vector(&self.drift).length() + sqrt(turning) * self.reach
    }

    /// How far the wall of the piece next to a place in the world is, its normal, and whether it is the wall of the pocket.
    /// `Err` where the pocket takes liquid in.
    fn look(&self, moulds: &[Mould], sides: &[V], p: V) -> Result<(f32, V, bool), ()> {
        let rest = vector(&self.middle) + times(&self.back, p - vector(&self.place));
        let mould = &moulds[self.mould as usize];
        let mut field = mould.outer(rest);
        let mut pocket = false;
        let mut cut = f32::MIN;
        let first = self.first_side as usize;
        for side in &sides[first..first + self.side_count as usize] {
            let one = (side.dot(rest) - side.w(), *side);
            cut = cut.max(one.0);
            field = both(field, one);
        }
        // Only what is in the jelly can be in its pocket.
        if field.0 < 2.0 * GAP && self.takes < 2.0 {
            if self.takes != 0.0 {
                let open = cut >= field.0 - EDGE && times_turned(&self.back, field.1).y() > 0.5;
                if (field.0 < -SINK || open) && mould.core_at(rest) < 0.0 {
                    return Err(());
                }
            } else {
                let (d, slope) = mould.core(rest);
                pocket = -d > field.0;
                field = both(field, (-d, -slope));
            }
        }
        let slope = times_turned(&self.back, field.1);
        let steep = slope.length().max(0.2);
        Ok((field.0 / steep, slope * (1.0 / steep), pocket))
    }
}

/// Takes the walls of the last step along with their pieces. Those of a particle that has none, or that somebody else has
/// moved, have to be looked up again. Where many stand still on a jelly, or move with it, that is most of the work.
#[inline(never)]
pub fn keep(w: &mut World, dt: f32) {
    let (keys, count) = (w.keys, w.key_count);
    w.key_count = w.solid_count;
    w.stir = 0.0;
    let (mut news, mut jump) = (false, 0f32);
    for s in 0..w.solid_count {
        let key = w.solids[s].key;
        news |= !keys[..count].contains(&key);
        w.keys[s] = key;
        w.stir = w.stir.max(w.solids[s].fastest());
        jump = jump.max(w.solids[s].jump);
    }
    let mut now = [NOBODY; MOST_SOLIDS];
    for s in 0..count {
        now[s] = w.keys[..w.solid_count].iter().position(|key| *key == keys[s]).map_or(NOBODY, |s| s as u8);
    }
    for i in 0..w.count {
        let x = V::new(w.place[3 * i], w.place[3 * i + 1], w.place[3 * i + 2]);
        let was = w.x[i];
        w.x[i] = x;
        if news || w.free[i].any_below() || (x - was).length() > SAME {
            w.free[i] = LOST;
            continue;
        }
        w.free[i] -= V::new(0.0, 0.0, jump);
        for k in 0..2 {
            let whose = w.whose[i][k];
            if whose == NOBODY {
                continue;
            }
            let s = now[whose as usize];
            if s == NOBODY || w.solids[s as usize].jump > 0.0 {
                w.free[i] = LOST;
                break;
            }
            let solid = &w.solids[s as usize];
            let Wall { plane, speed } = &mut w.walls[i][k];
            *speed = solid.speed_at(x);
            w.whose[i][k] = s;
            let n = with(*plane, 0.0);
            if n.dot(n) > 0.0 {
                let turned = n - times_turned(&solid.turning, n) * dt;
                let turned = turned * (1.0 / turned.length());
                *plane = with(turned, turned.dot(x) - (n.dot(x) - plane.w()));
            }
        }
    }
}

/// Looks up the walls next to a particle, for a moment `left` seconds before the pieces are where they are now.
/// Returns the piece that takes it in, if one does.
#[inline(never)]
pub fn look_around(w: &mut World, i: usize, left: f32) -> Option<usize> {
    let x = w.x[i];
    const NONE: Wall = Wall { plane: V::ZERO, speed: V::ZERO };
    let mut near = [(f32::MAX, NONE, NOBODY); 2];
    let mut others = f32::MAX;
    let mut coats = false;
    for s in 0..w.solid_count {
        let solid = &w.solids[s];
        let speed = solid.speed_at(x);
        let here = x + speed * left;
        let away = (here - vector(&solid.place)).length() - solid.reach;
        let (d, plane, pocket) = if away > REACH {
            (away, V::ZERO, true)
        } else {
            let Ok((d, normal, pocket)) = solid.look(&w.moulds, &w.sides, here) else { return Some(s) };
            (d, if d > REACH { V::ZERO } else { with(normal, normal.dot(x) - d) }, pocket || d > REACH)
        };
        if d >= near[1].0 {
            others = others.min(d);
            continue;
        }
        others = others.min(near[1].0);
        near[1] = (d, Wall { plane, speed }, s as u8);
        if d < near[0].0 {
            near.swap(0, 1);
            coats = !pocket;
        }
    }
    // On a curved wall the plane is good only for a short way. With twice as much, liquid in a cup never quite rests.
    let room = |d: f32| if d > REACH { d - REACH } else { 0.25 * GAP };
    w.coats[i] = coats;
    w.free[i] = V::new(room(near[0].0), room(near[1].0), others - REACH);
    w.walls[i][0] = near[0].1;
    w.walls[i][1] = near[1].1;
    w.whose[i] = [near[0].2, near[1].2];
    None
}

/// Fills the fourth lane.
#[inline(always)]
pub fn with(v: V, w: f32) -> V {
    V(core::arch::wasm32::f32x4_replace_lane::<3>(v.0, w))
}
