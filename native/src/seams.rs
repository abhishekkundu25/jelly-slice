//! Finds the vertices that faced each other before a cut, and measures how far apart they are now.
//! `Seams` in src/geometry/seams.ts says what this is for, and gives each face a block of memory.

use crate::lane::{max, min, sqrt};
use crate::number::{Vector, dot, floor, minus, wide};
use core::arch::wasm32::*;
use core::slice::from_raw_parts_mut;

const REST_TOLERANCE: f64 = 0.035;
const CELL: f64 = REST_TOLERANCE * 2.0;
const OPEN: f64 = 1.0;
/// Faces further apart than this in the world are open, whatever their rest positions.
const REACH: f64 = 0.12;
/// Vertices face each other if the product of their rest normals is not above this.
const FACING: f64 = -0.5;
const NONE: u32 = u32::MAX;
/// Words of the set of cells near a face.
const NEARBY: usize = 512;
/// The same number is in src/geometry/seams.ts.
const MOST_FACES: usize = 1024;

/// The cut and torn faces of a body, at the start of its block. The lists follow each other behind it.
#[repr(C, align(64))]
struct Face {
    vertex_count: u32,
    /// Vertices on cut or torn faces, which are called spots here.
    count: u32,
    /// One less than the number of slots in the table of cells, which is a power of two.
    mask: u32,
    /// Whether a gap has changed since the last update.
    stale: u32,
    /// Lowest and highest corner, now and at rest.
    now: [Vector; 2],
    rest: [Vector; 2],
}

/// What a spot faces.
#[repr(C)]
#[derive(Clone, Copy)]
struct Partner {
    /// Number of the face, or NONE.
    face: u32,
    vertex: u32,
    rest_distance: f32,
}

/// The spots in one cell of rest space.
#[repr(C)]
#[derive(Clone, Copy)]
struct Cell {
    /// Or NONE for an empty slot of the table.
    key: u32,
    start: u32,
    end: u32,
}

/// Vectors as a list per axis, with room for a register that starts at the last of them.
type Axes = [&'static mut [f32]; 3];

struct Lists {
    face: &'static mut Face,
    position: &'static [[f32; 3]],
    normal: &'static [[f32; 3]],
    /// Per vertex of the body.
    gap: &'static mut [f32],
    // The rest is per spot. Those of a cell stand together, in the order of their vertices.
    partners: &'static mut [Partner],
    vertices: &'static mut [u32],
    keys: &'static mut [u32],
    rest: Axes,
    rest_normal: Axes,
    /// Where the spots were when the face was measured.
    now: Axes,
    table: &'static mut [Cell],
    /// A bit for each cell that touches one with a spot. A few others share their bits.
    nearby: &'static mut [u32],
}

static mut FACES: [*mut Face; MOST_FACES] = [core::ptr::null_mut(); MOST_FACES];

fn slots(count: usize) -> usize {
    (count + 1).next_power_of_two()
}

/// Bytes of a block. Positions and then normals of all vertices come after the first 128.
#[unsafe(no_mangle)]
pub extern "C" fn face_bytes(vertex_count: usize, count: usize) -> usize {
    const { assert!(size_of::<Face>() == 128) }
    size_of::<Face>() + vertex_count * (12 + 12 + 4) + count * (size_of::<Partner>() + 4 + 4) + 9 * 4 * (count + 3)
        + size_of::<Cell>() * slots(count) + 4 * NEARBY
}

unsafe fn lists(number: usize) -> Lists {
    unsafe fn next<T>(at: &mut *mut u8, count: usize) -> &'static mut [T] {
        unsafe {
            let list = from_raw_parts_mut(*at as *mut T, count);
            *at = at.add(count * size_of::<T>());
            list
        }
    }
    unsafe {
        let face = &mut *FACES[number];
        let (vertex_count, count, slots) = (face.vertex_count as usize, face.count as usize, face.mask as usize + 1);
        let mut at = (face as *mut Face).add(1) as *mut u8;
        let at = &mut at;
        Lists {
            face,
            position: next(at, vertex_count),
            normal: next(at, vertex_count),
            gap: next(at, vertex_count),
            partners: next(at, count),
            vertices: next(at, count),
            keys: next(at, count),
            rest: [0; 3].map(|_| next(at, count + 3)),
            rest_normal: [0; 3].map(|_| next(at, count + 3)),
            now: [0; 3].map(|_| next(at, count + 3)),
            table: next(at, slots),
            nearby: next(at, NEARBY),
        }
    }
}

