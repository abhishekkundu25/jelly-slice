import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Herd } from "../src/render/herd";

let next = 0;
/** A strip of triangles whose numbers no other jelly has. */
function jelly(vertices: number) {
  const numbers = (size: number) => Float32Array.from({ length: size * vertices }, () => next++);
  return {
    position: numbers(3), normal: numbers(3), rest: numbers(3), code: numbers(1), gap: numbers(1),
    indices: Uint32Array.from({ length: 3 * (vertices - 2) }, (_, i) => Math.floor(i / 3) + (i % 3)),
  };
}
type Jelly = ReturnType<typeof jelly>;

/** What the triangles of the herd show, corner by corner. */
function drawn({ mesh: { geometry } }: Herd): number[][] {
  const { start, count } = geometry.drawRange;
  return Array.from(geometry.index!.array.slice(start, start + count), (v) => corner(geometry.attributes as Record<string, THREE.BufferAttribute>, v));
}
const corner = (buffers: Record<string, { array: ArrayLike<number> }>, v: number) =>
  ["position", "normal", "rest"].flatMap((name) => [0, 1, 2].map((c) => buffers[name]!.array[3 * v + c]!)).concat(["code", "gap"].map((name) => buffers[name]!.array[v]!));
const expected = (jellies: Jelly[]) => jellies.flatMap(({ indices, ...buffers }) =>
  Array.from(indices, (v) => corner(Object.fromEntries(Object.entries(buffers).map(([name, array]) => [name, { array }])), v)));

describe("all jellies in one mesh", () => {
  it("shows every jelly in the order in which it came, while they come, go and move", () => {
    const herd = new Herd();
    const [a, b, c, d] = [jelly(5), jelly(9), jelly(4), jelly(40)] as const;
    herd.update();
    expect(herd.mesh.visible).toBe(false);
    herd.add(1, a);
    herd.add(2, b);
    herd.add(3, c);
    herd.update();
    expect(drawn(herd)).toEqual(expected([a, b, c]));
    herd.remove(1);
    b.position[4] = -1;
    herd.move(2);
    c.gap[2] = -2;
    herd.changeGap(3);
    herd.update();
    expect(drawn(herd)).toEqual(expected([b, c]));
    herd.add(4, d);
    herd.add(2, a);
    herd.update();
    expect(drawn(herd)).toEqual(expected([c, d, a]));
    for (const id of [2, 3, 4]) herd.remove(id);
    herd.update();
    expect(herd.mesh.visible).toBe(false);
  });

  it("sends only what has changed", () => {
    const herd = new Herd();
    const [a, b] = [jelly(6), jelly(7)];
    herd.add(1, a);
    herd.add(2, b);
    herd.update();
    const { position, gap, rest } = herd.mesh.geometry.attributes as Record<string, THREE.BufferAttribute>;
    for (const buffer of [position!, gap!, rest!]) buffer.clearUpdateRanges();
    herd.move(2);
    herd.update();
    expect(position!.updateRanges).toEqual([{ start: 18, count: 21 }]);
    expect(gap!.updateRanges).toEqual([]);
    expect(rest!.updateRanges).toEqual([]);
  });
});
