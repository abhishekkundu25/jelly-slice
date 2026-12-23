//! The inner loops of the jelly in WebAssembly SIMD. `npm run native` compiles them into src/wasm.
//!
//! The simulation must equal the JavaScript in bench/reference to the last bit. So there is no fused
//! multiply-add, no relaxed SIMD and no reordering of sums, however tempting. Only `deform` is free of that.
#![no_std]
#![allow(clippy::missing_safety_doc)]

extern crate alloc;

mod arena;
mod body;
mod cells;
mod contacts;
mod cut;
mod deform;
mod flight;
mod lane;
mod nodes;
mod neck;
mod number;
mod seams;
mod search;
mod surface;
mod world;

use cells::{Pair, Source, Stiffness};
use world::World;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

static mut WORLD: World = unsafe { core::mem::zeroed() };
static mut STIFFNESS: Stiffness = Stiffness { shear: 0.0, bulk: 0.0, viscosity: 0.0, slow: 0.0 };

fn world() -> &'static mut World {
    unsafe { &mut *(&raw mut WORLD) }
}

/// Where TypeScript writes the addresses of the arrays, followed by the counts.
#[unsafe(no_mangle)]
pub extern "C" fn world_address() -> *mut World {
    &raw mut WORLD
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_size() -> usize {
    size_of::<Pair>()
}

/// Packs pairs of cells in the given order. The two cells of a pair may be the same.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pack(order: *const [u32; 2], count: usize) {
    unsafe {
        let w = world();
        let a = &w.arrays;
        let from = Source { cells: a.cells, inv_mass: a.inv_mass, volume: a.cell_volume, drag: a.cell_drag, scale: a.cell_scale };
        for i in 0..count {
            let [one, two] = *order.add(i);
            (*a.pairs.add(i)).fill(&from, one, two);
        }
        w.counts.pairs = count as u32;
    }
}

/// Works out what contacts need to know about the points `from..to`, which stays the same between substeps.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn weigh_contacts(from: usize, to: usize) {
    unsafe {
        let w = world();
        let a = &w.arrays;
        for i in from..to {
            let corners = w.corners(*a.contact_cell.add(i));
            let mut sum = 0.0;
            for k in 0..8 {
                let b = *a.contact_weight.add(8 * i + k);
                let inverse = *a.inv_mass.add(corners[k] as usize);
                *a.contact_push.add(8 * i + k) = b * inverse;
                (*a.contact_corner.add(i))[k] = 24 * corners[k];
                sum += b * b * inverse;
            }
            *a.contact_inverse.add(i) = sum;
        }
    }
}

/// Must run after `pack` and after any change of the material.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn stiffen(shear: f64, bulk: f64, viscosity: f64, slow: f64, dt: f64) {
    unsafe {
        let w = world();
        STIFFNESS = Stiffness { shear, bulk, viscosity, slow };
        for i in 0..w.counts.pairs as usize {
            (*w.arrays.pairs.add(i)).stiffen(&*(&raw const STIFFNESS), dt);
        }
    }
}

/// Runs `count` substeps, with `left` substeps to go until the end of the frame.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn substeps(count: u32, left: u32, fall: f64, sticky: u32, dt: f64) {
    unsafe {
        let w = &*world();
        let s = &*(&raw const STIFFNESS);
        let pairs = core::slice::from_raw_parts(w.arrays.pairs, w.counts.pairs as usize);
        for i in 0..count {
            let remaining = (left - i) as f64 * dt;
            for body in w.bodies().iter().filter(|b| b.asleep == 0) {
                nodes::integrate(w, body, fall, dt);
            }
            nodes::pull(w, dt, remaining);
            cells::sweep(pairs, w.arrays.x, w.arrays.prev, w.arrays.creep, s, dt);
            nodes::weld(w);
            contacts::solve_joints(w, dt);
            contacts::solve_tools(w, dt, remaining - dt);
            // Whatever touches the table for the first time in a frame may be an impact, and those are heard in order.
            let news = w.bodies().iter().any(|b| b.asleep == 0 && b.since_touch[contacts::TABLE] > 0.0);
            let table = core::slice::from_raw_parts(if news { w.arrays.table } else { w.arrays.table_order }, w.counts.table as usize);
            contacts::solve_table(w, table, sticky != 0, dt);
            nodes::weld(w);
            for body in w.bodies().iter().filter(|b| b.asleep == 0) {
                nodes::find_velocity(w, body, dt);
            }
        }
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn limit_motion(body: usize, span: f64) -> u32 {
    unsafe {
        let w = world();
        surface::limit_motion(w, &mut w.bodies()[body], span) as u32
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn update_gradients(body: usize) {
    unsafe {
        let w = world();
        surface::update_gradients(w, &w.bodies()[body]);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn update_contact_points(body: usize, normals: u32) {
    unsafe {
        let w = world();
        surface::update_contact_points(w, &mut w.bodies()[body], normals != 0);
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn begin_stretch(body: usize) {
    unsafe { surface::begin_stretch(world(), &world().bodies()[body]) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn finish_stretch(body: usize, blend: f64) {
    unsafe { surface::finish_stretch(world(), &world().bodies()[body], blend) }
}

/// Lists the contact points of all moving bodies that may reach the table within `span` seconds.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn detect_table(span: f64) {
    unsafe {
        let w = world();
        w.counts.table = 0;
        for i in 0..w.counts.bodies {
            if w.bodies()[i as usize].asleep == 0 {
                surface::detect_table(w, i, span);
            }
        }
        contacts::schedule_table(w);
    }
}

/// `scratch` holds twelve floats per node.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn deform(
    around: *const deform::Around, node_count: usize, node_position: *const f32, cell_size: f64, scratch: *mut [f32; 12],
    cells: *const [u32; 8], cell: *const u32, uvw: *const f32, rest_normal: *const f32, count: usize, position: *mut f32, normal: *mut f32,
) {
    unsafe {
        deform::frames(core::slice::from_raw_parts(around, node_count), node_position, cell_size, scratch);
        deform::skin(&deform::Skin { cells, cell, uvw, rest_normal }, scratch, count, position, normal);
    }
}
