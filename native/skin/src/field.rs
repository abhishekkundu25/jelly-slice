//! Where the liquid is: how far the sum of all kernels is above one half, and how far away walls are.

use crate::grid::{Block, EDGE, Grid, NODES, Spot, spline};
use crate::lane::F;
use crate::weigh::{open_part, weight};
use crate::{Room, Skin};

/// The field at the surface.
const LEVEL: f32 = 0.5;
/// How far away walls are where none is known, in cells.
pub const FAR: f32 = 4.0;
/// How far the kernel reaches, and how far the one with which particles look around, in cells.
const REACH: f32 = 3.46;
const LOOK: f32 = 3.87;
/// Nodes next to a cell with liquid nearly always have at least so much, of `away` and of the field.
const CLOSE: [f32; 2] = [-1.2, -0.38];
/// Two nodes with a wall in between are both nearer to it than this. If not, one of them just does not know the wall.
const BESIDE: f32 = 1.05;
/// Walls are nearly flat, so their planes are kept at every second node only, and blended in between.
const COARSE: usize = EDGE / 2;
/// Particles farther than this from their wall need not tell others about it, in cells.
const WALL_REACH: f32 = 2.8;
/// So much of a wall is enough to count.
const WALL_FAINT: f32 = 0.005;

/// Walls around a node, from all particles there by a kernel: how many, the sum of their normals, of how far they are
/// along those, and how many have the particle behind them.
type Planes = [F; 2];

pub struct Walls {
    planes: [Planes; COARSE * COARSE * COARSE],
    /// How far each node is from where the liquid ends at a wall, below 0 behind it.
    pub away: [f32; NODES],
}

pub struct Field {
    pub grid: Grid,
    pub walls: *mut Walls,
    walled: usize,
    most: usize,
}

impl Field {
    pub unsafe fn new(room: &mut Room, blocks: usize) -> Field {
        unsafe { Field { grid: Grid::new(room, blocks), walls: room.take(blocks + 1), walled: 0, most: blocks } }
    }

    /// The place of a block among the walls.
    unsafe fn wall(&mut self, block: usize) -> usize {
        unsafe {
            let known = &mut (*self.grid.blocks.add(block)).wall;
            if *known == 0 {
                (*self.walls.add(self.walled)).planes = [[F::all(0.0); 2]; COARSE * COARSE * COARSE];
                self.walled += 1;
                *known = self.walled as u32;
            }
            *known as usize - 1
        }
    }
}

/// The particles that are drops by themselves, and the others with the blocks that each of them reaches.
pub struct Groups {
    pub lone: *mut u32,
    pub lones: usize,
    joined: *mut (usize, [usize; 8]),
}

impl Groups {
    pub unsafe fn new(room: &mut Room, particles: usize) -> Groups {
        unsafe { Groups { lone: room.take(particles), lones: 0, joined: room.take(particles) } }
    }
}

/// Adds up the kernels of all particles that are not drops by themselves. `off` is in cells.
pub unsafe fn spread(skin: &mut Skin, off: f32) {
    unsafe {
        let Skin { lists, count, field, cell, groups, near, .. } = skin;
        field.walled = 0;
        field.grid.clear();
        let size = 1.0 / *cell;
        let full = size * size * size;
        let place = |i: usize| (*lists.place.add(i)).map(|v| v * size);
        // First with all particles alike, to see how much liquid there is around each.
        let mut joined = 0;
        groups.lones = 0;
        for i in 0..*count {
            let volume = *lists.volume.add(i);
            if volume <= 0.0 {
                continue;
            }
            let at = place(i);
            if near.alone(lists, i) {
                *groups.lone.add(groups.lones) = i as u32;
                groups.lones += 1;
                continue;
            }
            let (particle, blocks) = &mut *groups.joined.add(joined);
            *particle = i;
            field.grid.open(at, blocks);
            field.grid.add(&Spot::new(at, blocks), volume * full);
            joined += 1;
        }
        field.grid.blur();
        field.grid.again();
        for (i, blocks) in core::slice::from_raw_parts(groups.joined, joined) {
            let (at, wall) = (place(*i), *lists.wall.add(*i));
            let spot = Spot::new(at, blocks);
            let (sum, bend) = field.grid.sense(&spot);
            let sum = sum.max(1e-9);
            let mut to_wall = LOOK;
            if walled(wall) {
                let off = wall[0] * at[0] + wall[1] * at[1] + wall[2] * at[2] - wall[3] * size;
                // Behind its wall are those that come out of a pocket. They have liquid all around.
                if off >= 0.0 {
                    to_wall = off;
                }
                spread_wall(field, at, wall, off, size);
            }
            let open = open_part(F::new(to_wall, at[1], LOOK, LOOK).max(F::all(0.0)).min(F::all(LOOK)) * F::all(1.0 / LOOK));
            let open = open.at::<0>() * open.at::<1>();
            let weight = weight(sum / open, 3.0 + LOOK * LOOK / 9.0 * bend / sum, open);
            field.grid.add(&spot, weight * *lists.volume.add(*i) * full);
        }
        field.grid.blur();
        for i in 0..field.grid.count {
            finish(field, i, off);
        }
    }
}

