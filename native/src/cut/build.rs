//! Makes a body of every group of patches that hang together.

use super::MIN_FILL;
use super::cap::Cap;
use super::clip::{Clipped, NONE};
use super::fracture::Fracture;
use super::frames::{Frame, node_frames, sample};
use super::lattice::Volumes;
use super::points::{Place, Points, Source};
use crate::lane::sqrt;
use crate::number::{Vector, cross, dot, minus, wide};
use alloc::vec;
use alloc::vec::Vec;

/// A vertex whose own cell went away may bind to a neighbour this far outside it, in cells.
const REBIND_REACH: f64 = 0.03;
/// Largest change of a rest normal, as a tangent, that hides the seam of a fresh cut.
const MAX_NORMAL_SHIFT: f64 = 0.35;

pub struct Group {
    /// 1 or -1.
    pub side: f64,
    pub triangles: Vec<u32>,
    pub caps: Vec<usize>,
}

/// One piece as TypeScript reads it: lengths, then addresses.
#[repr(C)]
pub struct Piece {
    pub volume: f64,
    pub side: i32,
    pub vertex_count: u32,
    pub triangle_count: u32,
    pub node_count: u32,
    pub cell_count: u32,
    pub rest: *const [f32; 3],
    pub normal: *const [f32; 3],
    pub kind: *const u8,
    pub triangles: *const [u32; 3],
    pub cell: *const u32,
    pub uvw: *const [f32; 3],
    pub node_rest: *const [f32; 3],
    pub cells: *const [u32; 8],
    pub fill: *const f32,
    pub source_node: *const u32,
}

impl Piece {
    pub fn source_nodes(&self) -> &[u32] {
        unsafe { core::slice::from_raw_parts(self.source_node, self.node_count as usize) }
    }

    /// False if part of the piece lies outside its lattice, as when a cap bulges out of crushed cells.
    pub fn is_filled(&self, cube: f64) -> bool {
        let fill = unsafe { core::slice::from_raw_parts(self.fill, self.cell_count as usize) };
        let sum = fill.iter().fold(0.0, |sum, &part| sum + part as f64);
        let slack = 0.008 * self.volume + fill.len() as f64 * MIN_FILL * cube;
        (sum * cube - self.volume).abs() < slack
    }
}

/// What all pieces of a cut have in common.
pub struct Builder<'a> {
    source: &'a Source<'a>,
    clipped: &'a Clipped,
    points: &'a Points,
    caps: &'a [Cap],
    /// The kind of a new face.
    kind: u8,
    frames: Vec<Frame>,
    /// World normals of the fracture at every point of the cut, towards the positive side.
    cap_normals: Vec<Vector>,
}

/// The mesh of a piece while it is made.
struct Skin {
    /// Point and old vertex of every new vertex, skin first. Vertices of the caps have no old vertex.
    point: Vec<u32>,
    from: Vec<u32>,
    triangles: Vec<[u32; 3]>,
    rest: Vec<[f32; 3]>,
}

struct Cells {
    cell: Vec<u32>,
    uvw: Vec<[f32; 3]>,
    node_rest: Vec<[f32; 3]>,
    cells: Vec<[u32; 8]>,
    fill: Vec<f32>,
    source_node: Vec<u32>,
}

fn leak<T>(list: Vec<T>) -> *const T {
    // The arena keeps it until the next cut.
    list.leak().as_ptr()
}

fn unit(v: Vector) -> Option<[f32; 3]> {
    let length = sqrt(dot(v, v));
    if length > 1e-12 { Some(v.map(|x| (x / length) as f32)) } else { None }
}

