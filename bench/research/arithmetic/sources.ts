// Two existing kernels, written out operation by operation so that they can be counted: `solveCells` of the reference,
// and the shader of `src/gpu/shader.ts` as of commit 63fc287. `check.ts` proves that the graphs compute what those do.
import {
  add, add3, cross, div, dot, fma, fma3, input, input3, map3, max, mul, neg, neg3, num, type Outputs, output3, scale3, sub, sub3, sum, type V3, type Val,
} from "./graph.ts";

const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const PAIRS = ["uu", "vv", "ww", "uv", "uw", "vw"] as const;

/** `solveCells` in bench/reference/physics/elasticity.ts, in the order of its source. Build it with `share` off. */
export function reference(): Outputs {
  const shear = input("shear"), bulk = input("bulk"), g = input("g"), dt = input("dt"), volume = input("volume");
  const delayed = input("delayed"), follow = input("follow"), evenViscous = input("evenViscous"), dragged = input("dragged");
  const w = CORNERS.map((k) => input(`w${k}`));
  const modesOf = (name: string) => {
    const F: Val[][] = [[], [], []], H: Val[][] = [[], [], [], []];
    for (const axis of ["x", "y", "z"]) {
      const at = CORNERS.map((k) => input(`${name}${k}${axis}`));
      const s = [0, 2, 4, 6].map((k) => add(at[k], at[k + 1])), d = [0, 2, 4, 6].map((k) => sub(at[k + 1], at[k]));
      F[0].push(mul(sum(...d), g));
      F[1].push(mul(sub(add(sub(s[1], s[0]), s[3]), s[2]), g));
      F[2].push(mul(sub(sub(add(s[2], s[3]), s[0]), s[1]), g));
      H[0].push(sub(add(sub(d[1], d[0]), d[3]), d[2]));
      H[1].push(sub(sub(add(d[2], d[3]), d[0]), d[1]));
      H[2].push(add(sub(sub(s[3], s[2]), s[1]), s[0]));
      H[3].push(add(sub(sub(d[3], d[2]), d[1]), d[0]));
    }
    return { F: F as unknown as V3[], H: H as unknown as V3[] };
  };
  const { F, H } = modesOf("x"), { F: G, H: I } = modesOf("p");
  const plain = (a: V3, b: V3) => add(add(mul(a[0], b[0]), mul(a[1], b[1])), mul(a[2], b[2]));
  const crossed = (a: V3, b: V3) => map3((k) => sub(mul(a[(k + 1) % 3], b[(k + 2) % 3]), mul(a[(k + 2) % 3], b[(k + 1) % 3])));
  const C = [crossed(F[1], F[2]), crossed(F[2], F[0]), crossed(F[0], F[1])];
  const det = plain(F[0], C[0]);
  const cofNorm = sum(...C.flatMap((c) => c.map((x) => mul(x, x))));
  const of = { uu: [0, 0], vv: [1, 1], ww: [2, 2], uv: [0, 1], uw: [0, 2], vw: [1, 2] } as const;
  const S = PAIRS.map((p) => plain(F[of[p][0]], F[of[p][1]]));
  const viscous = add(evenViscous, mul(dragged, input("drag")));
  const soften = div(1, max(1, div(sum(S[0], S[1], S[2]), 3)));
  const vis = mul(mul(0.5, viscous), soften), lag = mul(delayed, soften);
  const creep = PAIRS.map((_, k) => input(`c${k}`));
  const L = S.map((s, k) => sub(mul(0.5, k < 3 ? sub(s, 1) : s), creep[k]));
  const out: Outputs = Object.fromEntries(L.map((l, k) => [`c${k}`, add(creep[k], mul(l, follow))]));
  const E = S.map((s, k) => {
    const a = G[of[PAIRS[k]][0]], b = G[of[PAIRS[k]][1]];
    return add(mul(sub(sub(sub(s, mul(a[0], b[0])), mul(a[1], b[1])), mul(a[2], b[2])), vis), mul(L[k], lag));
  });
  const strain = [[E[0], E[3], E[4]], [E[3], E[1], E[5]], [E[4], E[5], E[2]]];
  const wSum = sum(...w), wMax = w.reduce((a, b) => max(a, b));
  const wide = max(wSum, mul(4.5, wMax));
  const load = mul(mul(dt, dt), volume);
  const beta = mul(mul(mul(load, wide), g), g);
  const den = add(1, mul(beta, add(add(mul(2, shear), viscous), delayed)));
  const pressure = sub(mul(bulk, sub(det, 1)), shear);
  const P = C.map((c, j) => map3((k) => {
    let p = add(mul(shear, F[j][k]), mul(pressure, c[k]));
    for (let i = 0; i < 3; i++) p = add(p, mul(F[i][k], strain[i][j]));
    return p;
  }));
  const along = P.flatMap((p, j) => p.map((x, k) => mul(x, C[j][k]))).reduce((a, b) => add(a, b));
  const relief = div(mul(mul(beta, bulk), along), add(den, mul(mul(beta, bulk), cofNorm)));
  const k = div(mul(neg(load), g), den);
  const [Pu, Pv, Pw] = P.map((p, j) => map3((i) => mul(sub(p[i], mul(relief, C[j][i])), k)));
  const q = mul(mul(mul(4, g), g), load);
  const folding = mul(mul(sum(...H.flatMap((h) => h.map((x) => mul(x, x)))), g), g);
  const unfold = mul(mul(150, folding), folding);
  const [bend, warp] = [1.5, 0.05].map((base) => {
    const stiff = add(base, unfold);
    return div(mul(neg(q), stiff), add(1, mul(mul(mul(q, wide), stiff), add(shear, viscous))));
  });
  const pull = H.map((h, j) => map3((i) => mul(j < 3 ? bend : warp, add(mul(shear, h[i]), mul(viscous, sub(h[i], I[j][i]))))));
  const [uv, uw, vw, wp] = pull;
  const lu = sub3(Pu, uw), lv = sub3(Pv, vw), lc = sub3(uv, wp), hu = add3(Pu, uw), hv = add3(Pv, vw), hc = add3(uv, wp);
  const force = [
    sub3(sub3(sub3(lc, lu), lv), Pw), sub3(sub3(sub3(lu, lv), lc), Pw), sub3(sub3(sub3(lv, lu), lc), Pw), sub3(add3(add3(lu, lv), lc), Pw),
    add3(sub3(sub3(hc, hu), hv), Pw), add3(sub3(sub3(hu, hv), hc), Pw), add3(sub3(sub3(hv, hu), hc), Pw), add3(add3(add3(hu, hv), hc), Pw),
  ];
  for (const n of CORNERS) Object.assign(out, output3(`x${n}`, map3((i) => add(input3(`x${n}`)[i], mul(w[n], force[n][i])))));
  return out;
}

