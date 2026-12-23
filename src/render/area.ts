import * as THREE from "three";

/**
 * The rectangle of pixels, counted from the lower left, that holds boxes in the world and a margin around them.
 * Null when it would be most of the screen.
 */
export function areaOf(
  boxes: Iterable<THREE.Box3>, viewProjection: THREE.Matrix4, width: number, height: number, margin: number,
): THREE.Vector4 | null {
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  const corner = new THREE.Vector4();
  for (const { min, max } of boxes) {
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z, 1).applyMatrix4(viewProjection);
      // Behind the eye a projection says nothing.
      if (corner.w < 0.1) return null;
      left = Math.min(left, corner.x / corner.w);
      right = Math.max(right, corner.x / corner.w);
      low = Math.min(low, corner.y / corner.w);
      high = Math.max(high, corner.y / corner.w);
    }
  }
  if (left > right) return new THREE.Vector4();
  const pixel = (v: number, size: number, extra: number) => THREE.MathUtils.clamp(Math.round((v * 0.5 + 0.5) * size) + extra, 0, size);
  const x = pixel(left, width, -margin), y = pixel(low, height, -margin);
  const area = new THREE.Vector4(x, y, pixel(right, width, margin) - x, pixel(high, height, margin) - y);
  return area.z * area.w > MOST * width * height ? null : area;
}

/** Above this share of the screen a window saves nothing. */
const MOST = 0.75;
