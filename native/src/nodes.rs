//! What a substep does to nodes outside the elastic sweep: falling, hands and welds.

use crate::lane::{V, Vec3, max, min};
use crate::world::{Body, World, hypot3};

const PULL: f64 = 220.0;
const PULL_DAMPING: f64 = 0.12;
const HANDLE_SPEED: f64 = 40.0;

pub unsafe fn integrate(w: &World, body: &Body, fall: f64, dt: f64) {
    unsafe {
        let (x, prev, v) = (w.arrays.x, w.arrays.prev, w.arrays.v);
        let step = V::splat(dt);
        // Six doubles are two nodes, and gravity acts on the second and the fifth.
        let falls = [V::new(0.0, fall), V::new(0.0, 0.0), V::new(fall, 0.0)];
        let (mut o, end) = (3 * body.first_node as usize, 3 * (body.first_node + body.node_count) as usize);
        while o + 6 <= end {
            for (k, fall) in falls.into_iter().enumerate() {
                let o = o + 2 * k;
                let at = V::load(x.add(o));
                at.store(prev.add(o));
                (at + (V::load(v.add(o)) - fall) * step).store(x.add(o));
            }
            o += 6;
        }
        if o < end {
            let at = Vec3::load(x.add(o));
            at.store(prev.add(o));
            (at + (Vec3::load(v.add(o)) - Vec3::new(0.0, fall, 0.0)).scale(dt)).store(x.add(o));
        }
        // Nodes without any jelly around them stay where they are.
        for i in body.first_node..body.first_node + body.node_count * (body.loose != 0) as u32 {
            if *w.arrays.inv_mass.add(i as usize) == 0.0 {
                Vec3::load(prev.add(3 * i as usize)).store(x.add(3 * i as usize));
            }
        }
    }
}

pub unsafe fn find_velocity(w: &World, body: &Body, dt: f64) {
    unsafe {
        let (x, prev, v) = (w.arrays.x, w.arrays.prev, w.arrays.v);
        let (mut o, end) = (3 * body.first_node as usize, 3 * (body.first_node + body.node_count) as usize);
        let dt = V::splat(dt);
        while o + 1 < end {
            ((V::load(x.add(o)) - V::load(prev.add(o))) / dt).store(v.add(o));
            o += 2;
        }
        if o < end {
            *v.add(o) = (*x.add(o) - *prev.add(o)) / dt.first();
        }
    }
}

pub unsafe fn pull(w: &World, dt: f64, remaining: f64) {
    unsafe {
        let k = V::splat(min(1.0, (PULL * dt) * (PULL * dt)));
        let damping = V::splat(PULL_DAMPING);
        let (x, prev) = (w.arrays.x, w.arrays.prev);
        for g in 0..w.counts.grabs as usize {
            let grab = &mut *w.arrays.grabs.add(g);
            let (handle, target) = (Vec3::load(grab.handle.as_ptr()), Vec3::load(grab.target.as_ptr()));
            let way = target - handle;
            let [hx, hy, hz] = way.parts();
            let share = min(min(1.0, dt / remaining), (HANDLE_SPEED * dt) / max(1e-9, hypot3(hx, hy, hz)));
            let step = way.scale(share);
            let handle = handle + step;
            handle.store(grab.handle.as_mut_ptr());

            let held = core::slice::from_raw_parts(w.arrays.held.add(grab.first as usize), grab.count as usize);
            let change = |at: Vec3, before: Vec3, offset: Vec3, weight: f64| {
                let weight = V::splat(weight);
                let goal = handle + offset - at;
                let drift = step - at + before;
                Vec3 { xy: weight * (k * goal.xy + damping * drift.xy), z: weight * (k * goal.z + damping * drift.z) }
            };
            let mut force = Vec3::new(0.0, 0.0, 0.0);
            for h in held {
                let o = 3 * h.node as usize;
                let c = change(Vec3::load(x.add(o)), Vec3::load(prev.add(o)), Vec3::load(h.offset.as_ptr()), h.weight);
                let inverse = V::splat(*w.arrays.inv_mass.add(h.node as usize));
                force = force + Vec3 { xy: c.xy / inverse, z: c.z / inverse };
            }
            let [fx, fy, fz] = force.parts();
            let scale = min(1.0, grab.limit / max(1e-30, hypot3(fx, fy, fz)));
            for h in held {
                let o = 3 * h.node as usize;
                let at = Vec3::load(x.add(o));
                let c = change(at, Vec3::load(prev.add(o)), Vec3::load(h.offset.as_ptr()), h.weight);
                (at + c.scale(scale)).store(x.add(o));
            }
        }
    }
}

/// Moves every cluster of welded nodes to its common centre of mass.
pub unsafe fn weld(w: &World) {
    unsafe {
        let x = w.arrays.x;
        for c in 0..w.counts.clusters as usize {
            let nodes = *w.arrays.cluster_start.add(c) as usize..*w.arrays.cluster_start.add(c + 1) as usize;
            let mut sum = Vec3::new(0.0, 0.0, 0.0);
            let mut total = 0.0;
            for i in nodes.clone() {
                let node = *w.arrays.cluster_node.add(i) as usize;
                let m = 1.0 / *w.arrays.inv_mass.add(node);
                sum = sum + Vec3::load(x.add(3 * node)).scale(m);
                total += m;
            }
            let centre = Vec3 { xy: sum.xy / V::splat(total), z: sum.z / V::splat(total) };
            for i in nodes {
                centre.store(x.add(3 * *w.arrays.cluster_node.add(i) as usize));
            }
        }
    }
}
