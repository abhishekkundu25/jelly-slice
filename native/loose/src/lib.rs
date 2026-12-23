//! Moves the liquid that is not in a pocket or a puddle, as particles. See src/liquid/loose.ts for its use.
//!
//! Smoothed particles (SPH), with a thickness by the forces between pairs that is solved for the end of the step
//! (Weiler and others, 2018), a pressure that keeps the density from growing (Ihmsen and others, 2014; Bender and
//! Koschier, 2015), and a surface tension by the pull of pairs on each other (Tartakovsky and Meakin, 2005). Walls act
//! as if there were liquid behind them that moves with them.
#![no_std]

mod cling;
mod kernel;
mod lane;
mod lumps;
mod motion;
mod pairs;
mod places;
mod rest;
mod spread;
mod tension;
mod thread;
mod turn;
mod walls;
mod world;

use core::ptr::addr_of_mut;
use lane::V;
use walls::with;
use world::*;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

static mut WORLD: World = unsafe { core::mem::zeroed() };

fn world() -> &'static mut World {
    unsafe { &mut *addr_of_mut!(WORLD) }
}

macro_rules! addresses {
    ($($name:ident),*) => { $(
        #[unsafe(no_mangle)]
        pub extern "C" fn $name() -> *const u8 {
            addr_of_mut!(world().$name) as *const u8
        }
    )* };
}
addresses!(place, speed, volume, kind, wall, floor, pair, close, dry, kinds, solids, sides, taken, moulds, form, shares, piece, points, found, within, shown_wall, shown_volume, cling);