#[inline(always)]
pub fn walled([x, y, z, _]: [f32; 4]) -> bool {
    x != 0.0 || y != 0.0 || z != 0.0
}

/// Tells the nodes on both sides of the wall next to a particle about it.
unsafe fn spread_wall(field: &mut Field, at: [f32; 3], [nx, ny, nz, far]: [f32; 4], off: f32, size: f32) {
    unsafe {
        let near = (1.0 - off / WALL_REACH).min(1.0);
        if near <= 0.0 {
            return;
        }
        let down = off.max(0.0);
        let planes = [F::new(1.0, nx, ny, nz), F::new(far * size, if off < 0.0 { 1.0 } else { 0.0 }, 0.0, 0.0)].map(|v| v * F::all(near * near));
        // A cubic spline, over four nodes along each axis.
        const LOW: i32 = 1 << 14;
        let at = [at[0] - down * nx, at[1] - down * ny, at[2] - down * nz].map(|v| 0.5 * v);
        let from = at.map(|v| (v + LOW as f32).to_int_unchecked::<i32>() - LOW - 1);
        let parts = [0, 1, 2].map(|a| spline(F::all(from[a] as f32 - at[a]) + F::new(0.0, 1.0, 2.0, 3.0)).0.list());
        // The nodes are in one block or in two along each axis.
        let mut blocks = [usize::MAX; 8];
        let second = from.map(|v| v & 3 != 0);
        for (k, to) in blocks.iter_mut().enumerate() {
            let next = [k & 1, k >> 1 & 1, k >> 2];
            if (0..3).all(|a| next[a] == 0 || second[a]) {
                *to = match field.grid.find([0, 1, 2].map(|a| (from[a] >> 2) + next[a] as i32)) {
                    Some(block) => field.wall(block),
                    None => field.most,
                };
            }
        }
        // For each of the four nodes the bit of its block, and its place in there.
        let places = [0, 1, 2].map(|a| {
            [0, 1, 2, 3].map(|k| {
                let v = (from[a] & 3) as usize + k;
                ((v >> 2) << a, (v & 3) * [1, COARSE, COARSE * COARSE][a])
            })
        });
        for k in 0..4 {
            for j in 0..4 {
                let much = planes.map(|v| v * F::all(parts[2][k] * parts[1][j]));
                let (block, row) = (places[2][k].0 + places[1][j].0, places[2][k].1 + places[1][j].1);
                for i in 0..4 {
                    let to = &mut (*field.walls.add(blocks[block + places[0][i].0])).planes[row + places[0][i].1];
                    let part = F::all(parts[0][i]);
                    to[0] += much[0] * part;
                    to[1] += much[1] * part;
                }
            }
        }
    }
}

/// Turns the sums into how far above the level the field is, and finds the nodes in the liquid.
unsafe fn finish(field: &mut Field, block: usize, off: f32) {
    unsafe {
        let Block { at, wall, sheets: [free, ends], .. } = &mut *field.grid.blocks.add(block);
        // Those at the table need to know where it is.
        if at[1] <= 0 {
            field.wall(block);
        }
        if *wall > 0 {
            finish_walled(field, block, off);
            return;
        }
        let values = field.grid.values.add(block) as *mut f32;
        let (level, zero, close) = (F::all(LEVEL), F::all(0.0), F::all(CLOSE[1]));
        (free.near, ends.inside) = ([255; 64], [255; 64]);
        for row in 0..EDGE * EDGE {
            let at = values.add(EDGE * row);
            let (a, b) = (F::load(at) - level, F::load(at.add(4)) - level);
            a.store(at);
            b.store(at.add(4));
            free.inside[row] = a.above(zero).bits() | b.above(zero).bits() << 4;
            ends.near[row] = a.above(close).bits() | b.above(close).bits() << 4;
        }
    }
}