/// Where the vertex is that a spot faces.
#[inline(always)]
unsafe fn position_of(partner: &Partner) -> Vector {
    unsafe { wide(*(FACES[partner.face as usize].add(1) as *const [f32; 3]).add(partner.vertex as usize)) }
}

#[inline(always)]
fn read(axes: &Axes, i: usize) -> Vector {
    [axes[0][i] as f64, axes[1][i] as f64, axes[2][i] as f64]
}

fn write(axes: &mut Axes, i: usize, value: [f32; 3]) {
    for k in 0..3 {
        axes[k][i] = value[k];
    }
}

fn key_of(place: [i32; 3]) -> u32 {
    let [x, y, z] = place.map(|x| (x + 512) as u32 & 1023);
    x << 20 | y << 10 | z
}

fn place_at(key: u32) -> [i32; 3] {
    [key >> 20, key >> 10 & 1023, key & 1023].map(|x| x as i32 - 512)
}

fn place_of(rest: Vector) -> [i32; 3] {
    rest.map(|x| floor(x / CELL) as i32)
}

/// Word and bit of a cell in the set of those near a face.
#[inline(always)]
fn bit_of(key: u32) -> (usize, u32) {
    let h = key.wrapping_mul(0x9E3779B1) >> 18;
    ((h >> 5) as usize, 1 << (h & 31))
}

/// The slot of a cell in the table, or the one where it belongs.
#[inline(always)]
fn slot_of(table: &[Cell], key: u32) -> usize {
    let h = key.wrapping_mul(0x9E3779B1);
    let mut slot = (h ^ h >> 15) as usize & (table.len() - 1);
    while table[slot].key != key && table[slot].key != NONE {
        slot = (slot + 1) & (table.len() - 1);
    }
    slot
}

fn box_of(axes: &Axes, count: usize) -> [Vector; 2] {
    let [low, high] = [f64::INFINITY, f64::NEG_INFINITY];
    [
        core::array::from_fn(|k| axes[k][..count].iter().fold(low, |a, &b| min(a, b as f64))),
        core::array::from_fn(|k| axes[k][..count].iter().fold(high, |a, &b| max(a, b as f64))),
    ]
}

/// Tells where the block of a face is.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn place_face(number: usize, at: *mut u8) {
    unsafe { FACES[number] = at as *mut Face }
}

/// Fills the block of a new face. The other lists are those of its whole body.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn make_face(
    number: usize, vertex_count: usize, count: usize, rest: *const [f32; 3], normal: *const [f32; 3], kind: *const u8,
) {
    unsafe {
        let mask = slots(count) as u32 - 1;
        *FACES[number] = Face { vertex_count: vertex_count as u32, count: count as u32, mask, stale: 0, now: [[0.0; 3]; 2], rest: [[0.0; 3]; 2] };
        let mut l = lists(number);
        l.gap.fill(OPEN as f32);
        l.partners.fill(Partner { face: NONE, vertex: 0, rest_distance: 0.0 });
        l.table.fill(Cell { key: NONE, start: 0, end: 0 });
        let on_cut = || (0..vertex_count).filter(|&v| *kind.add(v) != 0);
        let key = |v: usize| key_of(place_of(wide(*rest.add(v))));
        for v in on_cut() {
            let key = key(v);
            let cell = &mut l.table[slot_of(l.table, key)];
            cell.key = key;
            cell.end += 1;
        }
        let mut total = 0;
        for cell in l.table.iter_mut() {
            let size = cell.end;
            (cell.start, cell.end) = (total, total);
            total += size;
        }
        for v in on_cut() {
            let key = key(v);
            let cell = &mut l.table[slot_of(l.table, key)];
            let i = cell.end as usize;
            cell.end += 1;
            l.vertices[i] = v as u32;
            l.keys[i] = key;
            write(&mut l.rest, i, *rest.add(v));
            write(&mut l.rest_normal, i, *normal.add(v));
        }
        l.face.rest = box_of(&l.rest, count);
        l.nearby.fill(0);
        for cell in l.table.iter().filter(|cell| cell.key != NONE) {
            let [x, y, z] = place_at(cell.key);
            for i in 0..27 {
                let (word, bit) = bit_of(key_of([x + i / 9 - 1, y + i / 3 % 3 - 1, z + i % 3 - 1]));
                l.nearby[word] |= bit;
            }
        }
    }
}

