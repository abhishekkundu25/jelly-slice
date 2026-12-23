//! Closes the cut line with faces on the fracture surface.

use super::SURFACE_SPACING;
use super::clip::Clipped;
use super::fracture::Fracture;
use super::points::{Place, Points, Source};
use super::triangulate::{Flat, interior_points, triangulate_region};
use crate::lane::{max, min};
use crate::number::{Vector, cross, distance, dot, hypot3, length, minus, wide};
use alloc::vec;
use alloc::vec::Vec;

/// One connected face of the cut.
pub struct Cap {
    /// Loops of the clipped surface that bound it.
    pub loops: Vec<usize>,
    /// Points, counter-clockwise seen from the positive side.
    pub triangles: Vec<[u32; 3]>,
}

struct Projection {
    u: Vector,
    v: Vector,
    origin: Vector,
}

impl Projection {
    fn of(&self, p: Vector) -> Flat {
        let from = minus(p, self.origin);
        [dot(from, self.u), dot(from, self.v)]
    }

    fn outline(&self, coordinates: &[Vector], chain: &[u32]) -> Vec<Flat> {
        chain.iter().map(|&p| self.of(coordinates[p as usize])).collect()
    }
}

fn signed_area(outline: &[Flat]) -> f64 {
    let mut sum = 0.0;
    let mut before = outline[outline.len() - 1];
    for &p in outline {
        sum += before[0] * p[1] - p[0] * before[1];
        before = p;
    }
    sum / 2.0
}

fn contains(outline: &[Flat], [x, y]: Flat) -> bool {
    let mut inside = false;
    let mut b = outline[outline.len() - 1];
    for &a in outline {
        if (a[1] > y) != (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) {
            inside = !inside;
        }
        b = a;
    }
    inside
}

/// Loops are normally laid out flat in world space. Where the deformation folds them over themselves, the rest pose
/// is tried instead. Returns None when neither gives a clean face. Adds the interior points to `points`.
pub fn cap_loops(source: &Source, clipped: &Clipped, points: &mut Points, fracture: &Fracture) -> Option<Vec<Cap>> {
    let mut solver = Solver { source, fracture, cell: 0 };
    cap_in_world(clipped, points, &mut solver).or_else(|| cap_in_rest(clipped, points, &mut solver))
}

fn cap_in_world(clipped: &Clipped, points: &mut Points, solver: &mut Solver) -> Option<Vec<Cap>> {
    let Solver { fracture, .. } = *solver;
    let plane = Projection { u: fracture.tangent_u, v: fracture.tangent_v, origin: fracture.origin };
    let outlines: Vec<Vec<Flat>> = clipped.loops.iter().map(|chain| plane.outline(&points.world, chain)).collect();
    let areas: Vec<f64> = outlines.iter().map(|o| signed_area(o)).collect();
    let regions = assign_holes(&areas, |hole, around| contains(&outlines[around], outlines[hole][0]))?;
    build_caps(clipped, points, solver, regions, |region, points| Layout {
        outlines: region.iter().map(|&l| outlines[l].clone()).collect(),
        spacing: SURFACE_SPACING * stretch_along(points, region.iter().map(|&l| &clipped.loops[l])),
        rest: None,
    })
}

fn cap_in_rest(clipped: &Clipped, points: &mut Points, solver: &mut Solver) -> Option<Vec<Cap>> {
    let facing: Vec<Vector> = clipped.loops.iter().map(|chain| area_vector(&points.rest, chain)).collect();
    let areas: Vec<f64> = clipped.loops.iter().zip(&facing).map(|(chain, &n)| {
        let towards = chain.iter().fold(0.0, |sum, &p| sum + dot(n, solver.rest_gradient(&points.place[p as usize])));
        let sign = if towards > 0.0 { 1.0 } else if towards < 0.0 { -1.0 } else { towards };
        sign * hypot3(n[0], n[1], n[2])
    }).collect();
    let projections: Vec<Projection> = clipped.loops.iter().zip(&facing).map(|(chain, &n)| {
        let n = unit(n);
        let helper = if n[0].abs() < 0.6 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
        let u = unit(cross(helper, n));
        Projection { u, v: cross(n, u), origin: points.rest[chain[0] as usize] }
    }).collect();
    let outlines: Vec<Vec<Flat>> = clipped.loops.iter().zip(&projections).map(|(chain, onto)| onto.outline(&points.rest, chain)).collect();
    let regions = assign_holes(&areas, |hole, around| {
        contains(&outlines[around], projections[around].of(points.rest[clipped.loops[hole][0] as usize]))
    })?;
    build_caps(clipped, points, solver, regions, |region, points| {
        let onto = &projections[region[0]];
        Layout {
            outlines: region.iter().map(|&l| onto.outline(&points.rest, &clipped.loops[l])).collect(),
            spacing: SURFACE_SPACING,
            rest: Some(onto),
        }
    })
}

