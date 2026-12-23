import { describe, expect, it } from "vitest";
import { createMould } from "../src/geometry/index.ts";
import { layOut, MOST_JELLIES, MOULDS } from "../src/field/layout.ts";
import { createLevels } from "../src/field/levels.ts";
import { createWaves } from "../src/field/waves.ts";

const homes = layOut({ z: 9.5, nearest: 6.6, halfWidth: 0.43 });

describe("layout of the field", () => {
  it("keeps the jellies apart and starts with the nearest", () => {
    expect(homes).toHaveLength(MOST_JELLIES);
    let closest = Infinity;
    homes.forEach((a, i) => homes.slice(i + 1).forEach((b) => (closest = Math.min(closest, Math.hypot(a.x - b.x, a.z - b.z)))));
    expect(closest).toBeGreaterThan(2.6);
    expect(homes[0].z).toBeGreaterThan(homes.at(-1)!.z);
  });

  it("numbers the jellies of each mould without gaps", () => {
    MOULDS.forEach((_, mould) => {
      const slots = homes.filter((home) => home.mould === mould).map(({ slot }) => slot);
      expect(slots).toEqual(slots.map((_, i) => i));
    });
  });
});

it("a wave kicks every jelly in range exactly once, the near ones first and hardest", () => {
  const waves = createWaves(() => homes);
  waves.add({ x: 1, z: -5, speed: 30, strength: 10, range: 20 });
  const kicked: number[] = [], speeds: number[] = [];
  while (waves.count > 0) {
    waves.advance(1 / 60, 500, (jelly, { velocity }) => {
      kicked.push(jelly);
      speeds.push(velocity[1]);
    });
  }
  const far = (i: number) => Math.hypot(homes[i].x - 1, homes[i].z + 5);
  const near = homes.slice(0, 500).map((_, i) => i).filter((i) => far(i) < 20);
  expect(kicked.toSorted((a, b) => a - b)).toEqual(near);
  expect(far(kicked[0])).toBeLessThan(far(kicked.at(-1)!));
  expect(speeds[0]).toBeGreaterThan(speeds.at(-1)!);
});

describe("levels of detail", () => {
  const { surface } = createMould("bear");
  const { order, indices } = createLevels(surface, [Infinity, 1800, 150]);

  it("hold no more triangles than asked for, and only the first vertices", () => {
    expect(indices[0]).toHaveLength(surface.indices.length);
    expect(indices[1].length / 3).toBeLessThanOrEqual(1800);
    expect(indices[2].length / 3).toBeLessThanOrEqual(150);
    expect(new Set(order).size).toBe(surface.rest.length / 3);
    const used = new Set(indices[2]);
    expect(Math.max(...used)).toBe(used.size - 1);
  });

  it("stay closed and keep most of their volume", () => {
    const volume = (level: Uint32Array) => {
      let sum = 0;
      for (let i = 0; i < level.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => Array.from(surface.rest.subarray(3 * order[level[i + k]], 3 * order[level[i + k]] + 3)));
        sum += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
      }
      return sum;
    };
    for (const level of indices) {
      const edges = new Set<string>();
      for (let i = 0; i < level.length; i++) edges.add(`${level[i]} ${level[i % 3 === 2 ? i - 2 : i + 1]}`);
      for (const edge of edges) expect(edges.has(edge.split(" ").reverse().join(" "))).toBe(true);
      expect(Math.abs(volume(level) / volume(indices[0]) - 1)).toBeLessThan(0.2);
    }
  });
});