#[unsafe(no_mangle)]
pub extern "C" fn mould_size() -> usize {
    size_of::<walls::Mould>()
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare() {
    kernel::prepare();
}

/// How many particles there may be, which stops threads from growing beyond that.
#[unsafe(no_mangle)]
pub extern "C" fn set_most(count: usize) {
    world().most = count.min(MOST);
}

/// Nothing is known yet of a particle that was put in place `i`.
#[unsafe(no_mangle)]
pub extern "C" fn forget(i: usize) {
    world().press[i] = 0.0;
    world().dense[i] = 1.0;
    world().dry[i] = 0.0;
    world().free[i] = LOST;
    rest::end(world());
}

/// Takes out one of `count` particles.
#[unsafe(no_mangle)]
pub extern "C" fn remove(i: usize, count: usize) {
    let w = world();
    w.count = count;
    rest::end(w);
    drop_one(w, i);
    let last = w.count;
    w.speed.copy_within(3 * last..3 * last + 3, 3 * i);
    w.wall.copy_within(4 * last..4 * last + 4, 4 * i);
}

/// Lists the pairs anew, without a step.
#[unsafe(no_mangle)]
pub extern "C" fn find_pairs(count: usize) {
    let w = world();
    w.count = count;
    for i in 0..count {
        w.x[i] = V::new(w.place[3 * i], w.place[3 * i + 1], w.place[3 * i + 2]);
    }
    pairs::find(w);
    see_close(w);
}

/// Finds how near the pairs are now.
#[inline(never)]
fn see_close(w: &mut World) {
    for p in 0..w.pairs {
        let pair = w.pair[p] as usize;
        // No particle has a number above `MOST`.
        let (x, other) = unsafe { (*w.x.get_unchecked(pair & 0xffff), *w.x.get_unchecked(pair >> 16)) };
        w.close[p] = (1.0 - (x - other).length() * (1.0 / REACH)).max(0.0);
    }
}

/// A substep is never longer than this, and is so short that the fastest particle goes no farther than this in it, unless
/// there are too many particles for more substeps. Safari tells the time in whole milliseconds, and calls 1/60 s 17 of
/// them now and then, and 1/120 s 9, which must not take one more.
const LONGEST: f32 = 1.0 / 110.0;
const FARTHEST: f32 = 0.6 * GAP;
const MOST_STEPS: usize = 4;
const BUSY: usize = 2400;
/// From this many on, the pairs are listed only once in a step.
const MANY: usize = 1200;
/// Without weight liquid turns back softly at the sides of this room, as far from the middle and as high as this.
const ROOM: f32 = 2.6;
const ROOF: f32 = 4.0;
const TURN_BACK: f32 = 12.0;
const TURN_DRAG: f32 = 2.0;
/// Thin liquid on a jelly that hardly moves is to run off, this part of it in a second, below this speed.
const DRY: f32 = 0.6;
const STANDS: f32 = 0.2;

/// Moves everything on by `dt`. Returns how many particles are left. What `flies` falls as fast as the jelly it was in, so
/// it behaves as if there were no weight, and there is neither table nor room.
#[unsafe(no_mangle)]
pub extern "C" fn step(count: usize, solids: usize, dt: f32, weight: f32, flies: u32) -> usize {
    let w = world();
    w.count = count;
    w.solid_count = solids;
    w.weight = weight;
    w.flies = flies != 0;
    w.taken.fill(0.0);
    w.dry[..count].fill(0.0);
    if rest::holds(w) {
        return count;
    }
    walls::keep(w, dt);
    let mut fastest = 0f32;
    for i in 0..count {
        w.v[i] = V::new(w.speed[3 * i], w.speed[3 * i + 1], w.speed[3 * i + 2]);
        w.mass[i] = w.volume[i] / VOLUME;
        w.walls[i][TABLE] = Wall { plane: with(V::new(0.0, 1.0, 0.0), w.floor[i]), speed: V::ZERO };
        fastest = fastest.max(w.v[i].length());
    }
    if weight == 0.0 || w.flies {
        tension::find(w);
        if !w.flies {
            stay_in_room(w, dt);
        }
    } else {
        w.round[..count].fill(V::ZERO);
    }
    let least = (dt / LONGEST) as usize + 1;
    // Of what flies only the speed among itself counts, which is low.
    let steps = if w.flies { least } else { ((fastest * dt / FARTHEST) as usize + 1).min((BUSY / count.max(1)).min(MOST_STEPS)).max(least) };
    let h = dt / steps as f32;
    let mut listed = 0;
    for s in 0..steps {
        let left = dt - s as f32 * h;
        let mut i = w.count;
        while i > 0 {
            i -= 1;
            if w.free[i].any_below() {
                if let Some(solid) = walls::look_around(w, i, left) {
                    w.taken[solid] += w.volume[i] as f64;
                    drop_one(w, i);
                }
            }
        }
        // Among many, those near each other are about the same a moment later. The few new ones only just touch.
        let anew = s == 0 || w.count != listed || w.count < MANY || fastest * h > FARTHEST;
        if anew {
            pairs::find(w);
        }
        if s == 0 && thread::change(w) {
            write_places(w);
            pairs::find(w);
        }
        listed = w.count;
        motion::step(w, h, anew);
        write_places(w);
    }
    for i in 0..w.count {
        let near = &w.walls[i][0].plane;
        let v = w.v[i];
        w.wall[4 * i..4 * i + 4].copy_from_slice(&[near.x(), near.y(), near.z(), near.w()]);
        w.speed[3 * i..3 * i + 3].copy_from_slice(&[v.x(), v.y(), v.z()]);
        let slow = 1.0 - (v - w.walls[i][0].speed).length() / STANDS;
        if weight > 0.0 && w.coats[i] && slow > 0.0 && near.dot(w.x[i]) - near.w() < 2.5 * GAP {
            w.dry[i] = w.volume[i] * DRY * slow * dt;
        }
    }
    drop_lost(w);
    if w.flies {
        dry_up(w, dt);
    }
    see_close(w);
    rest::watch(w, dt);
    w.count
}

/// Drops of a single particle that hang in the air get smaller and are gone after this time, in units of the step. Else a sky
/// in which nothing falls would fill up with them.
const DROP_LASTS: f32 = 0.6;
/// A particle with hardly more liquid around it than itself is a drop.
const ALONE: f32 = 1.15;

fn dry_up(w: &mut World, dt: f32) {
    let before = w.count;
    for i in (0..w.count).rev() {
        if w.dense[i] > ALONE * kernel::WHOLE * w.mass[i].min(1.0) {
            continue;
        }
        w.volume[i] -= VOLUME * dt / DROP_LASTS;
        if w.volume[i] < 0.05 * VOLUME {
            take_out(w, i);
        }
    }
    if w.count < before {
        pairs::find(w);
    }
}

/// Takes out what has lost its numbers, before it can spoil those of others or the picture.
fn drop_lost(w: &mut World) {
    let lost = |w: &World, i: usize| !(w.x[i].dot(w.x[i]) + w.v[i].dot(w.v[i])).is_finite();
    if !(0..w.count).any(|i| lost(w, i)) {
        return;
    }
    for i in (0..w.count).rev() {
        if lost(w, i) {
            take_out(w, i);
        }
    }
    pairs::find(w);
}

/// Also from the lists that TypeScript sees.
fn take_out(w: &mut World, i: usize) {
    drop_one(w, i);
    let last = w.count;
    w.speed.copy_within(3 * last..3 * last + 3, 3 * i);
    w.wall.copy_within(4 * last..4 * last + 4, 4 * i);
}

/// Changes the speed of what has left the room.
fn stay_in_room(w: &mut World, dt: f32) {
    for i in 0..w.count {
        let (x, v) = (w.x[i], w.v[i]);
        let turn = |x: f32, v: f32, low: f32, high: f32| {
            let out = x - x.max(low).min(high);
            if out == 0.0 { 0.0 } else { -out * TURN_BACK - if out * v > 0.0 { v * TURN_DRAG } else { 0.0 } }
        };
        w.v[i] += V::new(turn(x.x(), v.x(), -ROOM, ROOM), turn(x.y(), v.y(), 0.0, ROOF), turn(x.z(), v.z(), -ROOM, ROOM)) * dt;
    }
}

/// Fills `shares` from the first `count` particles, as `form` says.
#[unsafe(no_mangle)]
pub extern "C" fn spread(count: usize) {
    world().count = count;
    spread::spread(world());
}

/// Fills `found` with places for the liquid of a pocket. See `places::find`.
#[unsafe(no_mangle)]
pub extern "C" fn find_places(points: usize, sides: usize, wanted: f32, start: f32) -> usize {
    places::find(world(), points, sides, wanted, start)
}

/// Looks which of the first `count` particles are in open pockets: this, then `search` for each of them, and `end_search`.
#[unsafe(no_mangle)]
pub extern "C" fn begin_search(count: usize) {
    world().count = count;
    places::begin_search(world());
}
#[unsafe(no_mangle)]
pub extern "C" fn search(openings: usize, sides: usize) {
    places::search(world(), openings, sides);
}
#[unsafe(no_mangle)]
pub extern "C" fn end_search() {
    places::end_search(world());
}

/// Fills `cling` for the first `count` particles, which have to be as the last `step` or `feel` left them. See `cling::tell`.
#[unsafe(no_mangle)]
pub extern "C" fn tell_cling(count: usize, scale: f32, fast: f32, ahead: f32) {
    world().count = count;
    cling::tell(world(), scale, fast, ahead);
}

/// Looks up the walls next to all particles without a step, for `tell_cling`. The picture does not get them.
#[unsafe(no_mangle)]
pub extern "C" fn feel(count: usize, solids: usize) {
    let w = world();
    w.count = count;
    w.solid_count = solids;
    for i in 0..count {
        w.x[i] = V::new(w.place[3 * i], w.place[3 * i + 1], w.place[3 * i + 2]);
        w.walls[i] = [Wall { plane: V::ZERO, speed: V::ZERO }; WALLS];
        w.whose[i] = [NOBODY; 2];
        walls::look_around(w, i, 0.0);
        w.free[i] = LOST;
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_count() -> usize {
    world().pairs
}

fn write_places(w: &mut World) {
    for i in 0..w.count {
        let x = w.x[i];
        w.place[3 * i] = x.x();
        w.place[3 * i + 1] = x.y();
        w.place[3 * i + 2] = x.z();
    }
}

/// The last one takes its place.
fn drop_one(w: &mut World, i: usize) {
    w.count -= 1;
    let last = w.count;
    w.x[i] = w.x[last];
    w.v[i] = w.v[last];
    w.mass[i] = w.mass[last];
    w.volume[i] = w.volume[last];
    w.kind[i] = w.kind[last];
    w.walls[i] = w.walls[last];
    w.free[i] = w.free[last];
    w.whose[i] = w.whose[last];
    w.coats[i] = w.coats[last];
    w.was[i] = w.was[last];
    w.press[i] = w.press[last];
    w.dense[i] = w.dense[last];
    w.round[i] = w.round[last];
    for k in 0..3 {
        w.place[3 * i + k] = w.place[3 * last + k];
    }
}
