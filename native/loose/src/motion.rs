//! One step of the liquid. Thickness and pressure are both solved for the end of the step, so it may be a long one.

use crate::kernel::*;
use crate::lane::{Four, V, sqrt, turn, turn4};
use crate::lumps::lumps;
use crate::walls::with;
use crate::world::*;

/// The most rounds for the thickness, and the error that may be left, as a speed. A few particles, as in a rope, get more
/// care than thousands do.
const DRAG_ROUNDS: usize = 20;
const ENOUGH: f32 = 0.03;
const DRAG_ROUNDS_BUSY: usize = 8;
const ENOUGH_BUSY: f32 = 0.15;
/// Nor more than this part of the error at first, or slow liquid would have no thickness and never rest.
const PART: f32 = 0.1;
/// An error that nobody sees, as a speed.
const UNSEEN: f32 = 0.001;
const BUSY: usize = 1200;
/// Rounds for the pressure, and the part of the change that one makes. With more than that the rounds build up.
const PRESS_ROUNDS: usize = 4;
const PRESS_STEP: f32 = 0.4;
/// Density of liquid at rest. A little over 1, so that the pull of the particles on each other holds against something.
const FULL: f32 = 1.02;
/// Part of a density that is too high which one step takes away. All at once would throw the liquid apart.
const RELIEF: f32 = 0.1;
/// How much more a wall drags than liquid behind it would, which makes the liquid stand still at the wall.
const STICK: f32 = 1.5;
/// The jelly behind a wall presses back about as much as the particle does itself.
const BACK: f32 = 1.5;
/// The part of the pull that is left without gravity.
const WEIGHTLESS: f32 = 0.4;
/// How fast a particle that got into a wall comes out of it, at most, by step.
const OUT: f32 = 0.2 * GAP;
/// Twice as fast as what falls from the top of the room. Only liquid between two pieces that hit each other gets there.
const FASTEST: f32 = 25.0;

macro_rules! at {
    ($list:expr, $i:expr) => {
        *$list.get_unchecked_mut($i as usize)
    };
}

/// Runs `$body` for each pair with its number and the two particles, with what is summed up for the first kept in a
/// register.
macro_rules! each_pair {
    ($w:ident, $p:ident, $i:ident, $j:ident, { $($begin:tt)* }, { $($body:tt)* }, { $($end:tt)* }) => {
        let mut $p = 0usize;
        for r in 0..$w.runs {
            let Run { i, end } = at!($w.run, r);
            let $i = i as usize;
            $($begin)*
            while $p < end as usize {
                let $j = (at!($w.pair, $p) >> 16) as usize;
                $($body)*
                $p += 1;
            }
            $($end)*
        }
    };
}

/// `anew` tells whether the pairs were just listed. The lumps are found with them, and are good as long as they are.
pub fn step(w: &mut World, h: f32, anew: bool) {
    unsafe {
        if anew {
            lumps().gather(w);
            measure::<true>(w);
        } else {
            measure::<false>(w);
        }
        meet_walls(w, h, anew);
        slow(w, h);
        press(w, h);
        go(w, h);
    }
}

