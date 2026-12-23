//! Where jelly really is next to each particle. The solver takes walls from the shape of a jelly at rest, turned and
//! stretched as a whole. Soft jelly bulges out of that by a good part of a particle, and liquid that ends inside jelly
//! is drawn wrongly. So the vertices of the jelly move the walls to where it shows.

use crate::field::walled;
use crate::lane::{F, sqrt};
use crate::{Lists, Room};

/// The grid goes around, so a node is only the one that is looked for if it says so itself.
const WIDE: usize = 64;
const HIGH: usize = 64;
const NODES: usize = WIDE * HIGH * WIDE;
/// The most vertices at once.
pub const CHUNK: usize = 4096;
/// More of a wall than this is moved at once by no more than that, in edges of a cell.
const FARTHEST: f32 = 1.0;

pub struct Jelly {
    /// Place and normal of the vertices at hand, which TypeScript writes.
    pub place: *mut [f32; 3],
    pub normal: *mut [f32; 3],
    /// 1 more than the number of the node at each place, or 0, and whether any corner of the cell after it is one.
    node: *mut u16,
    near: *mut u8,
    /// The slots of the nodes, where they are, and the sums of the planes around each: how many, their normals, and how far they are.
    slots: *mut u32,
    places: *mut [i32; 3],
    sums: *mut [F; 2],
    count: usize,
    most: usize,
    /// One over the edge of a cell.
    grid: f32,
}

#[inline(always)]
fn slot(x: i32, y: i32, z: i32) -> usize {
    (x as usize % WIDE) + WIDE * ((y as usize % HIGH) + HIGH * (z as usize % WIDE))
}

/// The cell of a place and where in it.
#[inline(always)]
fn split(at: [f32; 3], grid: f32) -> ([i32; 3], [f32; 3]) {
    const LOW: i32 = 1 << 14;
    let c = at.map(|v| unsafe { (v * grid + LOW as f32).to_int_unchecked::<i32>() } - LOW);
    (c, [0, 1, 2].map(|k| at[k] * grid - c[k] as f32))
}

/// The point of the wall that is next to a particle.
#[inline(always)]
fn foot(at: [f32; 3], [x, y, z, far]: [f32; 4]) -> [f32; 3] {
    let off = x * at[0] + y * at[1] + z * at[2] - far;
    [at[0] - off * x, at[1] - off * y, at[2] - off * z]
}

impl Jelly {
    pub unsafe fn new(room: &mut Room, particles: usize) -> Jelly {
        let most = (8 * particles).min(u16::MAX as usize - 1);
        unsafe { Jelly { place: room.take(CHUNK), normal: room.take(CHUNK), node: room.take(NODES), near: room.take(NODES), slots: room.take(most), places: room.take(most), sums: room.take(most), count: 0, most, grid: 1.0 } }
    }

    #[inline(always)]
    unsafe fn find(&self, at: [i32; 3]) -> Option<usize> {
        unsafe {
            let node = (*self.node.add(slot(at[0], at[1], at[2])) as usize).checked_sub(1)?;
            (*self.places.add(node) == at).then_some(node)
        }
    }

    /// Marks where walls are.
    pub unsafe fn begin(&mut self, lists: &Lists, count: usize, edge: f32) {
        unsafe {
            for i in 0..self.count {
                let s = *self.slots.add(i) as usize;
                *self.node.add(s) = 0;
                for (x, y, z) in corners() {
                    // The cells that the node is a corner of.
                    let [sx, sy, sz] = [s % WIDE, s / WIDE % HIGH, s / (WIDE * HIGH)].map(|v| v as i32);
                    *self.near.add(slot(sx - x, sy - y, sz - z)) = 0;
                }
            }
            self.count = 0;
            self.grid = 1.0 / edge;
            for i in 0..count {
                let wall = *lists.wall.add(i);
                if !walled(wall) {
                    continue;
                }
                let ([cx, cy, cz], _) = split(foot(*lists.place.add(i), wall), self.grid);
                for (x, y, z) in corners() {
                    let s = slot(cx + x, cy + y, cz + z);
                    if *self.node.add(s) != 0 || self.count == self.most {
                        continue;
                    }
                    *self.slots.add(self.count) = s as u32;
                    *self.places.add(self.count) = [cx + x, cy + y, cz + z];
                    *self.sums.add(self.count) = [F::all(0.0); 2];
                    self.count += 1;
                    *self.node.add(s) = self.count as u16;
                    for (u, v, w) in corners() {
                        *self.near.add(slot(cx + x - u, cy + y - v, cz + z - w)) = 1;
                    }
                }
            }
        }
    }

    /// Adds vertices of a jelly.
    pub unsafe fn add(&mut self, count: usize) {
        unsafe {
            for i in 0..count {
                let at = *self.place.add(i);
                let ([cx, cy, cz], part) = split(at, self.grid);
                if *self.near.add(slot(cx, cy, cz)) == 0 {
                    continue;
                }
                let [nx, ny, nz] = *self.normal.add(i);
                let plane = [F::new(1.0, nx, ny, nz), F::new(nx * at[0] + ny * at[1] + nz * at[2], 0.0, 0.0, 0.0)];
                for (x, y, z) in corners() {
                    if let Some(node) = self.find([cx + x, cy + y, cz + z]) {
                        let much = F::all(share(part, x, y, z));
                        let sums = &mut *self.sums.add(node);
                        sums[0] += plane[0] * much;
                        sums[1] += plane[1] * much;
                    }
                }
            }
        }
    }

    /// Moves the walls.
    pub unsafe fn end(&self, lists: &mut Lists, count: usize) {
        unsafe {
            if self.count == 0 {
                return;
            }
            for i in 0..count {
                let wall = &mut *lists.wall.add(i);
                if !walled(*wall) {
                    continue;
                }
                let foot = foot(*lists.place.add(i), *wall);
                let ([cx, cy, cz], part) = split(foot, self.grid);
                let mut sums = [F::all(0.0); 2];
                for (x, y, z) in corners() {
                    if let Some(node) = self.find([cx + x, cy + y, cz + z]) {
                        let (much, from) = (F::all(share(part, x, y, z)), *self.sums.add(node));
                        sums[0] += from[0] * much;
                        sums[1] += from[1] * much;
                    }
                }
                let ([much, nx, ny, nz], far) = (sums[0].list(), sums[1].at::<0>());
                let long = sqrt(nx * nx + ny * ny + nz * nz);
                if much < 0.05 || long < 0.5 * much {
                    continue;
                }
                let [nx, ny, nz] = [nx, ny, nz].map(|v| v / long);
                let alike = nx * wall[0] + ny * wall[1] + nz * wall[2];
                let off = far / long - (nx * foot[0] + ny * foot[1] + nz * foot[2]);
                // Other surfaces come near where a pocket opens, or behind thin jelly.
                if alike < 0.7 || off.abs() * self.grid > FARTHEST {
                    continue;
                }
                *wall = [nx, ny, nz, far / long];
            }
        }
    }
}

#[inline(always)]
fn corners() -> impl Iterator<Item = (i32, i32, i32)> {
    (0..8).map(|k| (k & 1, k >> 1 & 1, k >> 2))
}

#[inline(always)]
fn share(part: [f32; 3], x: i32, y: i32, z: i32) -> f32 {
    let one = |k: usize, high: i32| if high == 1 { part[k] } else { 1.0 - part[k] };
    one(0, x) * one(1, y) * one(2, z)
}
