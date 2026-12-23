//! Finds where a pinched jelly tears. `tearAtNeck` in src/physics/tearing.ts says what this is for.

use crate::arena::take;
use crate::number::Vector;
use core::slice::{from_raw_parts, from_raw_parts_mut};

/// Share of the grip that must come away with the hand.
const TAKEN: f64 = 0.92;
/// Depths below the grip at which a tear may run.
const DEPTHS: [f64; 4] = [0.05, 0.12, 0.19, 0.26];
/// Half the thickness of the layer in which a tear plane counts the jelly it must part.
const LAYER: f64 = 0.12;
/// Largest share of the body that a pinch can tear out.
const LARGEST_CHUNK: f64 = 0.45;

#[repr(C)]
pub struct Input {
    /// Of the whole body.
    mass: f64,
    node_count: u32,
    held_count: u32,
    direction_count: u32,
    position: *const Vector,
    node_mass: *const f64,
    node_stretch: *const f64,
    held_node: *const u32,
    held_weight: *const f64,
    directions: *const Vector,
}

#[repr(C)]
pub struct Output {
    height: f64,
    direction: u32,
}

/// Returns null when no plane will do.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn find_neck(input: &Input) -> *const Output {
    unsafe {
        let nodes = input.node_count as usize;
        let position = from_raw_parts(input.position, nodes);
        let mass = from_raw_parts(input.node_mass, nodes);
        let stretch = from_raw_parts(input.node_stretch, nodes);
        let held = from_raw_parts(input.held_node, input.held_count as usize);
        let weight = from_raw_parts(input.held_weight, held.len());
        let along = from_raw_parts_mut(take(8 * nodes, 8) as *mut f64, nodes);
        let order = from_raw_parts_mut(take(4 * held.len(), 4) as *mut u32, held.len());
        let mut grip = 0.0;
        for (&node, &weight) in held.iter().zip(weight) {
            grip += weight * mass[node as usize];
        }
        let most = LARGEST_CHUNK * input.mass;
        let mut least = f64::INFINITY;
        let mut best = Output { height: 0.0, direction: 0 };
        for (d, n) in from_raw_parts(input.directions, input.direction_count as usize).iter().enumerate() {
            for (along, x) in along.iter_mut().zip(position) {
                *along = n[0] * x[0] + n[1] * x[1] + n[2] * x[2];
            }
            // The highest first, and equals in their old order.
            for i in 0..held.len() {
                let mut to = i;
                while to > 0 && along[held[order[to - 1] as usize] as usize] < along[held[i] as usize] {
                    order[to] = order[to - 1];
                    to -= 1;
                }
                order[to] = i as u32;
            }
            let mut taken = 0.0;
            let Some(last) = order.iter().map(|&i| i as usize).find(|&i| {
                taken += weight[i] * mass[held[i] as usize];
                taken >= TAKEN * grip
            }) else {
                continue;
            };
            for depth in DEPTHS {
                let level = along[held[last] as usize] - depth;
                let (mut effort, mut chunk) = (0.0, 0.0);
                for i in 0..nodes {
                    if along[i] > level {
                        chunk += mass[i];
                    }
                    let away = (along[i] - level).abs() / LAYER;
                    if away < 1.0 {
                        effort += ((1.0 - away) * mass[i]) / (stretch[i] * stretch[i]);
                    }
                }
                if effort >= least || chunk > most {
                    continue;
                }
                least = effort;
                best = Output { height: level, direction: d as u32 };
            }
        }
        if least == f64::INFINITY {
            return core::ptr::null();
        }
        let out = take(size_of::<Output>(), 8) as *mut Output;
        *out = best;
        out
    }
}
