//! Triangles from the field, by surface nets: one vertex in each cell that a surface goes through, and two triangles for
//! each edge between a node inside and one outside.
//!
//! The liquid ends at its own surface or at a wall. Each of them gets a sheet of its own, as if the other were not there,
//! and what of it lies beyond the other is cut off. So even the thinnest edge of a film is a smooth line.

use crate::field::{FAR, Field};
use crate::grid::{Block, EDGE, NODES, Sheet};
use crate::lane::{F, sqrt};
use crate::{Lists, Skin};
use core::arch::wasm32::{i16x8_narrow_i32x4, i32x4_shuffle, i32x4_trunc_sat_f32x4, v128_store64_lane};

/// A block with one more node before it and two behind it, in rows of 12.
const ROW: usize = 12;
const PLANE: usize = ROW * 11;
type Around = [f32; PLANE * 11 + 4];

/// The free surface goes on so far behind the sheet at the wall, in cells, or there would be gaps between them.
const OVER: [f32; 2] = [0.05, 0.0];

static NOTHING: [f32; NODES] = [-0.5; NODES];
static NO_WALL: [f32; NODES] = [FAR; NODES];
static mut VALUES: Around = [0.0; PLANE * 11 + 4];
static mut AWAY: Around = [0.0; PLANE * 11 + 4];

/// Lists for each vertex, and of the quads, of which a cell makes three at most.
pub struct Work {
    /// Which way each vertex faces, as four floats, before and after `even`.
    pub ways: [*mut F; 2],
    /// Above 0 for the vertices that are not beyond the other sheet.
    pub kept: *mut f32,
    pub quads: *mut [u32; 4],
}

/// Writes vertices.
struct Pen<'a> {
    lists: &'a mut Lists,
    work: &'a Work,
    cell: f32,
    most: usize,
    low: F,
    high: F,
}

impl Pen<'_> {
    /// `at` is in cells and `out` any length.
    #[inline(always)]
    unsafe fn put(&mut self, at: F, out: F, kept: f32) {
        unsafe {
            let v = self.lists.vertices;
            if v >= self.most {
                return;
            }
            self.lists.vertices = v + 1;
            let place = at * F::all(self.cell);
            self.low = self.low.min(place);
            self.high = self.high.max(place);
            place.store(self.lists.position.add(v) as *mut f32);
            *self.work.ways[0].add(v) = unit(out);
            *self.work.kept.add(v) = kept;
        }
    }
}

#[inline(always)]
fn unit(a: F) -> F {
    a * F::all(1.0 / sqrt((a * a).sum().max(1e-20)))
}

pub unsafe fn net(skin: &mut Skin) {
    unsafe {
        let Skin { lists, field, cell, most_vertices, work, .. } = skin;
        let mut pen = Pen { low: F::all(f32::INFINITY), high: F::all(f32::NEG_INFINITY), lists, work, cell: *cell, most: *most_vertices };
        for b in 0..field.grid.count {
            vertices(field, b, &mut pen);
        }
        let Pen { low, high, .. } = pen;
        lists.low = [low.at::<0>(), low.at::<1>(), low.at::<2>()];
        lists.high = [high.at::<0>(), high.at::<1>(), high.at::<2>()];
        if lists.vertices == *most_vertices {
            lists.vertices = 0;
            return;
        }
        let mut end = work.quads;
        for b in 0..field.grid.count {
            for sheet in 0..2 {
                end = faces(field, b, sheet, end);
            }
        }
        let quads = core::slice::from_raw_parts(work.quads, end.offset_from(work.quads) as usize);
        even(lists, work, quads);
        cut(lists, work, quads, *most_vertices);
    }
}

/// Lets each vertex face like those around it. Single particles make waves in the surface that are far too low to see,
/// but not in what it mirrors. This blends along the surface only, so both sides of a sheet keep their own direction.
unsafe fn even(lists: &Lists, work: &Work, quads: &[[u32; 4]]) {
    unsafe {
        let [from, to] = work.ways;
        for v in 0..lists.vertices {
            *to.add(v) = F::all(0.0);
        }
        for quad in quads {
            let all = quad.map(|v| v as usize);
            let sum = *from.add(all[0]) + *from.add(all[1]) + *from.add(all[2]) + *from.add(all[3]);
            for v in all {
                *to.add(v) += sum;
            }
        }
        for v in 0..lists.vertices {
            *to.add(v) = unit(*to.add(v));
            face(lists, v, *to.add(v));
        }
    }
}

