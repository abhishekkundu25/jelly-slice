//! What two particles do to each other by their distance, and what all the particles behind a wall would do.

use crate::world::{GAP, REACH, VOLUME};

const PI: f32 = core::f32::consts::PI;
/// The kernel is `WHOLE * q * q` with `q = 1 - distance / REACH`. Its sum over liquid at rest is 1.
pub const WHOLE: f32 = 30.0 * VOLUME / (4.0 * PI * REACH * REACH * REACH);
/// Its slope is this times `q`.
pub const SLOPE: f32 = 2.0 * WHOLE / REACH;
/// Pull of one particle on another at the peak of `q * (1 - q)^2`, for a surface tension of 1.
pub const PULL: f32 = 448.0 * VOLUME / (PI * REACH * REACH * REACH * REACH * REACH);

const STEPS: usize = 32;
/// By the distance to a wall in steps of `REACH / STEPS`: what the liquid or jelly behind it adds to the density, the
/// slope of that, the drag along the wall and across it, both for a viscosity of 1, and the pull for a tension of 1.
static mut BEHIND: [[f32; 5]; STEPS + 2] = [[0.0; 5]; STEPS + 2];

pub fn prepare() {
    const FINE: usize = 200;
    for s in 0..=STEPS {
        let d = s as f32 / STEPS as f32 * REACH;
        let mut sum = [0f32; 5];
        let dr = (REACH - d) / FINE as f32;
        for k in 0..FINE {
            let r = d + (k as f32 + 0.5) * dr;
            let q = 1.0 - r / REACH;
            // Rings of the ball of radius r that lie behind the wall.
            let part = 2.0 * PI * dr / VOLUME;
            sum[0] += part * WHOLE * q * q * r * (r - d);
            sum[1] += part * WHOLE * q * q * r;
            let drag = part * 10.0 * SLOPE * q / r;
            let all = drag * r * (r - d);
            let across = drag * (r * r * r - d * d * d) / (3.0 * r);
            sum[2] += 0.5 * (all - across);
            sum[3] += across;
            sum[4] += part * PULL * q * (1.0 - q) * (1.0 - q) * 0.5 * (r * r - d * d);
        }
        unsafe { BEHIND[s] = sum };
    }
}

#[inline(always)]
pub fn behind(distance: f32) -> [f32; 5] {
    let u = (distance / REACH).max(0.0).min(1.0) * STEPS as f32;
    let s = u as usize;
    let part = u - s as f32;
    unsafe {
        let (a, b) = (BEHIND[s], BEHIND[s + 1]);
        core::array::from_fn(|k| a[k] + (b[k] - a[k]) * part)
    }
}

/// A particle never comes nearer to a wall.
pub const TOUCH: f32 = 0.45 * GAP;
