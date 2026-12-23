//! What contact search needs to know about a body: limits, bounds, contact points and gradients.

use crate::contacts::FILM;
use crate::lane::{V, Vec3, max, min, sqrt};
use crate::world::{Body, Standing, World, hypot2};

const MAX_SPEED: f64 = 45.0;
/// Pieces beyond this distance from the centre of the table are pushed back.
const EDGE: f64 = 6.2;
const EDGE_PULL: f64 = 160.0;
/// The fastest parts of a body move about this much faster, relative to its mean, than the average part.
const SPREAD: f64 = 1.5;
/// A foot with less area than this lets air in sooner, so that its film is weaker. Sideways it hardly holds.
const WIDE_FOOT: f64 = 1.25;

/// Applies the limits on speed and place. Returns false if the body has lost its numbers and needs a rescue.
pub unsafe fn limit_motion(w: &World, body: &mut Body, span: f64) -> bool {
    unsafe {
        let mut top = 0.0;
        let first = body.first_node as usize;
        for i in first..first + body.node_count as usize {
            let (x, v) = (w.arrays.x.add(3 * i), w.arrays.v.add(3 * i));
            let [px, py, pz] = *(x as *const [f64; 3]);
            // `Math.hypot` rounds in its own way, so the plain square only rules out what is clearly inside.
            if !(px * px + pz * pz < 0.99 * EDGE * EDGE) {
                let radius = hypot2(px, pz);
                if radius > EDGE {
                    let (nx, nz) = (px / radius, pz / radius);
                    let outward = max(0.0, *v * nx + *v.add(2) * nz);
                    let push = EDGE_PULL * (radius - EDGE) * span + outward * min(1.0, 12.0 * span);
                    *v -= push * nx;
                    *v.add(2) -= push * nz;
                }
            }
            let speed = Vec3::load(v);
            let mut square = speed.dot(speed);
            if !(square + px + py + pz).is_finite() {
                return false;
            }
            if square > MAX_SPEED * MAX_SPEED {
                speed.scale(MAX_SPEED / sqrt(square)).store(v);
                square = MAX_SPEED * MAX_SPEED;
            }
            if square > top {
                top = square;
            }
        }
        body.top_speed = sqrt(top);
        measure_drift(w, body);
        true
    }
}

unsafe fn measure_drift(w: &World, body: &mut Body) {
    unsafe {
        let v = w.arrays.v.add(3 * body.first_node as usize);
        let count = body.node_count as f64;
        let mut drift = Vec3::new(0.0, 0.0, 0.0);
        for i in 0..body.node_count as usize {
            let s = Vec3::load(v.add(3 * i));
            drift = drift + Vec3 { xy: s.xy / V::splat(count), z: s.z / V::splat(count) };
        }
        let mut sum = 0.0;
        for i in 0..body.node_count as usize {
            let d = Vec3::load(v.add(3 * i)) - drift;
            let [x, y, z] = Vec3 { xy: d.xy * d.xy, z: d.z * d.z }.parts();
            sum = sum + x + y + z;
        }
        body.drift = drift.parts();
        body.spread = SPREAD * sqrt(sum / count);
    }
}

pub unsafe fn update_gradients(w: &World, body: &Body) {
    unsafe {
        for cell in body.first_cell..body.first_cell + body.cell_count {
            let g = *w.arrays.cell_scale.add(cell as usize);
            let corners = w.corners(cell);
            let [a, b, d, e, p, q, r, s] = corners.map(|n| Vec3::load(w.arrays.x.add(3 * n as usize)));
            let u = (b - a + e - d + q - p + s - r).scale(g).parts();
            let v = (d + e - a - b + r + s - p - q).scale(g).parts();
            let n = (p + q + r + s - a - b - d - e).scale(g).parts();
            let out = &mut *(w.arrays.gradient.add(9 * cell as usize) as *mut [[f64; 3]; 3]);
            for k in 0..3 {
                out[k] = [u[k], v[k], n[k]];
            }
        }
    }
}

/// World positions of the contact points and the bounds of the body. The normals follow the cofactor of
/// the gradient, which must be up to date for them.
pub unsafe fn update_contact_points(w: &World, body: &mut Body, normals: bool) {
    unsafe {
        let a = w.arrays;
        let mut low = Vec3::new(f64::INFINITY, f64::INFINITY, f64::INFINITY);
        let mut high = -low;
        let first = body.first_contact as usize;
        for i in first..first + body.contact_count as usize {
            let corners = &*a.contact_corner.add(i);
            let mut p = Vec3::new(0.0, 0.0, 0.0);
            for k in 0..4 {
                let two = V::load(a.contact_weight.add(8 * i + 2 * k));
                for (k, b) in [(2 * k, two.firsts(two)), (2 * k + 1, two.seconds(two))] {
                    let x = Vec3::load((a.x as *const u8).add(corners[k] as usize) as *const f64);
                    p.xy += b * x.xy;
                    p.z += b * x.z;
                }
            }
            p.store(a.contact_point.add(3 * i));
            low = Vec3 { xy: p.xy.less(low.xy), z: p.z.less(low.z) };
            high = Vec3 { xy: p.xy.more(high.xy), z: p.z.more(high.z) };
            if normals {
                let cell = *a.contact_cell.add(i);
                let normal = turn(&*(a.gradient.add(9 * cell as usize) as *const [f64; 9]), &*(a.contact_rest_normal.add(3 * i) as *const [f64; 3]));
                *(a.contact_normal.add(3 * i) as *mut [f64; 3]) = normal;
            }
        }
        body.low = low.parts();
        body.high = high.parts();
    }
}

