# Jelly Slice sound

The blade plays the tune. The tear follows the hand, with a low thump for size. Speed sharpens the edge. A sealed graze has a thin, dry skin. A fragment too small to cut pops once and earns no note. An open pocket adds bubbles, a splash and a different starting pitch for each filling. A clean first cut gets a quiet octave 52 ms later, at most once every 180 ms.

Cuts climb in E-flat pentatonic. The first note may wait up to 5 ms for the beat. In a fast swipe the next notes sit at least 38 ms apart, up to 160 ms behind the hand. The meter and octave make way for a run. A burr takes the first 80 ms.

**Moon Jelly** opens the title and leads the band. **Skip** answers in short syncopations, **Drift** in longer spaces. Heat adds a backbeat and more motion. The band keeps time across empty waves. On one heart, a soft double pulse follows the rim of the planet at 63 beats per minute and recedes. On the last loss the heart breaks, then the card melody enters at 700 ms.

A waiting star gets a rising tick for each whole target it would catch, up to five. Weightlessness trades bass and drums for sustained keys, wide echoes and ringing cuts. Three falling notes count down to the impact. The first blow stays constant. More cuts bring more pieces striking the rim from both sides. The last tap follows the halfway point of the falling jellies. E-flat resolves when five in six have left the picture, 740–900 ms after impact. Those limits also cover missing exit events. A fall with zero cuts keeps just the impact. The band waits for a fresh toss.

## Page

Call `createSound(seed?)` from `src/sound` while loading so the worker can prepare the sounds. Call `unlock()` on the title gesture. Send arena and rules events together to `hear(events, dt)` every frame, including empty ones. The music follows the audio clock.

Call `pause()` when play stops and `resume()` at the end of the count. Both can be repeated. A visible page keeps the device awake. Playing voices hold their sample positions and pending notes keep their delays. While paused, `button()`, `setMusic(level)` and `setEffects(level)` preview through a separate path. Levels run from 0 to 1. Use `setMuted(boolean)` for both and `dispose()` on teardown.

Hidden tabs suspend the context. Returning to the page wakes it independently of the count. Local HTTP without worklets uses native buffer sources. Both paths share voice priorities, ducking, stereo echoes, bass filter and soft peak limit.

## Tuning and checks

Edit `src/sound/tuning.ts`. Use `mix` for levels, space and headroom, `touch` for speed and depth, `liquid` for fillings and `pulse` for timings, pitches and heat thresholds. The sound recipes and instrument envelopes follow. `pulse.tune` selects `moon`, `skip` or `drift`. Theme pairs give a sixteenth within the bar and semitones above E-flat.

Run `node src/sound/listen.mjs` for seeded offline 48 kHz stereo WAVs and FFmpeg loudness and true peaks in `.builds/listen/`. The 60-second round floats from 31 to 39 seconds. The cuts cycle through plain, honey, cherry and raspberry at five sizes. The grades repeat graze, good, clean five times on cherry. The combo starts with five contacts in 50 ms, then eight spaced cuts. The star plays the five ticks and landings for 0, 5, 24 and 64 cuts.

Use `--check` for pause, previews, resume and cancellation. Use `--webkit round storm` or `--native round storm` to compare engines and `--pace play storm` to time scheduling at 60 Hz.
