//! Sums of the kernels of all particles on a grid. Only the blocks of it that something reaches exist.
//!
//! The kernel is a cubic spline over four nodes along each axis, which is quick to add up, and then blurred by
//! 1 4 6 4 1 along each axis, which costs the same for any number of particles. Both together are a cubic spline twice as
//! wide, up to what happens between the nodes.

use crate::lane::F;
use crate::Room;

/// Nodes along the edge of a block, and in all of it.
pub const EDGE: usize = 8;
pub const NODES: usize = EDGE * EDGE * EDGE;
/// Places for blocks along each axis. Liquid flies all over a picture that is held upright, which is 300 cells high.
const WIDE: usize = 64;
const HIGH: usize = 64;
/// Makes the blur keep the sum.
const BLUR: f32 = 1.0 / 4096.0;

pub struct Block {
    pub at: [i32; 3],
    /// 1 more than its place among the walls, or 0.
    pub wall: u32,
    /// The rows of nodes that any kernel reaches.
    rows: u64,
    /// The free surface of the liquid, and where it ends at walls.
    pub sheets: [Sheet; 2],
}

/// A surface in a block, by rows of eight.
#[derive(Clone, Copy)]
pub struct Sheet {
    /// The nodes on the inner side of it, and those near enough to the inner side of the other one to matter.
    pub inside: [u8; 64],
    pub near: [u8; 64],
    /// The cells that have a vertex, and the number of the first of those.
    pub active: [u8; 64],
    pub first: [u32; 64],
}

impl Sheet {
    /// Both sheets where there is no block.
    pub const NONE: [Sheet; 2] = [Sheet { inside: [0; 64], near: [255; 64], active: [0; 64], first: [0; 64] }, Sheet { inside: [255; 64], near: [0; 64], active: [0; 64], first: [0; 64] }];
}

type Values = [f32; NODES];

pub struct Grid {
    /// 1 more than the number of the block at each place, or 0. The far end of it lies next to its start, so a block is
    /// only the one that is looked for if it says so itself.
    map: *mut u16,
    pub blocks: *mut Block,
    pub values: *mut Values,
    /// Kernels before the blur.
    raw: *mut Values,
    pub count: usize,
    most: usize,
}

/// The spline and its second derivative at some distances from its middle.
#[inline(always)]
pub fn spline(off: F) -> (F, F) {
    let (zero, one, two, four) = (F::all(0.0), F::all(1.0), F::all(2.0), F::all(4.0));
    let far = off.max(zero - off);
    let (a, b) = ((two - far).max(zero), (one - far).max(zero));
    ((a * a * a - four * b * b * b) * F::all(1.0 / 6.0), a - four * b)
}

/// The nodes around a particle, whose place is in cells: eight along x, of which it reaches four, and four along y and z. For each of them the
/// spline, its second derivative, and where they are in the lists.
pub struct Spot<'a> {
    x: [(F, F); 2],
    y: ([f32; 4], [f32; 4]),
    z: ([f32; 4], [f32; 4]),
    blocks: &'a [usize; 8],
    /// Of the first node.
    corner: [i32; 3],
}

/// The first node that a particle reaches along an axis, and the first block that it needs.
#[inline(always)]
fn first(at: f32) -> (i32, i32) {
    // It never gets this low, so cutting off rounds down.
    const LOW: i32 = 1 << 14;
    let node = unsafe { (at + LOW as f32).to_int_unchecked::<i32>() } - LOW - 1;
    (node, (node - 1) >> 3)
}

impl Spot<'_> {
    #[inline(always)]
    pub fn new(at: [f32; 3], blocks: &[usize; 8]) -> Spot<'_> {
        let (steps, four) = (F::new(0.0, 1.0, 2.0, 3.0), F::all(4.0));
        let corner = at.map(|v| first(v).0);
        let off = |k: usize, from: i32| F::all(from as f32 - at[k]) + steps;
        let x = off(0, corner[0] & !3);
        let (y, z) = (spline(off(1, corner[1])), spline(off(2, corner[2])));
        Spot { x: [spline(x), spline(x + four)], y: (y.0.list(), y.1.list()), z: (z.0.list(), z.1.list()), blocks, corner }
    }

    /// Calls back for each row with its number along y and z, and where its two halves are.
    #[inline(always)]
    fn rows(&self, mut visit: impl FnMut(usize, usize, [usize; 2])) {
        let [x, y, z] = self.corner;
        let block = |node: i32, corner: i32| (node >> 3 != (corner - 1) >> 3) as usize;
        let (low, high) = (x & !3, (x & !3) + 4);
        let (bl, bh) = (block(x, x), block(high, x));
        for k in 0..4 {
            let w = z + k as i32;
            let (bz, w) = (4 * block(w, z), 64 * (w & 7) as usize);
            for j in 0..4 {
                let v = y + j as i32;
                let (by, v) = (2 * block(v, y), w + 8 * (v & 7) as usize);
                visit(j, k, [NODES * self.blocks[bl + by + bz] + v + (low & 7) as usize, NODES * self.blocks[bh + by + bz] + v + (high & 7) as usize]);
            }
        }
    }
}

