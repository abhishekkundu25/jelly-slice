// Turns the programs of a kernel into a sweep over the cells of a pool.
import { type Counts, NONE, plusCounts, program, type Program } from "./graph.ts";
import { type CellFacts, constantNames, constantsOf, IMPULSE, type Lean, type Matter, SHIFT } from "./lean.ts";
import { shader } from "./sources.ts";

export type Precision = "f32" | "f64";
export type Numbers = Float32Array | Float64Array;
export const numbers = (precision: Precision, length: number): Numbers => (precision === "f32" ? new Float32Array(length) : new Float64Array(length));

/** Everything a sweep reads and writes, for all cells of a pool. */
export interface Field {
  /** Way from rest at the start of the substep, in units of four cells. */
  readonly place: Numbers;
  /** The way made since, in units smaller by `shiftUnit`. */
  readonly shift: Numbers;
  /** Inverse masses, divided by `impulseUnit`, and by `shiftUnit` in the other direction. */
  readonly inverse: Numbers;
  readonly cells: Uint32Array;
  /** 1 where a cell does not follow the one before it in a run along x. One more entry at the end, which is 1. */
  readonly opens: Uint8Array;
  /** Added to the number of the substep to get the phase of a cell. */
  readonly offsets: Uint8Array;
  readonly constants: Numbers;
  readonly state: Numbers;
}

export interface Kernel {
  readonly name: string;
  readonly constantCount: number;
  readonly stateCount: number;
  readonly period: number;
  /** Of the cell at this place of the lattice. */
  offset(i: number, j: number, k: number): number;
  constants(matter: Matter, cell: CellFacts, dt: number, scale: number): readonly number[];
  readonly shiftUnit: number;
  readonly impulseUnit: number;
  sweep(field: Field, first: number, end: number, turn: number): void;
  /** Mean work per cell of a shape in which this share of the cells opens a run, as this share of the cells is calm. */
  cost(openShare: number, calmShare?: number): Cost;
  /** Cell-substeps since the start, and how many of them were calm. */
  readonly tally: { all: number; calm: number };
}
export interface Cost {
  readonly counts: Counts;
  /** Bytes per cell-substep. Node data as three words per node, without padding. */
  readonly placeRead: number;
  readonly shiftRead: number;
  readonly shiftWritten: number;
  readonly stateRead: number;
  readonly stateWritten: number;
  /** Constants, inverse masses and node numbers of 16 bits. */
  readonly tableRead: number;
}

const AXES = ["x", "y", "z"] as const;
const get = (to: string, from: string, node: string) => AXES.map((a, k) => `${to}${a} = ${from}[${node} + ${k}];`).join(" ");
const put = (from: string, to: string, node: string) => AXES.map((a, k) => `${to}[${node} + ${k}] = ${from}${a};`).join(" ");
const four = (line: (k: number) => string) => [0, 1, 2, 3].map(line).join("\n");
const vectors = (names: readonly string[]) => names.flatMap((n) => AXES.map((a) => n + a));
const faces = (...names: string[]) => names.flatMap((n) => [0, 1, 2, 3].map((k) => n + k));

type Sweep = (field: Field, first: number, end: number, turn: number, f: (x: number) => number, h: (x: number) => number, tally: Kernel["tally"]) => void;

function compile(body: string): Sweep {
  return new Function("field", "first", "end", "turn", "f", "h", "tally", `
    const { place, shift, inverse, cells, opens, offsets, constants, state } = field;
    ${body}`) as Sweep;
}

function loop(names: readonly string[], constantNames: readonly string[], stateNames: readonly string[], open: string, solve: readonly Program[], precision: Precision, calm: readonly Program[] = [], screen = ""): string {
  const different = [...new Set([...solve, ...calm])];
  const body = (p: Program) => `${p.js(precision)}
    ${stateNames.flatMap((name, k) => (p.writes.includes(name) ? [`state[own + ${k}] = ${name};`] : [])).join("\n")}`;
  return `
    const kinds = [${[...solve, ...calm].map((p) => different.indexOf(p)).join()}];
    let size = 1, isCalm = 0;
    tally.all += end - first;
    let ${names.join(", ")};
    let ${faces("wl", "wr", "nl", "nr").join(", ")};
    for (let cell = first; cell < end; cell++) {
      ${four((k) => `nr${k} = cells[8 * cell + ${2 * k + 1}]; wr${k} = inverse[nr${k}]; nr${k} *= 3;`)}
      ${four((k) => `${get(`pr${k}`, "place", `nr${k}`)} ${get(`sr${k}`, "shift", `nr${k}`)}`)}
      if (opens[cell]) {
        ${four((k) => `nl${k} = cells[8 * cell + ${2 * k}]; wl${k} = inverse[nl${k}]; nl${k} *= 3;`)}
        ${four((k) => `${get(`pl${k}`, "place", `nl${k}`)} ${get(`sl${k}`, "shift", `nl${k}`)}`)}
        ${open}
      }
      const at = ${constantNames.length} * cell, own = ${stateNames.length} * cell;
      const ${constantNames.map((name, k) => `${name} = constants[at + ${k}]`).join(", ")};
      ${stateNames.length ? `let ${stateNames.map((name, k) => `${name} = state[own + ${k}]`).join(", ")};` : ""}
      ${screen}
      switch (kinds[(turn + offsets[cell]) % ${solve.length} + isCalm * ${solve.length}]) {
        ${different.map((p, k) => `case ${k}: { ${body(p)} break; }`).join("\n")}
      }
      ${four((k) => put(`sl${k}`, "shift", `nl${k}`))}
      if (opens[cell + 1] || cell + 1 === end) { ${four((k) => put(`sr${k}`, "shift", `nr${k}`))} }
      ${four((k) => `nl${k} = nr${k}; wl${k} = wr${k}; ${AXES.map((a) => `sl${k}${a} = sr${k}${a};`).join(" ")}`)}
    }`;
}