/// Finds the distances and what follows from them, and the forces of the particles on each other at their speeds now.
/// This is the largest loop, so it takes four pairs of a particle at once.
#[inline(never)]
unsafe fn measure<const ANEW: bool>(w: &mut World) {
    unsafe {
        let lumps = lumps();
        // Small drops have to hold together against gravity. Without it, `tension` does most of the work.
        let pull = PULL * if w.weight == 0.0 || w.flies { WEIGHTLESS } else { 1.0 };
        for i in 0..w.count {
            let m = at!(w.mass, i);
            let kind = &w.kinds[w.kind[i] as usize];
            // The drag of two liquids on each other lies between those of each.
            at!(w.a, i) = with(at!(w.x, i), m);
            at!(w.b, i) = with(at!(w.v, i), at!(w.press, i));
            at!(w.c, i) = V::new(sqrt(10.0 / SLOPE * kind.thick) * m, sqrt(pull * kind.tension) * m, 0.0);
            at!(w.grad, i) = with(V::ZERO, WHOLE * m.min(1.0));
            at!(w.force, i) = V::ZERO;
            at!(w.alone, i) = V::ZERO;
        }
        let one = Four::all(1.0);
        let slope = Four::all(SLOPE);
        let mut p = 0usize;
        for r in 0..w.runs {
            let Run { i, end } = at!(w.run, r);
            let split = |v: V| [v.x(), v.y(), v.z(), v.w()].map(Four::all);
            let [x, y, z, mi] = split(at!(w.a, i));
            let [vx, vy, vz, press] = split(at!(w.b, i));
            let [root, glue, ..] = split(at!(w.c, i));
            let mut grad = [Four::all(0.0); 4];
            let mut force = [Four::all(0.0); 4];
            let mut alone = [Four::all(0.0); 4];
            let end = end as usize;
            while p < end {
                let js: [usize; 4] = core::array::from_fn(|k| (at!(w.pair, p + k) >> 16) as usize);
                let four = |list: &[V; MOST]| turn4(js.map(|j| list.get_unchecked(j).0));
                let [ox, oy, oz, mj] = four(&w.a);
                let [ux, uy, uz, other] = four(&w.b);
                let [their_root, their_glue, ..] = four(&w.c);
                let (dx, dy, dz) = (x - ox, y - oy, z - oz);
                let far = (dx * dx + dy * dy + dz * dz + Four::all(1e-10)).root();
                let over = one / far;
                // What comes after the last pair belongs to the next particle, and does nothing here.
                let q = (one - far * Four::all(1.0 / REACH)).above_zero().first(end - p);
                q.write(&mut at!(w.close, p));
                let steep = slope * q * over;
                let (px, py, pz) = (dx * steep, dy * steep, dz * steep);
                for (k, push) in turn(px.0, py.0, pz.0, Four::all(0.0).0).into_iter().enumerate() {
                    at!(w.push, p + k) = V(push);
                }
                let couple = root * their_root * over / (q + Four::all(1e-6));
                couple.write(&mut at!(w.drag, p));
                let near = px * (vx - ux) + py * (vy - uy) + pz * (vz - uz);
                let gap = one - q;
                // All along `push`, so without its length, which is `slope * q`.
                let f = mi * mj * (press + other) - glue * their_glue * gap * gap * Four::all(1.0 / SLOPE) - couple * near;
                let much = [px, py, pz, Four::all(WHOLE) * q * q];
                let hold = [px * px * couple, py * py * couple, pz * pz * couple, Four::all(0.0)];
                let pull = [px * f, py * f, pz * f, mi * mj * (slope * q) * (slope * q)];
                for k in 0..4 {
                    grad[k] = grad[k] + much[k] * mj;
                    force[k] = force[k] + pull[k];
                    alone[k] = alone[k] + hold[k];
                }
                let grads = turn((much[0] * mi).0, (much[1] * mi).0, (much[2] * mi).0, (much[3] * mi).0);
                let forces = turn4(pull.map(|a| a.0));
                let holds = turn4(hold.map(|a| a.0));
                for k in 0..4 {
                    at!(w.grad, js[k]) += V(grads[k]).back();
                    at!(w.force, js[k]) += V(forces[k].0).back();
                    at!(w.alone, js[k]) += V(holds[k].0);
                    if ANEW {
                        lumps.add_pair(i as usize, js[k], V(holds[k].0));
                    }
                }
                p += 4;
            }
            p = end;
            let sum = |a: [Four; 4]| {
                let [a, b, c, d] = turn4(a.map(|a| a.0));
                V((a + b + c + d).0)
            };
            at!(w.grad, i) += sum(grad);
            at!(w.force, i) += sum(force);
            at!(w.alone, i) += sum(alone);
        }
    }
}

