//! The Gauss-Seidel sweep over the cells, two independent cells at a time.
//!
//! Every operation is the one that `solveCells` in bench/reference/physics/elasticity.ts does, in the same
//! association. Read that function for the physics. Only the order of the cells differs, and only between
//! cells that share no node.

use crate::lane::V;

const BENDING: f64 = 1.5;
const WARPING: f64 = 0.05;
/// How much stiffer the hourglass modes get in a cell that is folding over itself.
const UNFOLDING: f64 = 150.0;
/// This force grows with the fifth power of the fold, so along the fold it is this many times stiffer than force over fold.
const STEEPER: f64 = 5.0;
/// Seconds for the creep strain to catch up.
const CREEP_TIME: f64 = 0.1;

/// Two cells, with everything about them that stays the same between substeps.
#[repr(C)]
pub struct Pair {
    pub inverse: [V; 8],
    /// 1 / (4 cell sizes).
    g: V,
    drag: V,
    volume: V,
    weight: V,
    viscous: V,
    half_viscous: V,
    shear_viscous: V,
    beta_bulk: V,
    den: V,
    k: V,
    q: V,
    qw: V,
    /// Byte offsets of the corners in the arrays of nodes, for the first and the second cell.
    pub node: [[u32; 8]; 2],
    creep: [u32; 2],
    unused: [u32; 2],
}

#[derive(Clone, Copy)]
pub struct Stiffness {
    pub shear: f64,
    pub bulk: f64,
    pub viscosity: f64,
    pub slow: f64,
}

pub struct Source {
    pub cells: *const u32,
    pub inv_mass: *const f64,
    pub volume: *const f64,
    pub drag: *const f64,
    pub scale: *const f64,
}

impl Pair {
    pub unsafe fn fill(&mut self, from: &Source, a: u32, b: u32) {
        unsafe {
            let pick = |of: *const f64| V::new(*of.add(a as usize), *of.add(b as usize));
            let (mut sum, mut most) = (V::splat(0.0), V::splat(f64::NEG_INFINITY));
            for k in 0..8 {
                let (m, n) = (*from.cells.add(8 * a as usize + k), *from.cells.add(8 * b as usize + k));
                self.node[0][k] = 24 * m;
                self.node[1][k] = 24 * n;
                let w = V::new(*from.inv_mass.add(m as usize), *from.inv_mass.add(n as usize));
                self.inverse[k] = w;
                sum = if k == 0 { w } else { sum + w };
                most = most.max(w);
            }
            // Uneven node masses couple the modes; this bound keeps the simultaneous mode update stable.
            self.weight = sum.max(V::splat(4.5) * most);
            self.g = pick(from.scale);
            self.drag = pick(from.drag);
            self.volume = pick(from.volume);
            self.creep = [48 * a, 48 * b];
        }
    }

    pub fn stiffen(&mut self, s: &Stiffness, dt: f64) {
        let g = self.g;
        let (one, shear) = (V::splat(1.0), V::splat(s.shear));
        let viscous = V::splat((2.0 * s.viscosity) / dt) + V::splat((2.0 * s.shear) / dt) * self.drag;
        let load = V::splat(dt * dt) * self.volume;
        let beta = load * self.weight * g * g;
        self.viscous = viscous;
        self.half_viscous = V::splat(0.5) * viscous;
        self.shear_viscous = shear + viscous;
        self.beta_bulk = beta * V::splat(s.bulk);
        self.den = one + beta * (V::splat(2.0 * s.shear) + viscous + V::splat(2.0 * s.slow));
        self.k = (-load * g) / self.den;
        let q = V::splat(4.0) * g * g * load;
        self.q = -q;
        self.qw = q * self.weight;
    }
}

/// The seven modes of one axis: three columns of the mean gradient and four hourglass modes.
struct Modes {
    u: V,
    v: V,
    w: V,
    uv: V,
    uw: V,
    vw: V,
    wp: V,
}

#[inline(always)]
fn modes(p: &[V; 8], g: V) -> Modes {
    let (s0, d0) = (p[0] + p[1], p[1] - p[0]);
    let (s1, d1) = (p[2] + p[3], p[3] - p[2]);
    let (s2, d2) = (p[4] + p[5], p[5] - p[4]);
    let (s3, d3) = (p[6] + p[7], p[7] - p[6]);
    Modes {
        u: (d0 + d1 + d2 + d3) * g,
        v: (s1 - s0 + s3 - s2) * g,
        w: (s2 + s3 - s0 - s1) * g,
        uv: d1 - d0 + d3 - d2,
        uw: d2 + d3 - d0 - d1,
        vw: s3 - s2 - s1 + s0,
        wp: d3 - d2 - d1 + d0,
    }
}