/// Must run after the positions of a face have changed and before `match_faces`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn measure_face(number: usize) {
    unsafe {
        let mut l = lists(number);
        for (i, &v) in l.vertices.iter().enumerate() {
            write(&mut l.now, i, l.position[v as usize]);
        }
        l.face.now = box_of(&l.now, l.vertices.len());
    }
}

fn apart(a: &[Vector; 2], b: &[Vector; 2], reach: f64) -> bool {
    (0..3).any(|k| a[0][k] > b[1][k] + reach || b[0][k] > a[1][k] + reach)
}

/// Finds partners in face `b` for the spots of `a`, and the other way round. `memory` has as much as `match_bytes` says.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn match_faces(a: usize, b: usize, memory: *mut f32) {
    unsafe {
        let (one, two) = (&*FACES[a], &*FACES[b]);
        if apart(&one.now, &two.now, REACH) || apart(&one.rest, &two.rest, 1.01 * REST_TOLERANCE) {
            return;
        }
        find_partners(a, b, memory);
        find_partners(b, a, memory);
    }
}

#[inline(always)]
fn length(d: Vector) -> f64 {
    sqrt(dot(d, d))
}

/// The spots of a face that may be partners for those in one cell, copied together. The cells come in the order in which
/// equals are taken: from high to low, along x first and along z last.
struct Crowd {
    count: usize,
    rest: [*mut f32; 3],
    rest_normal: [*mut f32; 3],
    now: [*mut f32; 3],
    scores: *mut f32,
    spots: *mut u32,
}

/// For each set of lanes, the bytes that bring them to the front in the same order.
static TO_FRONT: [[u8; 16]; 16] = {
    let mut table = [[0; 16]; 16];
    let mut mask = 0;
    while mask < 16 {
        let (mut lane, mut to) = (0, 0);
        while lane < 4 {
            if mask >> lane & 1 == 1 {
                let mut byte = 0;
                while byte < 4 {
                    table[mask][4 * to + byte] = (4 * lane + byte) as u8;
                    byte += 1;
                }
                to += 1;
            }
            lane += 1;
        }
        mask += 1;
    }
    table
};

/// Floats and words per spot in the memory of a crowd.
const CROWD_WORDS: usize = 11;

/// Bytes that `match_faces` needs to work, for faces of at most this many spots.
#[unsafe(no_mangle)]
pub extern "C" fn match_bytes(count: usize) -> usize {
    4 * CROWD_WORDS * (count + 4)
}

impl Crowd {
    unsafe fn new(memory: *mut f32, most: usize) -> Crowd {
        let list = |i: usize| unsafe { memory.add(i * (most + 4)) };
        let axes = |i: usize| core::array::from_fn(|k| list(i + k));
        Crowd { count: 0, rest: axes(0), rest_normal: axes(3), now: axes(6), scores: list(9), spots: list(10) as *mut u32 }
    }

    /// Takes the spots of `other` that are within reach of a box.
    unsafe fn gather(&mut self, other: &Lists, low: Vector, high: Vector) {
        unsafe {
            self.count = 0;
            let margin = 1.01 * REST_TOLERANCE + 1e-6;
            let (low, high) = (low.map(|x| x - margin), high.map(|x| x + margin));
            let (first, last) = (place_of(low), place_of(high));
            let (low, high) = (low.map(|x| f32x4_splat(x as f32)), high.map(|x| f32x4_splat(x as f32)));
            let from = [&other.rest, &other.rest_normal, &other.now].map(|axes| [axes[0].as_ptr(), axes[1].as_ptr(), axes[2].as_ptr()]);
            let to = [self.rest, self.rest_normal, self.now];
            for z in (first[2]..=last[2]).rev() {
                for y in (first[1]..=last[1]).rev() {
                    for x in (first[0]..=last[0]).rev() {
                        let cell = &other.table[slot_of(other.table, key_of([x, y, z]))];
                        for four in (cell.start..cell.end).step_by(4) {
                            let inside: [v128; 3] = core::array::from_fn(|k| {
                                let rest = v128_load(from[0][k].add(four as usize) as *const v128);
                                v128_and(f32x4_ge(rest, low[k]), f32x4_le(rest, high[k]))
                            });
                            let among = (1 << (cell.end - four).min(4)) - 1;
                            let mask = i32x4_bitmask(v128_and(v128_and(inside[0], inside[1]), inside[2])) as usize & among;
                            // Those inside move to the front, and the next four go over the others.
                            let order = v128_load(TO_FRONT[mask].as_ptr() as *const v128);
                            for list in 0..3 {
                                for k in 0..3 {
                                    let values = v128_load(from[list][k].add(four as usize) as *const v128);
                                    v128_store(to[list][k].add(self.count) as *mut v128, i8x16_swizzle(values, order));
                                }
                            }
                            let spots = i32x4_add(u32x4_splat(four), i32x4(0, 1, 2, 3));
                            v128_store(self.spots.add(self.count) as *mut v128, i8x16_swizzle(spots, order));
                            self.count += mask.count_ones() as usize;
                        }
                    }
                }
            }
            for i in 0..3 {
                *self.rest[0].add(self.count + i) = f32::INFINITY;
            }
        }
    }

