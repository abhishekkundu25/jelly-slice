//! All state of the solver, in one block of static memory, so that views on it stay good for ever.

use crate::lane::V;
use crate::places::{MOST_POINTS, Piece, Within};
use crate::spread::{Form, MOST_CORNERS};
use crate::walls::{Mould, Solid};

/// How far two particles in liquid at rest are apart. The same as in src/liquid/loose.ts.
pub const GAP: f32 = 0.052;
/// Particles that are nearer than this act on each other.
pub const REACH: f32 = 2.1 * GAP;
pub const VOLUME: f32 = GAP * GAP * GAP;
pub const MOST: usize = 4096;
pub const MOST_PAIRS: usize = 30 * MOST;
pub const MOST_KINDS: usize = 8;
pub const MOST_SOLIDS: usize = 128;
pub const MOST_SIDES: usize = 2048;
pub const MOST_MOULDS: usize = 24;
/// Walls that one particle can feel: two of jelly, and the table.
pub const WALLS: usize = 3;
pub const TABLE: usize = 2;

/// How one liquid moves. The same order as in src/liquid/loose.ts.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Kind {
    /// Kinematic viscosity.
    pub thick: f32,
    /// Surface tension by density.
    pub tension: f32,
}

pub const NOBODY: u8 = u8::MAX;
pub const LOST: V = V::ALL_BELOW;

/// The plane of a wall next to a particle: `normal`, with the place along it in the fourth lane, and how it moves.
#[derive(Clone, Copy)]
pub struct Wall {
    pub plane: V,
    pub speed: V,
}

#[repr(C, align(64))]
pub struct World {
    // What TypeScript sees.
    pub place: [f32; 3 * MOST],
    pub speed: [f32; 3 * MOST],
    pub volume: [f32; MOST],
    pub kind: [u8; MOST],
    pub wall: [f32; 4 * MOST],
    pub floor: [f32; MOST],
    pub pair: [u32; MOST_PAIRS],
    pub close: [f32; MOST_PAIRS],
    pub kinds: [Kind; MOST_KINDS],
    pub solids: [Solid; MOST_SOLIDS],
    pub sides: [V; MOST_SIDES],
    /// How much of each particle should go to the puddle now, as it is only a coat on a jelly.
    pub dry: [f32; MOST],
    pub taken: [f64; MOST_SOLIDS],
    pub moulds: [Mould; MOST_MOULDS],
    pub form: Form,
    /// A row can be read and written three numbers beyond its end.
    pub shares: [f32; MOST_CORNERS + 3],
    pub piece: Piece,
    pub points: [[f32; 3]; MOST_POINTS],
    pub found: [[f32; 3]; MOST],
    pub within: Within,
    /// The walls and volumes for the picture.
    pub shown_wall: [f32; 4 * MOST],
    pub shown_volume: [f32; MOST],
    pub cling: [crate::cling::Cling; MOST],

    pub count: usize,
    pub pairs: usize,
    pub solid_count: usize,
    pub weight: f32,
    /// No more particles than this, or 0 for `MOST`.
    pub most: usize,
    /// Whether there is no table below, see `step`.
    pub flies: bool,

    pub x: [V; MOST],
    pub v: [V; MOST],
    /// Mass, where 1 is that of a whole particle.
    pub mass: [f32; MOST],
    pub walls: [[Wall; WALLS]; MOST],
    /// The pieces that both walls of jelly next to a particle belong to, or `NOBODY`. The first is the nearest piece also
    /// where that is out of reach.
    pub whose: [[u8; 2]; MOST],
    /// How far a particle can go until its walls have to be looked up again: along each of those two pieces, and towards
    /// all others, however these come. `LOST` if they have to be now.
    pub free: [V; MOST],
    /// How fast any part of a piece moves at most.
    pub stir: f32,
    /// The keys of the pieces of the last step.
    pub keys: [f32; MOST_SOLIDS],
    pub key_count: usize,
    pub press: [f32; MOST],
    /// Whether the wall next to it is the outside of a jelly, and not its pocket or the table.
    pub coats: [bool; MOST],
    pub rest: crate::rest::Rest,
    /// Where each was when `rest` began to look.
    pub was: [V; MOST],

    // For one step.
    pub run: [Run; MOST],
    pub runs: usize,
    /// Of each pair: the way from the second to the first, as long as the kernel is steep.
    pub push: [V; MOST_PAIRS],
    /// What couples their speeds, by the square of that.
    pub drag: [f32; MOST_PAIRS],
    /// Slope of the density at a particle, and the density itself.
    pub grad: [V; MOST],
    /// Force on it, and how much its pressure moves the others.
    pub force: [V; MOST],
    pub dense: [f32; MOST],
    /// How much a change of its density changes its pressure.
    pub stiff: [f32; MOST],
    /// Acceleration by the tension of the surface as a whole.
    pub round: [V; MOST],
    /// Of each wall: slope of the density, drag along it and across it.
    pub meets: [[V; WALLS]; MOST],
    /// Of use to more than one loop, for different things.
    pub a: [V; MOST],
    pub b: [V; MOST],
    pub c: [V; MOST],
    pub change: [f32; MOST],

    // For the search.
    pub start: [u32; crate::pairs::BUCKETS + 1],
    pub bucket: [u16; MOST],
    /// Numbers of particles, in the upper half as in a pair.
    pub sorted: [u32; MOST + 4],
    pub sx: [f32; MOST + 4],
    pub sy: [f32; MOST + 4],
    pub sz: [f32; MOST + 4],

    // For what is in open pockets.
    pub tried: [[f32; 3]; MOST],
    /// How far each particle stands out of the opening it is in or in front of, or the most that a neighbour of it does.
    pub out: [f32; MOST],
    /// Those near an opening.
    pub rim: [u16; MOST],
    pub rims: usize,

    // For the thickness.
    /// How much its neighbours drag it along x, y and z, and then the speed that a force gives it if they stand still.
    pub alone: [V; MOST],
}

/// The pairs of one particle, which lie next to each other.
#[derive(Clone, Copy)]
pub struct Run {
    pub i: u32,
    pub end: u32,
}