/// Corner positions of both cells, as three axes of eight corners.
#[inline(always)]
unsafe fn corners(of: *const u8, node: &[[u32; 8]; 2]) -> [[V; 8]; 3] {
    unsafe {
        let mut p = [[V::splat(0.0); 8]; 3];
        for k in 0..8 {
            let a = of.add(node[0][k] as usize) as *const f64;
            let b = of.add(node[1][k] as usize) as *const f64;
            let (xy_a, xy_b) = (V::load(a), V::load(b));
            p[0][k] = xy_a.firsts(xy_b);
            p[1][k] = xy_a.seconds(xy_b);
            p[2][k] = V::gather(a.add(2), b.add(2));
        }
        p
    }
}

pub unsafe fn sweep(pairs: &[Pair], x: *mut f64, prev: *const f64, creep: *mut f64, s: &Stiffness, dt: f64) {
    unsafe {
        let (one, half, three) = (V::splat(1.0), V::splat(0.5), V::splat(3.0));
        let (shear, bulk) = (V::splat(s.shear), V::splat(s.bulk));
        let delayed = V::splat(2.0 * s.slow);
        let follow = V::splat(dt / CREEP_TIME);

        for c in pairs {
            let g = c.g;
            let p = corners(x as *const u8, &c.node);
            let (fx, fy, fz) = (modes(&p[0], g), modes(&p[1], g), modes(&p[2], g));
            let r = corners(prev as *const u8, &c.node);
            let (gx, gy, gz) = (modes(&r[0], g), modes(&r[1], g), modes(&r[2], g));

            let cux = fy.v * fz.w - fz.v * fy.w;
            let cuy = fz.v * fx.w - fx.v * fz.w;
            let cuz = fx.v * fy.w - fy.v * fx.w;
            let cvx = fy.w * fz.u - fz.w * fy.u;
            let cvy = fz.w * fx.u - fx.w * fz.u;
            let cvz = fx.w * fy.u - fy.w * fx.u;
            let cwx = fy.u * fz.v - fz.u * fy.v;
            let cwy = fz.u * fx.v - fx.u * fz.v;
            let cwz = fx.u * fy.v - fy.u * fx.v;
            let det = fx.u * cux + fy.u * cuy + fz.u * cuz;
            let cof_norm = cux * cux + cuy * cuy + cuz * cuz + cvx * cvx + cvy * cvy + cvz * cvz + cwx * cwx + cwy * cwy + cwz * cwz;

            let suu = fx.u * fx.u + fy.u * fy.u + fz.u * fz.u;
            let svv = fx.v * fx.v + fy.v * fy.v + fz.v * fz.v;
            let sww = fx.w * fx.w + fy.w * fy.w + fz.w * fz.w;
            let suv = fx.u * fx.v + fy.u * fy.v + fz.u * fz.v;
            let suw = fx.u * fx.w + fy.u * fy.w + fz.u * fz.w;
            let svw = fx.v * fx.w + fy.v * fy.w + fz.v * fz.w;
            let soften = one / one.max((suu + svv + sww) / three);
            let vis = c.half_viscous * soften;
            let lag = delayed * soften;

            let m = (creep as *mut u8).add(c.creep[0] as usize) as *mut f64;
            let n = (creep as *mut u8).add(c.creep[1] as usize) as *mut f64;
            let (m0, n0) = (V::load(m), V::load(n));
            let (m1, n1) = (V::load(m.add(2)), V::load(n.add(2)));
            let (m2, n2) = (V::load(m.add(4)), V::load(n.add(4)));
            let (kuu, kvv, kww) = (m0.firsts(n0), m0.seconds(n0), m1.firsts(n1));
            let (kuv, kuw, kvw) = (m1.seconds(n1), m2.firsts(n2), m2.seconds(n2));
            let luu = half * (suu - one) - kuu;
            let lvv = half * (svv - one) - kvv;
            let lww = half * (sww - one) - kww;
            let luv = half * suv - kuv;
            let luw = half * suw - kuw;
            let lvw = half * svw - kvw;
            let (kuu, kvv, kww) = (kuu + luu * follow, kvv + lvv * follow, kww + lww * follow);
            let (kuv, kuw, kvw) = (kuv + luv * follow, kuw + luw * follow, kvw + lvw * follow);
            kuu.firsts(kvv).store(m);
            kuu.seconds(kvv).store(n);
            kww.firsts(kuv).store(m.add(2));
            kww.seconds(kuv).store(n.add(2));
            kuw.firsts(kvw).store(m.add(4));
            kuw.seconds(kvw).store(n.add(4));

            let euu = (suu - gx.u * gx.u - gy.u * gy.u - gz.u * gz.u) * vis + luu * lag;
            let evv = (svv - gx.v * gx.v - gy.v * gy.v - gz.v * gz.v) * vis + lvv * lag;
            let eww = (sww - gx.w * gx.w - gy.w * gy.w - gz.w * gz.w) * vis + lww * lag;
            let euv = (suv - gx.u * gx.v - gy.u * gy.v - gz.u * gz.v) * vis + luv * lag;
            let euw = (suw - gx.u * gx.w - gy.u * gy.w - gz.u * gz.w) * vis + luw * lag;
            let evw = (svw - gx.v * gx.w - gy.v * gy.w - gz.v * gz.w) * vis + lvw * lag;

            let pressure = bulk * (det - one) - shear;
            let stress = |f: V, cof: V, u: V, a: V, v: V, b: V, w: V, d: V| shear * f + pressure * cof + u * a + v * b + w * d;
            let pux = stress(fx.u, cux, fx.u, euu, fx.v, euv, fx.w, euw);
            let puy = stress(fy.u, cuy, fy.u, euu, fy.v, euv, fy.w, euw);
            let puz = stress(fz.u, cuz, fz.u, euu, fz.v, euv, fz.w, euw);
            let pvx = stress(fx.v, cvx, fx.u, euv, fx.v, evv, fx.w, evw);
            let pvy = stress(fy.v, cvy, fy.u, euv, fy.v, evv, fy.w, evw);
            let pvz = stress(fz.v, cvz, fz.u, euv, fz.v, evv, fz.w, evw);
            let pwx = stress(fx.w, cwx, fx.u, euw, fx.v, evw, fx.w, eww);
            let pwy = stress(fy.w, cwy, fy.u, euw, fy.v, evw, fy.w, eww);
            let pwz = stress(fz.w, cwz, fz.u, euw, fz.v, evw, fz.w, eww);

            let along = pux * cux + puy * cuy + puz * cuz + pvx * cvx + pvy * cvy + pvz * cvz + pwx * cwx + pwy * cwy + pwz * cwz;
            let relief = (c.beta_bulk * along) / (c.den + c.beta_bulk * cof_norm);
            let push = |p: V, cof: V| (p - relief * cof) * c.k;

            let folding = (fx.uv * fx.uv + fy.uv * fy.uv + fz.uv * fz.uv + fx.uw * fx.uw + fy.uw * fy.uw + fz.uw * fz.uw
                + fx.vw * fx.vw + fy.vw * fy.vw + fz.vw * fz.vw + fx.wp * fx.wp + fy.wp * fy.wp + fz.wp * fz.wp)
                * g
                * g;
            // Without this a crumpled scrap has a second resting shape, with inverted corners and a sound mean gradient.
            let unfold = V::splat(UNFOLDING) * folding * folding;
            let steep = V::splat(STEEPER) * unfold;
            let bending = V::splat(BENDING) + unfold;
            let warping = V::splat(WARPING) + unfold;
            let bend = (c.q * bending) / (one + c.qw * (V::splat(BENDING) + steep) * c.shear_viscous);
            let warp = (c.q * warping) / (one + c.qw * (V::splat(WARPING) + steep) * c.shear_viscous);

            let moved = |p: &[V; 8], f: &Modes, g: &Modes, pu: V, pv: V, pw: V| -> [V; 8] {
                let hourglass = |by: V, h: V, i: V| by * (shear * h + c.viscous * (h - i));
                let uv = hourglass(bend, f.uv, g.uv);
                let uw = hourglass(bend, f.uw, g.uw);
                let vw = hourglass(bend, f.vw, g.vw);
                let wp = hourglass(warp, f.wp, g.wp);
                let (lu, lv, lc) = (pu - uw, pv - vw, uv - wp);
                let (hu, hv, hc) = (pu + uw, pv + vw, uv + wp);
                let i = &c.inverse;
                [
                    p[0] + i[0] * (lc - lu - lv - pw),
                    p[1] + i[1] * (lu - lv - lc - pw),
                    p[2] + i[2] * (lv - lu - lc - pw),
                    p[3] + i[3] * (lu + lv + lc - pw),
                    p[4] + i[4] * (hc - hu - hv + pw),
                    p[5] + i[5] * (hu - hv - hc + pw),
                    p[6] + i[6] * (hv - hu - hc + pw),
                    p[7] + i[7] * (hu + hv + hc + pw),
                ]
            };
            let nx = moved(&p[0], &fx, &gx, push(pux, cux), push(pvx, cvx), push(pwx, cwx));
            let ny = moved(&p[1], &fy, &gy, push(puy, cuy), push(pvy, cvy), push(pwy, cwy));
            let nz = moved(&p[2], &fz, &gz, push(puz, cuz), push(pvz, cvz), push(pwz, cwz));
            for k in 0..8 {
                let a = (x as *mut u8).add(c.node[0][k] as usize) as *mut f64;
                let b = (x as *mut u8).add(c.node[1][k] as usize) as *mut f64;
                nx[k].firsts(ny[k]).store(a);
                nx[k].seconds(ny[k]).store(b);
                nz[k].scatter(a.add(2), b.add(2));
            }
        }
    }
}