/// Groups each outer loop with its holes, outer loop first. None if a hole lies in no outer loop.
fn assign_holes(areas: &[f64], is_inside: impl Fn(usize, usize) -> bool) -> Option<Vec<Vec<usize>>> {
    let mut regions: Vec<Vec<usize>> = (0..areas.len()).filter(|&l| areas[l] > 0.0).map(|l| vec![l]).collect();
    for hole in (0..areas.len()).filter(|&l| !(areas[l] > 0.0)) {
        let mut best: Option<usize> = None;
        for (r, region) in regions.iter().enumerate() {
            let around = region[0];
            if areas[around] < -areas[hole] || !is_inside(hole, around) {
                continue;
            }
            if best.is_none_or(|b| areas[around] < areas[regions[b][0]]) {
                best = Some(r);
            }
        }
        regions[best?].push(hole);
    }
    Some(regions)
}

struct Layout<'a> {
    outlines: Vec<Vec<Flat>>,
    spacing: f64,
    /// Where the outlines are laid out if not on the plane of the fracture.
    rest: Option<&'a Projection>,
}

fn build_caps<'a>(
    clipped: &Clipped, points: &mut Points, solver: &mut Solver, regions: Vec<Vec<usize>>, layout_of: impl Fn(&[usize], &Points) -> Layout<'a>,
) -> Option<Vec<Cap>> {
    let before = points.len();
    let mut caps = Vec::with_capacity(regions.len());
    for region in regions {
        let layout = layout_of(&region, points);
        let sizes: Vec<usize> = region.iter().map(|&l| clipped.loops[l].len()).collect();
        let mut flat = layout.outlines.concat();
        let interior = interior_points(&flat, &sizes, layout.spacing);
        flat.extend(interior);
        let Some(mut triangles) = triangulate_region(&flat, &sizes) else {
            points.truncate(before);
            return None;
        };
        let mut ids: Vec<u32> = region.iter().flat_map(|&l| clipped.loops[l].iter().copied()).collect();
        let boundary_count = ids.len();
        ids.extend((boundary_count..flat.len()).map(|_| points.push() as u32));
        lift_interior(points, solver, &ids, boundary_count, &flat, &triangles, &layout);
        for t in &mut triangles {
            *t = t.map(|i| ids[i as usize]);
        }
        caps.push(Cap { loops: region, triangles });
    }
    Some(caps)
}

