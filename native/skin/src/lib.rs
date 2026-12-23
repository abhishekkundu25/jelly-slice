//! The surface of loose liquid, from particles to triangles. `node native/skin/build.mjs` compiles it into src/wasm/skin.ts.
//!
//! Every particle spreads its volume over a smooth kernel, and the surface is where the sum is one half (`field.rs`).
//! That alone would lose drops, threads and sheets thinner than the kernel, so each particle first finds out how
//! its neighbours lie and makes itself as much heavier as keeps the volume there (`weigh.rs`). Surface nets turn the
//! sum into triangles (`net.rs`).
#![no_std]
#![allow(clippy::missing_safety_doc)]

mod balls;
mod carry;
mod field;
mod grid;
mod jelly;
mod lane;
mod net;
mod weigh;

use core::arch::wasm32::{memory_grow, memory_size};
use core::ptr::{addr_of, null_mut};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

/// What TypeScript writes and reads. All lengths are in cells of the grid, except in here.
#[repr(C)]
pub struct Lists {
    pub place: *mut [f32; 3],
    pub volume: *mut f32,
    pub kind: *mut u8,
    /// Normal and place along it of the wall next to each particle, or zeros.
    pub wall: *mut [f32; 4],
    pub position: *mut [f32; 3],
    pub normal: *mut [i16; 4],
    pub code: *mut f32,
    pub index: *mut u32,
    pub vertices: usize,
    pub indices: usize,
    pub low: [f32; 3],
    pub high: [f32; 3],
    /// The code of a vertex of each kind of liquid.
    pub codes: [f32; 8],
    /// Whether the codes differ from those of the call before.
    pub recoded: u32,
    /// Where the vertices of the jelly go, `jelly::CHUNK` at most.
    pub jelly_place: *mut [f32; 3],
    pub jelly_normal: *mut [f32; 3],
    /// How each particle goes on, and how each vertex does.
    pub cling: *mut carry::Cling,
    pub motion: *mut carry::Motion,
}

pub struct Skin {
    pub lists: Lists,
    pub most_vertices: usize,
    pub work: net::Work,
    /// Edge of a cell.
    pub cell: f32,
    pub count: usize,
    pub near: weigh::Near,
    pub groups: field::Groups,
    pub field: field::Field,
    pub jelly: jelly::Jelly,
    pub balls: balls::Balls,
    pub carry: carry::Carry,
    /// The kind that all vertices have, or -1.
    pub coded: i32,
    pub coded_vertices: usize,
}

static mut SKIN: Skin = unsafe { core::mem::zeroed() };

unsafe extern "C" {
    static __heap_base: u8;
}

/// Hands out memory that is never given back.
pub struct Room(usize);

impl Room {
    unsafe fn take<T>(&mut self, count: usize) -> *mut T {
        let start = (self.0 + 63) & !63;
        self.0 = start + count * size_of::<T>();
        let have = memory_size(0) << 16;
        if self.0 > have && memory_grow(0, (self.0 - have).div_ceil(1 << 16)) == usize::MAX {
            return null_mut();
        }
        start as *mut T
    }
}

/// Makes room for this much. Call it once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn make(particles: usize, vertices: usize, blocks: usize) -> *const Lists {
    unsafe {
        let skin = &mut *(&raw mut SKIN);
        let mut room = Room(addr_of!(__heap_base) as usize);
        let l = &mut skin.lists;
        l.place = room.take(particles);
        l.volume = room.take(particles);
        l.kind = room.take(particles);
        l.wall = room.take(particles);
        l.position = room.take(vertices + 4);
        l.normal = room.take(vertices + 4);
        l.code = room.take(vertices);
        l.index = room.take(6 * vertices);
        skin.work = net::Work { ways: [room.take(vertices), room.take(vertices)], kept: room.take(vertices), quads: room.take(3 * vertices) };
        skin.most_vertices = vertices;
        skin.near = weigh::Near::new(&mut room, particles);
        skin.groups = field::Groups::new(&mut room, particles);
        skin.field = field::Field::new(&mut room, blocks);
        skin.balls = balls::Balls::new(&mut room);
        skin.jelly = jelly::Jelly::new(&mut room, particles);
        (l.jelly_place, l.jelly_normal) = (skin.jelly.place, skin.jelly.normal);
        l.cling = room.take(particles);
        l.motion = room.take(vertices);
        skin.carry = carry::Carry::new(&mut room, particles);
        skin.coded = -1;
        &skin.lists
    }
}

/// Starts with the first `count` particles, and looks for jelly in cells with this edge.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn begin(count: usize, edge: f32) {
    unsafe {
        let skin = &mut *(&raw mut SKIN);
        skin.count = count;
        skin.jelly.begin(&skin.lists, count, edge);
    }
}

/// Takes some vertices of jelly from the lists for them.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn add_jelly(count: usize) {
    unsafe { (*(&raw mut SKIN)).jelly.add(count) }
}

/// Makes the surface. `cell` is the edge of a cell of the grid, and `off` how far from walls the liquid ends.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wrap(cell: f32, off: f32) {
    unsafe {
        let skin = &mut *(&raw mut SKIN);
        skin.cell = cell;
        skin.lists.vertices = 0;
        skin.lists.indices = 0;
        skin.lists.low = [f32::INFINITY; 3];
        skin.lists.high = [f32::NEG_INFINITY; 3];
        skin.jelly.end(&mut skin.lists, skin.count);
        skin.near.sort(&skin.lists, skin.count, cell);
        field::spread(skin, off / cell);
        net::net(skin);
        balls::draw(skin, off);
        net::paint(skin);
    }
}

/// Finds how each vertex of the surface goes on, from `cling`. `gap` is how far particles are apart.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn carry(gap: f32) {
    unsafe {
        let skin = &mut *(&raw mut SKIN);
        skin.carry.carry(&skin.lists, skin.count, gap);
    }
}

/// The codes of the vertices are somebody else's by now.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn forget_codes() {
    unsafe { (*(&raw mut SKIN)).coded = -1 }
}
