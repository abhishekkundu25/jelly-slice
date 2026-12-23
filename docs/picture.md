# The picture

`src/render/sky.ts` draws jelly in front of deep space, `src/render/lights.ts` draws light over it, and `src/show` turns what happens in the game into both. `openArena` puts them together and feeds the show with the arena and the blade. The caller only passes on what the rules say, with `page.show.hear(events, 0)`, and may set `page.show.still` for somebody whom motion makes sick.

## A frame
1. **Faces.** Front and back faces of all jelly and liquid, then the same for what lies behind them at half the size. Each pixel holds a normal, a depth, and the place in the jelly at rest.
2. **Behind.** Mist from one baked picture, stars, the world below, light behind gifts and hazards, and the jelly of the second layer. Half the size.
3. **Jelly** (`shaders/air/jelly.frag.glsl`). A ray is bent, finds the back face by comparing depths in up to five steps, and goes out into a baked room of lights that nobody sees (`room.frag.glsl`): a large one behind and above, a window over the shoulder, a cyan and a pink one from the sides. Jelly also gets a little of the last picture, far out of focus, so colours spill over to neighbours. It is developed to the colours of the screen here already.
4. **Bloom** from a quarter of the size on, then one pass that smooths edges and enlarges.
5. **Lights** at the full size of the screen, always: the trail, flashes, drops, rings. Each spark knows its whole way at birth.

The renderer of Jelly Lab (`stage.ts`) is still there for the table and is no part of the game.

## What must stay true
- **Nothing in the plane of the blade moves by itself.** The eye moves behind a window (`eye.ts`), so drift, shake and push show in the depth only.
- **The jelly is the brightest thing**, and effects do not cover halves or liquid. Light with some size goes behind the jelly (`Mood.breaths`), and only thin things go over it.
- **Whatever shines is a gift, and only hazards have hard rings, thorns and a beat.** They can be told by shape and motion without any colour.
- **The blade is in the picture of the frame in which the pointer moved.**

Numbers to tune by hand are in `src/show/feel.ts`.

## When a machine is too slow
`DETAILS` in `sky.ts` has five steps. They take away resolution of the jelly first, then seeds, bubbles and exact rays, then triangles of the liquid. The blade, the drops and the number of jellies always stay. `src/app/governor.ts` goes down after 0.6 seconds of late frames, by two steps if they are far off, and tries a better one again after 30 seconds. Phones begin at the second step.

## GPU time
A frame alone after the GPU has rested, least of 25, on an M6 with four other programs at work. "Before" is the renderer of Jelly Lab in its sky mode.

GPU_TABLE
