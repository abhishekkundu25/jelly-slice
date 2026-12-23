//! How a puddle sinks under its own weight: the equation of a thin film on a grid.

use crate::lane::F;
use crate::{Area, CELLS, World};
use core::arch::wasm32::*;

/// The largest part of a difference in depth that may even out in one step. With more, a deep puddle would shake.
const FASTEST: f32 = 0.14;
/// Weights of the four nearest neighbours and of the four beyond the corners, which make it spread evenly to all sides.
const NEAR: f32 = 2.0 / 3.0;
const FAR: f32 = 1.0 / 6.0;
/// Cells around the puddle in which it may spread before the next look.
const MARGIN: i32 = 2;
/// To the right, and to the three below.
const WAYS: [(usize, f32); 4] = [(1, NEAR), (CELLS - 1, FAR), (CELLS, NEAR), (CELLS + 1, FAR)];

/// Moves everything on by so many steps. Several become one while no more than `FASTEST` evens out in it.
///
/// `spread` is how readily it runs in a step, `stand` the depth at which it stands and `creep` the least that goes from
/// cell to cell in a step. Returns the most that did.
pub fn flow(w: &mut World, steps: u32, spread: f32, stand: f32, creep: f32) -> f32 {
    let (mut left, mut most) = (steps, 0.0f32);
    while left > 0 {
        let many = ((FASTEST / w.share.max(1e-6)) as u32).clamp(1, left);
        most = most.max(step(w, many as f32, spread, stand, creep));
        left -= many;
    }
    measure(w);
    most
}

fn step(w: &mut World, many: f32, spread: f32, stand: f32, creep: f32) -> f32 {
    let Area { x0, z0, x1, z1 } = w.area;
    let (x0, x1) = (x0 as usize, x1 as usize);
    let none = F::all(0.0);
    let (mut most, mut share_most) = (none, none);
    for j in z0 as usize..=z1 as usize {
        let mut any = none;
        for a in (x0 + CELLS * j..=x1 + CELLS * j).step_by(4) {
            unsafe {
                let free = F::load(&w.total[a]) - F::all(stand) * F::load(&w.grip[a]);
                any = any.max(free);
                free.store(&mut w.free[a]);
            }
        }
        w.runs[j] = any.most() > 0.0;
    }
    for j in z0 as usize..z1 as usize {
        if !w.runs[j] && !w.runs[j + 1] {
            continue;
        }
        for i in (x0..x1).step_by(4) {
            let a = i + CELLS * j;
            for (k, (way, weight)) in WAYS.into_iter().enumerate() {
                let b = a + way;
                unsafe {
                    let (here, there) = (F::load(&w.total[a]), F::load(&w.total[b]));
                    let down = here.above(there);
                    let free = down.pick(F::load(&w.free[a]), F::load(&w.free[b]));
                    if !v128_any_true(free.above(none).0) {
                        continue;
                    }
                    let deep = down.pick(here, there);
                    let share = F::all(spread * many) * free * free * deep;
                    let flow = share.min(F::all(FASTEST)) * F::all(weight) * (here - there).abs().min(free);
                    let mut shut = v128_not((free.above(none) & flow.above(F::all(creep * many))).0);
                    // Nothing runs into jelly, but what is under it may get out.
                    let (stands_a, stands_b) = (wide(&w.blocked[a]), wide(&w.blocked[b]));
                    shut = v128_or(shut, down.pick(F(v128_andnot(stands_b, stands_a)), F(v128_andnot(stands_a, stands_b))).0);
                    if i + 4 > x1 {
                        shut = v128_or(shut, i32x4_ge(i32x4(0, 1, 2, 3), i32x4_splat((x1 - i) as i32)));
                    }
                    if k == 1 && i == x0 {
                        shut = v128_or(shut, i32x4(-1, 0, 0, 0));
                    }
                    let flow = flow.without(shut);
                    if flow.is_zero() {
                        continue;
                    }
                    most = most.max(flow);
                    share_most = share_most.max(share.without(shut));
                    let part = flow / deep.max(F::all(1e-9));
                    let part = down.pick(part, none - part);
                    // Each liquid goes along by its share of the depth.
                    for &kind in &w.kinds[..w.count] {
                        let (cells, gain) = (&w.cells[kind], &mut w.gain[kind]);
                        let moved = part * down.pick(F::load(&cells[a]), F::load(&cells[b]));
                        (F::load(&gain[a]) - moved).store(&mut gain[a]);
                        (F::load(&gain[b]) + moved).store(&mut gain[b]);
                    }
                }
            }
        }
    }
    // All flows above were worked out from the depths before the step.
    for j in z0 as usize..=z1 as usize {
        for a in (x0 + CELLS * j..=x1 + CELLS * j).step_by(4) {
            let mut sum = none;
            for &kind in &w.kinds[..w.count] {
                unsafe {
                    let (before, gain) = (F::load(&w.cells[kind][a]), F::load(&w.gain[kind][a]));
                    let cell = before + gain;
                    cell.store(&mut w.cells[kind][a]);
                    // What was rounded off comes along in the next step, or a slow puddle would get more or less.
                    (gain - (cell - before)).store(&mut w.gain[kind][a]);
                    sum = sum + cell;
                }
            }
            unsafe { sum.store(&mut w.total[a]) }
        }
    }
    w.share = share_most.most() / many;
    most.most() / many
}

/// Four flags as masks.
#[inline(always)]
unsafe fn wide(from: *const u8) -> v128 {
    unsafe { i32x4_ne(u32x4_extend_low_u16x8(u16x8_extend_low_u8x16(v128_load32_zero(from as *const u32))), i32x4_splat(0)) }
}

/// Finds the cells with liquid.
fn measure(w: &mut World) {
    let Area { x0, z0, x1, z1 } = w.area;
    let mut found = Area { x0: CELLS as i32, z0: CELLS as i32, x1: 0, z1: 0 };
    for j in z0..=z1 {
        let row = CELLS * j as usize;
        let is_wet = |&i: &i32| w.total[row + i as usize] >= 1e-6;
        let Some(first) = (x0..=x1).find(is_wet) else { continue };
        let last = (x0..=x1).rev().find(is_wet).unwrap_or(first);
        found = Area { x0: found.x0.min(first), z0: found.z0.min(j), x1: found.x1.max(last), z1: j };
    }
    w.area = if found.x1 < found.x0 { Area::NONE } else { found.grown(MARGIN) };
}
