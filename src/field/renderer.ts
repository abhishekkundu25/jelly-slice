import type { Field } from "../gpu/field.ts";
import type { Camera } from "./camera.ts";
import type { Home } from "./layout.ts";
import { createLevels } from "./levels.ts";
import { createRoom } from "./room.ts";
import { BACK_SHADER, DRAW_WORDS, LEVEL_TRIANGLES, LEVELS, LIGHT_SHADER, PICTURE_SHADER, poseShader, SOFTEN_SHADER, VERTEX_WORDS } from "./shaders.ts";

const SAMPLES = 4;
const DEPTH = "depth32float", COLOR = "rgba16float", OPEN = "r8unorm";
/** Offsets into buffers have to be multiples of 256 bytes. */
const LIST_STEP = 64;

/** Draws all jellies of a mould straight from the buffers of its simulation. */
interface Model {
  readonly field: Field;
  readonly homes: GPUBuffer;
  readonly indices: GPUBuffer;
  readonly draws: GPUBuffer;
  /** What `draws` is before the jellies are counted. */
  readonly noDraws: GPUBuffer;
  readonly poser: GPUComputePipeline;
  readonly poseBindings: GPUBindGroup;
  readonly bindings: GPUBindGroup;
  readonly listBytes: number;
}

export interface Renderer {
  /** To be called before each `pose`. */
  begin(encoder: GPUCommandEncoder): void;
  /** Adds the jellies of a mould. Room for a multiple of 64 of them. */
  add(field: Field): Promise<void>;
  /** Tells where the jellies stand, from the first slot on. */
  settle(mould: number, homes: readonly Home[]): void;
  /** Moves the first jellies of each mould into the world and chooses which to draw, and how finely. */
  pose(pass: GPUComputePassEncoder, camera: Camera, counts: readonly number[]): void;
  draw(encoder: GPUCommandEncoder, target: GPUTexture): void;
}

