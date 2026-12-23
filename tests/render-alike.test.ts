import { describe, expect, it } from "vitest";
import { alike } from "../src/render/alike";

describe("alike", () => {
  const knife = { type: "knife", edge: [0, 1, 0], length: 3.2 };

  it("overlooks small differences at any depth", () => {
    expect(alike(knife, { ...knife, edge: [0, 1.00001, 0] }, 5e-5)).toBe(true);
    expect(alike(knife, { ...knife, edge: [0, 1.0001, 0] }, 5e-5)).toBe(false);
  });

  it("tells kinds, flags and lengths apart", () => {
    expect(alike(knife, { ...knife, type: "spatula" }, 1)).toBe(false);
    expect(alike({ pressed: true }, { pressed: false }, 1)).toBe(false);
    expect(alike([1, 2], [1, 2, 3], 1)).toBe(false);
  });

  it("knows nothing from something", () => {
    expect(alike(null, null, 0)).toBe(true);
    expect(alike(null, knife, 1)).toBe(false);
    expect(alike(knife, null, 1)).toBe(false);
  });

  it("never takes a number that is none for the same", () => {
    expect(alike(NaN, NaN, 1)).toBe(false);
  });
});
