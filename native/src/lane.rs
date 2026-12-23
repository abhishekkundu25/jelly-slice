//! Two doubles that behave like two JavaScript numbers.

use core::arch::wasm32::*;
use core::ops::{Add, AddAssign, Div, Mul, Neg, Sub, SubAssign};

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct V(pub v128);

impl V {
    #[inline(always)]
    pub fn splat(a: f64) -> V {
        V(f64x2_splat(a))
    }
    #[inline(always)]
    pub fn new(a: f64, b: f64) -> V {
        V(f64x2(a, b))
    }
    /// The same as `Math.max` in both lanes, also for NaN and signed zeros.
    #[inline(always)]
    pub fn max(self, other: V) -> V {
        V(f64x2_max(self.0, other.0))
    }
    /// The same as `Math.min` in both lanes, also for NaN and signed zeros.
    #[inline(always)]
    pub fn min(self, other: V) -> V {
        V(f64x2_min(self.0, other.0))
    }
    /// `self < other ? self : other` in both lanes.
    #[inline(always)]
    pub fn less(self, other: V) -> V {
        V(f64x2_pmin(other.0, self.0))
    }
    /// `self > other ? self : other` in both lanes.
    #[inline(always)]
    pub fn more(self, other: V) -> V {
        V(f64x2_pmax(other.0, self.0))
    }
    #[inline(always)]
    pub fn abs(self) -> V {
        V(f64x2_abs(self.0))
    }
    #[inline(always)]
    pub fn sqrt(self) -> V {
        V(f64x2_sqrt(self.0))
    }
    #[inline(always)]
    pub fn first(self) -> f64 {
        f64x2_extract_lane::<0>(self.0)
    }
    #[inline(always)]
    pub fn second(self) -> f64 {
        f64x2_extract_lane::<1>(self.0)
    }
    /// The first lanes of both.
    #[inline(always)]
    pub fn firsts(self, other: V) -> V {
        V(i64x2_shuffle::<0, 2>(self.0, other.0))
    }
    /// The second lanes of both.
    #[inline(always)]
    pub fn seconds(self, other: V) -> V {
        V(i64x2_shuffle::<1, 3>(self.0, other.0))
    }
    #[inline(always)]
    pub unsafe fn load(from: *const f64) -> V {
        unsafe { V(v128_load(from as *const v128)) }
    }
    /// One double in the first lane.
    #[inline(always)]
    pub unsafe fn load_first(from: *const f64) -> V {
        unsafe { V(v128_load64_zero(from as *const u64)) }
    }
    #[inline(always)]
    pub unsafe fn store_first(self, to: *mut f64) {
        unsafe { v128_store64_lane::<0>(self.0, to as *mut u64) }
    }
    /// One double from each address.
    #[inline(always)]
    pub unsafe fn gather(a: *const f64, b: *const f64) -> V {
        unsafe { V(v128_load64_lane::<1>(v128_load64_zero(a as *const u64), b as *const u64)) }
    }
    #[inline(always)]
    pub unsafe fn store(self, to: *mut f64) {
        unsafe { v128_store(to as *mut v128, self.0) }
    }
    #[inline(always)]
    pub unsafe fn scatter(self, a: *mut f64, b: *mut f64) {
        unsafe {
            v128_store64_lane::<0>(self.0, a as *mut u64);
            v128_store64_lane::<1>(self.0, b as *mut u64);
        }
    }
}

impl Add for V {
    type Output = V;
    #[inline(always)]
    fn add(self, o: V) -> V {
        V(f64x2_add(self.0, o.0))
    }
}
impl Sub for V {
    type Output = V;
    #[inline(always)]
    fn sub(self, o: V) -> V {
        V(f64x2_sub(self.0, o.0))
    }
}
impl Mul for V {
    type Output = V;
    #[inline(always)]
    fn mul(self, o: V) -> V {
        V(f64x2_mul(self.0, o.0))
    }
}
impl Div for V {
    type Output = V;
    #[inline(always)]
    fn div(self, o: V) -> V {
        V(f64x2_div(self.0, o.0))
    }
}
impl Neg for V {
    type Output = V;
    #[inline(always)]
    fn neg(self) -> V {
        V(f64x2_neg(self.0))
    }
}
impl AddAssign for V {
    #[inline(always)]
    fn add_assign(&mut self, o: V) {
        *self = *self + o;
    }
}
impl SubAssign for V {
    #[inline(always)]
    fn sub_assign(&mut self, o: V) {
        *self = *self - o;
    }
}

/// `Math.max` of two numbers.
#[inline(always)]
pub fn max(a: f64, b: f64) -> f64 {
    V::splat(a).max(V::splat(b)).first()
}

/// `Math.min` of two numbers.
#[inline(always)]
pub fn min(a: f64, b: f64) -> f64 {
    V::splat(a).min(V::splat(b)).first()
}

#[inline(always)]
pub fn sqrt(a: f64) -> f64 {
    V::splat(a).sqrt().first()
}

/// Three doubles: x and y in one register, z in the first lane of another.
#[derive(Clone, Copy)]
pub struct Vec3 {
    pub xy: V,
    pub z: V,
}

impl Vec3 {
    #[inline(always)]
    pub fn new(x: f64, y: f64, z: f64) -> Vec3 {
        Vec3 { xy: V::new(x, y), z: V::splat(z) }
    }
    #[inline(always)]
    pub unsafe fn load(from: *const f64) -> Vec3 {
        unsafe { Vec3 { xy: V::load(from), z: V(v128_load64_zero(from.add(2) as *const u64)) } }
    }
    #[inline(always)]
    pub unsafe fn store(self, to: *mut f64) {
        unsafe {
            self.xy.store(to);
            v128_store64_lane::<0>(self.z.0, to.add(2) as *mut u64);
        }
    }
    #[inline(always)]
    pub fn scale(self, by: f64) -> Vec3 {
        Vec3 { xy: self.xy * V::splat(by), z: self.z * V::splat(by) }
    }
    #[inline(always)]
    pub fn dot(self, o: Vec3) -> f64 {
        let p = self.xy * o.xy;
        p.first() + p.second() + (self.z * o.z).first()
    }
    #[inline(always)]
    pub fn length(self) -> f64 {
        sqrt(self.dot(self))
    }
    #[inline(always)]
    pub fn parts(self) -> [f64; 3] {
        [self.xy.first(), self.xy.second(), self.z.first()]
    }
}

impl Add for Vec3 {
    type Output = Vec3;
    #[inline(always)]
    fn add(self, o: Vec3) -> Vec3 {
        Vec3 { xy: self.xy + o.xy, z: self.z + o.z }
    }
}
impl Sub for Vec3 {
    type Output = Vec3;
    #[inline(always)]
    fn sub(self, o: Vec3) -> Vec3 {
        Vec3 { xy: self.xy - o.xy, z: self.z - o.z }
    }
}
impl Neg for Vec3 {
    type Output = Vec3;
    #[inline(always)]
    fn neg(self) -> Vec3 {
        Vec3 { xy: -self.xy, z: -self.z }
    }
}
