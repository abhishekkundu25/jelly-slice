//! Threads. Liquid that is drawn out gets thinner than a particle, and would fall into a row of single ones. So where two
//! are about to lose each other, both give a part to a new one between them, and small ones that meet become one again.

use crate::lane::V;
use crate::pairs;
use crate::world::*;

/// Only what has so little liquid around it is thin.
const THIN: f32 = 0.85;
/// Two that are this far apart, and going farther, get one between them if nothing is near the middle.
const FROM: f32 = 1.4 * GAP;
const TO: f32 = 2.05 * GAP;
const EMPTY: f32 = 0.7 * GAP;
/// Two that are nearer than this become one, if that is not larger than a whole one.
const MEET: f32 = 0.7 * GAP;
/// With more particles than this there are no new ones, as they would take too long.
const ROOMY: usize = 3000;
/// No thread is thinner than particles of this mass. Thin liquids break into drops sooner.
fn least(kind: &Kind) -> f32 {
    (0.05 / (kind.thick + 0.01)).max(0.12)
}

/// Works on the pairs just found. Returns whether they have to be found again.
#[inline(never)]
pub fn change(w: &mut World) -> bool {
    let before = w.count;
    let roomy = if w.most == 0 { ROOMY } else { ROOMY.min(w.most) };
    let mut merged = false;
    let mut p = 0;
    for r in 0..w.runs {
        let Run { i, end } = w.run[r];
        let i = i as usize;
        if w.dense[i] > THIN {
            p = end as usize;
            continue;
        }
        while p < end as usize {
            let j = (w.pair[p] >> 16) as usize;
            p += 1;
            if w.dense[j] > THIN || w.kind[i] != w.kind[j] || w.mass[i] == 0.0 || w.mass[j] == 0.0 {
                continue;
            }
            let (way, apart) = (w.x[j] - w.x[i], w.v[j] - w.v[i]);
            let far = way.length();
            let (mi, mj) = (w.mass[i], w.mass[j]);
            let least = least(&w.kinds[w.kind[i] as usize]);
            if far < MEET && mi + mj <= 1.0 {
                let part = mj / (mi + mj);
                w.x[i] += way * part;
                w.v[i] += apart * part;
                set_mass(w, i, mi + mj);
                set_mass(w, j, 0.0);
                merged = true;
            } else if far > FROM && far < TO && way.dot(apart) > 0.0 && mi.min(mj) * 2.0 / 3.0 > least && w.count < roomy {
                let part = mj / (mi + mj);
                let middle = w.x[i] + way * part;
                if pairs::any_near(w, middle, EMPTY) {
                    continue;
                }
                let k = w.count;
                w.count += 1;
                w.x[k] = middle;
                w.v[k] = w.v[i] + apart * part;
                w.kind[k] = w.kind[i];
                w.walls[k] = w.walls[i];
                w.free[k] = LOST;
                w.press[k] = 0.0;
                w.round[k] = w.round[i];
                w.dense[k] = 1.0;
                w.coats[k] = false;
                w.was[k] = V::ZERO;
                set_mass(w, k, (mi + mj) / 3.0);
                set_mass(w, i, mi * 2.0 / 3.0);
                set_mass(w, j, mj * 2.0 / 3.0);
            }
        }
    }
    if merged {
        for i in (0..w.count).rev() {
            if w.mass[i] == 0.0 {
                crate::drop_one(w, i);
            }
        }
    }
    merged || w.count > before
}

fn set_mass(w: &mut World, i: usize, mass: f32) {
    w.mass[i] = mass;
    w.volume[i] = mass * VOLUME;
}
