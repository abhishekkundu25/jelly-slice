//! Liquid that stands still in a pocket is left alone until something moves, which saves the work and the last trembling.

use crate::lane::V;
use crate::walls::Solid;
use crate::world::*;

/// It rests if no particle gets farther than this in this time. Thin liquid trembles more, and also runs faster.
const WINDOW: f32 = 0.5;
fn near(kind: &Kind) -> f32 {
    GAP * (0.5 + 0.06 / (kind.thick + 0.01)).min(1.5)
}
/// A jelly that moves or turns more than this wakes it.
const MOVED: f32 = 0.003;

pub struct Rest {
    time: f32,
    count: usize,
    solid_count: usize,
    asleep: bool,
    solids: [Solid; MOST_SOLIDS],
}

pub fn end(w: &mut World) {
    w.rest.time = 0.0;
    w.rest.asleep = false;
}

/// Whether everything still rests.
pub fn holds(w: &mut World) -> bool {
    if w.rest.asleep && (w.weight == 0.0 || w.flies || w.count != w.rest.count || solids_moved(w)) {
        end(w);
        // The pieces have moved a little without it.
        w.free[..w.count].fill(LOST);
    }
    w.rest.asleep
}

fn solids_moved(w: &World) -> bool {
    let pose = |s: &Solid| [s.place[0], s.place[1], s.place[2], s.back[0], s.back[1], s.back[2], s.back[3], s.back[4], s.back[5], s.back[6], s.back[7], s.back[8], 9.0 * s.mould, 9.0 * s.side_count];
    w.solid_count != w.rest.solid_count
        || (0..w.solid_count).any(|k| {
            let (now, then) = (pose(&w.solids[k]), pose(&w.rest.solids[k]));
            now.iter().zip(then).any(|(a, b)| (a - b).abs() > MOVED)
        })
}

/// Looks after each step how far all have gone.
pub fn watch(w: &mut World, dt: f32) {
    let still = w.weight > 0.0
        && !w.flies
        && w.rest.time > 0.0
        && w.rest.count == w.count
        && !solids_moved(w)
        // What is on the table is on its way into the puddle.
        && (0..w.count).all(|i| w.dry[i] == 0.0 && w.x[i].y() > w.walls[i][TABLE].plane.w() + REACH && (w.x[i] - w.was[i]).length() < near(&w.kinds[w.kind[i] as usize]));
    if still {
        w.rest.time += dt;
        if w.rest.time > WINDOW {
            w.rest.asleep = true;
            w.speed[..3 * w.count].fill(0.0);
        }
        return;
    }
    w.rest.time = dt;
    w.rest.count = w.count;
    w.rest.solid_count = w.solid_count;
    w.rest.solids = w.solids;
    let (was, x): (&mut [V], &[V]) = (&mut w.was[..w.count], &w.x[..w.count]);
    was.copy_from_slice(x);
}
