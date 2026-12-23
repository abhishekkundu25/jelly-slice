//! Everything that the simulation derives once from the rest shape of a body. See `Body` in src/physics/body.ts,
//! and bench/reference/physics/body.ts for the TypeScript that this must equal to the last bit.

use crate::lane::{V, max, min};
use crate::number::{cross, hypot3, hypot3_pair, minus, round, wide};
use alloc::vec;
use alloc::vec::Vec;
use core::arch::wasm32::*;

const MIN_FILL: f64 = 0.08;
/// Lightest node, as a share of a full cell. Lighter ones would be flung about by any contact in their cell.
const MIN_NODE_MASS: f64 = 0.05;
/// Contact points closer than this share of a cell, with the same facing, are merged.
const CONTACT_SPACING: f64 = 0.12;
/// The same for the points that are tested against other bodies, which cost far more.
const SPARSE_SPACING: f64 = 1.25;
/// Bodies with at least this many cells are heavy and few, so they get closer points. Fewer let them sink into each other.
const LARGE: usize = 200;
const LARGE_SPARSE_SPACING: f64 = 0.7;
/// A further vertex is added only if it reaches this much further out, as a share of a cell.
const REACH_GAIN: f64 = 0.02;

/// A shape as TypeScript hands it over.
#[repr(C)]
pub struct Shape {
    cell_size: f64,
    /// Volume of a cell.
    cube: f64,
    vertex_count: u32,
    triangle_count: u32,
    node_count: u32,
    cell_count: u32,
    rest: *const [f32; 3],
    normal: *const [f32; 3],
    triangles: *const [u32; 3],
    cell: *const u32,
    uvw: *const [f32; 3],
    cells: *const [u32; 8],
    fill: *const f32,
}

/// The addresses that `Body` reads, in the same order.
#[repr(C)]
pub struct Derived {
    mass: f64,
    contact_count: u32,
    sparse_count: u32,
    node_mass: *const f64,
    cell_volume: *const f64,
    seamless: *const u32,
    ring_start: *const u32,
    ring_triangles: *const u32,
    cell_triangle_start: *const u32,
    cell_triangles: *const u32,
    contacts: *const u32,
    contact_area: *const f64,
}

fn leak<T>(list: Vec<T>) -> *const T {
    // The arena keeps it until it is cleared.
    list.leak().as_ptr()
}

struct Lists {
    start: Vec<u32>,
    values: Vec<u32>,
}

