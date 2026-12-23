# The arena

`src/arena` tosses, flies, cuts and pours real jelly. `JellyArena` implements `Arena` of `src/game/contract.ts`.

## Places
A metre of the arena is a unit of the engine. A jelly of size 1 is about 2 wide. The eye is at (0, 0, `EYE`) and looks at (0, 0, 0). A `Spot` lies in the plane z = 0. Jellies fly in layers a little before and behind that plane, so that two that cross do not run into each other, and `from`, `peak` and all spots in events are where that is seen from the eye. `half` follows the window: about 4.5 high, or 4 wide on a phone that is held upright.

## Play a script without a window
`node scripts/arena.mjs play.mjs --shots 30,52 --out folder` plays a script in a headless browser, frame by frame, saves pictures and prints the events. The script exports a function of `half` that returns how many frames there are, and what is done before each:

```js
export default (half) => ({
  frames: 90,
  at: (frame) => ({
    0: { commands: [{ kind: "toss", toss: { id: 1, mould: "cube", flavour: "lime", liquid: "honey", size: 1, from: { x: 0, y: -6 }, peak: { x: 0, y: 2 }, spin: 0.3, hazard: false, delay: 0 } }] },
    50: { strokes: [["start", { x: -4, y: 2 }], ["move", { x: 4, y: 2 }]] },
  })[frame],
});
```

By hand: open the page with `?driven`, so that nothing happens by itself, and use `arena.do(...)`, `arena.stroke(...)` and `page.frame(1 / 60)` (in the development server only). Tests need no browser at all: `new JellyArena(scene)` takes anything with the four functions of `Scene`, see `tests/arena.test.ts`.
