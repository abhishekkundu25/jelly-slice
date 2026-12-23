# Jelly Slice sound

The blade plays the tune. A cut starts with a tear, then the lips of the cut pull apart and a lower, softer thump gives the piece its size. The filling chooses the first note. Each further cut climbs in E-flat pentatonic, including rapid strokes and successive clean cuts. Only the note can wait for the beat, by at most 5 ms.

**Moon Jelly** is the call on the title and the main theme. **Skip** answers in short syncopations, **Drift** in longer spaces. The band picks changes, answers, rests and fills as it plays. Heat brings in a backbeat and more motion. During weightlessness the bass and drums give way to sustained keys, wider echoes and ringing cuts. Three falling notes announce the landing.

## Page

Create `createSound(seed?)` from `src/sound` during loading. A worker prepares the bank then. Call `unlock()` on the title gesture, before gameplay. Send arena and rules events together to `hear(events, dt)` every frame, including empty ones. The music follows the audio clock. Call `button()` on a press, `setMusic(level)` and `setEffects(level)` with 0–1, `setMuted(boolean)` for both, and `dispose()` on teardown.

The worklet plays the bank. Local HTTP without worklets uses native buffer sources. Both use the same voice priorities, ducking, stereo echoes, bass filter and soft peak limit. Missed swipes stay silent after an interruption.

## Tuning

Edit `src/sound/tuning.ts`. Start with `mix` for levels, space and headroom, `touch` for speed and depth, and `liquid` for each filling. The sound recipes and instrument envelopes follow. `pulse.tune` selects `moon`, `skip` or `drift`. Each theme pairs a sixteenth within the bar with semitones above E-flat. `pulse.layers` sets the heat thresholds.

Run `node src/sound/listen.mjs` for 48 kHz stereo WAVs and FFmpeg loudness and true peaks in `.builds/listen/`. The 60-second round floats from 31 to 39 seconds. The 20 cuts cycle through plain, honey, cherry and raspberry five times. Use `--webkit round storm` or `--native round storm` to compare engines. Use `--pace play storm` for 60 Hz scheduling costs. All renders use an offline context and a fixed seed.
