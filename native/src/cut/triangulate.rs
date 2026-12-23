//! Constrained Delaunay triangulation of a region with holes, and points to fill it with.

use crate::lane::{max, min, sqrt};
use crate::number::{ceil, floor, round};
use alloc::vec;
use alloc::vec::Vec;

/// Coordinates snap to integers this fine across the input, so that orientation tests are exact in doubles even
/// against the enclosing triangle.
const RESOLUTION: f64 = 4194304.0;
/// Beyond this the body has been torn to absurd size and only the outline is worth meshing.
const MAX_GRID: f64 = 2e6;

pub type Flat = [f64; 2];

struct Bounds {
    low: Flat,
    high: Flat,
}

fn bounds(points: &[Flat]) -> Bounds {
    let mut b = Bounds { low: [f64::INFINITY; 2], high: [f64::NEG_INFINITY; 2] };
    for p in points {
        for k in 0..2 {
            b.low[k] = min(b.low[k], p[k]);
            b.high[k] = max(b.high[k], p[k]);
        }
    }
    b
}

#[inline(always)]
fn next(e: i32) -> i32 {
    if e & 3 == 2 { e - 2 } else { e + 1 }
}

#[inline(always)]
fn previous(e: i32) -> i32 {
    if e & 3 == 0 { e + 2 } else { e - 1 }
}

#[derive(Clone, Copy)]
struct Edge {
    /// First point.
    origin: u32,
    /// The same edge seen from the other triangle, or -1.
    twin: i32,
}

/// Half-edges. A triangle has three, and starts at a multiple of 4 because that is faster than one of 3.
struct Mesh {
    at: Vec<Flat>,
    edges: Vec<Edge>,
    fixed: Vec<bool>,
    /// Some edge that starts at each point.
    outgoing: Vec<i32>,
    stack: Vec<i32>,
    start: i32,
    budget: usize,
}

/// Edges and points refer to each other by numbers that only this file makes, so reads of them are not checked.
impl Mesh {
    #[inline(always)]
    fn from(&self, e: i32) -> u32 {
        debug_assert!((e as usize) < self.edges.len());
        unsafe { self.edges.get_unchecked(e as usize).origin }
    }

    #[inline(always)]
    fn over(&self, e: i32) -> i32 {
        debug_assert!((e as usize) < self.edges.len());
        unsafe { self.edges.get_unchecked(e as usize).twin }
    }

    #[inline(always)]
    fn point(&self, p: u32) -> Flat {
        debug_assert!((p as usize) < self.at.len());
        unsafe { *self.at.get_unchecked(p as usize) }
    }

    #[inline(always)]
    fn orient(&self, a: u32, b: u32, c: u32) -> f64 {
        let [a, b, c] = [self.point(a), self.point(b), self.point(c)];
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    }

    #[inline(always)]
    fn is_in_circle(&self, a: u32, b: u32, c: u32, d: u32) -> bool {
        let d = self.point(d);
        let [a, b, c] = [self.point(a), self.point(b), self.point(c)].map(|p| [p[0] - d[0], p[1] - d[1]]);
        let [a2, b2, c2] = [a, b, c].map(|p| p[0] * p[0] + p[1] * p[1]);
        let ab = a[0] * b[1] - a[1] * b[0];
        let bc = b[0] * c[1] - b[1] * c[0];
        let ca = c[0] * a[1] - c[1] * a[0];
        let size = a2 * bc.abs() + b2 * ca.abs() + c2 * ab.abs();
        a2 * bc + b2 * ca + c2 * ab > 1e-9 * size
    }

    fn link(&mut self, e: i32, t: i32) {
        self.edges[e as usize].twin = t;
        if t >= 0 {
            self.edges[t as usize].twin = e;
        }
    }

    fn flip(&mut self, e: i32) {
        let t = self.over(e);
        let (e2, t2) = (previous(e), previous(t));
        let (a, b, c, d) = (self.from(e), self.from(t), self.from(e2), self.from(t2));
        let (outer_e, outer_t) = (self.over(t2), self.over(e2));
        let (fixed_e, fixed_t) = (self.fixed[t2 as usize], self.fixed[e2 as usize]);
        self.edges[e as usize].origin = d;
        self.edges[t as usize].origin = c;
        self.link(e, outer_e);
        self.link(t, outer_t);
        self.link(e2, t2);
        self.fixed[e as usize] = fixed_e;
        self.fixed[t as usize] = fixed_t;
        self.fixed[e2 as usize] = false;
        self.fixed[t2 as usize] = false;
        self.outgoing[a as usize] = next(t);
        self.outgoing[b as usize] = next(e);
        self.outgoing[c as usize] = e2;
        self.outgoing[d as usize] = t2;
    }