export function leanKernel(name: string, { choice, open, period, solve, calm, screen, state }: Lean, precision: Precision = "f32"): Kernel {
  const names = [...vectors([...faces("pl", "pr", "sl", "sr"), "m0", "m1", "m2", "m3"])];
  const constants = constantNames(choice);
  const test = screen ? `{ ${screen.js(precision)} } isCalm = size < ${choice.calmBelow} ? 1 : 0; tally.calm += isCalm;` : "";
  const sweep = compile(loop(names, constants, state, open.js(precision), solve, precision, calm, test));
  const tally = { all: 0, calm: 0 };
  return {
    name, period, offset: choice.offset, shiftUnit: SHIFT, impulseUnit: IMPULSE, tally,
    constantCount: constants.length, stateCount: state.length,
    constants: (matter, cell, dt, scale) => { const c = constantsOf(matter, cell, dt, scale, choice); return constants.map((k) => c[k]); },
    sweep: (field, first, end, turn) => sweep(field, first, end, turn, Math.fround, HALF, tally),
    cost(openShare, calmShare = 0) {
      let counts = NONE, read = 0, written = 0;
      for (const [programs, share] of [[solve, 1 - calmShare], [calm, calmShare]] as const) {
        for (const p of programs) {
          counts = plusCounts(counts, p.counts, share / period);
          read += (4 * share * p.reads.filter((n) => state.includes(n)).length) / period;
          written += (4 * share * p.writes.filter((n) => state.includes(n)).length) / period;
        }
      }
      // The test of a calm cell shares its work with the hourglass terms, up to 12 instructions and the comparison.
      if (screen) counts = plusCounts(counts, { ...NONE, ...(choice.halves.includes("fold") ? { half: 13, halfFused: 11 } : { mul: 1, fma: 11, pick: 1 }) });
      counts = plusCounts(counts, open.counts, openShare);
      const nodes = 4 * 12 * (1 + openShare);
      return {
        counts, placeRead: nodes, shiftRead: nodes, shiftWritten: nodes, stateRead: read, stateWritten: written,
        tableRead: 4 * constants.length + (4 * 4 + 4 * 2) * (1 + openShare),
      };
    },
  };
}

const SHADER = ["shear", "bulk", "slow", "viscous", "push", "press", "bendX", "bendY"] as const;
/** The kernel of `src/gpu/shader.ts`, which fetches and stores all eight nodes for every cell. */
export function shaderKernel(name: string, precision: Precision = "f32"): Kernel {
  const p = program(shader);
  const state = ["k0", "k1", "k2", "k3", "k4", "k5"];
  const sweep = compile(loop(vectors(faces("pl", "pr", "sl", "sr")), SHADER, state, "", [p], precision));
  return {
    name, period: 1, offset: () => 0, shiftUnit: 1, impulseUnit: 1, tally: NOBODY, constantCount: SHADER.length, stateCount: 6,
    constants({ shear, bulk, viscosity, slow }, { volume, drag, mobility }, dt, scale) {
      const load = dt * dt * volume * scale * scale, viscous = (2 * viscosity) / dt + ((2 * shear) / dt) * drag;
      const den = 1 + load * mobility * (2 * shear + viscous + 2 * slow);
      return [shear, bulk, slow, viscous, -load / den, (load * mobility * bulk) / den, 4 * load, 4 * load * mobility * (shear + viscous)];
    },
    // Every cell opens a run of one.
    sweep: (field, first, end) => sweep({ ...field, opens: ALL }, first, end, 0, Math.fround, HALF, NOBODY),
    cost: () => ({ counts: p.counts, placeRead: 96, shiftRead: 96, shiftWritten: 96, stateRead: 24, stateWritten: 24, tableRead: 4 * 7 + 32 + 16 }),
  };
}
const NOBODY = { all: 0, calm: 0 };
/** WGSL allows an implementation to replace the smallest numbers by zero, so the tests assume that it does. */
const HALF = (x: number): number => { const y = Math.f16round(x); return y < 2 ** -14 && y > -(2 ** -14) ? 0 : y; };
const ALL = new Uint8Array(1 << 16).fill(1);