fn lift_interior(
    points: &mut Points, solver: &mut Solver, ids: &[u32], boundary_count: usize, flat: &[Flat], triangles: &[[u32; 3]], layout: &Layout,
) {
    let source = solver.source;
    let count = ids.len();
    let mut starts = vec![0u32; count + 1];
    for &i in triangles.as_flattened() {
        starts[i as usize + 1] += 1;
    }
    for i in 0..count {
        starts[i + 1] += starts[i];
    }
    let mut cursor = starts.clone();
    let mut neighbours = vec![0u32; 3 * triangles.len()];
    for t in triangles {
        for k in 0..3 {
            let at = &mut cursor[t[k] as usize];
            neighbours[*at as usize] = t[(k + 1) % 3];
            *at += 1;
        }
    }
    let around = |i: usize| &neighbours[starts[i] as usize..starts[i + 1] as usize];

    let mut is_seen = vec![false; count];
    let mut is_lost = vec![false; count];
    let mut queue: Vec<u32> = Vec::with_capacity(count);
    is_seen[..boundary_count].fill(true);
    queue.extend(0..boundary_count as u32);
    let mut head = 0;
    while head < queue.len() {
        let i = queue[head] as usize;
        head += 1;
        let from = ids[i] as usize;
        for &j in around(i) {
            let j = j as usize;
            if is_seen[j] {
                continue;
            }
            is_seen[j] = true;
            queue.push(j as u32);
            let start = points.rest[from];
            let found = solver.solve(layout.rest, flat[j], start);
            is_lost[j] = found.is_none();
            points.put(source, ids[j] as usize, found.unwrap_or(start), points.place[from].cell);
        }
    }

    let average = |points: &Points, i: usize| {
        let degree = around(i).len() as f64;
        let mut middle = [0.0; 3];
        for &n in around(i) {
            let p = points.rest[ids[n as usize] as usize];
            for k in 0..3 {
                middle[k] += p[k] / degree;
            }
        }
        middle
    };
    let mut lost_count = 0;
    for i in boundary_count..count {
        let p = points.rest[ids[i] as usize];
        let degree = around(i).len() as f64;
        let reach = around(i).iter().fold(0.0, |sum, &n| sum + distance(p, points.rest[ids[n as usize] as usize]) / degree);
        let off = minus(p, average(points, i));
        // The exact rounding of `hypot` matters only right at the limit.
        let limit = 0.7 * reach;
        let rough = length(off);
        let is_off = if (rough - limit).abs() > 1e-9 * limit { rough > limit } else { hypot3(off[0], off[1], off[2]) > limit };
        is_lost[i] |= is_off;
        lost_count += is_lost[i] as u32;
    }
    if lost_count == 0 {
        return;
    }
    for _ in 0..40 {
        for i in (boundary_count..count).filter(|&i| is_lost[i]) {
            let p = ids[i] as usize;
            points.put(source, p, average(points, i), points.place[p].cell);
        }
    }
}

fn stretch_along<'a>(points: &Points, loops: impl Iterator<Item = &'a Vec<u32>>) -> f64 {
    let (mut world, mut rest) = (0.0, 0.0);
    for chain in loops {
        for (i, &p) in chain.iter().enumerate() {
            let (p, q) = (p as usize, chain[(i + 1) % chain.len()] as usize);
            world += distance(points.world[p], points.world[q]);
            rest += distance(points.rest[p], points.rest[q]);
        }
    }
    min(6.0, max(0.15, world / rest))
}

fn area_vector(coordinates: &[Vector], chain: &[u32]) -> Vector {
    let mut sum = [0.0; 3];
    for (i, &p) in chain.iter().enumerate() {
        let n = cross(coordinates[p as usize], coordinates[chain[(i + 1) % chain.len()] as usize]);
        for k in 0..3 {
            sum[k] += n[k] / 2.0;
        }
    }
    sum
}

fn unit(a: Vector) -> Vector {
    let length = hypot3(a[0], a[1], a[2]);
    let length = if length == 0.0 { 1.0 } else { length };
    a.map(|x| x / length)
}

struct Solver<'a> {
    source: &'a Source<'a>,
    fracture: &'a Fracture,
    /// Of the latest position tried. The next one is close by, should it lie in no cell.
    cell: u32,
}

/// Farthest that a position may lie outside of its cell, in cells.
const REACH: f64 = 0.35;

fn is_in_body(place: &Place) -> bool {
    place.uvw.iter().fold(f64::NEG_INFINITY, |most, &x| max(most, max(-x, x - 1.0))) < REACH
}

