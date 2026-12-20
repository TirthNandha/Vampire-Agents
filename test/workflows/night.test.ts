import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Queue, QueueItem } from "../../src/queue.js";
import { writeJsonAtomic } from "../../src/state/atomic.js";
import { createRunLog } from "../../src/tools/log.js";
import { stateFile, type ItemState } from "../../src/workflows/item.js";
import { isTransientPark, runNight, type NightDeps } from "../../src/workflows/night.js";

const item = (id: string) => ({ id, name: id, from: "1", to: "2" }) as QueueItem;
const night = { date: "2026-12-19", key: "1" };

describe("runNight", () => {
  let dir: string;
  let ran: string[];
  let plans: number;
  let reports: ItemState[][];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-wf-"));
    vi.stubEnv("OMEGA_HOME", join(dir, "omega-home"));
    ran = [];
    plans = 0;
    reports = [];
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const done = (entry: QueueItem): ItemState => {
    const state: ItemState = { id: entry.id, name: entry.name, from: "1", to: "2", status: "ready" };
    writeJsonAtomic(stateFile(dir, entry.id), state);
    return state;
  };

  const deps = (over: Partial<NightDeps> = {}): NightDeps => ({
    night,
    stateDir: dir,
    plan: async (): Promise<Queue> => {
      plans += 1;
      const queue = { items: [item("a"), item("b")], parked: [] };
      return queue;
    },
    runItem: async (entry) => (ran.push(entry.id), done(entry)),
    canStartItem: () => true,
    report: (states) => void reports.push(states),
    log: createRunLog({ runsDir: join(dir, "runs"), night: night.date }),
    ...over
  });

  const log = () => readFileSync(join(dir, "runs", night.date, "night-shift.log"), "utf8");
  const checkpoint = () => JSON.parse(readFileSync(join(dir, `night-${night.date}.json`), "utf8"));

  it("scouts, runs each item once, reports, and saves checkpoints", async () => {
    const states = await runNight(deps());
    expect(ran).toEqual(["a", "b"]);
    expect(states.map((state) => state.status)).toEqual(["ready", "ready"]);
    expect(reports).toHaveLength(1);
    expect(checkpoint().key).toBe(night.key);
    expect(JSON.parse(readFileSync(join(dir, "starts", "b.json"), "utf8"))).toEqual({ starts: 1 });
    // No Omega API outside the cookbook recipes keeps a store of its own
    expect(existsSync(join(dir, "durable"))).toBe(false);
    await runNight(deps());
    expect(ran).toEqual(["a", "b"]);
    expect(plans).toBe(1);
  });

  it("runs a cut-off item again, skips finished ones and does not scout twice", async () => {
    // As a process killed inside item b leaves it: a finished, b started once and still running
    writeJsonAtomic(join(dir, `queue-${night.key}.json`), { items: [item("a"), item("b")], parked: [] });
    done(item("a"));
    writeJsonAtomic(join(dir, "starts", "b.json"), { starts: 1 });
    writeJsonAtomic(stateFile(dir, "b"), { id: "b", name: "b", from: "1", to: "2", status: "running", done: ["upgrade"] });
    await runNight(deps());
    expect(ran).toEqual(["b"]);
    expect(plans).toBe(0);
    expect(log()).toContain("already ready");
    expect(log()).toContain("RETRY");
  });

  it("resumes from the saved checkpoint without repeating finished steps", async () => {
    await expect(
      runNight(
        deps({
          report: () => {
            throw new Error("disk full");
          }
        })
      )
    ).rejects.toThrow("night report failed");
    ran = [];
    await runNight(deps());
    expect(ran).toEqual([]);
    expect(plans).toBe(1);
    expect(reports).toHaveLength(1);
  });

  it("parks an item that throws and carries on", async () => {
    const states = await runNight(
      deps({
        runItem: async (entry) => {
          if (entry.id === "a") throw new Error("boom");
          return done(entry);
        }
      })
    );
    expect(states.map((state) => state.status)).toEqual(["parked", "ready"]);
    expect(log()).toContain("boom");
  });

  it("parks an item that was cut off twice, keeping any open pull request as needs_human", async () => {
    writeJsonAtomic(join(dir, "starts", "a.json"), { starts: 2 });
    writeJsonAtomic(join(dir, "starts", "b.json"), { starts: 2 });
    writeJsonAtomic(stateFile(dir, "b"), {
      id: "b",
      name: "b",
      from: "1",
      to: "2",
      status: "running",
      pr: { number: 12, url: "https://example/pull/12", isDraft: true }
    });
    const states = await runNight(deps());
    expect(ran).toEqual([]);
    expect(states[0]).toMatchObject({ id: "a", status: "parked" });
    expect(states[1]).toMatchObject({
      id: "b",
      status: "needs_human",
      pr: { number: 12, url: "https://example/pull/12", isDraft: true }
    });
    expect(log()).toContain("cut off 2 times");
  });

  it("starts nothing more when the budget is gone, and says so once", async () => {
    await runNight(deps({ canStartItem: () => false }));
    expect(ran).toEqual([]);
    expect(log().match(/BUDGET-STOP/g)).toHaveLength(1);
  });

  it("stops at the item limit and reports a run that failed", async () => {
    await runNight(
      deps({
        maxItems: 1,
        runItem: async (entry) => {
          ran.push(entry.id);
          // Returns nothing usable, so the item fails and is parked
          return undefined as unknown as ItemState;
        }
      })
    );
    expect(ran).toEqual(["a"]);
    expect(log()).toContain("PARK");
  });

  it("retries transient parks on a fresh night, while keeping permanent parks and finished items", async () => {
    expect(isTransientPark(undefined)).toBe(false);
    expect(isTransientPark({ ...item("a"), status: "ready", reason: "timed out" })).toBe(false);
    expect(isTransientPark({ ...item("a"), status: "parked", reason: "SonarQube answered 503" })).toBe(true);
    expect(isTransientPark({ ...item("a"), status: "parked", reason: "cut off 2 times, so a person should look" })).toBe(false);
    expect(isTransientPark({ ...item("a"), status: "parked", reason: "a fresh install already gets the fixed version, so there is nothing to change" })).toBe(false);

    writeJsonAtomic(stateFile(dir, "a"), { id: "a", name: "a", from: "1", to: "2", status: "parked", reason: "npm install timed out" });
    writeJsonAtomic(join(dir, "starts", "a.json"), { starts: 1 });
    writeJsonAtomic(stateFile(dir, "b"), {
      id: "b",
      name: "b",
      from: "1",
      to: "2",
      status: "parked",
      reason: "still vulnerable after an override: 1.0.0"
    });

    const states = await runNight(deps({ night: { date: "2026-12-20", key: "2", resumed: false } }));
    expect(ran).toEqual(["a"]);
    expect(states.map((s) => s.status)).toEqual(["ready", "parked"]);
    expect(readFileSync(join(dir, "runs", "2026-12-19", "night-shift.log"), "utf8")).toContain(
      "retrying a transient park from an earlier night"
    );
  });
});
