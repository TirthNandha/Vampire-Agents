import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openBudget } from "../../src/budget.js";
import { writeJsonAtomic } from "../../src/state/atomic.js";
import type { QueueItem } from "../../src/queue.js";
import type { Repo } from "../../src/tools/git.js";
import type { GitHub } from "../../src/tools/github.js";
import type { Gate } from "../../src/tools/sonar.js";
import type { TestOutcome } from "../../src/tools/tests.js";
import type { TirionRun } from "../../src/tools/tirion.js";
import { relevantDiff, runItem, stateFile, type ItemDeps } from "../../src/workflows/item.js";

const item: QueueItem = {
  id: "qs-6.15.0",
  kind: "upgrade",
  name: "qs",
  from: "6.7.0",
  to: "6.15.0",
  branch: "nightshift/qs-6.15.0",
  severity: "high",
  shipped: true,
  direct: true,
  advisories: [{ title: "Pollution", url: "u", severity: "high", range: "<6.14" }],
  through: [],
  chains: [],
  copies: []
};

const outcome = (ok: boolean): TestOutcome => ({
  ok,
  newFailures: [],
  fixed: [],
  results: undefined,
  summary: ok ? "all passing" : "1 new failure",
  detail: ok ? "" : "boom"
});

const OK: Gate = { status: "OK", failed: [] };
const ERROR: Gate = { status: "ERROR", failed: ["new_coverage 40 (limit 80)"] };
const triage = { verdict: "reachable" as const, reason: "qs.parse is called" };

