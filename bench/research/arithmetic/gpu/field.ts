import type { BodyShape, Material, Vec3 } from "../../../../src/core/types.ts";
import { DEFAULT_GRAVITY, DEFAULT_MATERIAL, stiffnessOf } from "../../../../src/physics/material.ts";
import { contactTable, createPlan, restTable, skinTable, SUBSTEP, turnTables, type Plan, type Variant } from "./plan.ts";
import { kickShader, stepShader } from "./shader.ts";

const FLOAT = 4;
const JELLY_WORDS = 8;
/** A place where no jelly is, so that a new one counts as moving. */
const FAR = 1e6;

export interface FieldOptions {
  /** Directions of the shape that may point down once it has fallen over, to step it faster then. */
  readonly lying?: readonly Vec3[];
  /** Tests every contact point all the time, to check the choice of stances. */
  readonly testsAll?: boolean;
  readonly material?: Material;
  readonly variant?: Variant;
  readonly gravity?: number;
  /** Substeps of 1/720 second in each frame. */
  readonly substeps?: number;
  /** Turned off to measure speed, because a sleeping jelly is no work. */
  readonly maySleep?: boolean;
}

/** Many jellies of one shape, each alone on its own table. */
export interface Field {
  readonly plan: Plan;
  readonly capacity: number;
  /** Bytes on the GPU for each jelly, and for what they share. */
  readonly memory: { readonly each: number; readonly shared: number };
  /** Puts an undeformed jelly at a place. */
  place(jelly: number, offset: Vec3, velocity?: Vec3): void;
  /** Speeds up the nodes of one jelly around a point, from the next frame on. */
  impulse(jelly: number, center: Vec3, radius: number, velocity: Vec3): void;
  /** Adds one frame for the first `count` jellies. */
  encode(pass: GPUComputePassEncoder, count: number): void;
  /** Eight words for each jelly, of which the seventh is 1 if it sleeps. */
  readonly status: GPUBuffer;
  /** Bytes that `copy` writes for one jelly. */
  readonly stateSize: number;
  copy(encoder: GPUCommandEncoder, jelly: number, target: GPUBuffer, at: number): void;
  /** Node positions and velocities, as in `BodyState`, from what `copy` wrote. */
  decode(data: Float32Array): JellyState;
  destroy(): void;
}

export interface JellyState {
  readonly position: Float32Array;
  readonly velocity: Float32Array;
  readonly topSpeed: number;
  readonly asleep: boolean;
}

