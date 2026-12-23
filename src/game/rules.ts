import { CAST, dress, FILLING, holds } from "./cast.ts";
import type { Command, GameEvent, JellyId, LiquidId, Rules, Spot, Why } from "./contract.ts";
import { createDirector, heatAt, mix, paceAt, type Director, type Wave } from "./director.ts";
import { fair } from "./fair.ts";
import { at, fieldOf, pathOf, type Field, type Path } from "./field.ts";
import { LESSONS } from "./lessons.ts";
import { random, type Random } from "./random.ts";
import { noFeats, reached, STEPS, type Feats, type Ladder, type Step } from "./steps.ts";
import { createRecords, type Keep, type Records, type Tally } from "./records.ts";
import { BURRS, CLEAN, COMBO, HEARTS, HEAT, LATE, MERCY, METER, NEW, OVER, POINTS, RUSH, SIZE, STAR, WARM, WAVES, WORDS } from "./tuning.ts";

type Cut = Extract<GameEvent, { kind: "cut" }>;

/** A jelly or burr that was ordered and has not left yet. */
interface Flyer {
  readonly id: JellyId;
  readonly wave: number;
  /** What is in it, until a cut lets it out. */
  liquid: LiquidId | null;
  path: Path;
  tossed: boolean;
  cuts: number;
  /** Costs nothing when it falls. */
  free: boolean;
  /** About where it hangs, while weightless. */
  hangs: Spot | null;
}

interface Line {
  readonly stroke: number;
  readonly hearts: number;
  count: number;
  /** Whether each cut in it was clean. */
  clean: boolean;
  at: Spot;
  /** When it is over. */
  until: number;
}

interface Rush {
  readonly caught: number;
  readonly until: number;
  ending: boolean;
  cuts: number;
  /** How many strokes in a row have each opened a whole jelly, and the last one that did. */
  row: number;
  opened: number;
  /** The last stroke that hit anything. One that hits nothing ends the row. */
  hit: number;
  page: number;
}

/** What the page may look at besides the events. */
export interface Game extends Rules {
  readonly records: Records;
  readonly tally: Readonly<Tally>;
  /** The small feats, and which is next. */
  readonly steps: Ladder;
  /** Whether the round of this day was played before, so that this one does not count. */
  readonly isPractice: boolean;
  /** Records that the last round broke. */
  readonly broken: readonly string[];
  /** Names of the waves so far, for tuning. */
  readonly waves: readonly Wave["name"][];
}

/** Longest that a jelly is waited for, should the arena never say that it is gone. */
const FORGET = 9;

const paysFor = (count: number): number => COMBO.pays[Math.min(count - 2, COMBO.pays.length - 1)]!;

