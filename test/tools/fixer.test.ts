import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openBudget } from "../../src/budget.js";
import { fix, type FixDeps } from "../../src/tools/fixer.js";
import type { TestOutcome } from "../../src/tools/tests.js";
import type { TirionRun } from "../../src/tools/tirion.js";

const outcome = (ok: boolean): TestOutcome => ({
  ok,
  newFailures: [],
  fixed: [],
  results: undefined,
  summary: ok ? "all passing" : "2 new failures",
  detail: ""
});

const change = (path: string, line: string) => `diff --git a/${path} b/${path}\n@@ -1 +1 @@\n${line}\n`;

describe("fix", () => {
  let dir: string;
  let log: string[];
  let prompts: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-fixer-"));
    log = [];
    prompts = [];
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const setup = (options: {
    diffs?: string[];
    results?: boolean[];
    run?: Partial<TirionRun>;
    changed?: boolean;
    /** The diff before each attempt: what the upgrade already changed. */
    before?: string;
  }): FixDeps => {
    const results = [...(options.results ?? [true])];
    const diffs = [...(options.diffs ?? [])];
    let calls = 0;
    return {
      budget: openBudget({ file: join(dir, "budget.json"), caps: { maxNightUsd: 10, maxItemUsd: 1 } }),
      tirion: {
        run: async () => ({ ok: true, status: "succeeded", costUsd: 0.1, error: undefined, ...options.run }) as TirionRun
      },
      repo: {
        head: async () => "start",
        // Asked before and after each attempt; only the second answer is judged
        diff: async () => (calls++ % 2 === 1 ? (diffs.shift() ?? options.before ?? "") : (options.before ?? "")),
        discard: async (_worktree, to) => void log.push(`discard ${to}`),
        commitAll: async (_worktree, message) => (log.push(`commit ${message}`), options.changed ?? true)
      },
      test: async () => outcome(results.shift() ?? false)
    };
  };

  const attempt = (deps: FixDeps, kind: "upgrade" | "wording" = "upgrade") =>
    fix({
      item: { id: "qs", kind },
      worktree: "w",
      attempts: 3,
      message: "fix: adapt",
      tests: outcome(false),
      brief: (_tests, _diff, note) => (prompts.push(note), note),
      deps
    });

  it("commits the first change that passes", async () => {
    const result = await attempt(setup({ results: [false, true] }));
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(log).toEqual(["commit fix: adapt"]);
  });

  it("gives up after three attempts and restores the worktree", async () => {
    const deps = setup({ results: [] });
    const result = await attempt(deps);
    expect(result).toMatchObject({ ok: false, attempts: 3, reason: "2 new failures" });
    expect(log).toEqual(["discard start"]);
    expect(deps.budget.itemUsd("qs")).toBeCloseTo(0.3);
  });

  it("throws away a change that skips a test and tells the next attempt", async () => {
    const result = await attempt(setup({ diffs: [change("test/a.js", "+it.skip('x')")], results: [true] }));
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(log).toEqual(["discard start", "commit fix: adapt"]);
    expect(prompts[1]).toContain("it.skip");
  });

  it("lets the wording item change tests only", async () => {
    const diffs = [change("lib/a.js", "+x"), change("test/a.js", "+y")];
    const result = await attempt(setup({ diffs, results: [true] }), "wording");
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(prompts[1]).toContain("lib/a.js: only test expectations may change");
  });

  it("throws away a change to the dependencies, which only the upgrade may make", async () => {
    const upgraded = change("package.json", '+  "qs": "~6.15.0"');
    const pinnedBack = change("package.json", '+  "qs": "~6.7.0"');
    const added = upgraded + change("package-lock.json", '+  "left-pad": {}');
    const result = await attempt(setup({ before: upgraded, diffs: [pinnedBack, added, upgraded + change("lib/a.js", "+x")], results: [true] }));
    expect(result).toMatchObject({ ok: true, attempts: 3 });
    expect(prompts[1]).toContain("package.json: the dependencies are the crew's job");
    expect(prompts[2]).toContain("package-lock.json: the dependencies are the crew's job");
    expect(log).toEqual(["discard start", "discard start", "commit fix: adapt"]);
  });

  it("does not accept passing tests with no change", async () => {
    const result = await attempt(setup({ results: [true, true, true], changed: false }));
    expect(result).toMatchObject({ ok: false, reason: "Tirion changed nothing" });
  });

  it.each([
    [{ error: "timed out" }, "timed out"],
    [{ status: "cancelled" as const }, "Tirion cancelled"]
  ])("reports a failed Tirion run %j", async (run, reason) => {
    const result = await attempt(setup({ results: [], run: { ok: false, ...run } }));
    expect(result.reason).toBe(reason);
  });

  it("wipes half-written edits from a timed-out Tirion attempt before the next try", async () => {
    let tries = 0;
    const base = setup({ results: [false, true] });
    const deps: FixDeps = {
      ...base,
      tirion: {
        run: async () =>
          ++tries === 1
            ? ({ ok: false, status: "timed_out", costUsd: 0.1, error: "timed out" } as TirionRun)
            : ({ ok: true, status: "succeeded", costUsd: 0.1, error: undefined } as TirionRun)
      }
    };
    const result = await attempt(deps);
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    expect(log).toEqual(["discard start", "commit fix: adapt"]);
  });

  it("never accepts passing unit tests when Tirion itself failed (such as in ci-fix or sonar-fix)", async () => {
    const result = await attempt(
      setup({
        results: [true, true, true],
        changed: true,
        run: { ok: false, error: "Tirion needed a permission that nobody grants at night" }
      })
    );
    expect(result).toMatchObject({
      ok: false,
      attempts: 3,
      reason: "Tirion needed a permission that nobody grants at night"
    });
    expect(log).not.toContain("commit fix: adapt");
  });

  it("stops when the item's money is spent", async () => {
    const result = await attempt(setup({ results: [], run: { costUsd: 1 } }));
    expect(result).toMatchObject({ ok: false, attempts: 1, reason: "the item's budget is used up" });
  });
});
