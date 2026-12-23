//! The state shared with src/physics. TypeScript allocates it and fills it in; see `Pool` there for what
//! each array holds. The field order must match `ARRAYS` and the record layouts in src/physics/native.ts.

use crate::cells::Pair;
use crate::search::Spot;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Arrays {
    pub x: *mut f64,
    pub prev: *mut f64,
    pub v: *mut f64,
    pub inv_mass: *mut f64,
    pub cells: *const u32,
    pub cell_volume: *const f64,
    pub cell_drag: *const f64,
    pub cell_scale: *const f64,
    pub gradient: *mut f64,
    pub creep: *mut f64,
    pub stretch: *mut f64,
    pub stretch_mean: *mut f64,
    pub stretch_spread: *mut f64,
    pub stretch_angle: *mut f64,
    pub node_stretch: *mut f64,
    pub pairs: *mut Pair,
    pub bodies: *mut Body,
    pub contact_cell: *const u32,
    pub contact_weight: *const f64,
    /// Where the corners of each contact point are in the arrays of nodes, in bytes.
    pub contact_corner: *mut [u32; 8],
    pub contact_push: *mut f64,
    pub contact_inverse: *mut f64,
    pub contact_rest_normal: *const f64,
    pub contact_point: *mut f64,
    pub contact_normal: *mut f64,
    pub contact_area: *const f64,
    pub table_load: *mut f64,
    pub table_anchor: *mut f64,
    pub table_grip: *mut f64,
    pub table: *mut Standing,
    /// The same contacts, level by level.
    pub table_order: *mut Standing,
    /// Room for `schedule_table`: one per node and two times one per contact.
    pub node_level: *mut u32,
    pub table_level: *mut u32,
    pub level_start: *mut u32,
    pub last_load: *mut f64,
    pub joints: *mut Joint,
    pub tools: *const Tool,
    pub touches: *const Touch,
    pub cluster_start: *const u32,
    pub cluster_node: *const u32,
    pub grabs: *mut Grab,
    pub held: *const Held,
    pub last_body: *mut u32,
    pub last_vertex: *mut u32,
    pub hash_head: *mut u32,
    pub spots: *mut Spot,
    pub meshes: *mut Mesh,
    pub near: *const f64,
    /// Something to know about each two bodies.
    pub keep: *mut u8,
    pub links: *mut [u32; 2],
    pub cell_welded: *const u8,
}

/// The skin of a body, for the search between bodies.
#[repr(C)]
pub struct Mesh {
    /// One over the size of a cell.
    pub scale: f64,
    /// Result of the latest search around a point.
    pub nearest_distance: f64,
    pub nearest_vertex: u32,
    pub id: u32,
    pub sparse_count: u32,
    /// Vertices of the contact points.
    pub contacts: *const u32,
    pub rest: *const [f32; 3],
    pub triangles: *const [u32; 3],
    pub cell: *const u32,
    pub uvw: *const [f32; 3],
    pub seamless: *const u32,
    pub ring_start: *const u32,
    pub ring_triangles: *const u32,
    /// Deformed surface. A vertex is up to date only if its stamp is that of the current search.
    pub position: *mut [f32; 3],
    pub stamp: *mut u32,
    pad: u32,
}

#[repr(C)]
pub struct Body {
    pub first_node: u32,
    pub node_count: u32,
    pub first_cell: u32,
    pub cell_count: u32,
    pub first_contact: u32,
    pub contact_count: u32,
    pub asleep: u32,
    pub large: u32,
    /// Whether some node has no mass.
    pub loose: u32,
    unused: u32,
    pub welded: f64,
    pub slick: f64,
    pub seal: f64,
    /// `seal ** 4` as JavaScript rounds it.
    pub seal4: f64,
    pub top_speed: f64,
    pub spread: f64,
    pub drift: [f64; 3],
    pub low: [f64; 3],
    pub high: [f64; 3],
    pub since_touch: [f64; 3],
    pub since_impact: f64,
}

/// A contact point that may reach the table.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Standing {
    pub contact: u32,
    pub body: u32,
}

/// A contact between two bodies.
#[repr(C)]
pub struct Joint {
    pub weights: [[f64; 8]; 2],
    pub normal: [f64; 3],
    pub anchor: [f64; 3],
    pub speed: f64,
    pub inverse: [f64; 2],
    pub cell: [u32; 2],
    pub body: [u32; 2],
    pub slot: u32,
    pub wait: u32,
}

#[repr(C)]
pub struct Tool {
    pub slab: u32,
    pub standing: u32,
    pub radius: f64,
    pub center: [f64; 3],
    pub velocity: [f64; 3],
    pub half: [f64; 3],
    pub axis: [[f64; 3]; 3],
}

/// A contact point that may reach a tool.
#[repr(C)]
pub struct Touch {
    pub contact: u32,
    pub tool: u32,
    pub body: u32,
    pub face: u32,
}

#[repr(C)]
pub struct Grab {
    pub handle: [f64; 3],
    pub target: [f64; 3],
    pub limit: f64,
    pub first: u32,
    pub count: u32,
}

#[repr(C)]
pub struct Held {
    pub node: u32,
    pad: u32,
    pub weight: f64,
    pub offset: [f64; 3],
}

#[repr(C)]
pub struct Counts {
    pub pairs: u32,
    pub bodies: u32,
    pub table: u32,
    pub joints: u32,
    pub touches: u32,
    pub clusters: u32,
    pub grabs: u32,
    /// Entries in `near`.
    pub near: u32,
}

#[repr(C)]
pub struct World {
    pub arrays: Arrays,
    pub counts: Counts,
}

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    pub fn hypot2(x: f64, y: f64) -> f64;
    pub fn hypot3(x: f64, y: f64, z: f64) -> f64;
    pub fn impact(body: u32, against: u32, speed: f64, x: f64, y: f64, z: f64);
    /// Makes sure that this many joints fit.
    pub fn room_for_joints(count: u32);
}

impl World {
    #[inline(always)]
    pub unsafe fn bodies(&self) -> &'static mut [Body] {
        unsafe { core::slice::from_raw_parts_mut(self.arrays.bodies, self.counts.bodies as usize) }
    }
    #[inline(always)]
    pub unsafe fn corners(&self, cell: u32) -> &'static [u32; 8] {
        unsafe { &*(self.arrays.cells.add(8 * cell as usize) as *const [u32; 8]) }
    }
}
