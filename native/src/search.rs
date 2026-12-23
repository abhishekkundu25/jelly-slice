//! Finds where bodies touch each other. A port of the search in bench/reference/physics/contacts.ts, operation by
//! operation. src/physics/contacts.ts decides which bodies to search.

use crate::lane::{V, Vec3, max, min, sqrt};
use crate::number::{Vector, cross, dot, floor, minus, round, wide};
use crate::world::{Joint, Mesh, World, room_for_joints};

/// Search radius for body against body. A hash cell is twice as wide, so eight cells cover it. Also in contacts.ts.
const REACH: f64 = 0.1;
const HASH_CELL: f64 = 2.0 * REACH;
pub const HASH_SIZE: usize = 1 << 14;
/// How many other bodies each contact point remembers. Also in contacts.ts.
const SLOTS: usize = 3;
/// The last contact of a point is a good start for the next search while its overlap is below this.
const TRUSTED_OVERLAP: f64 = 0.03;
/// Two squared distances closer than this belong to the same closest point.
const SAME_POINT: f64 = 1e-9;
/// Most mesh edges walked from the nearest contact point to the nearest vertex.
const MAX_WALK: usize = 12;
const NONE: u32 = u32::MAX;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn acos(x: f64) -> f64;
}

/// A sparse contact point that others may find.
#[repr(C)]
pub struct Spot {
    at: Vector,
    next: u32,
    vertex: u32,
    owner: u32,
    pad: u32,
}

/// The bodies near one body: its index, their number, and then `Neighbour`s.
struct Near<'a> {
    body: usize,
    others: &'a [Neighbour],
}

/// Another body, and up to which distance to look for contacts with it.
#[repr(C)]
struct Neighbour {
    reach: f64,
    body: u32,
    pad: u32,
}

/// Reads the list that `Contacts.searchPairs` wrote.
unsafe fn read_near<'a>(w: &World) -> impl Iterator<Item = Near<'a>> + Clone + use<'a> {
    unsafe {
        let mut at = w.arrays.near as *const Neighbour;
        let end = at.add(w.counts.near as usize);
        core::iter::from_fn(move || {
            if at >= end {
                return None;
            }
            // The head of a list has the number of its members in place of the padding.
            let head = &*at;
            let others = core::slice::from_raw_parts(at.add(1), head.pad as usize);
            at = at.add(1 + others.len());
            Some(Near { body: head.body as usize, others })
        })
    }
}

/// Rings hardly ever have more triangles than this.
const MOST_REMEMBERED: usize = 16;

fn hash(i: i32, j: i32, k: i32) -> usize {
    (i.wrapping_mul(73856093) ^ j.wrapping_mul(19349663) ^ k.wrapping_mul(83492791)) as u32 as usize & (HASH_SIZE - 1)
}

/// The nearest point of a triangle.
#[derive(Clone, Copy)]
struct Closest {
    /// Squared distance.
    distance: f64,
    /// Barycentric weights of the corners.
    share: Vector,
}

/// Index of the greatest, and the first of equals.
#[inline(always)]
fn greatest([a, b, c]: Vector) -> usize {
    if a >= b && a >= c { 0 } else if b >= c { 1 } else { 2 }
}

struct Search<'a> {
    w: &'a World,
    stamp: u32,
}

/// Finds the contacts between the bodies that are near each other and adds them to the joints.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn search_pairs(stamp: u32) {
    unsafe {
        let search = Search { w: crate::world(), stamp };
        search.fill_hash();
        for Near { body, others } in read_near(search.w) {
            search.search_body(body, others);
        }
    }
}

/// Drops the contacts of pairs of bodies that `keep` has a 0 for.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn keep_joints() {
    unsafe {
        let w = crate::world();
        let mut kept = 0;
        for i in 0..w.counts.joints as usize {
            let [a, b] = (*w.arrays.joints.add(i)).body;
            if *w.arrays.keep.add((a * w.counts.bodies + b) as usize) == 0 {
                continue;
            }
            if kept < i {
                core::ptr::copy_nonoverlapping(w.arrays.joints.add(i), w.arrays.joints.add(kept), 1);
            }
            kept += 1;
        }
        w.counts.joints = kept as u32;
    }
}

