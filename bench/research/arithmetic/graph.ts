// Straight-line programs as data. A kernel is written once with the functions below. From that one graph come the
// JavaScript that runs it, the WGSL that a port would use, and the operation counts, so that a count can never
// drift away from what was tested.

declare global {
  interface Math {
    /** In the language since ES2025, which the settings of this repository do not know yet. */
    f16round(x: number): number;
  }
}

type Kind = "input" | "const" | "add" | "mul" | "fma" | "div" | "rsqrt" | "max" | "min" | "less";

interface Node {
  readonly kind: Kind;
  readonly args: readonly Val[];
  readonly name: string;
  readonly value: number;
  /** Worked out in 16 bits. Operands are rounded to 16 bits first, and results are widened where 32 bits are needed. */
  readonly half: boolean;
}

/** A node or its negative. Changing a sign costs nothing: it is a modifier of the operand on every GPU and in WGSL text. */
export interface Val {
  readonly id: number;
  readonly neg: boolean;
}
export type V3 = readonly [Val, Val, Val];

export interface Counts {
  add: number;
  mul: number;
  fma: number;
  div: number;
  rsqrt: number;
  /** Maximum, minimum and comparison. */
  pick: number;
  /** Instructions in 16 bits of any kind, which the others do not include, and how many of them are fused. */
  half: number;
  halfFused: number;
}

let nodes: Node[] = [];
let known = new Map<string, Val>();
/** Whether an expression written twice is computed once. Turned off to count a source as it is written. */
let share = true;
let halving = false;

/** Everything that `write` computes is computed in 16 bits, if `when` holds. */
export function half<T>(when: boolean, write: () => T): T {
  const before = halving;
  halving = when || before;
  const made = write();
  halving = before;
  return made;
}

const plus = (id: number): Val => ({ id, neg: false });
export const neg = (a: Val): Val => ({ id: a.id, neg: !a.neg });
const abs = (a: Val): Val => plus(a.id);
const tag = (a: Val) => (a.neg ? "-" : "") + a.id;

function make(kind: Kind, args: readonly Val[], name = "", value = 0): Val {
  const isHalf = halving && kind !== "input" && kind !== "const";
  const key = `${kind} ${args.map(tag).join()} ${name} ${value} ${isHalf}`;
  const old = known.get(key);
  if (old && (share || kind === "input" || kind === "const")) return old;
  nodes.push({ kind, args, name, value, half: isHalf });
  const made = plus(nodes.length - 1);
  known.set(key, made);
  return made;
}

export const input = (name: string): Val => make("input", [], name);
export const num = (value: number): Val => (value < 0 ? neg(make("const", [], "", -value)) : make("const", [], "", value));
const lit = (a: Val | number): Val => (typeof a === "number" ? num(a) : a);
const constant = (a: Val): number | undefined => (nodes[a.id].kind === "const" ? (a.neg ? -1 : 1) * nodes[a.id].value : undefined);

const ordered = (a: Val, b: Val): [Val, Val] => (share && b.id < a.id ? [b, a] : [a, b]);

export function add(a: Val | number, b: Val | number): Val {
  const p = lit(a), q = lit(b);
  if (constant(p) === 0) return q;
  if (constant(q) === 0) return p;
  if (p.neg && q.neg) return neg(make("add", ordered(abs(p), abs(q))));
  return make("add", ordered(p, q));
}
export const sub = (a: Val | number, b: Val | number): Val => add(a, neg(lit(b)));
export function mul(a: Val | number, b: Val | number): Val {
  const p = lit(a), q = lit(b);
  for (const [one, other] of [[p, q], [q, p]]) {
    if (constant(one) === 1) return other;
    if (constant(one) === -1) return neg(other);
    if (constant(one) === 0) return num(0);
  }
  const made = make("mul", ordered(abs(p), abs(q)));
  return p.neg === q.neg ? made : neg(made);
}
/** a b + c, rounded once. */
export function fma(a: Val | number, b: Val | number, c: Val | number): Val {
  const [p, q, r] = [lit(a), lit(b), lit(c)];
  if (constant(r) === 0) return mul(p, q);
  if (constant(p) === 1) return add(q, r);
  if (constant(q) === 1) return add(p, r);
  if (constant(p) === 0 || constant(q) === 0) return r;
  return make("fma", [{ id: p.id, neg: p.neg !== q.neg }, abs(q), r]);
}
export const div = (a: Val | number, b: Val | number): Val => make("div", [lit(a), lit(b)]);
/** 1 / sqrt(a) */
export const rsqrt = (a: Val): Val => make("rsqrt", [a]);
export const max = (a: Val | number, b: Val | number): Val => make("max", [lit(a), lit(b)]);