    fn is_convex(&self, e: i32) -> bool {
        let t = self.over(e);
        let (a, b, c, d) = (self.from(e), self.from(t), self.from(previous(e)), self.from(previous(t)));
        self.orient(d, b, c) > 0.0 && self.orient(c, a, d) > 0.0
    }

    fn legalise(&mut self) {
        let mut budget = self.budget;
        while budget > 0 {
            let Some(e) = self.stack.pop() else { break };
            budget -= 1;
            let t = self.over(e);
            if t < 0 || self.fixed[e as usize] {
                continue;
            }
            if !self.is_in_circle(self.from(e), self.from(next(e)), self.from(previous(e)), self.from(previous(t))) || !self.is_convex(e) {
                continue;
            }
            self.flip(e);
            self.stack.extend([e, next(e), t, next(t)]);
        }
        self.stack.clear();
    }

    /// Returns the triangle that holds p, as its edge through p if there is one, else its first edge.
    fn locate(&self, p: u32) -> i32 {
        let mut t = self.start;
        for step in 0..self.edges.len() as i32 / 4 * 3 + 16 {
            let (mut exit, mut on) = (-1, -1);
            for k in 0..3 {
                let e = t + (k + step) % 3;
                let side = self.orient(self.from(e), self.from(next(e)), p);
                if side < 0.0 {
                    exit = e;
                    break;
                }
                if side == 0.0 {
                    on = e;
                }
            }
            if exit < 0 {
                return if on < 0 { t } else { on };
            }
            let across = self.over(exit);
            if across < 0 {
                return -1;
            }
            t = across & !3;
        }
        -1
    }

    fn set_triangle(&mut self, t: i32, corners: [u32; 3]) {
        for (k, p) in corners.into_iter().enumerate() {
            let e = t as usize + k;
            self.edges[e].origin = p;
            self.fixed[e] = false;
            self.outgoing[p as usize] = e as i32;
        }
    }

    fn add_two(&mut self) -> (i32, i32) {
        let u = self.edges.len();
        self.edges.resize(u + 8, Edge { origin: 0, twin: -1 });
        self.fixed.resize(u + 8, false);
        (u as i32, u as i32 + 4)
    }

    fn insert(&mut self, p: u32) -> bool {
        let e = self.locate(p);
        if e < 0 {
            return false;
        }
        let t = e & !3;
        let on_edge = self.orient(self.from(e), self.from(next(e)), p) == 0.0;
        if (0..3).any(|k| self.at[self.from(t + k) as usize] == self.at[p as usize]) {
            return false;
        }
        let (a, b, c) = (self.from(e), self.from(next(e)), self.from(previous(e)));
        let (bc, ca) = (self.over(next(e)), self.over(previous(e)));
        if !on_edge {
            let ab = self.over(e);
            let (u, v) = self.add_two();
            self.set_triangle(t, [a, b, p]);
            self.set_triangle(u, [b, c, p]);
            self.set_triangle(v, [c, a, p]);
            for (e, t) in [(t, ab), (u, bc), (v, ca), (t + 1, u + 2), (u + 1, v + 2), (v + 1, t + 2)] {
                self.link(e, t);
            }
            self.stack.extend([t, u, v]);
        } else {
            let f = self.over(e);
            if f < 0 {
                return false;
            }
            let s = f & !3;
            let d = self.from(previous(f));
            let (ad, db) = (self.over(next(f)), self.over(previous(f)));
            let (u, v) = self.add_two();
            self.set_triangle(t, [c, a, p]);
            self.set_triangle(u, [b, c, p]);
            self.set_triangle(s, [d, b, p]);
            self.set_triangle(v, [a, d, p]);
            for (e, t) in [(t, ca), (u, bc), (s, db), (v, ad), (t + 1, v + 2), (v + 1, s + 2), (s + 1, u + 2), (u + 1, t + 2)] {
                self.link(e, t);
            }
            self.stack.extend([t, u, s, v]);
        }
        self.start = t;
        self.legalise();
        true
    }

    fn find_edge(&self, a: u32, b: u32) -> i32 {
        let first = self.outgoing[a as usize];
        let mut e = first;
        loop {
            if self.from(next(e)) == b {
                return e;
            }
            e = self.over(previous(e));
            if e < 0 || e == first {
                return -1;
            }
        }
    }