export async function createField(
  device: GPUDevice, shape: BodyShape, capacity: number,
  { lying, testsAll = false, material = DEFAULT_MATERIAL, gravity = DEFAULT_GRAVITY, substeps = 12, maySleep = true, variant }: FieldOptions = {},
): Promise<Field> {
  const plan = createPlan(shape, { lying, testsAll, variant });
  const { body, scale } = plan;
  const { nodeCount } = body;
  const { nodeRest, cellSize } = shape.lattice;
  const contactCount = body.contacts.length;
  const stiffness = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };
  stiffnessOf(material, stiffness);
  const [stepper, kicker] = await Promise.all([pipelineOf(device, stepShader(plan)), pipelineOf(device, kickShader(plan))]);

  const { STORAGE, UNIFORM, COPY_SRC, COPY_DST } = GPUBufferUsage;
  const filled = (data: ArrayBuffer | ArrayBufferView<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const state = (words: number) => device.createBuffer({ size: FLOAT * words * capacity, usage: STORAGE | COPY_SRC | COPY_DST });
  const places = state(4 * nodeCount), shifts = state(3 * nodeCount), still = state(3 * nodeCount);
  const creep = state(6 * body.cellCount), grips = state(4 * contactCount), jellies = state(JELLY_WORDS);

  const params = new ArrayBuffer(32);
  new Float32Array(params).set([stiffness.shear, stiffness.bulk, stiffness.slow, gravity * SUBSTEP ** 2 * scale]);
  new Uint32Array(params).set([substeps, +maySleep], 4);
  const { turns, stances } = turnTables(plan, stiffness);
  const rest = filled(restTable(plan), STORAGE);
  const shared = [filled(params, UNIFORM), filled(turns, STORAGE), filled(contactTable(plan), STORAGE), rest, filled(skinTable(plan), STORAGE)];
  const own = [places, shifts, creep, grips, still, jellies];
  const stanceTable = filled(stances, UNIFORM);
  const stepBindings = bind(device, stepper, [...shared, ...own, stanceTable]);

  const atRest = Float32Array.from({ length: 6 * body.cellCount }, (_, i) => (i % 6 < 3 ? 1 : 0));
  const offTable = Float32Array.from({ length: 4 * contactCount }, (_, i) => (i % 4 === 1 ? -1 : 0));
  const write = (buffer: GPUBuffer, jelly: number, data: Float32Array<ArrayBuffer>) => device.queue.writeBuffer(buffer, jelly * data.byteLength, data);
  const sizeOf = (buffers: readonly GPUBuffer[]) => buffers.reduce((sum, buffer) => sum + buffer.size, 0);

  return {
    plan, capacity, status: jellies,
    memory: { each: sizeOf(own) / capacity, shared: sizeOf(shared) },
    stateSize: FLOAT * (7 * nodeCount + JELLY_WORDS),
    place(jelly, offset, velocity = [0, 0, 0]) {
      const shift = velocity.map((v) => v * SUBSTEP * scale);
      // The state is that of the end of a substep, so the jelly comes from one shift further back.
      write(places, jelly, Float32Array.from({ length: 4 * nodeCount }, (_, i) => -(shift[i % 4] ?? 0)));
      write(shifts, jelly, Float32Array.from({ length: 3 * nodeCount }, (_, i) => shift[i % 3]));
      write(still, jelly, new Float32Array(3 * nodeCount).fill(FAR));
      write(creep, jelly, atRest);
      write(grips, jelly, offTable);
      write(jellies, jelly, Float32Array.of(...offset.map((x) => x * scale), 0, 0, 0, 0, 0));
    },
    impulse(jelly, center, radius, velocity) {
      const kick = new ArrayBuffer(32);
      new Float32Array(kick).set([
        ...center.map((x) => x * scale), Math.max(radius, 1.2 * cellSize) * scale, ...velocity.map((v) => v * SUBSTEP * scale),
      ]);
      new Uint32Array(kick)[7] = jelly;
      const settings = filled(kick, UNIFORM);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(kicker);
      pass.setBindGroup(0, bind(device, kicker, [settings, rest, places, shifts, jellies]));
      pass.dispatchWorkgroups(1);
      pass.end();
      device.queue.submit([encoder.finish()]);
      settings.destroy();
    },
    encode(pass, count) {
      pass.setPipeline(stepper);
      pass.setBindGroup(0, stepBindings);
      pass.dispatchWorkgroups(count);
    },
    copy(encoder, jelly, target, at) {
      for (const buffer of [places, shifts, jellies]) {
        const size = buffer.size / capacity;
        encoder.copyBufferToBuffer(buffer, jelly * size, target, at, size);
        at += size;
      }
    },
    decode(data) {
      const position = new Float32Array(3 * nodeCount), velocity = new Float32Array(3 * nodeCount);
      const own = data.subarray(7 * nodeCount);
      for (let node = 0; node < nodeCount; node++) {
        for (let k = 0; k < 3; k++) {
          const shift = data[4 * nodeCount + 3 * node + k];
          velocity[3 * node + k] = shift / (scale * SUBSTEP);
          position[3 * node + k] = nodeRest[3 * node + k] + (own[k] + data[4 * node + k] + shift) / scale;
        }
      }
      return { position, velocity, topSpeed: own[3], asleep: own[6] !== 0 };
    },
    destroy: () => [...shared, ...own, stanceTable].forEach((buffer) => buffer.destroy()),
  };
}

async function pipelineOf(device: GPUDevice, code: string): Promise<GPUComputePipeline> {
  return device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }) } });
}

function bind(device: GPUDevice, pipeline: GPUComputePipeline, buffers: readonly GPUBuffer[]): GPUBindGroup {
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0), entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
  });
}
