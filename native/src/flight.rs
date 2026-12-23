//! Jelly that flies and touches nothing. The same elastic sweep as on the table, without contacts, welds and sleep, and
//! each body in a block of its own with addresses that count from there. So a new body costs the others nothing.

use crate::cells::{Pair, Source, Stiffness, sweep};
use crate::lane::{V, Vec3, sqrt};

/// Faster parts of a jelly are slowed down to this. Only a mishap gets there.
const FASTEST: f64 = 80.0;

/// One body, in the order of `Flight` in src/arena/flight.ts.
#[repr(C)]
pub struct Flyer {
    first_node: u32,
    node_count: u32,
    first_cell: u32,
    cell_count: u32,
    first_pair: u32,
    pair_count: u32,
    /// Its own gravity, the part of its speed as a whole that the air takes in a second, and how many times firmer it is.
    fall: f64,
    drag: f64,
    firm: f64,
    // What `fly` and `look` tell.
    middle: [f64; 3],
    drift: [f64; 3],
    /// No node is farther from the middle.
    reach: f64,
    /// 0 if it has lost its numbers.
    sound: f64,
}

#[repr(C)]
pub struct Flock {
    x: *mut f64,
    prev: *mut f64,
    v: *mut f64,
    inv_mass: *const f64,
    creep: *mut f64,
    pairs: *mut Pair,
    flyers: *mut Flyer,
}

static mut FLOCK: Flock = unsafe { core::mem::zeroed() };

/// Where TypeScript writes the addresses of the arrays.
#[unsafe(no_mangle)]
pub extern "C" fn flock_address() -> *mut Flock {
    &raw mut FLOCK
}

unsafe fn flyer(k: usize) -> (&'static Flock, &'static mut Flyer) {
    unsafe {
        let flock = &*(&raw const FLOCK);
        (flock, &mut *flock.flyers.add(k))
    }
}

/// Packs the cells of a body, given with the numbers that its own nodes and cells have.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn pack_flyer(k: usize, cells: *const u32, volume: *const f64, drag: *const f64, scale: *const f64, order: *const [u32; 2]) {
    unsafe {
        let (flock, body) = flyer(k);
        let from = Source { cells, inv_mass: flock.inv_mass.add(body.first_node as usize), volume, drag, scale };
        for i in 0..body.pair_count as usize {
            let [one, two] = *order.add(i);
            (*flock.pairs.add(body.first_pair as usize + i)).fill(&from, one, two);
        }
    }
}

/// Runs `steps` steps of `dt` for each of the first `count` bodies.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn fly(count: usize, steps: u32, dt: f64, shear: f64, bulk: f64, viscosity: f64, slow: f64) {
    unsafe {
        for k in 0..count {
            let (flock, body) = flyer(k);
            let s = Stiffness { shear: shear * body.firm, bulk, viscosity: viscosity * body.firm, slow: slow * body.firm };
            let pairs = core::slice::from_raw_parts_mut(flock.pairs.add(body.first_pair as usize), body.pair_count as usize);
            for pair in &mut *pairs {
                pair.stiffen(&s, dt);
            }
            let first = 3 * body.first_node as usize;
            let (x, prev, v) = (flock.x.add(first), flock.prev.add(first), flock.v.add(first));
            let creep = flock.creep.add(6 * body.first_cell as usize);
            // Half of the fall before the step and half after it, which keeps the way of a toss the same for any `dt`.
            let fall = Vec3::new(0.0, 0.5 * body.fall * dt, 0.0);
            // The air holds a jelly back as a whole, so it goes on turning and wobbling.
            let [x0, y0, z0] = body.drift;
            let mut held = Vec3::new(x0, y0, z0).scale((body.drag * dt).min(0.5));
            for _ in 0..steps {
                for n in 0..body.node_count as usize {
                    let at = Vec3::load(x.add(3 * n));
                    at.store(prev.add(3 * n));
                    (at + (Vec3::load(v.add(3 * n)) - fall).scale(dt)).store(x.add(3 * n));
                }
                sweep(pairs, x, prev, creep, &s, dt);
                for n in 0..body.node_count as usize {
                    let speed = (Vec3::load(x.add(3 * n)) - Vec3::load(prev.add(3 * n))).scale(1.0 / dt) - fall - held;
                    speed.store(v.add(3 * n));
                }
                held = held.scale(1.0 - (body.drag * dt).min(0.5));
            }
            look(k);
        }
    }
}

/// Finds where a body is as a whole and how it moves, and holds back what is too fast.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn look(k: usize) {
    unsafe {
        let (flock, body) = flyer(k);
        let first = body.first_node as usize;
        let (mut middle, mut drift, mut mass) = (Vec3::new(0.0, 0.0, 0.0), Vec3::new(0.0, 0.0, 0.0), 0.0);
        for n in first..first + body.node_count as usize {
            let inverse = *flock.inv_mass.add(n);
            let speed = flock.v.add(3 * n);
            let mut v = Vec3::load(speed);
            let square = v.dot(v);
            if square > FASTEST * FASTEST {
                v = v.scale(FASTEST / sqrt(square));
                v.store(speed);
            }
            if inverse > 0.0 {
                let m = 1.0 / inverse;
                middle = middle + Vec3::load(flock.x.add(3 * n)).scale(m);
                drift = drift + v.scale(m);
                mass += m;
            }
        }
        let (middle, drift) = (middle.scale(1.0 / mass), drift.scale(1.0 / mass));
        let mut far = 0f64;
        for n in first..first + body.node_count as usize {
            let off = Vec3::load(flock.x.add(3 * n)) - middle;
            far = V::splat(far).max(V::splat(off.dot(off))).first();
        }
        body.sound = (drift.dot(drift) + far).is_finite() as u32 as f64;
        body.middle = middle.parts();
        body.drift = drift.parts();
        body.reach = sqrt(far);
    }
}

/// Lets the slow part of the strain catch up at once. After a cut, settled is the best guess.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn settle_flyer(k: usize, cells: *const [u32; 8], scale: *const f64) {
    unsafe {
        let (flock, body) = flyer(k);
        for cell in 0..body.cell_count as usize {
            let g = *scale.add(cell);
            let [a, b, d, e, p, q, r, s] = (*cells.add(cell)).map(|n| Vec3::load(flock.x.add(3 * (body.first_node + n) as usize)));
            let u = (b - a + e - d + q - p + s - r).scale(g);
            let v = (d + e - a - b + r + s - p - q).scale(g);
            let w = (p + q + r + s - a - b - d - e).scale(g);
            let half = |a: Vec3, b: Vec3, one: f64| 0.5 * (a.dot(b) - one);
            *(flock.creep.add(6 * (body.first_cell as usize + cell)) as *mut [f64; 6]) =
                [half(u, u, 1.0), half(v, v, 1.0), half(w, w, 1.0), half(u, v, 0.0), half(u, w, 0.0), half(v, w, 0.0)];
        }
    }
}