/// Lists the pairs of bodies that joints belong to in the order of their first joint. Returns how many there are.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn list_links() -> usize {
    unsafe {
        let w = crate::world();
        let bodies = w.counts.bodies;
        core::ptr::write_bytes(w.arrays.keep, 0, (bodies * bodies) as usize);
        let mut count = 0;
        for i in 0..w.counts.joints as usize {
            let [a, b] = (*w.arrays.joints.add(i)).body;
            let seen = &mut *w.arrays.keep.add((a * bodies + b) as usize);
            if *seen == 0 {
                *seen = 1;
                *w.arrays.links.add(count) = [a, b];
                count += 1;
            }
        }
        count
    }
}

impl Search<'_> {
    #[inline(always)]
    unsafe fn mesh(&self, body: usize) -> &'static mut Mesh {
        unsafe { &mut *self.w.arrays.meshes.add(body) }
    }

    #[inline(always)]
    unsafe fn in_box(&self, body: u32, p: Vector, margin: f64) -> bool {
        unsafe {
            let b = &self.w.bodies()[body as usize];
            (0..3).all(|k| p[k] > b.low[k] - margin && p[k] < b.high[k] + margin)
        }
    }

    #[inline(always)]
    unsafe fn contact_point(&self, id: usize) -> Vector {
        unsafe { *(self.w.arrays.contact_point.add(3 * id) as *const Vector) }
    }

    unsafe fn fill_hash(&self) {
        unsafe {
            let a = &self.w.arrays;
            core::slice::from_raw_parts_mut(a.hash_head, HASH_SIZE).fill(NONE);
            let mut count = 0;
            for Near { body, others } in read_near(self.w) {
                let mesh = self.mesh(body);
                let first = self.w.bodies()[body].first_contact as usize;
                for i in 0..mesh.sparse_count as usize {
                    let at = self.contact_point(first + i);
                    if !others.iter().any(|other| self.in_box(other.body, at, 1.5 * REACH)) {
                        continue;
                    }
                    let [x, y, z] = at.map(|x| floor(x / HASH_CELL) as i32);
                    let head = &mut *a.hash_head.add(hash(x, y, z));
                    *a.spots.add(count) = Spot { at, next: *head, vertex: *mesh.contacts.add(i), owner: body as u32, pad: 0 };
                    *head = count as u32;
                    count += 1;
                }
            }
        }
    }

    unsafe fn search_body(&self, body: usize, others: &[Neighbour]) {
        unsafe {
            let a = &self.w.arrays;
            let first = self.w.bodies()[body].first_contact as usize;
            for id in first..first + self.mesh(body).sparse_count as usize {
                let p = self.contact_point(id);
                let mut searched = false;
                for other in others {
                    if !self.in_box(other.body, p, other.reach) {
                        continue;
                    }
                    let slot = self.find_slot(id, other.body);
                    let mut start = NONE;
                    if let Some(slot) = slot {
                        start = core::mem::replace(&mut *a.last_vertex.add(slot), NONE);
                    }
                    if start == NONE {
                        if !searched {
                            self.search_nearest(others, p);
                        }
                        searched = true;
                        let nearest = self.mesh(other.body as usize).nearest_vertex;
                        if nearest == NONE {
                            continue;
                        }
                        start = self.descend(other.body as usize, nearest, p);
                    }
                    self.add_joint(body, other, start, id, slot, p);
                }
            }
        }
    }

    /// Where a contact point keeps what it knows about another body.
    unsafe fn find_slot(&self, id: usize, other: u32) -> Option<usize> {
        unsafe {
            let other = self.mesh(other as usize).id;
            (SLOTS * id..SLOTS * (id + 1)).find(|&slot| *self.w.arrays.last_body.add(slot) == other)
        }
    }

    /// Makes room to remember another body, in place of one that is not close or pushes the least.
    unsafe fn take_slot(&self, id: usize, other: usize) -> usize {
        unsafe {
            let a = &self.w.arrays;
            let mut slot = SLOTS * id;
            let mut least = f64::INFINITY;
            for i in slot..SLOTS * (id + 1) {
                let worth = if *a.last_vertex.add(i) == NONE { -1.0 } else { *a.last_load.add(i) };
                if worth < least {
                    least = worth;
                    slot = i;
                }
            }
            *a.last_body.add(slot) = self.mesh(other).id;
            *a.last_load.add(slot) = 0.0;
            slot
        }
    }

    /// Finds the contact vertex of each body that is nearest to the point, or NONE if none is within reach.
    unsafe fn search_nearest(&self, bodies: &[Neighbour], p: Vector) {
        unsafe {
            for other in bodies {
                let mesh = self.mesh(other.body as usize);
                mesh.nearest_vertex = NONE;
                mesh.nearest_distance = 2.0 * REACH * REACH;
            }
            let [x, y, z] = p.map(|x| round(x / HASH_CELL) as i32);
            for corner in 0..8 {
                let mut e = *self.w.arrays.hash_head.add(hash(x - 1 + (corner >> 2), y - 1 + (corner >> 1 & 1), z - 1 + (corner & 1)));
                while e != NONE {
                    let spot = &*self.w.arrays.spots.add(e as usize);
                    let away = minus(spot.at, p);
                    let distance = dot(away, away);
                    let owner = self.mesh(spot.owner as usize);
                    if distance < owner.nearest_distance {
                        owner.nearest_distance = distance;
                        owner.nearest_vertex = spot.vertex;
                    }
                    e = spot.next;
                }
            }
        }
    }

    /// The deformed position of a vertex, worked out once per search.
    #[inline(always)]
    unsafe fn place(&self, body: usize, vertex: u32) -> Vector {
        unsafe {
            let mesh = self.mesh(body);
            let v = vertex as usize;
            let out = &mut *mesh.position.add(v);
            let stamp = &mut *mesh.stamp.add(v);
            if *stamp != self.stamp {
                *stamp = self.stamp;
                let corners = self.w.corners(self.w.bodies()[body].first_cell + *mesh.cell.add(v));
                let [u, v, w] = wide(*mesh.uvw.add(v));
                let (nu, nv, nw) = (1.0 - u, 1.0 - v, 1.0 - w);
                let weights =
                    [nu * nv * nw, u * nv * nw, nu * v * nw, u * v * nw, nu * nv * w, u * nv * w, nu * v * w, u * v * w];
                let x = |k: usize| Vec3::load(self.w.arrays.x.add(3 * corners[k] as usize)).scale(weights[k]);
                let p = x(0) + x(1) + x(2) + x(3) + x(4) + x(5) + x(6) + x(7);
                *out = p.parts().map(|x| x as f32);
            }
            wide(*out)
        }
    }

    #[inline(always)]
    unsafe fn corners(&self, body: usize, t: u32) -> [u32; 3] {
        unsafe { *self.mesh(body).triangles.add(t as usize) }
    }

    unsafe fn ring(&self, body: usize, hub: u32) -> &'static [u32] {
        unsafe {
            let mesh = self.mesh(body);
            let (from, to) = (*mesh.ring_start.add(hub as usize), *mesh.ring_start.add(hub as usize + 1));
            core::slice::from_raw_parts(mesh.ring_triangles.add(from as usize), (to - from) as usize)
        }
    }

    #[inline(always)]
    unsafe fn seamless(&self, body: usize, vertex: u32) -> u32 {
        unsafe { *self.mesh(body).seamless.add(vertex as usize) }
    }

    /// Walks along the mesh from a vertex to the vertex nearest to the point.
    unsafe fn descend(&self, body: usize, vertex: u32, to: Vector) -> u32 {
        unsafe {
            let away = |v: u32| {
                let d = minus(self.place(body, v), to);
                dot(d, d)
            };
            let mut distance = away(vertex);
            let mut hub = self.seamless(body, vertex);
            for _ in 0..MAX_WALK {
                let mut next = hub;
                for &t in self.ring(body, hub) {
                    // The mesh is closed, so the corners that follow the hub are all of its neighbours.
                    let [a, b, c] = self.corners(body, t);
                    let v = if self.seamless(body, a) == hub { b } else if self.seamless(body, b) == hub { c } else { a };
                    let d = away(v);
                    if d < distance {
                        distance = d;
                        next = v;
                    }
                }
                if next == hub {
                    break;
                }
                hub = self.seamless(body, next);
            }
            hub
        }
    }

    #[inline(always)]
    unsafe fn measure(&self, body: usize, t: u32, p: Vector) -> Closest {
        unsafe { closest_on_triangle(self.corners(body, t).map(|v| self.place(body, v)), p) }
    }

    /// Unit normal of a triangle, unless it has no area.
    unsafe fn face_normal(&self, body: usize, t: u32) -> Option<Vector> {
        unsafe {
            let [a, b, c] = self.corners(body, t).map(|v| self.place(body, v));
            let n = cross(minus(b, a), minus(c, a));
            let area = sqrt(dot(n, n));
            if area < 1e-10 { None } else { Some(n.map(|x| x / area)) }
        }
    }

    /// Adds a contact between a contact point and the nearest surface around `near`, a vertex of another body.
    unsafe fn add_joint(&self, body: usize, neighbour: &Neighbour, near: u32, id: usize, slot: Option<usize>, p: Vector) {
        unsafe {
            let a = &self.w.arrays;
            let other = neighbour.body as usize;
            let mesh = self.mesh(other);
            let cell = *a.contact_cell.add(id);
            let other_cell = self.w.bodies()[other].first_cell + *mesh.cell.add(near as usize);
            if *a.cell_welded.add(cell as usize) != 0 && *a.cell_welded.add(other_cell as usize) != 0 {
                return;
            }

            let mut nearest = f64::INFINITY;
            let mut share = [0.0; 3];
            let mut triangle = 0;
            let mut corners = [0; 3];
            let mut hub = self.seamless(other, near);
            // Squared distances of the ring that was measured last.
            let mut measured = (NONE, [0.0; MOST_REMEMBERED]);
            for _ in 0..4 {
                let mut improved = false;
                measured.0 = hub;
                for (i, &t) in self.ring(other, hub).iter().enumerate() {
                    let closest = self.measure(other, t, p);
                    if i < MOST_REMEMBERED {
                        measured.1[i] = closest.distance;
                    }
                    if closest.distance >= nearest - SAME_POINT {
                        continue;
                    }
                    nearest = closest.distance;
                    share = closest.share;
                    triangle = t;
                    corners = self.corners(other, t);
                    improved = true;
                }
                let next = self.seamless(other, corners[greatest(share)]);
                if !improved || next == hub {
                    break;
                }
                hub = next;
            }
            if nearest == f64::INFINITY {
                return;
            }

            // The normals of all triangles that share the closest point tell the true side together. At a vertex
            // each must count by its angle there, or many slim triangles outvote one wide one.
            let [fa, fb, fc] = share;
            let at_vertex = max(max(fa, fb), fc) > 1.0 - 1e-6;
            hub = self.seamless(other, corners[greatest(share)]);
            let mut sum = [0.0; 3];
            if min(min(fa, fb), fc) > 1e-6 {
                if let Some(face) = self.face_normal(other, triangle) {
                    sum = face;
                }
            } else {
                for (i, &t) in self.ring(other, hub).iter().enumerate() {
                    let distance = if measured.0 == hub && i < MOST_REMEMBERED { measured.1[i] } else { self.measure(other, t, p).distance };
                    if distance > nearest + SAME_POINT {
                        continue;
                    }
                    let Some(face) = self.face_normal(other, t) else { continue };
                    let mut part = 1.0;
                    if at_vertex {
                        let around = self.corners(other, t);
                        let corner = if self.seamless(other, around[0]) == hub { 0 } else if self.seamless(other, around[1]) == hub { 1 } else { 2 };
                        part = angle_at([0, 1, 2].map(|k| self.place(other, around[(corner + k) % 3])));
                    }
                    for k in 0..3 {
                        sum[k] += part * face[k];
                    }
                }
            }
            let [pa, pb, pc] = corners.map(|v| self.place(other, v));
            let mut n: Vector = core::array::from_fn(|k| p[k] - fa * pa[k] - fb * pb[k] - fc * pc[k]);
            let height = dot(n, sum);
            let mut gap = sqrt(nearest);
            if gap > 1e-4 {
                if height < 0.0 {
                    gap = -gap;
                }
                n = n.map(|x| x / gap);
            } else {
                let length = sqrt(dot(sum, sum));
                if length < 1e-6 {
                    return;
                }
                gap = height / length;
                n = sum.map(|x| x / length);
            }
            if gap > neighbour.reach {
                return;
            }
            // Surfaces that look the same way lie side by side, like the skins of two slices. A contact that
            // already carries load is kept more readily, or points at an edge would flicker.
            let along = dot(n, *(a.contact_normal.add(3 * id) as *const Vector));
            if along > (if slot.is_some_and(|slot| *a.last_load.add(slot) > 0.0) { 0.6 } else { 0.3 }) {
                return;
            }

            // The touched point, expressed in the cell of the vertex `near` through rest space.
            let rest = |v: u32| wide(*mesh.rest.add(v as usize));
            let ([ra, rb, rc], from) = (corners.map(rest), rest(near));
            let uvw = wide(*mesh.uvw.add(near as usize));
            let local: Vector = core::array::from_fn(|k| uvw[k] + (fa * ra[k] + fb * rb[k] + fc * rc[k] - from[k]) * mesh.scale);
            let anchor = core::array::from_fn(|k| p[k] - (fa * pa[k] + fb * pb[k] + fc * pc[k]));
            let weights = [*(a.contact_weight.add(8 * id) as *const [f64; 8]), corner_weights(local)];
            let cells = [cell, other_cell];
            let [one, two] = [0, 1].map(|i| self.blend(a.v, cells[i], &weights[i]));
            let slot = slot.unwrap_or_else(|| self.take_slot(id, other));
            let joint = Joint {
                weights,
                normal: n,
                anchor,
                speed: max(0.0, (two[0] - one[0]) * n[0] + (two[1] - one[1]) * n[1] + (two[2] - one[2]) * n[2]),
                inverse: [0, 1].map(|i| self.inverse_mass(cells[i], &weights[i])),
                cell: cells,
                body: [body as u32, other as u32],
                slot: slot as u32,
                wait: 0,
            };
            *a.last_vertex.add(slot) = if gap > -TRUSTED_OVERLAP { hub } else { NONE };

            let count = &mut crate::world().counts.joints;
            // The call may move every array, and changes the addresses in the world if it does.
            room_for_joints(*count + 1);
            core::ptr::write(crate::world().arrays.joints.add(*count as usize), joint);
            *count += 1;
        }
    }

    /// The value of a node quantity at a point of a cell.
    unsafe fn blend(&self, of: *const f64, cell: u32, weights: &[f64; 8]) -> Vector {
        unsafe {
            let mut p = Vec3::new(0.0, 0.0, 0.0);
            for (&node, &weight) in self.w.corners(cell).iter().zip(weights) {
                p = p + Vec3::load(of.add(3 * node as usize)).scale(weight);
            }
            p.parts()
        }
    }

    unsafe fn inverse_mass(&self, cell: u32, weights: &[f64; 8]) -> f64 {
        unsafe {
            let corners = self.w.corners(cell);
            corners.iter().zip(weights).fold(0.0, |sum, (&node, &weight)| sum + weight * weight * *self.w.arrays.inv_mass.add(node as usize))
        }
    }
}

