import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Run } from "./exec.js";

/** No command of the crew may run longer than this, so an older record is from a reused number. */
const MAX_AGE_MS = 3_600_000;

export type Kill = (pid: number) => boolean;

/** Kills a process group, or the process when it leads none. False when nothing was there. */
export const killGroup: Kill = (pid) => {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, "SIGKILL");
      return true;
    } catch {
      // not there
    }
  }
  return false;
};

/** Records each running command, so that a restart can stop what a killed crew left behind. */
export function trackedRun(dir: string, exec: Run): Run {
  mkdirSync(dir, { recursive: true });
  return async (command, args, options) => {
    let record: string | undefined;
    try {
      return await exec(command, args, {
        ...options,
        onStart: (pid) => {
          record = join(dir, String(pid));
          writeFileSync(record, command);
        }
      });
    } finally {
      if (record) rmSync(record, { force: true });
    }
  };
}

/** Stops the commands a dead crew was running. Only the lock holder may call this. */
export function stopRecorded(dir: string, kill: Kill = killGroup, now = Date.now()): number {
  if (!existsSync(dir)) return 0;
  let stopped = 0;
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    const pid = Number(name);
    if (pid > 1 && now - statSync(file).mtimeMs < MAX_AGE_MS && kill(pid)) stopped += 1;
    rmSync(file, { force: true });
  }
  return stopped;
}

export type ListProcesses = () => string;

export const listProcesses: ListProcesses = () => {
  // A fixed path, so that nothing earlier on PATH can stand in for ps
  const result = spawnSync("/bin/ps", ["-axo", "pid=,command="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error(`cannot list processes: ${result.error?.message ?? result.stderr}`);
  }
  return result.stdout;
};

/**
 * Stops every process whose command line holds the marker. Omega starts Tirion in its own process
 * group, so it outlives a killed crew and would keep editing the worktree.
 */
export function stopMatching(marker: string, list: ListProcesses = listProcesses, kill: Kill = killGroup): number {
  return list()
    .split("\n")
    .filter((line) => line.includes(marker))
    .map((line) => Number.parseInt(line, 10))
    .filter((pid) => pid > 1 && pid !== process.pid && kill(pid)).length;
}
