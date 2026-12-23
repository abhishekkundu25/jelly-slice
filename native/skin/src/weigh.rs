//! Which particles are drops by themselves, and how heavy the others have to be.

use crate::lane::{F, cbrt};
use crate::{Lists, Room};

/// Cells for places, along each axis. The same ones come again and again, which only costs time.
const X: usize = 32;
const Y: usize = 16;
const CELLS: usize = X * Y * X;
/// The edge of one, in cells of the field.
const SIZE: f32 = 2.2;
/// Drops that are farther than this from all other particles are drawn as balls, in cells of the field. The two do not
/// touch yet, but nearer ones soon will.
const APART: f32 = 3.1;
/// Below this sum there is less than a whole particle.
const FAINT: f32 = 0.11;
/// The field in the middle of the thinnest sheet. It is one half at the surface.
const THINNEST: f32 = 0.555;

/// The particles by where they are.
pub struct Near {
    /// 1 more than the number of the first particle in each cell and of the next one after each particle, or 0.
    first: *mut u16,
    next: *mut u16,
    size: f32,
}

#[inline(always)]
fn slot([x, y, z]: [i32; 3]) -> usize {
    (x as usize % X) + X * ((y as usize % Y) + Y * (z as usize % X))
}

impl Near {
    pub unsafe fn new(room: &mut Room, particles: usize) -> Near {
        unsafe { Near { first: room.take(CELLS), next: room.take(particles), size: 1.0 } }
    }

    /// `cell` is the edge of a cell of the field.
    pub unsafe fn sort(&mut self, lists: &Lists, count: usize, cell: f32) {
        unsafe {
            self.size = SIZE * cell;
            core::ptr::write_bytes(self.first, 0, CELLS);
            for i in 0..count {
                if *lists.volume.add(i) > 0.0 {
                    let first = &mut *self.first.add(slot(self.cells(*lists.place.add(i), 1)));
                    *self.next.add(i) = *first;
                    *first = i as u16 + 1;
                }
            }
        }
    }

    /// The first of `wide` cells in a row along each axis that lie around a place. Never below zero anywhere near the table.
    #[inline(always)]
    unsafe fn cells(&self, at: [f32; 3], wide: i32) -> [i32; 3] {
        let less = 1024.0 - 0.5 * (wide - 1) as f32;
        at.map(|v| unsafe { (v / self.size + less).to_int_unchecked() })
    }

    /// Calls back with the number and squared distance of each particle in that many cells around a place, until that
    /// returns false. Returns whether it never did.
    #[inline(always)]
    unsafe fn all(&self, lists: &Lists, at: [f32; 3], wide: i32, mut visit: impl FnMut(usize, f32) -> bool) -> bool {
        unsafe {
            let [x, y, z] = self.cells(at, wide);
            for k in 0..wide * wide * wide {
                let mut next = *self.first.add(slot([x + k % wide, y + k / wide % wide, z + k / (wide * wide)]));
                while next != 0 {
                    let i = next as usize - 1;
                    let there = *lists.place.add(i);
                    let d = [there[0] - at[0], there[1] - at[1], there[2] - at[2]];
                    if !visit(i, d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) {
                        return false;
                    }
                    next = *self.next.add(i);
                }
            }
            true
        }
    }

    /// Whether a particle touches nothing.
    pub unsafe fn alone(&self, lists: &Lists, i: usize) -> bool {
        unsafe {
            let (at, least) = (*lists.place.add(i), APART / SIZE * self.size);
            // Most have others very close.
            [2, 4].into_iter().all(|wide| self.all(lists, at, wide, |j, far| j == i || far >= least * least))
        }
    }

    /// The particle that is nearest to a place, or one close to that.
    pub unsafe fn nearest(&self, lists: &Lists, at: [f32; 3]) -> usize {
        unsafe {
            let (mut best, mut least) = (0, f32::INFINITY);
            for wide in [2, 4, 6] {
                self.all(lists, at, wide, |j, far| {
                    if far < least {
                        (best, least) = (j, far);
                    }
                    true
                });
                // The cells come again and again, so what is in them can be far away, and of another liquid.
                let sure = 0.5 * wide as f32 * self.size;
                if least < sure * sure {
                    break;
                }
            }
            best
        }
    }
}

/// The part of a kernel on this side of a plane that is `u` of its reach away.
#[inline(always)]
pub fn open_part(u: F) -> F {
    let s = u * u;
    F::all(0.5) + F::all(35.0 / 32.0) * u * (F::all(1.0) - s * (F::all(1.0) - s * (F::all(0.6) - s * F::all(1.0 / 7.0))))
}

/// The weight of a particle. `sum` is how much of the space around it has liquid, and `flat` tells how that lies: it is
/// about 0 for a lone drop, 1 in a thread, 2 in a sheet and 3 deep inside. In a drop, a thread or a sheet the field at
/// the true surface is below one half by an amount that hardly depends on anything but these two. The polynomial was
/// fitted to balls, cylinders and slabs of all sizes, see tests/skin.test.ts. `open` is the part of the space around it
/// that no wall takes, which is not counted in `sum`.
pub fn weight(sum: f32, flat: f32, open: f32) -> f32 {
    let (a, b) = (sum.clamp(FAINT, 1.0), flat.clamp(0.0, 3.1));
    let top = 0.2998 + b * (0.5671 + b * (-0.5731 + b * 0.1629))
        + a * (0.615 + b * (0.2789 - b * 0.322) + a * (1.4913 - b * 0.3279 + a * 0.7044));
    // Thin sheets are a little thicker than they should be, or uneven particles would tear holes into them.
    let mut top = top.max(THINNEST);
    if sum < FAINT {
        // A drop that shrinks does so until nothing is left. At a wall the field grows, so it has to begin lower.
        let rest = cbrt(sum / FAINT);
        let area = rest * rest;
        top = (0.5 + (top - 0.5) * area) * (1.0 - (1.0 - open * open) * (1.0 - area));
    }
    top / sum.clamp(1e-6, 1.0)
}
