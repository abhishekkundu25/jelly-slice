import { Liquids, type Figure, type HeldShot, type LiquidShot } from ".";
import { Inside } from "./inside";
import { MOST } from "./loose";
import { Mesher, MOTION, type Jelly } from "./mesher";
import { airOf, formOf, levelOf, portionOf, sideOf, unpack, type Answer, type Mail, type Mesh, type Order, type Places, type PocketNews, type Saved, type SentPocket } from "./messages";
import type { Pose, Side } from "./pocket";
import type { PuddleShot } from "./puddle";
import { Thermostat } from "./thermostat";
import type { MouldId } from "../core/types";

/** The page can ask for so many snapshots that it does not have yet. */
const REMEMBERED = 16;
/** Memory is given out with some to spare, so that it fits the next time too. */
const SPARE = 1.3;
/** Blocks that wait to be used again. The smallest go first. */
const MOST_USED = 6;

const NOTHING = new Float32Array(0);

type Post = (answer: Answer, transfer: ArrayBuffer[]) => void;
type Of<Kind extends Order["kind"]> = Extract<Order, { kind: Kind }>;

/** The worker's side: has all liquid while some of it is loose, and tells the page after each step what it looks like. */
export class Keeper {
  private readonly liquids: Liquids;
  private readonly thermostat: Thermostat;
  /** With the numbers of the liquids as codes. */
  private readonly mesher: Mesher;
  private readonly forms = new Map<number, NonNullable<SentPocket["form"]>>();
  private readonly pieces = new Map<number, { readonly mould: MouldId; readonly size: number; readonly sides: readonly Side[] | null }>();
  private readonly poses = new Map<number, Pose>();
  private readonly skins = new Map<number, Jelly>();
  /** The pieces whose surfaces came with the mail at hand. */
  private arrived: ReadonlySet<number> = new Set();
  private readonly shots = new Map<number, LiquidShot>();
  private used: ArrayBuffer[] = [];
  /** What the page has seen. */
  private shown = -1;
  private shownPuddle = -1;
  private sentPuddle: PuddleShot | null = null;
  private saved: Saved[] = [];
  private gushes: Answer["gushes"][number][] = [];
  /** Seconds until the picture is drawn. */
  private ahead = 1 / 60;
  /** The gravity of a hidden pour that has not ended. */
  private trying = 0;

  constructor(names: readonly string[], isTouched: boolean, private readonly post: Post) {
    this.liquids = new Liquids(names);
    this.thermostat = this.liquids.thermostat = new Thermostat(isTouched, true);
    this.liquids.onGush = (at, strength) => void this.gushes.push({ at: at.toArray(), strength });
    this.mesher = new Mesher(MOST, names.map((_, kind) => kind));
  }

  /** Works a little on what nobody waits for. Returns whether there is more. */
  idle(): boolean {
    const { liquids, thermostat } = this;
    if (this.trying === 0 || !thermostat.tries || liquids.loose.count > 0) return false;
    liquids.rehearse(thermostat, this.trying);
    return thermostat.tries;
  }

  take(mail: Mail): void {
    this.used.push(...mail.used);
    this.thermostat.fixed = mail.fixed && levelOf(mail.fixed);
    this.liquids.sky = mail.sky;
    this.arrived = new Set(mail.skins.map(({ id }) => id));
    let at = 0;
    for (const { id, length } of mail.skins) {
      let skin = this.skins.get(id);
      if (skin?.position.length !== length) this.skins.set(id, (skin = { position: new Float32Array(length), normal: new Float32Array(length) }));
      skin.position.set(new Float32Array(mail.block, at, length));
      skin.normal.set(new Float32Array(mail.block, at + 4 * length, length));
      at += 8 * length;
    }
    for (const order of mail.orders) this.follow(order);
    this.answer(mail);
  }

  private follow(order: Order): void {
    const { liquids } = this;
    switch (order.kind) {
      case "warm":
        this.trying = order.gravity;
        return;
      case "load":
        return this.load(order);
      case "pour": {
        const [place] = unpack(order.place);
        return liquids.pour(place!, order.mould, order.liquid, order.size);
      }
      case "divide":
        return liquids.divide(order.id, order.portions.map(portionOf));
      case "burst":
        return liquids.burst(order.id, order.share, order.force);
      case "remove":
        return liquids.remove(order.id);
      case "step":
        return this.step(order);
      case "save":
        return this.save(order.ticket);
      case "clear":
        for (const map of [this.forms, this.pieces, this.poses, this.skins, this.shots]) map.clear();
        return liquids.clear();
    }
  }

  private step({ dt, gravity, places, fresh }: Of<"step">): void {
    for (const { id, mould, size, sides } of fresh) this.pieces.set(id, { mould, size, sides: sides && sides.map(sideOf) });
    this.forgetOthers(places);
    const figures = unpack(places).flatMap(({ id, pose, reach, moved }): Figure[] => {
      const piece = this.pieces.get(id), skin = this.skins.get(id), known = this.poses.get(id);
      if (!piece || (!skin && !this.liquids.sky)) return [];
      if (moved || !known) this.poses.set(id, pose);
      return [{ id, pose: this.poses.get(id)!, reach, moved: moved || !known, ...piece, position: skin?.position ?? NOTHING }];
    });
    this.ahead = dt;
    this.liquids.advance(dt, figures, gravity);
  }

  /** What is gone never comes back without being sent again. The surfaces of a mail are those after all of its orders. */
  private forgetOthers({ ids }: Places): void {
    const there = new Set(ids);
    for (const map of [this.pieces, this.poses] as Map<number, unknown>[]) for (const id of map.keys()) if (!there.has(id)) map.delete(id);
    for (const id of this.skins.keys()) if (!there.has(id) && !this.arrived.has(id)) this.skins.delete(id);
  }

