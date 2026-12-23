// Renders every sound offline and shows its waveform, log-frequency spectrogram and loudness numbers.
// ?only=impact,smash limits the set. window.done is true once finished, window.report holds the numbers.
import { renderLoops } from "../src/audio/loops";
import { createSynth, type Synth } from "../src/audio/synth";

const RATE = 48000;
const FFT = 2048;
const HOP = 256;

const frames = (from: number, to: number, call: (time: number, progress: number) => void) => {
  for (let t = from; t < to; t += 1 / 60) call(t, (t - from) / (to - from));
};
const swell = (p: number) => Math.sin(Math.PI * p);

const scenes: Record<string, { seconds: number; play: (s: Synth) => void }> = {
  "impact soft whole": { seconds: 1.2, play: (s) => s.impact(0.05, 0.7, 1, 0) },
  "impact medium whole": { seconds: 1.2, play: (s) => s.impact(0.05, 3, 1, 0) },
  "impact hard whole": { seconds: 1.2, play: (s) => s.impact(0.05, 8, 1, 0) },
  "impact medium crumb": { seconds: 1.2, play: (s) => s.impact(0.05, 3, 0.04, 0.5) },
  "poke light": { seconds: 0.8, play: (s) => s.poke(0.05, 0.2, 0) },
  "poke strong": { seconds: 0.8, play: (s) => s.poke(0.05, 1, 0) },
  "release small": { seconds: 0.9, play: (s) => s.release(0.05, 0.2, 0) },
  "release far": { seconds: 0.9, play: (s) => s.release(0.05, 1, 0) },
  "tear small": { seconds: 1, play: (s) => s.tear(0.05, 0.1, 0) },
  "tear large": { seconds: 1.2, play: (s) => s.tear(0.05, 1, 0) },
  part: { seconds: 1, play: (s) => s.part(0.05, 0.6, 0) },
  smash: { seconds: 1.6, play: (s) => s.smash(0.05, 1, 0) },
  "squish swell": { seconds: 3, play: (s) => frames(0.1, 2.6, (t, p) => s.setSquish(t, swell(p))) },
  "slice swell": { seconds: 3, play: (s) => frames(0.1, 2.6, (t, p) => s.setSlice(t, swell(p))) },
  "wobble dying": { seconds: 3, play: (s) => frames(0.1, 2.8, (t, p) => s.setWobble(t, 1 - p, 1)) },
  "pile-up": {
    seconds: 2.5,
    play: (s) => {
      s.smash(0.05, 1, 0);
      for (let i = 0; i < 60; i++) s.impact(0.06 + i * 0.013, 2 + (i * 7) % 6, 0.1 + (i % 5) / 10, (i % 3) - 1);
      s.tear(0.2, 1, 0);
      s.release(0.3, 1, 0);
      frames(0.1, 2, (t) => (s.setSquish(t, 1), s.setSlice(t, 1), s.setWobble(t, 1, 1)));
    },
  },
  "rewind held": {
    seconds: 5.5,
    play: (s) => {
      frames(0.1, 3.6, (t, p) => s.setRewind(t, Math.min(1, p * 8), Math.min(2.8, 1 + p * 2.5)));
      s.resume(3.6);
      frames(3.6, 4.6, (t, p) => s.setRewind(t, Math.max(0, 1 - 3 * p), 0));
    },
  },
  "rewind forwards": { seconds: 2.5, play: (s) => frames(0.1, 2.2, (t, p) => s.setRewind(t, swell(p), -1.5)) },
  "rewind power 0": { seconds: 1, play: (s) => frames(0.1, 0.9, (t) => s.setRewind(t, 0, 2)) },
  resume: { seconds: 2.6, play: (s) => s.resume(0.05) },
  "hole idle": { seconds: 3, play: (s) => frames(0.1, 2.8, (t) => s.setHole(t, 1, 0)) },
  "grinder idle": { seconds: 3, play: (s) => frames(0.1, 2.8, (t) => s.setGrinder(t, 1, 0)) },
  "hole feeding": { seconds: 5, play: (s) => frames(0.1, 4.8, (t) => s.setHole(t, 1, 1)) },
  "hole idle then feeding": {
    seconds: 6, play: (s) => frames(0.1, 5.5, (t, p) => s.setHole(t, Math.min(1, p * 5), p > 0.4 ? swell((p - 0.4) / 0.6) : 0)),
  },
  "gulp small": { seconds: 0.9, play: (s) => s.gulp(0.05, 0.05, 0) },
  "gulp whole": { seconds: 1.1, play: (s) => s.gulp(0.05, 1, 0) },
  "grinder idle then load": {
    seconds: 6, play: (s) => frames(0.1, 5.5, (t, p) => s.setGrinder(t, Math.min(1, p * 6, (1 - p) * 6), p > 0.4 && p < 0.8 ? swell((p - 0.4) / 0.4) : 0)),
  },
  "eight plops": { seconds: 1.8, play: (s) => { for (let i = 0; i < 8; i++) s.plop(0.05 + i * 0.2, 0); } },
  "gravity off": { seconds: 1.6, play: (s) => s.gravity(0.05, true) },
  "gravity back": { seconds: 1.6, play: (s) => s.gravity(0.05, false) },
  "all layers": {
    seconds: 4,
    play: (s) => {
      s.smash(0.3, 1, 0);
      s.resume(0.3);
      s.gravity(0.32, false);
      for (let i = 0; i < 60; i++) {
        s.impact(0.3 + i * 0.05, 8, 1, 0);
        s.gulp(0.3 + i * 0.1, 1, 0);
        s.plop(0.3 + i * 0.05, 0);
      }
      frames(0.05, 3.9, (t) => {
        s.setSquish(t, 1);
        s.setSlice(t, 1);
        s.setWobble(t, 1, 1);
        s.setRewind(t, 1, 2.8);
        s.setHole(t, 1, 1);
        s.setGrinder(t, 1, 1);
      });
    },
  },
  "six pokes": { seconds: 2.4, play: (s) => { for (let i = 0; i < 6; i++) s.poke(0.05 + i * 0.35, 0.6, 0); } },
};

