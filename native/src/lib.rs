//! The inner loops of the jelly in WebAssembly SIMD. `npm run native` compiles them into src/wasm.
//!
//! The cutter must make the same pieces as the JavaScript in tests/reference to the last bit. So there is no fused
//! multiply-add, no relaxed SIMD and no reordering of sums, however tempting. Only `deform` is free of that.
#![no_std]
#![allow(clippy::missing_safety_doc)]

extern crate alloc;

mod arena;
mod cells;
mod cut;
mod deform;
mod flight;
mod lane;
mod number;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_size() -> usize {
    size_of::<cells::Pair>()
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
