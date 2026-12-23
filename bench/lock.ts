import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FILE = join(tmpdir(), "jelly-lab-bench.lock");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until no other benchmark runs on this machine. Two at once would spoil each other's times. */
export async function takeTurn(): Promise<void> {
  for (;;) {
    try {
      writeFileSync(FILE, String(process.pid), { flag: "wx" });
      break;
    } catch {
      const owner = existsSync(FILE) ? Number(readFileSync(FILE, "utf8")) : 0;
      if (owner && !alive(owner)) rmSync(FILE, { force: true });
      else await new Promise((done) => setTimeout(done, 500));
    }
  }
  process.on("exit", () => rmSync(FILE, { force: true }));
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(1));
}
