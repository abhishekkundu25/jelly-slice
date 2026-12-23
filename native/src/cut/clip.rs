//! Finds where the fracture crosses the surface, and inserts that line into the mesh as a chain of edges.

use super::spacing;
use super::fracture::Fracture;
use super::points::{Place, Points, Sets, Source};
use crate::lane::{max, min, sqrt};
use crate::number::{Vector, cross, distance, dot, minus, wide};
use alloc::vec;
use alloc::vec::Vec;

#[inline(always)]
fn near_plane() -> f64 {
    0.1 * spacing()
}
const SMALLEST_PATCH: u32 = 6;
#[inline(always)]
fn merge_along() -> f64 {
    0.45 * spacing()
}
#[inline(always)]
fn merge_across() -> f64 {
    0.4 * spacing()
}
pub const NONE: u32 = u32::MAX;

/// A finished mesh as it comes from TypeScript.
pub struct Mesh<'a> {
    pub rest: &'a [[f32; 3]],
    pub normal: &'a [[f32; 3]],
    pub kind: &'a [u8],
    pub triangles: &'a [[u32; 3]],
    pub cell: &'a [u32],
    pub uvw: &'a [[f32; 3]],
}

/// Vertices that share a rest position are one point. A vertex adds the normal and kind of a side.
pub struct Welded {
    /// Point to its first vertex.
    pub vertex_of: Vec<u32>,
    /// Point per triangle corner.
    pub corners: Vec<[u32; 3]>,
}

impl Welded {
    pub fn of(mesh: &Mesh) -> Welded {
        let count = mesh.rest.len();
        let mask = (2 * count).next_power_of_two().max(16) - 1;
        let mut table = vec![NONE; mask + 1];
        let mut vertex_of: Vec<u32> = Vec::with_capacity(count);
        let mut point_of = Vec::with_capacity(count);
        for (v, rest) in mesh.rest.iter().enumerate() {
            let [x, y, z] = rest.map(f32::to_bits);
            let h = x.wrapping_mul(73856093) ^ y.wrapping_mul(19349663) ^ z.wrapping_mul(83492791);
            let h = (h ^ (h >> 15)).wrapping_mul(2246822519);
            let mut slot = (h ^ (h >> 13)) as usize & mask;
            point_of.push(loop {
                let p = table[slot];
                if p == NONE {
                    table[slot] = vertex_of.len() as u32;
                    vertex_of.push(v as u32);
                    break vertex_of.len() as u32 - 1;
                }
                if mesh.rest[vertex_of[p as usize] as usize] == *rest {
                    break p;
                }
                slot = (slot + 1) & mask;
            });
        }
        let corners = mesh.triangles.iter().map(|t| t.map(|v| point_of[v as usize])).collect();
        Welded { vertex_of, corners }
    }
}

/// The points of the whole surface. Where they are in the world is left out, since few of them need it.
pub fn embed_points(mesh: &Mesh, welded: &Welded) -> Points {
    let mut points = Points::default();
    let count = welded.vertex_of.len();
    points.rest.reserve(count + 1024);
    points.place.reserve(count + 1024);
    points.world = Vec::with_capacity(count + 1024);
    points.world.resize(count, [0.0; 3]);
    for &v in &welded.vertex_of {
        let v = v as usize;
        points.rest.push(wide(mesh.rest[v]));
        points.place.push(Place { cell: mesh.cell[v], uvw: wide(mesh.uvw[v]) });
    }
    points
}

/// Distances of all points to the fracture. Those far away are only known as plus or minus infinity, until
/// `exact` is asked for one.
pub struct Distances(pub Vec<f64>);

impl Distances {
    #[inline(always)]
    pub fn is_below(&self, p: u32) -> bool {
        self.0[p as usize] < 0.0
    }

    fn is_near(&self, p: u32) -> bool {
        self.0[p as usize].abs() < near_plane()
    }

    pub fn change_side(&mut self, p: usize) {
        self.0[p] = if self.0[p] < 0.0 { near_plane() } else { -near_plane() };
    }

    fn exact(&mut self, source: &Source, points: &Points, fracture: &Fracture, p: usize) -> f64 {
        if self.0[p].is_infinite() {
            self.0[p] = fracture.signed_distance(source.world(&points.place[p]));
        }
        self.0[p]
    }

