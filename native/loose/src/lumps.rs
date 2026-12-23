//! Lumps of liquid, a few particles wide. Thick liquid moves in lumps that hardly change their shape, so the slow part
//! of the equations for its thickness is how whole lumps move. Here that part is written down with one speed for each
//! lump, and solved nearly at once (deflation: Nicolaides, 1987; Tang and others, 2009). Along x, y and z apart, which
//! is much less work and nearly as good.

use crate::lane::V;
use crate::turn::Even;
use crate::world::*;

/// Wider than the reach of a particle, so that a lump only touches those next to it.
const SIDE: f32 = 4.0 * GAP;
/// The grid goes around. Two lumps that far apart count as one, which only makes the result a little worse.
const N: i32 = 64;
const ALL: usize = (N * N * N) as usize;
/// The cells around one, with itself in the middle.
const AROUND: usize = 27;
const SELF: usize = AROUND / 2;

pub struct Lumps {
    count: usize,
    /// Of each cell of the grid: 1 more than the number of its lump.
    number: [u16; ALL],
    cell: [[i32; 3]; MOST],
    /// Of each particle: its lump, and its cell as one number. The difference of two tells how the cells lie.
    of: [u16; MOST],
    code: [i32; MOST],
    /// How much the lumps around one drag it. First by their cells. `close` keeps only those that touch it, the ones with
    /// lower numbers first.
    drag: [[V; AROUND]; MOST],
    to: [[u16; AROUND]; MOST],
    lower: [u8; MOST],
    touching: [u8; MOST],
    /// Its mass and all drag on it, and then the speed that a force gives it alone.
    own: [V; MOST],
    /// Whether a wall drags it.
    held: [bool; MOST],
    push: [V; MOST],
    /// The push with that of the lumps before it.
    more: [V; MOST],
    speed: [V; MOST],
    /// Of each lump: the first one of its drop.
    first: [u16; MOST],
    drop: [Drop; MOST],
}

/// Liquid that hangs together.
#[derive(Clone, Copy)]
struct Drop {
    mass: f32,
    held: bool,
    middle: V,
    /// What still pushes and turns it, and then the speeds that this gives.
    push: V,
    turn: V,
    inertia: Even,
}

static mut LUMPS: Lumps = unsafe { core::mem::zeroed() };
pub fn lumps() -> &'static mut Lumps {
    unsafe { &mut *core::ptr::addr_of_mut!(LUMPS) }
}

#[inline(always)]
fn place(cell: [i32; 3], k: usize) -> usize {
    let k = k as i32;
    let [x, y, z] = [cell[0] + k % 3 - 1, cell[1] + k / 3 % 3 - 1, cell[2] + k / 9 - 1].map(|a| a & (N - 1));
    (x + N * (y + N * z)) as usize
}

impl Lumps {
    /// Finds the lump of each particle.
    #[inline(never)]
    pub fn gather(&mut self, w: &World) {
        self.count = 0;
        for i in 0..w.count {
            let p = w.x[i] * (1.0 / SIDE) + V::new(1024.0, 1024.0, 1024.0);
            let cell = [p.x() as i32, p.y() as i32, p.z() as i32];
            let at = place(cell, SELF);
            if self.number[at] == 0 {
                let a = self.count;
                self.count += 1;
                self.number[at] = self.count as u16;
                self.cell[a] = cell;
                self.drag[a] = [V::ZERO; AROUND];
                self.own[a] = V::ZERO;
                self.held[a] = false;
            }
            self.of[i] = self.number[at] - 1;
            self.code[i] = cell[0] + 3 * cell[1] + 9 * cell[2];
        }
    }

    /// Adds the drag of a pair. Within a lump it does nothing, and goes to the cell in the middle, which nobody reads.
    #[inline(always)]
    pub unsafe fn add_pair(&mut self, i: usize, j: usize, drag: V) {
        unsafe {
            // Four pairs are added at once, and the last ones may be of no pair and with a drag of 0, but from anywhere.
            let k = (*self.code.get_unchecked(j) - *self.code.get_unchecked(i) + SELF as i32) as usize;
            let a = *self.of.get_unchecked(i) as usize;
            *self.drag.get_unchecked_mut(a).get_unchecked_mut(k.min(AROUND - 1)) += drag;
        }
    }

    /// Adds what each particle does alone: its mass and the drag of its walls.
    #[inline(always)]
    pub fn add_own(&mut self, i: usize, mass: f32, walls: V) {
        let a = self.of[i] as usize;
        self.own[a] += walls + V::all(mass);
        self.held[a] |= walls.x() > 0.0;
    }

