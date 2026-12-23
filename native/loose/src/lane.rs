//! Four floats, of which three are mostly a place or a speed.

use core::arch::wasm32::*;
use core::ops::{Add, AddAssign, Div, Mul, Neg, Sub, SubAssign};

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct V(pub v128);

impl V {
    pub const ZERO: V = V(f32x4(0.0, 0.0, 0.0, 0.0));
    pub const ALL_BELOW: V = V(f32x4(-1.0, -1.0, -1.0, -1.0));
    #[inline(always)]
    pub fn new(x: f32, y: f32, z: f32) -> V {
        V(f32x4(x, y, z, 0.0))
    }
    #[inline(always)]
    pub fn all(a: f32) -> V {
        V(f32x4_splat(a))
    }
    #[inline(always)]
    pub fn x(self) -> f32 {
        f32x4_extract_lane::<0>(self.0)
    }
    #[inline(always)]
    pub fn y(self) -> f32 {
        f32x4_extract_lane::<1>(self.0)
    }
    #[inline(always)]
    pub fn z(self) -> f32 {
        f32x4_extract_lane::<2>(self.0)
    }
    #[inline(always)]
    pub fn w(self) -> f32 {
        f32x4_extract_lane::<3>(self.0)
    }
    /// The fourth lane does not count.
    #[inline(always)]
    pub fn dot(self, o: V) -> f32 {
        let p = f32x4_mul(self.0, o.0);
        let yy = i32x4_shuffle::<1, 1, 1, 1>(p, p);
        let zz = i32x4_shuffle::<2, 2, 2, 2>(p, p);
        f32x4_extract_lane::<0>(f32x4_add(f32x4_add(p, yy), zz))
    }
    /// The other way, with the fourth lane as it is.
    #[inline(always)]
    pub fn back(self) -> V {
        V(v128_xor(self.0, i32x4(i32::MIN, i32::MIN, i32::MIN, 0)))
    }
    /// Whether any of the first three is below 0.
    #[inline(always)]
    pub fn any_below(self) -> bool {
        i32x4_bitmask(self.0) & 7 != 0
    }
    /// Lane by lane.
    #[inline(always)]
    pub fn by(self, o: V) -> V {
        V(f32x4_mul(self.0, o.0))
    }
    #[inline(always)]
    pub fn over_one(self) -> V {
        V(f32x4_div(f32x4_splat(1.0), self.0))
    }
    #[inline(always)]
    pub fn length(self) -> f32 {
        sqrt(self.dot(self))
    }
}

impl Add for V {
    type Output = V;
    #[inline(always)]
    fn add(self, o: V) -> V {
        V(f32x4_add(self.0, o.0))
    }
}
impl Sub for V {
    type Output = V;
    #[inline(always)]
    fn sub(self, o: V) -> V {
        V(f32x4_sub(self.0, o.0))
    }
}
impl Mul<f32> for V {
    type Output = V;
    #[inline(always)]
    fn mul(self, a: f32) -> V {
        V(f32x4_mul(self.0, f32x4_splat(a)))
    }
}
impl Neg for V {
    type Output = V;
    #[inline(always)]
    fn neg(self) -> V {
        V(f32x4_neg(self.0))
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

/// `f32::sqrt` is part of std, this is the same instruction.
#[inline(always)]
pub fn sqrt(a: f32) -> f32 {
    f32x4_extract_lane::<0>(f32x4_sqrt(f32x4_splat(a)))
}

/// Rows become columns.
#[inline(always)]
pub fn turn(a: v128, b: v128, c: v128, d: v128) -> [v128; 4] {
    let (e, f) = (i32x4_shuffle::<0, 4, 1, 5>(a, b), i32x4_shuffle::<2, 6, 3, 7>(a, b));
    let (g, h) = (i32x4_shuffle::<0, 4, 1, 5>(c, d), i32x4_shuffle::<2, 6, 3, 7>(c, d));
    [i64x2_shuffle::<0, 2>(e, g), i64x2_shuffle::<1, 3>(e, g), i64x2_shuffle::<0, 2>(f, h), i64x2_shuffle::<1, 3>(f, h)]
}

#[inline(always)]
pub fn turn4([a, b, c, d]: [v128; 4]) -> [Four; 4] {
    turn(a, b, c, d).map(Four)
}

/// Four numbers of four pairs, for sums written like those of plain numbers.
#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct Four(pub v128);

impl Four {
    #[inline(always)]
    pub fn all(a: f32) -> Four {
        Four(f32x4_splat(a))
    }
    #[inline(always)]
    pub fn root(self) -> Four {
        Four(f32x4_sqrt(self.0))
    }
    #[inline(always)]
    pub fn above_zero(self) -> Four {
        Four(f32x4_pmax(f32x4_splat(0.0), self.0))
    }
    /// Only the first `n` are kept, the others become 0.
    #[inline(always)]
    pub fn first(self, n: usize) -> Four {
        const LANES: v128 = i32x4(0, 1, 2, 3);
        Four(v128_and(self.0, i32x4_lt(LANES, i32x4_splat(n as i32))))
    }
    #[inline(always)]
    pub fn write(self, to: &mut f32) {
        unsafe { v128_store(to as *mut f32 as *mut v128, self.0) }
    }
}
impl Add for Four {
    type Output = Four;
    #[inline(always)]
    fn add(self, o: Four) -> Four {
        Four(f32x4_add(self.0, o.0))
    }
}
impl Sub for Four {
    type Output = Four;
    #[inline(always)]
    fn sub(self, o: Four) -> Four {
        Four(f32x4_sub(self.0, o.0))
    }
}
impl Mul for Four {
    type Output = Four;
    #[inline(always)]
    fn mul(self, o: Four) -> Four {
        Four(f32x4_mul(self.0, o.0))
    }
}
impl Div for Four {
    type Output = Four;
    #[inline(always)]
    fn div(self, o: Four) -> Four {
        Four(f32x4_div(self.0, o.0))
    }
}