    /// Where a stretch of surface hugs the plane, as when the same cut is made twice, rounding would scatter the
    /// signs, so all of it goes to the side that surrounds it.
    pub fn classify(source: &Source, points: &Points, fracture: &Fracture, corners: &[[u32; 3]]) -> Distances {
        let sides = sides_of_cells(source, fracture);
        let mut near_count = 0;
        let mut distance = Vec::with_capacity(points.len());
        for place in &points.place {
            let side = sides[place.cell as usize];
            let is_inside = place.uvw.iter().all(|x| (x - 0.5).abs() <= 0.5 + OUTSIDE);
            let d = if side != 0.0 && is_inside { side } else { fracture.rough_distance(source.world(place), relief_margin()) };
            near_count += (d.abs() < near_plane()) as u32;
            distance.push(d);
        }
        let mut distance = Distances(distance);
        if near_count >= SMALLEST_PATCH {
            distance.settle_near(corners);
        }
        distance
    }

    fn settle_near(&mut self, corners: &[[u32; 3]]) {
        let count = self.0.len();
        let mut clusters = Sets::new(count);
        let touching: Vec<&[u32; 3]> = corners.iter().filter(|t| t.iter().any(|&p| self.is_near(p))).collect();
        for &&[a, b, c] in &touching {
            for (a, b) in [(a, b), (b, c), (c, a)] {
                if self.is_near(a) && self.is_near(b) {
                    clusters.join(a, b);
                }
            }
        }
        let mut votes = vec![0.0; count];
        for &&[a, b, c] in &touching {
            for (a, b) in [(a, b), (b, c), (c, a)] {
                if self.is_near(a) && !self.is_near(b) {
                    votes[clusters.find(a) as usize] += if self.is_below(b) { -1.0 } else { 1.0 };
                }
            }
        }
        let near: Vec<u32> = (0..count as u32).filter(|&p| self.is_near(p)).collect();
        let mut sizes = vec![0; count];
        for &p in &near {
            sizes[clusters.find(p) as usize] += 1;
        }
        for &p in &near {
            let root = clusters.find(p) as usize;
            if sizes[root] >= SMALLEST_PATCH {
                self.0[p as usize] = if votes[root] < 0.0 { -near_plane() } else { near_plane() };
            }
        }
    }

    /// Labels the connected parts of the surface on each side by their smallest point. Specks of a few points
    /// change sides until none are left. Returns None when everything is on one side.
    pub fn find_patches(&mut self, corners: &[[u32; 3]]) -> Option<Vec<u32>> {
        let count = self.0.len();
        loop {
            let mut patches = Sets::new(count);
            for &[a, b, c] in corners {
                let (below_a, below_b, below_c) = (self.is_below(a), self.is_below(b), self.is_below(c));
                // Every edge belongs to two triangles, in opposite directions.
                if a < b && below_a == below_b {
                    patches.join(a, b);
                }
                if b < c && below_b == below_c {
                    patches.join(b, c);
                }
                if c < a && below_c == below_a {
                    patches.join(c, a);
                }
            }
            let mut sizes = vec![0u32; count];
            let mut positive = 0;
            for p in 0..count {
                let root = patches.find(p as u32);
                patches.0[p] = root;
                sizes[root as usize] += 1;
                positive += !self.is_below(p as u32) as usize;
            }
            if positive == 0 || positive == count {
                return None;
            }
            let specks_on = |below: bool| -> Vec<usize> {
                (0..count).filter(|&p| sizes[patches.0[p] as usize] < SMALLEST_PATCH && self.is_below(p as u32) == below).collect()
            };
            let mut specks = specks_on(false);
            if specks.is_empty() {
                specks = specks_on(true);
            }
            if specks.is_empty() {
                return Some(patches.0);
            }
            for p in specks {
                self.change_side(p);
            }
        }
    }
}

/// Beyond the relief, only points this far from the plane surely have a distance of at least `near_plane`.
#[inline(always)]
fn relief_margin() -> f64 {
    1.01 * near_plane()
}
/// Points this far outside of their cell, in cells, are not covered by `sides_of_cells`.
const OUTSIDE: f64 = 0.02;

