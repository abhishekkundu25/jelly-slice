//! How each particle will go on for a moment, for a picture that is drawn a little later than the step.

use crate::lane::V;
use crate::world::*;

/// The same order as in native/skin/src/carry.rs, in units of the world.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Cling {
    /// Its speed, but so that it does not get into a wall next to it.
    pub speed: [f32; 3],
    /// The pieces whose walls it feels, or `NOBODY`.
    pub whose: [u8; 4],
    /// Those walls.
    pub planes: [[f32; 4]; 2],
}

/// Liquid is flat at a wall when it is this near.
const TOUCHES: f32 = 0.5 * GAP;

/// `scale` and `fast` turn lengths and speeds into those of the world, and `ahead` is how much later the picture will be.
pub fn tell(w: &mut World, scale: f32, fast: f32, ahead: f32) {
    for i in 0..w.count {
        let x = V::new(w.place[3 * i], w.place[3 * i + 1], w.place[3 * i + 2]);
        let mut v = V::new(w.speed[3 * i], w.speed[3 * i + 1], w.speed[3 * i + 2]);
        let mut whose = [NOBODY; 4];
        let mut planes = [[0.0; 4]; 2];
        for (k, Wall { plane, speed }) in w.walls[i].into_iter().enumerate() {
            if plane.dot(plane) == 0.0 {
                continue;
            }
            let room = (plane.dot(x) - plane.w() - TOUCHES).max(0.0);
            let into = plane.dot(speed - v) - room / ahead;
            if into > 0.0 {
                v += plane * into;
            }
            if k != TABLE {
                whose[k] = w.whose[i][k];
                planes[k] = [plane.x(), plane.y(), plane.z(), plane.w() * scale];
            }
        }
        w.cling[i] = Cling { speed: [v.x() * fast, v.y() * fast, v.z() * fast], whose, planes };
    }
}
