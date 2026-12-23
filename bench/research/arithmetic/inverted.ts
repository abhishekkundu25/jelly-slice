// Usage: node bench/research/arithmetic/inverted.ts
// Cells that turn inside out in each scene, and the largest strain. A kernel that takes det F from S loses its sign.
import { FRAME, SCENARIOS } from "../../scenarios.ts";
import { reference } from "./world.ts";

console.table(SCENARIOS.map((scene) => {
  const world = reference();
  scene.setUp(world);
  let inverted = 0, all = 0, least = Infinity, most = 0;
  const step = world.substep.bind(world);
  world.substep = (remaining) => {
    step(remaining);
    const { x, cells } = world.pool;
    for (const body of world.list) {
      if (body.asleep) continue;
      const scale = 1 / (4 * body.shape.lattice.cellSize);
      for (let c = body.firstCell; c < body.firstCell + body.cellCount; c++) {
        const F = [1, 2, 4].map((bit) => [0, 1, 2].map((a) => {
          let sum = 0;
          for (let k = 0; k < 8; k++) sum += (k & bit ? scale : -scale) * x[3 * cells[8 * c + k] + a];
          return sum;
        }));
        const [u, v, w] = F;
        const det = u[0] * (v[1] * w[2] - v[2] * w[1]) + u[1] * (v[2] * w[0] - v[0] * w[2]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
        all++;
        if (det <= 0) inverted++;
        least = Math.min(least, det);
        most = Math.max(most, ...F.map((f) => Math.hypot(...f)));
      }
    }
  };
  for (let f = 0; f < scene.frames; f++) { scene.act?.(world, f); world.step(FRAME); }
  return { scene: scene.name, "cell-substeps inside out": inverted, of: all, "least det F": +least.toFixed(3), "longest side": +most.toFixed(2) };
}));
