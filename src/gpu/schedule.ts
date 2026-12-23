/**
 * Overlapped schedule of the sequential solver for two teams of threads that run in lockstep, one for cells
 * and one for contacts and gravity.
 *
 * The reference solves the cells of a body one after another, then its contact points, and then starts the
 * next substep. Jobs that share no node commute exactly, so any order that keeps the sequence at every node
 * gives the same result. A substep has long chains of dependent jobs and few jobs side by side, but the next
 * substep can follow the current one through the body before that is finished. So the schedule of one substep
 * repeats every `period` ticks while it takes `span` ticks from start to end, as in a processor pipeline
 * (modulo scheduling, Rau 1994).
 */
export interface Job {
  /** The eight nodes that it reads and writes. */
  readonly nodes: Uint32Array;
  readonly isContact: boolean;
}

export interface Schedule {
  /** Ticks between the starts of two substeps. */
  readonly period: number;
  /** Ticks from the first to the last job of one substep. */
  readonly span: number;
  /** Tick within a substep, and thread within its team, of every job. */
  readonly tick: Uint32Array;
  readonly lane: Uint32Array;
  /** The same for the start of every node, which comes before its first job. Lanes count `startLanes`. */
  readonly startTick: Uint32Array;
  readonly startLane: Uint32Array;
}

/** Substeps that usually run without a pause. */
const USUAL_RUN = 12;
const LONGEST_PERIOD = 200;

/** `jobs` in the order of the reference: first all cells, then all contacts. */
export function schedule(jobs: readonly Job[], nodeCount: number, cellLanes: number, contactLanes: number, startLanes: number): Schedule {
  const contacts = jobs.filter((job) => job.isContact).length;
  let best: Schedule | null = null;
  const shortest = Math.ceil(Math.max(contacts / contactLanes, (jobs.length - contacts) / cellLanes, nodeCount / startLanes));
  for (let period = shortest; period < LONGEST_PERIOD; period++) {
    if (best && (USUAL_RUN - 1) * (period - best.period) > best.span) break;
    const placed = place(jobs, nodeCount, [cellLanes, contactLanes], period);
    const found = placed && addStarts(placed, jobs, nodeCount, startLanes);
    if (found && (!best || length(found) < length(best))) best = found;
  }
  if (!best) throw new Error("No schedule found");
  return best;
}

const length = ({ period, span }: Schedule) => (USUAL_RUN - 1) * period + span;

const ROUNDS = 40;

type Placed = Pick<Schedule, "period" | "span" | "tick" | "lane">;

function place(jobs: readonly Job[], nodeCount: number, lanes: readonly number[], period: number): Placed | null {
  const earliest = new Int32Array(jobs.length);
  const tick = new Uint32Array(jobs.length), lane = new Uint32Array(jobs.length);
  const last = new Int32Array(nodeCount);
  const used = [new Uint32Array(period), new Uint32Array(period)];
  for (let round = 0; round < ROUNDS; round++) {
    last.fill(-1);
    used[0].fill(0);
    used[1].fill(0);
    let span = 0;
    for (let j = 0; j < jobs.length; j++) {
      const { nodes, isContact } = jobs[j];
      const taken = used[+isContact];
      let t = Math.max(1, earliest[j]);
      for (let k = 0; k < 8; k++) t = Math.max(t, last[nodes[k]] + 1);
      while (taken[t % period] === lanes[+isContact]) t++;
      for (let k = 0; k < 8; k++) last[nodes[k]] = t;
      tick[j] = t;
      lane[j] = taken[t % period]++;
      span = Math.max(span, t + 1);
    }
    // A node must be done with one substep before the next one starts it. Where that fails, start later.
    let late = false;
    for (let j = 0; j < jobs.length; j++) {
      for (let k = 0; k < 8; k++) {
        const from = last[jobs[j].nodes[k]] + 2 - period;
        if (from <= tick[j]) continue;
        earliest[j] = Math.max(earliest[j], from);
        late = true;
      }
    }
    if (!late) return { period, span, tick, lane };
  }
  return null;
}

/** Puts the start of each node between its last job of the substep before and its first one of this. */
function addStarts(placed: Placed, jobs: readonly Job[], nodeCount: number, lanes: number): Schedule | null {
  const { period, tick } = placed;
  const first = new Int32Array(nodeCount).fill(placed.span), last = new Int32Array(nodeCount);
  jobs.forEach(({ nodes }, j) => {
    for (const node of nodes) {
      first[node] = Math.min(first[node], tick[j]);
      last[node] = Math.max(last[node], tick[j]);
    }
  });
  const earliest = last.map((t) => Math.max(0, t + 1 - period));
  const startTick = new Uint32Array(nodeCount), startLane = new Uint32Array(nodeCount);
  const taken = new Uint32Array(period);
  // The nodes with the least choice go first.
  const order = Array.from({ length: nodeCount }, (_, node) => node).sort((a, b) => first[a] - earliest[a] - (first[b] - earliest[b]));
  for (const node of order) {
    let best = first[node] - 1;
    for (let t = best; t >= earliest[node]; t--) if (taken[t % period] < taken[best % period]) best = t;
    if (taken[best % period] === lanes) return null;
    startTick[node] = best;
    startLane[node] = taken[best % period]++;
  }
  return { ...placed, startTick, startLane };
}
