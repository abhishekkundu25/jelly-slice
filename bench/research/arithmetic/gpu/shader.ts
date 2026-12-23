import {
  CELL_LANES, CELL_WORDS, CLOSES, CONTACT_LANES, CONTACT_WORDS, GROUP_WORDS, MOST_POINTS, OPENS, STAGE_SHIFT, SUBSTEP, USED, type Plan,
} from "./plan.ts";

/**
 * One workgroup steps one jelly by one frame. Its threads run in lockstep through the ticks of the schedule,
 * with a barrier after each.
 *
 * Positions are kept as the way from rest at the start of the substep, `places`, and the way made since,
 * `shift`. The first is small and the second is updated by itself, so single precision does not lose the tiny
 * motion of jelly that comes to rest. All lengths are in units of four cells.
 *
 * The shifts change with every cell and live in workgroup memory for the whole frame. The places change once
 * per substep and stay in their buffer, because workgroup memory limits how many workgroups a core takes on.
 */
export function stepShader({ body, stances, scale, variant }: Plan): string {
  const nodes = body.nodeCount, skin = body.contacts.length;
  const THREADS = CELL_LANES + CONTACT_LANES;
  const length = (x: number) => literal(x * scale);
  return /* wgsl */ `
struct Params { shear: f32, bulk: f32, slow: f32, fall: f32, substeps: u32, maySleep: u32 }
${JELLY}
struct Stance { period: u32, span: u32, cells: u32, groups: u32 }

@group(0) @binding(0) var<uniform> params: Params;
/** For each stance the turns of the cells, and then those of the contacts. */
@group(0) @binding(1) var<storage, read> tables: array<vec4u>;
@group(0) @binding(2) var<storage, read> contactTable: array<vec4f>;
@group(0) @binding(3) var<storage, read> rest: array<vec4f>;
/** The nodes around each contact point. */
@group(0) @binding(4) var<storage, read> skin: array<vec4u>;
@group(0) @binding(5) var<storage, read_write> places: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> shifts: array<array<f32, 3>>;
@group(0) @binding(7) var<storage, read_write> creeps: array<vec2f>;
/** Grip, load and anchor of each contact point. */
@group(0) @binding(8) var<storage, read_write> grips: array<vec4f>;
/** Where the nodes were when the jelly last moved. */
@group(0) @binding(9) var<storage, read_write> still: array<array<f32, 3>>;
@group(0) @binding(10) var<storage, read_write> jellies: array<Jelly>;
@group(0) @binding(11) var<uniform> stances: array<Stance, ${stances.length}>;

var<workgroup> shift: array<array<f32, 3>, ${nodes}>;
var<workgroup> gathered: array<f32, ${THREADS}>;
/** Substeps until the motion is checked again. 0 if the jelly sleeps. */
var<workgroup> pause: u32;
/** One bit for each stance that tests all contact points that may reach the table soon. */
var<workgroup> fitting: atomic<u32>;
var<workgroup> stance: Stance;

const DT = ${literal(SUBSTEP)};

// The jelly that this thread works on.
var<private> nodeBase: u32;
var<private> creepBase: u32;
var<private> gripBase: u32;
var<private> offset: vec3f;
var<private> seal: f32;
/** Substeps of the current run. */
var<private> steps: u32;
/** Where the turns of this team begin. */
var<private> table: u32;

fn square(a: vec3f) -> f32 { return dot(a, a); }

struct Face { c0: vec3f, c1: vec3f, c2: vec3f, c3: vec3f }

fn placeOf(at: u32) -> vec3f { return places[at].xyz; }
fn shiftOf(n: u32) -> vec3f { let s = shift[n]; return vec3f(s[0], s[1], s[2]); }

/** Sum and differences of the corners of a face, along v, w and both. */
fn modes(f: Face) -> Face {
  let p = f.c0 + f.c1; let q = f.c1 - f.c0;
  let r = f.c2 + f.c3; let s = f.c3 - f.c2;
  return Face(p + r, q + s, r - p, s - q);
}

fn corners(m: Face) -> Face {
  let p = m.c0 - m.c1; let q = m.c0 + m.c1;
  let r = m.c2 - m.c3; let s = m.c2 + m.c3;
  return Face(p - r, q - s, p + r, q + s);
}

fn unpack(two: vec2u) -> vec4u { return vec4u(two.x & 0xffffu, two.x >> 16u, two.y & 0xffffu, two.y >> 16u); }

fn setShift(n: u32, s: vec3f) { shift[n] = array(s.x, s.y, s.z); }
fn shiftsOf(n: vec4u) -> Face { return Face(shiftOf(n.x), shiftOf(n.y), shiftOf(n.z), shiftOf(n.w)); }
fn placesOf(n: vec4u) -> Face { return Face(placeOf(nodeBase + n.x), placeOf(nodeBase + n.y), placeOf(nodeBase + n.z), placeOf(nodeBase + n.w)); }
fn addShift(n: u32, by: vec3f) { setShift(n, shiftOf(n) + by); }
fn addFace(n: vec4u, w: vec4f, by: Face) {
  addShift(n.x, w.x * by.c0); addShift(n.y, w.y * by.c1); addShift(n.z, w.z * by.c2); addShift(n.w, w.w * by.c3);
}

/** A node starts a substep by repeating the shift of the last one, plus gravity. */
fn start(entry: u32, turn: u32) {
  if ((entry & ${USED}u) == 0u || turn - (entry >> ${STAGE_SHIFT}u) >= steps) { return; }
  let n = entry & ${USED - 1}u;
  let s = shift[n];
  let p = places[nodeBase + n];
  places[nodeBase + n] = p + vec4f(s[0], s[1], s[2], 0.0);
  shift[n][1] = s[1] - params.fall;
}

/** The face that a row hands from cell to cell: the modes of its places, and its shifts. */
var<private> keptPlaces: Face;
var<private> keptShifts: Face;
fn setFace(n: vec4u, s: Face) { setShift(n.x, s.c0); setShift(n.y, s.c1); setShift(n.z, s.c2); setShift(n.w, s.c3); }
fn moved(s: Face, w: vec4f, by: Face) -> Face {
  return Face(s.c0 + w.x * by.c0, s.c1 + w.y * by.c1, s.c2 + w.z * by.c2, s.c3 + w.w * by.c3);
}

/** The body of \`solveCells\` in elasticity.ts for one cell. */
fn solveCell(slot: u32, turn: u32) {
  let at = table + slot * ${CELL_WORDS / 4}u;
  let head = tables[at];
  let creepAt = creepBase + 3u * (head.x & ${USED - 1}u);
  if ((head.x & ${USED}u) == 0u || turn - ((head.x & ${OPENS - 1}u) >> ${STAGE_SHIFT}u) >= steps) { return; }
  let packed = tables[at + 1u];
  // Nodes at the low and the high side of the cell along x.
  let nl = vec4u(packed.x & 0xffffu, packed.y & 0xffffu, packed.z & 0xffffu, packed.w & 0xffffu);
  let nr = packed >> vec4u(16u);

  // Modes of the place (G, I) and of the shift, whose sum gives those of the position (F, H).
  let opens = (head.x & ${OPENS}u) != 0u;
${variant.keepsPlaces ? `  if (opens) { keptPlaces = modes(placesOf(nl)); }
  let pl = keptPlaces; let pr = modes(placesOf(nr));
  keptPlaces = pr;` : `  let pl = modes(placesOf(nl)); let pr = modes(placesOf(nr));`}
${variant.keepsShifts ? `  if (opens) { keptShifts = shiftsOf(nl); }
  let low = keptShifts; let high = shiftsOf(nr);
  let sl = modes(low); let sr = modes(high);` : `  let sl = modes(shiftsOf(nl)); let sr = modes(shiftsOf(nr));`}
  let Gu = pr.c0 - pl.c0 + vec3f(1, 0, 0); let Gv = pr.c1 + pl.c1 + vec3f(0, 1, 0); let Gw = pr.c2 + pl.c2 + vec3f(0, 0, 1);
  let Iuv = pr.c1 - pl.c1; let Iuw = pr.c2 - pl.c2; let Ivw = pr.c3 + pl.c3; let Iwp = pr.c3 - pl.c3;
  let Fu = Gu + (sr.c0 - sl.c0); let Fv = Gv + (sr.c1 + sl.c1); let Fw = Gw + (sr.c2 + sl.c2);
  let viscous = bitcast<f32>(head.y);
${variant.mixesBends ? `  let Duv = sr.c1 - sl.c1; let Duw = sr.c2 - sl.c2; let Dvw = sr.c3 + sl.c3; let Dwp = sr.c3 - sl.c3;
  let folding = square(Iuv + Duv) + square(Iuw + Duw) + square(Ivw + Dvw) + square(Iwp + Dwp);
  let rho = params.shear + viscous;
  let Muv = params.shear * Iuv + rho * Duv; let Muw = params.shear * Iuw + rho * Duw;
  let Mvw = params.shear * Ivw + rho * Dvw; let Mwp = params.shear * Iwp + rho * Dwp;` : `  let Huv = Iuv + (sr.c1 - sl.c1); let Huw = Iuw + (sr.c2 - sl.c2); let Hvw = Ivw + (sr.c3 + sl.c3); let Hwp = Iwp + (sr.c3 - sl.c3);`}
  let push = bitcast<f32>(head.z); let press = bitcast<f32>(head.w);

${variant.lean ? "" : `  let Cu = cross(Fv, Fw); let Cv = cross(Fw, Fu); let Cw = cross(Fu, Fv);
  let det = dot(Fu, Cu);
  let cofactors = dot(Cu, Cu) + dot(Cv, Cv) + dot(Cw, Cw);`}
  let S0 = vec3f(dot(Fu, Fu), dot(Fv, Fv), dot(Fw, Fw)); let S1 = vec3f(dot(Fu, Fv), dot(Fu, Fw), dot(Fv, Fw));
  let T0 = vec3f(dot(Gu, Gu), dot(Gv, Gv), dot(Gw, Gw)); let T1 = vec3f(dot(Gu, Gv), dot(Gu, Gw), dot(Gv, Gw));
  let soften = 1.0 / max(1.0, (S0.x + S0.y + S0.z) * ${literal(1 / 3)});
  let vis = 0.5 * viscous * soften;
  let lag = params.slow * soften;

  // The creep strain is stored as twice itself plus one, so that it is compared with S as it is.
  let k0 = creeps[creepAt]; let k1 = creeps[creepAt + 1u]; let k2 = creeps[creepAt + 2u];
  let L0 = S0 - vec3f(k0, k1.x); let L1 = S1 - vec3f(k1.y, k2);
  creeps[creepAt] = k0 + L0.xy * ${literal(SUBSTEP / 0.1)};
  creeps[creepAt + 1u] = k1 + vec2f(L0.z, L1.x) * ${literal(SUBSTEP / 0.1)};
  creeps[creepAt + 2u] = k2 + L1.yz * ${literal(SUBSTEP / 0.1)};
  let E0 = (S0 - T0) * vis + L0 * lag + params.shear; let E1 = (S1 - T1) * vis + L1 * lag;

${variant.lean ? `  // The cofactor of F is F times the adjugate of S, divided by det F, so the whole stress is F times a symmetric matrix.
  let A0 = S0.yxx * S0.zzy - S1.zyx * S1.zyx;
  let A1 = S1.yxx * S1.zzy - S1 * S0.zyx;
  let root = inverseSqrt(S0.x * A0.x + S1.x * A1.x + S1.y * A1.y);
  let c = push * (params.bulk - (params.bulk + params.shear) * root - press * (E0.x + E0.y + E0.z)) / (1.0 + press * (A0.x + A0.y + A0.z));
  let M0 = c * A0 + push * E0; let M1 = c * A1 + push * E1;
  let Pu = Fu * M0.x + Fv * M1.x + Fw * M1.y;
  let Pv = Fu * M1.x + Fv * M0.y + Fw * M1.z;
  let Pw = Fu * M1.y + Fv * M1.z + Fw * M0.z;` : `
  // The product of F E and the cofactors is det F times the trace of E, because F and its cofactors are inverse up to det F.
  let pressure = params.bulk * (det - 1.0) - params.shear;
  let c = push * (pressure - press * det * (E0.x + E0.y + E0.z)) / (1.0 + press * cofactors);
  let e0 = E0 * push; let e1 = E1 * push;
  let Pu = c * Cu + Fu * e0.x + Fv * e1.x + Fw * e1.y;
  let Pv = c * Cv + Fu * e1.x + Fv * e0.y + Fw * e1.z;
  let Pw = c * Cw + Fu * e1.y + Fv * e1.z + Fw * e0.z;`}

${variant.mixesBends ? "" : `  let folding = square(Huv) + square(Huw) + square(Hvw) + square(Hwp);`}
  let unfold = 150.0 * folding * folding;
  let stiff = vec2f(1.5, 0.05) + unfold;
  let bend = bitcast<vec2f>(tables[at + 4u].xy);
  let q = -bend.x * stiff / (1.0 + bend.y * stiff);
${variant.mixesBends ? `  let uv = q.x * Muv; let uw = q.x * Muw; let vw = q.x * Mvw; let wp = q.y * Mwp;` : `  let onH = q * (params.shear + viscous); let onI = q * viscous;
  let uv = onH.x * Huv - onI.x * Iuv; let uw = onH.x * Huw - onI.x * Iuw;
  let vw = onH.x * Hvw - onI.x * Ivw; let wp = onH.y * Hwp - onI.y * Iwp;`}

  let byLow = corners(Face(-Pu, Pv - uv, Pw - uw, vw - wp)); let byHigh = corners(Face(Pu, Pv + uv, Pw + uw, vw + wp));
${variant.keepsShifts ? `  setFace(nl, moved(low, bitcast<vec4f>(tables[at + 2u]), byLow));
  keptShifts = moved(high, bitcast<vec4f>(tables[at + 3u]), byHigh);
  if ((head.x & ${CLOSES}u) != 0u) { setFace(nr, keptShifts); }` : `  addFace(nl, bitcast<vec4f>(tables[at + 2u]), byLow);
  addFace(nr, bitcast<vec4f>(tables[at + 3u]), byHigh);`}
}

const FILM = ${length(0.05)};
const TOUCHING = ${length(1e-3)};
/** Load of a contact point that is off the table, and so has no anchor. */
const OFF = -1.0;

// The eight nodes of a group: where they are at the start of the substep, their way since, and their inverse masses.
var<private> qx: mat2x4f; var<private> qy: mat2x4f; var<private> qz: mat2x4f;
var<private> mx: mat2x4f; var<private> my: mat2x4f; var<private> mz: mat2x4f;
var<private> lighter: mat2x4f;
/** The same places at the points of the group. */
var<private> spots: array<vec3f, ${MOST_POINTS}>;

fn blend(w: mat2x4f, p: mat2x4f) -> f32 { return dot(w[0], p[0]) + dot(w[1], p[1]); }

fn weightsOf(at: vec4f) -> mat2x4f {
  let far = vec4f(1.0 - at.y, at.y, 1.0 - at.y, at.y) * vec4f(1.0 - at.z, 1.0 - at.z, at.z, at.z);
  let high = far * at.x; let low = far - high;
  return mat2x4f(vec4f(low.x, high.x, low.y, high.y), vec4f(low.z, high.z, low.w, high.w));
}

/** The body of \`solveTable\` in contacts.ts for one contact point. */
fn solvePoint(i: u32, k: u32) {
  let at = contactTable[${CONTACT_WORDS / 4}u * i];
  let known = contactTable[${CONTACT_WORDS / 4}u * i + 1u].xy;
  let was = grips[gripBase + i];
  let far = vec4f(1.0 - at.y, at.y, 1.0 - at.y, at.y) * vec4f(1.0 - at.z, 1.0 - at.z, at.z, at.z);
  let high = far * at.x; let low = far - high;
  let w = mat2x4f(vec4f(low.x, high.x, low.y, high.y), vec4f(low.z, high.z, low.w, high.w));
  let before = at.w + offset.y + ${variant.blendsPlaces ? "spots[k].y" : "blend(w, qy)"};
  let y = before + blend(w, my);
  if (y > select(TOUCHING, FILM, was.x > 0.0)) {
    if (was.y != OFF) { grips[gripBase + i] = vec4f(0.0, OFF, 0.0, 0.0); }
    return;
  }
  let old = ${variant.blendsPlaces ? "spots[k].xz" : "vec2f(blend(w, qx), blend(w, qz))"};
  let now = old + vec2f(blend(w, mx), blend(w, mz));
  var depth = max(0.0, min(-y, max(0.0, before - y) + ${length(6 * SUBSTEP)}));
  var grip = select(max(0.0, was.x - DT / 0.4), min(1.0, was.x + DT / 0.8), y <= TOUCHING);
  let rise = y - max(0.0, before);
  if (rise > 0.0) {
    let open = 1.0 - max(0.0, y) / FILM;
    let hold = 4000.0 * DT * seal * grip * open * open * known.y;
    depth = -min(rise * hold / (1.0 + hold), ${length(1500 * SUBSTEP ** 2)} * seal * known.y);
  }
  let isOff = was.y == OFF;
  var weight = select(was.y, 0.0, isOff);
  weight += (abs(depth) - weight) * 0.15;
  var anchor = select(was.zw, old, isOff);
  let slip = now - anchor;
  let slide = sqrt(dot(slip, slip));
  let tack = ${length(700 * SUBSTEP ** 2)} * seal * seal * seal * seal * grip * known.y;
  let bears = weight + tack / 0.35;
  var hold = 1.0;
  if (slide > tack && slide > 0.7 * bears) {
    hold = 0.35 * bears / slide;
    grip = max(0.0, grip - slide * (1.0 - hold) / ${length(0.25)});
    anchor = now - slip * hold;
  }
  grips[gripBase + i] = vec4f(grip, weight, anchor);
  let push = mat2x4f(w[0] * lighter[0], w[1] * lighter[1]);
  let back = vec3f(-slip.x * hold, depth, -slip.y * hold) * known.x;
  mx += push * back.x;
  my += push * back.y;
  mz += push * back.z;
}

${variant.looksFirst ? `fn heightsOf(n: vec4u) -> array<vec4f, 2> {
  return array(
    vec4f(places[nodeBase + n.x].y, places[nodeBase + n.y].y, places[nodeBase + n.z].y, places[nodeBase + n.w].y),
    vec4f(shift[n.x][1], shift[n.y][1], shift[n.z][1], shift[n.w][1]));
}
/** Whether no point of a group touches the table, so that none of them moves a node. Lets go of those that did touch it. */
fn allAbove(points: vec4u, count: u32, n0: vec4u, n1: vec4u) -> bool {
  let a = heightsOf(n0); let b = heightsOf(n1);
  let was = mat2x4f(a[0], b[0]); let way = mat2x4f(a[1], b[1]);
  var above = true;
  for (var k = 0u; k < count; k++) {
    let i = points[k];
    let at = contactTable[${CONTACT_WORDS / 4}u * i];
    let far = vec4f(1.0 - at.y, at.y, 1.0 - at.y, at.y) * vec4f(1.0 - at.z, 1.0 - at.z, at.z, at.z);
    let high = far * at.x; let low = far - high;
    let w = mat2x4f(vec4f(low.x, high.x, low.y, high.y), vec4f(low.z, high.z, low.w, high.w));
    let y = at.w + offset.y + blend(w, was) + blend(w, way);
    if (y <= FILM && (y <= TOUCHING || grips[gripBase + i].x > 0.0)) { above = false; }
  }
  if (above) { for (var k = 0u; k < count; k++) { if (grips[gripBase + points[k]].y != OFF) { grips[gripBase + points[k]] = vec4f(0.0, OFF, 0.0, 0.0); } } }
  return above;
}
` : ""}
/** The contact points of one group. */
fn solveGroup(slot: u32, turn: u32) {
  let at = table + slot * ${GROUP_WORDS / 4}u;
  let head = tables[at];
  start(head.y, turn);
  start(head.z, turn);
  let count = head.x & 0xffffu;
  if (count == 0u || turn - (head.x >> ${STAGE_SHIFT}u) >= steps) { return; }
  let packed = tables[at + 1u];
  lighter = mat2x4f(bitcast<vec4f>(tables[at + 2u]), bitcast<vec4f>(tables[at + 3u]));
  let points = tables[at + 4u];
  let n0 = unpack(packed.xy); let n1 = unpack(packed.zw);
${variant.looksFirst ? `  if (allAbove(points, count, n0, n1)) { return; }` : ""}
  let q0 = placeOf(nodeBase + n0.x); let q1 = placeOf(nodeBase + n0.y); let q2 = placeOf(nodeBase + n0.z); let q3 = placeOf(nodeBase + n0.w);
  let q4 = placeOf(nodeBase + n1.x); let q5 = placeOf(nodeBase + n1.y); let q6 = placeOf(nodeBase + n1.z); let q7 = placeOf(nodeBase + n1.w);
${variant.blendsPlaces ? each((k) => `  if (count > ${k}u) {
    let w = weightsOf(contactTable[${CONTACT_WORDS / 4}u * points[${k}]]);
    spots[${k}] = w[0].x * q0 + w[0].y * q1 + w[0].z * q2 + w[0].w * q3 + w[1].x * q4 + w[1].y * q5 + w[1].z * q6 + w[1].w * q7;
  }`) : `  qx = mat2x4f(q0.x, q1.x, q2.x, q3.x, q4.x, q5.x, q6.x, q7.x);
  qy = mat2x4f(q0.y, q1.y, q2.y, q3.y, q4.y, q5.y, q6.y, q7.y);
  qz = mat2x4f(q0.z, q1.z, q2.z, q3.z, q4.z, q5.z, q6.z, q7.z);`}
  let s0 = shiftOf(n0.x); let s1 = shiftOf(n0.y); let s2 = shiftOf(n0.z); let s3 = shiftOf(n0.w);
  let s4 = shiftOf(n1.x); let s5 = shiftOf(n1.y); let s6 = shiftOf(n1.z); let s7 = shiftOf(n1.w);
  mx = mat2x4f(s0.x, s1.x, s2.x, s3.x, s4.x, s5.x, s6.x, s7.x);
  my = mat2x4f(s0.y, s1.y, s2.y, s3.y, s4.y, s5.y, s6.y, s7.y);
  mz = mat2x4f(s0.z, s1.z, s2.z, s3.z, s4.z, s5.z, s6.z, s7.z);
${each((k) => `  if (count > ${k}u) { solvePoint(points[${k}], ${k}u); }`)}
  setShift(n0.x, vec3f(mx[0].x, my[0].x, mz[0].x)); setShift(n0.y, vec3f(mx[0].y, my[0].y, mz[0].y));
  setShift(n0.z, vec3f(mx[0].z, my[0].z, mz[0].z)); setShift(n0.w, vec3f(mx[0].w, my[0].w, mz[0].w));
  setShift(n1.x, vec3f(mx[1].x, my[1].x, mz[1].x)); setShift(n1.y, vec3f(mx[1].y, my[1].y, mz[1].y));
  setShift(n1.z, vec3f(mx[1].z, my[1].z, mz[1].z)); setShift(n1.w, vec3f(mx[1].w, my[1].w, mz[1].w));
}

/** Keeps the jelly on the table and below the highest speed, as \`limitMotion\` in index.ts. Returns its top speed. */
fn limitMotion(first: u32, time: f32) -> f32 {
  var top = 0.0;
  for (var n = first; n < ${nodes}u; n += ${THREADS}u) {
    var s = shiftOf(n);
    let at = placeOf(nodeBase + n).xz + s.xz + offset.xz + rest[n].xz;
    let radius = length(at);
    var changed = false;
    if (radius > ${length(6.2)}) {
      let out = at / radius;
      let push = 160.0 * DT * time * (radius - ${length(6.2)}) + max(0.0, dot(s.xz, out)) * min(1.0, 12.0 * time);
      s -= push * vec3f(out.x, 0.0, out.y);
      changed = true;
    }
    var square = dot(s, s);
    if (square > ${literal((45 * scale * SUBSTEP) ** 2)}) {
      s *= ${literal(45 * scale * SUBSTEP)} / sqrt(square);
      square = ${literal((45 * scale * SUBSTEP) ** 2)};
      changed = true;
    }
    if (changed) { setShift(n, s); }
    top = max(top, square);
  }
  return sqrt(top) / ${literal(scale * SUBSTEP)};
}

fn heightAt(n: u32) -> f32 { return places[nodeBase + n].y + shift[n][1]; }

/**
 * Drops the stances that leave out a contact point within the margin of the table. Returns the area of the points
 * that grip the table.
 */
fn search(first: u32, margin: f32) -> f32 {
  var foot = 0.0;
  var fits = ${2 ** stances.length - 1}u;
  for (var i = first; i < ${skin}u; i += ${THREADS}u) {
    let at = contactTable[${CONTACT_WORDS / 4}u * i];
    let n = skin[i];
    let low = n & vec4u(0xffffu); let high = n >> vec4u(16u);
    let e = mix(
      vec4f(heightAt(low.x), heightAt(low.y), heightAt(low.z), heightAt(low.w)),
      vec4f(heightAt(high.x), heightAt(high.y), heightAt(high.z), heightAt(high.w)), at.x);
    let f = mix(e.xz, e.yw, at.y);
    let y = at.w + offset.y + mix(f.x, f.y, at.z);
    // A point that grips is no higher than the film, but the last corrections of a substep may lift it a little.
    if (y > margin + FILM) { continue; }
    let known = contactTable[${CONTACT_WORDS / 4}u * i + 1u];
    if (grips[gripBase + i].x > 0.0) { foot += known.z; }
    if (y <= margin) { fits &= bitcast<u32>(known.w); }
  }
  atomicAnd(&fitting, fits);
  return foot;
}

/** Whether any contact point went further than this since the jelly last moved. Expects that way in \`shift\`. */
fn hasMoved(first: u32, limit: f32) -> bool {
  for (var i = first; i < ${skin}u; i += ${THREADS}u) {
    let n = skin[i];
    let at = contactTable[${CONTACT_WORDS / 4}u * i];
    let low = n & vec4u(0xffffu); let high = n >> vec4u(16u);
    let e0 = mix(shiftOf(low.x), shiftOf(high.x), at.x); let e1 = mix(shiftOf(low.y), shiftOf(high.y), at.x);
    let e2 = mix(shiftOf(low.z), shiftOf(high.z), at.x); let e3 = mix(shiftOf(low.w), shiftOf(high.w), at.x);
    if (any(abs(mix(mix(e0, e1, at.y), mix(e2, e3, at.y), at.z)) > vec3f(limit))) { return true; }
  }
  return false;
}

fn sum() -> f32 { var s = 0.0; for (var i = 0u; i < ${THREADS}u; i++) { s += gathered[i]; } return s; }
fn most() -> f32 { var s = 0.0; for (var i = 0u; i < ${THREADS}u; i++) { s = max(s, gathered[i]); } return s; }

@compute @workgroup_size(${THREADS})
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) thread: u32) {
  let jelly = group.x;
  let own = jellies[jelly];
  // A slow jelly is checked half as often as a fast one.
  if (thread == 0u) { pause = select(select(${SPAN}u, ${2 * SPAN}u, own.topSpeed < 6.0), 0u, own.asleep == 1u); }
  let run = workgroupUniformLoad(&pause);
  if (run == 0u) { return; }
  nodeBase = jelly * ${nodes}u;
  creepBase = jelly * ${3 * body.cellCount}u;
  gripBase = jelly * ${skin}u;
  offset = own.offset;
  for (var n = thread; n < ${nodes}u; n += ${THREADS}u) { shift[n] = shifts[nodeBase + n]; }
  workgroupBarrier();

  for (var done = 0u; done < params.substeps; done += run) {
    let count = min(run, params.substeps - done);
    steps = count;
    gathered[thread] = limitMotion(thread, f32(count) * DT);
    if (thread == 0u) { atomicStore(&fitting, ${2 ** stances.length - 1}u); }
    workgroupBarrier();
    // The margin of \`detectTable\` in contacts.ts, which sets for the reference which points it tests.
    let margin = FILM + ${literal(1.5 * scale)} * most() * f32(count) * DT;
    workgroupBarrier();
    gathered[thread] = search(thread, margin);
    workgroupBarrier();
    seal = min(1.0, sum() / 1.25);
    if (thread == 0u) { stance = stances[countTrailingZeros(atomicLoad(&fitting))]; }
    let now = workgroupUniformLoad(&stance);
    let period = now.period;
    let lane = thread % ${CELL_LANES}u;
    table = select(now.groups, now.cells, thread < ${CELL_LANES}u);

    var tick = 0u; var turn = 0u;
    for (var t = 0u; t < now.span + (count - 1u) * period; t++) {
      workgroupBarrier();
      storageBarrier();
      if (thread < ${CELL_LANES}u) {
        solveCell(tick * ${CELL_LANES}u + lane, turn);
      } else {
        solveGroup(tick * ${CONTACT_LANES}u + lane, turn);
      }
      tick++;
      if (tick == period) { tick = 0u; turn++; }
    }
    workgroupBarrier();
    storageBarrier();
  }

  // As \`settle\` in index.ts: jelly that stays within a small distance for a while falls asleep.
  gathered[thread] = limitMotion(thread, ${literal(SPAN * SUBSTEP)});
  workgroupBarrier();
  let elapsed = f32(params.substeps) * DT;
  let topSpeed = most();
  let calmTime = select(0.0, own.calmTime + elapsed, topSpeed < 0.8);
  workgroupBarrier();
  gathered[thread] = 0.0;
  for (var n = thread; n < ${nodes}u; n += ${THREADS}u) {
    let s = shiftOf(n);
    shifts[nodeBase + n] = array(s.x, s.y, s.z);
    let was = still[nodeBase + n];
    let way = placeOf(nodeBase + n) + s - vec3f(was[0], was[1], was[2]);
    setShift(n, way);
  }
  workgroupBarrier();
  if (hasMoved(thread, ${length(0.004)} * (1.0 + min(4.0, calmTime)))) { gathered[thread] = 1.0; }
  workgroupBarrier();
  let moved = most() > 0.0;
  let quietTime = select(own.quietTime + elapsed, 0.0, moved);
  let sleeps = params.maySleep == 1u && quietTime >= ${literal(SLEEP_AFTER)};
  for (var n = thread; n < ${nodes}u && (moved || sleeps); n += ${THREADS}u) {
    let p = places[nodeBase + n]; let s = shifts[nodeBase + n];
    let now = array(p[0] + s[0], p[1] + s[1], p[2] + s[2]);
    if (moved) { still[nodeBase + n] = now; }
    if (sleeps) { places[nodeBase + n] = vec4f(now[0], now[1], now[2], 0.0); shifts[nodeBase + n] = array(0.0, 0.0, 0.0); }
  }
  if (thread == 0u) { jellies[jelly] = Jelly(offset, select(topSpeed, 0.0, sleeps), calmTime, quietTime, u32(sleeps), 0u); }
}
`;
}

