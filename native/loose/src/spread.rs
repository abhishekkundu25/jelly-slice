//! How full of liquid the corners of a grid are, for the picture of an open pocket. See src/liquid/inside.ts.

use crate::lane::V;
use crate::world::*;
use core::arch::wasm32::*;

/// The most corners of a grid.
pub const MOST_CORNERS: usize = 28 * 28 * 28;

/// What TypeScript writes down: rows that turn a place in the world into one on the grid, in cells, then the corners
/// along each axis, how many cells a particle reaches, and what its volume counts.
#[repr(C)]
pub struct Form {
    pub to: [[f32; 4]; 3],
    pub size: [f32; 3],
    pub wide: f32,
    pub much: f32,
}

/// Adds up `much * volume * (1 - r²)³` of all particles at each corner. A particle reaches less than two cells, so four
/// corners in a row are all that it can touch there.
pub fn spread(w: &mut World) {
    let Form { to, size, wide, much } = &w.form;
    let [nx, ny, nz] = size.map(|a| a as usize);
    w.shares[..nx * ny * nz].fill(0.0);
    let last = f32x4(size[0] - 1.0, size[1] - 1.0, size[2] - 1.0, 0.0);
    let steps = f32x4(0.0, 1.0, 2.0, 3.0);
    let (one, scale) = (f32x4_splat(1.0), 1.0 / (wide * wide));
    for i in 0..w.count {
        let at = V::new(w.place[3 * i], w.place[3 * i + 1], w.place[3 * i + 2]);
        let p = to.map(|[a, b, c, d]| V::new(a, b, c).dot(at) + d);
        let p = V::new(p[0], p[1], p[2]);
        let reach = f32x4_splat(*wide);
        let low = V(f32x4_max(f32x4_ceil(f32x4_sub(p.0, reach)), f32x4_splat(0.0)));
        let high = V(f32x4_min(f32x4_floor(f32x4_add(p.0, reach)), last));
        if low.x() > high.x() || low.y() > high.y() || low.z() > high.z() {
            continue;
        }
        let along = f32x4_add(f32x4_splat(low.x()), steps);
        let off = f32x4_sub(along, f32x4_splat(p.x()));
        // What is beyond the end of the row would count at the beginning of the next.
        let left = v128_and(f32x4_sub(one, f32x4_mul(f32x4_mul(off, off), f32x4_splat(scale))), f32x4_le(along, f32x4_splat(high.x())));
        let part = f32x4_splat(much * w.volume[i]);
        for r in low.z() as usize..=high.z() as usize {
            for q in low.y() as usize..=high.y() as usize {
                let (y, z) = (q as f32 - p.y(), r as f32 - p.z());
                let near = f32x4_pmax(f32x4_splat(0.0), f32x4_sub(left, f32x4_splat((y * y + z * z) * scale)));
                let add = f32x4_mul(part, f32x4_mul(near, f32x4_mul(near, near)));
                let n = low.x() as usize + nx * (q + ny * r);
                unsafe {
                    let to = w.shares.as_mut_ptr().add(n) as *mut v128;
                    v128_store(to, f32x4_add(v128_load(to), add));
                }
            }
        }
    }
}
