import type { Body } from "./body.ts";

const EMPTY_DRAG = 0.01;

/**
 * Dynamic state of all bodies in contiguous double precision arrays. Single precision would lose
 * the tiny per-substep motion of a body that is coming to rest.
 */
export class Pool {
  x = new Float64Array(0);
  prev = new Float64Array(0);
  v = new Float64Array(0);
  invMass = new Float64Array(0);
  /** 8 global node indices per cell. */
  cells = new Uint32Array(0);
  cellVolume = new Float64Array(0);
  /** Extra viscosity of nearly empty cells, relative to the shear stiffness, in seconds. */
  cellDrag = new Float64Array(0);
  /** Row-major deformation gradient per cell, columns are the rest axes. */
  gradient = new Float64Array(0);
  /** Delayed Green strain per cell: uu, vv, ww, uv, uw, vw. */
  creep = new Float64Array(0);
  /** Largest principal stretch per cell, smoothed in time. */
  stretch = new Float64Array(0);
  /** The same, averaged over the cells around each node. */
  nodeStretch = new Float64Array(0);
  /** 1 for cells with a welded node. */
  cellWelded = new Uint8Array(0);

  contactCell = new Uint32Array(0);
  contactWeight = new Float64Array(0);
  contactRestNormal = new Float64Array(0);
  contactPoint = new Float64Array(0);
  contactNormal = new Float64Array(0);
  /** Recent push per substep on each contact point from the table, which sets how much friction it can bear. */
  tableLoad = new Float64Array(0);
  /** Where each contact point sticks to the table, as x and z. NaN while it is off the table. */
  tableAnchor = new Float64Array(0);
  contactArea = new Float64Array(0);
  /** How well each contact point sticks to the wet table, from 0 (free) to 1. */
  tableGrip = new Float64Array(0);

  /** Lays out the given bodies, keeping the dynamic state of those already in the pool. */
  rebuild(bodies: readonly Body[], fresh: ReadonlySet<Body>): void {
    let nodes = 0;
    let cells = 0;
    let contacts = 0;
    for (const body of bodies) {
      nodes += body.nodeCount;
      cells += body.cellCount;
      contacts += body.contacts.length;
    }
    const x = new Float64Array(3 * nodes);
    const v = new Float64Array(3 * nodes);
    const stretch = new Float64Array(cells).fill(1);
    const creep = new Float64Array(6 * cells);
    this.prev = new Float64Array(3 * nodes);
    this.invMass = new Float64Array(nodes);
    this.nodeStretch = new Float64Array(nodes).fill(1);
    this.cells = new Uint32Array(8 * cells);
    this.cellWelded = new Uint8Array(cells);
    this.cellVolume = new Float64Array(cells);
    this.cellDrag = new Float64Array(cells);
    this.gradient = new Float64Array(9 * cells);
    this.contactCell = new Uint32Array(contacts);
    this.contactWeight = new Float64Array(8 * contacts);
    this.contactRestNormal = new Float64Array(3 * contacts);
    this.contactPoint = new Float64Array(3 * contacts);
    this.contactNormal = new Float64Array(3 * contacts);
    this.tableLoad = new Float64Array(contacts);
    this.tableAnchor = new Float64Array(2 * contacts).fill(NaN);
    this.contactArea = new Float64Array(contacts);
    const tableGrip = new Float64Array(contacts);

    nodes = cells = contacts = 0;
    for (const body of bodies) {
      this.contactArea.set(body.contactArea, contacts);
      if (fresh.has(body)) {
        tableGrip.set(body.startGrip, contacts);
        x.set(body.position, 3 * nodes);
        v.set(body.velocity, 3 * nodes);
      } else {
        const from = 3 * body.firstNode;
        const to = from + 3 * body.nodeCount;
        x.set(this.x.subarray(from, to), 3 * nodes);
        v.set(this.v.subarray(from, to), 3 * nodes);
        creep.set(this.creep.subarray(6 * body.firstCell, 6 * (body.firstCell + body.cellCount)), 6 * cells);
        tableGrip.set(this.tableGrip.subarray(body.firstContact, body.firstContact + body.contacts.length), contacts);
        stretch.set(this.stretch.subarray(body.firstCell, body.firstCell + body.cellCount), cells);
      }
      body.firstNode = nodes;
      body.firstCell = cells;
      body.firstContact = contacts;

      const { lattice, embedding, surface } = body.shape;
      for (let i = 0; i < body.nodeCount; i++) this.invMass[nodes + i] = body.nodeMass[i] > 0 ? 1 / body.nodeMass[i] : 0;
      for (let i = 0; i < 8 * body.cellCount; i++) this.cells[8 * cells + i] = nodes + lattice.cells[i];
      this.cellVolume.set(body.cellVolume, cells);
      // Corners that hold hardly any jelly would otherwise swing on by themselves.
      for (let i = 0; i < body.cellCount; i++) this.cellDrag[cells + i] = EMPTY_DRAG * (1 - Math.min(1, lattice.fill[i])) ** 4;
      for (let i = 0; i < body.contacts.length; i++) {
        const vertex = body.contacts[i];
        this.contactCell[contacts + i] = cells + embedding.cell[vertex];
        cornerWeights(embedding.uvw, vertex * 3, this.contactWeight, 8 * (contacts + i));
        for (let k = 0; k < 3; k++) this.contactRestNormal[3 * (contacts + i) + k] = surface.restNormal[3 * vertex + k];
      }
      nodes += body.nodeCount;
      cells += body.cellCount;
      contacts += body.contacts.length;
    }
    this.x = x;
    this.v = v;
    this.stretch = stretch;
    this.creep = creep;
    this.tableGrip = tableGrip;
  }
}

export function cornerWeights(uvw: ArrayLike<number>, at: number, out: Float64Array, to: number): void {
  const u = uvw[at], v = uvw[at + 1], w = uvw[at + 2];
  const a = (1 - v) * (1 - w), b = v * (1 - w), c = (1 - v) * w, d = v * w;
  out[to] = (1 - u) * a;
  out[to + 1] = u * a;
  out[to + 2] = (1 - u) * b;
  out[to + 3] = u * b;
  out[to + 4] = (1 - u) * c;
  out[to + 5] = u * c;
  out[to + 6] = (1 - u) * d;
  out[to + 7] = u * d;
}