/// Plus or minus infinity for each cell that lies on one side of the fracture with everything in it, else 0.
fn sides_of_cells(source: &Source, fracture: &Fracture) -> Vec<f64> {
    let mut size = 1.0;
    let above: Vec<f64> = source.position.iter().map(|&p| {
        let p = wide(p);
        size = p.iter().zip(fracture.origin).fold(size, |most, (x, o)| max(most, max(x.abs(), o.abs())));
        fracture.above_plane(p)
    }).collect();
    // The weights of the corners add up to 1, and outside of the cell their sizes to a little more.
    let slack = (1.0 + 2.0 * OUTSIDE) * (1.0 + 2.0 * OUTSIDE) * (1.0 + 2.0 * OUTSIDE);
    let margin = fracture.reach + relief_margin() + 1e-12 * size;
    source.cells.iter().map(|corners| {
        let (mut low, mut high) = (f64::INFINITY, f64::NEG_INFINITY);
        for &node in corners {
            low = min(low, above[node as usize]);
            high = max(high, above[node as usize]);
        }
        let (middle, half) = ((low + high) / 2.0, slack * (high - low) / 2.0);
        if middle - half > margin {
            f64::INFINITY
        } else if middle + half < -margin {
            f64::NEG_INFINITY
        } else {
            0.0
        }
    }).collect()
}

#[derive(Clone, Copy)]
pub struct Border {
    pub positive: u32,
    pub negative: u32,
}

/// The whole surface with the cut line inserted as a chain of edges. Not yet separated.
pub struct Clipped {
    /// Points from here on lie on the cut line.
    pub first_cut_point: usize,
    pub vertex_normal: Vec<Vector>,
    pub vertex_kind: Vec<u8>,
    /// Point per triangle corner. A removed triangle starts with NONE.
    pub corners: Vec<[u32; 3]>,
    pub corner_vertex: Vec<[u32; 3]>,
    /// Patch root per triangle: a connected part of the old surface on one side.
    pub triangle_patch: Vec<u32>,
    /// Closed loops of points. The skin on the positive side runs along them in this direction.
    pub loops: Vec<Vec<u32>>,
    /// Per loop, the patches that it borders.
    pub loop_patches: Vec<Border>,
}

/// From pairs of numbers to a number.
struct PairMap {
    slots: Vec<(u32, u32, u32)>,
}

impl PairMap {
    fn new(count: usize) -> PairMap {
        PairMap { slots: vec![(NONE, NONE, NONE); (2 * count + 2).next_power_of_two()] }
    }

    /// The slot of a pair. Its last number is NONE if the pair is new.
    fn slot(&mut self, a: u32, b: u32) -> &mut u32 {
        let mask = self.slots.len() - 1;
        let h = (a.wrapping_mul(73856093) ^ b.wrapping_mul(19349663)).wrapping_mul(2246822519);
        let mut at = (h ^ (h >> 15)) as usize & mask;
        while self.slots[at].2 != NONE && (self.slots[at].0, self.slots[at].1) != (a, b) {
            at = (at + 1) & mask;
        }
        let slot = &mut self.slots[at];
        (slot.0, slot.1) = (a, b);
        &mut slot.2
    }
}

struct Clipper<'a> {
    source: &'a Source<'a>,
    fracture: &'a Fracture,
    points: &'a mut Points,
    distance: &'a mut Distances,
    patches: &'a [u32],
    first_cut_point: usize,
    on_edge: PairMap,
    vertex_on_edge: PairMap,
    share: Vec<f64>,
    borders: Vec<Border>,
    vertex_normal: Vec<Vector>,
    vertex_kind: Vec<u8>,
}

