import type { SurfaceMesh } from "../core/types.ts";

export function surfaceVolume(surface: SurfaceMesh): number {
  return enclosedVolume(surface.rest, surface.indices, surface.indices.length);
}

function enclosedVolume(points: ArrayLike<number>, indices: ArrayLike<number>, indexCount: number): number {
  let sum = 0;
  for (let i = 0; i < indexCount; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    sum +=
      points[a] * (points[b + 1] * points[c + 2] - points[b + 2] * points[c + 1]) +
      points[a + 1] * (points[b + 2] * points[c] - points[b] * points[c + 2]) +
      points[a + 2] * (points[b] * points[c + 1] - points[b + 1] * points[c]);
  }
  return sum / 6;
}