export const sum = (...a: readonly Val[]): Val => a.reduce((s, x) => add(s, x));
export const input3 = (name: string): V3 => [input(`${name}x`), input(`${name}y`), input(`${name}z`)];
export const map3 = (f: (k: 0 | 1 | 2) => Val): V3 => [f(0), f(1), f(2)];
export const add3 = (a: V3, b: V3): V3 => map3((k) => add(a[k], b[k]));
export const sub3 = (a: V3, b: V3): V3 => map3((k) => sub(a[k], b[k]));
export const neg3 = (a: V3): V3 => map3((k) => neg(a[k]));
export const scale3 = (s: Val | number, a: V3): V3 => map3((k) => mul(s, a[k]));
/** s a + b */
export const fma3 = (s: Val | number, a: V3, b: V3): V3 => map3((k) => fma(s, a[k], b[k]));
export const dot = (a: V3, b: V3): Val => fma(a[2], b[2], fma(a[1], b[1], mul(a[0], b[0])));
export const cross = (a: V3, b: V3): V3 => map3((k) => {
  const p = ((k + 1) % 3) as 0 | 1 | 2, q = ((k + 2) % 3) as 0 | 1 | 2;
  return fma(a[p], b[q], neg(mul(a[q], b[p])));
});

/** The outputs of a program, by the name of the variable that they go to. */
export type Outputs = Record<string, Val>;
export const output3 = (name: string, v: V3): Outputs => ({ [`${name}x`]: v[0], [`${name}y`]: v[1], [`${name}z`]: v[2] });

export interface Program {
  readonly counts: Counts;
  /** Names of the inputs that matter and of the outputs. */
  readonly reads: readonly string[];
  readonly writes: readonly string[];
  /** Statements in JavaScript that read the inputs and assign the outputs, which are variables of the caller. */
  js(precision: "f32" | "f64"): string;
  wgsl(): string;
}

export interface Options {
  readonly share?: boolean;
  /** Joins every multiplication whose only use is an addition with that addition, as a GPU compiler does. */
  readonly fuse?: boolean;
}

export function program(write: () => Outputs, { share: sharing = true, fuse = true }: Options = {}): Program {
  nodes = [];
  known = new Map();
  share = sharing;
  halving = false;
  const outputs = write();
  const all = [...nodes];
  if (fuse) fuseSums(all, outputs);
  const live = reach(all, outputs);
  const counts: Counts = { add: 0, mul: 0, fma: 0, div: 0, rsqrt: 0, pick: 0, half: 0, halfFused: 0 };
  live.forEach((is, id) => {
    const { kind, half } = all[id];
    if (!is || kind === "input" || kind === "const") return;
    if (half) {
      counts.half++;
      if (kind === "fma") counts.halfFused++;
      return;
    }
    if (kind === "max" || kind === "min" || kind === "less") counts.pick++;
    else counts[kind]++;
  });
  return {
    counts,
    reads: all.filter((node, id) => live[id] && node.kind === "input").map((node) => node.name),
    writes: Object.keys(outputs),
    js: (precision) => print(all, live, outputs, precision === "f32" ? JS32 : JS64),
    wgsl: () => print(all, live, outputs, WGSL),
  };
}

function reach(all: readonly Node[], outputs: Outputs): boolean[] {
  const live = all.map(() => false);
  const visit = (id: number): void => {
    if (live[id]) return;
    live[id] = true;
    for (const arg of all[id].args) visit(arg.id);
  };
  for (const { id } of Object.values(outputs)) visit(id);
  return live;
}

function fuseSums(all: Node[], outputs: Outputs): void {
  const live = reach(all, outputs);
  const uses = all.map(() => 0);
  all.forEach((node, id) => live[id] && node.args.forEach((arg) => uses[arg.id]++));
  for (const { id } of Object.values(outputs)) uses[id]++;
  all.forEach((node, id) => {
    if (!live[id] || node.kind !== "add") return;
    const at = node.args.findIndex((arg) => all[arg.id].kind === "mul" && all[arg.id].half === node.half && uses[arg.id] === 1);
    if (at < 0) return;
    const product = node.args[at], [a, b] = all[product.id].args;
    all[id] = { ...node, kind: "fma", args: [{ id: a.id, neg: product.neg }, b, node.args[1 - at]] };
  });
}

