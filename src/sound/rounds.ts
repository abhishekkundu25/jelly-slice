import type { GameEvent, LiquidId } from "../game/contract";
import { random } from "./random";
import { pulse, themes, touch } from "./tuning";

export function script(name: string) {
  const lengths: Record<string, number> = { round: 60, cuts: 17, combo: 5, storm: 3, grades: 14, star: 10, burr: 4 };
  const seconds = Object.hasOwn(themes, name) ? 19 : lengths[name] ?? 7;
  const frames = Array.from({ length: seconds * 60 }, (): GameEvent[] => []);
  const r = random(5678);
  const add = (at: number, event: GameEvent) => frames[Math.round(at * 60)]?.push(event);
  const liquids: (LiquidId | null)[] = [null, "honey", "cherry", "raspberry"];
  const spot = (x: number) => ({ x, y: r() * 2 - 0.6 });
  const start = { kind: "round", phase: "start", score: 0, best: 650 } as const;
  const step = { kind: "step", id: "line2", text: "2 in one stroke", at: { x: 0, y: 1 } } as const;
  const over = { kind: "round", phase: "over", score: 732, best: 732 } as const;
  function strike(time: number, id: number, stroke: number, x: number, depth = 1, hazard = false) {
    const at = spot(x);
    const liquid = hazard ? null : liquids[(id - 1) % 4];
    const whole = 0.59 ** (depth - 1);
    const first = whole * (0.18 + r() * 0.4);
    const speed = 5 + 38 * r();
    add(time, { kind: "cut", time, id, stroke, at, speed, whole, parts: [first, whole - first],
      depth, liquid, flavour: "", hazard, spills: liquid !== null, nick: at });
    if (name === "round") {
      add(time, { kind: "splash", time, at, liquid, strength: whole * speed / touch.fast });
      if (liquid) add(time + 0.042, { kind: "gush", time: time + 0.042, at, liquid, strength: 0.6 + 0.4 * r() });
    }
  }
  if (Object.hasOwn(themes, name)) {
    add(0, start);
    add(0, { kind: "heat", level: 0.39 });
    add(16 * 60 / pulse.bpm, { kind: "heat", level: 0.77 });
    add(32 * 60 / pulse.bpm, { ...over, score: 0 });
  } else if (name === "grades") {
    const at = { x: 0, y: 0.32 };
    for (let i = 0; i < 15; i++) {
      const time = 0.25 + i * 0.9, share = [0.052, 0.251, 0.497][i % 3];
      add(time, { kind: "cut", time, at, nick: at, stroke: i, id: i + 1, speed: 32, depth: 1,
        whole: 1, parts: [share, 1 - share], liquid: "cherry", flavour: "lime", hazard: false, spills: share > 0.1 });
      add(time, { kind: "splash", time, at, liquid: "cherry", strength: 0.8 });
      if (share > 0.1) add(time + 1 / 60, { kind: "gush", time: time + 1 / 60, at, liquid: "cherry", strength: 0.5 });
    }
  } else if (name === "burr") {
    add(0.1, { kind: "tossed", time: 0.1, at: spot(-1), id: 1, size: 1, hazard: true });
    strike(0.4, 1, 1, -0.9, 1, true);
    add(1, { kind: "tossed", time: 1, at: spot(1.5), id: 2, size: 1, hazard: true });
    add(1.6, { kind: "awake", id: 2, at: spot(0.9) });
    add(2.8, step);
  } else if (name === "cuts") {
    for (let i = 0; i < 20; i++) strike(0.2 + i * 0.82, i + 1, i, (i % 4 - 1.5) * 1.36, 1 + Math.floor(i / 4));
  } else if (name === "combo") {
    for (const [i, frame] of [0, 1, 1, 2, 3].entries()) {
      const at = { x: (i - 2) * 1.2, y: 0.6 }, time = 0.25 + frame / 60;
      add(time, { kind: "cut", time, id: i + 1, at, nick: at, stroke: 1, speed: 45, whole: 1, parts: [0.49, 0.51],
        depth: 1, liquid: "cherry", spills: true, hazard: false, flavour: "lime" });
      if (i === 3) add(time, { kind: "charge", level: 0.84 });
    }
    for (let i = 0; i < 8; i++) strike(2 + i * 0.18, i + 6, 2, (i - 3.5) * 0.72, 1 + i % 2);
    add(3.32, { kind: "combo", count: 8, at: spot(2.5) });
  } else if (name === "star") {
    for (let i = 1; i <= 5; i++) add(i * 0.32, { kind: "hold", count: i, at: spot(i - 3) });
    for (const [i, cuts] of [0, 5, 24, 64].entries()) {
      add(2.5 + i * 2, { kind: "rush", phase: "end", seconds: 0, cuts });
    }
  } else if (name === "storm") {
    add(0, start);
    add(0, { kind: "heat", level: 1 });
    for (let i = 0; i < 20; i++) strike(1, i + 1, 1, 0);
    add(1, { kind: "rush", phase: "end", seconds: 0, cuts: 64 });
  } else if (name === "end" || name === "best") {
    add(0, start);
    add(0, { kind: "heat", level: 0.9 });
    strike(0.58, 2, 3, -1.2);
    strike(0.82, 3, 3, 1.1);
    add(2, { kind: "miss", left: 0, at: spot(-1) });
    add(2, name === "end" ? { ...over, score: 585, best: 650 } : over);
  } else {
    add(0, { ...start, phase: "ready" });
    add(1.38, start);
    for (let i = 0; i < 110; i++) {
      const t = i * 0.5;
      add(t + 1.4, { kind: "heat", level: Math.min(1, t / 53 + 0.2 * Math.sin(t * 0.72) ** 2) });
    }
    let id = 1;
    let stroke = 1;
    for (let t = 2.8; t < 54.5; t += 2.25 - 0.026 * t + 0.4 * r()) {
      if ((t > 28.7 && t < 31.7) || (t > 36.4 && t < 41.3) || (t > 44.6 && t < 47.5)) continue;
      const floating = t >= 31 && t < 39;
      const count = floating ? 6 : 1 + Math.floor(r() * (1.2 + t * 0.05));
      const step = floating ? 0.178 : 0.126;
      const direction = r() < 0.5 ? -1 : 1;
      add(t - 0.13, { kind: "stroke", phase: "start", stroke, time: t - 0.13, at: spot(-2 * direction) });
      for (let i = 0; i < count; i++) {
        const time = t + i * step;
        const x = (i - (count - 1) / 2) * 0.94 * direction + r() - 0.5;
        add(time - 0.69, { kind: "tossed", id, time: time - 0.69, at: spot(x), size: 0.63 + 0.51 * r(), hazard: false });
        add(time - 0.085, { kind: "blade", time: time - 0.085, at: spot(x), speed: 11 + r() * 14 });
        strike(time, id, stroke, x, 1 + (i % 3));
        const exit = floating ? 39.6 + i * 0.065 : time + 1.12;
        add(exit, { kind: "lost", id, time: exit, wasCut: true, hazard: false });
        id++;
      }
      const end = t + count * step;
      add(end, { kind: "stroke", phase: "end", stroke, time: end, at: spot(2 * direction) });
      stroke++;
    }
    for (const t of [10.2, 20.3, 45.1]) {
      add(t, { kind: "tossed", time: t, id: 200, hazard: true, at: spot(-2.1), size: 1 });
      if (t === 10.2) strike(10.5, 200, 110, -1.8, 1, true);
      else add(t + 0.6, { kind: "awake", id: 200, at: spot(-1.6) });
      if (t === 20.3) {
        strike(21, 3, 120, -1.2, 2);
        strike(21, 200, 120, -1.5, 1, true);
        add(21, { kind: "ouch", at: spot(-1.5), left: 2 });
      }
      add(t + 1.37, { kind: "lost", time: t + 1.37, id: 200, hazard: true, wasCut: t !== 45.1 });
    }
    add(15.2, step);
    add(13.1, { kind: "blade", at: spot(0), time: 13.1, speed: 25 });
    add(13.2, { kind: "stroke", phase: "end", at: spot(2), stroke: 130, time: 13.2 });
    add(28.6, { kind: "charge", level: 0.82 });
    add(29, { kind: "charge", level: 1 });
    add(29.1, { kind: "tossed", id: 201, time: 29.1, at: spot(0), size: 1, hazard: false });
    for (let i = 1; i <= 5; i++) {
      const at = { x: 0.25, y: 1.5 }, time = 29.1 + i * 0.28, id = 202 + i;
      add(time, { kind: "tossed", id, time, at: { x: i - 3, y: -2 }, size: 0.7, hazard: false });
      add(time, { kind: "hold", at, count: i });
      add(39.8, { kind: "lost", id, time: 39.8, wasCut: false, hazard: false });
    }
    strike(31, 201, 180, 0);
    add(31, { kind: "charge", level: 0 });
    add(31, { kind: "rush", phase: "start", seconds: 8, cuts: 0 });
    add(39.7, { kind: "lost", id: 201, time: 39.7, wasCut: true, hazard: false });
    const cuts = frames.slice(31 * 60 + 1, 39 * 60).flat().filter(e => e.kind === "cut").length;
    add(37.3, { kind: "rush", phase: "ending", seconds: 1.7, cuts });
    add(39, { kind: "heart", left: 3, at: spot(0) });
    add(39, { kind: "rush", phase: "end", seconds: 0, cuts });
    add(44.1, { kind: "tossed", id: 202, time: 44.1, at: spot(-0.85), size: 1, hazard: false });
    add(46.1, { kind: "lost", id: 202, time: 46.1, wasCut: false, hazard: false });
    add(46.1, { kind: "miss", left: 2, at: spot(-0.85) });
    add(49.5, { kind: "score", score: 660, gain: 35, word: null, at: spot(1.1), why: "cut" });
    add(52.4, { kind: "miss", left: 1, at: spot(1.5) });
    add(56.1, { kind: "miss", left: 0, at: spot(1) });
    add(56.1, over);
  }
  return frames;
}