#[inline(always)]
fn turn(gradient: &[f64; 9], n: &[f64; 3]) -> [f64; 3] {
    let [a, b, c, d, e, f, h, i, j] = *gradient;
    let x = (e * j - f * i) * n[0] + (f * h - d * j) * n[1] + (d * i - e * h) * n[2];
    let y = (c * i - b * j) * n[0] + (a * j - c * h) * n[1] + (b * h - a * i) * n[2];
    let z = (b * f - c * e) * n[0] + (c * d - a * f) * n[1] + (a * e - b * d) * n[2];
    let length = sqrt(x * x + y * y + z * z);
    let s = if length > 1e-12 { 1.0 / length } else { 0.0 };
    [x * s, y * s, z * s]
}

/// Appends the contact points of the body that may reach the table within `span` seconds to the list.
pub unsafe fn detect_table(w: &mut World, index: u32, span: f64) {
    unsafe {
        let body = &mut w.bodies()[index as usize];
        let margin = FILM + 1.5 * body.top_speed * span;
        if body.low[1] > margin {
            return;
        }
        let a = &w.arrays;
        let mut foot = 0.0;
        let mut count = w.counts.table;
        for contact in body.first_contact..body.first_contact + body.contact_count {
            let i = contact as usize;
            if *a.table_grip.add(i) > 0.0 {
                foot += *a.contact_area.add(i);
            }
            if *a.contact_point.add(3 * i + 1) > margin {
                continue;
            }
            *a.table.add(count as usize) = Standing { contact, body: index };
            count += 1;
        }
        body.seal = min(1.0, foot / WIDE_FOOT);
        w.counts.table = count;
    }
}

/// The first half of the largest eigenvalue of F^T F for every cell of the body: the mean and the spread of
/// the eigenvalues, and the cosine of three times the angle that `finish_stretch` needs.
pub unsafe fn begin_stretch(w: &World, body: &Body) {
    unsafe {
        let a = w.arrays;
        let end = body.first_cell + body.cell_count;
        let mut cell = body.first_cell;
        while cell < end {
            // The last cell of an odd number is done twice.
            let pair = [cell as usize, (cell + 1).min(end - 1) as usize];
            let [f, g] = pair.map(|c| a.gradient.add(9 * c) as *const f64);
            let of = |i: usize| V::gather(f.add(i), g.add(i));
            let (a11, b, c, d, e, g, h, i, j) = (of(0), of(1), of(2), of(3), of(4), of(5), of(6), of(7), of(8));
            let (xx, yy, zz) = (a11 * a11 + d * d + h * h, b * b + e * e + i * i, c * c + g * g + j * j);
            let (xy, xz, yz) = (a11 * b + d * e + h * i, a11 * c + d * g + h * j, b * c + e * g + i * j);
            let mean = (xx + yy + zz) / V::splat(3.0);
            let (p, q, r) = (xx - mean, yy - mean, zz - mean);
            let two = V::splat(2.0);
            let spread = ((p * p + q * q + r * r + two * (xy * xy + xz * xz + yz * yz)) / V::splat(6.0)).sqrt();
            let det = p * (q * r - yz * yz) - xy * (xy * r - yz * xz) + xz * (xy * yz - q * xz);
            let cosine = V::splat(1.0).min(V::splat(-1.0).max(det / (two * spread * spread * spread)));
            let out = |of: *mut f64, v: V| v.scatter(of.add(pair[0]), of.add(pair[1]));
            out(a.stretch_mean, mean);
            out(a.stretch_spread, spread);
            out(a.stretch_angle, cosine);
            cell += 2;
        }
    }
}

/// Stretch is averaged over this time, so that pokes and landings pass without damage.
const MEMORY: f64 = 0.06;
/// Jelly pulled fast gives way sooner than jelly that has time to flow. In seconds: this much of the
/// rate of stretching counts as stretch.
const BRITTLE: f64 = 0.1;

/// Updates the smoothed stretch per cell and per node.
pub unsafe fn finish_stretch(w: &World, body: &Body, blend: f64) {
    unsafe {
        let a = w.arrays;
        for node in body.first_node..body.first_node + body.node_count {
            *a.node_stretch.add(node as usize) = 0.0;
        }
        for cell in body.first_cell..body.first_cell + body.cell_count {
            let c = cell as usize;
            let (mean, spread) = (*a.stretch_mean.add(c), *a.stretch_spread.add(c));
            let largest = if spread < 1e-9 { mean } else { mean + 2.0 * spread * *a.stretch_angle.add(c) };
            let now = min(6.0, sqrt(largest));
            let stretch = &mut *a.stretch.add(c);
            let rate = max(0.0, now - *stretch) / MEMORY;
            *stretch += (now - *stretch) * blend;
            let share = ((*stretch + BRITTLE * rate) * *a.cell_volume.add(c)) / 8.0;
            for &n in w.corners(cell) {
                *a.node_stretch.add(n as usize) += share * *a.inv_mass.add(n as usize);
            }
        }
    }
}
