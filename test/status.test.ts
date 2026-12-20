import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { nightStatus } from "../src/status.js";
import { createRunLog } from "../src/tools/log.js";

describe("nightStatus", () => {
  let dir: string;
  let runsDir: string;
  let stateDir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-status-"));
    runsDir = join(dir, "runs");
    stateDir = join(runsDir, "state");
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const item = (id: string) => ({ id, name: id, from: "1", to: "2" });
  const at = Date.parse("2026-12-20T23:00:00Z");

  it("says when no night has started, naming the project and its start command", () => {
    expect(nightStatus({ runsDir, stateDir })).toContain("No night has started yet");
    const other = nightStatus({
      runsDir: "runs/himanshu-systems__nats-studio",
      stateDir: "runs/state-himanshu-systems__nats-studio",
      repo: "himanshu-systems/nats-studio",
      configFile: "nightshift.nats-studio.config.json"
    });
    expect(other).toContain("Project: himanshu-systems/nats-studio (nightshift.nats-studio.config.json) · logs: runs/himanshu-systems__nats-studio/");
    expect(other).toContain("Start one with: npm run night -- nightshift.nats-studio.config.json");
  });

  it("shows progress, the item in flight, spend and the last log line of a running night", () => {
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-20", key: "k", finished: false });
    writeFileSync(join(stateDir, "crew.lock"), "4242");
    expect(nightStatus({ runsDir, stateDir, alive: () => true })).toContain("the Scout is still building the queue");

    writeJsonAtomic(join(stateDir, "queue-k.json"), { items: [item("a"), item("b"), item("c"), item("d")], parked: [] });
    writeJsonAtomic(join(stateDir, "items", "a.json"), { ...item("a"), status: "ready" });
    writeJsonAtomic(join(stateDir, "items", "b.json"), { ...item("b"), status: "parked" });
    writeJsonAtomic(join(stateDir, "items", "c.json"), { ...item("c"), status: "running", done: ["upgrade", "test"] });
    writeJsonAtomic(join(stateDir, "budget-2026-12-20.json"), {
      entries: [
        { at: "t", itemId: "a", source: "tirion", usd: 0.25 },
        { at: "t", itemId: "a", source: "agent", usd: 0.05 }
      ]
    });
    const log = createRunLog({ runsDir, night: "2026-12-20", now: () => new Date(at) });
    log.write({ kind: "RESUME", message: "unfinished night found" });
    log.write({ kind: "STEP", step: "fix", message: "Tirion is on it", item: { index: 3, total: 4, pkg: "c", from: "1", to: "2" } });

    const text = nightStatus({ runsDir, stateDir, now: at + 5 * 60_000, alive: () => true });
    expect(text).toContain("Night 2026-12-20: running (process 4242)");
    expect(text).toContain("Items: 2 of 4 finished (1 ready, 0 need you, 1 parked)");
    expect(text).toContain("Now: c 1 -> 2, done: upgrade, test");
    expect(text).toContain("Spent today: $0.30 over 1 Tirion runs");
    expect(text).toContain("Last log line, 5 min ago: c 1 -> 2 fix: Tirion is on it");
    expect(text).toContain("Restarts survived: 1");
    expect(text).not.toContain("Warning");

    // Quiet for too long while running: worth a look
    expect(nightStatus({ runsDir, stateDir, now: at + 45 * 60_000, alive: () => true })).toContain(
      "Warning: nothing logged for 45 min"
    );
    // The process is gone: say how it carries on
    expect(nightStatus({ runsDir, stateDir, now: at, alive: () => false })).toContain("the next start resumes it");
  });

  it("points to the report once the night has finished", () => {
    writeJsonAtomic(join(stateDir, "current-night.json"), { date: "2026-12-20", key: "k", finished: true });
    const text = nightStatus({ runsDir, stateDir });
    expect(text).toContain("Night 2026-12-20: finished");
    expect(text).toContain(join(runsDir, "2026-12-20", "morning-report.html"));
  });
});
