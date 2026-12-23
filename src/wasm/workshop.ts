import { instantiate } from "./heap.ts";

/** The functions in native/src that make new bodies. */
interface Kernel {
  readonly memory: WebAssembly.Memory;
  clear_arena(): void;
  take_arena(bytes: number): number;
  use_own_hypot(yes: number): void;
  hypot3_here(x: number, y: number, z: number): number;
  hypot2_here(x: number, y: number): number;
  /** Takes the address of an `Input` in native/src/cut/mod.rs and returns that of an `Output`, or 0. */
  cut_body(input: number): number;
  /** Takes the address of a `Shape` in native/src/body.rs and returns that of a `Derived`. */
  derive_body(shape: number): number;
  /** Takes the address of an `Input` in native/src/neck.rs and returns that of an `Output`, or 0. */
  find_neck(input: number): number;
}

type List = Float64Array | Float32Array | Uint32Array | Uint8Array;
type ListType<T> = { new (buffer: ArrayBuffer): T; readonly BYTES_PER_ELEMENT: number };

let kernel: Kernel | undefined;

/** The instance of the compiled code that cuts, with the memory it works in cleared. */
export function openWorkshop(): Kernel {
  if (!kernel) {
    kernel = instantiate() as unknown as Kernel;
    kernel.use_own_hypot(+roundsLikeMathHypot(kernel));
  }
  kernel.clear_arena();
  return kernel;
}

/**
 * Engines round `Math.hypot` in different ways. A call from compiled code costs more than the function itself, so
 * the kernel has a copy of the way of V8, for engines that do the same. Any other way differs in some of the last bits.
 */
function roundsLikeMathHypot({ hypot3_here, hypot2_here }: Kernel): boolean {
  for (let i = 1; i <= 500; i++) {
    const [x, y, z] = [Math.sqrt(i) % 1, (Math.sqrt(i) * 7) % 1, (Math.sqrt(i) * 31) % 1];
    if (hypot3_here(x, y, z) !== Math.hypot(x, y, z) || hypot2_here(x, y) !== Math.hypot(x, y)) return false;
  }
  return true;
}

/** Copies a list into the workshop and returns its address. */
export function put({ take_arena, memory }: Kernel, list: List): number {
  const at = take_arena(list.byteLength);
  new Uint8Array(memory.buffer, at, list.byteLength).set(new Uint8Array(list.buffer, list.byteOffset, list.byteLength));
  return at;
}

/** Copies a list out of the workshop. */
export function fetch<T extends List>({ memory }: Kernel, type: ListType<T>, at: number, length: number): T {
  return new type(memory.buffer.slice(at, at + length * type.BYTES_PER_ELEMENT) as ArrayBuffer);
}