impl Clipper<'_> {
    fn cross_point(&mut self, a: u32, b: u32) -> u32 {
        let (a, b) = if a > b { (b, a) } else { (a, b) };
        let slot = self.on_edge.slot(a, b);
        if *slot != NONE {
            return *slot;
        }
        let points = &mut *self.points;
        let p = points.push();
        *slot = p as u32;
        let (from, to) = (a as usize, b as usize);
        let (mut low, mut high) = (0.0, 1.0);
        let mut at_low = self.distance.exact(self.source, points, self.fracture, from);
        let mut at_high = self.distance.exact(self.source, points, self.fracture, to);
        let is_below = at_low < 0.0;
        let mut t = at_low / (at_low - at_high);
        for step in 0.. {
            t = min(0.99, max(0.01, t));
            let (one, two) = (points.rest[from], points.rest[to]);
            points.put(self.source, p, core::array::from_fn(|k| one[k] + t * (two[k] - one[k])), points.place[from].cell);
            if step == 2 {
                break;
            }
            let here = self.fracture.signed_distance(points.world[p]);
            if here.abs() < 1e-6 {
                break;
            }
            if (here < 0.0) == is_below {
                low = t;
                at_low = here;
            } else {
                high = t;
                at_high = here;
            }
            t = low + ((high - low) * at_low) / (at_low - at_high);
        }
        self.share.push(t);
        let (one, two) = (self.patches[from], self.patches[to]);
        self.borders.push(if is_below { Border { positive: two, negative: one } } else { Border { positive: one, negative: two } });
        p as u32
    }

    /// The vertex at cut point `p` between vertices `a` and `b`, of which `a` is at the point with the lower number.
    fn cross_vertex(&mut self, a: u32, b: u32, p: u32) -> u32 {
        let slot = self.vertex_on_edge.slot(a, b);
        if *slot != NONE {
            return *slot;
        }
        *slot = self.vertex_normal.len() as u32;
        let t = self.share[p as usize - self.first_cut_point];
        let (one, two) = (self.vertex_normal[a as usize], self.vertex_normal[b as usize]);
        let blend: Vector = core::array::from_fn(|k| (1.0 - t) * one[k] + t * two[k]);
        let length = sqrt(blend.iter().fold(0.0, |sum, x| sum + x * x));
        self.vertex_normal.push(if length > 1e-6 { blend.map(|x| x / length) } else { one });
        self.vertex_kind.push(self.vertex_kind[a as usize]);
        *slot
    }
}

pub fn clip_surface(
    source: &Source, mesh: &Mesh, welded: &Welded, points: &mut Points, fracture: &Fracture, distance: &mut Distances, patches: &[u32],
) -> Clipped {
    let first_cut_point = welded.vertex_of.len();
    points.truncate(first_cut_point);
    let side_of = |distance: &Distances, t: &[u32; 3]| t.map(|p| distance.is_below(p));
    let crossed = welded.corners.iter().filter(|t| {
        let [a, b, c] = side_of(distance, t);
        a != b || a != c
    }).count();
    let vertex_count = mesh.kind.len();
    let mut vertex_normal = Vec::with_capacity(vertex_count + 2 * crossed);
    vertex_normal.extend(mesh.normal.iter().map(|&n| wide(n)));
    let mut vertex_kind = Vec::with_capacity(vertex_count + 2 * crossed);
    vertex_kind.extend_from_slice(mesh.kind);
    let most = welded.corners.len() + 2 * crossed;
    let mut corners = Vec::with_capacity(most);
    let mut corner_vertex = Vec::with_capacity(most);
    let mut triangle_patch = Vec::with_capacity(most);
    let mut following: Vec<u32> = Vec::with_capacity(2 * crossed);
    let mut near_cut = Vec::with_capacity(3 * crossed);
    let mut clipper = Clipper {
        source, fracture, points, distance, patches, first_cut_point, on_edge: PairMap::new(2 * crossed), vertex_on_edge: PairMap::new(2 * crossed),
        share: Vec::with_capacity(2 * crossed), borders: Vec::with_capacity(2 * crossed), vertex_normal, vertex_kind,
    };
    for (old, vertices) in welded.corners.iter().zip(mesh.triangles) {
        let [s0, s1, s2] = side_of(clipper.distance, old);
        if s0 == s1 && s0 == s2 {
            corners.push(*old);
            corner_vertex.push(*vertices);
            triangle_patch.push(patches[old[0] as usize]);
            continue;
        }
        let lone = if s1 == s2 { 0 } else if s0 == s2 { 1 } else { 2 };
        let turned = [lone, (lone + 1) % 3, (lone + 2) % 3];
        let [a, b, c] = turned.map(|i| old[i]);
        let [va, vb, vc] = turned.map(|i| vertices[i]);
        let p = clipper.cross_point(a, b);
        let q = clipper.cross_point(a, c);
        let vp = if a > b { clipper.cross_vertex(vb, va, p) } else { clipper.cross_vertex(va, vb, p) };
        let vq = if a > c { clipper.cross_vertex(vc, va, q) } else { clipper.cross_vertex(va, vc, q) };
        let mut add = |patch: u32, points: [u32; 3], vertices: [u32; 3]| {
            near_cut.push(corners.len() as u32);
            corners.push(points);
            corner_vertex.push(vertices);
            triangle_patch.push(patches[patch as usize]);
        };
        add(a, [a, p, q], [va, vp, vq]);
        let rest = &clipper.points.rest;
        if distance_of(rest, p, c) < distance_of(rest, q, b) {
            add(b, [p, b, c], [vp, vb, vc]);
            add(b, [p, c, q], [vp, vc, vq]);
        } else {
            add(b, [p, b, q], [vp, vb, vq]);
            add(b, [b, c, q], [vb, vc, vq]);
        }
        following.resize(clipper.points.len() - first_cut_point, NONE);
        if clipper.distance.is_below(a) {
            following[q as usize - first_cut_point] = p;
        } else {
            following[p as usize - first_cut_point] = q;
        }
    }
    let Clipper { vertex_normal, vertex_kind, borders, .. } = clipper;
    let mut clipped =
        Clipped { first_cut_point, vertex_normal, vertex_kind, corners, corner_vertex, triangle_patch, loops: Vec::new(), loop_patches: Vec::new() };
    merge_near_cut(&mut clipped, &points.rest, &mut following, &near_cut);

    let mut is_done = vec![false; following.len()];
    for start in 0..following.len() {
        if is_done[start] || following[start] == NONE {
            continue;
        }
        let mut chain = Vec::new();
        let mut i = start;
        while !is_done[i] {
            is_done[i] = true;
            chain.push((i + first_cut_point) as u32);
            i = following[i] as usize - first_cut_point;
        }
        clipped.loops.push(chain);
        clipped.loop_patches.push(borders[start]);
    }
    clipped
}

