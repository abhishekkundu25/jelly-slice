export type Field = (x: number, y: number, z: number) => number;

export interface FieldMesh {
  readonly points: Float64Array;
  readonly normals: Float64Array;
  readonly indices: Uint32Array;
}

const GRADIENT_STEP = 1e-3;
const RELAX_PASSES = 12;

function gradient(field: Field, x: number, y: number, z: number, out: Float64Array): void {
  const e = GRADIENT_STEP;
  const a = field(x + e, y - e, z - e);
  const b = field(x - e, y - e, z + e);
  const c = field(x - e, y + e, z - e);
  const d = field(x + e, y + e, z + e);
  out[0] = (a - b - c + d) / (4 * e);
  out[1] = (c + d - a - b) / (4 * e);
  out[2] = (b + d - a - c) / (4 * e);
}

/** Surface nets on a regular grid, then vertices slide along the surface to even out triangles. */
export function polygonise(
  field: Field, low: readonly number[], high: readonly number[], spacing: number,
): FieldMesh {
  const nx = Math.ceil((high[0] - low[0]) / spacing) + 1;
  const ny = Math.ceil((high[1] - low[1]) / spacing) + 1;
  const nz = Math.ceil((high[2] - low[2]) / spacing) + 1;
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0, s = 0; k < nz; k++) {
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++, s++) {
        values[s] = field(low[0] + i * spacing, low[1] + j * spacing, low[2] + k * spacing);
      }
    }
  }

  const strides = [1, nx, nx * ny];
  resolveAmbiguousFaces(values, strides);
  const vertexAt = new Int32Array(values.length).fill(-1);
  const coordinates: number[] = [];
  const base = [0, 0, 0];
  for (base[2] = 0; base[2] < nz - 1; base[2]++) {
    for (base[1] = 0; base[1] < ny - 1; base[1]++) {
      for (base[0] = 0; base[0] < nx - 1; base[0]++) {
        const s = base[0] + nx * (base[1] + ny * base[2]);
        const sum = [0, 0, 0];
        let crossings = 0;
        for (let corner = 0; corner < 8; corner++) {
          const from = s + (corner & 1) + (corner & 2 ? nx : 0) + (corner & 4 ? nx * ny : 0);
          for (let axis = 0; axis < 3; axis++) {
            if (corner & (1 << axis)) continue;
            const a = values[from];
            const b = values[from + strides[axis]];
            if (a < 0 === b < 0) continue;
            crossings++;
            for (let k = 0; k < 3; k++) sum[k] += k === axis ? a / (a - b) : (corner >> k) & 1;
          }
        }
        if (crossings === 0) continue;
        vertexAt[s] = coordinates.length / 3;
        for (let k = 0; k < 3; k++) coordinates.push(low[k] + (base[k] + sum[k] / crossings) * spacing);
      }
    }
  }

  const indices: number[] = [];
  const points = Float64Array.from(coordinates);
  const distance2 = (a: number, b: number): number =>
    (points[a * 3] - points[b * 3]) ** 2 +
    (points[a * 3 + 1] - points[b * 3 + 1]) ** 2 +
    (points[a * 3 + 2] - points[b * 3 + 2]) ** 2;
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const s = i + nx * (j + ny * k);
        for (let axis = 0; axis < 3; axis++) {
          const inside = values[s] < 0;
          if (inside === values[s + strides[axis]] < 0) continue;
          const u = strides[(axis + 1) % 3];
          const v = strides[(axis + 2) % 3];
          const a = vertexAt[s - u - v];
          const b = vertexAt[inside ? s - v : s - u];
          const c = vertexAt[s];
          const d = vertexAt[inside ? s - u : s - v];
          if (distance2(a, c) < distance2(b, d)) indices.push(a, b, c, a, c, d);
          else indices.push(a, b, d, b, c, d);
        }
      }
    }
  }

  return relax(field, points, Uint32Array.from(indices));
}

/**
 * Where inside and outside alternate around a grid face, four sheets would meet in one edge. The
 * sample closest to the surface changes sign instead. That could go to and fro, so after a while samples only go inside.
 */
function resolveAmbiguousFaces(values: Float32Array, strides: readonly number[]): void {
  for (let changed = true, round = 0; changed; round++) {
    changed = false;
    for (let axis = 0; axis < 3; axis++) {
      const u = strides[axis];
      const v = strides[(axis + 1) % 3];
      for (let s = 0; s + u + v < values.length; s++) {
        const inside = values[s] < 0;
        if (inside !== values[s + u + v] < 0 || inside === values[s + u] < 0 || inside === values[s + v] < 0) continue;
        let closest = values[s] < 0 && round > 8 ? s + u : s;
        for (const other of round > 8 ? (values[s] < 0 ? [s + v] : [s + u + v]) : [s + u, s + v, s + u + v]) {
          if (Math.abs(values[other]) < Math.abs(values[closest])) closest = other;
        }
        values[closest] = values[closest] < 0 ? 1e-6 : -1e-6;
        changed = true;
      }
    }
  }
}

function relax(field: Field, points: Float64Array, indices: Uint32Array): FieldMesh {
  const count = points.length / 3;
  const normals = new Float64Array(points.length);
  const sums = new Float64Array(points.length);
  const degree = new Uint8Array(count);
  const g = new Float64Array(3);
  for (const index of indices) degree[index]++;

  const project = (): void => {
    for (let p = 0; p < points.length; p += 3) {
      gradient(field, points[p], points[p + 1], points[p + 2], g);
      const length = Math.hypot(g[0], g[1], g[2]);
      const step = field(points[p], points[p + 1], points[p + 2]) / (length * length);
      for (let k = 0; k < 3; k++) {
        points[p + k] -= step * g[k];
        normals[p + k] = g[k] / length;
      }
    }
  };

  project();
  for (let pass = 0; pass < RELAX_PASSES; pass++) {
    sums.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      for (let corner = 0; corner < 3; corner++) {
        const from = indices[i + corner] * 3;
        const to = indices[i + ((corner + 1) % 3)] * 3;
        for (let k = 0; k < 3; k++) sums[from + k] += points[to + k];
      }
    }
    for (let v = 0; v < count; v++) {
      const p = v * 3;
      const dx = sums[p] / degree[v] - points[p];
      const dy = sums[p + 1] / degree[v] - points[p + 1];
      const dz = sums[p + 2] / degree[v] - points[p + 2];
      const along = dx * normals[p] + dy * normals[p + 1] + dz * normals[p + 2];
      points[p] += 0.6 * (dx - along * normals[p]);
      points[p + 1] += 0.6 * (dy - along * normals[p + 1]);
      points[p + 2] += 0.6 * (dz - along * normals[p + 2]);
    }
    project();
  }
  project();
  return { points, normals, indices };
}
