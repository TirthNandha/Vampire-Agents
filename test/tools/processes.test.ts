import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run, type Run } from "../../src/tools/exec.js";
import { killGroup, listProcesses, stopMatching, stopRecorded, trackedRun } from "../../src/tools/processes.js";

describe("processes", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-proc-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("records a command while it runs, and only then", async () => {
    const seen: string[][] = [];
    const spy: Run = (command, args, options) =>
      run(command, args, {
        ...options,
        onStart: (pid) => {
          options.onStart?.(pid);
          seen.push(readdirSync(dir));
        }
      });
    const result = await trackedRun(dir, spy)(process.execPath, ["-e", ""], { cwd: "." });
    expect(result.status).toBe(0);
    expect(seen[0]).toHaveLength(1);
    expect(readdirSync(dir)).toEqual([]);
    await trackedRun(dir, run)("no-such-command-here", [], { cwd: "." });
    expect(readdirSync(dir)).toEqual([]);
  });

  it("kills what a dead crew left, ignoring old records", () => {
    writeFileSync(join(dir, "4001"), "npm");
    writeFileSync(join(dir, "4002"), "npm");
    writeFileSync(join(dir, "4003"), "npm");
    utimesSync(join(dir, "4002"), new Date(0), new Date(0));
    const killed: number[] = [];
    expect(stopRecorded(dir, (pid) => (killed.push(pid), pid === 4001))).toBe(1);
    expect(killed.sort()).toEqual([4001, 4003]);
    expect(readdirSync(dir)).toEqual([]);
    expect(stopRecorded(join(dir, "absent"))).toBe(0);
  });

  it("kills only the processes that carry the marker", () => {
    const list = () => `  501 tirion --result-file /s/results/a.json\n  502 vim notes\n${process.pid} x /s/results\n`;
    const killed: number[] = [];
    expect(stopMatching("/s/results", list, (pid) => (killed.push(pid), true))).toBe(1);
    expect(killed).toEqual([501]);
  });

  it("stops a real process group and says when there is none", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { detached: true, stdio: "ignore" });
    const exited = new Promise((done) => child.once("exit", (_code, signal) => done(signal)));
    expect(killGroup(child.pid as number)).toBe(true);
    await expect(exited).resolves.toBe("SIGKILL");
    expect(killGroup(child.pid as number)).toBe(false);
  });

  it("lists processes, or says why it cannot", () => {
    try {
      expect(listProcesses()).toContain(String(process.pid));
    } catch (error) {
      // Some sandboxes refuse ps
      expect((error as Error).message).toContain("cannot list processes");
    }
  });
});