/// Trilinear weights, in the order of operations of `cornerWeights` in src/physics/pool.ts.
fn corner_weights([u, v, w]: Vector) -> [f64; 8] {
    let (a, b, c, d) = ((1.0 - v) * (1.0 - w), v * (1.0 - w), (1.0 - v) * w, v * w);
    [(1.0 - u) * a, u * a, (1.0 - u) * b, u * b, (1.0 - u) * c, u * c, (1.0 - u) * d, u * d]
}

/// The angle at the first corner of a triangle.
fn angle_at([a, b, c]: [Vector; 3]) -> f64 {
    let (u, v) = (minus(b, a), minus(c, a));
    let length = sqrt(dot(u, u) * dot(v, v));
    unsafe { acos(max(-1.0, min(1.0, dot(u, v) / length))) }
}

/// Ericson 2005, 5.1.5.
#[inline(always)]
fn closest_on_triangle([a, b, c]: [Vector; 3], p: Vector) -> Closest {
    let (ab, ac) = (minus(b, a), minus(c, a));
    let pairs = |to: Vector| {
        let away = minus(p, to);
        // Both products at once.
        let sum = V::new(ab[0], ac[0]) * V::splat(away[0]) + V::new(ab[1], ac[1]) * V::splat(away[1]) + V::new(ab[2], ac[2]) * V::splat(away[2]);
        (sum.first(), sum.second())
    };
    let ((d1, d2), (d3, d4), (d5, d6)) = (pairs(a), pairs(b), pairs(c));
    let (va, vb, vc) = (d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2);
    let (v, w) = if d1 <= 0.0 && d2 <= 0.0 {
        (0.0, 0.0)
    } else if d3 >= 0.0 && d4 <= d3 {
        (1.0, 0.0)
    } else if d6 >= 0.0 && d5 <= d6 {
        (0.0, 1.0)
    } else if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        (d1 / (d1 - d3), 0.0)
    } else if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        (0.0, d2 / (d2 - d6))
    } else if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        let w = (d4 - d3) / (d4 - d3 + (d5 - d6));
        (1.0 - w, w)
    } else {
        let sum = va + vb + vc;
        if sum != 0.0 { (vb / sum, vc / sum) } else { (0.0, 0.0) }
    };
    let away = minus(p, a);
    let d: Vector = core::array::from_fn(|k| away[k] - v * ab[k] - w * ac[k]);
    Closest { distance: dot(d, d), share: [1.0 - v - w, v, w] }
}