/** `format` is that of the textures that it draws to. */
export function createRenderer(device: GPUDevice, format: GPUTextureFormat): Renderer {
  const { VERTEX, FRAGMENT } = GPUShaderStage;
  const { STORAGE, UNIFORM, INDEX, INDIRECT, COPY_SRC, COPY_DST } = GPUBufferUsage;
  const room = createRoom(device);
  const view = device.createBuffer({ size: 128, usage: UNIFORM | COPY_DST });
  const smooth = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" });
  const tiled = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
  const models: Model[] = [];

  const viewLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: VERTEX | FRAGMENT, buffer: {} }] });
  const texture = (binding: number, viewDimension: GPUTextureViewDimension = "2d") => ({ binding, visibility: FRAGMENT, texture: { viewDimension } });
  const pictureLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: VERTEX | FRAGMENT, buffer: {} }, texture(1), texture(2), texture(3), texture(4), texture(5, "cube"),
    { binding: 6, visibility: FRAGMENT, sampler: {} }, { binding: 7, visibility: FRAGMENT, sampler: {} },
  ] });
  const stored = (binding: number, hasDynamicOffset = false) => ({ binding, visibility: VERTEX, buffer: { type: "read-only-storage", hasDynamicOffset } as const });
  const modelLayout = device.createBindGroupLayout({ entries: [stored(0), stored(1), stored(2, true), stored(3), { binding: 4, visibility: VERTEX, buffer: {} }] });
  const softenLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: FRAGMENT, buffer: {} }, texture(1), { binding: 2, visibility: FRAGMENT, sampler: {} }] });
  const viewBindings = device.createBindGroup({ layout: viewLayout, entries: [{ binding: 0, resource: { buffer: view } }] });

  const pipelineOf = (
    bindGroupLayouts: GPUBindGroupLayout[], code: string, name: string, targets: GPUColorTargetState[],
    { primitive, depthStencil, count = 1 }: { primitive?: GPUPrimitiveState; depthStencil?: GPUDepthStencilState; count?: number },
  ) => {
    const module = device.createShaderModule({ code });
    return device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts }), primitive, depthStencil, multisample: { count },
      vertex: { module, entryPoint: `${name}Vertex` }, fragment: { module, entryPoint: `${name}Fragment`, targets },
    });
  };
  const depthTest: GPUDepthStencilState = { format: DEPTH, depthWriteEnabled: true, depthCompare: "less" };
  const backs = pipelineOf([viewLayout, modelLayout], BACK_SHADER, "back", [{ format: COLOR }], { primitive: { cullMode: "front" }, depthStencil: depthTest });
  const one = { srcFactor: "one", dstFactor: "one" } as const;
  const lightTargets: GPUColorTargetState[] = [
    { format: COLOR, blend: { color: one, alpha: { ...one, operation: "max" } } },
    { format: OPEN, blend: { color: { srcFactor: "zero", dstFactor: "src" }, alpha: one } },
  ];
  const [shadows, beams, shades] = ["shadow", "beam", "shade"].map((name) =>
    pipelineOf([viewLayout, modelLayout], LIGHT_SHADER, name, lightTargets, name === "shade" ? { primitive: { topology: "triangle-strip" } } : {}));
  const jellies = pipelineOf([pictureLayout, modelLayout], PICTURE_SHADER, "jelly", [{ format }], { primitive: { cullMode: "back" }, depthStencil: depthTest, count: SAMPLES });
  const table = pipelineOf([pictureLayout], PICTURE_SHADER, "table", [{ format }], { depthStencil: { ...depthTest, depthWriteEnabled: false, depthCompare: "less-equal" }, count: SAMPLES });

  const softener = pipelineOf([softenLayout], SOFTEN_SHADER, "soften", [{ format: COLOR }], {});

  const filled = (data: ArrayBufferView<ArrayBuffer>, usage: number) => {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | COPY_DST });
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };

  let targets: ReturnType<typeof createTargets> | undefined;
  const createTargets = (width: number, height: number) => {
    const { RENDER_ATTACHMENT, TEXTURE_BINDING } = GPUTextureUsage;
    const half = [Math.ceil(width / 2), Math.ceil(height / 2)];
    const make = (size: number[], format: GPUTextureFormat, usage: number, sampleCount = 1) => device.createTexture({ size, format, usage: usage | RENDER_ATTACHMENT, sampleCount });
    const textures = {
      back: make(half, COLOR, TEXTURE_BINDING), backDepth: make(half, DEPTH, 0), hardLight: make(half, COLOR, TEXTURE_BINDING), light: make(half, COLOR, TEXTURE_BINDING), open: make(half, OPEN, TEXTURE_BINDING),
      samples: make([width, height], format, 0, SAMPLES), depth: make([width, height], DEPTH, 0, SAMPLES),
    };
    const views = Object.fromEntries(Object.entries(textures).map(([name, texture]) => [name, texture.createView()])) as Record<keyof typeof textures, GPUTextureView>;
    const resources = [{ buffer: view }, views.back, views.light, views.open, room.stone, room.cube, smooth, tiled];
    const bind = (layout: GPUBindGroupLayout, resources: GPUBindingResource[]) => device.createBindGroup({ layout, entries: resources.map((resource, binding) => ({ binding, resource })) });
    const bindings = bind(pictureLayout, resources), softenBindings = bind(softenLayout, [{ buffer: view }, views.hardLight, smooth]);
    return { width, height, views, bindings, softenBindings, destroy: () => Object.values(textures).forEach((texture) => texture.destroy()) };
  };

  /** Draws every model once at each level. The second half of the draws is for light, which is coarser. */
  const drawAll = (pass: GPURenderPassEncoder, forLight: boolean) => {
    for (const { indices, draws, bindings, listBytes } of models) {
      pass.setIndexBuffer(indices, "uint32");
      for (let level = 0; level < LEVELS; level++) {
        pass.setBindGroup(1, bindings, [level * listBytes]);
        pass.drawIndexedIndirect(draws, 4 * DRAW_WORDS * (level + (forLight ? LEVELS : 0)));
      }
    }
  };

  return {
    async add(field) {
      const { plan: { body, scale }, capacity, nodes: { rest, places, shifts }, status } = field;
      if (capacity % LIST_STEP) throw new Error(`Room for ${capacity} jellies is no multiple of ${LIST_STEP}`);
      const { shape: { surface, embedding, lattice }, nodeCount } = body;
      const { order, indices } = createLevels(surface, LEVEL_TRIANGLES);

      const words = new ArrayBuffer(4 * VERTEX_WORDS * order.length), f = new Float32Array(words), u = new Uint32Array(words);
      order.forEach((v, i) => {
        const at = VERTEX_WORDS * i, cell = 8 * embedding.cell[v];
        f.set(embedding.uvw.subarray(3 * v, 3 * v + 3), at);
        u[at + 3] = [0, 1, 2].reduce((bits, k) => bits | ((Math.round(127 * surface.restNormal[3 * v + k]) & 0xff) << (8 * k)), 0);
        for (let k = 0; k < 4; k++) u[at + 4 + k] = lattice.cells[cell + 2 * k] | (lattice.cells[cell + 2 * k + 1] << 16);
        f.set(surface.rest.subarray(3 * v, 3 * v + 3), at + 8);
      });

      // Index count, instances, first index, first vertex, first instance.
      const first = indices.map((_, level) => indices.slice(0, level).reduce((sum, { length }) => sum + length, 0));
      const args = [0, 1].flatMap((coarser) => indices.flatMap((_, l) => {
        const level = Math.min(l + coarser, LEVELS - 1);
        return [indices[level].length, 0, first[level], 0, 0];
      }));
      // The discs of shade have four corners and no indices.
      args.push(...indices.flatMap(() => [4, 0, 0, 0, 0]));

      // The node nearest to the middle of the jelly stands for it.
      const { nodeRest } = lattice;
      const fromMiddle = (n: number) => Math.hypot(nodeRest[3 * n], nodeRest[3 * n + 1] - 0.6, nodeRest[3 * n + 2]);
      let middle = 0;
      for (let n = 1; n < nodeCount; n++) if (fromMiddle(n) < fromMiddle(middle)) middle = n;

      const listBytes = 4 * capacity;
      const homes = device.createBuffer({ size: 16 * capacity, usage: STORAGE | COPY_DST });
      const nodes = device.createBuffer({ size: 16 * capacity * nodeCount, usage: STORAGE });
      const lists = device.createBuffer({ size: LEVELS * listBytes, usage: STORAGE });
      const draws = device.createBuffer({ size: 4 * args.length, usage: STORAGE | INDIRECT | COPY_DST });
      const poser = await device.createComputePipelineAsync({
        layout: "auto", compute: { module: device.createShaderModule({ code: poseShader({ nodeCount, capacity, scale, middle }) }) },
      });
      const entries = (buffers: (GPUBuffer | GPUBufferBinding)[]) => buffers.map((buffer, binding) => ({ binding, resource: buffer instanceof GPUBuffer ? { buffer } : buffer }));
      models.push({
        field, homes, draws, poser, listBytes,
        indices: filled(Uint32Array.from(indices.flatMap((level) => Array.from(level))), INDEX),
        noDraws: filled(Uint32Array.from(args), COPY_SRC),
        poseBindings: device.createBindGroup({ layout: poser.getBindGroupLayout(0), entries: entries([view, homes, status, rest, places, shifts, nodes, lists, draws]) }),
        bindings: device.createBindGroup({
          layout: modelLayout,
          entries: entries([filled(u, STORAGE), nodes, { buffer: lists, size: listBytes }, homes, filled(Uint32Array.of(nodeCount, middle, 0, 0), UNIFORM)]),
        }),
      });
    },

    settle(mould, homes) {
      device.queue.writeBuffer(models[mould].homes, 0, Float32Array.from(homes.flatMap(({ x, z, yaw, flavour }) => [x, z, yaw, flavour])));
    },

    begin(encoder) {
      for (const { noDraws, draws } of models) encoder.copyBufferToBuffer(noDraws, 0, draws, 0, draws.size);
    },

    pose(pass, camera, counts) {
      const { viewProjection, eye, forward, right, up } = camera;
      const pixel = (2 * Math.hypot(...up)) / (targets?.height ?? 1);
      device.queue.writeBuffer(view, 0, Float32Array.of(...viewProjection, ...eye, pixel, ...forward, 0, ...right, 0, ...up, 0));
      models.forEach(({ poser, poseBindings }, m) => {
        if (counts[m] === 0) return;
        pass.setPipeline(poser);
        pass.setBindGroup(0, poseBindings);
        pass.dispatchWorkgroups(counts[m]);
      });
    },

    draw(encoder, target) {
      if (targets?.width !== target.width || targets.height !== target.height) {
        targets?.destroy();
        targets = createTargets(target.width, target.height);
      }
      const { views, bindings, softenBindings } = targets;
      const cleared = (view: GPUTextureView, clearValue: GPUColor = [0, 0, 0, 0]) => ({ view, clearValue, loadOp: "clear", storeOp: "store" } as const);
      const farAway = { depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" } as const;

      const back = encoder.beginRenderPass({ colorAttachments: [cleared(views.back)], depthStencilAttachment: { view: views.backDepth, ...farAway } });
      back.setPipeline(backs);
      back.setBindGroup(0, viewBindings);
      drawAll(back, false);
      back.end();

      const light = encoder.beginRenderPass({ colorAttachments: [cleared(views.hardLight), cleared(views.open, [1, 1, 1, 1])] });
      light.setBindGroup(0, viewBindings);
      for (const pipeline of [shadows, beams]) {
        light.setPipeline(pipeline);
        drawAll(light, true);
      }
      light.setPipeline(shades);
      for (const { draws, bindings, listBytes } of models) {
        for (let level = 0; level < LEVELS; level++) {
          light.setBindGroup(1, bindings, [level * listBytes]);
          light.drawIndirect(draws, 4 * DRAW_WORDS * (2 * LEVELS + level));
        }
      }
      light.end();

      const soften = encoder.beginRenderPass({ colorAttachments: [cleared(views.light)] });
      soften.setPipeline(softener);
      soften.setBindGroup(0, softenBindings);
      soften.draw(3);
      soften.end();

      const picture = encoder.beginRenderPass({
        colorAttachments: [{ view: views.samples, resolveTarget: target.createView(), clearValue: [0, 0, 0, 1], loadOp: "clear", storeOp: "discard" }],
        depthStencilAttachment: { view: views.depth, ...farAway },
      });
      picture.setBindGroup(0, bindings);
      picture.setPipeline(jellies);
      drawAll(picture, false);
      picture.setPipeline(table);
      picture.draw(3);
      picture.end();
    },
  };
}