#[inline(always)]
unsafe fn face(lists: &Lists, vertex: usize, way: F) {
    unsafe {
        let whole = i32x4_trunc_sat_f32x4((way * F::all(32767.0)).0);
        v128_store64_lane::<0>(i16x8_narrow_i32x4(whole, whole), lists.normal.add(vertex) as *mut u64);
    }
}

/// Makes triangles of the quads, without what lies beyond the other sheet.
unsafe fn cut(lists: &mut Lists, work: &Work, quads: &[[u32; 4]], most: usize) {
    unsafe {
        let mut to = lists.index;
        let end = to.add(6 * most - 9);
        for quad in quads {
            if to > end {
                break;
            }
            let kept = quad.map(|v| *work.kept.add(v as usize));
            let inside = kept.map(|k| k > 0.0);
            let count = inside.iter().filter(|&&k| k).count();
            if count == 0 {
                continue;
            }
            let [a, b, c, d] = *quad;
            if count == 4 {
                *(to as *mut [u32; 6]) = [a, b, c, a, c, d];
                to = to.add(6);
                continue;
            }
            // Each side of the quad that goes over the edge gets a vertex there. That makes one or two pieces of up to
            // five corners in all.
            let mut corners = [0; 8];
            let mut n = 0;
            for k in 0..4 {
                let next = (k + 1) % 4;
                if inside[k] {
                    corners[n] = quad[k];
                    n += 1;
                }
                if inside[k] != inside[next] && lists.vertices < most {
                    corners[n] = lists.vertices as u32;
                    n += 1;
                    // Always from the one inside, so that both quads at this side get the same place.
                    let (i, j) = if inside[k] { (k, next) } else { (next, k) };
                    between(lists, work, quad[i] as usize, quad[j] as usize, kept[i] / (kept[i] - kept[j]));
                }
            }
            for k in 2..n {
                *(to as *mut [u32; 3]) = [corners[0], corners[k - 1], corners[k]];
                to = to.add(3);
            }
        }
        lists.indices = to.offset_from(lists.index) as usize;
    }
}

/// Makes a vertex at a part of the way between two others.
unsafe fn between(lists: &mut Lists, work: &Work, from: usize, to: usize, part: f32) {
    unsafe {
        let v = lists.vertices;
        lists.vertices += 1;
        let (a, b) = (*lists.position.add(from), *lists.position.add(to));
        *lists.position.add(v) = [0, 1, 2].map(|k| a[k] + part * (b[k] - a[k]));
        let (a, b) = (*work.ways[1].add(from), *work.ways[1].add(to));
        face(lists, v, unit(a + (b - a) * F::all(part)));
    }
}

/// The bits of one sheet for each row of nodes, with those of the first node of the next block.
type Rows = [[u32; 9]; 9];