/// Next to a wall part of each kernel is lost behind it. Without that part the liquid would pull itself off the wall, so
/// the field grows by as much as is missing.
unsafe fn finish_walled(field: &mut Field, block: usize, off: f32) {
    unsafe {
        let Block { at, wall, sheets: [free, ends], .. } = &mut *field.grid.blocks.add(block);
        let corner = at.map(|v| (v * EDGE as i32) as f32);
        let planes = around(field, *at);
        let values = field.grid.values.add(block) as *mut f32;
        let away = (*field.walls.add(*wall as usize - 1)).away.as_mut_ptr();
        let (level, zero, one, half) = (F::all(LEVEL), F::all(0.0), F::all(1.0), F::all(0.5));
        let (part, faint, end, behind) = (F::all(1.0 / REACH), F::all(WALL_FAINT), F::all(off), F::all(-0.35));
        // Between two nodes that have planes lies one that takes the mean of both.
        let mix = |a: Planes, b: Planes| [(a[0] + b[0]) * half, (a[1] + b[1]) * half];
        let mut flat = [[zero; 2]; FIVE * FIVE];
        for row in 0..EDGE * EDGE {
            let (y, z) = (row % EDGE, row / EDGE);
            if y == 0 {
                let from = FIVE * FIVE * (z / 2);
                for (k, to) in flat.iter_mut().enumerate() {
                    *to = if z % 2 == 0 { planes[from + k] } else { mix(planes[from + k], planes[from + k + FIVE * FIVE]) };
                }
            }
            let values = values.add(EDGE * row);
            let away = away.add(EDGE * row);
            let sums = [F::load(values), F::load(values.add(4))];
            if sums[0].max(sums[1]).above(zero).bits() == 0 {
                for v in 0..2 {
                    (zero - level).store(values.add(4 * v));
                    F::all(FAR).store(away.add(4 * v));
                }
                [free.inside[row], free.near[row], ends.inside[row], ends.near[row]] = [0, 255, 255, 0];
                continue;
            }
            let table = F::all(corner[1] + y as f32);
            let on_table = open_part((table * part).max(behind).min(one));
            // Of the five nodes along the row: how much wall there is, how much farther it gets with each step along x,
            // how far it is at x = 0, and how much of it has liquid behind.
            let here = F::new(0.0, 0.0, corner[1] + y as f32, corner[2] + z as f32);
            let five: [F; 5] = core::array::from_fn(|x| {
                let k = x + FIVE * (y / 2);
                let [a, b] = if y % 2 == 0 { flat[k] } else { mix(flat[k], flat[k + FIVE]) };
                let far = (a * here).sum() - b.at::<0>();
                F(core::arch::wasm32::i32x4_shuffle::<0, 1, 4, 5>(a.0, F::new(far, b.at::<1>(), 0.0, 0.0).0))
            });
            let mut bits = [0; 4];
            for v in 0..2 {
                let (a, b, c) = (five[2 * v], five[2 * v + 1], five[2 * v + 2]);
                let [much, slope, far, liquid] = F::turn([a, (a + b) * half, b, (b + c) * half]);
                let x = F::all(corner[0] + 4.0 * v as f32) + F::new(0.0, 1.0, 2.0, 3.0);
                let some = much.above(F::all(1e-4));
                let safe = some.pick(much, one);
                let far = some.pick((far + slope * x) / safe, F::all(FAR));
                let open = open_part((far * part).max(behind).min(one));
                // Half of the particles behind a wall means that nothing is missing there.
                let missing = (one - open) * (much / (much + faint)) * (one - (liquid + liquid) / safe).max(zero);
                let value = sums[v] / ((one - missing) * on_table) - level;
                let left = (far - end).min(table - F::all(0.1)).min(F::all(FAR));
                value.store(values.add(4 * v));
                left.store(away.add(4 * v));
                for (bits, mask) in bits.iter_mut().zip([value.above(zero), left.above(F::all(CLOSE[0])), left.above(zero), value.above(F::all(CLOSE[1])) & F::all(BESIDE).above(left.max(zero - left))]) {
                    *bits |= mask.bits() << (4 * v);
                }
            }
            [free.inside[row], free.near[row], ends.inside[row], ends.near[row]] = bits;
        }
    }
}

const FIVE: usize = COARSE + 1;

/// The planes at the nodes of a block and at the first ones of those after it.
unsafe fn around(field: &Field, [x, y, z]: [i32; 3]) -> [Planes; FIVE * FIVE * FIVE] {
    unsafe {
        let mut out = [[F::all(0.0); 2]; FIVE * FIVE * FIVE];
        for k in 0..8 {
            let (ox, oy, oz) = (k & 1, k >> 1 & 1, k >> 2);
            let Some(block) = field.grid.find([x + ox as i32, y + oy as i32, z + oz as i32]) else { continue };
            let Some(wall) = ((*field.grid.blocks.add(block)).wall as usize).checked_sub(1) else { continue };
            let planes = &(*field.walls.add(wall)).planes;
            let range = |o: usize| if o == 0 { 0..COARSE } else { 0..1 };
            for w in range(oz) {
                for v in range(oy) {
                    for u in range(ox) {
                        out[u + COARSE * ox + FIVE * (v + COARSE * oy + FIVE * (w + COARSE * oz))] = planes[u + COARSE * (v + COARSE * w)];
                    }
                }
            }
        }
        out
    }
}
