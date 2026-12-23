//! The puddles as they are drawn: on a piece of the grid around them, and smooth.

use crate::lane::F;
use crate::{Area, CELLS, KINDS, MOST_DROPS, SPARE, World};

/// Edge of a cell.
const CELL: f32 = 0.0625;
/// Half the edge of the grid.
const HALF: f32 = CELL * CELLS as f32 / 2.0;
/// The chart covers a multiple of so many cells, so that it seldom changes its size.
const BLOCK: i32 = 16;
/// Cells across a tile. Light is drawn only for tiles with liquid near them.
pub const TILE: usize = 4;
/// A surface higher than this throws its shadow and its light onto a second tile beside it.
const TALL: f32 = 0.18;
/// Cells around the puddle: its light, and a tile more that sends light there.
const AROUND: i32 = 3 * TILE as i32;
/// The most cells along an edge, and tiles.
pub const WIDEST: usize = 256;
pub const TILES: usize = WIDEST / TILE;
/// Liquid climbs this much where it meets jelly, and rings of cells under the jelly that carry its surface on.
const CLIMB: f32 = 0.05;
const RINGS: usize = 2;
/// Loose liquid lifts the puddle from as far above it, by a part of its volume.
const FOOT: f32 = 0.16;
const LIFT: f32 = 0.6;
/// As in optics.glsl.
const SWELL: f32 = 0.02;
/// The picture may be off by this much in depth and in slope, and by this part of a slope. Then what a puddle mirrors
/// jumps by less than a pixel when it is drawn anew. A steep rim shows less of a change than a flat surface.
const DEPTH_OFF: f32 = 2e-3;
const SLOPE_OFF: f32 = 7e-3;
const STEEP_OFF: f32 = 0.1;

#[repr(C)]
#[derive(Clone, Copy, PartialEq)]
pub struct Frame {
    /// The first cell. It can lie outside the grid.
    pub x0: i32,
    pub z0: i32,
    pub wide: i32,
    pub high: i32,
    /// The liquids in it, as bits.
    pub kinds: i32,
    /// Tiles that show liquid or its light, or send light there.
    pub tiles: i32,
    /// No surface is higher.
    pub top: f32,
}

impl Frame {
    pub const NONE: Frame = Frame { x0: 0, z0: 0, wide: 0, high: 0, kinds: 0, tiles: 0, top: 0.0 };
}

/// Makes the chart anew, with `count` particles of loose liquid that lift it where they touch it. Returns whether it
/// looks any different from the last one that did.
pub fn draw(w: &mut World, count: usize) -> bool {
    let area = w.area;
    if area == Area::NONE {
        let shown = w.frame != Frame::NONE;
        w.frame = Frame::NONE;
        return shown;
    }
    let whole = |cells: i32| (cells + BLOCK - 1) / BLOCK * BLOCK;
    // In steps of a tile it can stay where it is while the puddle grows.
    let from = |first: i32| (first - AROUND).div_euclid(TILE as i32) * TILE as i32;
    let (x0, z0) = (from(area.x0), from(area.z0));
    let kinds = w.kinds[..w.count].iter().fold(0, |bits, kind| bits | 1 << kind);
    let frame = Frame { x0, z0, wide: whole(area.x1 + AROUND + 1 - x0), high: whole(area.z1 + AROUND + 1 - z0), kinds, ..Frame::NONE };
    lay(w, frame, count.min(MOST_DROPS));
    for ring in 0..RINGS {
        reach_under(w, frame, ring == 0);
    }
    let mut differs = Frame { tiles: 0, top: 0.0, ..w.frame } != frame;
    for k in 0..w.count {
        differs |= smooth(w, frame, w.kinds[k]);
    }
    if !differs {
        return false;
    }
    w.frame = frame;
    take(w);
    find_tiles(w);
    true
}

/// The cells of the grid in the frame.
fn on_grid(f: Frame) -> Area {
    let last = CELLS as i32 - 1;
    Area { x0: f.x0.max(0), z0: f.z0.max(0), x1: (f.x0 + f.wide - 1).min(last), z1: (f.z0 + f.high - 1).min(last) }
}