type Face = readonly [V3, V3, V3, V3];
/** Sum and differences of the corners of a face, along v, w and both. */
export function modes(a: V3, b: V3, c: V3, d: V3): Face {
  const p = add3(a, b), q = sub3(b, a), r = add3(c, d), s = sub3(d, c);
  return [add3(p, r), add3(q, s), sub3(r, p), sub3(s, q)];
}
export function corners(a: V3, b: V3, c: V3, d: V3): Face {
  const p = sub3(a, b), q = add3(a, b), r = sub3(c, d), s = add3(c, d);
  return [sub3(p, r), sub3(q, s), add3(p, r), add3(q, s)];
}
/** The four nodes of the low (`l`) or high (`r`) side of a cell along u, for the field `p` (place) or `s` (shift). */
export const face = (name: string): Face => [input3(`${name}0`), input3(`${name}1`), input3(`${name}2`), input3(`${name}3`)];

/** `solveCell` of the shader. Lengths in units of four cells; positions are place plus shift. */
export function shader(): Outputs {
  const ex: V3 = [num(1), num(0), num(0)], ey: V3 = [num(0), num(1), num(0)], ez: V3 = [num(0), num(0), num(1)];
  const shear = input("shear"), bulk = input("bulk"), slow = input("slow"), viscous = input("viscous"), push = input("push"), press = input("press");
  const pl = modes(...face("pl")), pr = modes(...face("pr")), sl = modes(...face("sl")), sr = modes(...face("sr"));
  const G = [add3(sub3(pr[0], pl[0]), ex), add3(add3(pr[1], pl[1]), ey), add3(add3(pr[2], pl[2]), ez)] as const;
  const I = [sub3(pr[1], pl[1]), sub3(pr[2], pl[2]), add3(pr[3], pl[3]), sub3(pr[3], pl[3])];
  const F = [add3(G[0], sub3(sr[0], sl[0])), add3(G[1], add3(sr[1], sl[1])), add3(G[2], add3(sr[2], sl[2]))] as const;
  const H = [add3(I[0], sub3(sr[1], sl[1])), add3(I[1], sub3(sr[2], sl[2])), add3(I[2], add3(sr[3], sl[3])), add3(I[3], sub3(sr[3], sl[3]))];
  const C = [cross(F[1], F[2]), cross(F[2], F[0]), cross(F[0], F[1])];
  const det = dot(F[0], C[0]), cofactors = sum(...C.map((c) => dot(c, c)));
  const pairs = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]] as const;
  const S = pairs.map(([a, b]) => dot(F[a], F[b])), T = pairs.map(([a, b]) => dot(G[a], G[b]));
  const soften = div(1, max(1, mul(sum(S[0], S[1], S[2]), 1 / 3)));
  const vis = mul(mul(0.5, viscous), soften), lag = mul(slow, soften);
  const k = pairs.map((_, i) => input(`k${i}`));
  const L = S.map((s, i) => sub(s, k[i]));
  const out: Outputs = Object.fromEntries(L.map((l, i) => [`k${i}`, fma(l, FOLLOW, k[i])]));
  const E = S.map((s, i) => { const e = add(mul(sub(s, T[i]), vis), mul(L[i], lag)); return i < 3 ? add(e, shear) : e; });
  const pressure = sub(mul(bulk, sub(det, 1)), shear);
  const c = div(mul(push, sub(pressure, mul(mul(press, det), sum(E[0], E[1], E[2])))), add(1, mul(press, cofactors)));
  const e = E.map((x) => mul(x, push));
  const rows = [[e[0], e[3], e[4]], [e[3], e[1], e[5]], [e[4], e[5], e[2]]];
  const [Pu, Pv, Pw] = rows.map((row, j) => fma3(row[2], F[2], fma3(row[1], F[1], fma3(row[0], F[0], scale3(c, C[j])))));
  const folding = sum(...H.map((h) => dot(h, h)));
  const unfold = mul(mul(150, folding), folding);
  const [bend, warp] = [1.5, 0.05].map((base) => {
    const stiff = add(base, unfold);
    return div(neg(mul(input("bendX"), stiff)), add(1, mul(input("bendY"), stiff)));
  });
  const [uv, uw, vw, wp] = H.map((h, j) => {
    const by = j < 3 ? bend : warp;
    return sub3(scale3(mul(by, add(shear, viscous)), h), scale3(mul(by, viscous), I[j]));
  });
  scatter(out, "l", corners(neg3(Pu), sub3(Pv, uv), sub3(Pw, uw), sub3(vw, wp)));
  scatter(out, "r", corners(Pu, add3(Pv, uv), add3(Pw, uw), add3(vw, wp)));
  return out;
}

export const FOLLOW = 1 / 720 / 0.1;

export function scatter(out: Outputs, side: "l" | "r", by: Face): void {
  by.forEach((b, k) => Object.assign(out, output3(`s${side}${k}`, fma3(input(`w${side}${k}`), b, input3(`s${side}${k}`)))));
}