    /// Finds the partner of a spot for which the sum of the distances at rest and now is lowest and below `best`.
    /// Among equals it is the first.
    #[inline(always)]
    unsafe fn find(&self, other: &Lists, rest: Vector, normal: Vector, now: Vector, best: f64) -> Option<Partner> {
        unsafe {
            let [at, facing, here] = [rest, normal, now].map(|v| v.map(|x| f32x4_splat(x as f32)));
            let square_of = |d: [v128; 3]| f32x4_add(f32x4_add(f32x4_mul(d[0], d[0]), f32x4_mul(d[1], d[1])), f32x4_mul(d[2], d[2]));
            let load = |axes: &[*mut f32; 3], k: usize, i: usize| v128_load(axes[k].add(i) as *const v128);
            // Single precision is off by far less than these margins.
            let above = |x: f64| f32x4_splat((x * 1.0001) as f32 + 1e-20);
            let reach = min(best, REST_TOLERANCE);
            let (near, faces, most) = (above(reach * reach), f32x4_splat(FACING as f32 + 1e-4), above(best));
            let far = f32x4_splat(f32::INFINITY);
            let mut lowest = far;
            for four in (0..self.count).step_by(4) {
                let away: [v128; 3] = core::array::from_fn(|k| f32x4_sub(load(&self.rest, k, four), at[k]));
                let product: [v128; 3] = core::array::from_fn(|k| f32x4_mul(load(&self.rest_normal, k, four), facing[k]));
                let gone: [v128; 3] = core::array::from_fn(|k| f32x4_sub(load(&self.now, k, four), here[k]));
                let square = square_of(away);
                let good = v128_and(f32x4_le(square, near), f32x4_le(f32x4_add(f32x4_add(product[0], product[1]), product[2]), faces));
                let score = f32x4_add(f32x4_sqrt(square), f32x4_sqrt(square_of(gone)));
                let score = v128_bitselect(score, far, v128_and(good, f32x4_le(score, most)));
                v128_store(self.scores.add(four) as *mut v128, score);
                lowest = f32x4_pmin(lowest, score);
            }
            let two = f32x4_pmin(lowest, i32x4_shuffle::<2, 3, 0, 1>(lowest, lowest));
            let lowest = f32x4_extract_lane::<0>(f32x4_pmin(two, i32x4_shuffle::<1, 0, 3, 2>(two, two)));
            if lowest == f32::INFINITY {
                return None;
            }
            // Double precision may turn down what looked good, and then something behind it can be the best.
            self.pick(other, rest, normal, now, best, lowest * 1.0002 + 1e-20)
                .unwrap_or_else(|| self.pick(other, rest, normal, now, best, f32::MAX).flatten())
        }
    }

