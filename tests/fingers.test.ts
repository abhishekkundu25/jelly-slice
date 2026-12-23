import { describe, expect, it } from "vitest";
import { Fingers, type Touch } from "../src/arena/fingers";

function hand() {
  const told: string[] = [];
  const fingers = new Fingers((phase, { x, y }) => told.push(`${phase} ${x},${y}`));
  const touch = (pointerId: number, clientX: number, clientY: number, timeStamp: number, isPrimary = pointerId === 1, pointerType = "touch"): Touch => ({ pointerId, clientX, clientY, timeStamp, isPrimary, pointerType });
  return {
    fingers, told, touch,
    down: (id: number, x: number, y: number, time: number, first?: boolean, type?: string) => fingers.down(touch(id, x, y, time, first, type)),
    move: (id: number, x: number, y: number, time: number) => fingers.move(touch(id, x, y, time), [touch(id, x, y, time)]),
    up: (id: number, x: number, y: number, time: number) => fingers.up(touch(id, x, y, time)),
  };
}

describe("the finger that has the blade", () => {
  it("keeps it while it moves, whoever else comes", () => {
    const { down, move, up, told } = hand();
    down(1, 0, 0, 0);
    move(1, 50, 0, 16);
    down(2, 300, 300, 20);
    move(2, 340, 300, 32);
    move(1, 100, 0, 33);
    up(1, 100, 0, 40);
    expect(told).toEqual(["start 0,0", "move 50,0", "move 100,0", "end 100,0"]);
  });

  it("loses it to one that moves while it rests, trembling a little", () => {
    const { down, move, told } = hand();
    down(1, 10, 700, 0);
    for (let time = 16; time < 400; time += 16) move(1, 10 + (time % 32 ? 2 : 0), 700, time);
    told.length = 0;
    down(2, 50, 200, 400);
    expect(told).toEqual([]);
    move(2, 70, 200, 416);
    move(2, 120, 200, 432);
    move(1, 11, 700, 433);
    expect(told).toEqual(["end 10,700", "start 50,200", "move 70,200", "move 120,200"]);
  });

  it("hands it over when it is lifted, as soon as the other one moves", () => {
    const { down, move, up, told } = hand();
    down(1, 0, 0, 0);
    down(2, 300, 0, 50);
    up(1, 5, 0, 60);
    move(2, 250, 0, 70);
    expect(told).toEqual(["start 0,0", "end 5,0", "start 300,0", "move 250,0"]);
  });

  it("does not hold it for ever when nobody says that it was lifted", () => {
    const { down, told } = hand();
    down(1, 0, 0, 0);
    down(7, 90, 0, 30, true);
    expect(told).toEqual(["start 0,0", "end 0,0", "start 90,0"]);
  });

  it("does not take the place of a pointer of another kind", () => {
    const { down, told } = hand();
    down(1, 0, 0, 0, true, "pen");
    down(7, 90, 0, 30, true, "touch");
    expect(told).toEqual(["start 0,0"]);
  });

  it("ends where it was last when the browser takes it away", () => {
    const { down, move, fingers, told } = hand();
    down(1, 200, 200, 0);
    move(1, 260, 200, 16);
    fingers.forget(1);
    fingers.forgetAll();
    expect(told).toEqual(["start 200,200", "move 260,200", "end 260,200"]);
  });
});
