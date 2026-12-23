# The page

`src/ui` is everything around the jelly. It only listens to the events of `src/game/contract.ts`, and `src/main.ts` joins it to the arena, the rules and the sound.

| File | What |
|---|---|
| `flow.ts` | Where the game is between title and next round, with all the times. No page, no clock, tested |
| `lobby.ts` | The jellies on the title and after a round. Gravity stays on and they are held against it, so letting go starts everything |
| `hud.ts`, `pops.ts`, `digits.ts` | Score, hearts, the star that fills, and what pops up at a cut |
| `card.ts`, `photo.ts` | The end of a round, and the picture of its longest line |
| `panel.ts`, `settings.ts` | Pause and settings, which are one panel |
| `letters.ts`, `jelly.ts` | Our own letters, and how they look like jelly |
| `places.ts` | Where things stand in a tall, a low and a wide picture |

## The end of a round
All times are `TIMES` in `flow.ts`. For 0.7 seconds the picture nearly stands still and goes dark around the place where the last heart was lost. Then the score counts for half a second or a little more, and what still flies is sent off. The blade is blunt from then on (`page.sharpen` in `src/arena/page.ts`): it shines and does not cut. It is sharp again 0.35 seconds after the number stands still, once the hand has rested for 0.3 seconds, or 1.5 seconds later for a hand that never rests. Only a stroke that begins after that starts the next round.

`photo.ts` copies the game's canvas 90 ms after the last cut of a line, in the same frame in which it was drawn. A browser throws that picture away afterwards.

## What the card says
`wordsOf` in `card.ts` chooses, and there are never more than three lines under the number: what was great (a feat of `src/game/steps.ts`, or a record), how close the record was, and the next feat. When one comes, another goes. `feats.ts` has the names of feats that are done.

The round of the day counts once. `days.ts` makes the week that its card shows, from the first day that was played on. A day that was missed is an empty place. The jelly of the day stands on the title, and on each card until its round was played. Later goes are practice and change nothing.

On the title one bead stands for each feat that is done, and an empty one for the next. How many there are in all is for finding out.

## Taps
A tap on the title cuts the jelly that waits. A tap in play makes a short stroke through the place of the finger, so it cuts one jelly and never a line.

A stroke belongs to one finger, see `src/arena/fingers.ts`. Another one gets the blade when the first is lifted or has rested for 80 ms, so a thumb on the edge of the phone stops nobody. In a pause and while it counts down the blade stands still as well (`page.halt`).

## When things go wrong
- **A file does not come.** The page loads itself again twice, then says so and waits for a tap. The script in `index.html` that does this has to run in old browsers too.
- **The browser or its GPU is too old.** The page says so. Without threads, worklets, storage or sound the game still runs.
- **The GPU is taken away**, as phones do with a page in the background. The round pauses, and `sky.ts` draws again what it draws only once. After 4 seconds without a GPU the page is loaded again.
- **The full jelly takes long to compile**, as on Windows, where Direct3D needs 10 seconds and more for it. After half a second the game asks for a simple one as well (`PLAIN` in `jelly.frag.glsl`), opens with that, and changes over on the title or after a round. If the GPU is lost right after the change, or there is none, it stays with the simple one.
- **Every frame fails** for a second. "The jelly got stuck" offers to start again.
- **A new version.** A visit always gets the newest page, and the stored one only if the net or the server fails or takes longer than 4 seconds. A page that stays open asks for a new version when somebody comes back to it (`src/app/version.ts`), and loads that when nobody plays.
- **Nobody is there.** The title is drawn 30 times a second after 8 seconds without a touch, and not at all after two minutes. In a pause nothing is drawn.

`node scripts/tough.mjs` tries all of this without a window in two minutes, `--in webkit` or `--in firefox` in other browsers.

## Rules it keeps
- While somebody plays, only transforms and opacities change. Digits are strips that move, and words are drawn once on a small canvas.
- `clear` of the rules is not passed on to the arena. What was cut to start the round falls out of the picture by itself.
- A frame counts as 1/30 s at most, for the arena and the rules alike.
- When the window changes its shape in a round, `fitted` in `main.ts` moves the tosses into the new picture.
- With less motion, `document.documentElement.dataset.motion` is `less`, for anybody who draws.

## To change it
- **The name**: `NAME` in `src/ui/index.ts`, `index.html` and `public/manifest.webmanifest`.
- **The first jelly, or how jelly looks**: run `node scripts/pictures.mjs`. The game then draws the jelly of the loading screen and its icons again.
- **The start**: each part begins with `await next(...)`, see `src/app/loading.ts`. Moulds are made on another thread, in the order of `MOULDS` in `main.ts`.

`src/sw.js` keeps the built game for when there is no net, without the large icons. It only runs in a build, and only on https or localhost.