/// Adds the walls to the density and the forces, and gets the equations for the speed at the end of the step ready.
#[inline(never)]
unsafe fn meet_walls(w: &mut World, h: f32, anew: bool) {
    unsafe {
        let lumps = lumps();
        let fall = V::new(0.0, -w.weight * h, 0.0);
        // Walls that pull harder than the liquid itself does would draw all of it out along them.
        let hold = if w.weight == 0.0 { WEIGHTLESS } else { 1.0 };
        for i in 0..w.count {
            let x = at!(w.x, i);
            let kind = &w.kinds[w.kind[i] as usize];
            let m = at!(w.mass, i);
            let v = at!(w.v, i) + fall;
            let mut solid = V::ZERO;
            let mut grip = V::ZERO;
            let mut force = at!(w.force, i) + at!(w.round, i) * (m * kind.tension);
            for k in 0..WALLS {
                let Wall { plane, speed } = at!(w.walls, i)[k];
                let d = plane.dot(x) - plane.w();
                if (plane.x() == 0.0 && plane.y() == 0.0 && plane.z() == 0.0) || d >= REACH {
                    at!(w.meets, i)[k] = V::ZERO;
                    continue;
                }
                let n = with(plane, 0.0);
                let [dense, slope, along, across, pull] = behind(d);
                let (along, across) = (along * kind.thick * STICK, across * kind.thick * STICK);
                solid += with(n * slope, dense);
                let slide = v - speed;
                force += (n * (BACK * slope * at!(w.press, i) - hold * pull * kind.tension - (across - along) * n.dot(slide)) - slide * along) * m;
                at!(w.meets, i)[k] = V(core::arch::wasm32::f32x4(slope, along, across, 1.0));
                grip += V::all(along) + n.by(n) * (across - along);
            }
            let grad = at!(w.grad, i);
            at!(w.dense, i) = grad.w() + solid.w();
            at!(w.stiff, i) = 1.0 / ((grad + solid).dot(grad + solid * BACK).max(0.0) + at!(w.force, i).w() + 0.5 * SLOPE * SLOPE);
            at!(w.v, i) = v;
            at!(w.a, i) = with(force * h, 0.0);
            let grip = grip * (h * m);
            at!(w.alone, i) = (at!(w.alone, i) * h + grip + V::all(m)).over_one();
            if anew {
                lumps.add_own(i, m, grip);
            }
        }
        if anew {
            lumps.close(h);
        }
    }
}

/// How the walls of a particle drag it, for a speed of it, times the step.
#[inline(always)]
unsafe fn wall_drag(w: &mut World, i: usize, v: V, h: f32) -> V {
    unsafe {
        let mut sum = V::ZERO;
        for k in 0..WALLS {
            let meet = at!(w.meets, i)[k];
            if meet.w() == 0.0 {
                continue;
            }
            let n = with(at!(w.walls, i)[k].plane, 0.0);
            let (along, across) = (meet.y() * h, meet.z() * h);
            sum += v * along + n * (n.dot(v) * (across - along));
        }
        sum
    }
}

/// `c = (mass + h * drag) * b`
#[inline(never)]
unsafe fn apply(w: &mut World, h: f32) {
    unsafe {
        for i in 0..w.count {
            let v = at!(w.b, i);
            at!(w.c, i) = (v + wall_drag(w, i, v, h)) * at!(w.mass, i);
        }
        each_pair!(w, p, i, j, { let v = at!(w.b, i); let mut sum = V::ZERO; }, {
            let a = at!(w.push, p);
            let f = a * (h * at!(w.drag, p) * a.dot(v - at!(w.b, j)));
            sum += f;
            at!(w.c, j) -= f;
        }, { at!(w.c, i) += sum; });
    }
}

/// Thickness, by conjugate gradients: neighbours pull on each other along the line between them, which keeps spin as
/// well as momentum. `a` is what is still wrong, `b` the direction, and `c` the matrix times that, or how each particle
/// alone would answer to `a`. Together with how the lumps answer, that is near to the real answer, and `a` times it is
/// near to the square of the error in the speeds.
#[inline(never)]
unsafe fn slow(w: &mut World, h: f32) {
    unsafe {
        let (n, lumps) = (w.count, lumps());
        let mut mass = 0.0;
        for i in 0..n {
            mass += at!(w.mass, i);
            at!(w.b, i) = V::ZERO;
            at!(w.c, i) = V::ZERO;
        }
        let (rounds, enough) = if n < BUSY { (DRAG_ROUNDS, ENOUGH) } else { (DRAG_ROUNDS_BUSY, ENOUGH_BUSY) };
        let mut enough = enough * enough * mass;
        let (mut rest, mut far) = (f32::INFINITY, 0.0);
        for round in 0..=rounds {
            lumps.begin();
            let mut next = 0.0;
            for i in 0..n {
                at!(w.v, i) += at!(w.b, i) * far;
                let r = at!(w.a, i) - at!(w.c, i) * far;
                let answer = r.by(at!(w.alone, i));
                at!(w.a, i) = r;
                at!(w.c, i) = answer;
                next += r.dot(answer);
                lumps.push(i, r);
            }
            next += lumps.solve();
            if round == 0 {
                enough = enough.min(PART * PART * next).max(UNSEEN * UNSEEN * mass);
            }
            if next <= enough || round == rounds {
                break;
            }
            let keep = next / rest;
            rest = next;
            for i in 0..n {
                at!(w.b, i) = at!(w.c, i) + lumps.speed(i) + at!(w.b, i) * keep;
            }
            apply(w, h);
            let mut along = 0.0;
            for i in 0..n {
                along += at!(w.b, i).dot(at!(w.c, i));
            }
            // A direction in which nothing moves would make all speeds infinite.
            if !(along > 0.0) {
                break;
            }
            far = rest / along;
        }
        lumps.free_drops(w);
    }
}

