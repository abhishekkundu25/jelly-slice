// The GPU solver against the frozen reference, and its speed. Driven by bench/gpu.mjs through `window.gpu`.
import { HOLDOUT } from "../bench/holdout.ts";
import { createPhysics as createReference } from "../bench/reference/physics/index.ts";
import { FRAME, SCENARIOS, type Scenario } from "../bench/scenarios.ts";
import type { BodyShape, BodyState, Material, MouldId, Physics, Vec3 } from "../src/core/types.ts";
import { createMould } from "../src/geometry/index.ts";
import { openDevice } from "../src/gpu/device.ts";
import { createField, type Field, type FieldOptions, type JellyState } from "../src/gpu/field.ts";
import { DEFAULT_MATERIAL } from "../src/physics/material.ts";
import { measureLimits } from "./gpu-limits.ts";

const SUBSTEPS = 12;
/** The bear falls over, forwards, backwards or to a side. */
const LYING: Partial<Record<MouldId, readonly Vec3[]>> = {
  bear: [[0, 0, -1], [0, -1, -1], [1, -1, -1], [-1, -1, -1], [1, 0, -1], [-1, 0, -1]].map(([x, y, z]) => {
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
  }),
};

const fieldOf = (mould: MouldId, capacity: number, options: FieldOptions = {}) =>
  createField(device, createMould(mould), capacity, { lying: LYING[mould], ...options });

const device = await openDevice();
const errors: string[] = [];
device.addEventListener("uncapturederror", (event) => errors.push(event.error.message));
const checked = <T extends object>(result: T) => {
  if (errors.length > 0) throw new Error(errors.splice(0).join("\n"));
  return result;
};

interface Start { readonly offset: Vec3; readonly velocity: Vec3 }

/** The same numbers in every run. */
function randomNumbers(seed: number) {
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return { next, about: (x: number) => (2 * next() - 1) * x };
}

function randomStarts(count: number, seed: number): Start[] {
  const { next, about } = randomNumbers(seed);
  return Array.from({ length: count }, () => ({
    offset: [about(1), 0.02 + 1.2 * next(), about(1)], velocity: [about(2.5), 4 * next() - 2.8, about(2.5)],
  }));
}

/** A blow against the upper half, once per second and hard enough to throw most jellies over. */
interface Kick { readonly frame: number; readonly center: Vec3; readonly velocity: Vec3 }
const KICK_RADIUS = 1.2;

function randomKicks({ offset }: Start, frames: number, seed: number): Kick[] {
  const { next, about } = randomNumbers(seed);
  return Array.from({ length: Math.floor(frames / 60) }, (_, i) => ({
    frame: 60 * i + 20 + Math.floor(20 * next()),
    center: [offset[0] + about(0.5), 0.6 + 0.8 * next(), offset[2] + about(0.5)], velocity: [about(25), 8 * next(), about(25)],
  }));
}

/** Largest and root mean square distance between the nodes over all frames. */
function compare(a: readonly Float32Array[], b: readonly Float32Array[]) {
  let sum = 0, count = 0, most = 0;
  a.forEach((p, f) => {
    for (let o = 0; o < p.length; o += 3) {
      const square = (p[o] - b[f][o]) ** 2 + (p[o + 1] - b[f][o + 1]) ** 2 + (p[o + 2] - b[f][o + 2]) ** 2;
      sum += square;
      count++;
      // Written so that NaN counts as the largest.
      if (!(square <= most)) most = square;
    }
  });
  return { max: Math.sqrt(most), rms: Math.sqrt(sum / count) };
}

/**
 * Node positions of the reference after each frame. A nudge shows how far it strays from itself. It goes upwards too,
 * because a shift along the table changes no contact.
 */
function playReference(mould: MouldId, { offset, velocity }: Start, frames: number, { nudge = 0, kicks = [] as readonly Kick[] } = {}): Float32Array[] {
  const physics = createReference();
  const body = physics.addBody(createMould(mould), offset, [velocity[0] + nudge, velocity[1] + nudge, velocity[2]]);
  return Array.from({ length: frames }, (_, frame) => {
    for (const kick of kicks) if (kick.frame === frame) physics.impulse(kick.center, KICK_RADIUS, kick.velocity);
    physics.step(FRAME);
    return body.position.slice();
  });
}

