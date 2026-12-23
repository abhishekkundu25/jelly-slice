import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium, webkit } from "../../scripts/silent.mjs";
import { createServer } from "vite";

const base = ".builds/listen";
await mkdir(base, { recursive: true });
const args = process.argv.slice(2);
const safari = args.includes("--webkit");
const server = await createServer({
  cacheDir: ".builds/vite", optimizeDeps: { noDiscovery: true },
  server: { host: "127.0.0.1", port: 5303, strictPort: true, headers: {
    "Cross-Origin-Embedder-Policy": "require-corp", "Cross-Origin-Opener-Policy": "same-origin",
  } },
});
let browser;
try {
  await server.listen();
  browser = safari ? await webkit.launch() : await chromium.launch({
    channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"],
  });
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(error));
  await page.goto("http://127.0.0.1:5303/src/sound/rounds.ts");
  await page.evaluate(async () => {
    const { Mixer, loadPlayer } = await import("/src/sound/mix.ts");
    const { Score } = await import("/src/sound/score.ts");
    const { script } = await import("/src/sound/rounds.ts");
    const { pulse, themes } = await import("/src/sound/tuning.ts");
    const main = pulse.tune;
    const seed = 34777;
    const worker = new Worker("/src/sound/worker.ts", { type: "module" });
    const bank = await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = e => reject(new Error(e.message));
      worker.postMessage(seed);
    });
    worker.terminate();
    window.checkPause = async native => {
      const ctx = new OfflineAudioContext(2, 4 * 48000, 48000);
      const loaded = !native && await loadPlayer(ctx);
      if (!native && !loaded) throw Error("AudioWorklet not loaded");
      const mixer = new Mixer(ctx, bank, seed, loaded);
      mixer.frame(0);
      mixer.play("keys", 0, 0.3, 1, 0, 2);
      mixer.play("note", 0.85, 0.4, 1, 0, 4);
      mixer.play("note", 1.35, 0.4, 1, 0, 4, "count");
      mixer.flush();
      mixer.pause(0.25);
      mixer.pause(0.4);
      mixer.preview("effects", 0.7, 0.6);
      mixer.preview("music", 0.8, 1.17);
      mixer.resume(2);
      mixer.resume(2.1);
      const clock = mixer.frame(2.2);
      mixer.cancel("count", clock);
      mixer.flush();
      if (loaded) await mixer.queued();
      const pcm = (await ctx.startRendering()).getChannelData(0);
      const peak = (t, length = 0.075) => pcm.slice(t * 48000, (t + length) * 48000)
        .reduce((p, x) => Math.max(p, Math.abs(x)), 0);
      const checks = { clock, held: peak(0.4), button: peak(0.6), slider: peak(1.17),
        resume: peak(2), pending: peak(2.6), cancelled: peak(3.1) };
      if (Math.abs(clock - 0.45) > 0.001 || checks.held > 0.0001 || checks.button < 0.04 ||
          checks.slider < 0.04 || checks.resume < 0.05 || checks.pending < 0.2 || checks.cancelled > 0.065) {
        throw Error(JSON.stringify(checks));
      }
      return checks;
    };
    window.render = async (name, pace, native) => {
      pulse.tune = Object.hasOwn(themes, name) ? name : main;
      const frames = name === "play" ? script("round").slice(27 * 60, 47 * 60) : script(name);
      if (name === "play") frames[0].unshift({ kind: "round", phase: "start", score: 0, best: 0 });
      const ctx = new OfflineAudioContext(2, frames.length * 800, 48000);
      const loaded = !native && await loadPlayer(ctx);
      if (!native && !loaded) throw Error("AudioWorklet not loaded");
      const levels = { music: 1, effects: Object.hasOwn(themes, name) ? 0 : 1, muted: false };
      const mixer = new Mixer(ctx, bank, seed, loaded, levels);
      const score = new Score(mixer, seed);
      const times = [];
      const started = performance.now();
      for (let i = 0; i < frames.length; i++) {
        if (pace) {
          do { await new Promise(requestAnimationFrame); } while (performance.now() < started + i * 1000 / 60 - 1);
        }
        const start = performance.now();
        mixer.frame(i / 60);
        score.hear(frames[i], i / 60);
        mixer.flush();
        times.push(performance.now() - start);
      }
      if (pace) {
        const slow = times.flatMap((t,i) => t >= 0.25 ? [[i, t.toFixed(3), frames[i].map(e => e.kind).join(" ")]] : []);
        times.sort((a, b) => a - b);
        return { fps: frames.length * 1000 / (performance.now() - started), mean: times.reduce((a, b) => a + b) / times.length,
          p95: times[Math.floor(times.length * 0.95)], worst: times.at(-1), slow };
      }
      if (loaded) await mixer.queued();
      const buffer = await ctx.startRendering();
      const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
      const pcm = new Int16Array(2 * l.length);
      let peak = 0;
      for (let i = 0; i < l.length; i++) {
        peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
        pcm[i * 2] = Math.round(l[i] * 32767);
        pcm[i * 2 + 1] = Math.round(r[i] * 32767);
      }
      if (!(peak > 0 && peak < 1)) throw Error("Bad sample peak " + peak);
      const bytes = new Uint8Array(pcm.buffer);
      let encoded = "";
      for (let i = 0; i < bytes.length; i += 24576) {
        encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
      }
      return encoded;
    };
  });
  const names = args.filter(n => !n.startsWith("--"));
  if (args.includes("--check")) {
    for (const native of [false, true]) {
      console.log(native ? "Native" : "Worklet", await page.evaluate(n => window.checkPause(n), native));
    }
  }
  for (const name of names.length || args.includes("--check") ? names : ["round", "cuts", "burr", "combo", "end", "best", "grades", "star", "storm", "moon", "skip", "drift"]) {
    const result = await page.evaluate(([n, pace, native]) => window.render(n, pace, native), [name, args.includes("--pace"), args.includes("--native")]);
    if (typeof result !== "string") {
      console.log(name, result);
      continue;
    }
    const bytes = Buffer.from(result, "base64");
    const wav = Buffer.alloc(44);
    wav.write("RIFF");
    wav.writeUInt32LE(bytes.length + 36, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(48000, 24);
    wav.writeUInt32LE(192000, 28);
    wav.writeUInt16LE(4, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(bytes.length, 40);
    const file = base + "/" + (safari ? "webkit-" : "") + (args.includes("--native") ? "native-" : "") + name;
    await writeFile(file + ".wav", Buffer.concat([wav, bytes]));
    const stats = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file + ".wav", "-af",
      "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    if (stats.status) throw Error(String(stats.stderr));
    console.log(file, String(stats.stderr).split("Summary:").at(-1).split("[out#")[0].trim().replace(/\s+/g, " "));
  }
} finally {
  await browser?.close();
  await server.close();
}
