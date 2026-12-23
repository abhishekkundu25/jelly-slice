//! Cuts a body in two or more. See `cutBody` in src/geometry/cut.ts, which hands over the arrays, and
//! bench/reference-geometry for the TypeScript that this must equal to the last bit.

mod build;
mod cap;
mod clip;
mod fracture;
mod frames;
mod lattice;
mod points;
mod triangulate;

use crate::number::{Vector, cross, dot, minus};
use crate::lane::sqrt;
use alloc::vec;
use alloc::vec::Vec;
use build::{Builder, Group, Piece};
use cap::{Cap, cap_loops};
use clip::{Clipped, Distances, Mesh, NONE, Welded, clip_surface, embed_points};
use fracture::Fracture;
use lattice::Grid;
use points::{Points, Sets, Source};

/// Typical edge length of surface triangles, in rest units: that of the body at hand.
static mut SPACING: f64 = 0.0;
#[inline(always)]
fn spacing() -> f64 {
    unsafe { SPACING }
}
/// Cells with less jelly than this are dropped unless a surface vertex needs them. Also in src/geometry/lattice.ts.
const MIN_FILL: f64 = 1e-4;
/// Pieces smaller or thinner than this stay part of their neighbour across the cut.
const MIN_PIECE_VOLUME: f64 = 0.0012;
const MIN_PIECE_THICKNESS: f64 = 0.01;
const MAX_ATTEMPTS: usize = 8;
/// Offsets along the normal to try when folds in the jelly tangle the outline of a cut, by the length of an edge.
const RETRY_SHIFTS: [f64; 5] = [0.0, 0.4, -0.4, 1.2, -1.2];

/// A body as TypeScript hands it over.
#[repr(C)]
pub struct Input {
    cell_size: f64,
    /// Volume of a cell.
    cube: f64,
    /// Typical edge length of surface triangles.
    spacing: f64,
    fracture: Fracture,
    vertex_count: u32,
    triangle_count: u32,
    node_count: u32,
    cell_count: u32,
    rest: *const [f32; 3],
    normal: *const [f32; 3],
    kind: *const u8,
    triangles: *const [u32; 3],
    cell: *const u32,
    uvw: *const [f32; 3],
    node_rest: *const [f32; 3],
    cells: *const [u32; 8],
    position: *const [f32; 3],
}

#[repr(C)]
pub struct Output {
    piece_count: u32,
    pieces: *const Piece,
    weld_count: u32,
    /// Piece and node of both ends.
    welds: *const [u32; 4],
}

enum Outcome {
    /// Nothing to cut off.
    Nothing,
    /// No clean face could be made here.
    Tangled,
    Cut(Output),
}

/// Returns null when there is nothing to cut.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cut_body(input: &Input) -> *const Output {
    fn list<'a, T>(from: *const T, count: u32) -> &'a [T] {
        unsafe { core::slice::from_raw_parts(from, count as usize) }
    }
    unsafe { SPACING = input.spacing };
    let mesh = Mesh {
        rest: list(input.rest, input.vertex_count),
        normal: list(input.normal, input.vertex_count),
        kind: list(input.kind, input.vertex_count),
        triangles: list(input.triangles, input.triangle_count),
        cell: list(input.cell, input.vertex_count),
        uvw: list(input.uvw, input.vertex_count),
    };
    let (node_rest, cells) = (list(input.node_rest, input.node_count), list(input.cells, input.cell_count));
    let source = Source {
        position: list(input.position, input.node_count), node_rest, cells, cell_size: input.cell_size,
        grid: Grid::of(node_rest, cells, input.cell_size),
    };
    let welded = Welded::of(&mesh);
    let mut points = embed_points(&mesh, &welded);
    for shift in RETRY_SHIFTS {
        match cut_once(&source, &mesh, &welded, &mut points, &input.fracture.shifted(shift * spacing()), input.cube) {
            Outcome::Tangled => continue,
            Outcome::Nothing => break,
            Outcome::Cut(output) => return vec![output].leak().as_ptr(),
        }
    }
    core::ptr::null()
}

fn cut_once(source: &Source, mesh: &Mesh, welded: &Welded, points: &mut Points, fracture: &Fracture, cube: f64) -> Outcome {
    points.truncate(welded.vertex_of.len());
    let mut distance = Distances::classify(source, points, fracture, &welded.corners);
    for _ in 0..MAX_ATTEMPTS {
        let Some(patches) = distance.find_patches(&welded.corners) else { return Outcome::Nothing };
        let clipped = clip_surface(source, mesh, welded, points, fracture, &mut distance, &patches);
        let Some(caps) = cap_loops(source, &clipped, points, fracture) else { return Outcome::Tangled };
        let mut groups = Groups::of(&clipped, &caps, &distance);
        let dust = groups.find_dust(&clipped, &points.rest, &caps);
        if dust.is_empty() {
            let builder = Builder::new(source, &clipped, points, &caps, fracture);
            let pieces: Vec<Piece> = groups.list.iter().map(|group| builder.build(group)).collect();
            if !pieces.iter().all(|piece| piece.is_filled(cube)) {
                return Outcome::Tangled;
            }
            let welds = groups.weld(&clipped, &caps, &pieces, source.position.len());
            return Outcome::Cut(Output {
                piece_count: pieces.len() as u32, pieces: pieces.leak().as_ptr(), weld_count: welds.len() as u32, welds: welds.leak().as_ptr(),
            });
        }
        for p in 0..patches.len() {
            if dust.contains(&groups.of_patch[groups.sets.find(patches[p]) as usize]) {
                distance.change_side(p);
            }
        }
    }
    Outcome::Nothing
}