impl Grid {
    pub unsafe fn new(room: &mut Room, most: usize) -> Grid {
        // There are two more blocks: one that stays empty, and one that takes what has no place.
        unsafe { Grid { map: room.take(WIDE * HIGH * WIDE), blocks: room.take(most + 2), values: room.take(most + 2), raw: room.take(most + 2), count: 0, most } }
    }

    #[inline(always)]
    fn slot(at: [i32; 3]) -> usize {
        (at[0] as usize % WIDE) + WIDE * ((at[1] as usize % HIGH) + HIGH * (at[2] as usize % WIDE))
    }

    /// Any other block in its place would draw a line across the picture.
    #[inline(always)]
    pub unsafe fn find(&self, at: [i32; 3]) -> Option<usize> {
        unsafe {
            let known = (*self.map.add(Self::slot(at)) as usize).checked_sub(1)?;
            let there = (*self.blocks.add(known)).at;
            (there[0] == at[0] && there[1] == at[1] && there[2] == at[2]).then_some(known)
        }
    }

    /// The block at a place, a new one if need be. The last one if there is no room, or another is there from far away.
    #[inline(always)]
    unsafe fn block(&mut self, at: [i32; 3]) -> usize {
        unsafe {
            if let Some(known) = self.find(at) {
                return known;
            }
            if self.count == self.most || *self.map.add(Self::slot(at)) != 0 {
                return self.most + 1;
            }
            let new = self.count;
            self.count += 1;
            *self.map.add(Self::slot(at)) = new as u16 + 1;
            let block = &mut *self.blocks.add(new);
            (block.at, block.wall, block.rows) = (at, 0, 0);
            core::ptr::write_bytes(self.values.add(new), 0, 1);
            core::ptr::write_bytes(self.raw.add(new), 0, 1);
            new
        }
    }

    pub unsafe fn clear(&mut self) {
        unsafe {
            for i in 0..self.count {
                *self.map.add(Self::slot((*self.blocks.add(i)).at)) = 0;
            }
            self.count = 0;
        }
    }

    /// Clears the sums, but keeps the blocks.
    pub unsafe fn again(&mut self) {
        unsafe { core::ptr::write_bytes(self.raw, 0, self.count) }
    }

    /// Makes the blocks around a particle, and lists them.
    #[inline(always)]
    pub unsafe fn open(&mut self, at: [f32; 3], blocks: &mut [usize; 8]) {
        unsafe {
            let [x, y, z] = at.map(first);
            // The rows that the kernel reaches, in this block and in the next one.
            let rows = |(node, block): (i32, i32)| {
                let bits = 0xff << (node - 1 - 8 * block) >> 1;
                [bits & 0xff, bits >> 8 & 0xff]
            };
            let (ys, zs) = (rows(y), rows(z));
            let last = |(node, block): (i32, i32), next: usize| if next == 0 { block } else { (node + 4) >> 3 };
            for (k, to) in blocks.iter_mut().enumerate() {
                let (i, j, l) = (k & 1, k >> 1 & 1, k >> 2);
                let found = self.block([last(x, i), last(y, j), last(z, l)]);
                // The bits of z, a byte apart.
                let spread = (zs[l] as u64 * 0x0002_0408_1020_4081) & 0x0101_0101_0101_0101;
                (*self.blocks.add(found)).rows |= ys[j] as u64 * spread;
                *to = found;
            }
        }
    }

