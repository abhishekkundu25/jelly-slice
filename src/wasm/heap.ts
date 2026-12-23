import { MODULE } from "./module.ts";

const PAGE = 65536;
/** Every block starts on a cache line. */
const ALIGN = 64;

/** The functions of native/src/lib.rs for the skin. `Flight` and the workshop know their own. */
export interface Kernel {
  readonly memory: WebAssembly.Memory;
  readonly __heap_base: WebAssembly.Global;
  deform(
    around: number, nodeCount: number, nodePosition: number, cellSize: number, scratch: number,
    cells: number, cell: number, uvw: number, restNormal: number, count: number, position: number, normal: number,
  ): void;
}

type Block = Float64Array | Float32Array | Uint32Array | Uint8Array;
type BlockType<T> = new (buffer: ArrayBufferLike, offset: number, length: number) => T;

let compiled: WebAssembly.Module | undefined;

/** A new instance of the compiled code, with a memory of its own. */
export function instantiate(): WebAssembly.Exports {
  compiled ??= new WebAssembly.Module(Uint8Array.from(atob(MODULE), (c) => c.charCodeAt(0)));
  const env = { hypot2: Math.hypot, hypot3: Math.hypot, sin: Math.sin };
  return new WebAssembly.Instance(compiled, { env }).exports;
}

/**
 * Memory shared by TypeScript and the compiled kernel. Blocks are handed out one after another and given
 * back all at once. When the memory grows, all views on it die, so `owner` must hold every view in a
 * property of its own, where `grow` can renew it.
 */
export class Heap {
  readonly kernel: Kernel;
  private readonly owner: object;
  private top = 0;

  constructor(owner: object) {
    this.kernel = instantiate() as unknown as Kernel;
    this.owner = owner;
    this.reset();
  }

  get used(): number {
    return this.top;
  }

  /** Gives everything back, or everything from an address on. */
  reset(to = this.kernel.__heap_base.value as number): void {
    this.top = to;
  }

  /** A block of zeros. */
  take<T extends Block>(type: BlockType<T> & { readonly BYTES_PER_ELEMENT: number }, length: number): T {
    const block = this.takeAny(type, length);
    block.fill(0);
    return block;
  }

  /** Copies a list into a block of its own and returns its address. */
  put(list: Float32Array | Uint32Array): number {
    const block = this.takeAny<Block>(list.constructor as BlockType<Block> & { readonly BYTES_PER_ELEMENT: number }, list.length);
    block.set(list);
    return block.byteOffset;
  }

  /** A block with anything in it, for those who write all of it before they read it. */
  takeAny<T extends Block>(type: BlockType<T> & { readonly BYTES_PER_ELEMENT: number }, length: number): T {
    const start = Math.ceil(this.top / ALIGN) * ALIGN;
    this.top = start + length * type.BYTES_PER_ELEMENT;
    if (this.top > this.kernel.memory.buffer.byteLength) this.grow();
    return new type(this.kernel.memory.buffer, start, length);
  }

  /** The same memory, seen as another type. */
  view<T extends Block>(type: BlockType<T> & { readonly BYTES_PER_ELEMENT: number }, block: Block): T {
    return new type(block.buffer, block.byteOffset, block.byteLength / type.BYTES_PER_ELEMENT);
  }

  private grow(): void {
    const { memory } = this.kernel;
    const old = memory.buffer;
    const views = Object.entries(this.owner)
      .filter((entry): entry is [string, Block] => ArrayBuffer.isView(entry[1]) && entry[1].buffer === old)
      .map(([name, { constructor, byteOffset, length }]) => ({ name, type: constructor as BlockType<Block>, byteOffset, length }));
    memory.grow(Math.ceil((1.5 * this.top - old.byteLength) / PAGE));
    for (const { name, type, byteOffset, length } of views) {
      Object.assign(this.owner, { [name]: new type(memory.buffer, byteOffset, length) });
    }
  }
}