/// Compressed lists: the items that share a key are stored together, in order. Every item has `EACH` keys.
fn group<T, const EACH: usize>(key_count: usize, items: &[T], keys_of: impl Fn(&T) -> [u32; EACH]) -> Lists {
    // The start of list k is kept at k + 1 while the lists are filled, and ends up at k.
    let mut start = vec![0u32; key_count + 2];
    for item in items {
        let keys = keys_of(item);
        for k in 0..EACH {
            start[keys[k] as usize + 2] += 1;
        }
    }
    let mut total = 0;
    for s in &mut start {
        total += *s;
        *s = total;
    }
    let mut values = vec![0; total as usize];
    for (i, item) in (0..).zip(items) {
        let keys = keys_of(item);
        for k in 0..EACH {
            // Keys come from `keys_of` as they did in the count, so every place is within its list.
            unsafe {
                let at = start.get_unchecked_mut(keys[k] as usize + 1);
                *values.get_unchecked_mut(*at as usize) = i;
                *at += 1;
            }
        }
    }
    start.pop();
    Lists { start, values }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn derive_body(shape: &Shape) -> *const Derived {
    fn list<'a, T>(from: *const T, count: u32) -> &'a [T] {
        unsafe { core::slice::from_raw_parts(from, count as usize) }
    }
    let mesh = Mesh {
        cell_size: shape.cell_size,
        rest: list(shape.rest, shape.vertex_count),
        normal: list(shape.normal, shape.vertex_count),
        triangles: list(shape.triangles, shape.triangle_count),
        cell: list(shape.cell, shape.vertex_count),
        uvw: list(shape.uvw, shape.vertex_count),
        fill: list(shape.fill, shape.cell_count),
    };
    let cell_volume: Vec<f64> = mesh.fill.iter().map(|&fill| shape.cube * min(1.0, max(MIN_FILL, fill as f64))).collect();
    let mut node_mass = vec![0.0; shape.node_count as usize];
    for (corners, volume) in list(shape.cells, shape.cell_count).iter().zip(&cell_volume) {
        for &node in corners {
            node_mass[node as usize] += volume / 8.0;
        }
    }
    let mut mass = 0.0;
    for node in &mut node_mass {
        if *node > 0.0 {
            *node = max(*node, MIN_NODE_MASS * shape.cube);
        }
        mass += *node;
    }

    let seamless = close_seams(mesh.rest);
    let rings = group(mesh.rest.len(), mesh.triangles, |t| t.map(|v| seamless[v as usize]));
    let in_cell = group(mesh.fill.len(), mesh.triangles, |t| [mesh.cell[t[0] as usize]]);
    let (contacts, sparse_count) = mesh.pick_contacts();
    let contact_area = mesh.measure_contacts(&contacts);
    let derived = Derived {
        mass,
        contact_count: contacts.len() as u32,
        sparse_count: sparse_count as u32,
        node_mass: leak(node_mass),
        cell_volume: leak(cell_volume),
        seamless: leak(seamless),
        ring_start: leak(rings.start),
        ring_triangles: leak(rings.values),
        cell_triangle_start: leak(in_cell.start),
        cell_triangles: leak(in_cell.values),
        contacts: leak(contacts),
        contact_area: leak(contact_area),
    };
    leak(vec![derived])
}

/// For each vertex the first one at the same rest position.
fn close_seams(rest: &[[f32; 3]]) -> Vec<u32> {
    const NONE: u32 = u32::MAX;
    let mask = (2 * rest.len() + 1).next_power_of_two() - 1;
    let mut slots = vec![NONE; mask + 1];
    (0..).zip(rest).map(|(v, p)| {
        let [x, y, z] = p.map(f32::to_bits);
        let h = ((x.wrapping_mul(73856093) ^ y).wrapping_mul(19349663) ^ z).wrapping_mul(83492791);
        let mut slot = (h ^ (h >> 15)) as usize & mask;
        loop {
            let other = slots[slot];
            if other == NONE {
                slots[slot] = v;
                return v;
            }
            if rest[other as usize] == *p {
                return other;
            }
            slot = (slot + 1) & mask;
        }
    }).collect()
}

struct Mesh<'a> {
    cell_size: f64,
    rest: &'a [[f32; 3]],
    normal: &'a [[f32; 3]],
    triangles: &'a [[u32; 3]],
    cell: &'a [u32],
    uvw: &'a [[f32; 3]],
    fill: &'a [f32],
}

/// The axis and side to which a normal points most.
fn facing([x, y, z]: [f32; 3]) -> usize {
    let (ax, ay, az) = (x.abs(), y.abs(), z.abs());
    if ax >= ay && ax >= az {
        (x <= 0.0) as usize
    } else if ay >= az {
        2 + (y <= 0.0) as usize
    } else {
        4 + (z <= 0.0) as usize
    }
}

/// A set of numbers, none of which is negative.
struct Spots {
    slots: Vec<i64>,
}

impl Spots {
    fn new(most: usize) -> Spots {
        Spots { slots: vec![-1; (2 * most + 1).next_power_of_two()] }
    }

    /// Whether the number is new.
    fn add(&mut self, key: i64) -> bool {
        let mask = self.slots.len() - 1;
        let h = (key as u64).wrapping_mul(0x9E3779B97F4A7C15);
        let mut slot = (h >> 40) as usize & mask;
        while self.slots[slot] != -1 {
            if self.slots[slot] == key {
                return false;
            }
            slot = (slot + 1) & mask;
        }
        self.slots[slot] = key;
        true
    }
}