    /// Ends the adding. `h` is the step, by which all drag of the pairs has still to be multiplied.
    #[inline(never)]
    pub fn close(&mut self, h: f32) {
        // Each pair of lumps has a part on both sides.
        for a in 0..self.count {
            for k in 0..SELF {
                let b = self.number[place(self.cell[a], k)] as usize;
                if b > 0 {
                    let (one, other) = (self.drag[a][k], self.drag[b - 1][AROUND - 1 - k]);
                    self.drag[a][k] = (one + other) * h;
                    self.drag[b - 1][AROUND - 1 - k] = (one + other) * h;
                }
            }
        }
        for a in 0..self.count {
            let (all, mut own) = (self.drag[a], self.own[a]);
            let mut n = 0;
            for higher in [false, true] {
                for k in 0..AROUND {
                    if k == SELF || all[k].x() + all[k].y() + all[k].z() == 0.0 {
                        continue;
                    }
                    let b = self.number[place(self.cell[a], k)] as usize;
                    if b > 0 && (b - 1 > a) == higher {
                        self.drag[a][n] = all[k];
                        self.to[a][n] = b as u16 - 1;
                        own += all[k];
                        n += 1;
                    }
                }
                if !higher {
                    self.lower[a] = n as u8;
                }
            }
            self.touching[a] = n as u8;
            self.own[a] = own.over_one();
        }
        for a in 0..self.count {
            self.number[place(self.cell[a], SELF)] = 0;
        }
    }

    pub fn begin(&mut self) {
        self.push[..self.count].fill(V::ZERO);
    }
    #[inline(always)]
    pub unsafe fn push(&mut self, i: usize, force: V) {
        unsafe { *self.push.get_unchecked_mut(*self.of.get_unchecked(i) as usize) += force }
    }
    #[inline(always)]
    pub unsafe fn speed(&self, i: usize) -> V {
        unsafe { *self.speed.get_unchecked(*self.of.get_unchecked(i) as usize) }
    }

    /// Finds the speeds that the pushes give, by going through the lumps forth and back. That is not exact, but the same
    /// both ways, as conjugate gradients need it. Returns the push times the speed.
    #[inline(never)]
    pub fn solve(&mut self) -> f32 {
        for a in 0..self.count {
            let more = self.push[a] + self.pull(a, 0, self.lower[a]);
            self.more[a] = more;
            self.speed[a] = more.by(self.own[a]);
        }
        let mut sum = 0.0;
        for a in (0..self.count).rev() {
            self.speed[a] = (self.more[a] + self.pull(a, self.lower[a], self.touching[a])).by(self.own[a]);
            sum += self.speed[a].dot(self.push[a]);
        }
        sum
    }

    /// What some of the lumps around one do to it by their speeds.
    #[inline(always)]
    fn pull(&self, a: usize, from: u8, end: u8) -> V {
        let mut sum = V::ZERO;
        for (drag, to) in self.drag[a].iter().zip(&self.to[a]).take(end as usize).skip(from as usize) {
            sum += drag.by(self.speed[*to as usize]);
        }
        sum
    }

    /// What is left of the error must not push or turn a drop that flies. A drop that moves as a whole feels no
    /// thickness, so this can be put right exactly. `w.a` holds the force that is still missing.
    #[inline(never)]
    pub fn free_drops(&mut self, w: &mut World) {
        fn first(list: &[u16; MOST], mut a: usize) -> usize {
            while list[a] as usize != a {
                a = list[a] as usize;
            }
            a
        }
        for a in 0..self.count {
            self.first[a] = a as u16;
            for k in 0..self.lower[a] as usize {
                let (p, q) = (first(&self.first, a), first(&self.first, self.to[a][k] as usize));
                self.first[p.max(q)] = p.min(q) as u16;
            }
        }
        let mut free = 0;
        for a in 0..self.count {
            // Those before it are done, so this ends after one or two.
            let d = first(&self.first, a);
            self.first[a] = d as u16;
            if d == a {
                self.drop[a] = Drop { mass: 0.0, held: false, middle: V::ZERO, push: V::ZERO, turn: V::ZERO, inertia: Even::ZERO };
                free += 1;
            }
            if self.held[a] && !self.drop[d].held {
                self.drop[d].held = true;
                free -= 1;
            }
        }
        if free == 0 {
            return;
        }
        for i in 0..w.count {
            let drop = &mut self.drop[self.first[self.of[i] as usize] as usize];
            drop.mass += w.mass[i];
            drop.middle += w.x[i] * w.mass[i];
            drop.push += w.a[i];
        }
        let drops = |a: &usize| self.first[*a] as usize == *a;
        for a in (0..self.count).filter(drops) {
            let drop = &mut self.drop[a];
            drop.middle = drop.middle * (1.0 / drop.mass);
            drop.push = drop.push * (1.0 / drop.mass);
            // A single particle has nothing to turn, and a row of them cannot turn around itself.
            drop.inertia = Even::all(1e-3 * GAP * GAP * drop.mass);
        }
        for i in 0..w.count {
            let drop = &mut self.drop[self.first[self.of[i] as usize] as usize];
            let from = w.x[i] - drop.middle;
            drop.turn += from.cross(w.a[i]);
            drop.inertia += Even::inertia(from, w.mass[i]);
        }
        for a in (0..self.count).filter(drops) {
            let drop = &mut self.drop[a];
            drop.turn = drop.inertia.solve(drop.turn);
        }
        for i in 0..w.count {
            let drop = &self.drop[self.first[self.of[i] as usize] as usize];
            if !drop.held {
                w.v[i] += drop.push + drop.turn.cross(w.x[i] - drop.middle);
            }
        }
    }
}
