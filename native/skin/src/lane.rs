//! Four floats at once.

use core::arch::wasm32::*;
use core::ops::{Add, AddAssign, BitAnd, Div, Mul, Sub};

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct F(pub v128);

impl F {
    pub const ZERO: F = F(f32x4(0.0, 0.0, 0.0, 0.0));
    #[inline(always)]
    pub fn all(a: f32) -> F {
        F(f32x4_splat(a))
    }
    #[inline(always)]
    pub fn new(a: f32, b: f32, c: f32, d: f32) -> F {
        F(f32x4(a, b, c, d))
    }
    #[inline(always)]
    pub unsafe fn load(from: *const f32) -> F {
        unsafe { F(v128_load(from as *const v128)) }
    }
    /// Two floats from each address.
    #[inline(always)]
    pub unsafe fn pairs(a: *const f32, b: *const f32) -> F {
        unsafe { F(v128_load64_lane::<1>(v128_load64_zero(a as *const u64), b as *const u64)) }
    }
    #[inline(always)]
    pub unsafe fn store(self, to: *mut f32) {
        unsafe { v128_store(to as *mut v128, self.0) }
    }
    #[inline(always)]
    pub fn max(self, o: F) -> F {
        F(f32x4_pmax(self.0, o.0))
    }
    #[inline(always)]
    pub fn min(self, o: F) -> F {
        F(f32x4_pmin(self.0, o.0))
    }
    /// All bits set where it is greater.
    #[inline(always)]
    pub fn above(self, o: F) -> F {
        F(f32x4_gt(self.0, o.0))
    }
    /// Of two masks, where one of them is set.
    #[inline(always)]
    pub fn differs(self, o: F) -> F {
        F(v128_xor(self.0, o.0))
    }
    #[inline(always)]
    pub fn bits(self) -> u8 {
        i32x4_bitmask(self.0)
    }
    /// `yes` where the mask is set, else `no`.
    #[inline(always)]
    pub fn pick(self, yes: F, no: F) -> F {
        F(v128_bitselect(yes.0, no.0, self.0))
    }
    #[inline(always)]
    pub fn sum(self) -> f32 {
        let two = f32x4_add(self.0, i32x4_shuffle::<2, 3, 2, 3>(self.0, self.0));
        f32x4_extract_lane::<0>(two) + f32x4_extract_lane::<1>(two)
    }
    #[inline(always)]
    pub fn list(self) -> [f32; 4] {
        [self.at::<0>(), self.at::<1>(), self.at::<2>(), self.at::<3>()]
    }
    /// The last floats of this and the first ones of the next, from number N on.
    #[inline(always)]
    pub fn slide<const N: usize>(self, next: F) -> F {
        F(match N {
            1 => i32x4_shuffle::<1, 2, 3, 4>(self.0, next.0),
            2 => i32x4_shuffle::<2, 3, 4, 5>(self.0, next.0),
            _ => i32x4_shuffle::<3, 4, 5, 6>(self.0, next.0),
        })
    }
    /// Turns four rows into four columns.
    #[inline(always)]
    pub fn turn([a, b, c, d]: [F; 4]) -> [F; 4] {
        let (e, f) = (i32x4_shuffle::<0, 4, 1, 5>(a.0, b.0), i32x4_shuffle::<0, 4, 1, 5>(c.0, d.0));
        let (g, h) = (i32x4_shuffle::<2, 6, 3, 7>(a.0, b.0), i32x4_shuffle::<2, 6, 3, 7>(c.0, d.0));
        [F(i64x2_shuffle::<0, 2>(e, f)), F(i64x2_shuffle::<1, 3>(e, f)), F(i64x2_shuffle::<0, 2>(g, h)), F(i64x2_shuffle::<1, 3>(g, h))]
    }
    #[inline(always)]
    pub fn at<const N: usize>(self) -> f32 {
        f32x4_extract_lane::<N>(self.0)
    }
}

macro_rules! lanewise {
    ($($trait:ident $name:ident $op:ident),*) => {$(
        impl $trait for F {
            type Output = F;
            #[inline(always)]
            fn $name(self, o: F) -> F {
                F($op(self.0, o.0))
            }
        }
    )*};
}
lanewise!(Add add f32x4_add, Sub sub f32x4_sub, Mul mul f32x4_mul, Div div f32x4_div, BitAnd bitand v128_and);

impl AddAssign for F {
    #[inline(always)]
    fn add_assign(&mut self, o: F) {
        *self = *self + o;
    }
}

#[inline(always)]
pub fn sqrt(a: f32) -> f32 {
    f32x4_extract_lane::<0>(f32x4_sqrt(f32x4_splat(a)))
}

pub fn cbrt(a: f32) -> f32 {
    if a <= 0.0 {
        return 0.0;
    }
    let mut x = f32::from_bits(a.to_bits() / 3 + 0x2a51_37a0);
    for _ in 0..3 {
        x = (2.0 * x + a / (x * x)) / 3.0;
    }
    x
}
