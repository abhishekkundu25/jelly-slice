# The arena

`src/arena` tosses, flies, cuts and pours real jelly. `JellyArena` implements `Arena` of `src/game/contract.ts`. `openArena` in `page.ts` puts it on a canvas and lets one finger at a time hold the blade (`fingers.ts`).

## Places
A metre of the arena is a unit of the engine. A jelly of size 1 is about 2 wide. The eye is at (0, 0, `EYE`) and looks at (0, 0, 0). A `Spot` lies in the plane z = 0. `half` follows the window: 4.5 high, or 4 wide on a phone that is held upright.

Jellies fly in five layers (`LAYERS`), and hazards in two more, so that two that cross do not run into each other. One that flies farther away is larger, faster and falls faster, by just as much as makes it look as if it flew in the plane z = 0. So `from`, `peak`, `size` and all spots in events are what one sees.

## How it works
- **`flight.ts`** moves the jelly (`native/src/flight.rs`). It is the elastic sweep of the table without contacts, sleep and welds, with four steps in a frame. Each body has a block of its own in memory that never moves while others come and go.
- **`blade.ts`** finds what a stroke cuts. It looks at the way of the blade from the middle of each jelly, which moves too, so nothing slips through between two frames. It needs no engine, only outlines. A piece that the blade has just made is safe until the blade leaves it or turns.
- **`index.ts`** makes the cuts, before the jelly moves on in the same frame. So a swipe shows in the next picture. When the cuts of a frame take more than 5 ms (`CUT_TIME`) the rest follows in the next frames, seen from where the jelly was then. One cut is always made. Each cut still belongs to the stroke that made it.
- **`feel.ts`** has every number that one feels. Tune it by hand. Gravity is that of `src/game/tuning.ts`.
- **`moulds.ts`** makes the shapes on a thread of their own while the page starts. `openArena(...).ready` says when all is prepared. That takes about 0.4 seconds, in which a cut is rehearsed where nobody sees it. Before that one can play, but a first toss may stutter.

The liquid is that of `src/liquid`, with `Liquids.sky` set: no table, liquid falls as fast as jelly, a pocket comes loose as soon as it is cut, both halves lend their liquid to the gap between them, and what leaves the picture is gone. There are 1600 particles at most, and their size follows that of the jellies in the picture, so that a jelly is as many of them on every screen. Each opening gets an eighth of the 1600 if it needs so many, and the lowest ones in the picture make room. The two sides of a cut share what is free by their volume. When that is too little for a pocket, only its liquid next to the cut comes out, packed as densely as ever, and the rest is lost: thin liquid does not hold together, and bursts into crumbs (`tests/arena.liquid.test.ts` counts them). If the thread of the liquid falls behind, there are 800 larger ones from then on.

The stage has a mode for all of this, `createStage(canvas, { sky: true })`, which defines `AIRBORNE` in the shaders: no table, no mirror, no light maps and no seams. There a pocket has the number of its jelly in the code of a vertex, see `code.glsl`, so 48 pieces can show their pocket.

## What it can do
At 60 frames per second on an M6, 1440 by 900 at two pixels, everything filled. Milliseconds of script on the main thread.

| | Mean | p95 | Worst | Frames of 600 over 16.7 ms |
|---|---|---|---|---|
| 5.3 whole, 19 pieces, 8 cuts in a second | 2.2 | 4.5 | 7.8 | 0 |
| 5.5 whole, 16 pieces, page and workers slowed 4 times | 8.5 | 13.9 | 21.3 | 4 |
| 5 whole, 35 pieces, 20 cuts in a second | 3.2 | 6.6 | 9.6 | 0 |

Loose liquid takes 4 ms in a frame on its own thread. The picture shows it one frame old, and about two on the slowed machine, moved to where it should be by then.

`node scripts/arena-load.mjs` measures it. `--slow 4` slows page and workers, `--whole`, `--pieces` and `--cuts` set the load, `--profile --heavy 5` lists what takes the time in long frames. It counts no time of the GPU.

## How many pieces
`MOST_PIECES` in `feel.ts` is 18, or 12 on a phone that is held upright, and in between by the shape of the picture. When there are more, the oldest shrink away in 0.2 seconds, but none in its first 0.6 seconds (`FRESH`). So there can be more for a moment: 32 was the most in the rounds of docs/rules.md. Whole jellies do not count and never go. Without gravity pieces also drift back (`FLOAT_BACK`), so that whole jellies hang in front of them.

A toss always comes when it is due. If there were no room for it, the oldest pieces would go at once. A piece below `SMALLEST` is not cut but bursts, with the event `burst`.

A hazard has layers of its own in front of everything (`HAZARD_LAYERS`). It burns out in 0.4 seconds when it is hit, and when gravity goes off. What was tossed without gravity and has not come when gravity returns never comes, and is told as `lost`.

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

By hand: open `/arena.html`, in which nothing happens by itself, and use `arena.do(...)`, `arena.stroke(...)` and `page.frame(1 / 60)`. Tests need no browser at all: `new JellyArena(scene)` takes anything with the four functions of `Scene`, see `tests/arena.test.ts`. Set `cutTime` to Infinity there, or a slow machine spreads the cuts over more frames.
