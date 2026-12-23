//! Integer addressing of a lattice, and how much jelly each of its cubes holds.

use super::MIN_FILL;
use crate::lane::{max, min};
use crate::number::{Vector, floor, round, wide};
use alloc::vec;
use alloc::vec::Vec;

/// Within one body every rest cube holds at most one cell.
pub struct Grid {
    pub origin: Vector,
    pub cell_size: f64,
    pub size: [usize; 3],
    /// Cube to cell, or -1.
    pub cell_at: Vec<i32>,
}

pub struct Near {
    /// Or -1.
    pub cell: i32,
    /// How far outside that cell the point lies, in cells.
    pub excess: f64,
}

impl Grid {
    pub fn of(node_rest: &[[f32; 3]], cells: &[[u32; 8]], cell_size: f64) -> Grid {
        let (mut low, mut high) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
        for node in node_rest {
            for k in 0..3 {
                let x = node[k] as f64;
                if x < low[k] {
                    low[k] = x;
                }
                if x > high[k] {
                    high[k] = x;
                }
            }
        }
        let size: [usize; 3] = core::array::from_fn(|k| round((high[k] - low[k]) / cell_size) as usize);
        let mut cell_at = vec![-1; size[0] * size[1] * size[2]];
        for (c, cell) in cells.iter().enumerate() {
            let node = wide(node_rest[cell[0] as usize]);
            let [i, j, k]: [usize; 3] = core::array::from_fn(|k| round((node[k] - low[k]) / cell_size) as usize);
            cell_at[i + size[0] * (j + size[1] * k)] = c as i32;
        }
        Grid { origin: low, cell_size, size, cell_at }
    }

    /// The accepted cell that contains the point, or else the closest accepted one around it. Cubes without a
    /// cell are offered as -1.
    pub fn nearest(&self, at: Vector, accepts: impl Fn(i32) -> bool) -> Near {
        let g: Vector = core::array::from_fn(|k| (at[k] - self.origin[k]) / self.cell_size);
        let mut near = Near { cell: -1, excess: f64::INFINITY };
        if !(g[0] + g[1] + g[2]).is_finite() {
            return near;
        }
        // Whatever is this far outside has no neighbours in the grid.
        let first: [i32; 3] = core::array::from_fn(|k| floor(g[k]).clamp(-9.0, self.size[k] as f64 + 9.0) as i32);
        let [nx, ny, nz] = self.size.map(|n| n as i32);
        for ring in 0..2 {
            for k in (first[2] - ring).max(0)..=(first[2] + ring).min(nz - 1) {
                for j in (first[1] - ring).max(0)..=(first[1] + ring).min(ny - 1) {
                    for i in (first[0] - ring).max(0)..=(first[0] + ring).min(nx - 1) {
                        let cell = self.cell_at[(i + nx * (j + ny * k)) as usize];
                        if !accepts(cell) {
                            continue;
                        }
                        let mut excess = 0.0;
                        for (axis, low) in [i, j, k].into_iter().enumerate() {
                            let low = low as f64;
                            excess = max(excess, max(low - g[axis], g[axis] - low - 1.0));
                        }
                        if excess < near.excess {
                            near = Near { cell, excess };
                        }
                    }
                }
            }
            if near.cell >= 0 {
                break;
            }
        }
        near
    }
}

/// Bit of each axis in a set of axes, and the order in which polygons are split.
const AXES: [usize; 3] = [0, 2, 1];
const ALL_AXES: usize = 0b111;
const MOST_CORNERS: usize = 64;
type Polygon = [Vector; MOST_CORNERS];
static mut PENDING: [Polygon; 3] = [[[0.0; 3]; MOST_CORNERS]; 3];
static mut LOWER: [Polygon; 3] = [[[0.0; 3]; MOST_CORNERS]; 3];
static mut UPPER: Polygon = [[0.0; 3]; MOST_CORNERS];

struct Corner {
    /// In cells from the origin of the grid.
    at: Vector,
    cube: u32,
}

const UNCLEAR: u32 = 1 << 31;

