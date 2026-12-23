// The kernel of this track. One run of cells along x hands the face between two cells from each to the next, so a cell
// only fetches its high side. See docs/research/arithmetic.md for the derivation of every step.
import {
  add, add3, div, dot, fma, fma3, half, input, input3, max, mul, neg, neg3, num, type Outputs, output3, program, type Program, rsqrt, scale3, sub, sub3, sum, type V3, type Val,
} from "./graph.ts";
import { corners, face, FOLLOW, modes, scatter } from "./sources.ts";

/**
 * Parts that can be worked out in 16 bits.
 * loss: viscous and creep stress. shear: the off-diagonal stress. press: the denominator of the pressure.
 * stress: the product F M. fold: how much the cell folds. pull: the hourglass terms. corners: from modes to nodes.
 */
export const PARTS = ["loss", "shear", "press", "stress", "fold", "pull", "corners"] as const;
export type Part = (typeof PARTS)[number];

export interface Choice {
  readonly halves: readonly Part[];
  /** Substeps between two updates of the creep strain. 1 is exact. */
  readonly creepEvery: number;
  /** Substeps between two evaluations of the viscous and creep stress. 1 is exact. */
  readonly lossEvery: number;
  /**
   * What happens to that stress in between. "skip": nothing, but each evaluation counts as many times over. "hold": the
   * last value acts on.
   */
  readonly lossBetween: "skip" | "hold";
  /** Adds the momentum that this missed, by the trapezoidal rule, to the next evaluation. */
  readonly lossCarry: boolean;
  /** Substeps between two evaluations of how much a cell folds. 1 evaluates it before use and is exact. */
  readonly foldEvery: number;
  /**
   * The moment at which the fold is measured, in substeps after the start of this one. 1 is exact. "rho" takes the
   * hourglass modes that are there anyway, which lie that many substeps ahead (1.65 for the usual jelly). "line" is 1,
   * and lets the held value follow the line through the last two evaluations to the middle of the time it is held.
   */
  readonly foldAt: number | "rho" | "line";
  /**
   * Cells whose hourglass modes at "rho" have a squared length below this do not evaluate the fold at all, and count as
   * not folded. 0 is exact.
   */
  readonly calmBelow: number;
  /** Substeps between two evaluations of the factor that weakens the loss terms at large strain. 1 is exact. */
  readonly softenEvery: number;
  /** Substeps between two pushes of the hourglass terms, each as many times stronger. 1 is exact. */
  readonly hourglassEvery: number;
  /**
   * Where the volume of a cell comes from. "strain" takes the root of det S, which is cheaper by a few operations but
   * squares the numbers first and cannot tell a cell that is inside out. "gradient" takes det F.
   */
  readonly volume: "strain" | "gradient";
  /** By how many substeps the rarer work of a cell at this place of the lattice is ahead of the others. */
  readonly offset: (i: number, j: number, k: number) => number;
}
export const EXACT: Choice = { halves: [], creepEvery: 1, lossEvery: 1, lossBetween: "hold", lossCarry: false, foldEvery: 1, foldAt: 1, calmBelow: 0, softenEvery: 1, hourglassEvery: 1, volume: "strain", offset: () => 0 };

/**
 * Shifts are stored this many times larger than places, and impulses this many times larger than for a full cell of
 * mass 1. Both cost nothing, since they disappear in constants, and keep numbers of 16 bits away from their smallest.
 */
export const SHIFT = 64, IMPULSE = 1024;