    /// Adds the kernel of a particle.
    #[inline(always)]
    pub unsafe fn add(&mut self, spot: &Spot, much: f32) {
        unsafe {
            let much = F::all(much * BLUR);
            let (low, high) = (spot.x[0].0 * much, spot.x[1].0 * much);
            let raw = self.raw as *mut f32;
            spot.rows(|j, k, [a, b]| {
                let part = F::all(spot.y.0[j] * spot.z.0[k]);
                let (a, b) = (raw.add(a), raw.add(b));
                (F::load(a) + part * low).store(a);
                (F::load(b) + part * high).store(b);
            });
        }
    }

    /// The blurred sum at a place, blended by the spline, and the sum of its second derivatives.
    #[inline(always)]
    pub unsafe fn sense(&self, spot: &Spot) -> (f32, f32) {
        unsafe {
            let values = self.values as *const f32;
            let mut sums = [[F::all(0.0); 2]; 2];
            spot.rows(|j, k, halves| {
                let part = F::all(spot.y.0[j] * spot.z.0[k]);
                let bend = F::all(spot.y.1[j] * spot.z.0[k] + spot.y.0[j] * spot.z.1[k]);
                for h in 0..2 {
                    let v = F::load(values.add(halves[h]));
                    sums[h][0] += v * part;
                    sums[h][1] += v * bend;
                }
            });
            let [[a, da], [b, db]] = sums;
            let [(x, dx), (y, dy)] = spot.x;
            ((a * x + b * y).sum(), (a * dx + da * x + b * dy + db * y).sum())
        }
    }

    /// Blurs the raw sums into the values.
    pub unsafe fn blur(&mut self) {
        unsafe {
            for b in 0..self.count {
                self.along(b);
            }
            for b in 0..self.count {
                self.across(b, 1, self.values, self.raw);
            }
            for b in 0..self.count {
                self.across(b, 2, self.raw, self.values);
            }
        }
    }

    /// The numbers of the blocks before and after one along an axis. The empty one where there is none.
    unsafe fn beside(&self, block: usize, axis: usize) -> [usize; 2] {
        unsafe {
            [-1, 1].map(|step| {
                let mut at = (*self.blocks.add(block)).at;
                at[axis] += step;
                self.find(at).unwrap_or(self.most)
            })
        }
    }

    unsafe fn along(&mut self, block: usize) {
        unsafe {
            let [before, after] = self.beside(block, 0);
            let list = |b: usize| self.raw.add(b) as *const f32;
            let (before, here, after, to) = (list(before), list(block), list(after), self.values.add(block) as *mut f32);
            let mut rows = (*self.blocks.add(block)).rows;
            while rows != 0 {
                let row = 8 * rows.trailing_zeros() as usize;
                rows &= rows - 1;
                let (a, b, c, d) = (F::load(before.add(row + 4)), F::load(here.add(row)), F::load(here.add(row + 4)), F::load(after.add(row)));
                let blur = |a: F, b: F, c: F| mix(a.slide::<2>(b), a.slide::<3>(b), b, b.slide::<1>(c), b.slide::<2>(c));
                blur(a, b, c).store(to.add(row));
                blur(b, c, d).store(to.add(row + 4));
            }
        }
    }

    unsafe fn across(&mut self, block: usize, axis: usize, from: *mut Values, to: *mut Values) {
        unsafe {
            let [before, after] = self.beside(block, axis);
            let step = if axis == 1 { EDGE } else { EDGE * EDGE };
            // From two before the block to two after it.
            let lines: [*const f32; EDGE + 4] = core::array::from_fn(|k| {
                let of = if k < 2 { before } else if k < EDGE + 2 { block } else { after };
                (from.add(of) as *const f32).add(step * ((k + EDGE - 2) % EDGE))
            });
            let to = to.add(block) as *mut f32;
            let mut rows = (*self.blocks.add(block)).rows;
            while rows != 0 {
                let row = 8 * rows.trailing_zeros() as usize;
                rows &= rows - 1;
                let k = row / step % EDGE;
                let rest = row - k * step;
                let near = &*(lines.as_ptr().add(k) as *const [*const f32; 5]);
                for half in [rest, rest + 4] {
                    let [a, b, c, d, e] = near.map(|line| F::load(line.add(half)));
                    mix(a, b, c, d, e).store(to.add(k * step + half));
                }
            }
        }
    }
}

#[inline(always)]
fn mix(a: F, b: F, c: F, d: F, e: F) -> F {
    a + e + F::all(4.0) * (b + d) + F::all(6.0) * c
}