    /// The edges between a and b as pairs of points. None if a point or a fixed edge is hit.
    fn collect_crossings(&self, a: u32, b: u32) -> Option<Vec<[u32; 2]>> {
        let mut crossings = Vec::new();
        let first = self.outgoing[a as usize];
        let mut e = first;
        let mut hit = -1;
        loop {
            if self.orient(a, b, self.from(next(e))) < 0.0 && self.orient(a, b, self.from(previous(e))) > 0.0 {
                hit = next(e);
                break;
            }
            e = self.over(previous(e));
            if e < 0 || e == first {
                break;
            }
        }
        while hit >= 0 {
            if self.fixed[hit as usize] || self.over(hit) < 0 {
                return None;
            }
            crossings.push([self.from(hit), self.from(next(hit))]);
            let t = self.over(hit);
            let apex = self.from(previous(t));
            if apex == b {
                return Some(crossings);
            }
            let side = self.orient(a, b, apex);
            if side == 0.0 {
                return None;
            }
            hit = if side > 0.0 { next(t) } else { previous(t) };
        }
        None
    }

    fn enforce(&mut self, a: u32, b: u32) -> bool {
        let mut edge = self.find_edge(a, b);
        if edge < 0 {
            let Some(mut crossings) = self.collect_crossings(a, b) else { return false };
            let mut budget = 100 * crossings.len() + 200;
            let mut head = 0;
            while head < crossings.len() {
                if budget == 0 {
                    return false;
                }
                budget -= 1;
                let [p, q] = crossings[head];
                head += 1;
                let e = self.find_edge(p, q);
                if e < 0 {
                    return false;
                }
                if !self.is_convex(e) {
                    crossings.push([p, q]);
                    continue;
                }
                let c = self.from(previous(e));
                let d = self.from(previous(self.over(e)));
                self.flip(e);
                if c == a || c == b || d == a || d == b {
                    continue;
                }
                if (self.orient(a, b, c) > 0.0) != (self.orient(a, b, d) > 0.0) {
                    crossings.push([c, d]);
                }
            }
            edge = self.find_edge(a, b);
            if edge < 0 {
                return false;
            }
        }
        if self.fixed[edge as usize] {
            return false;
        }
        self.fixed[edge as usize] = true;
        let twin = self.over(edge);
        if twin >= 0 {
            self.fixed[twin as usize] = true;
        }
        true
    }
}

/// The edges of all loops, as pairs of points.
fn edges(loops: &[usize]) -> impl Iterator<Item = (u32, u32)> {
    loops.iter().scan(0, |base, &length| {
        let first = *base;
        *base += length;
        Some((first, length))
    }).flat_map(|(first, length)| (0..length).map(move |i| ((first + i) as u32, (first + (i + 1) % length) as u32)))
}

/// `points` holds the loop vertices followed by free interior points. `loops` gives the length of each loop; the
/// region lies to the left of every loop. Returns counter-clockwise triangles that use every loop edge exactly once,
/// or None when loops touch or cross.
pub fn triangulate_region(points: &[Flat], loops: &[usize]) -> Option<Vec<[u32; 3]>> {
    let count = points.len();
    let Bounds { low, high } = bounds(points);
    let extent = max(high[0] - low[0], high[1] - low[1]);
    if !(extent > 0.0) || extent == f64::INFINITY {
        return None;
    }
    let scale = RESOLUTION / extent;
    let mut at: Vec<Flat> = Vec::with_capacity(count + 3);
    at.extend(points.iter().map(|p| [round((p[0] - low[0]) * scale), round((p[1] - low[1]) * scale)]));
    at.extend([[-3.0 * RESOLUTION, -3.0 * RESOLUTION], [4.0 * RESOLUTION, -3.0 * RESOLUTION], [RESOLUTION / 2.0, 4.0 * RESOLUTION]]);
    let capacity = 3 * (2 * count + 1);
    let room = 4 * (2 * count + 1);
    let mut mesh = Mesh {
        at,
        edges: Vec::with_capacity(room),
        fixed: Vec::with_capacity(room),
        outgoing: vec![-1; count + 3],
        stack: Vec::with_capacity(capacity),
        start: 0,
        budget: 40 * capacity,
    };
    for i in 0..4 {
        mesh.edges.push(Edge { origin: (count + i % 3) as u32, twin: -1 });
        mesh.fixed.push(false);
    }
    for i in 0..3 {
        mesh.outgoing[count + i] = i as i32;
    }
    if !(0..count as u32).all(|p| mesh.insert(p)) || !edges(loops).all(|(a, b)| mesh.enforce(a, b)) {
        return None;
    }
    let used = mesh.edges.len();
    mesh.stack.extend((0..used as i32).filter(|e| e & 3 != 3));
    mesh.legalise();

    let mut is_inside = vec![false; used / 4];
    let mut waiting: Vec<usize> = Vec::with_capacity(used / 4);
    let mut right = Vec::new();
    let mut visit = |e: i32, waiting: &mut Vec<usize>| {
        let t = e as usize / 4;
        if !is_inside[t] {
            is_inside[t] = true;
            waiting.push(t);
        }
    };
    for (a, b) in edges(loops) {
        let e = mesh.find_edge(a, b);
        if e < 0 {
            return None;
        }
        visit(e, &mut waiting);
        right.push(mesh.over(e));
    }
    let mut triangles = Vec::with_capacity(used / 4);
    while let Some(t) = waiting.pop() {
        let corners: [u32; 3] = core::array::from_fn(|k| mesh.edges[4 * t + k].origin);
        if corners.iter().any(|&p| p as usize >= count) {
            return None;
        }
        for e in 4 * t..4 * t + 3 {
            if !mesh.fixed[e] {
                visit(mesh.edges[e].twin, &mut waiting);
            }
        }
        triangles.push(corners);
    }
    if right.iter().any(|&e| is_inside[e as usize / 4]) { None } else { Some(triangles) }
}