impl<'a> Builder<'a> {
    pub fn new(source: &'a Source, clipped: &'a Clipped, points: &'a Points, caps: &'a [Cap], fracture: &Fracture) -> Builder<'a> {
        let position: Vec<Vector> = source.position.iter().map(|&p| wide(p)).collect();
        Builder {
            source, clipped, points, caps,
            kind: if fracture.reach > 0.0 { 2 } else { 1 },
            frames: node_frames(source.cells, source.cell_size, &position),
            cap_normals: points.world[clipped.first_cut_point..].iter().map(|&p| fracture.normal_at(p)).collect(),
        }
    }

    pub fn build(&self, group: &Group) -> Piece {
        let skin = self.mesh(group);
        let lattice = self.lattice(&skin);
        let position: Vec<Vector> = lattice.source_node.iter().map(|&n| wide(self.source.position[n as usize])).collect();
        let frames = node_frames(&lattice.cells, self.source.cell_size, &position);
        let mut normal: Vec<[f32; 3]> = Vec::with_capacity(skin.point.len());
        normal.extend(skin.from.iter().map(|&v| self.clipped.vertex_normal[v as usize].map(|x| x as f32)));
        self.match_seam(&skin, &lattice, &frames, &mut normal);
        self.add_cap_normals(group, &skin, &lattice, &frames, &mut normal);
        let mut kind = vec![self.kind; skin.point.len()];
        for (kind, &v) in kind.iter_mut().zip(&skin.from) {
            *kind = self.clipped.vertex_kind[v as usize];
        }
        Piece {
            volume: enclosed_volume(&skin.rest, &skin.triangles),
            side: group.side as i32,
            vertex_count: skin.point.len() as u32,
            triangle_count: skin.triangles.len() as u32,
            node_count: lattice.node_rest.len() as u32,
            cell_count: lattice.cells.len() as u32,
            rest: leak(skin.rest),
            normal: leak(normal),
            kind: leak(kind),
            triangles: leak(skin.triangles),
            cell: leak(lattice.cell),
            uvw: leak(lattice.uvw),
            node_rest: leak(lattice.node_rest),
            cells: leak(lattice.cells),
            fill: leak(lattice.fill),
            source_node: leak(lattice.source_node),
        }
    }

    fn mesh(&self, group: &Group) -> Skin {
        let Clipped { corners, corner_vertex, vertex_kind, first_cut_point, .. } = self.clipped;
        let triangle_count = group.triangles.len() + group.caps.iter().map(|&c| self.caps[c].triangles.len()).sum::<usize>();
        // A closed mesh has half as many points as triangles, and seams add some.
        let mut skin = Skin {
            point: Vec::with_capacity(triangle_count),
            from: Vec::with_capacity(triangle_count),
            triangles: Vec::with_capacity(triangle_count),
            rest: Vec::new(),
        };
        let mut new_vertex = vec![NONE; vertex_kind.len()];
        for &t in &group.triangles {
            let (points, vertices) = (corners[t as usize], corner_vertex[t as usize]);
            skin.triangles.push(core::array::from_fn(|k| {
                let new = &mut new_vertex[vertices[k] as usize];
                if *new == NONE {
                    *new = skin.point.len() as u32;
                    skin.point.push(points[k]);
                    skin.from.push(vertices[k]);
                }
                *new
            }));
        }
        let mut cap_vertex = vec![NONE; self.points.len() - first_cut_point];
        for &c in &group.caps {
            for &[a, b, c] in &self.caps[c].triangles {
                skin.triangles.push((if group.side < 0.0 { [a, b, c] } else { [a, c, b] }).map(|p| {
                    let new = &mut cap_vertex[p as usize - first_cut_point];
                    if *new == NONE {
                        *new = skin.point.len() as u32;
                        skin.point.push(p);
                    }
                    *new
                }));
            }
        }
        skin.rest = skin.point.iter().map(|&p| self.points.rest[p as usize].map(|x| x as f32)).collect();
        skin
    }

    fn lattice(&self, skin: &Skin) -> Cells {
        let Source { grid, cells: old_cells, node_rest: old_rest, cell_size, .. } = self.source;
        let mut volumes = Volumes::of(grid);
        volumes.add(&skin.rest, &skin.triangles);
        let mut cell_fill = volumes.fill(old_cells.len());
        let mut cell: Vec<u32> = Vec::with_capacity(skin.point.len());
        for (&p, &rest) in skin.point.iter().zip(&skin.rest) {
            let mut c = self.points.place[p as usize].cell;
            if cell_fill[c as usize] == 0.0 {
                let near = grid.nearest(wide(rest), |cell| cell >= 0 && cell_fill[cell as usize] > 0.0);
                if near.excess < REBIND_REACH {
                    c = near.cell as u32;
                } else {
                    cell_fill[c as usize] = MIN_FILL;
                }
            }
            cell.push(c);
        }

        let mut new_cell = vec![NONE; old_cells.len()];
        let mut new_node = vec![NONE; old_rest.len()];
        let mut cells = Vec::with_capacity(old_cells.len());
        let mut fill = Vec::with_capacity(old_cells.len());
        let mut source_node = Vec::with_capacity(old_rest.len());
        for (c, corners) in old_cells.iter().enumerate() {
            if cell_fill[c] == 0.0 {
                continue;
            }
            new_cell[c] = cells.len() as u32;
            fill.push(cell_fill[c] as f32);
            cells.push(corners.map(|from| {
                let new = &mut new_node[from as usize];
                if *new == NONE {
                    *new = source_node.len() as u32;
                    source_node.push(from);
                }
                *new
            }));
        }
        let uvw = cell.iter().zip(&skin.point).zip(&skin.rest).map(|((&c, &p), &rest)| {
            let place = &self.points.place[p as usize];
            if c == place.cell {
                return place.uvw.map(|x| x as f32);
            }
            let (rest, node) = (wide(rest), wide(old_rest[old_cells[c as usize][0] as usize]));
            core::array::from_fn(|k| ((rest[k] - node[k]) / cell_size) as f32)
        }).collect();
        for c in &mut cell {
            *c = new_cell[*c as usize];
        }
        Cells { cell, uvw, node_rest: source_node.iter().map(|&n| old_rest[n as usize]).collect(), cells, fill, source_node }
    }

    /// Nodes at the cut have lost neighbours, which shifts their averaged gradients. Rest normals there absorb the
    /// difference, so the skin looks the same just before and just after the cut.
    fn match_seam(&self, skin: &Skin, lattice: &Cells, frames: &[Frame], normal: &mut [[f32; 3]]) {
        let is_changed: Vec<bool> = lattice.source_node.iter().zip(frames).map(|(&from, frame)| {
            let before = self.frames[from as usize].as_flattened();
            frame.as_flattened().iter().zip(before).any(|(a, b)| (a - b).abs() > 1e-6)
        }).collect();
        let is_affected: Vec<bool> = lattice.cells.iter().map(|corners| corners.iter().any(|&n| is_changed[n as usize])).collect();
        for (v, normal) in normal.iter_mut().enumerate() {
            let cell = lattice.cell[v] as usize;
            if !is_affected[cell] {
                continue;
            }
            let Place { cell: old_cell, uvw } = self.points.place[skin.point[v] as usize];
            let before = sample(&self.frames, &self.source.cells[old_cell as usize], uvw);
            let after = sample(frames, &lattice.cells[cell], wide(lattice.uvw[v]));
            let rest = wide(*normal);
            let world = apply_cofactor(&before, rest);
            let n = after.map(|column| dot(column, world));
            let along = dot(n, rest);
            if !(along > 0.0) {
                continue;
            }
            let shift: Vector = core::array::from_fn(|k| n[k] / along - rest[k]);
            let size = sqrt(dot(shift, shift));
            let scale = if size > MAX_NORMAL_SHIFT { MAX_NORMAL_SHIFT / size } else { 1.0 };
            if let Some(turned) = unit(core::array::from_fn(|k| rest[k] + scale * shift[k])) {
                *normal = turned;
            }
        }
    }

    /// Pulls the world normals of the cut back to rest space with the same gradients that `deformSurface` uses.
    /// Falls back to the normal of the rest triangles where the cells are crushed.
    fn add_cap_normals(&self, group: &Group, skin: &Skin, lattice: &Cells, frames: &[Frame], normal: &mut Vec<[f32; 3]>) {
        let skin_count = skin.from.len();
        let mut flat = vec![[0.0; 3]; skin.point.len() - skin_count];
        for t in &skin.triangles[group.triangles.len()..] {
            let [a, b, c] = t.map(|v| wide(skin.rest[v as usize]));
            let n = cross(minus(b, a), minus(c, a));
            for &v in t {
                for k in 0..3 {
                    flat[v as usize - skin_count][k] += n[k];
                }
            }
        }
        for (v, flat) in (skin_count..).zip(flat) {
            let world = self.cap_normals[skin.point[v] as usize - self.clipped.first_cut_point].map(|x| -group.side * x);
            let frame = sample(frames, &lattice.cells[lattice.cell[v] as usize], wide(lattice.uvw[v]));
            let pulled = unit(frame.map(|column| dot(column, world)));
            let is_right = pulled.is_some_and(|n| dot(wide(n), flat) > 0.75 * sqrt(dot(flat, flat)));
            normal.push(if is_right { pulled } else { unit(flat).or(pulled) }.unwrap_or([0.0, 1.0, 0.0]));
        }
    }
}

fn apply_cofactor([a, b, c]: &Frame, [x, y, z]: Vector) -> Vector {
    [
        x * (b[1] * c[2] - b[2] * c[1]) + y * (c[1] * a[2] - c[2] * a[1]) + z * (a[1] * b[2] - a[2] * b[1]),
        x * (b[2] * c[0] - b[0] * c[2]) + y * (c[2] * a[0] - c[0] * a[2]) + z * (a[2] * b[0] - a[0] * b[2]),
        x * (b[0] * c[1] - b[1] * c[0]) + y * (c[0] * a[1] - c[1] * a[0]) + z * (a[0] * b[1] - a[1] * b[0]),
    ]
}

fn enclosed_volume(rest: &[[f32; 3]], triangles: &[[u32; 3]]) -> f64 {
    let sum = triangles.iter().fold(0.0, |sum, t| {
        let [a, b, c] = t.map(|v| wide(rest[v as usize]));
        sum + dot(a, cross(b, c))
    });
    sum / 6.0
}
