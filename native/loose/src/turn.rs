//! How things turn.

use crate::lane::V;

impl V {
    /// The first three lanes, each one or two places on.
    #[inline(always)]
    fn yzx(self) -> V {
        V(core::arch::wasm32::i32x4_shuffle::<1, 2, 0, 3>(self.0, self.0))
    }
    #[inline(always)]
    fn zxy(self) -> V {
        V(core::arch::wasm32::i32x4_shuffle::<2, 0, 1, 3>(self.0, self.0))
    }
    #[inline(always)]
    pub fn cross(self, o: V) -> V {
        self.yzx().by(o.zxy()) - self.zxy().by(o.yzx())
    }
}

/// A symmetric matrix: xx yy zz and xy yz zx.
#[derive(Clone, Copy)]
pub struct Even(V, V);

impl Even {
    pub const ZERO: Even = Even(V::ZERO, V::ZERO);
    pub fn all(a: f32) -> Even {
        Even(V::new(a, a, a), V::ZERO)
    }
    /// Of a mass at a place.
    #[inline(always)]
    pub fn inertia(p: V, mass: f32) -> Even {
        let far = p.dot(p);
        Even((V::new(far, far, far) - p.by(p)) * mass, p.by(p.yzx()) * -mass)
    }
    /// What it has to be multiplied by to get `v`.
    pub fn solve(self, v: V) -> V {
        let Even(d, o) = self;
        let along = d.yzx().by(d.zxy()) - o.yzx().by(o.yzx());
        let across = o.zxy().by(o.yzx()) - o.by(d.zxy());
        let whole = d.x() * along.x() + o.x() * across.x() + o.z() * across.z();
        (along.by(v) + across.by(v.yzx()) + across.zxy().by(v.zxy())) * (1.0 / whole)
    }
}
impl core::ops::AddAssign for Even {
    #[inline(always)]
    fn add_assign(&mut self, o: Even) {
        *self = Even(self.0 + o.0, self.1 + o.1);
    }
}