fn lay(w: &mut World, f: Frame, count: usize) {
    let (wide, on) = (f.wide as usize, on_grid(f));
    let across = (on.x1 - on.x0 + 1) as usize;
    for &kind in &w.kinds[..w.count] {
        let (rough, cells) = (&mut w.rough[kind], &w.cells[kind]);
        rough[..wide * f.high as usize].fill(0.0);
        for j in on.z0..=on.z1 {
            let (at, from) = ((on.x0 - f.x0) as usize + wide * (j - f.z0) as usize, on.x0 as usize + CELLS * j as usize);
            rough[at..at + across].copy_from_slice(&cells[from..from + across]);
        }
    }
    for i in 0..count {
        // Divided among the four cells around it, or the surface would jump whenever a particle gets into the next.
        let [x, y, z] = w.place[i];
        let (across, down) = ((x + HALF) / CELL - 0.5 - f.x0 as f32, (z + HALF) / CELL - 0.5 - f.z0 as f32);
        let (a, b) = (across as i32, down as i32);
        if a < AROUND || b < AROUND || a >= f.wide - AROUND || b >= f.high - AROUND || a + f.x0 >= CELLS as i32 || b + f.z0 >= CELLS as i32 {
            continue;
        }
        let near = 1.0 - (y - w.total[(a + f.x0) as usize + CELLS * (b + f.z0) as usize]) / FOOT;
        if near <= 0.0 {
            continue;
        }
        let lift = LIFT * near.min(1.0) * w.volume[i] / (CELL * CELL);
        let (right, below) = (across - a as f32, down - b as f32);
        // A liquid that has not reached the table yet lifts nothing.
        let rough = &mut w.rough[w.kind[i] as usize & (KINDS - 1)];
        let at = a as usize + wide * b as usize;
        rough[at] += lift * (1.0 - right) * (1.0 - below);
        rough[at + 1] += lift * right * (1.0 - below);
        rough[at + wide] += lift * (1.0 - right) * below;
        rough[at + wide + 1] += lift * right * below;
    }
}

/// Carries the surface on below the edge of jelly that stands in it, or it would end in a rim before the jelly.
fn reach_under(w: &mut World, f: Frame, climbs: bool) {
    let (wide, on) = (f.wide as usize, on_grid(f));
    let kinds = &w.kinds[..w.count];
    let mut found = 0;
    let (first, last) = (on.x0.max(f.x0 + 1), on.x1.min(f.x0 + f.wide - 2));
    for j in on.z0.max(f.z0 + 1)..=on.z1.min(f.z0 + f.high - 2) {
        let row = CELLS * j as usize;
        let mut i = first;
        while i <= last {
            let here = row + i as usize;
            if here % 8 == 0 && w.blocked[here..here + 8] == [0; 8] {
                i += 8;
                continue;
            }
            let at = (i - f.x0) as usize + wide * (j - f.z0) as usize;
            i += 1;
            if w.blocked[here] == 0 || kinds.iter().any(|&kind| w.rough[kind][at] > 0.0) || found == w.under.len() {
                continue;
            }
            let (mut mean, mut count) = ([0.0; KINDS], 0.0);
            for beside in [at - wide - 1, at - wide, at - wide + 1, at - 1, at + 1, at + wide - 1, at + wide, at + wide + 1] {
                if kinds.iter().any(|&kind| w.rough[kind][beside] > 0.0) {
                    kinds.iter().for_each(|&kind| mean[kind] += w.rough[kind][beside]);
                    count += 1.0;
                }
            }
            if count == 0.0 {
                continue;
            }
            let depth = mean.iter().sum::<f32>() / count;
            let climb = if climbs { CLIMB * (depth / CLIMB).min(1.0) } else { 0.0 };
            w.under[found] = (at as u32, mean.map(|sum| sum / count * (1.0 + climb / depth)));
            found += 1;
        }
    }
    for (at, cell) in &w.under[..found] {
        kinds.iter().for_each(|&kind| w.rough[kind][*at as usize] = cell[kind]);
    }
}

