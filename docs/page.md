# The page

`src/ui` is everything around the jelly. It only listens to the events of `src/game/contract.ts`, and `src/main.ts` joins it to the arena, the rules and the sound.

| File | What |
|---|---|
| `flow.ts` | Where the game is between title and next round, with all the times. No page, no clock, tested |
| `lobby.ts` | The jellies on the title and after a round. Gravity stays on and they are held against it, so letting go starts everything |
| `hud.ts`, `pops.ts`, `digits.ts` | Score, hearts, the star that fills, and what pops up at a cut |
| `card.ts` | The end of a round |
| `panel.ts`, `settings.ts` | Pause and settings, which are one panel |
| `letters.ts`, `jelly.ts` | Our own letters, and how they look like jelly |
| `places.ts` | Where things stand in a tall, a low and a wide picture |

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

`src/sw.js` keeps the built game for when there is no net. It only runs in a build, and only on https or localhost.
