import * as THREE from "three";
import type { MouldId } from "../core/types";
import { CORES, MOST_BLOBS } from "../geometry/core";
import type { PocketView } from "../liquid";
import type { Grid } from "../liquid/inside";
import { mediumIndex, type Flavour } from "./flavours";
import type { Grain } from "./media";

/** No more pieces show their pocket at once. */
export const MOST_CORES = 48;
/** Different pockets among them: one for each mould and grain. */
export const MOST_MOULDS = 12;
/** Corners of the grids of all open pockets together. A block of uniforms is sure to hold this many bytes. */
const MOST_CORNERS = 16384;
/** They are sent in parts of this many bytes. */
const PART = 4096;

interface Slot {
  readonly slot: number;
  readonly form: number;
  readonly grain: Grain;
  readonly medium: number;
  readonly jelly: number;
}

const zeros = () => new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

/** What the shaders need to know about the liquid in jelly, see pockets.glsl. The pocket itself is only a formula there. */
export class Cores {
  /** As matrices, because three.js sends lists of numbers again with every draw. */
  readonly block = new THREE.UniformsGroup().setName("Pockets");
  /** What is in the open ones, see core.glsl. A texture would be one more than a phone has. */
  readonly shares = new THREE.UniformsGroup().setName("Shares");
  private readonly corners = new Uint8Array(MOST_CORNERS);
  private readonly parts = Array.from({ length: MOST_CORNERS / PART }, (_, i) => Object.assign(new THREE.Uniform(new Uint32Array(this.corners.buffer, PART * i, PART / 4)), { type: "uint" }));
  /** Two for each form: the places of its blobs, and their radii. */
  private readonly forms = Array.from({ length: 2 * MOST_MOULDS }, zeros);
  /** Two for each slot, see pockets.glsl. */
  private readonly states = Array.from({ length: 2 * MOST_CORES }, zeros);
  private readonly slots = new Map<number, Slot>();
  private readonly formNames: (string | null)[] = Array.from({ length: MOST_MOULDS }, () => null);

  constructor() {
    for (const matrix of [...this.forms, ...this.states]) this.block.add(new THREE.Uniform(matrix));
    for (const part of this.parts) this.shares.add(part);
  }

  /** Returns the number of the pocket, from 1 on, or 0 when there is no place for it. */
  add(id: number, mould: MouldId, grain: Grain, liquid: Flavour, jelly: number): number {
    const taken = new Set([...this.slots.values()].map(({ slot }) => slot));
    let slot = 0;
    while (taken.has(slot)) slot++;
    const form = this.formOf(mould, grain);
    if (slot >= MOST_CORES || form < 0) return 0;
    this.slots.set(id, { slot, form, grain, medium: mediumIndex(liquid), jelly });
    return slot + 1;
  }

  remove(id: number): void {
    this.slots.delete(id);
  }

  private formOf(mould: MouldId, { middle: [x, y, z], scale }: Grain): number {
    const name = [mould, x, y, z, scale].join(" "), known = this.formNames.indexOf(name);
    if (known >= 0) return known;
    const used = new Set([...this.slots.values()].map(({ form }) => form));
    const form = this.formNames.findIndex((_, i) => !used.has(i));
    if (form < 0) return form;
    this.formNames[form] = name;
    const places = this.forms[2 * form]!.elements, radii = this.forms[2 * form + 1]!.elements;
    for (let i = 0; i < MOST_BLOBS; i++) {
      const blob = CORES[mould][i];
      const [bx, by, bz] = blob?.at ?? [0, 0, 0], [rx, ry, rz] = blob?.radii ?? [0, 0, 0];
      [(bx - x) * scale, (by - y) * scale, (bz - z) * scale, (blob?.major ?? 0) * scale].forEach((v, k) => (places[4 * i + k] = v));
      [rx * scale, ry * scale, rz * scale, 0].forEach((v, k) => (radii[4 * i + k] = v));
    }
    const box = new THREE.Box3(), corner = new THREE.Vector3();
    for (const { at, radii: [rx, ry, rz], major = 0 } of CORES[mould])
      for (const side of [-1, 1]) box.expandByPoint(corner.set(rx + major, ry, rz + major).multiplyScalar(side).add(new THREE.Vector3(...at)));
    const middle = box.getCenter(new THREE.Vector3());
    const reach = Math.max(...CORES[mould].map(({ at, radii, major = 0 }) => middle.distanceTo(new THREE.Vector3(...at)) + major + Math.max(...radii)));
    [(middle.x - x) * scale, (middle.y - y) * scale, (middle.z - z) * scale, 1.03 * reach * scale].forEach((v, k) => (places[12 + k] = v));
    return form;
  }

  /** Before the first draw, also of a new context, because three.js makes its buffer as large as what is in the list then. */
  sendAll(): void {
    this.shares.uniforms = [...this.parts];
  }

  /** Call it when the liquid has moved. */
  update(viewOf: (id: number) => PocketView | undefined): void {
    let used = 0;
    /** Both parts of a new cut show the grid of the whole for a moment. */
    const known = new Map<Grid, number>();
    const out = new THREE.Vector3(), turn = new THREE.Matrix3();
    for (const [id, { slot, form, grain: { middle, scale }, medium, jelly }] of this.slots) {
      const view = viewOf(id);
      if (!view) continue;
      const { pose, surface: { slope, height, curve }, full, inside } = view, b = pose.back.elements;
      const to = this.states[2 * slot]!.elements, air = this.states[2 * slot + 1]!.elements;
      for (let k = 0; k < 9; k++) to[k + Math.floor(k / 3)] = b[k]! * scale;
      to[3] = form + 32 * jelly;
      to[7] = medium;
      to[11] = full;
      // From places in the world, seen from the middle of the piece, to those in the space of the pattern: x = turn * p + out.
      out.set(...middle).sub(pose.middle).applyMatrix3(pose.turn);
      turn.copy(pose.turn).multiplyScalar(1 / scale);
      const [xx, yy, zz, xy, yz, zx] = curve, bent = new THREE.Matrix3().set(xx, xy, zx, xy, yy, yz, zx, yz, zz);
      const pull = out.clone().applyMatrix3(bent), back = turn.clone().transpose();
      slope.clone().addScaledVector(pull, -2).applyMatrix3(back).toArray(to, 12);
      to[15] = height - slope.dot(out) + pull.dot(out);
      const q = bent.premultiply(back).multiply(turn).elements;
      air[0] = q[0]!, air[1] = q[4]!, air[2] = q[8]!;
      air[4] = q[1]!, air[5] = q[5]!, air[6] = q[2]!;
      const place = inside && (known.get(inside) ?? used);
      air[3] = inside && place! + inside.share.length <= MOST_CORNERS ? place! : -1;
      if (!inside || air[3] < 0) continue;
      const { share, cell, from, size } = inside;
      if (!known.has(inside)) {
        for (let i = 0; i < share.length; i++) this.corners[used + i] = 255 * Math.min(1, share[i]!) + 0.5;
        known.set(inside, used);
        used += share.length;
      }
      air[7] = 1 / (scale * cell);
      air[8] = (middle[0] - from.x) / cell, air[9] = (middle[1] - from.y) / cell, air[10] = (middle[2] - from.z) / cell;
      air[11] = size[0];
      air[12] = size[1];
      air[13] = size[2];
    }
    // three.js sends what is in this list with every draw. It has seen all of them when it compiled the shader.
    this.shares.uniforms = this.parts.slice(0, Math.ceil(used / PART));
  }
}
