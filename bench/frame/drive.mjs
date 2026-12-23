/**
 * Runs in the page before the app. Plays a scene with simulated pointers, one step before each frame, and times the frame.
 * Clocks around the parts of the app are nested: each counts only what no clock inside it counts.
 */
export function drive() {
  let state = 4711;
  Math.random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  Element.prototype.setPointerCapture = () => {};
  localStorage.setItem("jelly-lab.quality", "high");
  const frames = (window.frames_ = []);
  const queue = (window.queue = []);
  let recording = false;
  let stages = {};
  const open = [];
  let mark = 0;
  /** Books the time since the last mark on the innermost stage that is open. */
  const book = () => {
    const now = performance.now();
    if (open.length) stages[open.at(-1)] = (stages[open.at(-1)] ?? 0) + now - mark;
    mark = now;
  };
  const enter = (name) => { book(); open.push(name); };
  const leave = () => { book(); open.pop(); };
  const timed = (name, run) => function (...args) {
    enter(name);
    try { return run.apply(this, args); } finally { leave(); }
  };
  /** Puts a clock around methods and getters, whether they are the object's own or its class's. */
  const watch = (thing, names) => {
    for (const [key, name] of Object.entries(names)) {
      let owner = thing;
      while (owner && !Object.getOwnPropertyDescriptor(owner, key)) owner = Object.getPrototypeOf(owner);
      if (!owner) continue;
      const { value, get, set } = Object.getOwnPropertyDescriptor(owner, key);
      Object.defineProperty(thing, key, get ? { get: timed(name, get), set, configurable: true } : { value: timed(name, value), writable: true, configurable: true });
    }
  };

  /** A fixed chain of dependent multiplications, which takes the same number of cycles wherever and whenever it runs. */
  const spin = () => {
    const start = performance.now();
    let h = 1;
    for (let i = 0; i < 40000; i++) h = Math.imul(h ^ i, 16777619);
    spin.sink = h;
    return performance.now() - start;
  };
  let fastest = Infinity;

  let play = null;
  /** Milliseconds that letters from the worker took since the last frame. */
  let mail = 0;
  const request = window.requestAnimationFrame.bind(window);
  const one = (run, now) => {
    stages = {};
    const start = performance.now();
    enter("rest");
    try { run(now); } finally { leave(); }
    const frame = { start, total: performance.now() - start, stages, label: window.label, lag: start - now, mail };
    mail = 0;
    return frame;
  };
  window.requestAnimationFrame = (run) => request((now) => {
    play = run;
    if (recording) queue.shift()?.();
    // What a pointer does counts too, because it holds the thread as well.
    const frame = one(run, now);
    if (recording) frames.push({ ...frame, slow: spin() / fastest });
    if (recording && queue.length === 0) { recording = false; window.finished = true; }
  });

  const pointer = (type, x, y) => document.querySelector("#scene").dispatchEvent(
    new PointerEvent(type, { pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y, bubbles: true }));
  const click = (name) => {
    const found = document.querySelector(`[aria-label="${name}"]`) ?? [...document.querySelectorAll("button")].find((b) => b.textContent.includes(name));
    found.click();
  };
  const wait = (count) => { for (let i = 0; i < count; i++) queue.push(() => {}); };
  const say = (label) => queue.push(() => (window.label = label));
  const swipe = (from, to, count) => {
    queue.push(() => { pointer("pointermove", ...from); pointer("pointerdown", ...from); });
    for (let i = 1; i <= count; i++) queue.push(() => pointer("pointermove", from[0] + ((to[0] - from[0]) * i) / count, from[1] + ((to[1] - from[1]) * i) / count));
    queue.push(() => pointer("pointerup", ...to));
  };
  const kick = (speed = 1) => window.lab.physics.impulse([0, 1.4, 0], 1.6, [9 * speed, 0, 3 * speed]);
  /** Every 40 frames, so that nothing comes to rest. */
  const keepMoving = (count, speed) => { for (let i = 0; i < count; i++) queue.push(() => i % 40 === 0 && kick(speed)); };
  const circle = (count, x, y, r) => { for (let i = 0; i < count; i++) queue.push(() => pointer("pointermove", x + r * Math.cos(i / 9), y + r * Math.sin(i / 9))); };

  /** `before` runs until the page is ready to be timed, and `during` is what is timed. */
  const SCENES = (X, Y, mould) => {
    const tool = (name, press = true) => ({
      before: () => { click(name); pointer("pointermove", X, Y); if (press) pointer("pointerdown", X, Y); },
      during: () => circle(240, X, Y, 70),
    });
    return {
      idle: { settle: 400, before() {}, during: () => wait(240) },
      moving: { before() {}, during: () => keepMoving(240) },
      stack: { before: () => { click("Drop another"); setTimeout(() => click("Drop another"), 900); }, pause: 150, during: () => keepMoving(240, 0.5) },
      pieces: {
        before() {
          const { lab } = window;
          for (let seed = 1; lab.pieces.size < 30 && seed < 90; seed++) {
            const id = [...lab.pieces].sort((a, b) => b[1].size - a[1].size)[0][0];
            const { x, y, z } = lab.centre(id);
            lab.cut(id, { origin: [x, y, z], normal: [Math.cos(2.4 * seed), 0, Math.sin(2.4 * seed)], roughness: 0.05, seed }, false);
          }
          lab.physics.blast([0, 0.2, 0], 2, 3);
        },
        pause: 60,
        during: () => { for (let i = 0; i < 240; i++) queue.push(() => i % 40 === 0 && window.lab.physics.blast([0, 0, 0], 3, 4)); },
      },
      hand: tool("Grab"), poke: tool("Poke"), hammer: tool("Smash", false), spatula: tool("Lift"),
      time: { before: () => { click("Rewind"); kick(); setTimeout(() => { pointer("pointermove", X, Y); pointer("pointerdown", X, Y); }, 1500); }, pause: 100, during: () => circle(90, X, Y, 20) },
      hole: { before() {}, during() { queue.push(() => click("Black hole")); wait(500); } },
      grinder: {
        before() {},
        during() {
          queue.push(() => click("Grinder")); wait(90);
          queue.push(() => { const { lab } = window; lab.spawn(mould.toLowerCase(), [...lab.pieces.values()][0].flavour, [-2.1, 2.2, -0.3]); }); wait(600);
        },
      },
      float: { before: () => click("Zero gravity"), during: () => wait(240) },
      slice: {
        before: () => click("Slice"),
        during() {
          say("slice 1"); swipe([X + 10, Y - 190], [X - 5, Y + 260], 24); wait(45);
          say("slice 2"); swipe([X - 260, Y + 20], [X + 260, Y + 30], 24); wait(45);
          say("slice 3"); swipe([X - 90, Y - 190], [X - 100, Y + 260], 24); wait(45);
          say("slice 4"); swipe([X + 110, Y - 190], [X + 100, Y + 260], 24); wait(45);
        },
      },
      tear: { before() {}, during() { say("tear"); swipe([X + 60, Y - 60], [X + 520, Y - 330], 30); wait(60); say("tear 2"); swipe([X - 60, Y], [X - 520, Y - 270], 30); wait(60); } },
      smash: { before: () => click("Smash"), during() { say("smash"); swipe([X, Y], [X, Y], 1); wait(120); } },
      drop: { before() {}, during() { say("drop"); queue.push(() => click("Drop another")); wait(70); say("drop 2"); queue.push(() => click("Drop another")); wait(70); say("drop 3"); queue.push(() => click("Drop another")); wait(70); } },
      mould: {
        before() {},
        during() { for (const name of ["Cube", "Ring", "Heart", "Star", "Dome", "Bear", "Pudding"]) { say(name); queue.push(() => click(name)); wait(45); } },
      },
    };
  };

  const frame = () => new Promise((done) => request(done));
  window.prepare = async (scene, mould) => {
    while (!window.lab) await frame();
    const { lab, stage, view, tools, gadgets, audio, ui } = window;
    const X = innerWidth / 2, Y = innerHeight / 2;
    const { before, during, settle = 100, pause = 30 } = SCENES(X, Y, mould)[scene];
    if (mould !== "Pudding") click(mould);
    // Without a touch the page stays silent.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    for (let i = 0; i < settle; i++) await frame();
    before();
    for (let i = 0; i < pause; i++) await frame();
    watch(lab, { step: "lab", runTears: "tears", refresh: "deform", middle: "middle", energy: "energy", cut: "cut", reset: "spawn", drop: "spawn", show: "show body", present: "rewind" });
    watch(lab.physics, { step: "physics", raycast: "raycast", splitBody: "split", addBody: "add body", impulse: "push", blast: "push", releaseWelds: "welds" });
    if (lab.timeline) watch(lab.timeline, { record: "timeline" });
    watch(stage, { render: "render", updateBody: "bounds", addBody: "upload body", removeBody: "remove body", setTool: "set tool", setGrinder: "set tool" });
    watch(view, { update: "camera", follow: "camera" });
    for (const tool of Object.values(tools)) watch(tool, { update: "tool" });
    for (const gadget of Object.values(gadgets)) watch(gadget, { update: "gadgets", show: "gadgets" });
    watch(audio, { setSquish: "sound", setSlice: "sound", wobble: "sound", impact: "sound", tear: "sound", smash: "sound", part: "sound", poke: "sound", release: "sound", gulp: "sound", plop: "sound", expectImpact: "sound", setHole: "sound", setGrinder: "sound" });
    watch(ui, { setPast: "ui", setHint: "ui", setPieces: "ui" });
    if (lab.partner) {
      const { receive } = lab.partner;
      lab.partner.receive = function (report) {
        const start = performance.now();
        receive.call(this, report);
        mail += performance.now() - start;
      };
    }
    for (let i = 0; i < 1500; i++) fastest = Math.min(fastest, spin());
    for (let i = 0; i < 30; i++) await frame();
    window.begin = during;
    window.ready = true;
  };
  /** Something to recognise in a profile, so that its clock can be set by the clock of the page. */
  window.go = () => {
    const start = (window.markedAt = performance.now());
    (function markOfTheBench() { while (performance.now() < start + 3); })();
    window.begin();
    const { partner } = window.lab;
    window.tally = { ...partner?.tally };
    recording = true;
  };
  /** The same frame 120 times without a pause in between, except that the queue of the GPU is emptied now and then. */
  window.flat = async () => {
    const times = [];
    let now = performance.now();
    for (let i = 0; i < 12; i++) {
      kick(0.5);
      for (let k = 0; k < 10; k++) times.push(one(play, (now += 1000 / 60)).total);
      await frame();
    }
    return times.slice(20);
  };
}