/** What a cell needs to know, worked out once per material. In units of four cells. */
const CONSTANTS = ["rho", "lam", "tauN", "q0", "q1", "b1c", "b0", "psh", "g0", "g1"] as const;
/** The same for a cell that does not fold, which needs the hourglass stiffness and not how it depends on the fold. */
const CALM = ["bend0", "warp0"] as const;
export type Constant = (typeof CONSTANTS)[number] | (typeof CALM)[number];
export const constantNames = ({ calmBelow }: Choice): readonly Constant[] => (calmBelow > 0 ? [...CONSTANTS, ...CALM] : CONSTANTS);
export interface CellFacts {
  /** As a share of a full cell. */
  readonly volume: number;
  /** Extra viscosity of nearly empty cells, `cellDrag` in the pool. */
  readonly drag: number;
  /** The sum of the inverse masses of the corners, or 4.5 times the largest if that is more. For a full cell of mass 1. */
  readonly mobility: number;
}
export interface Matter {
  readonly shear: number;
  readonly bulk: number;
  readonly viscosity: number;
  readonly slow: number;
}
export function constantsOf({ shear, bulk, viscosity, slow }: Matter, { volume, drag, mobility }: CellFacts, dt: number, scale: number, { hourglassEvery, halves }: Choice): Record<Constant, number> {
  const load = dt * dt * volume * scale * scale;
  const viscous = (2 * viscosity) / dt + ((2 * shear) / dt) * drag;
  const den = 1 + load * mobility * (2 * shear + viscous + 2 * slow);
  const push = (-IMPULSE * load) / den, press = (load * mobility * bulk) / den;
  const bend = IMPULSE * 4 * load * shear * hourglassEvery;
  const g0 = 1 / bend, g1 = (4 * load * mobility * (shear + viscous) * hourglassEvery) / bend;
  // The loss stress comes from the shift, in its larger units, only where that keeps 16 bits accurate.
  const unit = halves.includes("loss") ? SHIFT : 1;
  return {
    rho: (1 + viscous / shear) / SHIFT, lam: (2 * unit * slow) / viscous, tauN: (1.5 * push * viscous) / unit,
    q0: 1 / push, q1: press / push, b1c: bulk - 3 * press * shear, b0: bulk + shear, psh: push * shear,
    g0, g1, bend0: 1.5 / (g0 + 1.5 * g1), warp0: 0.05 / (g0 + 0.05 * g1),
  };
}

/** Which of the rarer work a cell does in a substep. */
interface Duty {
  readonly creep: boolean;
  readonly loss: boolean;
  readonly fold: boolean;
  readonly soften: boolean;
  readonly hourglass: boolean;
}

export function openRun(): Outputs {
  const m = modes(...face("pl"));
  return Object.assign({}, ...m.map((v, k) => output3(`m${k}`, v)));
}

/** The squared length of the hourglass modes at "rho", by which a cell counts as calm. */
export function screen(choice: Choice): Outputs {
  const rho = input("rho");
  const ml = [1, 2, 3].map((k) => input3(`m${k}`)), mr = modes(...face("pr")), sl = modes(...face("sl")), sr = modes(...face("sr"));
  return half(choice.halves.includes("fold"), () => ({ size: squares(hourglass(rho, ml, mr.slice(1), sl.slice(1), sr.slice(1))) }));
}
const squares = (H: readonly V3[]) => H.flat().reduce((s: Val | null, h) => (s ? fma(h, h, s) : mul(h, h)), null)!;

/** Hourglass modes uv, uw, vw, wp of place plus `rho` times shift, from the modes 1, 2 and 3 of both faces. */
function hourglass(rho: Val | number, ml: readonly V3[], mr: readonly V3[], sl: readonly V3[], sr: readonly V3[]): readonly V3[] {
  const yl = ml.map((m, k) => fma3(rho, sl[k], m)), yr = mr.map((m, k) => fma3(rho, sr[k], m));
  return [sub3(yr[0], yl[0]), sub3(yr[1], yl[1]), add3(yr[2], yl[2]), sub3(yr[2], yl[2])];
}

const PAIRS = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]] as const;