/// Patches that caps hold together.
struct Groups {
    sets: Sets,
    /// Root of the patches to place in the list, or NONE.
    of_patch: Vec<u32>,
    list: Vec<Group>,
}

impl Groups {
    fn of(clipped: &Clipped, caps: &[Cap], distance: &Distances) -> Groups {
        let mut sets = Sets::new(distance.0.len());
        for cap in caps {
            let first = clipped.loop_patches[cap.loops[0]];
            for &chain in &cap.loops {
                sets.join(first.positive, clipped.loop_patches[chain].positive);
                sets.join(first.negative, clipped.loop_patches[chain].negative);
            }
        }
        let mut groups = Groups { of_patch: vec![NONE; distance.0.len()], sets, list: Vec::new() };
        for (t, corners) in clipped.corners.iter().enumerate() {
            if corners[0] != NONE {
                groups.at(clipped.triangle_patch[t], distance).triangles.push(t as u32);
            }
        }
        for (c, cap) in caps.iter().enumerate() {
            let first = clipped.loop_patches[cap.loops[0]];
            groups.at(first.positive, distance).caps.push(c);
            groups.at(first.negative, distance).caps.push(c);
        }
        groups
    }

    fn at(&mut self, patch: u32, distance: &Distances) -> &mut Group {
        let root = self.sets.find(patch);
        let place = &mut self.of_patch[root as usize];
        if *place == NONE {
            *place = self.list.len() as u32;
            let side = if distance.is_below(root) { -1.0 } else { 1.0 };
            self.list.push(Group { side, triangles: Vec::with_capacity(1024), caps: Vec::new() });
        }
        &mut self.list[*place as usize]
    }

    /// The groups on one side that are too small to be bodies.
    fn find_dust(&self, clipped: &Clipped, rest: &[Vector], caps: &[Cap]) -> Vec<u32> {
        let measure = |t: &[u32; 3]| {
            let [a, b, c] = t.map(|p| rest[p as usize]);
            let n = cross(minus(b, a), minus(c, a));
            [dot(n, a) / 6.0, sqrt(dot(n, n)) / 2.0]
        };
        let add = |sum: [f64; 2], part: [f64; 2]| [sum[0] + part[0], sum[1] + part[1]];
        let cap_sizes: Vec<[f64; 2]> = caps.iter().map(|cap| cap.triangles.iter().map(measure).fold([0.0; 2], add)).collect();
        for side in [1.0, -1.0] {
            let dust: Vec<u32> = (0..).zip(&self.list).filter(|(_, group)| {
                if group.side != side {
                    return false;
                }
                let skin = group.triangles.iter().map(|&t| measure(&clipped.corners[t as usize])).fold([0.0; 2], add);
                let [volume, area] = group.caps.iter().fold(skin, |sum, &c| [sum[0] - side * cap_sizes[c][0], sum[1] + cap_sizes[c][1]]);
                volume < MIN_PIECE_VOLUME || (2.0 * volume) / area < MIN_PIECE_THICKNESS
            }).map(|(place, _)| place).collect();
            if !dust.is_empty() {
                return dust;
            }
        }
        Vec::new()
    }

    /// Joins the copies of each node on both sides of every cap.
    fn weld(&mut self, clipped: &Clipped, caps: &[Cap], pieces: &[Piece], node_count: usize) -> Vec<[u32; 4]> {
        let mut welds = Vec::new();
        let mut joined: Vec<[u32; 2]> = Vec::new();
        for cap in caps {
            let first = clipped.loop_patches[cap.loops[0]];
            let ends = [first.positive, first.negative].map(|patch| self.of_patch[self.sets.find(patch) as usize]);
            if joined.contains(&ends) {
                continue;
            }
            joined.push(ends);
            let [a, b] = ends;
            let mut copy = vec![NONE; node_count];
            for (node, &from) in (0..).zip(pieces[b as usize].source_nodes()) {
                copy[from as usize] = node;
            }
            for (node, &from) in (0..).zip(pieces[a as usize].source_nodes()) {
                if copy[from as usize] != NONE {
                    welds.push([a, node, b, copy[from as usize]]);
                }
            }
        }
        welds
    }
}
