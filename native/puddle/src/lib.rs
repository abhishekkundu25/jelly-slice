//! Liquid on the table. See src/liquid/puddle.ts for its use. `node native/puddle/build.mjs` compiles it into
//! src/wasm/puddle.ts.
#![no_std]

mod chart;
mod flow;
mod lane;

use chart::{Frame, TILES, WIDEST};
use core::ptr::addr_of_mut;
use lane::F;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

/// Cells along an edge of the grid.
pub const CELLS: usize = 240;
/// Lists are read four at a time, so they end this much later.
pub const SPARE: usize = 8;
/// Liquids that can be on the table.
pub const KINDS: usize = 4;
pub const ALL: usize = CELLS * CELLS + CELLS + SPARE;
pub const MOST_DROPS: usize = 4096;

/// The first and last cells.
#[repr(C)]
#[derive(Clone, Copy, PartialEq)]
pub struct Area {
    pub x0: i32,
    pub z0: i32,
    pub x1: i32,
    pub z1: i32,
}

impl Area {
    pub const NONE: Area = Area { x0: 0, z0: 0, x1: -1, z1: -1 };

    pub fn grown(self, by: i32) -> Area {
        let last = CELLS as i32 - 1;
        Area { x0: (self.x0 - by).max(0), z0: (self.z0 - by).max(0), x1: (self.x1 + by).min(last), z1: (self.z1 + by).min(last) }
    }
}

/// The depths of one liquid in the chart, without a border.
pub type Plane = [f32; WIDEST * WIDEST + SPARE];

pub struct World {
    /// How many of the liquids below there are, and which. The first is the thickest.
    pub count: usize,
    pub kinds: [usize; KINDS],
    /// The depth of each liquid in each cell, and of all together.
    pub cells: [[f32; ALL]; KINDS],
    pub total: [f32; ALL],
    /// The depth at which it stands, a little different everywhere.
    pub grip: [f32; ALL],
    /// Not 0 where jelly stands.
    pub blocked: [u8; ALL],
    pub area: Area,
    /// How much of its depth can run in this step, and whether that is more than 0 anywhere in a row.
    pub free: [f32; ALL],
    pub runs: [bool; CELLS],
    /// What each cell gets in this step.
    pub gain: [[f32; ALL]; KINDS],
    /// The largest part of a difference in depth that evened out in the last step.
    pub share: f32,

    /// Loose liquid.
    pub place: [[f32; 3]; MOST_DROPS],
    pub volume: [f32; MOST_DROPS],
    pub kind: [u8; MOST_DROPS],
    pub frame: Frame,
    /// What was drawn last, and the next one before and after it is made smooth.
    pub drawn: [Plane; KINDS],
    pub rough: [Plane; KINDS],
    pub fresh: [Plane; KINDS],
    pub row: [f32; WIDEST + 2 * SPARE],
    pub under: [(u32, [f32; KINDS]); 8192],
    /// What was drawn last, four numbers for each cell.
    pub chart: [F; WIDEST * WIDEST],
    pub tops: [f32; TILES * TILES],
    pub tiles: [[u16; 2]; TILES * TILES],
    /// Whether a tile sends light to where it is seen.
    pub sends: [bool; TILES * TILES],
}

static mut WORLD: World = unsafe { core::mem::zeroed() };

fn world() -> &'static mut World {
    unsafe { &mut *addr_of_mut!(WORLD) }
}

macro_rules! addresses {
    ($($name:ident),*) => { $(
        #[unsafe(no_mangle)]
        pub extern "C" fn $name() -> *const u8 {
            addr_of_mut!(world().$name) as *const u8
        }
    )* };
}
addresses!(cells, total, grip, blocked, area, place, volume, kind, frame, chart, tops, tiles);

/// Numbers from one liquid to the next in `cells`.
#[unsafe(no_mangle)]
pub extern "C" fn stride() -> usize {
    ALL
}

/// Tells which liquids there are, as the bits of a number.
#[unsafe(no_mangle)]
pub extern "C" fn hold(kinds: u32) {
    let w = world();
    w.count = 0;
    for kind in (0..KINDS).filter(|kind| kinds >> kind & 1 == 1) {
        w.kinds[w.count] = kind;
        w.count += 1;
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn flow(steps: u32, spread: f32, stand: f32, creep: f32) -> f32 {
    flow::flow(world(), steps, spread, stand, creep)
}

#[unsafe(no_mangle)]
pub extern "C" fn draw(count: usize) -> bool {
    chart::draw(world(), count)
}