function powerSpectrum(data: Float32Array, at: number): Float32Array {
  const re = new Float32Array(FFT);
  const im = new Float32Array(FFT);
  for (let i = 0; i < FFT; i++) {
    let r = 0;
    for (let bit = 1, k = i; bit < FFT; bit <<= 1, k >>= 1) r = (r << 1) | (k & 1);
    re[r] = (data[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT));
  }
  for (let size = 2; size <= FFT; size *= 2) {
    for (let start = 0; start < FFT; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const angle = (-2 * Math.PI * k) / size;
        const a = start + k;
        const b = a + size / 2;
        const tr = re[b]! * Math.cos(angle) - im[b]! * Math.sin(angle);
        const ti = re[b]! * Math.sin(angle) + im[b]! * Math.cos(angle);
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a]! += tr;
        im[a]! += ti;
      }
    }
  }
  return re.subarray(0, FFT / 2).map((x, i) => (x * x + im[i]! * im[i]!) / (FFT * FFT * 0.09375));
}

/** ITU-R BS.1770 K-weighting at 48 kHz. */
function kWeight(data: Float32Array): Float32Array {
  const stages = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  ] as const;
  let signal = data;
  for (const [b0, b1, b2, a1, a2] of stages) {
    const out = new Float32Array(signal.length);
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    signal.forEach((x, i) => {
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, x, y1, y];
      out[i] = y;
    });
    signal = out;
  }
  return signal;
}

const db = (power: number) => 10 * Math.log10(power + 1e-12);

