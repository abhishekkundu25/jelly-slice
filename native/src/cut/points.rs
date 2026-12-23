//! Points of the surface, bound to the lattice of the body that is cut.

use super::lattice::Grid;
use crate::lane::{V, Vec3};
use crate::number::{Vector, wide};
use alloc::vec::Vec;

/// The body that is cut.
pub struct Source<'a> {
    pub position: &'a [[f32; 3]],
    pub node_rest: &'a [[f32; 3]],
    pub cells: &'a [[u32; 8]],
    pub cell_size: f64,
    pub grid: Grid,
}

#[derive(Clone, Copy, Default)]
pub struct Place {
    pub cell: u32,
    pub uvw: Vector,
}

#[derive(Default)]
pub struct Points {
    /// Rounded to single precision, so that coincident vertices of a finished mesh compare equal.
    pub rest: Vec<Vector>,
    pub world: Vec<Vector>,
    pub place: Vec<Place>,
}

impl Points {
    pub fn len(&self) -> usize {
        self.rest.len()
    }

    pub fn truncate(&mut self, count: usize) {
        self.rest.truncate(count);
        self.world.truncate(count);
        self.place.truncate(count);
    }

    pub fn push(&mut self) -> usize {
        self.rest.push([0.0; 3]);
        self.world.push([0.0; 3]);
        self.place.push(Place::default());
        self.rest.len() - 1
    }

    /// Puts point `p` at a rest position and computes where that is now.
    pub fn put(&mut self, source: &Source, p: usize, at: Vector, fallback: u32) {
        let (rest, place) = source.locate(at, fallback);
        self.rest[p] = rest;
        self.place[p] = place;
        self.world[p] = source.world(&place);
    }
}

/// Weights of the eight corners of a cell.
#[inline(always)]
pub fn corner_weight(corner: usize, [u, v, w]: Vector) -> f64 {
    (if corner & 1 != 0 { u } else { 1.0 - u }) * (if corner & 2 != 0 { v } else { 1.0 - v }) * (if corner & 4 != 0 { w } else { 1.0 - w })
}

impl Source<'_> {
    /// The source cell of a rest position, or else `fallback`, and the rounded position.
    pub fn locate(&self, at: Vector, fallback: u32) -> (Vector, Place) {
        let rest = at.map(|x| x as f32 as f64);
        let near = self.grid.nearest(at, |cell| cell >= 0);
        let cell = if near.cell < 0 { fallback } else { near.cell as u32 };
        let node = wide(self.node_rest[self.cells[cell as usize][0] as usize]);
        (rest, Place { cell, uvw: core::array::from_fn(|k| (rest[k] - node[k]) / self.cell_size) })
    }

    pub fn world(&self, place: &Place) -> Vector {
        let corners = &self.cells[place.cell as usize];
        let mut p = Vec3::new(0.0, 0.0, 0.0);
        for (corner, &node) in corners.iter().enumerate() {
            let weight = V::splat(corner_weight(corner, place.uvw));
            let [x, y, z] = wide(self.position[node as usize]);
            p.xy += weight * V::new(x, y);
            p.z += weight * V::splat(z);
        }
        p.parts()
    }
}

/// Disjoint sets, each known by its smallest member.
pub struct Sets(pub Vec<u32>);

impl Sets {
    pub fn new(count: usize) -> Sets {
        Sets((0..count as u32).collect())
    }

    #[inline(always)]
    pub fn find(&mut self, i: u32) -> u32 {
        let mut i = i as usize;
        loop {
            let up = self.0[i] as usize;
            if up == i {
                return i as u32;
            }
            let further = self.0[up];
            self.0[i] = further;
            i = further as usize;
        }
    }

    #[inline(always)]
    pub fn join(&mut self, a: u32, b: u32) {
        if self.0[a as usize] == self.0[b as usize] {
            return;
        }
        let (a, b) = (self.find(a), self.find(b));
        if a < b {
            self.0[b as usize] = a;
        } else {
            self.0[a as usize] = b;
        }
    }
}
