# The picture

`src/render/sky.ts` draws jelly in front of deep space, `src/render/lights.ts` draws light over it, and `src/show` turns what happens in the game into both. `openArena` puts them together and feeds the show with the arena and the blade. The caller only passes on what the rules say, with `page.show.hear(events, 0)`, and may set `page.show.still` for somebody whom motion makes sick.

## A frame
1. **Faces.** Front and back faces of all jelly and liquid, then the same for what lies behind them at half the size. Each pixel holds a normal, a depth, and the place in the jelly at rest.
2. **Behind.** Mist from one baked picture, stars, the world below, light behind gifts and hazards, and the jelly of the second layer. Half the size.
3. **Jelly** (`shaders/air/jelly.frag.glsl`). A ray is bent, finds the back face by comparing depths in up to five steps, and goes out into a baked room of lights that nobody sees (`room.frag.glsl`): a large one behind and above, a window over the shoulder, a cyan and a pink one from the sides. Jelly also gets a little of the last picture, far out of focus, so colours spill over to neighbours. It is developed to the colours of the screen here already.
4. **Bloom** from a quarter of the size on, then one pass that smooths edges and enlarges.
5. **Lights** at the full size of the screen, always: the trail, flashes, drops, rings. Each spark knows its whole way at birth.

## The first 300 milliseconds
What hangs between the halves a tenth of a second after a cut is the best thing in the game, and everything makes room for it. The flash is over after 83 ms. The trail fades 2.6 times faster for a moment after a cut and when the blade is lifted, but its tip stays bright. Drops leave for the star after 100 ms, and the star fills when they get there. Numbers stand where neither the halves nor the falling liquid go (`beside` in `src/ui/pops.ts`). A clean cut has a golden star at each end of the face, never in the middle. After a graze (`cut.nick` far from `cut.at`) a bow of light leads from the blade to the real place, instead of a second line.

## Weightless
Every vertex knows how much life is in it (`gap` in the herd): 1 for a whole jelly, less for a piece. Pieces lose their light and take on the colour of the sky within a second and a half, in six steps, since each has to be sent. What is whole gets more light, a glow behind it, and is drawn before all pieces. When weight comes back all of that is undone at once, because the shaders multiply it with how weightless the world is.

**The end of it.** For 1.4 seconds pieces and liquid that fall do not pass the world but sink into its rim (`Mood.plunge`, `world.glsl`), which splashes and shines in their colours. The number of cuts swells in the middle and goes into the score. Only after that comes a word like "Clear sky", when it is true.

**Before it.** While the star flies, it has a beam for each jelly that it would catch, up to five (event `hold`). When it is cut, the beams fly to the meter, and the sky opens in clear space: what it caught stands below the score, the points for the cut itself are not said, and what was said before goes. Only "Full sky" stands beside the star. The star is tossed so that its face looks at the eye all the way (`FACE` in `src/arena/feel.ts`), and its colours run across that face. The meter beats with the three notes before the end.

## Burrs, and what was only nicked
**A burr sleeps** until the rules say `awake`: a dark thing with cold thorns and no ring. At that moment it flares up, its tips get hot, and the first ring leaves it, so that what one sees is what counts. Without that event it never lights up. The life of a hazard says what it is: `ASLEEP`, 1, or `BROKEN` and less.

**A piece that is nearly all of its jelly** (`NICKED` in `src/arena/index.ts`) looks whole, and one would go for it again. So its colour goes out within 0.3 seconds, and what is left is glass in the light of the night. Another good cut brings the colour back.

## Colours that show only in the cut
The shader knows flat bands along y that repeat, may wind around the middle, or lie as rings around it. It knows nothing else, and must not grow. But it gets the place of each vertex at rest from the page, and may be told another one. So `lays.ts` puts every vertex where its colour lies among the bands, once, when a piece is made: shells that follow the shape of the mould, a spiral, the face of a cat across a loaf, a stone. Outside and inside can differ, as a vertex knows whether it is skin. Neighbours in the jelly must be neighbours among the bands, or all colours between them show in a thin line. x and z stay where they are, because the shader compares distances. What has a lay cannot hold liquid, as the formula of the pocket needs the real place.

Seen from the side a cut shows nothing, so such halves open towards the eye like a book (`OPEN` in `src/arena/feel.ts`), and some moulds are tossed so that one sees their good side (`POSES`). New colours cost the GPU as much as the fruits or less. There is room for 32 media, and 30 are taken.

## The rim of the world
It smoulders with the heat of the round, beats while one heart is left, shines where pieces come down, and is gold for a moment at the second at which the best round so far has ended, if somebody sets `page.show.record`.

## Out of the way
The renderer writes down what is where in the picture (`sight.ts`). The page reads that: no number or word comes nearer to a hazard than 1.5 times its size, now or half a second ahead, and what lies there already fades at once. There is one large word at a time. The meter fades while something whole flies behind it.

## What must stay true
- **Nothing in the plane of the blade moves by itself.** The eye moves behind a window (`eye.ts`), so drift, shake and push show in the depth only, and in the jelly only a little of them (`FOLLOWS`), because the blade cuts as if the eye stood still and hazards fly far in front of its plane.
- **The jelly is the brightest thing**, and effects do not cover halves or liquid. Light with some size goes behind the jelly (`Mood.breaths`), and only thin things go over it.
- **Whatever shines is a gift, and only hazards have hard rings, thorns and a beat.** They can be told by shape and motion without any colour.
- **The blade is in the picture of the frame in which the pointer moved.**

Numbers to tune by hand are in `src/show/feel.ts`.

## When a machine is too slow
`DETAILS` in `sky.ts` has five steps. They take away resolution of the jelly first, then seeds, bubbles and exact rays, and in the last two the jelly that shows through other jelly, which is half of all triangles, and triangles of the liquid. The blade, the drops and the number of jellies always stay. `src/app/governor.ts` goes down after 0.6 seconds of late frames, by two steps if they are far off, and tries a better one again after 30 seconds. Phones begin at the second step. It has to be told how late a picture really was (`gap`), because the world never goes on by more than 1/30 s at once.

## GPU time
A frame alone after the GPU has rested, least of 25, on an M6 with four other programs at work. "Before" is the renderer of Jelly Lab, which is gone now.

| | 1280 x 800, double | before | 390 x 844, triple | before |
|---|---|---|---|---|
| Calm, 2 whole | 1.0 ms | 3.3 ms | 0.3 ms | 2.3 ms |
| Storm, 16 pieces, on a phone 9 | 2.0 ms | 7.4 ms | 0.6 ms | 5.0 ms |
| Worst, 42 pieces, on a phone 21 | 3.0 ms | 10.3 ms | 0.9 ms | 7.5 ms |

"Before" counts more pieces in a storm, 21 and 11, because the arena cut them otherwise then. At 60 pictures in a second the GPU slows down its clock, and the same frames take 1.5 to 3 times as long: 3.3 ms in calm and 4.4 ms in a storm on a computer, 1.5 and 2.9 ms on a phone's screen.

In the worst case the simplest step takes about half of the time of the best on a computer, and a third of it at the size of a phone, where it was half before the jelly behind jelly could be left out.
