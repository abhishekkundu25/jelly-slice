//! Averaged deformation gradients at the nodes, as `computeNodeFrames` in tests/reference/deform.ts has them.

use super::points::corner_weight;
use crate::lane::V;
use crate::number::Vector;
use alloc::vec;
use alloc::vec::Vec;

/// The x, y and z columns of the gradient.
pub type Frame = [Vector; 3];

/// Differences run along lattice edges, forward and backward averaged. Compared with averaging cell centres this
/// leaves the gradient along a cut unchanged when the cells on its far side go away.
pub fn node_frames(cells: &[[u32; 8]], cell_size: f64, position: &[Vector]) -> Vec<Frame> {
    let mut differences: Vec<[Option<Vector>; 6]> = vec![[None; 6]; position.len()];
    for corners in cells {
        for axis in 0..3 {
            let bit = 1 << axis;
            for corner in (0..8).filter(|c| c & bit == 0) {
                let (low, high) = (corners[corner] as usize, corners[corner + bit] as usize);
                if differences[low][axis].is_some() && differences[high][axis + 3].is_some() {
                    continue;
                }
                let slope = Some(core::array::from_fn(|k| (position[high][k] - position[low][k]) / cell_size));
                differences[low][axis] = slope;
                differences[high][axis + 3] = slope;
            }
        }
    }
    differences.iter().map(|around| {
        core::array::from_fn(|axis| match (around[axis], around[axis + 3]) {
            (Some(a), Some(b)) => core::array::from_fn(|k| (a[k] + b[k]) / 2.0),
            // Adding zero turns -0 into 0, as it does in JavaScript.
            (Some(a), None) | (None, Some(a)) => a.map(|x| x + 0.0),
            (None, None) => core::array::from_fn(|k| if k == axis { 1.0 } else { 0.0 }),
        })
    }).collect()
}

/// Trilinear blend of the frames at the corners of a cell.
pub fn sample(frames: &[Frame], corners: &[u32; 8], uvw: Vector) -> Frame {
    let mut pairs = [V::splat(0.0); 4];
    let mut last = 0.0;
    for (corner, &node) in corners.iter().enumerate() {
        let weight = corner_weight(corner, uvw);
        let frame = frames[node as usize].as_flattened();
        for (i, pair) in pairs.iter_mut().enumerate() {
            *pair += V::splat(weight) * V::new(frame[2 * i], frame[2 * i + 1]);
        }
        last += weight * frame[8];
    }
    let [a, b, c, d] = pairs.map(|p| [p.first(), p.second()]);
    [[a[0], a[1], b[0]], [b[1], c[0], c[1]], [d[0], d[1], last]]
}