/** Kicks every node of one jelly within reach, as `impulse` in index.ts. */
export function kickShader({ body }: Plan): string {
  return /* wgsl */ `
struct Kick { center: vec3f, reach: f32, way: vec3f, jelly: u32 }
${JELLY}

@group(0) @binding(0) var<uniform> kick: Kick;
@group(0) @binding(1) var<storage, read> rest: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> places: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> shifts: array<array<f32, 3>>;
@group(0) @binding(4) var<storage, read_write> jellies: array<Jelly>;

var<workgroup> hits: atomic<u32>;

@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) thread: u32) {
  let offset = jellies[kick.jelly].offset;
  for (var n = thread; n < ${body.nodeCount}u; n += 64u) {
    let at = kick.jelly * ${body.nodeCount}u + n;
    let shift = vec3f(shifts[at][0], shifts[at][1], shifts[at][2]);
    let way = offset + rest[n].xyz + places[at].xyz + shift - kick.center;
    let t = dot(way, way) / (kick.reach * kick.reach);
    if (t >= 1.0) { continue; }
    let push = (1.0 - t) * (1.0 - t) * kick.way;
    let sum = shift + push;
    // The place is that of the last substep, so that the jelly stays where it is now.
    places[at] -= vec4f(push, 0.0);
    shifts[at] = array(sum.x, sum.y, sum.z);
    atomicAdd(&hits, 1u);
  }
  workgroupBarrier();
  if (thread == 0u && atomicLoad(&hits) > 0u) {
    let topSpeed = jellies[kick.jelly].topSpeed;
    jellies[kick.jelly] = Jelly(offset, topSpeed, 0.0, 0.0, 0u, 0u);
  }
}
`;
}

const JELLY = "struct Jelly { offset: vec3f, topSpeed: f32, calmTime: f32, quietTime: f32, asleep: u32, pad: u32 }";
/** Substeps after which the reference checks the motion of fast jelly. */
const SPAN = 6;
/** The reference adds up 0.4 seconds in frames, and because of rounding it takes 25 of them instead of 24. */
const SLEEP_AFTER = 0.401;

/** A line of WGSL for each contact point that a group can have. */
function each(line: (k: number) => string): string {
  return Array.from({ length: MOST_POINTS }, (_, k) => line(k)).join("\n");
}

function literal(x: number): string {
  const text = Math.fround(x).toString();
  return /[.e]/.test(text) ? text : `${text}.0`;
}