/// Finds the cells of a block that a surface goes through, and makes their vertices.
unsafe fn vertices(field: &mut Field, block: usize, pen: &mut Pen) {
    unsafe {
        let [x, y, z] = (*field.grid.blocks.add(block)).at;
        let next: [Option<usize>; 8] = core::array::from_fn(|k| if k == 0 { Some(block) } else { field.grid.find([x + (k & 1) as i32, y + (k >> 1 & 1) as i32, z + (k >> 2) as i32]) });
        let walled = next.iter().any(|b| b.is_some_and(|b| (*field.grid.blocks.add(b)).wall > 0));
        let mut any = [0; 2];
        for sheet in 0..if walled { 2 } else { 1 } {
            let (mut inside, mut near): (Rows, Rows) = ([[0; 9]; 9], [[0; 9]; 9]);
            for (k, one) in next.iter().enumerate() {
                let one = one.map_or(&Sheet::NONE[sheet], |b| &(*field.grid.blocks.add(b)).sheets[sheet]);
                let (ys, zs) = (if k & 2 == 0 { 0..8 } else { 8..9 }, if k & 4 == 0 { 0..8 } else { 8..9 });
                for z in zs {
                    for y in ys.clone() {
                        let row = (y & 7) + 8 * (z & 7);
                        let bits = |row: u8| if k & 1 == 0 { row as u32 } else { (row as u32 & 1) << 8 };
                        inside[z][y] |= bits(one.inside[row]);
                        near[z][y] |= bits(one.near[row]);
                    }
                }
            }
            let active = &mut (*field.grid.blocks.add(block)).sheets[sheet].active;
            for z in 0..8 {
                for y in 0..8 {
                    let four = |rows: &Rows| [rows[z][y], rows[z][y + 1], rows[z + 1][y], rows[z + 1][y + 1]];
                    let ([a, b, c, d], [e, f, g, h]) = (four(&inside), four(&near));
                    let (some, all, near) = (a | b | c | d, a & b & c & d, e | f | g | h);
                    let here = (some | some >> 1) & !(all & all >> 1) & (near | near >> 1) & 0xff;
                    active[y + 8 * z] = here as u8;
                    any[sheet] |= here;
                }
            }
        }
        if !walled {
            (*field.grid.blocks.add(block)).sheets[1].active = [0; 64];
        }
        if any[0] | any[1] == 0 {
            return;
        }
        let lists = [&mut *(&raw mut VALUES), &mut *(&raw mut AWAY)];
        gather(field, [x, y, z], lists[0], |b| b.map_or(NOTHING.as_ptr(), |b| field.grid.values.add(b) as *const f32));
        if walled {
            gather(field, [x, y, z], lists[1], |b| match b.map(|b| (*field.grid.blocks.add(b)).wall) {
                None | Some(0) => NO_WALL.as_ptr(),
                Some(wall) => (*field.walls.add(wall as usize - 1)).away.as_ptr(),
            });
        }
        let corner = F::new((x * 8) as f32, (y * 8) as f32, (z * 8) as f32, 0.0);
        for sheet in 0..2 {
            if any[sheet] == 0 {
                continue;
            }
            let Sheet { active, first, .. } = &mut (*field.grid.blocks.add(block)).sheets[sheet];
            let (own, other) = (&*lists[sheet], &*lists[1 - sheet]);
            for row in 0..64 {
                first[row] = pen.lists.vertices as u32;
                let mut left = active[row] as u32;
                while left != 0 {
                    let x = left.trailing_zeros() as usize;
                    left &= left - 1;
                    let (y, z) = (row & 7, row >> 3);
                    let from = 1 + x + ROW * (1 + y) + PLANE * (1 + z);
                    let start = crossing(own, from);
                    let (value, slope) = sample(own, from, start);
                    let at = step(start, value, slope);
                    let kept = if walled { blend(other, from, at) + OVER[sheet] } else { 1.0 };
                    pen.put(corner + F::new(x as f32, y as f32, z as f32, 0.0) + at, F::all(0.0) - slope, kept);
                }
            }
        }
    }
}

unsafe fn gather(field: &Field, [x, y, z]: [i32; 3], out: &mut Around, list: impl Fn(Option<usize>) -> *const f32) {
    unsafe {
        let lists: [*const f32; 27] = core::array::from_fn(|k| list(field.grid.find([x + k as i32 % 3 - 1, y + k as i32 / 3 % 3 - 1, z + k as i32 / 9 - 1])));
        for iz in 0..11 {
            let (bz, z) = ((iz + 7) / 8, (iz + 7) % 8);
            for iy in 0..11 {
                let (by, y) = ((iy + 7) / 8, (iy + 7) % 8);
                let k = 3 * by + 9 * bz;
                let from = 8 * y + 64 * z;
                let to = out.as_mut_ptr().add(ROW * iy + PLANE * iz);
                *to = *lists[k].add(from + 7);
                F::load(lists[k + 1].add(from)).store(to.add(1));
                F::load(lists[k + 1].add(from + 4)).store(to.add(5));
                *(to.add(9) as *mut u64) = (lists[k + 2].add(from) as *const u64).read_unaligned();
            }
        }
    }
}

/// The values at the corners of a cell: those with the lower z, then the others.
#[inline(always)]
unsafe fn corners(values: &Around, from: usize) -> (F, F) {
    unsafe {
        let v = values.as_ptr().add(from);
        (F::pairs(v, v.add(ROW)), F::pairs(v.add(PLANE), v.add(PLANE + ROW)))
    }
}

/// The values at the lower and at the upper ends of the edges of a cell, for the four edges along each axis.
#[inline(always)]
unsafe fn ends(values: &Around, from: usize) -> [[F; 2]; 3] {
    unsafe {
        let (c, d) = corners(values, from);
        [
            [F(i32x4_shuffle::<0, 2, 4, 6>(c.0, d.0)), F(i32x4_shuffle::<1, 3, 5, 7>(c.0, d.0))],
            [F(i32x4_shuffle::<0, 1, 4, 5>(c.0, d.0)), F(i32x4_shuffle::<2, 3, 6, 7>(c.0, d.0))],
            [c, d],
        ]
    }
}