    /// Tries the spots with a score up to `limit`. The outer Option is empty if one of them was no partner at all.
    unsafe fn pick(&self, other: &Lists, rest: Vector, normal: Vector, now: Vector, mut best: f64, limit: f32) -> Option<Option<Partner>> {
        unsafe {
            let mut found = None;
            for four in (0..self.count).step_by(4) {
                let scores = v128_load(self.scores.add(four) as *const v128);
                let mut left = i32x4_bitmask(f32x4_le(scores, f32x4_splat(limit))) as u32;
                while left != 0 {
                    let i = four + left.trailing_zeros() as usize;
                    left &= left - 1;
                    let spot = *self.spots.add(i) as usize;
                    let rest_distance = length(minus(read(&other.rest, spot), rest));
                    if dot(normal, read(&other.rest_normal, spot)) > FACING || rest_distance > REST_TOLERANCE {
                        if limit < f32::MAX {
                            return None;
                        }
                        continue;
                    }
                    let score = rest_distance + length(minus(read(&other.now, spot), now));
                    if score < best {
                        best = score;
                        found = Some(Partner { face: 0, vertex: other.vertices[spot], rest_distance: rest_distance as f32 });
                    }
                }
            }
            Some(found)
        }
    }
}

unsafe fn find_partners(number: usize, other_number: usize, memory: *mut f32) {
    unsafe {
        let face = lists(number);
        let other = lists(other_number);
        let within = |p: &Vector, around: &[Vector; 2], reach: f64| (0..3).all(|k| !(p[k] < around[0][k] - reach || p[k] > around[1][k] + reach));
        let mut crowd = Crowd::new(memory, other.vertices.len());
        // The spots of a cell stand together.
        let mut end = 0;
        while end < face.keys.len() {
            let (start, key) = (end, face.keys[end]);
            end += face.keys[start..].iter().take_while(|&&k| k == key).count();
            let (word, bit) = bit_of(key);
            let low = place_at(key).map(|x| x as f64 * CELL - 1.01 * REST_TOLERANCE - 1e-6);
            let is_near = other.nearby[word] & bit != 0
                && (0..3).all(|k| other.face.rest[1][k] >= low[k] && other.face.rest[0][k] <= low[k] + CELL + 2.02 * REST_TOLERANCE + 2e-6);
            if !is_near {
                continue;
            }
            let mut gathered = false;
            for i in start..end {
                let (now, rest) = (read(&face.now, i), read(&face.rest, i));
                if !within(&now, &other.face.now, REACH) || !within(&rest, &other.face.rest, 1.01 * REST_TOLERANCE) {
                    continue;
                }
                let partner = &mut face.partners[i];
                let mut best = f64::INFINITY;
                if partner.face != NONE {
                    best = partner.rest_distance as f64 + length(minus(position_of(partner), now));
                    // Only a better one replaces another, and both sides of a cut that is still closed are at the same place.
                    if best == 0.0 {
                        continue;
                    }
                }
                if !gathered {
                    let [mut low, mut high] = [rest; 2];
                    for j in i + 1..end {
                        let rest = read(&face.rest, j);
                        for k in 0..3 {
                            (low[k], high[k]) = (min(low[k], rest[k]), max(high[k], rest[k]));
                        }
                    }
                    crowd.gather(&other, low, high);
                    gathered = true;
                }
                if let Some(found) = crowd.find(&other, rest, read(&face.rest_normal, i), now, best) {
                    *partner = Partner { face: other_number as u32, ..found };
                }
            }
        }
    }
}

/// Opens the gaps towards a face that goes away.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn forget_face(number: usize, gone: u32) {
    unsafe {
        let Lists { face, gap, partners, vertices, .. } = lists(number);
        for (&v, partner) in vertices.iter().zip(partners) {
            if partner.face == gone {
                partner.face = NONE;
                gap[v as usize] = OPEN as f32;
                face.stale = 1;
            }
        }
    }
}

/// Measures the gaps of a face again. Returns the address of all gaps of its body, or 0 if none has changed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn measure_gaps(number: usize) -> *const f32 {
    unsafe {
        let Lists { face, position, normal, gap, partners, vertices, .. } = lists(number);
        for (&v, partner) in vertices.iter().zip(partners) {
            if partner.face == NONE {
                continue;
            }
            let v = v as usize;
            let away = minus(position_of(partner), wide(position[v]));
            let across = dot(away, wide(normal[v])).abs();
            let now = min(OPEN, max(across, length(away) - 1.4 * partner.rest_distance as f64)) as f32;
            if now != gap[v] {
                gap[v] = now;
                face.stale = 1;
            }
        }
        if core::mem::replace(&mut face.stale, 0) == 0 { core::ptr::null() } else { gap.as_ptr() }
    }
}