/// Triangular lattice points inside the loops that keep clear of their edges.
pub fn interior_points(boundary: &[Flat], loops: &[usize], spacing: f64) -> Vec<Flat> {
    let Bounds { low, high } = bounds(boundary);
    let rise = spacing * sqrt(0.75);
    let columns = ceil((high[0] - low[0]) / spacing) + 1.0;
    let rows = ceil((high[1] - low[1]) / rise) + 1.0;
    if !(columns * rows < MAX_GRID) {
        return Vec::new();
    }
    let (columns, rows) = (columns as usize, rows as usize);
    let mut is_blocked = vec![false; columns * rows];
    let mut crossings: Vec<Vec<f64>> = vec![Vec::new(); rows];
    let clearance = 0.62 * spacing;
    let shift = |row: usize| (row % 2) as f64 * 0.5 * spacing;
    // Both ends are kept, so an empty span has its last before its first.
    let span = |from: f64, to: f64, count: usize| (max(0.0, ceil(from)) as i32, min(count as f64 - 1.0, floor(to)) as i32);

    for (a, b) in edges(loops) {
        let [a, b] = [a, b].map(|p| boundary[p as usize]).map(|p| [p[0] - low[0], p[1] - low[1]]);
        let along = [b[0] - a[0], b[1] - a[1]];
        let square = along[0] * along[0] + along[1] * along[1];
        let square = if square == 0.0 { 1.0 } else { square };
        let (first_row, last_row) = span((min(a[1], b[1]) - clearance) / rise, (max(a[1], b[1]) + clearance) / rise, rows);
        for row in first_row..=last_row {
            let row = row as usize;
            let y = row as f64 * rise;
            if (a[1] <= y) != (b[1] <= y) {
                crossings[row].push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
            }
            let (first, last) =
                span((min(a[0], b[0]) - clearance - shift(row)) / spacing, (max(a[0], b[0]) + clearance - shift(row)) / spacing, columns);
            for column in first..=last {
                let x = column as f64 * spacing + shift(row);
                let t = min(1.0, max(0.0, ((x - a[0]) * along[0] + (y - a[1]) * along[1]) / square));
                let (dx, dy) = (x - a[0] - t * along[0], y - a[1] - t * along[1]);
                if dx * dx + dy * dy < clearance * clearance {
                    is_blocked[column as usize + columns * row] = true;
                }
            }
        }
    }

    let mut points = Vec::new();
    for (row, line) in crossings.iter_mut().enumerate() {
        line.sort_unstable_by(f64::total_cmp);
        for pair in line.chunks_exact(2) {
            let (first, last) = span((pair[0] - shift(row)) / spacing, (pair[1] - shift(row)) / spacing, columns);
            for column in first..=last {
                if !is_blocked[column as usize + columns * row] {
                    points.push([low[0] + column as f64 * spacing + shift(row), low[1] + row as f64 * rise]);
                }
            }
        }
    }
    points
}
