import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkDrill, takeSnapshot } from "../src/drill.js";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { createRunLog, type LogEvent } from "../src/tools/log.js";

const item = { index: 1, total: 2, pkg: "qs", from: "1", to: "2" };
const event = (kind: LogEvent["kind"], step?: string): LogEvent => ({
  at: "t",
  kind,
  message: "m",
  item,
  ...(step ? { step } : {})
});

describe("drill", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-drill-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("snapshots the finished items and the log length of an unfinished night", () => {
    const state = join(dir, "state");
    expect(() => takeSnapshot(dir)).toThrow("no unfinished night");
    writeJsonAtomic(join(state, "current-night.json"), { date: "2026-12-19", key: "1", finished: false });
    expect(takeSnapshot(dir)).toMatchObject({ events: 0, finished: [] });
    writeJsonAtomic(join(state, "queue-1.json"), { items: [{ id: "a", name: "qs" }, { id: "b", name: "send" }] });
    writeJsonAtomic(join(state, "items", "a.json"), { status: "ready" });
    createRunLog({ runsDir: dir, night: "2026-12-19" }).write({ kind: "START", message: "x" });
    expect(takeSnapshot(dir)).toMatchObject({ events: 1, finished: ["qs"] });
    writeJsonAtomic(join(state, "current-night.json"), { date: "2026-12-19", key: "1", finished: true });
    expect(() => takeSnapshot(dir)).toThrow("ended before the kill");
  });

  it("reads another target's state folder", () => {
    const state = join(dir, "state-o__r");
    writeJsonAtomic(join(state, "current-night.json"), { date: "2026-12-19", key: "1", finished: false });
    writeJsonAtomic(join(state, "queue-1.json"), { items: [{ id: "a", name: "qs" }] });
    writeJsonAtomic(join(state, "items", "a.json"), { status: "parked" });
    expect(() => takeSnapshot(dir)).toThrow("no unfinished night");
    expect(takeSnapshot(dir, state)).toMatchObject({ finished: ["qs"] });
  });

  const pr = (headRefName: string, state = "OPEN") => ({ headRefName, state });

  it("passes a clean resume", () => {
    const after = [event("RESUME"), event("STEP", "skip")];
    const pulls = [pr("nightshift/a"), pr("nightshift/a", "CLOSED"), pr("other"), pr("other")];
    expect(checkDrill({ finished: ["qs"] }, after, pulls)).toEqual([]);
  });

  it("names each broken assertion", () => {
    const pulls = [pr("nightshift/a"), pr("nightshift/a"), pr("nightshift/a")];
    expect(checkDrill({ finished: ["qs"] }, [event("START")], pulls)).toEqual([
      "no RESUME line",
      "qs: finished, but no skip line",
      "qs: finished, but run again",
      "duplicate pull requests for nightshift/a"
    ]);
  });
});