#[inline(always)]
fn axes_of(cube: u32) -> [usize; 3] {
    [cube & 255, cube >> 8 & 255, cube >> 16].map(|x| x as usize)
}

/// Exact jelly volume in every cube, as a fraction of the cube. Triangles are clipped to cubes; each part adds the
/// volume below it inside its own cube, and its full column to all cubes underneath.
pub struct Volumes<'a> {
    grid: &'a Grid,
    /// Volume and area per cube.
    sums: Vec<[f64; 2]>,
}

impl Volumes<'_> {
    pub fn of(grid: &Grid) -> Volumes<'_> {
        Volumes { grid, sums: vec![[0.0; 2]; grid.cell_at.len()] }
    }

    pub fn add(&mut self, rest: &[[f32; 3]], triangles: &[[u32; 3]]) {
        let scale = 1.0 / self.grid.cell_size;
        let origin = self.grid.origin;
        let corners: Vec<Corner> = rest.iter().map(|p| {
            let at: Vector = core::array::from_fn(|k| (p[k] as f64 - origin[k]) * scale);
            Corner { at, cube: self.cube_of(at) }
        }).collect();
        for t in triangles {
            let [a, b, c] = t.map(|v| &corners[v as usize]);
            let triangle = [a.at, b.at, c.at];
            let differ = (a.cube ^ b.cube) | (a.cube ^ c.cube);
            if (a.cube | b.cube | c.cube) & UNCLEAR != 0 {
                self.split(0, &triangle, ALL_AXES);
            } else if differ == 0 {
                self.add_to(axes_of(a.cube), &triangle);
            } else {
                let crossed = (differ & 255 != 0) as usize | ((differ & 255 << 8 != 0) as usize) << 1 | ((differ >> 16 != 0) as usize) << 2;
                let (low, high) = (a.cube.min(b.cube).min(c.cube), a.cube.max(b.cube).max(c.cube));
                match (crossed, high - low) {
                    (1, 1) => self.halve::<0>(&triangle, low, high),
                    (2, 0x100) => self.halve::<1>(&triangle, low, high),
                    (4, 0x10000) => self.halve::<2>(&triangle, low, high),
                    _ => self.split(0, &triangle, crossed),
                }
            }
        }
    }

    /// The same as `split` for a triangle in two cubes that are neighbours along one axis, which most others are.
    #[inline(always)]
    fn halve<const AXIS: usize>(&mut self, triangle: &[Vector; 3], low: u32, high: u32) {
        let plane = axes_of(high)[AXIS] as f64;
        let (mut below, mut above) = ([[0.0; 3]; 4], [[0.0; 3]; 4]);
        let (mut below_count, mut above_count) = (0, 0);
        for i in 0..3 {
            let (a, b) = (triangle[i], triangle[if i == 2 { 0 } else { i + 1 }]);
            let (da, db) = (a[AXIS] - plane, b[AXIS] - plane);
            if da <= 0.0 {
                below[below_count & 3] = a;
                below_count += 1;
            } else {
                above[above_count & 3] = a;
                above_count += 1;
            }
            if da * db < 0.0 {
                let t = da / (da - db);
                let mut p: Vector = core::array::from_fn(|k| a[k] + t * (b[k] - a[k]));
                p[AXIS] = plane;
                below[below_count & 3] = p;
                below_count += 1;
                above[above_count & 3] = p;
                above_count += 1;
            }
        }
        for (cube, polygon, count) in [(low, &below, below_count), (high, &above, above_count)] {
            if count == 3 { self.add_to(axes_of(cube), &polygon[..3]) } else { self.add_to(axes_of(cube), polygon) }
        }
    }

    /// The cube around a point, in a byte per axis, or `UNCLEAR` where rounding could make it another one.
    #[inline(always)]
    fn cube_of(&self, at: Vector) -> u32 {
        let mut cube = 0;
        for k in 0..3 {
            let low = floor(at[k]);
            let within = at[k] - low;
            if !(low >= 0.0 && low < min(256.0, self.grid.size[k] as f64) && within > 1e-6 && within < 1.0 - 1e-6) {
                return UNCLEAR;
            }
            cube |= (low as u32) << (8 * k);
        }
        cube
    }

    fn add_part(&mut self, polygon: &[Vector]) {
        let mut middle = [0.0; 3];
        for p in polygon {
            for k in 0..3 {
                middle[k] += p[k];
            }
        }
        let size = self.grid.size;
        let count = polygon.len() as f64;
        self.add_to(core::array::from_fn(|k| min((size[k] - 1) as f64, max(0.0, floor(middle[k] / count))) as usize), polygon);
    }

    #[inline(always)]
    fn add_to(&mut self, [i, j, k]: [usize; 3], polygon: &[Vector]) {
        let size = self.grid.size;
        let [volume, area] = &mut self.sums[i + size[0] * (j + size[1] * k)];
        let a = polygon[0];
        for t in 1..polygon.len() - 1 {
            let (b, c) = (polygon[t], polygon[t + 1]);
            let up = 0.5 * ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]));
            *area += up;
            *volume += up * ((a[1] + b[1] + c[1]) / 3.0 - j as f64);
        }
    }

    /// Splits a polygon at the sides of the cubes, for each axis that is in the set.
    fn split(&mut self, mut level: usize, polygon: &[Vector], axes: usize) {
        while level < 3 && axes >> AXES[level] & 1 == 0 {
            level += 1;
        }
        if level == 3 {
            return self.add_part(polygon);
        }
        let axis = AXES[level];
        let (mut low, mut high) = (f64::INFINITY, f64::NEG_INFINITY);
        for p in polygon {
            if p[axis] < low {
                low = p[axis];
            }
            if p[axis] > high {
                high = p[axis];
            }
        }
        let first = floor(low) + 1.0;
        if first >= high {
            return self.split(level + 1, polygon, axes);
        }
        // Each level has buffers of its own, and nothing else runs in between.
        let (rest, below, upper) = unsafe { (&mut *(&raw mut PENDING[level]), &mut *(&raw mut LOWER[level]), &mut *(&raw mut UPPER)) };
        rest[..polygon.len()].copy_from_slice(polygon);
        let mut rest_count = polygon.len();
        let mut plane = first;
        while plane < high {
            let (mut below_count, mut upper_count) = (0, 0);
            for i in 0..rest_count {
                let (a, b) = (rest[i], rest[if i + 1 == rest_count { 0 } else { i + 1 }]);
                let da = a[axis] - plane;
                let db = b[axis] - plane;
                if da <= 0.0 {
                    below[below_count] = a;
                    below_count += 1;
                }
                if da >= 0.0 {
                    upper[upper_count] = a;
                    upper_count += 1;
                }
                if da * db < 0.0 {
                    let t = da / (da - db);
                    let p = core::array::from_fn(|k| if k == axis { plane } else { a[k] + t * (b[k] - a[k]) });
                    below[below_count] = p;
                    below_count += 1;
                    upper[upper_count] = p;
                    upper_count += 1;
                }
            }
            rest[..upper_count].copy_from_slice(&upper[..upper_count]);
            rest_count = upper_count;
            if below_count > 2 {
                self.split(level + 1, &below[..below_count], axes);
            }
            plane += 1.0;
        }
        if rest_count > 2 {
            self.split(level + 1, &rest[..rest_count], axes);
        }
    }

    /// The share of every cell that is full, or 0 if that is next to nothing.
    pub fn fill(mut self, cell_count: usize) -> Vec<f64> {
        let [nx, ny, nz] = self.grid.size;
        let mut fill = vec![0.0; cell_count];
        for k in 0..nz {
            for i in 0..nx {
                let mut column = 0.0;
                for j in (0..ny).rev() {
                    let cube = i + nx * (j + ny * k);
                    let [volume, area] = &mut self.sums[cube];
                    *volume += column;
                    column += *area;
                    let cell = self.grid.cell_at[cube];
                    if cell >= 0 && *volume >= MIN_FILL {
                        fill[cell as usize] = min(1.0, *volume);
                    }
                }
            }
        }
        fill
    }
}
