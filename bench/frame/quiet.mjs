import { execFileSync } from "node:child_process";

/** Processor time that other programs take now, in cores. A busy neighbour raises the clock of the processor, which makes every light load look up to four times faster. */
export function neighbours() {
  const own = new Set([process.pid]);
  const rows = execFileSync("top", ["-l", "2", "-s", "1", "-n", "25", "-stats", "pid,ppid,cpu,command"], { encoding: "utf8" }).split(/^PID.*$/m).at(-1).trim().split("\n")
    .map((line) => line.trim().match(/^(\d+)\S*\s+(\d+)\s+([\d.]+)\s+(.*)$/)).filter(Boolean);
  const busy = rows.filter(([, pid, parent, , name]) => !own.has(+pid) && !own.has(+parent) && !name.startsWith("top"));
  return { cores: busy.reduce((sum, row) => sum + Number(row[3]) / 100, 0), names: busy.filter((row) => Number(row[3]) > 15).map((row) => `${row[4].trim()} ${row[3]}%`) };
}

/** Waits until the others take less than `most` cores, or until `patience` seconds have passed. Returns what they take then. */
export async function untilQuiet(most, patience) {
  const end = Date.now() + 1000 * patience;
  for (;;) {
    const now = neighbours();
    if (now.cores < most || Date.now() > end) return now;
    await new Promise((done) => setTimeout(done, 3000));
  }
}