export function solveCell(choice: Choice, duty: Duty, calm: boolean): Outputs {
  const c = Object.fromEntries(CONSTANTS.map((name) => [name, input(name)])) as Record<(typeof CONSTANTS)[number], Val>;
  const is = (part: Part) => choice.halves.includes(part);
  const out: Outputs = {};
  const ml = [0, 1, 2, 3].map((k) => input3(`m${k}`));
  const mr = modes(...face("pr")), sl = modes(...face("sl")), sr = modes(...face("sr"));
  mr.forEach((v, k) => Object.assign(out, output3(`m${k}`, v)));

  // Gradient of the place, G, of the shift, D (SHIFT times larger), and of the position, F.
  const G0 = sub3(mr[0], ml[0]), G1 = add3(mr[1], ml[1]), G2 = add3(mr[2], ml[2]);
  const G: V3[] = [[add(G0[0], 1), G0[1], G0[2]], [G1[0], add(G1[1], 1), G1[2]], [G2[0], G2[1], add(G2[2], 1)]];
  const D = [sub3(sr[0], sl[0]), add3(sr[1], sl[1]), add3(sr[2], sl[2])];
  const F = D.map((d, k) => fma3(1 / SHIFT, d, G[k]));

  const S = PAIRS.map(([a, b]) => dot(F[a], F[b]));
  // The creep strain is stored as twice itself plus one, so that it is compared with S as it is.
  const k = PAIRS.map((_, i) => input(`k${i}`));
  const L = duty.creep || duty.loss ? S.map((s, i) => sub(s, k[i])) : [];
  if (duty.creep) L.forEach((l, i) => (out[`k${i}`] = fma(1 - (1 - FOLLOW) ** choice.creepEvery, l, k[i])));

  // The loss stress is tau X. X is S - T + lam L on the diagonal and twice that off it, where T = G'G.
  const { X, tau, trace } = half(is("loss"), () => {
    const tau = duty.soften ? div(c.tauN, max(3, sum(S[0], S[1], S[2]))) : input("tau");
    if (!duty.loss) {
      const X = choice.lossBetween === "skip" ? [] : PAIRS.map((_, i) => input(`h${i}`));
      return { X, tau, trace: X.length ? sum(X[0], X[1], X[2]) : num(0) };
    }
    let V: Val[];
    if (is("loss")) {
      const Q = F.map((f, j) => add3(f, G[j]));
      V = PAIRS.map(([a, b]) => {
        const one = dot(D[a], Q[b]);
        return a === b ? one : fma(D[b][2], Q[a][2], fma(D[b][1], Q[a][1], fma(D[b][0], Q[a][0], one)));
      });
    } else {
      V = PAIRS.map(([a, b], i) => fma(neg(G[a][2]), G[b][2], fma(neg(G[a][1]), G[b][1], fma(neg(G[a][0]), G[b][0], S[i]))));
    }
    let X = V.map((v, i) => fma(i < 3 || !is("loss") ? c.lam : mul(2, c.lam), L[i], v));
    if (choice.lossEvery > 1) {
      if (choice.lossCarry) {
        const now = X;
        X = now.map((x, i) => fma(1.5, x, neg(mul(0.5, input(`o${i}`)))));
        now.forEach((x, i) => (out[`o${i}`] = x));
      }
      if (choice.lossBetween === "skip") X = X.map((x) => mul(choice.lossEvery, x));
      else X.forEach((x, i) => (out[`h${i}`] = x));
    }
    return { X, tau, trace: sum(X[0], X[1], X[2]) };
  });
  if (choice.softenEvery > 1 && duty.soften) out.tau = tau;
  const lossOf = (i: number) => !X.length ? num(0) : half(is("loss"), () => mul(i < 3 || !is("loss") ? tau : mul(0.5, tau), X[i]));

  // The adjugate of S. Its product with F is the cofactor of F times det F, and its trace the squared size of the cofactor.
  const A = [fma(S[1], S[2], neg(mul(S[5], S[5]))), fma(S[0], S[2], neg(mul(S[4], S[4]))), fma(S[0], S[1], neg(mul(S[3], S[3])))];
  A.push(...half(is("shear"), () => [
    fma(S[4], S[5], neg(mul(S[3], S[2]))), fma(S[3], S[5], neg(mul(S[4], S[1]))), fma(S[3], S[4], neg(mul(S[5], S[0]))),
  ]));
  const b1 = fma(neg(c.q1), half(is("loss"), () => mul(tau, trace)), c.b1c);
  const against = half(is("press"), () => fma(c.q1, sum(A[0], A[1], A[2]), c.q0));
  let p: Val;
  if (choice.volume === "strain") {
    const root = rsqrt(fma(S[4], A[4], fma(S[3], A[3], mul(S[0], A[0]))));
    p = div(fma(neg(c.b0), root, b1), against);
  } else {
    const [u, v, w] = F;
    const across = [0, 1, 2].map((a) => { const b = (a + 1) % 3, d = (a + 2) % 3; return fma(v[b], w[d], neg(mul(v[d], w[b]))); });
    const J = fma(u[2], across[2], fma(u[1], across[1], mul(u[0], across[0])));
    p = div(fma(b1, J, neg(c.b0)), mul(J, against));
  }
  const M = [0, 1, 2].map((i) => add(fma(p, A[i], c.psh), lossOf(i)));
  M.push(...[3, 4, 5].map((i) => half(is("shear"), () => fma(p, A[i], lossOf(i)))));
  const rows = [[M[0], M[3], M[4]], [M[3], M[1], M[5]], [M[4], M[5], M[2]]];
  const [Pu, Pv, Pw] = half(is("stress"), () => rows.map((row) => fma3(row[2], F[2], fma3(row[1], F[1], scale3(row[0], F[0])))));

  if (!duty.hourglass) {
    half(is("corners"), () => [cornersOf3(neg3(Pu), Pv, Pw), cornersOf3(Pu, Pv, Pw)]).forEach((by, k) => scatter(out, k ? "r" : "l", by));
    return out;
  }

  // The elastic and the viscous pull of the hourglass modes together are proportional to these.
  const Y = half(is("pull"), () => hourglass(c.rho, ml.slice(1), mr.slice(1), sl.slice(1), sr.slice(1)));
  let bend = input("bend"), warp = input("warp");
  if (calm) [bend, warp] = [input("bend0"), input("warp0")];
  else if (duty.fold) {
    const { foldAt } = choice;
    [bend, warp] = half(is("fold"), () => {
      const I = [sub3(mr[1], ml[1]), sub3(mr[2], ml[2]), add3(mr[3], ml[3]), sub3(mr[3], ml[3])];
      const way = [sub3(sr[1], sl[1]), sub3(sr[2], sl[2]), add3(sr[3], sl[3]), sub3(sr[3], sl[3])];
      const folding = squares(foldAt === "rho" ? Y : I.map((v, k) => fma3((foldAt === "line" ? 1 : foldAt) / SHIFT, way[k], v)));
      let square = mul(folding, folding);
      if (foldAt === "line") {
        const ahead = (choice.foldEvery - 1) / (2 * choice.foldEvery);
        out.folded = square;
        square = max(0, fma(1 + ahead, square, neg(mul(ahead, input("folded")))));
      }
      return [1.5, 0.05].map((base) => { const stiff = fma(150, square, base); return div(stiff, fma(c.g1, stiff, c.g0)); });
    });
    if (choice.foldEvery > 1) [out.bend, out.warp] = [bend, warp];
  }
  const minus = neg(bend);
  const [low, high] = half(is("pull"), () => {
    const vw = scale3(minus, Y[2]);
    return [
      [neg3(Pu), fma3(bend, Y[0], Pv), fma3(bend, Y[1], Pw), fma3(warp, Y[3], vw)],
      [Pu, fma3(minus, Y[0], Pv), fma3(minus, Y[1], Pw), fma3(neg(warp), Y[3], vw)],
    ] as const;
  });
  half(is("corners"), () => [corners(...low), corners(...high)]).forEach((by, k) => scatter(out, k ? "r" : "l", by));
  return out;
}