/// Blends each cell with those around it. Fronts move from cell to cell, which would show as ripples. Returns whether
/// the result differs visibly from the last chart, if that has the same frame.
fn smooth(w: &mut World, f: Frame, kind: usize) -> bool {
    let (wide, high) = (f.wide as usize, f.high as usize);
    let (rough, fresh, drawn) = (&w.rough[kind], &mut w.fresh[kind], &w.drawn[kind]);
    let row = &mut w.row;
    let (none, quarter, half) = (F::all(0.0), F::all(0.25), F::all(0.5));
    let steep = F::all(STEEP_OFF);
    row[SPARE + wide] = 0.0;
    let (mut deep_off, mut slope_off) = (none, none);
    for j in 0..high {
        let here = wide * j;
        let (above, below) = (if j > 0 { here - wide } else { here }, if j + 1 < high { here + wide } else { here });
        // There is nothing at the border, so it does not matter that its rows blend with themselves.
        for i in (0..wide).step_by(4) {
            unsafe {
                let cell = quarter * (F::load(&rough[above + i]) + F::load(&rough[below + i])) + half * F::load(&rough[here + i]);
                cell.store(&mut row[SPARE + i]);
            }
        }
        let (mut last, mut last_cell) = (none, none);
        for i in (0..wide).step_by(4) {
            unsafe {
                let cell = quarter * (F::load(&row[SPARE + i - 1]) + F::load(&row[SPARE + i + 1])) + half * F::load(&row[SPARE + i]);
                cell.store(&mut fresh[here + i]);
                // Differences to the cells on the left and above, of this chart and of its change.
                let (cell_above, change) = (F::load(&fresh[above + i]), cell - F::load(&drawn[here + i]));
                let change_above = cell_above - F::load(&drawn[above + i]);
                let along = (change - last.then(change)).abs() - steep * (cell - last_cell.then(cell)).abs();
                let down = (change - change_above).abs() - steep * (cell - cell_above).abs();
                deep_off = deep_off.max(change.abs());
                slope_off = slope_off.max(along).max(down);
                (last, last_cell) = (change, cell);
            }
        }
    }
    deep_off.most() > DEPTH_OFF || slope_off.most() > SLOPE_OFF * CELL
}

/// Makes the fresh depths those that are drawn.
fn take(w: &mut World) {
    let size = (w.frame.wide * w.frame.high) as usize;
    let mut planes = [None; KINDS];
    for &kind in &w.kinds[..w.count] {
        w.drawn[kind][..size].copy_from_slice(&w.fresh[kind][..size]);
        planes[kind] = Some(&w.fresh[kind]);
    }
    for at in (0..size).step_by(4) {
        let cells = F::turn(planes.map(|plane| plane.map_or(F::all(0.0), |plane| unsafe { F::load(&plane[at]) })));
        w.chart[at..at + 4].copy_from_slice(&cells);
    }
}

/// Lists the tiles that matter, and the greatest height in each and in those around it.
fn find_tiles(w: &mut World) {
    let (across, down) = (w.frame.wide as usize / TILE, w.frame.high as usize / TILE);
    w.tops[..across * down].fill(0.0);
    w.sends[..across * down].fill(false);
    let mut top = 0.0f32;
    for b in 0..down {
        for a in 0..across {
            let mut most = F::all(0.0);
            for j in TILE * b..TILE * (b + 1) {
                let mut depth = F::all(0.0);
                for &kind in &w.kinds[..w.count] {
                    depth = depth + unsafe { F::load(&w.drawn[kind][TILE * a + across * TILE * j]) };
                }
                most = most.max(depth);
            }
            if most.is_zero() {
                continue;
            }
            let height = most.most() + SWELL;
            top = top.max(height);
            let reach = if height > TALL { 2 } else { 1 };
            for d in b.saturating_sub(reach + 1)..(b + reach + 2).min(down) {
                for c in a.saturating_sub(reach + 1)..(a + reach + 2).min(across) {
                    let at = c + across * d;
                    w.sends[at] = true;
                    if a.abs_diff(c).max(b.abs_diff(d)) <= reach {
                        w.tops[at] = w.tops[at].max(height);
                    }
                }
            }
        }
    }
    let mut count = 0;
    for at in 0..across * down {
        if w.sends[at] {
            w.tiles[count] = [(at % across) as u16, (at / across) as u16];
            count += 1;
        }
    }
    (w.frame.tiles, w.frame.top) = (count as i32, top);
}