/// The mean of the places where the edges of a cell cross the surface.
#[inline(always)]
unsafe fn crossing(values: &Around, from: usize) -> [f32; 3] {
    unsafe {
        let (none, one) = (F::all(0.0), F::all(1.0));
        let [(tx, mx), (ty, my), (tz, mz)] = ends(values, from).map(|[a, b]| {
            let across = a.above(none).differs(b.above(none));
            (across & (a / across.pick(a - b, one)), across & one)
        });
        let (low, high) = (F::new(0.0, 1.0, 0.0, 1.0), F::new(0.0, 0.0, 1.0, 1.0));
        let part = 1.0 / (mx + my + mz).sum();
        [(tx + low * (my + mz)).sum() * part, (ty + low * mx + high * mz).sum() * part, (tz + high * (mx + my)).sum() * part]
    }
}

/// The value at a place in a cell, blended from the corners.
#[inline(always)]
unsafe fn blend(values: &Around, from: usize, at: F) -> f32 {
    unsafe {
        let ((c, d), [x, y, z, _]) = (corners(values, from), at.list());
        let four = c + (d - c) * F::all(z);
        (four * F::new(1.0 - x, x, 1.0 - x, x) * F::new(1.0 - y, 1.0 - y, y, y)).sum()
    }
}

/// The value at a place in a cell and how it changes along each axis, blended from the corners.
#[inline(always)]
unsafe fn sample(values: &Around, from: usize, [x, y, z]: [f32; 3]) -> (f32, F) {
    unsafe {
        let v = values.as_ptr().add(from);
        let (a, b) = (v, v.add(PLANE));
        let level = F::new(1.0 - x, x, 1.0 - x, x) * F::new(1.0 - y, 1.0 - y, y, y);
        let (near, far) = (level * F::all(1.0 - z), level * F::all(z));
        let mid = F::pairs(a, a.add(ROW)) * near + F::pairs(b, b.add(ROW)) * far;
        let gx = (F::pairs(a.add(1), a.add(ROW + 1)) - F::pairs(a.sub(1), a.add(ROW - 1))) * near
            + (F::pairs(b.add(1), b.add(ROW + 1)) - F::pairs(b.sub(1), b.add(ROW - 1))) * far;
        let gy = (F::pairs(a.add(ROW), a.add(2 * ROW)) - F::pairs(a.sub(ROW), a)) * near
            + (F::pairs(b.add(ROW), b.add(2 * ROW)) - F::pairs(b.sub(ROW), b)) * far;
        let gz = (F::pairs(b, b.add(ROW)) - F::pairs(a.sub(PLANE), a.sub(PLANE).add(ROW))) * near
            + (F::pairs(b.add(PLANE), b.add(PLANE + ROW)) - F::pairs(a, a.add(ROW))) * far;
        (mid.sum(), F::new(gx.sum(), gy.sum(), gz.sum(), 0.0) * F::all(0.5))
    }
}

/// From a place in a cell towards where the value is 0, but not far out of the cell.
#[inline(always)]
fn step([x, y, z]: [f32; 3], value: f32, slope: F) -> F {
    let at = F::new(x, y, z, 0.0) - slope * F::all(value / (slope * slope).sum().max(1e-9));
    at.max(F::all(-0.1)).min(F::all(1.1))
}

const NO_VERTEX: u32 = u32::MAX;

/// Where to look up the vertices of the cells in one row of a block.
#[derive(Clone, Copy)]
struct Row {
    active: u32,
    first: u32,
}

impl Row {
    #[inline(always)]
    unsafe fn of(field: &Field, block: Option<usize>, sheet: usize, row: usize) -> Row {
        let Some(block) = block else { return Row { active: 0, first: 0 } };
        let Sheet { active, first, .. } = unsafe { &(*field.grid.blocks.add(block)).sheets[sheet] };
        Row { active: active[row] as u32, first: first[row] }
    }

    /// `NO_VERTEX` where a sheet goes on into a cell that has none, as it can at the last block that anything reaches.
    #[inline(always)]
    fn vertex(self, x: usize) -> u32 {
        if self.active >> x & 1 == 0 {
            return NO_VERTEX;
        }
        self.first + (self.active & ((1 << x) - 1)).count_ones()
    }
}

