import type { BodyShape, Material, Vec3 } from "../core/types.ts";
import { DEFAULT_GRAVITY, DEFAULT_MATERIAL, stiffnessOf } from "../physics/material.ts";
import { createCommands } from "./commands.ts";
import { contactTable, createPlan, patchesOf, restTable, SUBSTEP, turnTables, type Plan } from "./plan.ts";
import { kickShader, placeShader, stepShader } from "./shader.ts";

const FLOAT = 4;
const JELLY_WORDS = 8;
/** Radius of the table on which the reference keeps its jelly. */
const EDGE = 6.2;

export interface FieldOptions {
  /** Directions of the shape that may point down once it has fallen over, to step it faster then. */
  readonly lying?: readonly Vec3[];
  /** Tests every contact point all the time, to check the choice of stances. */
  readonly testsAll?: boolean;
  readonly material?: Material;
  readonly gravity?: number;
  /** Beyond this distance from its origin a jelly is pushed back. */
  readonly edge?: number;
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
  /** Puts an undeformed jelly at a place, before the next frame and any impulse in it. */
  place(jelly: number, offset: Vec3, velocity?: Vec3): void;
  /** Speeds up the nodes of one jelly around a point, before the next frame. */
  impulse(jelly: number, center: Vec3, radius: number, velocity: Vec3): void;
  /** Adds one frame for the first `count` jellies. To be submitted before the next call. */
  encode(pass: GPUComputePassEncoder, count: number): void;
  /** Eight words for each jelly, of which the seventh is 1 if it sleeps. */
  readonly status: GPUBuffer;
  /**
   * For each node its place at rest, how far away from that it was one substep ago, and the way it made since. In
   * units of `1 / plan.scale`, and without the offset of the jelly, which is in `status`.
   */
  readonly nodes: { readonly rest: GPUBuffer; readonly places: GPUBuffer; readonly shifts: GPUBuffer };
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
  { lying, testsAll = false, material = DEFAULT_MATERIAL, gravity = DEFAULT_GRAVITY, edge = EDGE, substeps = 12, maySleep = true }: FieldOptions = {},
): Promise<Field> {
  const plan = createPlan(shape, { lying, testsAll });
  const { body, scale } = plan;
  const { nodeCount } = body;
  const patches = patchesOf(plan);
  const { nodeRest, cellSize } = shape.lattice;
  const contactCount = body.contacts.length;
  const stiffness = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };
  stiffnessOf(material, stiffness);
  const [stepper, kicker, placer] = await Promise.all([stepShader(plan, patches, edge), kickShader(plan), placeShader(plan)].map((code) => pipelineOf(device, code)));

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
  const shared = [filled(params, UNIFORM), filled(turns, STORAGE), filled(contactTable(plan), STORAGE), rest, filled(patches.table, STORAGE)];
  const own = [places, shifts, creep, grips, still, jellies];
  const stanceTable = filled(stances, UNIFORM);
  const stepBindings = bind(device, stepper, [...shared, ...own, stanceTable]);

  const starts = createCommands(device, placer, [places, shifts, still, creep, grips, jellies]);
  const kicks = createCommands(device, kicker, [rest, places, shifts, jellies]);
  const sizeOf = (buffers: readonly GPUBuffer[]) => buffers.reduce((sum, buffer) => sum + buffer.size, 0);

  return {
    plan, capacity, status: jellies, nodes: { rest, places, shifts },
    memory: { each: sizeOf(own) / capacity, shared: sizeOf(shared) },
    stateSize: FLOAT * (7 * nodeCount + JELLY_WORDS),
    place(jelly, offset, velocity = [0, 0, 0]) {
      starts.add(jelly, [...offset.map((x) => x * scale), 0, ...velocity.map((v) => v * SUBSTEP * scale)]);
    },
    impulse(jelly, center, radius, velocity) {
      kicks.add(jelly, [...center.map((x) => x * scale), Math.max(radius, 1.2 * cellSize) * scale, ...velocity.map((v) => v * SUBSTEP * scale)]);
    },
    encode(pass, count) {
      starts.encode(pass);
      kicks.encode(pass);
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
    destroy: () => [...shared, ...own, stanceTable, starts, kicks].forEach((thing) => thing.destroy()),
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
