import type { Vec3 } from "../core/types.ts";

const FIELD_OF_VIEW = (30 * Math.PI) / 180;
/** Half the width of the picture one unit away that a tall window shows at least. */
const LEAST_WIDTH = 0.3;
const NEAR = 0.3, FAR = 600;

/** From above the first row, and from between the jellies. */
const HIGH = { height: 5.6, z: 9.5, pitch: 0.29 }, LOW = { height: 1.7, z: 2.4, pitch: 0.13 };

export interface Camera {
  /** 0 stands above the field, 1 stands in it. Follows `goal`. */
  goal: number;
  readonly eye: Vec3;
  readonly forward: Vec3;
  /** From the middle of the picture to its right and its upper border, one unit away. */
  readonly right: Vec3;
  readonly up: Vec3;
  /** Column by column. Depth goes from 0 to 1. */
  readonly viewProjection: Float32Array;
  readonly halfWidth: number;
  update(dt: number, aspect: number): void;
  jolt(amount: number): void;
  /** Where the line through a point of the picture, from -1 to 1, is at a height. Undefined above the horizon. */
  pointAt(x: number, y: number, height: number): Vec3 | undefined;
}

export function createCamera(aspect: number): Camera {
  let now = 0, shake = 0, time = 0;
  const camera = {
    goal: 0,
    eye: [0, 0, 0] as Vec3, forward: [0, 0, -1] as Vec3, right: [1, 0, 0] as Vec3, up: [0, 1, 0] as Vec3,
    viewProjection: new Float32Array(16), halfWidth: 1,
    update(dt: number, aspect: number) {
      now += (camera.goal - now) * (1 - Math.exp(-5 * dt));
      shake *= Math.exp(-9 * dt);
      time += dt;
      const between = (a: number, b: number) => a + (b - a) * now;
      const pitch = between(HIGH.pitch, LOW.pitch);
      const tall = Math.max(Math.tan(FIELD_OF_VIEW / 2), LEAST_WIDTH / aspect), wide = tall * aspect;
      const c = Math.cos(pitch), s = Math.sin(pitch);
      camera.halfWidth = wide;
      camera.eye = [0, between(HIGH.height, LOW.height) + shake * Math.sin(60 * time), between(HIGH.z, LOW.z)];
      camera.forward = [0, -s, -c];
      camera.right = [wide, 0, 0];
      camera.up = [0, tall * c, -tall * s];
      const { eye, forward } = camera;
      const rows = [[1 / wide, 0, 0], [0, c / tall, -s / tall], forward.map((x) => (x * FAR) / (FAR - NEAR)), forward];
      const constants = [0, 0, (-NEAR * FAR) / (FAR - NEAR), 0];
      rows.forEach((row, r) => {
        for (let k = 0; k < 3; k++) camera.viewProjection[4 * k + r] = row[k];
        camera.viewProjection[12 + r] = constants[r] - (row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2]);
      });
    },
    jolt(amount: number) {
      shake = Math.max(shake, amount);
    },
    pointAt(x: number, y: number, height: number): Vec3 | undefined {
      const { eye, forward, right, up } = camera;
      const way = [0, 1, 2].map((k) => forward[k] + x * right[k] + y * up[k]);
      if (way[1] > -1e-3) return undefined;
      const t = (height - eye[1]) / way[1];
      return [eye[0] + t * way[0], height, eye[2] + t * way[2]];
    },
  };
  camera.update(0, aspect);
  return camera;
}