fn distance_of(rest: &[Vector], a: u32, b: u32) -> f64 {
    distance(rest[a as usize], rest[b as usize])
}

struct Merger<'a> {
    mesh: &'a mut Clipped,
    rest: &'a [Vector],
    /// Links the cut points. Merged points get NONE.
    following: &'a mut [u32],
    preceding: Vec<u32>,
    /// Where the triangles around a point are in `rings`, or NONE.
    ring_of: Vec<u32>,
    rings: Vec<Vec<u32>>,
}

/// Collapses short edges on and next to the cut line, so that cutting never leaves slivers behind. Both sides still
/// share the line here, so they stay equal. `near_cut` lists the triangles with a cut point.
fn merge_near_cut(mesh: &mut Clipped, rest: &[Vector], following: &mut [u32], near_cut: &[u32]) {
    let first = mesh.first_cut_point;
    let mut preceding = vec![NONE; following.len()];
    for (from, &to) in following.iter().enumerate() {
        if to != NONE {
            preceding[to as usize - first] = (from + first) as u32;
        }
    }
    let mut ring_of = vec![NONE; rest.len()];
    let mut rings: Vec<Vec<u32>> = Vec::new();
    for &t in near_cut {
        for p in mesh.corners[t as usize] {
            if ring_of[p as usize] == NONE {
                ring_of[p as usize] = rings.len() as u32;
                rings.push(Vec::with_capacity(8));
            }
        }
    }
    for (t, corners) in mesh.corners.iter().enumerate() {
        for &p in corners {
            let ring = ring_of[p as usize];
            if ring != NONE {
                rings[ring as usize].push(t as u32);
            }
        }
    }
    let mut merger = Merger { mesh, rest, following, preceding, ring_of, rings };
    for i in 0..merger.following.len() {
        while merger.following[i] != NONE {
            let p = (i + first) as u32;
            let q = merger.following[i];
            if distance_of(rest, p, q) > merge_along() || (!merger.collapse_along(q, p) && !merger.collapse_along(p, q)) {
                break;
            }
        }
    }
    for i in 0..merger.following.len() {
        if merger.following[i] == NONE {
            continue;
        }
        let p = (i + first) as u32;
        for near in merger.neighbours_of(p) {
            if !merger.is_cut_point(near) && distance_of(rest, p, near) < merge_across() {
                merger.collapse(near, p);
            }
        }
    }
}