describe("runItem", () => {
  let dir: string;
  let calls: string[];
  let logs: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-item-"));
    vi.stubEnv("OMEGA_HOME", join(dir, "omega-home"));
    calls = [];
    logs = [];
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  interface Options {
    tests?: boolean[];
    gates?: (Gate | undefined)[];
    ci?: "success" | "failure";
    issues?: number;
    diff?: string;
    subjects?: string[];
    pushFails?: boolean;
    costUsd?: number;
  }

  const deps = (options: Options = {}): ItemDeps => {
    const tests = [...(options.tests ?? [true])];
    const gates = [...(options.gates ?? [OK])];
    let time = 0;
    let head = 0;
    const subjects = [...(options.subjects ?? ["fix(deps): upgrade qs from 6.7.0 to 6.15.0"])];
    const repo: Repo = {
      prepare: async () => dir,
      commitAll: async (_worktree, message) => (subjects.unshift(message), head++, true),
      diff: async () => options.diff ?? "",
      head: async () => `sha${head}`,
      subjects: async () => subjects,
      discard: async () => undefined
    };
    const github: GitHub = {
      push: async () => {
        if (options.pushFails) throw new Error("push refused");
        calls.push("push");
      },
      findPullRequest: async () => undefined,
      ensureDraftPullRequest: async ({ body }) => (calls.push(`pr ${body}`), { number: 7, url: "u", isDraft: true }),
      markReady: async () => void calls.push("ready"),
      setLabel: async (_pr, label) => void calls.push(label),
      comment: async (_pr, body) => void calls.push(body),
      ciStatus: async () => options.ci ?? "success"
    };
    return {
      repo,
      github,
      // The upgrade step only installs here, because its commit already exists
      exec: async () => ({ stdout: "", stderr: "", status: 0, timedOut: false }),
      sonar: {
        gate: async () => (gates.length > 1 ? gates.shift() : gates[0]),
        issues: async () =>
          Array.from({ length: options.issues ?? 1 }, () => ({
            rule: "js:S1",
            message: "fix it",
            file: "lib/a.js",
            line: undefined,
            severity: "MAJOR"
          }))
      },
      tirion: {
        run: async (task) => {
          calls.push(`tirion ${task.prompt.slice(0, 40)}`);
          return { ok: true, status: "succeeded", costUsd: options.costUsd ?? 0.1 } as TirionRun;
        }
      },
      budget: openBudget({ file: join(dir, "budget.json"), caps: { maxNightUsd: 10, maxItemUsd: 1 } }),
      test: async () => outcome(tests.length > 1 ? (tests.shift() as boolean) : (tests[0] as boolean)),
      tasksDir: fileURLToPath(new URL("../../tasks", import.meta.url)),
      stateDir: dir,
      limits: { fixAttempts: 3, gateTimeoutMinutes: 1 },
      log: (step, message) => void logs.push(`${step} ${message}`),
      poll: { intervalMs: 30_000, now: () => time, sleep: async (ms) => void (time += ms) }
    };
  };

  it("opens a draft, waits for CI and the gate, then marks it ready, once", async () => {
    const d = deps({ gates: [undefined, OK] });
    const state = await runItem(item, triage, d);
    expect(state).toMatchObject({ status: "ready", ci: "success", gate: OK });
    expect(calls).toEqual(["push", expect.stringContaining("reachable: qs.parse is called"), "ready", "night-shift:ready"]);
    expect(JSON.parse(readFileSync(stateFile(dir, item.id), "utf8")).status).toBe("ready");
    calls = [];
    await expect(runItem(item, triage, d)).resolves.toMatchObject({ status: "ready" });
    expect(calls).toEqual([]);
  });

  it("parks what Triage hands to a person, without touching anything", async () => {
    const state = await runItem(item, { ...triage, park: "needs a person" }, deps());
    expect(state).toMatchObject({ status: "parked", reason: "needs a person" });
    expect(calls).toEqual([]);
  });

  it("has Tirion fix a break, then carries on", async () => {
    const state = await runItem(item, triage, deps({ tests: [false, true] }));
    expect(state).toMatchObject({ status: "ready", fixAttempts: 1 });
    expect(calls[0]).toContain("tirion A dependency upgrade broke");
    expect(calls[1]).toBe("push");
  });

  it("parks and pushes nothing when the tests cannot be fixed", async () => {
    const state = await runItem(item, triage, deps({ tests: [false] }));
    expect(state.status).toBe("parked");
    expect(state.reason).toContain("tests still fail after 3 attempts");
    expect(calls).not.toContain("push");
  });

  it("parks when nothing can be upgraded", async () => {
    const d = deps({ subjects: [] });
    d.exec = async () => ({ stdout: "", stderr: "", status: 0, timedOut: false });
    const state = await runItem({ ...item, advisories: [], name: "absent" }, triage, d);
    expect(state.status).toBe("parked");
    expect(state.reason).toContain("upgrade failed");
  });

  it("parks on the test guard", async () => {
    const diff = "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml\n@@ -1 +1 @@\n+x\n";
    const state = await runItem(item, triage, deps({ diff }));
    expect(state.reason).toContain("test guard");
    expect(calls).toEqual([]);
  });

  it("gives Sonar issues to Tirion once and rechecks", async () => {
    const state = await runItem(item, triage, deps({ gates: [ERROR, OK] }));
    expect(state).toMatchObject({ status: "ready", sonarFixed: ["js:S1 lib/a.js:? fix it"] });
    expect(calls.filter((call) => call === "push")).toHaveLength(2);
  });

  it("gives coverage or duplication gaps to Tirion when the gate failed with zero rule issues", async () => {
    const d = deps({ gates: [ERROR, OK], issues: 0 });
    d.sonar.qualityGaps = async () => ["lib/a.js: 8 uncovered new line(s)"];
    const state = await runItem(item, triage, d);
    expect(state).toMatchObject({ status: "ready", sonarFixed: ["lib/a.js: 8 uncovered new line(s)"] });
    expect(calls.filter((call) => call === "push")).toHaveLength(2);
  });

  it.each([
    [{ gates: [ERROR] }, "quality gate failed: new_coverage"],
    [{ gates: [ERROR], issues: 0 }, "quality gate failed"],
    [{ gates: [ERROR], costUsd: 1, tests: [false, true] }, "quality gate failed"],
    [{ ci: "failure" as const, gates: [undefined] }, "CI failed"],
    [{ gates: [undefined] }, "gave no result in 1 minutes"]
  ])("leaves a draft for a person: %j", async (options, reason) => {
    const state = await runItem(item, triage, deps(options));
    expect(state.status).toBe("needs_human");
    expect(state.reason).toContain(reason);
    expect(calls).toContain("night-shift:needs-human");
    expect(calls).not.toContain("ready");
  });

  it("never marks the wording item ready", async () => {
    const wording = { ...item, id: "express-json-wording", kind: "wording" as const };
    const state = await runItem(wording, { reason: "no advisory to triage" }, deps({ subjects: [] }));
    expect(state).toMatchObject({ status: "needs_human", reason: expect.stringContaining("person must approve") });
    expect(calls[0]).toContain("tirion Four `express.json()` tests");
    expect(calls).not.toContain("ready");
  });

  it("does not repeat finished steps after a restart", async () => {
    const saved = { id: item.id, name: "qs", from: "6.7.0", to: "6.15.0", status: "running" };
    const pr = { number: 7, url: "u", isDraft: true };
    writeJsonAtomic(stateFile(dir, item.id), { ...saved, done: ["upgrade", "test", "fix", "draft-pr"], pr, tests: outcome(true) });
    const d = deps();
    d.test = async () => {
      throw new Error("tests must not run again");
    };
    await expect(runItem(item, triage, d)).resolves.toMatchObject({ status: "ready" });
    expect(calls).toEqual(["ready", "night-shift:ready"]);
    expect(logs).toContain("test already done");
  });

  it("labels an open pull request when the item would be parked", async () => {
    const saved = { id: item.id, name: "qs", from: "6.7.0", to: "6.15.0", status: "running" };
    writeJsonAtomic(stateFile(dir, item.id), { ...saved, pr: { number: 7, url: "u", isDraft: true } });
    const state = await runItem(item, triage, deps({ tests: [false] }));
    expect(state.status).toBe("needs_human");
    expect(calls).toContain("night-shift:needs-human");
  });

  it("keeps a draft when an existing test expectation changed, and shows the lines", async () => {
    const diff = "diff --git a/test/a.js b/test/a.js\n@@ -1 +1 @@\n-equal(depth, 500)\n+equal(depth, 32)\n";
    const state = await runItem(item, triage, deps({ diff }));
    expect(state).toMatchObject({ status: "needs_human", reason: expect.stringContaining("existing tests expect") });
    expect(calls).toContainEqual(expect.stringContaining("-equal(depth, 500)\n+equal(depth, 32)"));
    expect(calls).not.toContain("ready");
  });

  it("keeps a draft when the fix adds a new source file", async () => {
    const diff = "diff --git a/lib/m.js b/lib/m.js\nnew file mode 100644\n";
    const state = await runItem(item, triage, deps({ diff }));
    expect(state).toMatchObject({ status: "needs_human", reason: expect.stringContaining("new source file, lib/m.js") });
    expect(calls).not.toContain("ready");
  });

  it("does not pay Tirion for a wording item whose tests already pass", async () => {
    const d = deps({ subjects: ["test: update the expected JSON parse error wording"] });
    d.test = async () => ({ ...outcome(true), results: { tests: 4, passes: 4, pending: 0, failures: 0, failing: [] } });
    const state = await runItem({ ...item, id: "express-json-wording", kind: "wording" }, { reason: "r" }, d);
    expect(calls.filter((call) => call.startsWith("tirion"))).toEqual([]);
    expect(state).toMatchObject({ status: "needs_human", reason: expect.stringContaining("person must approve") });
  });

  it("keeps the wording item open while a known failure remains", async () => {
    const d = deps({ subjects: [] });
    d.test = async () => ({ ...outcome(true), results: { tests: 4, passes: 3, pending: 0, failures: 1, failing: [] } });
    const state = await runItem({ ...item, kind: "wording" }, { reason: "r" }, d);
    expect(state).toMatchObject({ status: "parked", reason: expect.stringContaining("1 tests still fail") });
  });

  it("survives a transient error while polling the gate and releases the worktree at the end", async () => {
    const d = deps({ gates: [OK] });
    let released: string | undefined;
    d.repo.release = (worktree) => {
      released = worktree;
    };
    let gateChecks = 0;
    d.sonar.gate = async () => {
      if (++gateChecks === 1) throw new Error("SonarQube 503");
      return OK;
    };
    const state = await runItem(item, triage, d);
    expect(state.status).toBe("ready");
    expect(logs).toContainEqual(expect.stringContaining("waiting after a check error: SonarQube 503"));
    expect(released).toBe(dir);
  });

  it("strips lockfile sections from the diff shown to Tirion so code changes are not cut off", () => {
    const lock = `diff --git a/package-lock.json b/package-lock.json\n@@ -1 +1 @@\n+${"x".repeat(9000)}\n`;
    const code = "diff --git a/lib/router.js b/lib/router.js\n@@ -1 +1 @@\n+fix()\n";
    const shown = relevantDiff(lock + code, 8000);
    expect(shown).toContain("lib/router.js");
    expect(shown).not.toContain("package-lock.json");
    // Falls back to the raw diff when only a lockfile changed
    expect(relevantDiff(lock, 100)).toContain("package-lock.json");
  });

  it("fixes a failing CI pipeline with Tirion, pushes to the PR branch, re-runs the gate, and marks the PR ready", async () => {
    const d = deps({ gates: [OK] });
    const ciAnswers: ("failure" | "success")[] = ["failure", "success"];
    d.github.ciStatus = async () => ciAnswers.shift() ?? "success";
    d.github.ciFailureLogs = async () => "=== clippy / lint ===\nerror: deprecated ring::default_provider";
    const state = await runItem(item, triage, d);
    expect(state).toMatchObject({ status: "ready", ci: "success", ciFixed: true, gate: OK });
    expect(calls).toContainEqual(expect.stringContaining("tirion The GitHub Actions CI pipeline failed"));
    expect(calls.filter((c) => c === "push")).toHaveLength(2);
    expect(calls).toContain("ready");

    // Re-heals an older needs_human: CI failed PR that had not run ci-fix yet
    calls = [];
    const oldFile = stateFile(dir, "legacy");
    writeJsonAtomic(oldFile, {
      id: "legacy",
      name: "qs",
      from: "6.7.0",
      to: "6.15.0",
      status: "needs_human",
      reason: "CI failed",
      worktree: dir,
      pr: { number: 58, url: "u", isDraft: true },
      tests: outcome(true),
      ci: "failure",
      done: ["upgrade", "test", "fix", "draft-pr", "gate", "sonar-fix", "publish"]
    });
    const d2 = deps({ gates: [OK] });
    d2.github.ciStatus = async () => "success";
    d2.github.ciFailureLogs = async () => "=== cargo-deny ===\nerror[yanked]: serde 1.0.229";
    const healed = await runItem({ ...item, id: "legacy" }, triage, d2);
    expect(healed).toMatchObject({ status: "ready", ciFixed: true });
    expect(calls).toContain("ready");
  });

  it("does not count CI jobs that already fail on the base branch, says so on the PR, and marks it ready", async () => {
    const d = deps({ ci: "failure" });
    d.github.failedJobs = async () => ["cargo-deny", "Rust (fmt + clippy)"];
    d.knownCiFailures = ["Rust (fmt + clippy)", "cargo-deny"];
    const state = await runItem(item, triage, d);
    expect(state).toMatchObject({ status: "ready", ci: "success", ciIgnored: ["cargo-deny", "Rust (fmt + clippy)"] });
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.stringContaining("these checks also fail on the base branch without this change, so they were not counted: cargo-deny, Rust (fmt + clippy)")
      ])
    );
    expect(calls.slice(-2)).toEqual(["ready", "night-shift:ready"]);
    expect(calls.some((call) => call.startsWith("tirion"))).toBe(false);
    expect(logs).toContain("gate CI success (not counted, already failing on the base branch: cargo-deny, Rust (fmt + clippy)), SonarQube OK");
  });

  it("keeps CI failed when a job fails that does not already fail on the base branch", async () => {
    const d = deps({ ci: "failure" });
    d.github.failedJobs = async () => ["cargo-deny", "Frontend (typecheck + build)"];
    d.knownCiFailures = ["cargo-deny"];
    const state = await runItem(item, triage, d);
    expect(state).toMatchObject({ status: "needs_human", reason: "CI failed", ci: "failure" });
    expect(state.ciIgnored).toBeUndefined();
  });

  it("parks the item, not the night, when a step throws", async () => {
    const state = await runItem(item, triage, deps({ pushFails: true }));
    expect(state).toMatchObject({ status: "parked", reason: expect.stringContaining("push refused") });
    expect(logs.at(-1)).toContain("push refused");
  });
});
