import type { CutResult } from "../core/types.ts";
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
 * to its common centre of mass, which is what one shared node would do. The kernel does the moving.
 */
export class Welds {
  private list: Weld[] = [];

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
    const { list } = this;
    const { invMass } = pool;
    // For each node one of the same cluster that is nearer to its root, which points to itself. -1 without a weld.
    const parent = new Int32Array(invMass.length).fill(-1);
    // Clusters, and nodes within them, are in the order in which the welds name them first.
    const nodes = new Uint32Array(Math.min(2 * list.length, invMass.length));
    let count = 0;
    const rootOf = (node: number): number => {
      if (parent[node] < 0) {
        nodes[count++] = node;
        return (parent[node] = node);
      }
      let root = node;
      while (parent[root] !== root) root = parent[root];
      return (parent[node] = root);
    };
    const joined = new Set<Body>();
    for (const { a, nodeA, b, nodeB } of list) {
      joined.add(a).add(b);
      const one = a.firstNode + nodeA, two = b.firstNode + nodeB;
      if (invMass[one] > 0 && invMass[two] > 0) parent[rootOf(one)] = rootOf(two);
    }

    const clusterOf = new Int32Array(invMass.length).fill(-1);
    const sizes: number[] = [];
    for (let i = 0; i < count; i++) {
      const root = rootOf(nodes[i]);
      if (clusterOf[root] < 0) clusterOf[root] = sizes.push(0) - 1;
      sizes[clusterOf[root]]++;
    }
    pool.reserve("clusterStart", sizes.length + 1);
    pool.reserve("clusterNode", count);
    pool.setCount("clusters", sizes.length);
    const { clusterStart, clusterNode } = pool;
    const next: number[] = [];
    let at = 0;
    sizes.forEach((size, cluster) => {
      next.push(at);
      at += size;
      clusterStart[cluster + 1] = at;
    });
    for (let i = 0; i < count; i++) clusterNode[next[clusterOf[rootOf(nodes[i])]]++] = nodes[i];

    pool.cellWelded.fill(0);
    const { cells, cellWelded } = pool;
    for (const body of bodies) {
      if (body.welded && !joined.has(body)) body.slick = SLICK_TIME;
      body.welded = joined.has(body);
      if (!body.welded) continue;
      for (let c = 8 * body.firstCell; c < 8 * (body.firstCell + body.cellCount); c++) if (parent[cells[c]] >= 0) cellWelded[c >> 3] = 1;
    }
  }
}
