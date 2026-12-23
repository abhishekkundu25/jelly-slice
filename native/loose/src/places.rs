//! Where the liquid of a pocket lies when it comes loose, and which particles are in an open pocket. Both look at
//! thousands of places in the frame that everybody waits for, and compiled code is fast from the first call on.

use crate::lane::V;
use crate::walls::with;
use crate::world::*;

/// The most cubes along one axis, and points in a pocket.
const ALONG: usize = 40;
pub const MOST_POINTS: usize = 2048;
/// More tries hardly come nearer to the number that is wanted.
const TRIES: usize = 6;
/// The same as in src/liquid/index.ts: the mesh of what stands out of an opening reaches around particles outside it up to
/// here, and those inside up to there.
const OUTSIDE: f32 = 0.16;
const INSIDE: f32 = 0.075;
/// Liquid that stands out by less than the first is not in the mesh, or it would be seen twice, and by more than the
/// second it is, all of it.
const FLUSH: f32 = GAP / 2.0;
const PROUD: f32 = GAP;

/// One piece, as TypeScript writes it down.
#[repr(C)]
pub struct Piece {
    /// Rows that turn a place in the world, seen from `place`, into one at rest, seen from `middle`, or the other way.
    pub turn: [[f32; 3]; 3],
    pub place: [f32; 3],
    pub middle: [f32; 3],
    pub reach: f32,
    pub mould: f32,
    /// Edge of the cubes that the pocket is made of.
    pub grain: f32,
    /// The surface of the liquid: slope, height and bend, seen from `place`.
    pub slope: [f32; 3],
    pub height: f32,
    pub curve: [f32; 6],
}

/// What `search` says about a piece: the volume of the particles in it, and that times their place.
pub type Within = [f64; 4];

#[inline(always)]
fn turned(m: &[[f32; 3]; 3], v: V) -> V {
    let [a, b, c] = m.map(|[x, y, z]| V::new(x, y, z).dot(v));
    V::new(a, b, c)
}
#[inline(always)]
fn vector([x, y, z]: [f32; 3]) -> V {
    V::new(x, y, z)
}

/// Finds places at rest for up to `wanted` particles that fill what lies below the surface: a grid as wide as brings
/// their number near to that. The points of the pocket are in `points`, and the cuts in `sides`. Returns how many.
#[inline(never)]
pub fn find(w: &mut World, points: usize, sides: usize, wanted: f32, start: f32) -> usize {
    let points = &w.points[..points];
    let mut low = [f32::MAX; 3];
    let mut high = [f32::MIN; 3];
    for p in points {
        for k in 0..3 {
            low[k] = low[k].min(p[k]);
            high[k] = high[k].max(p[k]);
        }
    }
    let grain = w.piece.grain;
    let (low, high) = (low.map(|a| a - grain), high.map(|a| a + grain));
    // What belongs to the pocket goes on a little beyond the cubes that have a point.
    let cube = |p: [f32; 3]| {
        let c: [usize; 3] = core::array::from_fn(|k| (((p[k] - low[k]) / grain) as usize + 1).min(ALONG - 2));
        c[0] + ALONG * (c[1] + ALONG * c[2])
    };
    let full = unsafe { &mut *core::ptr::addr_of_mut!(FULL) };
    full.fill(false);
    for p in points {
        let c = cube(*p);
        for k in 0..27 {
            full[c + k % 3 + ALONG * (k / 3 % 3) + ALONG * ALONG * (k / 9) - 1 - ALONG - ALONG * ALONG] = true;
        }
    }
    let Piece { turn, middle, slope, height, curve, mould, .. } = &w.piece;
    let mould = &w.moulds[*mould as usize];
    let [xx, yy, zz, xy, yz, zx] = *curve;
    let (mut best, mut far) = (0, start);
    let (mut narrow, mut wide) = (0f32, f32::INFINITY);
    for _ in 0..TRIES {
        let edge = 0.3 * far;
        let mut count = 0;
        let steps: [usize; 3] = core::array::from_fn(|k| ((high[k] - low[k]) / far) as usize + 1);
        for i in 0..steps[0] {
            for j in 0..steps[1] {
                for k in 0..steps[2] {
                    let p = V::new(low[0] + i as f32 * far, low[1] + j as f32 * far, low[2] + k as f32 * far);
                    let v = turned(turn, p - vector(*middle));
                    let (x, y, z) = (v.x(), v.y(), v.z());
                    let bend = xx * x * x + yy * y * y + zz * z * z + 2.0 * (xy * x * y + yz * y * z + zx * z * x);
                    if vector(*slope).dot(v) - height - bend >= -edge
                        || !full[cube([p.x(), p.y(), p.z()])]
                        || w.sides[..sides].iter().any(|side| side.dot(p) - side.w() > -edge)
                        || mould.core_at(p) > -edge
                    {
                        continue;
                    }
                    if count < MOST {
                        w.tried[count] = [p.x(), p.y(), p.z()];
                    }
                    count += 1;
                }
            }
        }
        if count as f32 <= wanted && count > best {
            w.found[..count].copy_from_slice(&w.tried[..count]);
            best = count;
        }
        if count as f32 <= wanted && count as f32 > 0.93 * wanted {
            break;
        }
        // Whole layers of the grid come and go, so after a first guess only halving the way between two goes nearer.
        if count as f32 > wanted {
            narrow = far;
        } else {
            wide = far;
        }
        far = if narrow > 0.0 && wide < f32::INFINITY { 0.5 * (narrow + wide) } else { far * cube_root((count as f32 / (0.97 * wanted)).max(0.5)) };
    }
    best
}
static mut FULL: [bool; ALONG * ALONG * ALONG] = [false; ALONG * ALONG * ALONG];