/** `corners` without the fourth mode. */
function cornersOf3(a: V3, b: V3, c: V3): readonly [V3, V3, V3, V3] {
  const p = sub3(a, b), q = add3(a, b);
  return [sub3(p, c), sub3(q, c), add3(p, c), add3(q, c)];
}

export interface Lean {
  readonly choice: Choice;
  readonly open: Program;
  /** Substeps after which the work repeats. */
  readonly period: number;
  /** The program of each phase of the period, for a cell that may fold and for a calm one. */
  readonly solve: readonly Program[];
  readonly calm: readonly Program[];
  readonly screen: Program | null;
  readonly state: readonly string[];
}

export function lean(changes: Partial<Choice> = {}): Lean {
  const choice = { ...EXACT, ...changes };
  const every = [choice.creepEvery, choice.lossEvery, choice.foldEvery, choice.softenEvery, choice.hourglassEvery];
  const period = every.reduce((a, b) => (a * b) / gcd(a, b));
  const made = new Map<string, Program>();
  const build = (calm: boolean) => Array.from({ length: period }, (_, t) => {
    const duty = {
      creep: t % choice.creepEvery === 0, loss: t % choice.lossEvery === 0, fold: t % choice.foldEvery === 0,
      soften: t % choice.softenEvery === 0, hourglass: t % choice.hourglassEvery === 0,
    };
    const key = JSON.stringify([duty, calm]);
    if (!made.has(key)) made.set(key, program(() => solveCell(choice, duty, calm)));
    return made.get(key)!;
  });
  const state = ["k0", "k1", "k2", "k3", "k4", "k5", ...(choice.foldEvery > 1 ? ["bend", "warp"] : []), ...(choice.foldAt === "line" ? ["folded"] : []), ...(choice.softenEvery > 1 ? ["tau"] : []),
    ...(choice.lossEvery > 1 && choice.lossBetween !== "skip" ? PAIRS.map((_, i) => `h${i}`) : []), ...(choice.lossEvery > 1 && choice.lossCarry ? PAIRS.map((_, i) => `o${i}`) : []),
  ];
  const screened = choice.calmBelow > 0;
  return { choice, open: program(openRun), period, solve: build(false), calm: screened ? build(true) : [], screen: screened ? program(() => screen(choice)) : null, state };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
