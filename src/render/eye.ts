import * as THREE from "three";

/**
 * Lets the eye move behind a window that stands still: the part of the plane z = 0 that the picture shows, `half` as wide
 * and high. Whatever lies in that plane keeps its place and size on the screen, wherever the eye is, so nothing slips away
 * under a finger. What is farther away or nearer moves, and that is what makes the picture deep.
 */
export function lookThrough({ x: wide, y: high }: THREE.Vector2, camera: THREE.PerspectiveCamera, x: number, y: number, far: number): void {
  const { near, far: end, projectionMatrix } = camera, scale = near / far;
  camera.position.set(x, y, far);
  camera.updateMatrixWorld();
  projectionMatrix.makePerspective((-wide - x) * scale, (wide - x) * scale, (high - y) * scale, (-high - y) * scale, near, end);
  camera.projectionMatrixInverse.copy(projectionMatrix).invert();
}
