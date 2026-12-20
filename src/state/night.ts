import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeJsonAtomic } from "./atomic.js";

export interface Night {
  /** The date the night started. A night that passes midnight keeps it. */
  date: string;
  /** Tells two nights of one date apart. */
  key: string;
}

export class LockedError extends Error {
  override name = "LockedError";
}

export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Only one crew may run at once. A lock left by a dead process is taken over. */
export function acquireLock(file: string, pid = process.pid): () => void {
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, String(pid), { flag: "wx" });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = Number(readFileSync(file, "utf8"));
      if (isAlive(holder)) throw new LockedError(`another crew is running (process ${holder})`);
      rmSync(file, { force: true });
    }
  }
  throw new LockedError(`cannot take ${file}`);
}

const pointer = (stateDir: string) => join(stateDir, "current-night.json");

/** The unfinished night if there is one, otherwise a new one. */
export function openNight(stateDir: string, now: { date: string; key: string }): Night & { resumed: boolean } {
  const file = pointer(stateDir);
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Night & { finished: boolean };
    if (!saved.finished) return { date: saved.date, key: saved.key, resumed: true };
  }
  writeJsonAtomic(file, { ...now, finished: false });
  return { ...now, resumed: false };
}

export function finishNight(stateDir: string, night: Night): void {
  writeJsonAtomic(pointer(stateDir), { date: night.date, key: night.key, finished: true });
}
