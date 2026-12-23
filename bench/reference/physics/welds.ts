import type { CutResult } from "../../../src/core/types.ts";
import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";

const SLICK_TIME = 0.35;

interface Weld {
  readonly a: Body;
  readonly nodeA: number;
  readonly b: Body;
  readonly nodeB: number;
}

/**
 * Node pairs held at zero distance. Welds that share nodes form clusters, and every cluster moves
 * to its common centre of mass, which is what one shared node would do.
 */
export class Welds {
  private list: Weld[] = [];
  private clusterStart = new Uint32Array([0]);
  private clusterNode = new Uint32Array(0);

  get count(): number {
    return this.list.length;
  }

  clear(): void {
    this.list = [];
  }

  removeBody(body: Body): void {
    this.list = this.list.filter((weld) => weld.a !== body && weld.b !== body);
  }

  addCut(pieces: readonly Body[], result: CutResult): void {
    for (const { pieceA, nodeA, pieceB, nodeB } of result.welds) {
      this.list.push({ a: pieces[pieceA], nodeA, b: pieces[pieceB], nodeB });
    }
  }

  /** Moves the welds of a cut body to all copies of their nodes. */
  carryOver(source: Body, copiesOf: (node: number) => readonly (readonly [Body, number])[]): void {
    const carried: Weld[] = [];
    for (const weld of this.list) {
      const endsA = weld.a === source ? copiesOf(weld.nodeA) : [[weld.a, weld.nodeA] as const];
      const endsB = weld.b === source ? copiesOf(weld.nodeB) : [[weld.b, weld.nodeB] as const];
      for (const [a, nodeA] of endsA) for (const [b, nodeB] of endsB) carried.push({ a, nodeA, b, nodeB });
    }
    this.list = carried;
  }

  /** Drops the welds that `breaks` selects by their global node indices. */
  release(breaks: (nodeA: number, nodeB: number) => boolean, onBreak: (a: Body, b: Body) => void): number {
    const kept = this.list.filter((weld) => {
      if (!breaks(weld.a.firstNode + weld.nodeA, weld.b.firstNode + weld.nodeB)) return true;
      onBreak(weld.a, weld.b);
      return false;
    });
    const broken = this.list.length - kept.length;
    this.list = kept;
    return broken;
  }

  forEachLink(visit: (a: Body, b: Body) => void): void {
    let last: Weld | undefined;
    for (const weld of this.list) {
      if (weld.a !== last?.a || weld.b !== last.b) visit(weld.a, weld.b);
      last = weld;
    }
  }

  /** Must run after any change of the welds or of the pool layout. */
  rebuild(pool: Pool, bodies: readonly Body[]): void {
    const parent = new Map<number, number>();
    const rootOf = (node: number): number => {
      let root = node;
      for (let up = parent.get(root); up !== undefined && up !== root; up = parent.get(root)) root = up;
      parent.set(node, root);
      return root;
    };
    for (const weld of this.list) {
      const a = weld.a.firstNode + weld.nodeA;
      const b = weld.b.firstNode + weld.nodeB;
      if (pool.invMass[a] > 0 && pool.invMass[b] > 0) parent.set(rootOf(a), rootOf(b));
    }
    const members = new Map<number, number[]>();
    const nodes = [...parent.keys()];
    for (const node of nodes) {
      const root = rootOf(node);
      const cluster = members.get(root);
      if (cluster) cluster.push(node);
      else members.set(root, [node]);
    }
    this.clusterStart = new Uint32Array(members.size + 1);
    this.clusterNode = new Uint32Array(nodes.length);
    let cluster = 0;
    let at = 0;
    for (const list of members.values()) {
      for (const node of list) this.clusterNode[at++] = node;
      this.clusterStart[++cluster] = at;
    }

    pool.cellWelded.fill(0);
    const joined = new Set(this.list.flatMap(({ a, b }) => [a, b]));
    for (const body of bodies) {
      if (body.welded && !joined.has(body)) body.slick = SLICK_TIME;
      body.welded = joined.has(body);
    }
    if (nodes.length === 0) return;
    for (const body of bodies) {
      for (let c = 8 * body.firstCell; c < 8 * (body.firstCell + body.cellCount); c++) {
        if (parent.has(pool.cells[c])) pool.cellWelded[c >> 3] = 1;
      }
    }
  }

  solve(pool: Pool): void {
    const { x, invMass } = pool;
    const { clusterStart, clusterNode } = this;
    for (let c = 0; c + 1 < clusterStart.length; c++) {
      let sx = 0, sy = 0, sz = 0, total = 0;
      for (let i = clusterStart[c]; i < clusterStart[c + 1]; i++) {
        const node = clusterNode[i];
        const m = 1 / invMass[node];
        sx += m * x[node * 3];
        sy += m * x[node * 3 + 1];
        sz += m * x[node * 3 + 2];
        total += m;
      }
      sx /= total;
      sy /= total;
      sz /= total;
      for (let i = clusterStart[c]; i < clusterStart[c + 1]; i++) {
        const o = clusterNode[i] * 3;
        x[o] = sx;
        x[o + 1] = sy;
        x[o + 2] = sz;
      }
    }
  }
}
