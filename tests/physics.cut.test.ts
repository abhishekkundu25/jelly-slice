import { expect, test } from "vitest";
import { firstDifference } from "../bench/cut-same.ts";
import { MOULDS, randomOf } from "../bench/cut-scenes.ts";
import { Body as ReferenceBody } from "../bench/reference-geometry/physics/body.ts";
import type { BodyShape, Vec3 } from "../src/core/types.ts";
import { createMould, createNugget, cutBody } from "../src/geometry/index.ts";
import { Body } from "../src/physics/body.ts";

test("bodies derive the same from every shape as the reference, bit for bit", () => {
  for (const shape of [...MOULDS.map((id) => createMould(id)), createNugget(0.3)]) {
    const random = randomOf(77);
    const shapes: BodyShape[] = [shape];
    for (let i = 0; i < 10; i++) {
      const piece = shapes.shift()!;
      const body = new Body(1, piece);
      const reference = new ReferenceBody(1, piece) as unknown as Record<string, unknown>;
      const same = Object.fromEntries(Object.keys(body).map((key) => [key, reference[key]]));
      expect(firstDifference({ ...body }, same)).toBeNull();
      const { nodeRest } = piece.lattice;
      const at = 3 * Math.floor((random() * nodeRest.length) / 3);
      const v = [random() - 0.5, random() - 0.5, random() - 0.5];
      const normal = v.map((x) => x / Math.hypot(...v)) as unknown as Vec3;
      const origin: Vec3 = [nodeRest[at], nodeRest[at + 1], nodeRest[at + 2]];
      const cut = cutBody({ id: 1, shape: piece, position: nodeRest, velocity: nodeRest }, { origin, normal, roughness: 0.05 * (i % 2), seed: i });
      shapes.push(...(cut ? cut.pieces.map((q) => q.shape) : [piece]));
    }
  }
});
