//! Finds which particles are near each other.

use crate::lane::V;
use crate::world::*;
use core::arch::wasm32::*;

pub const BUCKETS: usize = 8192;
const MASK: i32 = BUCKETS as i32 - 1;
/// What a cell further along y and z adds to the number of a bucket. Cells next to each other along x have buckets next
/// to each other, so three of them are one stretch of the sorted list, and no two of the stretches around a cell overlap.
const UP: i32 = 67;
const IN: i32 = 4087;

#[inline(always)]
fn floor(a: f32) -> i32 {
    i32x4_extract_lane::<0>(i32x4_trunc_sat_f32x4(f32x4_floor(f32x4_splat(a))))
}

/// Whether a particle that `find` has seen is so near to a place.
pub fn any_near(w: &World, p: V, far: f32) -> bool {
    let cell = |a: f32| [floor((a - far) / REACH), floor((a + far) / REACH)];
    let (x, y, z) = (cell(p.x()), cell(p.y()), cell(p.z()));
    (z[0]..=z[1]).any(|z| {
        (y[0]..=y[1]).any(|y| {
            (x[0]..=x[1]).any(|x| {
                let b = bucket(x, y, z);
                (w.start[b]..w.start[b + 1]).any(|k| {
                    let k = k as usize;
                    (V::new(w.sx[k], w.sy[k], w.sz[k]) - p).length() < far
                })
            })
        })
    })
}

#[inline(always)]
fn bucket(x: i32, y: i32, z: i32) -> usize {
    (x.wrapping_add(y.wrapping_mul(UP)).wrapping_add(z.wrapping_mul(IN)) & MASK) as usize
}

/// Lists all pairs nearer than `REACH`.
#[inline(never)]
pub fn find(w: &mut World) {
    let n = w.count;
    w.start.fill(0);
    for i in 0..n {
        let x = floor(w.place[3 * i] / REACH);
        let y = floor(w.place[3 * i + 1] / REACH);
        let z = floor(w.place[3 * i + 2] / REACH);
        let b = bucket(x, y, z);
        w.bucket[i] = b as u16;
        w.start[b + 1] += 1;
    }
    for b in 0..BUCKETS {
        w.start[b + 1] += w.start[b];
    }
    // Fills each bucket from its end, which moves its start there, and back again.
    for i in 0..n {
        let b = w.bucket[i] as usize;
        let k = w.start[b] as usize;
        w.start[b] += 1;
        w.sorted[k] = (i as u32) << 16;
        w.sx[k] = w.place[3 * i];
        w.sy[k] = w.place[3 * i + 1];
        w.sz[k] = w.place[3 * i + 2];
    }
    for b in (0..BUCKETS).rev() {
        w.start[b + 1] = w.start[b];
    }
    w.start[0] = 0;
    w.runs = 0;
    let mut pairs = 0;
    for k in 0..n {
        let i = w.sorted[k] >> 16;
        let b = w.bucket[i as usize] as i32;
        let before = pairs;
        // The rest of its own cell and the next one, and then the three cells in each of the four rows on one side.
        pairs = scan(w, k, i, k + 1, w.start[b as usize + 1] as usize, pairs);
        let next = ((b + 1) & MASK) as usize;
        pairs = scan(w, k, i, w.start[next] as usize, w.start[next + 1] as usize, pairs);
        for row in [UP, IN - UP, IN, IN + UP] {
            let from = (b + row - 1) & MASK;
            let end = from + 3;
            if end <= BUCKETS as i32 {
                pairs = scan(w, k, i, w.start[from as usize] as usize, w.start[end as usize] as usize, pairs);
            } else {
                pairs = scan(w, k, i, w.start[from as usize] as usize, n, pairs);
                pairs = scan(w, k, i, 0, w.start[(end & MASK) as usize] as usize, pairs);
            }
        }
        if pairs > before {
            w.run[w.runs] = Run { i, end: pairs as u32 };
            w.runs += 1;
        }
    }
    w.pairs = pairs;
}

#[repr(align(16))]
struct Lines<const N: usize>([[u32; 4]; N]);
/// The first lanes only, by how many.
static LANES: Lines<5> = Lines([[0, 0, 0, 0], [!0, 0, 0, 0], [!0, !0, 0, 0], [!0, !0, !0, 0], [!0; 4]]);
/// Which bytes to take to bring some of four lanes to the front, by the bits of the lanes.
static PACK: Lines<16> = Lines(packing());
const fn packing() -> [[u32; 4]; 16] {
    let mut all = [[0; 4]; 16];
    let mut bits = 0;
    while bits < 16 {
        let (mut lane, mut to) = (0, 0);
        while lane < 4 {
            if bits >> lane & 1 == 1 {
                all[bits][to] = 0x03020100 + 0x04040404 * lane as u32;
                to += 1;
            }
            lane += 1;
        }
        bits += 1;
    }
    all
}

/// Pairs the particle at place `k` of the sorted list, which is number `i`, with those from `from` to `end`.
#[inline(always)]
fn scan(w: &mut World, k: usize, i: u32, from: usize, end: usize, mut pairs: usize) -> usize {
    // More than the list can hold are only there for a moment, when much liquid is thrown together.
    if pairs + (end - from) + 4 > MOST_PAIRS {
        return pairs;
    }
    unsafe {
        let (x, y, z) = (f32x4_splat(w.sx[k]), f32x4_splat(w.sy[k]), f32x4_splat(w.sz[k]));
        let limit = f32x4_splat(REACH * REACH);
        let me = u32x4_splat(i);
        let mut t = from;
        while t < end {
            let dx = f32x4_sub(v128_load(w.sx.as_ptr().add(t) as *const v128), x);
            let dy = f32x4_sub(v128_load(w.sy.as_ptr().add(t) as *const v128), y);
            let dz = f32x4_sub(v128_load(w.sz.as_ptr().add(t) as *const v128), z);
            let square = f32x4_add(f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)), f32x4_mul(dz, dz));
            let hits = i32x4_bitmask(v128_and(f32x4_lt(square, limit), v128_load(LANES.0[(end - t).min(4)].as_ptr() as *const v128))) as usize;
            // Writes all four, those that count first. Without a branch, which nobody could foresee.
            let four = v128_or(v128_load(w.sorted.as_ptr().add(t) as *const v128), me);
            v128_store(w.pair.as_mut_ptr().add(pairs) as *mut v128, i8x16_swizzle(four, v128_load(PACK.0[hits].as_ptr() as *const v128)));
            pairs += hits.count_ones() as usize;
            t += 4;
        }
    }
    pairs
}
