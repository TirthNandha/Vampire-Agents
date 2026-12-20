import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeReport } from "../src/agents/reporter.js";
import { openBudget } from "../src/budget.js";
import { applySavedRisky, describeQueue, explainRisky, planQueue, runOne, type OneItemDeps } from "../src/crew.js";
import { writeJsonAtomic } from "../src/state/atomic.js";
import type { Baseline } from "../src/tools/baseline.js";
import type { Run } from "../src/tools/exec.js";
import { createRunLog } from "../src/tools/log.js";
import type { ItemState } from "../src/workflows/item.js";

const answers: Record<string, string> = {
  "audit --json": '{"vulnerabilities":{}}',
  "audit --omit=dev --json": '{"vulnerabilities":{}}',
  "outdated --json": "{}",
  "ls --all --json": '{"dependencies":{}}'
};

const npm: Run = async (_command, args) => ({
  stdout: answers[args.join(" ")] ?? "",
  stderr: "",
  status: 0,
  timedOut: false
});

const baseline = { node: "v22.24.0", tests: { failing: ["one"] } } as Baseline;

describe("crew", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-crew-"));
    vi.stubEnv("OMEGA_HOME", join(dir, "omega-home"));
    for (const [file, text] of [
      ["package.json", "{}"],
      ["package-lock.json", '{"packages":{}}']
    ] as const) {
      writeFileSync(join(dir, file), text);
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const plan = () => ({
    targetDir: dir,
    baseline,
    exec: npm,
    stateDir: join(dir, "state"),
    baselineFix: { id: "express-json-wording", name: "express.json() error wording" }
  });

  const deps = (maxNightUsd = 10): OneItemDeps => {
    const budget = openBudget({ file: join(dir, "budget.json"), caps: { maxNightUsd, maxItemUsd: 1 } });
    return {
      ...plan(),
      // Triage asks nothing for the wording item, and the workflow fails at its first step
      triage: {} as OneItemDeps["triage"],
      item: {
        budget,
        stateDir: join(dir, "state"),
        limits: { fixAttempts: 3, gateTimeoutMinutes: 1 },
        repo: {
          prepare: async () => {
            throw new Error("no worktree");
          }
        }
      } as unknown as OneItemDeps["item"],
      log: createRunLog({ runsDir: join(dir, "runs"), night: "2026-12-19" }),
      reportFile: join(dir, "report.md")
    };
  };

  it("plans the queue and saves it", async () => {
    const queue = await planQueue(plan());
    expect(queue.items.map((item) => item.id)).toEqual(["express-json-wording"]);
    expect(JSON.parse(readFileSync(join(dir, "state", "queue.json"), "utf8"))).toEqual(queue);
    const parked = { name: "a", from: "1.0.0", shipped: true, reason: "major" };
    const text = describeQueue({ items: queue.items, parked: [parked] });
    expect(text).toContain("1 items to attempt, 1 parked");
    expect(text).toContain("parked a 1.0.0: major");
  });

  it("runs one item and writes the log and the report", async () => {
    const d = deps();
    const state = await runOne("express-json-wording", d);
    expect(state.status).toBe("parked");
    const log = readFileSync(d.log.textFile, "utf8");
    expect(log).toContain("START");
    expect(log).toContain("item 01/01");
    expect(log).toContain("PARK");
    expect(log).toContain("END");
    expect(readFileSync(d.reportFile, "utf8")).toContain("## Tried and failed");
    // The saved queue is reused
    await expect(runOne("absent", { ...d, exec: async () => Promise.reject(new Error("no npm")) })).rejects.toThrow(
      "no queue item absent"
    );
  });

  it("starts nothing without budget", async () => {
    const d = deps(1);
    d.item.budget.recordTirion("other", 1);
    await expect(runOne("express-json-wording", d)).rejects.toThrow("budget is used up");
  });

  it("sends risky parked upgrades down the approval route once, and leaves the others alone", async () => {
    const d = deps();
    const risky = { name: "send", from: "0.17.1", shipped: true, severity: "low", reason: "needs a new major" };
    const plain = { name: "cookie", from: "0.3.1", shipped: true, severity: "low", reason: "needs a new major" };
    const dev = { name: "ejs", from: "2.6.1", shipped: false, severity: "critical", reason: "major" };
    const outdated = { name: "vary", from: "1.1.2", shipped: true, reason: "only a new major version is newer" };
    const queue = { items: [], parked: [risky, plain, dev, outdated] };
    const explain = vi.fn(async (entry: { name: string; reason: string }) =>
      entry.name === "send" ? "send 1.x drops Node 0.10" : entry.reason
    );

    const explained = await explainRisky(queue, d, explain);
    expect(explained.parked).toEqual([
      { ...risky, reason: "needs a new major; Triage: send 1.x drops Node 0.10" },
      plain,
      dev,
      outdated
    ]);
    expect(explain).toHaveBeenCalledTimes(2);
    const log = readFileSync(d.log.textFile, "utf8");
    expect(log).toContain("send 0.17.1: Triage handed it to a person, approval needed: send 1.x drops Node 0.10");
    expect(log).toContain("cookie 0.3.1: needs a person: needs a new major");

    // A restart reads the saved answers and asks nothing again
    await expect(explainRisky(queue, d, explain)).resolves.toEqual(explained);
    expect(explain).toHaveBeenCalledTimes(2);
    // Standalone report rebuilds attach the saved hand-offs without calling a model
    expect(applySavedRisky(queue, d.stateDir)).toEqual(explained);
    expect(applySavedRisky(explained, d.stateDir)).toEqual(explained);
  });

  it("runs one item without wiping sibling items from the morning report, and retries an unchecked triage", async () => {
    const d = deps();
    writeJsonAtomic(join(dir, "state", "queue.json"), {
      items: [
        { id: "express-json-wording", kind: "wording", name: "wording", from: "4", to: "0", branch: "nightshift/w", shipped: false, direct: false, advisories: [], through: [], chains: [], copies: [] },
        { id: "qs-6.17.2", kind: "upgrade", name: "qs", from: "6.7.0", to: "6.17.2", branch: "nightshift/qs", shipped: true, direct: true, advisories: [], through: [], chains: [], copies: [] }
      ],
      parked: []
    });
    writeJsonAtomic(join(dir, "state", "items", "qs-6.17.2.json"), {
      id: "qs-6.17.2",
      name: "qs",
      from: "6.7.0",
      to: "6.17.2",
      status: "ready",
      pr: { number: 6, url: "https://example.com/pull/6", isDraft: false }
    });
    writeJsonAtomic(join(dir, "state", "triage", "express-json-wording.json"), {
      verdict: "reachable",
      reason: "not checked (transient error)"
    });
    const state = await runOne("express-json-wording", d);
    expect(state.status).toBe("parked");
    const report = readFileSync(d.reportFile, "utf8");
    expect(report).toContain("qs 6.7.0 -> 6.17.2");
    expect(report).toContain("[PR #6](https://example.com/pull/6)");
    const refreshedTriage = JSON.parse(readFileSync(join(dir, "state", "triage", "express-json-wording.json"), "utf8"));
    expect(refreshedTriage.reason).toBe("no advisory to triage");
  });

  it("links the pull request in the report", () => {
    const state: ItemState = { id: "a", name: "a", from: "1", to: "2", status: "ready", pr: { number: 3, url: "u", isDraft: false } };
    const input = { states: [state], queue: { items: [], parked: [] }, events: [], spentUsd: 0, capUsd: 10, tirionRuns: 0 };
    writeReport(join(dir, "r", "report.md"), input);
    expect(readFileSync(join(dir, "r", "report.md"), "utf8")).toContain("- a 1 -> 2 [PR #3](u)");
  });
});
