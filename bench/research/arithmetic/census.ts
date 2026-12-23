// Usage: node bench/research/arithmetic/census.ts
// How many cells and faces allow a cheaper form.
import { mould } from "../../scenarios.ts";
import { Body } from "../../reference/physics/body.ts";
import { runsOf } from "./world.ts";

const share = (n: number, of: number) => `${((100 * n) / of).toFixed(0)}%`;
console.table((["pudding", "cube", "dome", "heart", "ring", "bear", "star"] as const).map((id) => {
  const body = new Body(0, mould(id));
  const { cells, fill, nodeRest } = body.shape.lattice;
  const opens = new Uint8Array(body.cellCount + 1).fill(1);
  const runs = runsOf(cells, 0, body.cellCount, opens);
  let equal = 0, facesSame = 0, facesHalf = 0, faces = 0;
  const like = (a: number, b: number) => Math.abs(a - b) < 1e-6 * a;
  for (let c = 0; c < body.cellCount; c++) {
    const m = [...cells.subarray(8 * c, 8 * c + 8)].map((n) => body.nodeMass[n]);
    if (m.every((x) => like(x, m[0]))) equal++;
    if (opens[c + 1]) continue;
    faces++;
    const [a, b, d, e] = [m[1], m[3], m[5], m[7]];
    if ([b, d, e].every((x) => like(x, a))) facesSame++;
    else if ((like(a, b) && like(d, e)) || (like(a, d) && like(b, e))) facesHalf++;
  }
  const { cell, uvw } = body.shape.embedding;
  const low = body.contacts.filter((v) => body.shape.surface.rest[3 * v + 1] < 0.05);
  const flat = low.filter((v) => uvw[3 * v + 1] === 0 && nodeRest[3 * cells[8 * cell[v]] + 1] === 0);
  return {
    shape: id, cells: body.cellCount, "nodes per cell": +(body.nodeCount / body.cellCount).toFixed(2), full: share(fill.filter((f) => f >= 1).length, body.cellCount),
    "8 equal masses": share(equal, body.cellCount), "cells per run": +(body.cellCount / runs).toFixed(1),
    "inner faces": faces, "4 equal": share(facesSame, faces), "2 by 2": share(facesHalf, faces),
    "contacts below 0.05": low.length, "of them on the bottom": flat.length,
  };
}));