  private load({ shot, places }: Of<"load">): void {
    const { liquids } = this;
    let from: LiquidShot | undefined;
    if (typeof shot === "number") from = this.shots.get(shot);
    else {
      const pockets = new Map<number, HeldShot>();
      for (const { id, key, form, volume, air, takes } of shot.pockets) {
        if (form) this.forms.set(key, formOf(form));
        pockets.set(id, { pocket: { ...this.forms.get(key)!, volume, air: airOf(air) }, takes });
      }
      from = { ...shot, pockets, level: levelOf(shot.level), bytes: 0 };
    }
    this.forgetOthers(places);
    const pieces = unpack(places);
    this.poses.clear();
    for (const { id, pose } of pieces) this.poses.set(id, pose);
    if (from) liquids.restore(from, pieces);
    liquids.feel();
    this.shown = this.shownPuddle = -1;
  }

  private save(ticket: number): void {
    const shot = this.liquids.save(), { pockets, loose, level, puddle } = shot;
    this.shots.set(ticket, shot);
    for (const old of this.shots.keys()) if (this.shots.size > REMEMBERED) this.shots.delete(old);
    this.saved.push({ ticket, level, loose, puddle: puddle === this.sentPuddle ? null : puddle, pockets: Array.from(pockets, ([id, { pocket: { volume, air }, takes }]) => ({ id, volume, air, takes })) });
    this.sentPuddle = puddle;
  }

  private answer({ number, block, coarse }: Mail): void {
    const { liquids, thermostat, saved, gushes } = this, changed = liquids.version !== this.shown, transfer = [block], start = performance.now();
    this.shown = liquids.version;
    this.saved = [];
    this.gushes = [];
    const [pockets, shares] = this.pockets(), mesh = changed ? this.mesh(coarse) : null, chart = changed ? this.chart() : undefined;
    if (changed) thermostat.drew(performance.now() - start);
    for (const memory of [shares, mesh?.block, chart?.block]) if (memory) transfer.push(memory);
    this.post({ number, changed, moves: liquids.moves, volume: liquids.volume, pockets, shares, mesh, chart, saved, gushes, report: thermostat.report, used: block }, transfer);
  }

  private pockets(): [PocketNews[], ArrayBuffer | null] {
    const pockets: PocketNews[] = [], grids: Inside[] = [];
    let at = 0;
    for (const { id, volume, within, takes, view: { full, inside } } of this.liquids.pockets()) {
      const grid = inside instanceof Inside ? inside : null;
      pockets.push({ id, volume, within, takes, full, grid: grid && { cell: grid.cell, from: grid.from.toArray(), size: grid.size, at } });
      if (grid) grids.push(grid), (at += 4 * grid.share.length);
    }
    if (at === 0) return [pockets, null];
    const shares = this.memory(at);
    grids.reduce((from, { share }) => (new Float32Array(shares, from, share.length).set(share), from + 4 * share.length), 0);
    return [pockets, shares];
  }

  private mesh(coarse: boolean): Mesh {
    const { liquids: { drops, loose, solids }, mesher } = this, { kind, count } = drops;
    if (count > 0) {
      mesher.wrap(drops, drops.gap, coarse, this.skins.values(), this.liquids.sky !== null);
      mesher.carry(loose.cling(this.ahead), drops.gap);
    }
    const vertices = count > 0 ? mesher.vertices : 0, indices = count > 0 ? mesher.indices : 0;
    const block = this.memory(vertices * (12 + MOTION + 8) + 4 * indices);
    new Float32Array(block, 0, 3 * vertices).set(mesher.position.subarray(0, 3 * vertices));
    new Uint8Array(block, 12 * vertices, MOTION * vertices).set(mesher.motion.subarray(0, MOTION * vertices));
    new Uint32Array(block, (12 + MOTION) * vertices, indices).set(mesher.index.subarray(0, indices));
    new Int16Array(block, (12 + MOTION) * vertices + 4 * indices, 4 * vertices).set(mesher.normal.subarray(0, 4 * vertices));
    const same = kind.subarray(0, count).every((one) => one === kind[0]);
    return { vertices, indices, block, kind: same ? kind[0]! : mesher.code.slice(0, vertices), pieces: count > 0 ? loose.near.map((k) => solids[k]!.id) : [] };
  }

  private chart(): Answer["chart"] {
    const { chart, version } = this.liquids.puddle;
    if (version === this.shownPuddle) return undefined;
    this.shownPuddle = version;
    if (!chart) return null;
    const { cells, tops, tiles, ...frame } = chart, block = this.memory(cells.byteLength + tops.byteLength + tiles.byteLength);
    new Float32Array(block, 0, cells.length).set(cells);
    new Float32Array(block, cells.byteLength, tops.length).set(tops);
    new Uint16Array(block, cells.byteLength + tops.byteLength, tiles.length).set(tiles);
    return { frame, tiles: tiles.length, block };
  }

  /** At least so many bytes: the smallest block that came back and is large enough, or the large ones would go for little things. */
  private memory(bytes: number): ArrayBuffer {
    const at = this.used.sort((a, b) => a.byteLength - b.byteLength).findIndex(({ byteLength }) => byteLength >= bytes);
    if (at >= 0) return this.used.splice(at, 1)[0]!;
    this.used.splice(0, this.used.length - MOST_USED);
    return new ArrayBuffer(Math.ceil((SPARE * bytes) / 8) * 8);
  }
}
