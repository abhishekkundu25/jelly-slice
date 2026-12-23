# Jelly Slice (working title)

A game for the browser, on computers and phones. Jellies fly up, and you cut them with a swipe. They are real: each one is a soft body that is really cut where the blade goes, and what is in it really runs out.

The user's words: "create a game like fruit ninja but all the jelly goodness that we have all the optimisations we have done but more, it should be a genuinely addictive experience", "same physics and dynamics stuff from this repo but optimized for smooth addictive gameplay".

## What it is to feel like
1. **The cut is the reward.** Blade down, jelly apart, in the same frame. The two halves part, wobble, and the liquid between them stretches and snaps. Every cut must be worth looking at, also the thousandth.
2. **One more go.** A round takes one to three minutes. From the last heart lost to the next first cut: less than two seconds.
3. **You get better, and see it.** Luck decides little. What went wrong was your own fault, and you know what it was.
4. **It breathes.** Waves come and go. Between two storms there is a moment to look.

Fun is the only hook. No fake timers, no begging, no lives to wait for, no ads, no loot, no dark patterns.

## The round
- Jellies are tossed from below. Miss a whole one and a heart is gone, of three. Some things must not be cut: that costs a heart too, and one sees at a glance which they are.
- A piece can be cut again. More cuts, more points, smaller pieces are worth more.
- Two or more in one stroke is a combo. A cut through the middle ("clean") counts more.
- Liquid that is set free fills a meter. When it is full, a star flies up, and who cuts it switches gravity off: **weightless**. For some seconds everything hangs in the air, the picture goes quiet and wide, liquid stretches between the pieces, and you cut as much as you can. Then gravity comes back with a bang and all of it falls. This is the heart of the game, and what no other has.
- When to cut the star is up to you. The more whole jellies are in the air at that moment, the longer it lasts.
- It gets harder in waves, not in a straight line.

[rules.md](rules.md) has all of it, with the reasons and the numbers.

## The look
Dark and deep, so that jelly glows: night blue and violet, stars and mist far behind, with light from behind through the jelly. Never a flat background, never busy. The interface is small, round and friendly. Everything can be read on a phone held in one hand.

It is a game of its own: no names, pictures, sounds, words or characters of Fruit Ninja or any other game.

## Speed
60 frames per second on a computer and on a phone of the last four years, 120 where the screen has them. The answer to a swipe comes in the next frame, always. When it gets too much, detail goes in this order: liquid far from the blade, pieces about to leave, resolution, particle size. Never the blade, never the number of jellies that the rules want.

## Parts
`src/game/contract.ts` says how they talk to each other. Each part has one owner.

| Part | Where | What |
|---|---|---|
| Arena | `src/arena/`, and the engine under it: `src/physics`, `geometry`, `liquid`, `worker`, `native` | Tosses, flies, cuts and pours real jelly |
| Rules | `src/game/` | Waves, points, combos, hearts, weightless, difficulty. Pure and tested by players made of code |
| Picture | `src/render/`, `src/show/` | Backdrop, light, blade, effects, camera |
| Sound | `src/sound/` | Music that follows the game, effects, mix |
| Page | `src/ui/`, `src/main.ts`, `index.html` | Loading, title, score, end of a round, settings, phones |

The engine comes from Jelly Lab (`~/repos/jelly-lab`, 89eb274). Parts of that which the game does not need are still here and do no harm.
