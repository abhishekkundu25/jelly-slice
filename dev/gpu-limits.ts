// What this GPU can do at best, measured with small kernels. The solver is judged against these numbers.

const LANES = 32;
const repeat = (count: number, line: (i: number) => string) => Array.from({ length: count }, (_, i) => line(i)).join("\n");

export async function measureLimits(device: GPUDevice) {
  const sink = device.createBuffer({ size: 4096, usage: GPUBufferUsage.STORAGE });

  /** Runs a kernel for about 15 ms at a time and returns how many workgroups it finishes per second. */
  async function rate(code: string, extra: GPUBuffer[] = []): Promise<number> {
    const pipeline = await device.createComputePipelineAsync({ layout: "auto", compute: { module: device.createShaderModule({ code }) } });
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0), entries: [sink, ...extra].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const queries = device.createQuerySet({ type: "timestamp", count: 2 });
    const resolved = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const copy = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const time = async (groups: number) => {
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass({ timestampWrites: { querySet: queries, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindings);
      pass.dispatchWorkgroups(groups);
      pass.end();
      encoder.resolveQuerySet(queries, 0, 2, resolved, 0);
      encoder.copyBufferToBuffer(resolved, 0, copy, 0, 16);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      const [from, to] = new BigUint64Array(copy.getMappedRange());
      copy.unmap();
      return Number(to - from) / 1e9;
    };
    let groups = 96, seconds = await time(groups);
    while (seconds < 0.012 && groups < 60_000) seconds = await time((groups = Math.min(60_000, 2 * groups)));
    for (let i = 0; i < 5; i++) seconds = Math.min(seconds, await time(groups));
    for (const buffer of [resolved, copy]) buffer.destroy();
    queries.destroy();
    return groups / seconds;
  }
  const head = "@group(0) @binding(0) var<storage, read_write> sink: array<f32>;";

  /** Multiply-adds in registers alone. */
  const fma = 256 * 64 * 128 * await rate(/* wgsl */ `${head}
@compute @workgroup_size(128) fn main(@builtin(global_invocation_id) id: vec3u) {
  let a = f32(id.x & 7u) * 1e-3 + 0.5;
  ${repeat(16, (i) => `var v${i} = f32(id.x & 15u) + ${i}.0;`)}
  for (var i = 0u; i < 256u; i++) { ${repeat(64, (i) => `v${i % 16} = fma(v${i % 16}, a, v${(i + 1) % 16});`)} }
  sink[id.x & 255u] = ${repeat(16, (i) => `v${i}`).replaceAll("\n", " + ")};
}`);

  /** The same with workgroup memory in use, 400 multiply-adds and one barrier per tick, as in the solver. */
  const fmaWithMemory: Record<string, number> = {};
  for (const kilobytes of [4, 12, 24, 32]) {
    const words = 256 * kilobytes;
    fmaWithMemory[`${kilobytes} KB`] = 128 * 400 * 2 * LANES * await rate(/* wgsl */ `${head}
var<workgroup> m: array<f32, ${words}>;
@compute @workgroup_size(${2 * LANES}) fn main(@builtin(local_invocation_index) lane: u32) {
  let a = f32(lane & 7u) * 1e-3 + 0.5;
  for (var i = 0u; i < 128u; i++) {
    let b = ((lane + i * ${2 * LANES}u) * 24u) % ${words - 24}u;
    ${repeat(8, (j) => `var v${j} = m[b + ${j}u] + m[b + ${j + 8}u] * a + m[b + ${j + 16}u];`)}
    ${repeat(400, (j) => `v${j % 8} = fma(v${j % 8}, a, v${(j + 1) % 8});`)}
    ${repeat(12, (j) => `m[b + ${j}u] = v${j % 8};`)}
    workgroupBarrier();
  }
  if (m[lane] == -1.0) { sink[0] = 1.0; }
}`);
  }

  /** Bytes per second read from buffers, when 96 workgroups each go through a region of their own. */
  const storage: Record<string, number> = {};
  const big = device.createBuffer({ size: 128 << 20, usage: GPUBufferUsage.STORAGE });
  for (const kilobytes of [16, 32, 64, 128, 1024]) {
    const words = 64 * kilobytes;
    storage[`96 x ${kilobytes} KB`] = 2048 * 32 * 64 * await rate(/* wgsl */ `${head}
@group(0) @binding(1) var<storage, read> m: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) group: vec3u) {
  let base = (group.x % 96u) * ${words}u;
  var k = lane;
  var sum = vec4f(0);
  for (var i = 0u; i < 2048u; i++) {
    sum += m[base + k % ${words}u] + m[base + (k + ${words / 2}u) % ${words}u];
    k += 64u + (i & 1u) * ${words / 4 + 64}u;
  }
  if (sum.x == -1.0) { sink[0] = sum.y + sum.z + sum.w; }
}`, [big]);
  }
  big.destroy();

  /** Nodes of 12 bytes per second that a subgroup reads from workgroup memory, by how far apart they lie. */
  const gather: Record<string, number> = {};
  for (const [name, place] of Object.entries({
    neighbours: (lane: number, read: number) => 37 * read + lane, scattered: () => Math.floor(Math.random() * 1024),
  })) {
    const table = device.createBuffer({ size: 4 * 16 * LANES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(table, 0, Uint32Array.from({ length: 16 * LANES }, (_, i) => place(i % LANES, Math.floor(i / LANES)) % 1024));
    gather[name] = 256 * 16 * LANES * await rate(/* wgsl */ `${head}
@group(0) @binding(1) var<storage, read> table: array<u32>;
var<workgroup> m: array<array<f32, 3>, 1024>;
@compute @workgroup_size(${LANES}) fn main(@builtin(local_invocation_index) lane: u32) {
  ${repeat(16, (i) => `let k${i} = table[${LANES * i}u + lane];`)}
  var sum = vec3f(0);
  for (var i = 0u; i < 256u; i++) {
    let q = i * 32u;
    ${repeat(16, (i) => `{ let v = m[(k${i} + q) & 1023u]; sum += vec3f(v[0], v[1], v[2]); }`)}
    workgroupBarrier();
  }
  if (sum.x == -1.0) { sink[0] = sum.y + sum.z; m[lane][0] = 1.0; }
}`, [table]);
    table.destroy();
  }
  sink.destroy();
  return { fma, fmaWithMemory, storage, gather };
}
