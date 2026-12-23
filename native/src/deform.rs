//! The visible surface from the nodes, as `deformSurface` in bench/reference/deform.ts does it, but in single
//! precision from the frames on. This is the one place that is not exact to the last bit: the solver never
//! reads the surface.

use crate::lane::V;
use core::arch::wasm32::*;

/// Per node: x, y and z of the position and of the three columns of the averaged gradient.
type Frame = [f32; 12];

/// The nodes that the gradient at a node is taken from: forward and backward along each axis, or the node itself.
#[repr(C)]
pub struct Around {
    pub node: [[u32; 2]; 3],
    /// 1 with one neighbour along the axis, 0.5 with two.
    pub share: [f32; 3],
    unused: u32,
}

#[inline(always)]
unsafe fn load(from: *const f32) -> (V, V) {
    unsafe { (V(f64x2_promote_low_f32x4(v128_load64_zero(from as *const u64))), V(f64x2_promote_low_f32x4(v128_load32_zero(from.add(2) as *const u32)))) }
}

pub unsafe fn frames(around: &[Around], position: *const f32, cell_size: f64, out: *mut Frame) {
    unsafe {
        let size = V::splat(cell_size);
        for (n, a) in around.iter().enumerate() {
            let to = out.add(n) as *mut f32;
            let (xy, z) = load(position.add(3 * n));
            let column = |axis: usize| {
                let [next, last] = a.node[axis];
                let (nxy, nz) = load(position.add(3 * next as usize));
                let (lxy, lz) = load(position.add(3 * last as usize));
                let share = V::splat(a.share[axis] as f64);
                (((nxy - xy) / size + (xy - lxy) / size) * share, ((nz - z) / size + (z - lz) / size) * share)
            };
            let ((axy, az), (bxy, bz), (cxy, cz)) = (column(0), column(1), column(2));
            let single = |a: V, b: V| i64x2_shuffle::<0, 2>(f32x4_demote_f64x2_zero(a.0), f32x4_demote_f64x2_zero(b.0));
            let store = |at: usize, v: v128| v128_store(to.add(at) as *mut v128, v);
            store(0, single(xy, z.firsts(axy)));
            store(4, single(axy.seconds(az.firsts(az)), bxy));
            store(8, single(bz.firsts(cxy), cxy.seconds(cz.firsts(cz))));
        }
    }
}

/// Position and columns at a surface point, blended from the corners of its cell.
#[inline(always)]
unsafe fn sample(frames: *const Frame, corners: &[u32; 8], uvw: *const f32) -> [v128; 3] {
    unsafe {
        let one = f32x4_splat(1.0);
        let uv = v128_load64_zero(uvw as *const u64);
        let w = v128_load32_splat(uvw.add(2) as *const u32);
        let rest = f32x4_sub(one, uv);
        // (1 - u, u, 1 - u, u) and (1 - v, 1 - v, v, v)
        let us = i32x4_shuffle::<0, 4, 0, 4>(rest, uv);
        let vs = i32x4_shuffle::<1, 1, 5, 5>(rest, uv);
        let level = f32x4_mul(us, vs);
        let near = f32x4_mul(level, f32x4_sub(one, w));
        let far = f32x4_mul(level, w);
        let mut sum = [f32x4_splat(0.0); 3];
        macro_rules! add {
            ($k:literal, $of:expr, $lane:literal) => {
                let weight = i32x4_shuffle::<$lane, $lane, $lane, $lane>($of, $of);
                let f = frames.add(corners[$k] as usize) as *const v128;
                for i in 0..3 {
                    sum[i] = f32x4_add(sum[i], f32x4_mul(weight, v128_load(f.add(i))));
                }
            };
        }
        add!(0, near, 0);
        add!(1, near, 1);
        add!(2, near, 2);
        add!(3, near, 3);
        add!(4, far, 0);
        add!(5, far, 1);
        add!(6, far, 2);
        add!(7, far, 3);
        sum
    }
}

/// Turns four rows into four columns.
#[inline(always)]
fn transpose(r: [v128; 4]) -> [v128; 4] {
    let (a, b) = (i32x4_shuffle::<0, 4, 1, 5>(r[0], r[1]), i32x4_shuffle::<2, 6, 3, 7>(r[0], r[1]));
    let (c, d) = (i32x4_shuffle::<0, 4, 1, 5>(r[2], r[3]), i32x4_shuffle::<2, 6, 3, 7>(r[2], r[3]));
    [i64x2_shuffle::<0, 2>(a, c), i64x2_shuffle::<1, 3>(a, c), i64x2_shuffle::<0, 2>(b, d), i64x2_shuffle::<1, 3>(b, d)]
}

pub struct Skin {
    pub cells: *const [u32; 8],
    pub cell: *const u32,
    pub uvw: *const f32,
    pub rest_normal: *const f32,
}

/// Four points at a time.
pub unsafe fn skin(s: &Skin, frames: *const Frame, count: usize, position: *mut f32, normal: *mut f32) {
    unsafe {
        let mut i = 0;
        while i < count {
            // The last point fills the lanes that are left.
            let at: [usize; 4] = core::array::from_fn(|k| if i + k < count { i + k } else { count - 1 });
            let p = at.map(|n| sample(frames, &*s.cells.add(*s.cell.add(n) as usize), s.uvw.add(3 * n)));
            let put = |to: *mut f32, n: usize, v: v128| {
                v128_store64_lane::<0>(v, to.add(3 * n) as *mut u64);
                v128_store32_lane::<2>(v, to.add(3 * n + 2) as *mut u32);
            };
            for k in 0..4 {
                put(position, at[k], p[k][0]);
            }
            let [_, _, _, ax] = transpose(p.map(|v| v[0]));
            let [ay, az, bx, by] = transpose(p.map(|v| v[1]));
            let [bz, cx, cy, cz] = transpose(p.map(|v| v[2]));
            let rest = at.map(|n| v128_load32_lane::<2>(v128_load64_zero(s.rest_normal.add(3 * n) as *const u64), s.rest_normal.add(3 * n + 2) as *const u32));
            let [rx, ry, rz, _] = transpose(rest);
            let cross = |a: v128, b: v128, c: v128, d: v128| f32x4_sub(f32x4_mul(a, b), f32x4_mul(c, d));
            let sum = |a: v128, b: v128, c: v128| f32x4_add(f32x4_add(f32x4_mul(rx, a), f32x4_mul(ry, b)), f32x4_mul(rz, c));
            let nx = sum(cross(by, cz, bz, cy), cross(cy, az, cz, ay), cross(ay, bz, az, by));
            let ny = sum(cross(bz, cx, bx, cz), cross(cz, ax, cx, az), cross(az, bx, ax, bz));
            let nz = sum(cross(bx, cy, by, cx), cross(cx, ay, cy, ax), cross(ax, by, ay, bx));
            let square = f32x4_add(f32x4_add(f32x4_mul(nx, nx), f32x4_mul(ny, ny)), f32x4_mul(nz, nz));
            let good = v128_and(f32x4_gt(square, f32x4_splat(1e-18)), f32x4_lt(square, f32x4_splat(f32::INFINITY)));
            let scale = f32x4_div(f32x4_splat(1.0), f32x4_sqrt(square));
            let either = |n: v128, r: v128| v128_bitselect(f32x4_mul(n, scale), r, good);
            let n = transpose([either(nx, rx), either(ny, ry), either(nz, rz), rz]);
            for k in 0..4 {
                put(normal, at[k], n[k]);
            }
            i += 4;
        }
    }
}
