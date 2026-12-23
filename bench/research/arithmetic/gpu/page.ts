// The GPU solver with rows of cells that hand on their faces, next to the solver as it was. Driven by run.mjs.
// device, field, plan, schedule and shader in this folder are copies of src/gpu as of commit 3f664b8, plus `Variant`.
import type { MouldId, Vec3 } from "../../../../src/core/types.ts";
import { createMould } from "../../../../src/geometry/index.ts";
import { createPhysics as createReference } from "../../../reference/physics/index.ts";
import { FRAME, SCENARIOS } from "../../../scenarios.ts";
import { openDevice } from "./device.ts";
import { createField, type Field } from "./field.ts";
import { AS_IS, type Variant } from "./plan.ts";

const SUBSTEPS = 12;
const device = await openDevice();
const errors: string[] = [];
device.addEventListener("uncapturederror", (event) => errors.push(event.error.message));
const checked = <T>(result: T): T => {
  if (errors.length > 0) throw new Error(errors.splice(0).join("\n"));
  return result;
};

function starts(count: number, seed: number): { offset: Vec3; velocity: Vec3 }[] {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const about = (most: number) => most * (2 * next() - 1);
  return Array.from({ length: count }, () => ({ offset: [about(1), 0.02 + 1.2 * next(), about(1)], velocity: [about(2.5), 4 * next() - 2.8, about(2.5)] }));
}

const fieldOf = (mould: MouldId, count: number, variant: Partial<Variant>, maySleep = true) =>
  createField(device, createMould(mould), count, { maySleep, variant: { ...AS_IS, ...variant } });

function step(field: Field, count: number, timestampWrites?: GPUComputePassTimestampWrites): GPUCommandEncoder {
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass({ timestampWrites });
  field.encode(pass, count);
  pass.end();
  return encoder;
}

async function read(field: Field, count: number): Promise<Float32Array> {
  const copy = device.createBuffer({ size: field.stateSize * count, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = device.createCommandEncoder();
  for (let i = 0; i < count; i++) field.copy(encoder, i, copy, field.stateSize * i);
  device.queue.submit([encoder.finish()]);
  await copy.mapAsync(GPUMapMode.READ);
  const data = new Float32Array(copy.getMappedRange()).slice();
  copy.destroy();
  return data;
}

const rows = {
  async plan(mould: MouldId, variant: Partial<Variant>) {
    const field = await fieldOf(mould, 1, variant);
    const { stances } = field.plan;
    field.destroy();
    return checked(stances.map(({ schedule: { period, span }, tests }) => ({ tests: tests.reduce((a, b) => a + b, 0), period, span })));
  },

  /** GPU milliseconds per frame, the mean over `frames` frames after 60 frames of warm-up. */
  async speed(mould: MouldId, count: number, variant: Partial<Variant>, frames = 40) {
    const field = await fieldOf(mould, count, variant, false);
    starts(count, 1).forEach(({ offset, velocity }, i) => field.place(i, offset, velocity));
    const queries = device.createQuerySet({ type: "timestamp", count: 2 * frames });
    const size = 16 * frames;
    const resolved = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const copy = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const open: Promise<unknown>[] = [];
    for (let f = -60; f < frames; f++) {
      const encoder = step(field, count, f < 0 ? undefined : { querySet: queries, beginningOfPassWriteIndex: 2 * f, endOfPassWriteIndex: 2 * f + 1 });
      device.queue.submit([encoder.finish()]);
      open.push(device.queue.onSubmittedWorkDone());
      while (open.length > 2) await open.shift();
    }
    const encoder = device.createCommandEncoder();
    encoder.resolveQuerySet(queries, 0, 2 * frames, resolved, 0);
    encoder.copyBufferToBuffer(resolved, 0, copy, 0, size);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const times = new BigUint64Array(copy.getMappedRange());
    let ms = 0;
    for (let i = 0; i < frames; i++) ms += Number(times[2 * i + 1] - times[2 * i]) / 1e6 / frames;
    const cells = field.plan.body.cellCount;
    for (const thing of [queries, resolved, copy, field]) thing.destroy();
    return checked({ ms, rate: (count * cells * SUBSTEPS) / ms / 1000 });
  },

  /** Random drops with the solver as it was and with a variant: how many of them end with other bits, and how far off. */
  async compare(mould: MouldId, variant: Partial<Variant>, count = 64, frames = 180) {
    const states: Float32Array[] = [];
    let words = 0;
    const positions: number[][] = [];
    for (const which of [{}, variant]) {
      const field = await fieldOf(mould, count, which);
      starts(count, 1).forEach(({ offset, velocity }, i) => field.place(i, offset, velocity));
      for (let f = 0; f < frames; f++) {
        device.queue.submit([step(field, count).finish()]);
        if (f % 8 === 7) await device.queue.onSubmittedWorkDone();
      }
      states.push(await read(field, count));
      words = field.stateSize / 4;
      positions.push(Array.from({ length: count }, (_, i) => [...field.decode(states.at(-1)!.subarray(words * i, words * (i + 1))).position]).flat());
      field.destroy();
    }
    const [a, b] = states.map((state) => new Uint32Array(state.buffer));
    let different = 0, largest = 0;
    for (let i = 0; i < count; i++) if (a.subarray(words * i, words * (i + 1)).some((word, w) => word !== b[words * i + w])) different++;
    positions[0].forEach((x, i) => { largest = Math.max(largest, Math.abs(x - positions[1][i])); });
    return checked({ mould, count, frames, different, largest });
  },

  /** Largest node error against the reference in a scene with one jelly. */
  async scene(name: string, variant: Partial<Variant>) {
    const scenario = SCENARIOS.find((s) => s.name === name)!;
    const physics = createReference();
    scenario.setUp(physics);
    const [body] = physics.bodies.values();
    const mould: MouldId = "pudding";
    const field = await fieldOf(mould, 1, variant);
    const { nodeRest } = createMould(mould).lattice;
    field.place(0, [0, 1, 2].map((k) => body.position[k] - nodeRest[k]) as unknown as Vec3);
    let worst = 0;
    const act = { impulse: (...args: Parameters<typeof physics.impulse>) => { physics.impulse(...args); field.impulse(0, ...args); } };
    for (let f = 0; f < scenario.frames; f++) {
      scenario.act?.(act as typeof physics, f);
      physics.step(FRAME);
      device.queue.submit([step(field, 1).finish()]);
      const { position } = field.decode(await read(field, 1));
      for (let o = 0; o < position.length; o += 3) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map((k) => position[o + k] - body.position[o + k])));
    }
    field.destroy();
    return checked(worst);
  },
};
declare global { interface Window { rows: typeof rows } }
window.rows = rows;