/// Pressure: no particle may have more liquid around it at the end of the step than there is room for.
#[inline(never)]
unsafe fn press(w: &mut World, h: f32) {
    unsafe {
        let n = w.count;
        // The pairs need the masses too, which come with the speeds in their fourth lanes.
        for i in 0..n {
            at!(w.v, i) = with(at!(w.v, i), at!(w.mass, i));
        }
        for _ in 0..PRESS_ROUNDS {
            find_change(w, h);
            push(w, h);
        }
    }
}

/// Finds by how much the pressure of each particle has to change.
#[inline(never)]
unsafe fn find_change(w: &mut World, h: f32) {
    unsafe {
        for i in 0..w.count {
            at!(w.change, i) = 0.0;
        }
        each_pair!(w, p, i, j, { let v = at!(w.v, i); let m = v.w(); let mut sum = 0.0f32; }, {
            let other = at!(w.v, j);
            let near = at!(w.push, p).dot(v - other);
            sum += near * other.w();
            at!(w.change, j) += near * m;
        }, { at!(w.change, i) += sum; });
        for i in 0..w.count {
            let mut apart = at!(w.change, i);
            for k in 0..WALLS {
                let slope = at!(w.meets, i)[k].x();
                if slope != 0.0 {
                    let Wall { plane, speed } = at!(w.walls, i)[k];
                    apart += slope * plane.dot(at!(w.v, i) - speed);
                }
            }
            let over = at!(w.dense, i) - FULL;
            let over = if over > 0.0 { (RELIEF * over).min(0.1) } else { over };
            let old = at!(w.press, i);
            let new = (old + PRESS_STEP / (h * h) * (over - h * apart) * at!(w.stiff, i)).max(0.0);
            at!(w.press, i) = new;
            at!(w.change, i) = new - old;
        }
    }
}

/// Changes the speeds by what a change of the pressure does.
#[inline(never)]
unsafe fn push(w: &mut World, h: f32) {
    unsafe {
        each_pair!(w, p, i, j, { let own = at!(w.change, i); let m = at!(w.mass, i) * h; let mut sum = V::ZERO; }, {
            let f = at!(w.push, p) * (own + at!(w.change, j));
            let other = at!(w.v, j);
            sum += f * other.w();
            at!(w.v, j) = other - f * m;
        }, { at!(w.v, i) += sum * h; });
        for i in 0..w.count {
            for k in 0..WALLS {
                let slope = at!(w.meets, i)[k].x();
                if slope == 0.0 {
                    continue;
                }
                let Wall { plane, speed } = at!(w.walls, i)[k];
                let n = with(plane, 0.0);
                let v = at!(w.v, i) + n * (BACK * h * slope * at!(w.change, i));
                // Nothing goes through a wall. In the rounds, so that the liquid above learns of it.
                let gap = n.dot(at!(w.x, i)) - plane.w() - TOUCH;
                let into = -(gap.max(-OUT) / h + n.dot(v - speed));
                at!(w.v, i) = v + n * into.max(0.0);
            }
        }
    }
}

#[inline(never)]
unsafe fn go(w: &mut World, h: f32) {
    unsafe {
        for i in 0..w.count {
            let mut v = with(at!(w.v, i), 0.0);
            v = v * (FASTEST / v.length().max(FASTEST));
            let mut x = at!(w.x, i) + v * h;
            for k in 0..WALLS {
                let Wall { plane, speed } = &mut at!(w.walls, i)[k];
                let n = with(*plane, 0.0);
                *plane = with(n, plane.w() + n.dot(*speed) * h);
                let into = TOUCH - (n.dot(x) - plane.w());
                if into > 0.0 && n.dot(n) > 0.0 {
                    x += n * into.min(0.5 * GAP);
                    v += n * (n.dot(*speed) - n.dot(v)).max(0.0);
                }
            }
            let way = x - at!(w.x, i);
            let [first, second, _] = at!(w.walls, i);
            at!(w.free, i) -= V::new((way - first.speed * h).length(), (way - second.speed * h).length(), way.length() + w.stir * h);
            at!(w.x, i) = x;
            at!(w.v, i) = v;
        }
    }
}