function measure(buffer: AudioBuffer) {
  const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
  let peak = 0;
  let jump = 0;
  for (const data of channels) {
    for (let i = 1; i < data.length; i++) {
      peak = Math.max(peak, Math.abs(data[i]!));
      jump = Math.max(jump, Math.abs(data[i]! - data[i - 1]!));
    }
  }
  const weighted = channels.map(kWeight);
  const loudest = (seconds: number) => {
    const window = Math.floor(seconds * RATE);
    let best = 0;
    for (let at = 0; at + window <= buffer.length; at += 480) {
      let sum = 0;
      for (const w of weighted) for (let i = at; i < at + window; i++) sum += w[i]! * w[i]!;
      best = Math.max(best, sum / window);
    }
    return -0.691 + db(best);
  };
  const mono = channels[0]!.map((v, i) => (v + channels[1]![i]!) / 2);
  const columns: Float32Array[] = [];
  for (let at = 0; at + FFT < mono.length; at += HOP) columns.push(powerSpectrum(mono, at));
  const band = (column: Float32Array, low: number, high: number) => {
    let sum = 0;
    for (let i = Math.ceil((low * FFT) / RATE); i < (high * FFT) / RATE && i < column.length; i++) sum += column[i]!;
    return sum;
  };
  const total = (low: number, high: number) => columns.reduce((sum, c) => sum + band(c, low, high), 0);
  const all = total(20, 24000);
  // Presence band louder than -40 dBFS counts as harsh if it lasts.
  let run = 0;
  let sustained = 0;
  for (const c of columns) {
    run = db(band(c, 2000, 5000)) > -40 ? run + 1 : 0;
    sustained = Math.max(sustained, run);
  }
  return {
    mono,
    columns,
    numbers: {
      peakDb: +(20 * Math.log10(peak + 1e-9)).toFixed(1),
      lufs400ms: +loudest(0.4).toFixed(1),
      lufs100ms: +loudest(0.1).toFixed(1),
      jump: +jump.toFixed(3),
      share2to5k: +((100 * total(2000, 5000)) / all).toFixed(2),
      shareAbove8k: +((100 * total(8000, 24000)) / all).toFixed(4),
      sustained2to5kMs: Math.round((sustained * HOP * 1000) / RATE),
      endLevelDb: +db(mono.slice(-480).reduce((sum, v) => sum + v * v, 0) / 480).toFixed(0),
    },
  };
}

function draw(name: string, { mono, columns, numbers }: ReturnType<typeof measure>) {
  const canvas = document.createElement("canvas");
  canvas.width = 620;
  canvas.height = 330;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 620, 330);
  g.fillStyle = "#1d3b63";
  for (let x = 0; x < 620; x++) {
    const part = mono.subarray(Math.floor((x * mono.length) / 620), Math.floor(((x + 1) * mono.length) / 620));
    const high = Math.max(...part);
    const low = Math.min(...part);
    g.fillRect(x, 50 - high * 50, 1, Math.max(1, (high - low) * 50));
  }
  const pitchAt = (y: number) => 40 * Math.pow(400, 1 - y / 220);
  for (let x = 0; x < 620; x++) {
    const column = columns[Math.floor((x * columns.length) / 620)]!;
    for (let y = 0; y < 220; y++) {
      const level = db(column[Math.round((pitchAt(y) * FFT) / RATE)]!);
      const heat = Math.max(0, Math.min(1, (level + 100) / 75));
      g.fillStyle = `hsl(${260 - 220 * heat} 80% ${heat * 65}%)`;
      g.fillRect(x, 106 + y, 1, 1);
    }
  }
  g.font = "11px system-ui";
  for (const mark of [100, 500, 1000, 2000, 5000, 8000]) {
    const y = 106 + 220 * (1 - Math.log(mark / 40) / Math.log(400));
    g.fillStyle = "#ffffff80";
    g.fillRect(0, y, 620, 1);
    g.fillStyle = "#fff";
    g.fillText(`${mark}`, 4, y - 2);
  }
  const figure = document.createElement("div");
  const caption = document.createElement("div");
  caption.innerHTML = `<b>${name}</b> peak ${numbers.peakDb} dBFS, ${numbers.lufs400ms} LUFS momentary, 2-5k ${numbers.share2to5k}%, &gt;8k ${numbers.shareAbove8k}%`;
  figure.append(caption, canvas);
  document.querySelector("main")!.append(figure);
}

const only = new URLSearchParams(location.search).get("only")?.split(",");
const loopsStarted = performance.now();
const loops = renderLoops();
console.log(`loops ms ${Math.round(performance.now() - loopsStarted)}`);
const report: Record<string, unknown> = {};
for (const [name, scene] of Object.entries(scenes)) {
  if (only && !only.some((part) => name.startsWith(part))) continue;
  const ctx = new OfflineAudioContext(2, RATE * scene.seconds, RATE);
  const started = performance.now();
  const synth = createSynth(ctx, ctx.destination);
  synth.setLoops(loops);
  const built = performance.now();
  scene.play(synth);
  const scripted = performance.now();
  const result = measure(await ctx.startRendering());
  report[name] = { ...result.numbers, buildMs: Math.round(built - started), playMs: +(scripted - built).toFixed(1) };
  draw(name, result);
}
Object.assign(window, { report, done: true });
console.table(report);
