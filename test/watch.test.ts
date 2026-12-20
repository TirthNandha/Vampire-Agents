import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openBudget } from "../src/budget.js";
import type { Queue, QueueItem } from "../src/queue.js";
import { runSession } from "../src/session.js";
import { writeJsonAtomic } from "../src/state/atomic.js";
import { LABELS, type GitHub } from "../src/tools/github.js";
import { createRunLog } from "../src/tools/log.js";
import type { Gate } from "../src/tools/sonar.js";
import { nightStartedAt, runWatch, type WatchDeps } from "../src/watch.js";
import { stateFile, type ItemState } from "../src/workflows/item.js";

const makeItem = (id: string, kind: "upgrade" | "wording" = "upgrade"): QueueItem => ({
  id,
  kind,
  name: id,
  from: "1.0.0",
  to: "1.1.0",
  branch: `nightshift/${id}`,
  shipped: true,
  direct: true,
  advisories: [],
  through: [],
  chains: [],
  copies: []
});

const OK: Gate = { status: "OK", failed: [] };

describe("runWatch", () => {
  let dir: string;
  let stateDir: string;
  let runsDir: string;
  let time: number;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-watch-"));
    vi.stubEnv("OMEGA_HOME", join(dir, "omega-home"));
    runsDir = join(dir, "runs");
    stateDir = join(runsDir, "state");
    time = Date.parse("2026-12-21T22:00:00Z");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const makeDeps = (over: Partial<WatchDeps> = {}): {
    deps: WatchDeps;
    calls: string[];
    reports: ItemState[][];
    logText: () => string;
  } => {
    const calls: string[] = [];
    const reports: ItemState[][] = [];
    const log = createRunLog({ runsDir, night: "2026-12-21", now: () => new Date(time) });
    log.write({ kind: "START", message: "new night" });
    const budget = openBudget({ file: join(stateDir, "budget.json"), caps: { maxNightUsd: 10, maxItemUsd: 1 } });
    const github: Pick<GitHub, "ciStatus" | "markReady" | "setLabel"> = {
      ciStatus: async () => "success",
      markReady: async (pr) => void calls.push(`ready:${pr.number}`),
      setLabel: async (pr, label) => void calls.push(`label:${pr.number}:${label}`)
    };
    const deps: WatchDeps = {
      night: { date: "2026-12-21", key: "k1" },
      stateDir,
      minHours: 1,
      intervalMs: 30 * 60_000,
      budget,
      repo: { head: async () => "sha1", diff: async () => "" },
      github,
      sonar: { gate: async () => OK },
      plan: async (): Promise<Queue> => ({ items: [], parked: [] }),
      runItem: async (entry) => {
        const next: ItemState = { id: entry.id, name: entry.name, from: entry.from, to: entry.to, status: "ready" };
        writeJsonAtomic(stateFile(stateDir, entry.id), next);
        return next;
      },
      report: (states) => void reports.push(states),
      log,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      ...over
    };
    return {
      deps,
      calls,
      reports,
      logText: () => readFileSync(log.textFile, "utf8")
    };
  };

  it("reads tonight's start time from events.jsonl so a crash mid-watch keeps the original deadline", () => {
    const log = createRunLog({ runsDir, night: "2026-12-21", now: () => new Date(time) });
    expect(nightStartedAt(log.jsonlFile, 123)).toBe(123);
    log.write({ kind: "START", message: "new night" });
    expect(nightStartedAt(log.jsonlFile, 0)).toBe(time);
  });

  it("promotes late-finishing PRs when clean, keeps risky ones as needs_human, and records late failures", async () => {
    const items = [
      makeItem("clean"),
      makeItem("wording", "wording"),
      makeItem("testchange"),
      makeItem("bigcode"),
      makeItem("failedci"),
      makeItem("broken")
    ];
    writeJsonAtomic(join(stateDir, "queue-k1.json"), { items, parked: [] });
    const waiting = (id: string, num: number): ItemState => ({
      id,
      name: id,
      from: "1.0.0",
      to: "1.1.0",
      status: "needs_human",
      worktree: `/w/${id}`,
      pr: { number: num, url: `https://example/pull/${num}`, isDraft: true },
      reason: "CI or SonarQube gave no result in 20 minutes"
    });
    for (const [idx, entry] of items.entries()) {
      writeJsonAtomic(stateFile(stateDir, entry.id), waiting(entry.id, idx + 1));
    }

    const { deps, calls, reports, logText } = makeDeps({
      repo: {
        head: async (w) => {
          if (w.endsWith("broken")) throw new Error("worktree missing");
          return w;
        },
        diff: async (w) => {
          if (w.endsWith("testchange")) return "diff --git a/test/a.js b/test/a.js\n@@ -1 +1 @@\n-old\n+new\n";
          if (w.endsWith("bigcode")) return "diff --git a/lib/new.js b/lib/new.js\nnew file mode 100644\n";
          return "";
        }
      },
      github: {
        ciStatus: async (sha) => (sha.endsWith("failedci") ? "failure" : "success"),
        markReady: async (pr) => void calls.push(`ready:${pr.number}`),
        setLabel: async (pr, label) => void calls.push(`label:${pr.number}:${label}`)
      }
    });

    const states = await runWatch(deps);
    expect(states.find((s) => s.id === "clean")?.status).toBe("ready");
    expect(states.find((s) => s.id === "wording")?.status).toBe("needs_human");
    expect(states.find((s) => s.id === "testchange")).toMatchObject({
      status: "needs_human",
      reason: expect.stringContaining("existing tests expect")
    });
    expect(states.find((s) => s.id === "bigcode")).toMatchObject({
      status: "needs_human",
      reason: expect.stringContaining("new source file")
    });
    expect(states.find((s) => s.id === "failedci")).toMatchObject({ status: "needs_human", reason: "CI failed" });
    expect(calls).toEqual(["ready:1", `label:1:${LABELS.ready}`]);
    expect(reports.length).toBeGreaterThanOrEqual(1);
    expect(logText()).toContain("PR #1 finished late checks and is now ready");
    expect(logText()).toContain("broken: check error: worktree missing");
  });

  it("detects a moved base branch, runs newly unlocked items, and retries transient parks", async () => {
    const a = makeItem("a");
    const b = makeItem("b");
    writeJsonAtomic(join(stateDir, "queue-k1.json"), { items: [a], parked: [] });
    writeJsonAtomic(stateFile(stateDir, "a"), {
      id: "a",
      name: "a",
      from: "1.0.0",
      to: "1.1.0",
      status: "parked",
      reason: "SonarQube answered 503"
    });

    let baseCalls = 0;
    const ran: string[] = [];
    const { deps, logText } = makeDeps({
      minHours: 0.5,
      intervalMs: 30 * 60_000,
      fetchBase: async () => (++baseCalls === 1 ? "base1111" : "base2222"),
      plan: async () => ({ items: [a, b], parked: [] }),
      runItem: async (entry) => {
        ran.push(entry.id);
        const next: ItemState = { id: entry.id, name: entry.name, from: entry.from, to: entry.to, status: "ready" };
        writeJsonAtomic(stateFile(stateDir, entry.id), next);
        return next;
      }
    });

    const states = await runWatch(deps);
    expect(ran.sort()).toEqual(["a", "b"]);
    expect(states.map((s) => s.status)).toEqual(["ready", "ready"]);
    expect(logText()).toContain("watch retrying transient failure");
    expect(logText()).toContain("base base2222");
  });

  it("stops watching immediately when the night budget is exhausted, and runs via runSession when minHours is set", async () => {
    const { deps, logText } = makeDeps();
    deps.budget.recordTirion("exhaust", 10);
    await runWatch(deps);
    expect(logText()).toContain("BUDGET-STOP");

    // End-to-end through runSession with minHours in the past so the watch loop exits cleanly
    writeFileSync(join(dir, "package.json"), "{}");
    writeFileSync(join(dir, "package-lock.json"), '{"packages":{}}');
    const sessionDir = join(dir, "session-runs");
    const states = await runSession({
      runsDir: sessionDir,
      env: {},
      minHours: 0.00001,
      watchIntervalMinutes: 0.0001,
      orphans: () => 0,
      open: async (_night, log) => {
        const budget = openBudget({ file: join(sessionDir, "state", "budget.json"), caps: { maxNightUsd: 10, maxItemUsd: 1 } });
        return {
          planDeps: {
            targetDir: dir,
            baseline: { node: process.version, tests: { failing: [] } } as never,
            exec: async (_c, args) => ({
              stdout: args[0] === "ls" ? '{"dependencies":{}}' : args[0] === "outdated" ? "{}" : '{"vulnerabilities":{}}',
              stderr: "",
              status: 0,
              timedOut: false
            }),
            stateDir: join(sessionDir, "state")
          },
          tirion: { sweep: async () => [] },
          budget,
          fetchBase: async () => "deadbeef",
          items: {
            log,
            stateDir: join(sessionDir, "state"),
            triage: {} as never,
            item: {
              repo: { head: async () => "sha", diff: async () => "" } as never,
              github: { ciStatus: async () => undefined, markReady: async () => undefined, setLabel: async () => undefined } as never,
              sonar: { gate: async () => undefined } as never,
              budget
            } as never
          }
        };
      }
    });
    expect(states).toEqual([]);
  });
});