impl Mesh<'_> {
    fn spot(&self, v: usize, spacing: f64) -> i64 {
        let [i, j, k] = wide(self.rest[v]).map(|x| round(x / spacing) as i64 + 4096);
        ((i * 8192 + j) * 8192 + k) * 6 + facing(self.normal[v]) as i64
    }

    /// Takes the extreme vertices of every cell, so that whatever the cell rests on is touched first by one of them.
    /// Those that are well spread come first, and their number is returned too.
    fn pick_contacts(&self) -> (Vec<u32>, usize) {
        let lists = group(self.fill.len(), self.cell, |&c| [c]);
        let mut chosen: Vec<u32> = Vec::with_capacity(self.rest.len());
        let mut chosen_end: Vec<usize> = Vec::with_capacity(self.fill.len());
        let mut cloud = Cloud::default();
        for c in 0..self.fill.len() {
            let vertices = &lists.values[lists.start[c] as usize..lists.start[c + 1] as usize];
            if !vertices.is_empty() {
                cloud.fill(vertices, self.uvw);
                cloud.pick_extremes(vertices, self.uvw, &mut chosen);
            }
            chosen_end.push(chosen.len());
        }

        let spacing = if self.fill.len() >= LARGE { LARGE_SPARSE_SPACING } else { SPARSE_SPACING };
        let (mut taken, mut taken_sparse) = (Spots::new(chosen.len()), Spots::new(chosen.len()));
        let (mut sparse, mut dense) = (Vec::with_capacity(chosen.len()), Vec::with_capacity(chosen.len()));
        let mut start = 0;
        for (&end, &fill) in chosen_end.iter().zip(self.fill) {
            // The tip of a sliver in a nearly empty cell is too light to push other bodies without trembling.
            let solid = fill as f64 >= MIN_FILL;
            for &v in &chosen[start..end] {
                if !taken.add(self.spot(v as usize, CONTACT_SPACING * self.cell_size)) {
                    continue;
                }
                let is_sparse = solid && taken_sparse.add(self.spot(v as usize, spacing * self.cell_size));
                (if is_sparse { &mut sparse } else { &mut dense }).push(v);
            }
            start = end;
        }
        let sparse_count = sparse.len();
        sparse.extend(dense);
        (sparse, sparse_count)
    }

    /// Shares the skin of each cell among its contact points with the same facing.
    fn measure_contacts(&self, contacts: &[u32]) -> Vec<f64> {
        let key_of = |v: u32| 6 * self.cell[v as usize] as usize + facing(self.normal[v as usize]);
        let mut area = vec![0.0; 6 * self.fill.len()];
        let normal_of = |t: &[u32; 3]| {
            let [a, b, c] = t.map(|v| wide(self.rest[v as usize]));
            cross(minus(b, a), minus(c, a))
        };
        let mut pairs = self.triangles.chunks_exact(2);
        for pair in &mut pairs {
            let (one, two) = (normal_of(&pair[0]), normal_of(&pair[1]));
            let sizes = hypot3_pair(core::array::from_fn(|k| V::new(one[k], two[k])));
            for (t, size) in pair.iter().zip(sizes) {
                area[key_of(t[0])] += size / 2.0;
            }
        }
        for t in pairs.remainder() {
            let [x, y, z] = normal_of(t);
            area[key_of(t[0])] += hypot3(x, y, z) / 2.0;
        }
        let mut count = vec![0u32; area.len()];
        for &v in contacts {
            count[key_of(v)] += 1;
        }
        contacts.iter().map(|&v| area[key_of(v)] / count[key_of(v)] as f64).collect()
    }
}

/// Corners of a cube, its faces, and four directions slightly tilted from each face.
const DIRECTIONS: [[f64; 3]; 38] = {
    let mut out = [[0.0; 3]; 38];
    let mut at = 0;
    while at < 8 {
        out[at] = [if at & 4 != 0 { 1.0 } else { -1.0 }, if at & 2 != 0 { 1.0 } else { -1.0 }, if at & 1 != 0 { 1.0 } else { -1.0 }];
        at += 1;
    }
    let mut face = 0;
    while face < 6 {
        let axis = face / 2;
        let side = if face % 2 == 0 { -1.0 } else { 1.0 };
        out[8 + face][axis] = side;
        // The first corner with each pair of signs on the other two axes.
        let mut tilt = 0;
        while tilt < 4 {
            let (first, second) = (if tilt & 2 != 0 { 0.2 } else { -0.2 }, if tilt & 1 != 0 { 0.2 } else { -0.2 });
            let (a, b) = if axis == 0 { (1, 2) } else if axis == 1 { (0, 2) } else { (0, 1) };
            let d = &mut out[14 + 4 * face + tilt];
            d[axis] = side;
            d[a] = first;
            d[b] = second;
            tilt += 1;
        }
        face += 1;
    }
    out
};