/// Lists the quads of one sheet in a block, and returns the end of the list.
unsafe fn faces(field: &Field, block: usize, sheet: usize, mut to: *mut [u32; 4]) -> *mut [u32; 4] {
    unsafe {
        let Block { at: [bx, by, bz], sheets, .. } = &*field.grid.blocks.add(block);
        let next = |x: i32, y: i32, z: i32| field.grid.find([bx + x, by + y, bz + z]);
        let behind = [next(1, 0, 0), next(0, 1, 0), next(0, 0, 1)].map(|b| b.map_or(&Sheet::NONE[sheet], |b| &(*field.grid.blocks.add(b)).sheets[sheet]));
        let here = &sheets[sheet];
        // The nodes of a block are the lower ends of the edges whose faces it makes. Those edges can be in cells of the
        // blocks before it.
        let before: [Option<usize>; 8] = core::array::from_fn(|k| if k == 0 { Some(block) } else { next(-((k & 1) as i32), -((k >> 1 & 1) as i32), -((k >> 2) as i32)) });
        for z in 0..EDGE {
            for y in 0..EDGE {
                let row = y + EDGE * z;
                // The nodes at this row, one step along x, along y and along z.
                let four = |of: fn(&Sheet) -> &[u8; 64]| {
                    let own = of(here);
                    let after_y = if y < 7 { own[row + 1] } else { of(behind[1])[EDGE * z] };
                    let after_z = if z < 7 { own[row + EDGE] } else { of(behind[2])[y] };
                    [own[row], own[row] >> 1 | of(behind[0])[row] << 7, after_y, after_z].map(u32::from)
                };
                let ([inside, x1, y1, z1], [near, xn, yn, zn]) = (four(|s| &s.inside), four(|s| &s.near));
                let along = [(inside ^ x1) & (near | xn), (inside ^ y1) & (near | yn), (inside ^ z1) & (near | zn)];
                if along[0] | along[1] | along[2] == 0 {
                    continue;
                }
                // The rows of cells at this one and before it along y and z, each with the one before it along x.
                let rows: [[Row; 2]; 4] = core::array::from_fn(|k| {
                    let (dy, dz) = (k & 1, k >> 1);
                    let block = (y < dy) as usize * 2 + (z < dz) as usize * 4;
                    let row = ((y + 8 - dy) & 7) + EDGE * ((z + 8 - dz) & 7);
                    [Row::of(field, before[block], sheet, row), Row::of(field, before[block + 1], sheet, row)]
                });
                let vertex = |k: usize, x: usize, left: usize| if x >= left { rows[k][0].vertex(x - left) } else { rows[k][1].vertex(7) };
                for (axis, along) in along.into_iter().enumerate() {
                    let mut left = along;
                    while left != 0 {
                        let x = left.trailing_zeros() as usize;
                        left &= left - 1;
                        // Around the edge, seen from its upper end.
                        let [p, q, r, s] = match axis {
                            0 => [vertex(0, x, 0), vertex(1, x, 0), vertex(3, x, 0), vertex(2, x, 0)],
                            1 => [vertex(0, x, 0), vertex(2, x, 0), vertex(2, x, 1), vertex(0, x, 1)],
                            _ => [vertex(0, x, 0), vertex(0, x, 1), vertex(1, x, 1), vertex(1, x, 0)],
                        };
                        // Any other vertex in its place would draw a line across the picture.
                        if [p, q, r, s].contains(&NO_VERTEX) {
                            continue;
                        }
                        *to = if inside >> x & 1 == 1 { [p, q, r, s] } else { [p, s, r, q] };
                        to = to.add(1);
                    }
                }
            }
        }
        to
    }
}

/// Tells each vertex which liquid it is of.
pub unsafe fn paint(skin: &mut Skin) {
    unsafe {
        let Skin { lists, count, coded, coded_vertices, near, .. } = skin;
        let kinds = core::slice::from_raw_parts(lists.kind, *count);
        let codes = core::slice::from_raw_parts_mut(lists.code, lists.vertices);
        lists.recoded = 0;
        let Some(kind) = kinds.first().map(|&k| k as i32) else { return };
        if kinds.iter().all(|&k| k as i32 == kind) {
            if *coded == kind && lists.vertices <= *coded_vertices {
                return;
            }
            lists.recoded = 1;
            codes.fill(lists.codes[kind as usize]);
            *coded = kind;
            *coded_vertices = lists.vertices;
            return;
        }
        lists.recoded = 1;
        *coded = -1;
        for (v, code) in codes.iter_mut().enumerate() {
            let nearest = near.nearest(lists, *lists.position.add(v));
            *code = lists.codes[kinds[nearest] as usize];
        }
    }
}