/** Modes: "main", "first" for somebody who never played, "daily" with the seed of the day. */
export function createRules(keep?: Keep): Game {
  const records = createRecords(keep);
  let commands: Command[] = [], events: GameEvent[] = [];

  let mode = "main", seed = 0, half: Spot = { x: 1, y: 1 }, field: Field = fieldOf(half);
  let director: Director, dice: Random;
  let phase: "idle" | "ready" | "play" | "over" = "idle";
  /** Seconds of the simulation, as this side counts them. */
  let clock = 0;
  let pace = 1, goal = 1, change = 0;
  let nextId = 1;
  let tally: Tally, broken: readonly string[] = [], waves: Wave["name"][] = [];
  /** Usually makes few points, and gets some help. */
  let isNew = false;
  let feats = noFeats(), fresh: Step[] = [];
  /** Real seconds when the last heart was lost. */
  let hurtAt = 0;
  let isPractice = false;
  let hearts = HEARTS, mercy = 0, best = 0, praised = false;
  let charge = 0, starWaits = 0, feasts = 0;
  /** Everything that is in the picture, also in pieces. */
  const bodies = new Set<JellyId>();
  /** Burrs in the air that do no harm yet, the first to wake first. */
  let sleepers: Flyer[] = [];
  /** After weightless: until when the sky may take to become empty, or null when it need not. */
  let clearing: number | null = null;
  /** The last stroke, and the last one that has ended. */
  let stroke = 0, lifted = 0;
  let line: Line | null = null, clean = 0;
  let rush: Rush | null = null, wakes = Infinity;
  let progress = 0, waveIndex = 0, waveId = 0, readyAt = 0;
  /** Until then nothing comes, however quick somebody is, and how many waves in a row they were quick with. */
  let restsUntil = 0, haste = 0;
  /** Written, but not in the air yet. */
  let next: Wave | null = null, feast: Wave | null = null;
  /** Of the wave that flies now. */
  let hurt = false, lined = 0, size = 0;
  let lesson = 0, repeats = 0, dropped = false;
  const flyers = new Map<JellyId, Flyer>();

  const metres = (spot: Spot): Spot => ({ x: spot.x * field.metres, y: spot.y * field.metres });
  const isWhole = (flyer: Flyer) => flyer.cuts === 0 && flyer.path.kind !== "burr";
  const wholes = () => [...flyers.values()].filter(isWhole);
  const teaching = () => mode === "first" && lesson < LESSONS.length;
  const heat = () => heatAt(progress);

  function setPace(to: number, over: number): void {
    commands.push({ kind: "time", pace: to, over });
    goal = to;
    change = Math.abs(to - pace) / Math.max(over, 1e-6);
  }

  function win(gain: number, spot: Spot, word: string | null, why: Why): void {
    tally.score += gain;
    if (!praised && best > 0 && tally.score > best && !word) {
      praised = true;
      word = WORDS.best;
    }
    events.push({ kind: "score", score: tally.score, gain, at: spot, word, why });
  }

  const nextStep = () => STEPS.find(({ id }) => !records.steps.includes(id)) ?? null;

  /** Somebody has got so far in this. Of the steps that it reaches, only the one that was next is told in play. */
  function did(name: keyof Feats, much: number, spot: Spot): void {
    if (much <= feats[name]) return;
    feats[name] = much;
    const next = nextStep();
    for (const step of reached(feats)) {
      if (records.steps.includes(step.id)) continue;
      records.addStep(step.id);
      fresh.push(step);
      // The first jellies explain themselves without a word.
      if (step === next && !teaching()) events.push({ kind: "step", id: step.id, text: step.text, at: spot });
    }
  }

  function setCharge(to: number): void {
    to = Math.min(1, to);
    if (to === charge) return;
    charge = to;
    events.push({ kind: "charge", level: charge });
  }

  /** Says how many jellies a stroke went through, once no more can come. */
  function closeLine(): void {
    if (!line) return;
    const { count, at: spot, hearts: pair } = line;
    line = null;
    if (count < 2) return;
    tally.line = Math.max(tally.line, count);
    if (!rush) setCharge(charge + METER.line * (count - 1));
    if (pair >= 2) {
      if (hearts < HEARTS) giveHeart(spot);
      win(paysFor(count) + (hearts < HEARTS ? 0 : POINTS.sweethearts), spot, WORDS.sweethearts, "line");
      return;
    }
    win(paysFor(count), spot, count < 3 ? null : WORDS.lines[Math.min(count - 3, WORDS.lines.length - 1)]!, "line");
  }

  function giveHeart(spot: Spot): void {
    hearts++;
    did("hearts", feats.hearts + 1, spot);
    events.push({ kind: "heart", left: hearts, at: spot });
  }

  function loseHeart(kind: "miss" | "ouch", spot: Spot): void {
    if (clock < mercy) return;
    mercy = clock + MERCY;
    hurt = true;
    hurtAt = tally.seconds;
    hearts = teaching() ? Math.max(1, hearts - 1) : hearts - 1;
    events.push({ kind, left: hearts, at: spot });
    readyAt = restsUntil = Math.max(readyAt, clock + WAVES.hurt);
    haste = 0;
    if (hearts > 0) return;
    closeLine();
    phase = "over";
    if (mode === "daily") did("day", 1, spot);
    broken = records.add(mode, seed, tally);
    setPace(OVER.pace, OVER.over);
    events.push({ kind: "round", phase: "over", score: tally.score, best: Math.max(best, tally.score) });
  }

  function onCut(cut: Cut): void {
    const flyer = flyers.get(cut.id);
    if (!flyer) return;
    const { path: { kind } } = flyer;
    if (kind === "burr") {
      flyers.delete(cut.id);
      if (sleepers.includes(flyer)) return did("asleep", 1, cut.at);
      line = null;
      clean = 0;
      if (rush) {
        events.push({ kind: "ouch", left: hearts, at: cut.at });
        endRush(false);
      } else loseHeart("ouch", cut.at);
      return;
    }
    const first = flyer.cuts === 0;
    flyer.cuts++;
    pour(cut, flyer);
    if (rush) keepRow(rush, cut.stroke);
    if (flyer.cuts > POINTS.cuts) return;

    let gain: number, word: string | null = null;
    if (first) {
      tally.cut++;
      gain = kind === "small" ? POINTS.small : kind === "gold" ? POINTS.gold : POINTS.whole;
      if (kind === "gold") {
        word = WORDS.gold;
        did("gold", 1, cut.at);
      }
      gain += onFirst(cut, flyer);
      const { enter, rise } = flyer.path;
      if (!rush && !flyer.free && !CAST[kind].gift && clock > enter + rise && cut.at.y < LATE.below * field.metres) {
        gain += LATE.bonus;
        did("late", feats.late + 1, cut.at);
        word ??= WORDS.late;
      }
      if (clean > 0 && clean % CLEAN.word === 0) word ??= WORDS.butter;
    } else {
      gain = POINTS.piece[Math.min(flyer.cuts - 2, POINTS.piece.length - 1)]!;
      if (kind === "octopus") gain *= POINTS.octopus;
      if (kind === "giant") gain *= POINTS.giant;
      if (kind === "giant" && flyer.cuts === POINTS.carved) {
        gain += POINTS.carvedBonus;
        word = WORDS.carved;
        did("carved", 1, cut.at);
      }
    }
    if (rush) {
      rush.cuts++;
      if (!first) gain = RUSH.piece;
      else if (cut.stroke !== rush.opened) {
        rush.row++;
        rush.opened = cut.stroke;
        did("row", rush.row, cut.at);
        gain += RUSH.opens * Math.min(rush.row - 1, RUSH.longest);
      }
    }
    win(gain, cut.at, word, "cut");
    if (first && !rush && !wholes().length) {
      // Nobody waits for the clock with an empty picture. Who is quick makes a storm.
      haste = clock < flyer.path.enter + flyer.path.rise ? haste + 1 : 0;
      did("quick", haste, cut.at);
      readyAt = Math.max(restsUntil, Math.min(readyAt, clock));
    }
    if (kind === "star" && first) {
      did("starLine", line?.count ?? 1, cut.at);
      startRush(cut.at);
    }
  }

  /** Pieces hang everywhere up there, and everybody cuts them. That does not raise the row, but does no harm either. */
  function keepRow(now: Rush, stroke: number): void {
    if (stroke > now.hit + 1) now.row = 0;
    now.hit = stroke;
  }

  const isClean = ({ parts, whole }: Cut) => Math.min(...parts) >= CLEAN.share * whole;

  /** The cut that opens the pocket fills the meter, also when it is not the first one. */
  function pour(cut: Cut, flyer: Flyer): void {
    if (!cut.spills || !flyer.liquid) return;
    const gain = (isClean(cut) ? METER.clean : METER.rough) * (flyer.liquid === "honey" ? METER.honey : 1);
    flyer.liquid = null;
    setCharge(charge + gain * (rush ? METER.hanging : 1));
  }

  /** What only the first cut through a jelly does. Returns points for a clean one. */
  function onFirst(cut: Cut, flyer: Flyer): number {
    const { kind } = flyer.path;
    if (line?.stroke !== cut.stroke) closeLine();
    line = { stroke: cut.stroke, hearts: (line?.hearts ?? 0) + (kind === "heart" ? 1 : 0), count: (line?.count ?? 0) + 1, clean: (line?.clean ?? true) && isClean(cut), at: cut.at, until: clock + (cut.stroke <= lifted ? COMBO.release : COMBO.gap) };
    did("line", line.count, cut.at);
    if (line.clean) did("cleanLine", line.count, cut.at);
    if (line.count > 1) {
      if (flyer.wave === waveId) lined += line.count === 2 ? 2 : 1;
      events.push({ kind: "combo", count: line.count, at: cut.at });
    }
    clean = isClean(cut) ? clean + 1 : 0;
    tally.clean = Math.max(tally.clean, clean);
    did("clean", clean, cut.at);
    return CLEAN.bonus * Math.min(clean, CLEAN.most);
  }

  /** What the star would catch now. */
  const catchable = () => wholes().filter(({ tossed, path }) => tossed && !CAST[path.kind].gift);

  /** Lets one see that it is worth waiting, while the star flies. */
  function tellHold(): void {
    const star = wholes().find(({ tossed, path }) => tossed && path.kind === "star");
    if (star && !rush) events.push({ kind: "hold", count: catchable().length, at: metres(at(star.path, clock)) });
  }

  function startRush(spot: Spot): void {
    const caught = catchable();
    did("burned", [...flyers.values()].filter(({ tossed, path }) => tossed && path.kind === "burr").length, spot);
    const seconds = RUSH.seconds + RUSH.caught * Math.min(caught.length, RUSH.mostCaught);
    // What hangs there is safe, and all burrs burn out.
    for (const flyer of flyers.values()) {
      if (flyer.path.kind === "burr") {
        flyers.delete(flyer.id);
        continue;
      }
      flyer.free = true;
      if (!flyer.tossed) continue;
      // It drifts on a little.
      const here = at(flyer.path, clock), there = at(flyer.path, clock + 0.05);
      flyer.hangs = { x: here.x + 6 * (there.x - here.x), y: here.y + 6 * (there.y - here.y) };
    }
    rush = { caught: caught.length, until: clock + seconds, ending: false, cuts: 0, row: 0, opened: 0, hit: 0, page: 0 };
    tally.rushes++;
    did("rushes", tally.rushes, spot);
    did("caught", caught.length, spot);
    // It is all spent, and what comes now counts for the next one.
    charge = 0;
    events.push({ kind: "charge", level: 0 }, { kind: "rush", phase: "start", seconds, cuts: 0 });
    commands.push({ kind: "gravity", on: false });
    setPace(RUSH.hush.pace, RUSH.hush.over);
    wakes = clock + RUSH.hush.hold;
    if (caught.length > 1) win(paysFor(caught.length), spot, caught.length < RUSH.fullSky ? null : WORDS.fullSky, "catch");
  }

  function endRush(whole: boolean): void {
    if (!rush) return;
    closeLine();
    const { cuts } = rush, middle: Spot = { x: 0, y: 0 };
    rush = null;
    tally.sky = Math.max(tally.sky, cuts);
    for (const flyer of flyers.values()) flyer.free = true;
    if (whole && cuts >= RUSH.clearCuts && !wholes().length) {
      did("clear", feats.clear + 1, middle);
      const full = hearts === HEARTS;
      if (!full) giveHeart(middle);
      win(full ? RUSH.clearBonus : 0, middle, WORDS.clearSky, "extra");
    }
    setPace(paceAt(progress), RUSH.hush.over);
    wakes = Infinity;
    commands.push({ kind: "gravity", on: true });
    events.push({ kind: "rush", phase: "end", seconds: 0, cuts });
    readyAt = clock + RUSH.after;
    clearing = clock + RUSH.patience;
  }

  /** Tells when a burr counts from now on. */
  function wake(): void {
    while (sleepers.length && clock >= sleepers[0]!.path.enter + BURRS.asleep) {
      const { id, path } = sleepers.shift()!;
      if (flyers.has(id)) events.push({ kind: "awake", id, at: metres(at(path, clock)) });
    }
  }

  function onLost(id: JellyId): void {
    const flyer = flyers.get(id);
    if (!flyer) return;
    if (flyer.cuts > 0) return;
    flyers.delete(id);
    const { path } = flyer;
    if (path.kind === "star") starWaits = STAR.again;
    if (path.kind === "burr" || CAST[path.kind].gift) return;
    dropped = true;
    if (flyer.free || (isNew && tally.cut < NEW.cuts)) return;
    loseHeart("miss", metres({ x: at(path, clock).x, y: -1 }));
  }

  function hear(event: GameEvent): void {
    if (event.kind === "lost") bodies.delete(event.id);
    if (event.kind === "tossed") {
      bodies.add(event.id);
      const flyer = flyers.get(event.id);
      if (flyer) {
        flyer.tossed = true;
        if (flyer.path.kind === "burr") sleepers.push(flyer);
        flyer.path = { ...flyer.path, enter: clock };
        if (isWhole(flyer) && !CAST[flyer.path.kind].gift) tellHold();
      }
    } else if (event.kind === "cut") onCut(event);
    // Those that are too small to be cut are pieces as well.
    else if (event.kind === "burst" && rush) keepRow(rush, stroke);
    else if (event.kind === "lost") onLost(event.id);
    else if (event.kind === "stroke" && event.phase === "start") stroke = event.stroke;
    else if (event.kind === "stroke") {
      lifted = event.stroke;
      if (line?.stroke === event.stroke) line.until = Math.min(line.until, clock + COMBO.release);
    }
  }

  /** The paths of a wave whose first jelly enters `lead` from now. */
  function plan(wave: Wave): Path[] {
    const paths = wave.slots.map((slot) => pathOf(field, slot));
    const shift = clock + WAVES.lead - Math.min(...paths.map(({ enter }) => enter));
    return paths.map((path) => ({ ...path, enter: path.enter + shift }));
  }

  function toss(wave: Wave, paths: readonly Path[]): void {
    waves.push(wave.name);
    waveId++;
    size = 0;
    wave.slots.forEach(({ kind, filled }, i) => {
      const path = paths[i]!, id = nextId++, { size: _, spin } = CAST[kind];
      const wants = CAST[kind].liquid ?? (filled ? FILLING : null), { mould, flavour } = dress(kind, dice, wave.face, filled);
      const liquid = holds(mould, flavour) ? wants : null;
      if (kind !== "burr") size++;
      flyers.set(id, { id, wave: waveId, liquid, path, tossed: false, cuts: 0, free: teaching() && kind !== "burr", hangs: null });
      commands.push({
        kind: "toss",
        toss: {
          id, mould, flavour, liquid, hazard: kind === "burr", size: (path.radius * field.metres) / SIZE.mould[mould],
          from: metres(path.from), peak: metres(path.peak), spin: spin * dice.sign() * dice.between(0.6, 1.2), delay: Math.max(0, path.enter - clock),
        },
      });
    });
  }

  /** What the last wave was adds to the heat. */
  function settle(): void {
    if (!waveId || mode === "daily") return;
    if (hurt) progress += HEAT.hurt;
    else progress += lined * 2 > size ? HEAT.lines + HEAT.early * (1 - heat()) : HEAT.fine;
    hurt = false;
    lined = 0;
  }

  function direct(): void {
    if (rush) return hang(rush);
    if (clearing !== null) {
      if (bodies.size > 0 && clock < clearing) return;
      clearing = null;
      // A jelly shows a moment after it was ordered, which is a part of the rest.
      readyAt = Math.max(readyAt, clock + RUSH.rest * pace - WAVES.lead);
    }
    if (clock < readyAt) return;
    if (teaching()) return teach();
    const now = heat(), flying = [...flyers.values()].filter(({ cuts }) => cuts === 0);
    const storm = haste >= WAVES.quick ? WAVES.storm : 0;
    if (flying.filter(isWhole).length > WAVES.overlap.filter((from) => now >= from).length + storm) return;
    const star = charge >= 1 && starWaits <= 0 && !flying.some(({ path }) => path.kind === "star");
    const wave = star ? (feast ??= director.feast(feasts, now)) : (next ??= director.wave(waveIndex, now, paceAt(progress)));
    if (flying.length + wave.slots.length > WAVES.mostWhole) return;
    const paths = plan(wave);
    // What still flies and what comes must be playable together.
    if (flying.length && !fair([...flying.map(({ path }) => path), ...paths], paceAt(progress), clock)) {
      readyAt = clock + 0.1;
      return;
    }
    settle();
    toss(wave, paths);
    tally.waves++;
    if (star) {
      feasts++;
      feast = null;
    } else {
      waveIndex++;
      // The round of a day gets hotter by the number of the wave alone, and is the same for everybody.
      if (mode === "daily") progress = HEAT.daily * waveIndex;
      starWaits--;
      next = null;
    }
    const rests = waveIndex % HEAT.swell.length === 0 ? WAVES.rest * (1 - 0.5 * now) : 0;
    const last = Math.max(...paths.map(({ enter }) => enter));
    readyAt = last + (storm ? 0 : mix(WAVES.gap, now)) + rests;
    if (rests) restsUntil = readyAt, haste = 0;
    if (Math.abs(paceAt(progress) - goal) > 0.01) setPace(paceAt(progress), 0.5);
    events.push({ kind: "heat", level: heat() });
  }

  function teach(): void {
    if (flyers.size && [...flyers.values()].some(({ cuts }) => cuts === 0)) return;
    if (waveId) {
      if (dropped && repeats < LESSONS[lesson]!.again) repeats++;
      else {
        lesson++;
        repeats = 0;
      }
      if (lesson === LESSONS.length) return;
    }
    dropped = false;
    const wave: Wave = { name: "lesson", slots: LESSONS[lesson]!.slots };
    const paths = plan(wave);
    toss(wave, paths);
    readyAt = Math.max(...paths.map(({ enter }) => enter)) + 0.5;
  }

  /** While nothing falls. */
  function hang(now: Rush): void {
    const left = now.until - clock;
    if (left <= 0) return endRush(true);
    const there = wholes();
    if (now.ending) return;
    if (left < RUSH.ending) {
      now.ending = true;
      events.push({ kind: "rush", phase: "ending", seconds: left, cuts: now.cuts });
    } else if (left < RUSH.ending + 0.8 || there.length > 1) return;
    const taken = [...flyers.values()].filter(({ cuts }) => cuts === 0).map(({ path, hangs }) => hangs ?? path.peak);
    const wave = director.sky(tally.rushes - 1, now.page++, taken, now.ending ? RUSH.finale : RUSH.count);
    if (wave.slots.length) toss(wave, wave.slots.map((slot) => ({ ...pathOf(field, slot), enter: clock + 0.05 + slot.moment })));
  }

  function advance(dt: number): void {
    const before = pace;
    pace = pace < goal ? Math.min(goal, pace + change * dt) : Math.max(goal, pace - change * dt);
    clock += (dt * (before + pace)) / 2;
    if (phase !== "over") {
      tally.seconds += dt;
      did("calm", Math.floor(tally.seconds - hurtAt), { x: 0, y: 0 });
    }
    if (clock >= wakes) {
      wakes = Infinity;
      setPace(1, RUSH.hush.back);
    }
  }

  function open(): void {
    commands.push({ kind: "clear" }, { kind: "gravity", on: true });
    pace = paceAt(progress);
    setPace(pace, 0);
    events.push({ kind: "round", phase: "ready", score: 0, best }, { kind: "round", phase: "start", score: 0, best }, { kind: "charge", level: charge }, { kind: "heat", level: heat() });
    phase = "play";
  }

  const empty = (): Tally => ({ score: 0, seconds: 0, line: 0, sky: 0, rushes: 0, clean: 0, cut: 0, waves: 0 });
  tally = empty();

  return {
    records,
    get tally() {
      return tally;
    },
    get steps() {
      return { next: nextStep(), done: STEPS.map(({ id }) => records.steps.includes(id)), fresh };
    },
    get isPractice() {
      return isPractice;
    },
    get broken() {
      return broken;
    },
    get waves() {
      return waves;
    },
    start(newMode, newSeed, newHalf) {
      [mode, seed, half] = [newMode, newSeed, newHalf];
      field = fieldOf(half);
      director = createDirector(seed, field, mode === "daily" ? Infinity : records.rounds + 1);
      dice = random(seed, 99);
      best = records.bestOf(mode, seed);
      isPractice = mode === "daily" && records.dayOf(seed) !== null;
      flyers.clear();
      bodies.clear();
      sleepers = [];
      clearing = null;
      [tally, broken, waves] = [empty(), [], []];
      [feats, fresh, hurtAt] = [noFeats(), [], 0];
      [phase, clock, hearts, mercy, praised] = ["ready", 0, HEARTS, 0, isPractice];
      const usual = mode === "main" ? (records.usual ?? 0) : null;
      isNew = usual !== null && usual < NEW.score;
      [charge, starWaits, feasts] = [mode === "first" ? METER.first : isNew ? NEW.meter : METER.start, 0, 0];
      [line, stroke, lifted, clean, rush, wakes] = [null, 0, 0, 0, null, Infinity];
      [waveIndex, waveId, next, feast] = [0, 0, null, null];
      progress = usual !== null && usual >= WARM.from ? Math.min(WARM.most, usual / WARM.points) : 0;
      [hurt, lined, size, lesson, repeats, dropped] = [false, 0, 0, 0, 0, false];
      [readyAt, restsUntil, haste] = [0, 0, 0];
    },
    step(dt, heard) {
      [commands, events] = [[], []];
      if (phase === "idle") return { commands, events };
      if (phase === "ready") open();
      else {
        advance(dt);
        // One after the other: the round can end in the middle of them.
        for (const event of heard) if (phase === "play") hear(event);
      }
      if (phase === "play") {
        if (line && clock >= line.until) closeLine();
        wake();
        for (const [id, { path, cuts, free }] of flyers) {
          if (clock > path.enter + FORGET + (free ? 2 * RUSH.seconds : 0) || (cuts > 0 && clock > path.enter + FORGET)) flyers.delete(id);
        }
        direct();
      }
      return { commands, events };
    },
  };
}