impl Solver<'_> {
    /// Refines a nearby rest position into the one that belongs at `flat` on the cut.
    fn solve(&mut self, laid_in_rest: Option<&Projection>, flat: Flat, rest: Vector) -> Option<Vector> {
        let [x, y] = flat;
        match laid_in_rest {
            None => {
                let Fracture { origin, normal: n, tangent_u: u, tangent_v: v, .. } = self.fracture;
                let h = self.fracture.height(x, y);
                self.reach(rest, core::array::from_fn(|k| origin[k] + x * u[k] + y * v[k] + h * n[k]))
            }
            Some(Projection { u, v, origin }) => {
                let n = cross(*u, *v);
                let w = dot(minus(rest, *origin), n);
                self.slide(core::array::from_fn(|k| origin[k] + x * u[k] + y * v[k] + w * n[k]), n)
            }
        }
    }

    fn probe(&mut self, rest: Vector) -> Place {
        let (_, place) = self.source.locate(rest, self.cell);
        self.cell = place.cell;
        place
    }

    /// World derivatives along rest x, y and z.
    fn jacobian(&self, place: &Place) -> [Vector; 3] {
        let size = self.source.cell_size;
        let mut out = [[0.0; 3]; 3];
        for (corner, &node) in self.source.cells[place.cell as usize].iter().enumerate() {
            let [u, v, w] = place.uvw;
            let fu = if corner & 1 != 0 { u } else { 1.0 - u };
            let fv = if corner & 2 != 0 { v } else { 1.0 - v };
            let fw = if corner & 4 != 0 { w } else { 1.0 - w };
            let sign = |bit: usize| if corner & bit != 0 { 1.0 } else { -1.0 };
            let slopes = [(sign(1) * fv * fw) / size, (sign(2) * fu * fw) / size, (sign(4) * fu * fv) / size];
            let p = wide(self.source.position[node as usize]);
            for (column, slope) in out.iter_mut().zip(slopes) {
                for k in 0..3 {
                    column[k] += slope * p[k];
                }
            }
        }
        out
    }

    /// Finds the rest position that is now at a world position.
    fn reach(&mut self, mut rest: Vector, to: Vector) -> Option<Vector> {
        for step in 0..16 {
            let place = self.probe(rest);
            let e = minus(to, self.source.world(&place));
            if dot(e, e) < 1e-11 {
                return is_in_body(&place).then_some(rest);
            }
            let [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = self.jacobian(&place);
            let (px, py, pz) = (by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
            let determinant = ax * px + ay * py + az * pz;
            if !(determinant.abs() > 1e-5) {
                return None;
            }
            let d = [
                (e[0] * px + e[1] * py + e[2] * pz) / determinant,
                (e[0] * (cy * az - cz * ay) + e[1] * (cz * ax - cx * az) + e[2] * (cx * ay - cy * ax)) / determinant,
                (e[0] * (ay * bz - az * by) + e[1] * (az * bx - ax * bz) + e[2] * (ax * by - ay * bx)) / determinant,
            ];
            let limit = min(1.0, (0.8 * self.source.cell_size) / length(d)) * (if step > 7 { 0.5 } else { 1.0 });
            for k in 0..3 {
                rest[k] += d[k] * limit;
            }
        }
        None
    }

    /// Moves a rest position along a direction until it lies on the fracture.
    fn slide(&mut self, mut rest: Vector, direction: Vector) -> Option<Vector> {
        let fracture = self.fracture;
        for step in 0..16 {
            let place = self.probe(rest);
            let offset = minus(self.source.world(&place), fracture.origin);
            let distance = dot(offset, fracture.normal) - fracture.height(dot(offset, fracture.tangent_u), dot(offset, fracture.tangent_v));
            if distance.abs() < 3e-6 {
                return is_in_body(&place).then_some(rest);
            }
            let slope = dot(self.rest_gradient(&place), direction);
            if slope.abs() < 1e-3 {
                return None;
            }
            let limit = 0.8 * self.source.cell_size;
            let step = min(limit, max(-limit, -distance / slope)) * (if step > 7 { 0.5 } else { 1.0 });
            for k in 0..3 {
                rest[k] += step * direction[k];
            }
        }
        None
    }

    /// Rest direction in which the distance to the fracture plane grows.
    fn rest_gradient(&self, place: &Place) -> Vector {
        self.jacobian(place).map(|column| dot(column, self.fracture.normal))
    }
}
