//! How the surface goes on for a moment. When the liquid is worked out on another thread, a picture shows it a frame
//! later, and the jelly has moved by then. So each vertex learns how fast it is, and which pieces of jelly it goes with.

use crate::lane::F;
use crate::{Lists, Room};

/// The grid goes around, so a node is only the one that is looked for if it says so itself.
const WIDE: usize = 128;
const HIGH: usize = 128;
const NODES: usize = WIDE * HIGH * WIDE;
/// Edge of a cell, in gaps.
const EDGE: f32 = 1.5;
/// Liquid that is nearer to a wall than the first goes with it, and what is farther than the second does not, in gaps.
const WITH: f32 = 0.6;
const WITHOUT: f32 = 2.0;
const NOBODY: u8 = u8::MAX;

/// The same as in native/loose/src/cling.rs.
#[repr(C)]
pub struct Cling {
    speed: [f32; 3],
    whose: [u8; 4],
    planes: [[f32; 4]; 2],
}

/// What `Skin` in src/render/skin.ts needs to move a vertex.
#[repr(C)]
pub struct Motion {
    /// Its own part of its speed.
    speed: [f32; 3],
    /// Two pieces, or `NOBODY`.
    whose: [u8; 2],
    /// How much it goes with each, where 255 is all.
    much: [u8; 2],
}

/// The wall of one piece, summed up over particles: how many, their normals, and how far it is along these.
#[derive(Clone, Copy)]
struct Wall {
    whose: u8,
    normal: F,
    far: f32,
}
const NO_WALL: Wall = Wall { whose: NOBODY, normal: F::ZERO, far: 0.0 };

#[derive(Clone, Copy)]
struct Node {
    at: [i32; 3],
    /// How much liquid is around, and its speed times that.
    speed: F,
    walls: [Wall; 2],
}

pub struct Carry {
    /// 1 more than the number of the node at each place, or 0.
    node: *mut u16,
    slots: *mut u32,
    nodes: *mut Node,
    count: usize,
    most: usize,
}

/// Adds to the wall of the same piece, or in the first free place.
#[inline(always)]
fn add(walls: &mut [Wall], one: &Wall, much: f32) {
    if let Some(wall) = walls.iter_mut().find(|wall| wall.whose == one.whose || wall.whose == NOBODY) {
        wall.whose = one.whose;
        wall.normal += one.normal * F::all(much);
        wall.far += one.far * much;
    }
}

#[inline(always)]
fn slot([x, y, z]: [i32; 3]) -> usize {
    (x as usize % WIDE) + WIDE * ((y as usize % HIGH) + HIGH * (z as usize % WIDE))
}

/// The corners of the cell around a point, and how near each is.
#[inline(always)]
fn corners(at: [f32; 3], grid: f32) -> impl Iterator<Item = ([i32; 3], f32)> {
    const LOW: i32 = 1 << 14;
    let [x, y, z] = at.map(|v| unsafe { (v * grid + LOW as f32).to_int_unchecked::<i32>() } - LOW);
    let [u, v, w] = [at[0] * grid - x as f32, at[1] * grid - y as f32, at[2] * grid - z as f32];
    (0..8).map(move |k| {
        let (a, b, c) = (k & 1, k >> 1 & 1, k >> 2);
        let one = |part: f32, high: i32| if high == 1 { part } else { 1.0 - part };
        ([x + a, y + b, z + c], one(u, a) * one(v, b) * one(w, c))
    })
}

impl Carry {
    pub unsafe fn new(room: &mut Room, particles: usize) -> Carry {
        let most = (8 * particles).min(u16::MAX as usize - 1);
        unsafe { Carry { node: room.take(NODES), slots: room.take(most), nodes: room.take(most), count: 0, most } }
    }

    pub unsafe fn carry(&mut self, lists: &Lists, count: usize, gap: f32) {
        unsafe {
            for i in 0..self.count {
                *self.node.add(*self.slots.add(i) as usize) = 0;
            }
            self.count = 0;
            let grid = 1.0 / (EDGE * gap);
            for i in 0..count {
                // What lies in a pocket has no surface.
                if *lists.volume.add(i) <= 0.0 {
                    continue;
                }
                let one = &*lists.cling.add(i);
                let walled = one.whose[0] != NOBODY || one.whose[1] != NOBODY;
                let speed = F::new(1.0, one.speed[0], one.speed[1], one.speed[2]);
                for (at, share) in corners(*lists.place.add(i), grid) {
                    let place = slot(at);
                    let node = &mut *self.node.add(place);
                    if *node == 0 {
                        if self.count == self.most {
                            continue;
                        }
                        *self.slots.add(self.count) = place as u32;
                        *self.nodes.add(self.count) = Node { at, speed: F::all(0.0), walls: [NO_WALL; 2] };
                        self.count += 1;
                        *node = self.count as u16;
                    }
                    let node = &mut *self.nodes.add(*node as usize - 1);
                    if node.at != at {
                        continue;
                    }
                    node.speed += speed * F::all(share);
                    for k in 0..2 {
                        if walled && one.whose[k] != NOBODY {
                            let [x, y, z, far] = one.planes[k];
                            add(&mut node.walls, &Wall { whose: one.whose[k], normal: F::new(1.0, x, y, z), far }, share);
                        }
                    }
                }
            }
            for v in 0..lists.vertices {
                *lists.motion.add(v) = self.motion(*lists.position.add(v), grid, gap);
            }
        }
    }

    #[inline(always)]
    unsafe fn motion(&self, at: [f32; 3], grid: f32, gap: f32) -> Motion {
        let mut speed = F::all(0.0);
        let mut walls = [NO_WALL; 4];
        for (place, share) in corners(at, grid) {
            unsafe {
                let Some(node) = (*self.node.add(slot(place)) as usize).checked_sub(1) else { continue };
                let node = &*self.nodes.add(node);
                if node.at != place {
                    continue;
                }
                speed += node.speed * F::all(share);
                // The second is only there after a first.
                for wall in &node.walls {
                    if wall.whose == NOBODY {
                        break;
                    }
                    add(&mut walls, wall, share);
                }
            }
        }
        let [all, x, y, z] = speed.list();
        if walls[0].whose == NOBODY {
            let own = if all > 1e-6 { 1.0 / all } else { 0.0 };
            return Motion { speed: [x * own, y * own, z * own], whose: [NOBODY; 2], much: [0; 2] };
        }
        let mut best = [(0.0, NOBODY); 2];
        for Wall { whose, normal, far } in walls {
            let [count, nx, ny, nz] = normal.list();
            if whose == NOBODY || count <= 1e-6 {
                continue;
            }
            let away = (nx * at[0] + ny * at[1] + nz * at[2] - far) / count;
            let t = ((away / gap - WITH) / (WITHOUT - WITH)).clamp(0.0, 1.0);
            // Where most of the liquid around does not feel the wall, there is an end of it.
            let much = (1.5 * count / all).min(1.0) * (1.0 - t * t * (3.0 - 2.0 * t));
            if much > best[0].0 {
                best = [(much, whose), best[0]];
            } else if much > best[1].0 {
                best[1] = (much, whose);
            }
        }
        let sum = best[0].0 + best[1].0;
        let less = 1.0 / sum.max(1.0);
        let own = if all > 1e-6 { (1.0 - sum * less) / all } else { 0.0 };
        Motion { speed: [x * own, y * own, z * own], whose: [best[0].1, best[1].1], much: best.map(|(much, _)| (much * less * 255.0 + 0.5) as u8) }
    }
}
