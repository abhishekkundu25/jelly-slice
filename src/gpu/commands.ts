/** Words of a command. The last one is the jelly that it is for. */
export const COMMAND_WORDS = 8;
const COMMAND_BYTES = 4 * COMMAND_WORDS;
const ALIGNMENT = 256;

/** Collects commands for single jellies and runs them on the GPU all at once, one workgroup for each. */
export interface Commands {
  /** Two commands for one jelly run in the order in which they were added. */
  add(jelly: number, words: readonly number[]): void;
  /** Adds the work to a pass. To be submitted before the next call. */
  encode(pass: GPUComputePassEncoder): void;
  destroy(): void;
}

/** The commands are the first binding of the pipeline, and `buffers` those after it. */
export function createCommands(device: GPUDevice, pipeline: GPUComputePipeline, buffers: readonly GPUBuffer[]): Commands {
  /** No jelly occurs twice in a layer, because workgroups run in any order. */
  let layers: { jelly: number; words: readonly number[] }[][] = [];
  const depth = new Map<number, number>();
  let list: GPUBuffer | undefined;

  return {
    add(jelly, words) {
      const layer = depth.get(jelly) ?? 0;
      (layers[layer] ??= []).push({ jelly, words });
      depth.set(jelly, layer + 1);
    },
    encode(pass) {
      if (layers.length === 0) return;
      const sizes = layers.map((layer) => Math.ceil((COMMAND_BYTES * layer.length) / ALIGNMENT) * ALIGNMENT);
      const data = new ArrayBuffer(sizes.reduce((a, b) => a + b));
      if (!list || list.size < data.byteLength) {
        list?.destroy();
        list = device.createBuffer({ size: 2 * data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      }
      pass.setPipeline(pipeline);
      let at = 0;
      layers.forEach((layer, l) => {
        const floats = new Float32Array(data, at, COMMAND_WORDS * layer.length), ids = new Uint32Array(floats.buffer, at, floats.length);
        layer.forEach(({ jelly, words }, i) => {
          floats.set(words, COMMAND_WORDS * i);
          ids[COMMAND_WORDS * i + COMMAND_WORDS - 1] = jelly;
        });
        pass.setBindGroup(0, device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ buffer: list!, offset: at, size: sizes[l] }, ...buffers.map((buffer) => ({ buffer }))].map((resource, binding) => ({ binding, resource })),
        }));
        pass.dispatchWorkgroups(layer.length);
        at += sizes[l];
      });
      device.queue.writeBuffer(list, 0, data);
      layers = [];
      depth.clear();
    },
    destroy: () => list?.destroy(),
  };
}
