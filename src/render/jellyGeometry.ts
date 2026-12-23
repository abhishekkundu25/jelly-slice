import * as THREE from "three";

/** `code` is what codeOf in the shaders makes. */
export function jellyGeometry(
  position: Float32Array, normal: Float32Array, rest: Float32Array, code: Float32Array, gap: Float32Array, indices: Uint32Array,
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("gap", new THREE.BufferAttribute(gap, 1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("rest", new THREE.BufferAttribute(rest, 3));
  geometry.setAttribute("code", new THREE.BufferAttribute(code, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}