/// Of a number between 0.5 and a few.
fn cube_root(a: f32) -> f32 {
    let mut x = (a + 2.0) / 3.0;
    for _ in 0..5 {
        x -= (x - a / (x * x)) / 3.0;
    }
    x
}

/// Starts with all particles outside of every pocket.
pub fn begin_search(w: &mut World) {
    let n = w.count;
    let World { shown_wall, wall, shown_volume, volume, out, rims, .. } = w;
    shown_wall[..4 * n].copy_from_slice(&wall[..4 * n]);
    shown_volume[..n].copy_from_slice(&volume[..n]);
    out[..n].fill(OUTSIDE);
    *rims = 0;
}

/// Finds the particles in an open pocket, and what of them the skin shows. `sides` has two planes for each opening: at rest,
/// and in the world, where the fourth number is how long a normal at rest is there. After them come the cuts.
#[inline(never)]
pub fn search(w: &mut World, openings: usize, sides: usize) {
    let mut within = [0f64; 4];
    let Piece { turn, place, middle, reach, mould, .. } = &w.piece;
    let mould = &w.moulds[*mould as usize];
    let (at, middle) = (vector(*place), vector(*middle));
    let (planes, cuts) = w.sides[..2 * openings + sides].split_at(2 * openings);
    for i in 0..w.count {
        let p = V::new(w.place[3 * i], w.place[3 * i + 1], w.place[3 * i + 2]);
        let from = p - at;
        if from.dot(from) > reach * reach {
            continue;
        }
        let rest = turned(turn, from) + middle;
        let (mut off, mut nearest) = (f32::NEG_INFINITY, V::ZERO);
        for plane in planes.chunks_exact(2) {
            let away = (plane[0].dot(rest) - plane[0].w()) / plane[1].w();
            if away > off {
                (off, nearest) = (away, plane[1]);
            }
        }
        if off > OUTSIDE || mould.core_at(rest) >= 0.0 {
            continue;
        }
        let inside = off <= 0.0 && cuts.iter().all(|cut| cut.dot(rest) < cut.w() + 1e-4);
        if inside {
            let much = w.volume[i] as f64;
            for (sum, a) in within.iter_mut().zip([1.0, from.x(), from.y(), from.z()]) {
                *sum += much * a as f64;
            }
            if off < -INSIDE {
                w.out[i] = off;
                w.shown_volume[i] = 0.0;
                continue;
            }
        }
        if openings > 0 && (inside || off > 0.0) {
            w.out[i] = off;
            w.rim[w.rims.min(MOST - 1)] = i as u16;
            w.rims += 1;
            let wall = with(nearest, nearest.dot(p) - off);
            w.shown_wall[4 * i..4 * i + 4].copy_from_slice(&[wall.x(), wall.y(), wall.z(), wall.w()]);
        }
    }
    w.within = within;
}

/// What is at the rim shows only if it or others next to it stand out.
#[inline(never)]
pub fn end_search(w: &mut World) {
    if w.rims == 0 {
        return;
    }
    let n = w.count;
    w.change[..n].copy_from_slice(&w.out[..n]);
    for p in 0..w.pairs {
        let (a, b) = ((w.pair[p] & 0xffff) as usize % MOST, (w.pair[p] >> 16) as usize % MOST);
        w.out[a] = w.out[a].max(w.change[b]);
        w.out[b] = w.out[b].max(w.change[a]);
    }
    for k in 0..w.rims.min(MOST) {
        let i = w.rim[k] as usize;
        let t = ((w.out[i] - FLUSH) / (PROUD - FLUSH)).max(0.0).min(1.0);
        w.shown_volume[i] *= t * t * (3.0 - 2.0 * t);
    }
}
