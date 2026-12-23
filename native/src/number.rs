//! Functions on numbers that round as JavaScript does.

use crate::lane::{V, max, sqrt};
use core::arch::wasm32::*;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    #[link_name = "hypot2"]
    fn hypot2_there(x: f64, y: f64) -> f64;
    #[link_name = "hypot3"]
    fn hypot3_there(x: f64, y: f64, z: f64) -> f64;
    #[link_name = "sin"]
    fn sin_there(x: f64) -> f64;
}

static mut HYPOT_IS_HERE: bool = false;

/// Whether `hypot3_here` and `hypot2_here` round like `Math.hypot` of this engine, which TypeScript finds out by trying.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn use_own_hypot(yes: u32) {
    unsafe { HYPOT_IS_HERE = yes != 0 }
}

/// `Math.hypot` as V8 computes it: scaled by the largest, with a compensated sum.
#[unsafe(no_mangle)]
pub extern "C" fn hypot3_here(x: f64, y: f64, z: f64) -> f64 {
    let (x, y, z) = (x.abs(), y.abs(), z.abs());
    let most = max(max(x, y), z);
    if most == 0.0 {
        return 0.0;
    }
    let (mut sum, mut lost) = (0.0, 0.0);
    for part in [x, y, z] {
        let n = part / most;
        let more = n * n - lost;
        let next = sum + more;
        lost = (next - sum) - more;
        sum = next;
    }
    sqrt(sum) * most
}

#[inline(always)]
pub fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    unsafe { if HYPOT_IS_HERE { hypot3_here(x, y, z) } else { hypot3_there(x, y, z) } }
}

/// The same for two numbers.
#[unsafe(no_mangle)]
pub extern "C" fn hypot2_here(x: f64, y: f64) -> f64 {
    let (x, y) = (x.abs(), y.abs());
    let most = max(x, y);
    if most == 0.0 {
        return 0.0;
    }
    let (a, b) = (x / most, y / most);
    let first = a * a;
    // The compensation of the first number is always 0.
    sqrt(first + b * b) * most
}

/// `hypot3` of two vectors at once, given as x, y and z.
#[inline(always)]
pub fn hypot3_pair([x, y, z]: [V; 3]) -> [f64; 2] {
    if !unsafe { HYPOT_IS_HERE } {
        return [hypot3(x.first(), y.first(), z.first()), hypot3(x.second(), y.second(), z.second())];
    }
    let [x, y, z] = [x, y, z].map(|x| V(f64x2_abs(x.0)));
    let most = V(f64x2_pmax(f64x2_pmax(x.0, y.0), z.0));
    let (mut sum, mut lost) = (V::splat(0.0), V::splat(0.0));
    for part in [x, y, z] {
        let n = part / most;
        let more = n * n - lost;
        let next = sum + more;
        lost = (next - sum) - more;
        sum = next;
    }
    let length = f64x2_mul(f64x2_sqrt(sum.0), most.0);
    let length = V(v128_andnot(length, f64x2_eq(most.0, f64x2_splat(0.0))));
    [length.first(), length.second()]
}

#[inline(always)]
pub fn hypot2(x: f64, y: f64) -> f64 {
    unsafe { if HYPOT_IS_HERE { hypot2_here(x, y) } else { hypot2_there(x, y) } }
}

#[inline(always)]
pub fn sin(x: f64) -> f64 {
    unsafe { sin_there(x) }
}

#[inline(always)]
pub fn floor(x: f64) -> f64 {
    V(f64x2_floor(V::splat(x).0)).first()
}

#[inline(always)]
pub fn ceil(x: f64) -> f64 {
    -floor(-x)
}

/// `Math.round`: halves go up.
#[inline(always)]
pub fn round(x: f64) -> f64 {
    let low = floor(x);
    if x - low >= 0.5 { low + 1.0 } else { low }
}

pub type Vector = [f64; 3];

#[inline(always)]
pub fn dot(a: Vector, b: Vector) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline(always)]
pub fn minus(a: Vector, b: Vector) -> Vector {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline(always)]
pub fn cross(a: Vector, b: Vector) -> Vector {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

#[inline(always)]
pub fn length(a: Vector) -> f64 {
    sqrt(dot(a, a))
}

#[inline(always)]
pub fn distance(a: Vector, b: Vector) -> f64 {
    length(minus(a, b))
}

#[inline(always)]
pub fn wide(a: [f32; 3]) -> Vector {
    [a[0] as f64, a[1] as f64, a[2] as f64]
}