fn corner_of(corners: &[u32; 3], p: u32) -> Option<usize> {
    corners.iter().position(|&q| q == p)
}

impl Merger<'_> {
    fn is_cut_point(&self, p: u32) -> bool {
        p as usize >= self.mesh.first_cut_point
    }

    /// In the order of the triangles.
    fn neighbours_of(&self, p: u32) -> Vec<u32> {
        let mut found = Vec::with_capacity(16);
        for &t in &self.rings[self.ring_of[p as usize] as usize] {
            let corners = &self.mesh.corners[t as usize];
            if corners[0] == NONE {
                continue;
            }
            for &q in corners {
                if q != p && !found.contains(&q) {
                    found.push(q);
                }
            }
        }
        found
    }

    /// Moves `from` onto `to` if the surface stays a manifold, keeps its creases and does not fold.
    fn collapse(&mut self, from: u32, to: u32) -> bool {
        let (ring, target) = (self.ring_of[from as usize], self.ring_of[to as usize]);
        if ring == NONE || target == NONE {
            return false;
        }
        let around = self.neighbours_of(from);
        let around_target = self.neighbours_of(to);
        let mut common = 0;
        for &p in &around {
            if around_target.contains(&p) {
                common += 1;
            } else if !self.is_cut_point(from) && self.is_cut_point(p) && p != to {
                return false;
            }
        }
        if common != 2 {
            return false;
        }

        let ring: Vec<usize> = self.rings[ring as usize].iter().map(|&t| t as usize).filter(|&t| self.mesh.corners[t][0] != NONE).collect();
        // From vertices of the old point to those of the new one. A later pair overrules an earlier one.
        let mut vertex_map: Vec<(u32, u32)> = Vec::with_capacity(4);
        for &t in &ring {
            if let Some(there) = corner_of(&self.mesh.corners[t], to) {
                let here = corner_of(&self.mesh.corners[t], from).unwrap_or(0);
                vertex_map.push((self.mesh.corner_vertex[t][here], self.mesh.corner_vertex[t][there]));
            }
        }
        let vertex_for = |old: u32| vertex_map.iter().rev().find(|pair| pair.0 == old).map(|pair| pair.1);
        for &t in &ring {
            let corners = &self.mesh.corners[t];
            if corner_of(corners, to).is_some() {
                continue;
            }
            let Some(k) = corner_of(corners, from) else { return false };
            let Some(vertex) = vertex_for(self.mesh.corner_vertex[t][k]) else { return false };
            let a = self.rest[to as usize];
            let b = self.rest[corners[(k + 1) % 3] as usize];
            let c = self.rest[corners[(k + 2) % 3] as usize];
            let n = cross(minus(b, a), minus(c, a));
            let along = dot(n, self.mesh.vertex_normal[vertex as usize]);
            if along < 0.5 * sqrt(dot(n, n)) || along < 1e-3 * spacing() * spacing() {
                return false;
            }
        }
        for &t in &ring {
            let corners = &mut self.mesh.corners[t];
            if corner_of(corners, to).is_some() {
                corners[0] = NONE;
                continue;
            }
            let Some(k) = corner_of(corners, from) else { continue };
            corners[k] = to;
            let vertex = &mut self.mesh.corner_vertex[t][k];
            *vertex = vertex_for(*vertex).unwrap_or(*vertex);
            self.rings[target as usize].push(t as u32);
        }
        true
    }

    fn collapse_along(&mut self, from: u32, to: u32) -> bool {
        let first = self.mesh.first_cut_point;
        let at = |p: u32| p as usize - first;
        let before = self.preceding[at(from)];
        let after = self.following[at(from)];
        if self.following[at(self.following[at(after)])] == from || !self.collapse(from, to) {
            return false;
        }
        self.following[at(before)] = after;
        self.preceding[at(after)] = before;
        self.following[at(from)] = NONE;
        true
    }
}