/// The directions in pairs that point away from each other.
const OPPOSITE: [(usize, usize); 19] = {
    let mut out = [(0, 0); 19];
    let mut at = 0;
    while at < 4 {
        out[at] = (at, 7 - at);
        at += 1;
    }
    let mut axis = 0;
    while axis < 3 {
        out[4 + axis] = (8 + 2 * axis, 9 + 2 * axis);
        let mut tilt = 0;
        while tilt < 4 {
            out[7 + 4 * axis + tilt] = (14 + 8 * axis + tilt, 18 + 8 * axis + 3 - tilt);
            tilt += 1;
        }
        axis += 1;
    }
    out
};

/// The vertices of one cell in single precision, four to a register.
#[derive(Default)]
struct Cloud {
    /// The last register may repeat a vertex.
    points: Vec<[v128; 3]>,
}

/// More than single precision can lose in the reach of a vertex.
const ROUGH: f64 = 1e-5;

impl Cloud {
    fn fill(&mut self, vertices: &[u32], uvw: &[[f32; 3]]) {
        self.points.clear();
        for four in vertices.chunks(4) {
            let p: [[f32; 3]; 4] = core::array::from_fn(|i| uvw[four[i.min(four.len() - 1)] as usize]);
            self.points.push(core::array::from_fn(|k| f32x4(p[0][k], p[1][k], p[2][k], p[3][k])));
        }
    }

    /// About how far the vertices reach in each direction.
    fn measure(&self) -> [f32; 38] {
        let mut most = [0.0; 38];
        for (there, back) in OPPOSITE {
            let [x, y, z] = DIRECTIONS[there].map(|x| f32x4_splat(x as f32));
            let (mut high, mut low) = (f32x4_splat(f32::NEG_INFINITY), f32x4_splat(f32::INFINITY));
            for p in &self.points {
                let reach = f32x4_add(f32x4_add(f32x4_mul(x, p[0]), f32x4_mul(y, p[1])), f32x4_mul(z, p[2]));
                high = f32x4_pmax(high, reach);
                low = f32x4_pmin(low, reach);
            }
            let high = f32x4_pmax(high, i32x4_shuffle::<2, 3, 0, 1>(high, high));
            let low = f32x4_pmin(low, i32x4_shuffle::<2, 3, 0, 1>(low, low));
            most[there] = f32x4_extract_lane::<0>(f32x4_pmax(high, i32x4_shuffle::<1, 0, 3, 2>(high, high)));
            most[back] = -f32x4_extract_lane::<0>(f32x4_pmin(low, i32x4_shuffle::<1, 0, 3, 2>(low, low)));
        }
        most
    }

    /// Adds the vertex that reaches out most in each direction, unless one that was chosen before does nearly as well.
    fn pick_extremes(&self, vertices: &[u32], uvw: &[[f32; 3]], chosen: &mut Vec<u32>) {
        let first = chosen.len();
        for (d, most) in DIRECTIONS.iter().zip(self.measure()) {
            let reach_of = |v: u32| {
                let p = wide(uvw[v as usize]);
                d[0] * p[0] + d[1] * p[1] + d[2] * p[2]
            };
            let mut best_reach = chosen[first..].iter().fold(f64::NEG_INFINITY, |most, &v| max(most, reach_of(v) + REACH_GAIN));
            if (most as f64) < best_reach - ROUGH {
                continue;
            }
            let mut best = None;
            for &v in vertices {
                let reach = reach_of(v);
                if reach > best_reach {
                    best_reach = reach;
                    best = Some(v);
                }
            }
            chosen.extend(best);
        }
    }
}
