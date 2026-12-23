//! Four floats at once.

use core::arch::wasm32::*;
use core::ops::{Add, BitAnd, Div, Mul, Sub};

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct F(pub v128);

impl F {
    #[inline(always)]
    pub fn all(a: f32) -> F {
        F(f32x4_splat(a))
    }
    #[inline(always)]
    pub unsafe fn load(from: *const f32) -> F {
        unsafe { F(v128_load(from as *const v128)) }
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
    #[inline(always)]
    pub fn abs(self) -> F {
        F(f32x4_abs(self.0))
    }
    /// All bits set where it is greater.
    #[inline(always)]
    pub fn above(self, o: F) -> F {
        F(f32x4_gt(self.0, o.0))
    }
    /// Without the lanes that are set in a mask.
    #[inline(always)]
    pub fn without(self, mask: v128) -> F {
        F(v128_andnot(self.0, mask))
    }
    /// `yes` where the mask is set, else `no`.
    #[inline(always)]
    pub fn pick(self, yes: F, no: F) -> F {
        F(v128_bitselect(yes.0, no.0, self.0))
    }
    /// The four floats that end one before those of the next.
    #[inline(always)]
    pub fn then(self, next: F) -> F {
        F(i32x4_shuffle::<3, 4, 5, 6>(self.0, next.0))
    }
    #[inline(always)]
    pub fn is_zero(self) -> bool {
        !v128_any_true(self.0)
    }
    #[inline(always)]
    pub fn most(self) -> f32 {
        let two = f32x4_pmax(self.0, i32x4_shuffle::<2, 3, 2, 3>(self.0, self.0));
        f32x4_extract_lane::<0>(two).max(f32x4_extract_lane::<1>(two))
    }
    /// Turns four rows into four columns.
    #[inline(always)]
    pub fn turn([a, b, c, d]: [F; 4]) -> [F; 4] {
        let (e, f) = (i32x4_shuffle::<0, 4, 1, 5>(a.0, b.0), i32x4_shuffle::<0, 4, 1, 5>(c.0, d.0));
        let (g, h) = (i32x4_shuffle::<2, 6, 3, 7>(a.0, b.0), i32x4_shuffle::<2, 6, 3, 7>(c.0, d.0));
        [F(i64x2_shuffle::<0, 2>(e, f)), F(i64x2_shuffle::<1, 3>(e, f)), F(i64x2_shuffle::<0, 2>(g, h)), F(i64x2_shuffle::<1, 3>(g, h))]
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
