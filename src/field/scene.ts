import { createMould } from "../geometry/index.ts";
import { createField, type Field } from "../gpu/field.ts";
import { createCamera, type Camera } from "./camera.ts";
import { EDGE, layOut, MOST_JELLIES, MOULDS, randomNumbers, type Home } from "./layout.ts";
import { createRenderer } from "./renderer.ts";
import { createWaves, type Kick, type Wave } from "./waves.ts";

export const FRAME = 1 / 60;
/** Jellies that start to fall in the first frame. More and more follow, as the rows get longer. */
const FIRST_DROPS = 3;
const GROWTH = 1.06;
const DROP_HEIGHT = 1.6;

/** Something done to a jelly before one of the frames, in its own space. For checks against the reference. */
export type Event = { readonly jelly: number; readonly drop: number } | { readonly jelly: number; readonly kick: Kick };

export interface Scene {
  readonly camera: Camera;
  readonly fields: readonly Field[];
  readonly homes: readonly Home[];
  /** Jellies on the table now. */
  readonly shown: number;
  /** Jellies on the table once all have fallen. */
  wanted: number;
  /** Called with everything that happens to a jelly. */
  onEvent?: (event: Event) => void;
  readonly cells: number;
  /** Adds one frame of motion. */
  step(encoder: GPUCommandEncoder): void;
  draw(encoder: GPUCommandEncoder, target: GPUTexture): void;
  send(wave: Wave): void;
  /** Takes all jellies away and lets them fall again. */
  dropAll(): void;
  /** Places the jellies anew for another shape of the window. */
  layOut(): void;
}

export async function createScene(device: GPUDevice, format: GPUTextureFormat, aspect: number, { maySleep = true } = {}): Promise<Scene> {
  const camera = createCamera(aspect);
  const renderer = createRenderer(device, format);
  let homes: Home[] = [];
  /** For each mould how many of the first n jellies are of it. */
  let shares: Uint16Array[] = [];
  const prepare = () => {
    homes = layOut({ z: camera.eye[2], nearest: 6.6, halfWidth: camera.halfWidth });
    shares = MOULDS.map((_, mould) => {
      const share = new Uint16Array(MOST_JELLIES + 1);
      homes.forEach((home, i) => (share[i + 1] = share[i] + +(home.mould === mould)));
      return share;
    });
  };
  const settle = () => MOULDS.forEach((_, mould) => renderer.settle(mould, homes.filter((home) => home.mould === mould)));
  prepare();

  const fields: Field[] = [];
  for (const [mould, id] of MOULDS.entries()) {
    const capacity = 64 * Math.ceil(shares[mould][MOST_JELLIES] / 64);
    const field = await createField(device, createMould(id), capacity, { edge: EDGE, maySleep });
    await renderer.add(field);
    fields.push(field);
  }
  settle();

  const waves = createWaves(() => homes);
  const random = randomNumbers(3);
  let shown = 0, drops = FIRST_DROPS;
  const countsOf = (count: number) => shares.map((share) => share[count]);

  const scene: Scene = {
    camera, fields, wanted: 0,
    get homes() { return homes; },
    get shown() { return shown; },
    get cells() { return countsOf(shown).reduce((sum, count, m) => sum + count * fields[m].plan.body.cellCount, 0); },
    step(encoder) {
      waves.advance(FRAME, shown, (jelly, kick) => {
        const { mould, slot } = homes[jelly];
        fields[mould].impulse(slot, kick.center, kick.radius, kick.velocity);
        scene.onEvent?.({ jelly, kick });
      });
      const before = shown;
      if (shown < scene.wanted) {
        shown = Math.min(scene.wanted, shown + Math.ceil(drops));
        drops *= GROWTH;
      } else {
        shown = scene.wanted;
        drops = FIRST_DROPS;
      }
      for (let jelly = before; jelly < shown; jelly++) {
        const { mould, slot } = homes[jelly];
        const drop = DROP_HEIGHT * (0.7 + 0.6 * random());
        fields[mould].place(slot, [0, drop, 0]);
        scene.onEvent?.({ jelly, drop });
      }
      const counts = countsOf(shown);
      const pass = encoder.beginComputePass();
      fields.forEach((field, m) => counts[m] > 0 && field.encode(pass, counts[m]));
      pass.end();
    },
    draw(encoder, target) {
      renderer.begin(encoder);
      const pass = encoder.beginComputePass();
      renderer.pose(pass, camera, countsOf(shown));
      pass.end();
      renderer.draw(encoder, target);
    },
    send: (wave) => waves.add(wave),
    dropAll() {
      shown = 0;
      drops = FIRST_DROPS;
    },
    layOut() {
      prepare();
      settle();
      scene.dropAll();
    },
  };
  return scene;
}