interface Language {
  readonly declare: string;
  constant(value: number, half: boolean): string;
  op(kind: Kind, a: readonly string[], half: boolean): string;
  /** A named value of one width where the other is needed. */
  convert(name: string, toHalf: boolean): string;
}
const JS64: Language = {
  declare: "const",
  constant: (value) => String(value),
  convert: (name) => name,
  op: (kind, [a, b, c]) => {
    switch (kind) {
      case "add": return `${a} + ${b}`;
      case "mul": return `${a} * ${b}`;
      case "fma": return `${a} * ${b} + ${c}`;
      case "div": return `${a} / ${b}`;
      case "rsqrt": return `1 / Math.sqrt(${a})`;
      case "max": return `Math.max(${a}, ${b})`;
      case "min": return `Math.min(${a}, ${b})`;
      default: throw new Error(kind);
    }
  },
};
// A product of two singles is exact in double precision, so one rounding at the end is a fused operation, up to the
// rare case in which rounding to double and then to single differs from rounding once. The same holds for 16 bits.
const JS32: Language = {
  declare: "const",
  constant: (value, half) => String(half ? Math.f16round(value) : Math.fround(value)),
  convert: (name, toHalf) => (toHalf ? `h(${name})` : name),
  op: (kind, args, half) => `${half ? "h" : "f"}(${JS64.op(kind, args, half)})`,
};
const WGSL: Language = {
  declare: "let",
  constant: (value, half) => {
    const text = String(half ? Math.f16round(value) : Math.fround(value));
    return half ? `${text}h` : /[.e]/.test(text) ? text : `${text}.0`;
  },
  convert: (name, toHalf) => `${toHalf ? "f16" : "f32"}(${name})`,
  op: (kind, args, half) => {
    const [a, b] = args;
    if (kind === "fma") return `fma(${args.join(", ")})`;
    if (kind === "rsqrt") return `inverseSqrt(${a})`;
    if (kind === "max" || kind === "min") return `${kind}(${a}, ${b})`;
    return JS64.op(kind, args, half);
  },
};

function print(all: readonly Node[], live: readonly boolean[], outputs: Outputs, language: Language): string {
  const text = (v: Val, toHalf: boolean): string => {
    const { kind, name, value, half } = all[v.id];
    if (kind === "const") { const word = language.constant(value, toHalf); return v.neg ? `(-${word})` : word; }
    const plain = kind === "input" ? name : `t${v.id}`;
    const word = half === toHalf ? plain : language.convert(plain, toHalf);
    return v.neg ? `(-${word})` : word;
  };
  const lines: string[] = [];
  all.forEach(({ kind, args, half }, id) => {
    if (live[id] && kind !== "input" && kind !== "const") lines.push(`${language.declare} t${id} = ${language.op(kind, args.map((v) => text(v, half)), half)};`);
  });
  // Inputs that are also outputs must not change before every output has been read.
  const direct = Object.entries(outputs).filter(([, v]) => all[v.id].kind === "input");
  direct.forEach(([, v], i) => lines.push(`${language.declare} old${i} = ${text(v, false)};`));
  for (const [name, v] of Object.entries(outputs)) {
    const at = direct.findIndex(([other]) => other === name);
    lines.push(`${name} = ${at < 0 ? text(v, false) : `old${at}`};`);
  }
  return lines.join("\n");
}

export const NONE: Counts = { add: 0, mul: 0, fma: 0, div: 0, rsqrt: 0, pick: 0, half: 0, halfFused: 0 };
/** a + times b */
export function plusCounts(a: Counts, b: Counts, times = 1): Counts {
  return Object.fromEntries(Object.entries(a).map(([k, n]) => [k, n + times * b[k as keyof Counts]])) as unknown as Counts;
}
/** Instructions in 32 bits, each of them one. */
export const wide = (c: Counts): number => c.add + c.mul + c.fma + c.div + c.rsqrt + c.pick;
export const instructions = (c: Counts): number => wide(c) + c.half;
/** Operations in the sense of a FLOP count, where a fused one is two. */
export const flops = (c: Counts): number => c.add + c.mul + 2 * c.fma + c.div + c.rsqrt + c.half + c.halfFused;
/**
 * Cycles of one lane of an Apple GPU in the pipeline for 32 bits, with the throughputs measured in metal-benchmarks:
 * 6 for a reciprocal and one for the product with it, 8 for 1/sqrt. Work in 16 bits goes to a pipeline of its own.
 */
export const cycles = (c: Counts): number => c.add + c.mul + c.fma + c.pick + 7 * c.div + 8 * c.rsqrt;