/** Steps the first `count` jellies of a field and keeps every frame of the ones in `watch`. */
async function play(field: Field, count: number, frames: number, watch: readonly number[], act?: (frame: number) => void) {
  const { stateSize } = field;
  const history = device.createBuffer({ size: stateSize * watch.length * frames, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  for (let f = 0; f < frames; f++) {
    act?.(f);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    field.encode(pass, count);
    pass.end();
    watch.forEach((jelly, w) => field.copy(encoder, jelly, history, stateSize * (f * watch.length + w)));
    device.queue.submit([encoder.finish()]);
  }
  return readTracks(field, history, frames, watch.length);
}

async function readTracks(field: Field, history: GPUBuffer, frames: number, watched: number): Promise<JellyState[][]> {
  await history.mapAsync(GPUMapMode.READ);
  const data = new Float32Array(history.getMappedRange()), words = field.stateSize / 4;
  const tracks = Array.from({ length: watched }, (_, w) =>
    Array.from({ length: frames }, (_, f) => field.decode(data.subarray(words * (f * watched + w), words * (f * watched + w + 1)))));
  history.destroy();
  return tracks;
}

function kickAll(field: Field, kicks: readonly (readonly Kick[])[], frame: number): void {
  kicks.forEach((own, jelly) => {
    for (const kick of own) if (kick.frame === frame) field.impulse(jelly, kick.center, KICK_RADIUS, kick.velocity);
  });
}

const positionsOf = (track: readonly JellyState[]) => track.map((state) => state.position);

/** Follows what a scenario does to its one jelly. Anything else that it asks for is not supported here. */
async function follow(scenario: Scenario) {
  const material: Material = { ...DEFAULT_MATERIAL };
  let body: { shape: BodyShape; offset: Vec3 } | undefined;
  let field: Field | undefined;
  const recorder: Partial<Physics> = {
    material,
    addBody(shape, offset) {
      if (body) throw new Error("Only one jelly");
      body = { shape, offset };
      return undefined as unknown as BodyState;
    },
    impulse: (center, radius, velocity) => field!.impulse(0, center, radius, velocity),
  };
  scenario.setUp(recorder as Physics);
  field = await createField(device, body!.shape, 1, { material });
  field.place(0, body!.offset);
  const [track] = await play(field, 1, scenario.frames, [0], (frame) => scenario.act?.(recorder as Physics, frame));
  field.destroy();
  return track;
}

/** The lowest and the highest node at rest. */
function extremes(rest: Float32Array): [low: number, high: number] {
  let low = 0, high = 0;
  for (let n = 0; n < rest.length / 3; n++) {
    if (rest[3 * n + 1] < rest[3 * low + 1]) low = n;
    // Of the nodes at the top the one above the lowest, so that the line between them stands upright.
    const way = (m: number) => rest[3 * m + 1] - 0.5 * Math.hypot(rest[3 * m] - rest[3 * low], rest[3 * m + 2] - rest[3 * low + 2]);
    if (way(n) > way(high)) high = n;
  }
  return [low, high];
}

/** Waits until at most `most` of the given jobs are open. */
const drain = async (jobs: Promise<unknown>[], most: number) => {
  while (jobs.length > most) await jobs.shift();
};

/** Times passes with the clock of the GPU. */
function createStopwatch(capacity: number) {
  const queries = device.createQuerySet({ type: "timestamp", count: 2 * capacity });
  const size = 16 * capacity;
  const resolved = device.createBuffer({ size, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
  let used = 0;
  return {
    /** Undefined once the capacity is used up. */
    next(): GPUComputePassTimestampWrites | undefined {
      if (used === capacity) return undefined;
      used++;
      return { querySet: queries, beginningOfPassWriteIndex: 2 * used - 2, endOfPassWriteIndex: 2 * used - 1 };
    },
    async milliseconds(): Promise<number[]> {
      const copy = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const encoder = device.createCommandEncoder();
      encoder.resolveQuerySet(queries, 0, 2 * used, resolved, 0);
      encoder.copyBufferToBuffer(resolved, 0, copy, 0, size);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      const times = new BigUint64Array(copy.getMappedRange());
      const out = Array.from({ length: used }, (_, i) => Number(times[2 * i + 1] - times[2 * i]) / 1e6);
      for (const thing of [copy, resolved, queries]) thing.destroy();
      return out;
    },
  };
}

const mean = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const workOf = (field: Field, jellies: number) => jellies * field.plan.body.cellCount * SUBSTEPS;

const gpu = {
  info() {
    const { vendor, architecture, description, isFallbackAdapter } = device.adapterInfo;
    return { vendor, architecture, description, isFallbackAdapter };
  },

  limits: async () => checked(await measureLimits(device)),

  /** Size and schedule of a mould, and the time to prepare it. */
  async plan(mould: MouldId) {
    const begin = performance.now();
    const field = await fieldOf(mould, 1);
    const prepareMs = performance.now() - begin;
    const { plan: { body, stances }, memory } = field;
    field.destroy();
    return checked({
      mould, cells: body.cellCount, nodes: body.nodeCount, contacts: body.contacts.length, memory, prepareMs,
      stances: stances.map(({ tests, schedule }) => ({ tests: tests.reduce((a, b) => a + b, 0), period: schedule.period, span: schedule.span })),
    });
  },

  /** Error in a scene of bench/scenarios.ts or bench/holdout.ts with a lone jelly. */
  async scene(name: string) {
    const scenario = [...SCENARIOS, ...HOLDOUT].find((s) => s.name === name);
    if (!scenario) throw new Error(`No scene ${name}`);
    const track = await follow(scenario);
    const physics = createReference();
    scenario.setUp(physics);
    const reference: Float32Array[] = [];
    let sleepsAt = -1;
    for (let f = 0; f < scenario.frames; f++) {
      scenario.act?.(physics, f);
      physics.step(FRAME);
      const [body] = physics.bodies.values();
      reference.push(body.position.slice());
      if (body.velocity.some((v) => v !== 0)) sleepsAt = -1;
      else if (sleepsAt < 0) sleepsAt = f;
    }
    const awakeUntil = track.findLastIndex((state) => !state.asleep) + 1;
    return checked({
      scene: name, ...compare(positionsOf(track), reference), sleepsAt: awakeUntil < track.length ? awakeUntil : -1, referenceSleepsAt: sleepsAt,
    });
  },

  /** Errors of jellies with random starts, next to how far the reference strays after a nudge of 1e-4 units/s. */
  async random(mould: MouldId, count = 8, { frames = 180, seed = 1, kicked = false } = {}) {
    const starts = randomStarts(count, seed);
    const kicks = starts.map((start, i) => (kicked ? randomKicks(start, frames, seed + i) : []));
    const field = await fieldOf(mould, count);
    starts.forEach(({ offset, velocity }, i) => field.place(i, offset, velocity));
    const tracks = await play(field, count, frames, starts.map((_, i) => i), (frame) => kickAll(field, kicks, frame));
    field.destroy();
    return checked(starts.map((start, i) => {
      const reference = playReference(mould, start, frames, { kicks: kicks[i] });
      return {
        ...compare(positionsOf(tracks[i]), reference), nudged: compare(playReference(mould, start, frames, { nudge: 1e-4, kicks: kicks[i] }), reference).max,
        sleeps: tracks[i].at(-1)!.asleep,
      };
    }));
  },

  /**
   * Whether leaving out contact points ever changes anything: the same drops and kicks once with all stances and
   * once with the one that tests every point. As the order of the work is the same, every bit has to be.
   */
  async certify(mould: MouldId, count = 256, frames = 240, seed = 1) {
    const starts = randomStarts(count, seed), kicks = starts.map((start, i) => randomKicks(start, frames, seed + i));
    const fields = [await fieldOf(mould, count), await fieldOf(mould, count, { testsAll: true })];
    const words = fields[0].stateSize / 4;
    const states: Uint32Array[] = [];
    for (const field of fields) {
      starts.forEach(({ offset, velocity }, i) => field.place(i, offset, velocity));
      for (let f = 0; f < frames; f++) {
        kickAll(field, kicks, f);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        field.encode(pass, count);
        pass.end();
        device.queue.submit([encoder.finish()]);
        if (f % 8 === 7) await device.queue.onSubmittedWorkDone();
      }
      const copy = device.createBuffer({ size: field.stateSize * count, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < count; i++) field.copy(encoder, i, copy, field.stateSize * i);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      states.push(new Uint32Array(copy.getMappedRange()).slice());
      copy.destroy();
    }
    let different = 0, fallen = 0, largest = 0;
    const { nodeRest } = fields[0].plan.body.shape.lattice;
    const [low, high] = extremes(nodeRest);
    for (let i = 0; i < count; i++) {
      const [one, other] = states.map((state) => state.subarray(words * i, words * (i + 1)));
      const { position } = fields[0].decode(new Float32Array(one.buffer, one.byteOffset, words));
      const { position: full } = fields[0].decode(new Float32Array(other.buffer, other.byteOffset, words));
      if (one.some((word, w) => word !== other[w])) different++;
      largest = Math.max(largest, compare([position], [full]).max);
      // Fallen over: what was the way up at rest is now closer to level.
      const up = [0, 1, 2].map((k) => position[3 * high + k] - position[3 * low + k]);
      if (up[1] < 0.7 * Math.hypot(...up)) fallen++;
    }
    for (const field of fields) field.destroy();
    return checked({ mould, count, frames, different, largest, fallen });
  },

  /**
   * One run for speed and error at once: `count` jellies with random starts, of which a random sample is compared
   * with the reference. Only jellies that are awake count as work.
   */
  async batch(mould: MouldId, count: number, frames = 120, sample = 4, seed = 1) {
    const starts = randomStarts(count, seed);
    const field = await fieldOf(mould, count);
    starts.forEach(({ offset, velocity }, i) => field.place(i, offset, velocity));
    const watch = Array.from({ length: Math.min(sample, count) }, () => Math.floor(Math.random() * count));
    const history = device.createBuffer({ size: field.stateSize * watch.length * frames, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const statuses = device.createBuffer({ size: field.status.size * frames, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const stopwatch = createStopwatch(frames);
    await device.queue.onSubmittedWorkDone();
    const open: Promise<unknown>[] = [];
    const begin = performance.now();
    for (let f = 0; f < frames; f++) {
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(field.status, 0, statuses, field.status.size * f, field.status.size);
      const pass = encoder.beginComputePass({ timestampWrites: stopwatch.next() });
      field.encode(pass, count);
      pass.end();
      watch.forEach((jelly, w) => field.copy(encoder, jelly, history, field.stateSize * (f * watch.length + w)));
      device.queue.submit([encoder.finish()]);
      open.push(device.queue.onSubmittedWorkDone());
      await drain(open, 2);
    }
    await drain(open, 0);
    const wallMs = performance.now() - begin;
    const gpuMs = (await stopwatch.milliseconds()).reduce((a, b) => a + b, 0);
    await statuses.mapAsync(GPUMapMode.READ);
    const words = new Uint32Array(statuses.getMappedRange());
    let awake = 0;
    for (let i = 6; i < words.length; i += 8) awake += 1 - words[i];
    statuses.destroy();
    const tracks = await readTracks(field, history, frames, watch.length);
    field.destroy();
    const checks = watch.map((jelly, w) => ({ jelly, ...compare(positionsOf(tracks[w]), playReference(mould, starts[jelly], frames)) }));
    return checked({
      mould, count, frames, awakeShare: awake / (count * frames), gpuMs, wallMs,
      gpuRate: (workOf(field, awake) / gpuMs) * 1e3, wallRate: (workOf(field, awake) / wallMs) * 1e3, checks,
    });
  },

  /**
   * Sustained speed with `count` jellies on the table that are not allowed to sleep. With fewer than 12 substeps
   * in a dispatch the state of all jellies passes through main memory that much more often.
   */
  async speed(mould: MouldId, count: number, milliseconds = 3000, { substeps = SUBSTEPS, kicked = false } = {}) {
    const field = await fieldOf(mould, count, { substeps, maySleep: false });
    const starts = randomStarts(count, 1);
    starts.forEach(({ offset, velocity }, i) => field.place(i, offset, velocity));
    const kicks = starts.map((start, i) => (kicked ? randomKicks(start, 60, i) : []));
    // Kicks are spread over the second, so that the load is even.
    for (let i = 0; i < count; i++) kicks[i] = kicks[i].map((kick) => ({ ...kick, frame: i % 60 }));
    const stopwatch = createStopwatch(2000);
    const open: Promise<unknown>[] = [];
    let begin = 0, frames = 0;
    // The first frames are left out: the jellies still fly, and the clock of the GPU still rises.
    for (let f = -60; frames === 0 || performance.now() - begin < milliseconds; f++) {
      if (f === 0) {
        await drain(open, 0);
        begin = performance.now();
      }
      kickAll(field, kicks, (f + 60) % 60);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass({ timestampWrites: f < 0 ? undefined : stopwatch.next() });
      for (let done = 0; done < SUBSTEPS; done += substeps) field.encode(pass, count);
      pass.end();
      device.queue.submit([encoder.finish()]);
      open.push(device.queue.onSubmittedWorkDone());
      if (f >= 0) frames++;
      // As in an app, at most two frames wait on the GPU.
      await drain(open, 2);
    }
    await drain(open, 0);
    const wallMs = (performance.now() - begin) / frames;
    const gpuMs = mean(await stopwatch.milliseconds());
    field.destroy();
    const work = workOf(field, count);
    return checked({ mould, count, substeps, kicked, frames, gpuMs, wallMs, gpuRate: (work / gpuMs) * 1e3, wallRate: (work / wallMs) * 1e3 });
  },

  /** Whether a jelly comes to rest by itself when it is not allowed to sleep: its top speed, and its creep over ten seconds. */
  async settle(mould: MouldId) {
    const field = await fieldOf(mould, 1, { maySleep: false });
    field.place(0, [0.3, 0.4, -0.2]);
    const [track] = await play(field, 1, 1200, [0]);
    field.destroy();
    const speedAt = (seconds: number) => track[60 * seconds - 1].topSpeed;
    const { max } = compare([track[1199].position], [track[599].position]);
    return checked({ mould, after2s: speedAt(2), after5s: speedAt(5), after10s: speedAt(10), after20s: speedAt(20), creep10to20s: max });
  },

  /** Milliseconds from handing in one frame until its result can be read, when nothing else is waiting. */
  async roundTrip(mould: MouldId, count = 1, frames = 60) {
    const field = await fieldOf(mould, count, { maySleep: false });
    for (let i = 0; i < count; i++) field.place(i, [0, 0.02, 0]);
    const copy = device.createBuffer({ size: field.stateSize, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const times: number[] = [];
    for (let f = 0; f < frames; f++) {
      const begin = performance.now();
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      field.encode(pass, count);
      pass.end();
      field.copy(encoder, 0, copy, 0);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      times.push(performance.now() - begin);
      copy.unmap();
    }
    copy.destroy();
    field.destroy();
    times.sort((a, b) => a - b);
    return checked({ mould, count, medianMs: times[frames >> 1], p95Ms: times[Math.floor(0.95 * frames)] });
  },
};
declare global { interface Window { gpu: typeof gpu } }
window.gpu = gpu;
document.querySelector("#log")!.textContent = `${JSON.stringify(gpu.info())}\nReady. Try: await gpu.scene("wobble"), await gpu.speed("pudding", 256)`;
