import { describe, expect, it } from "vitest";
import type { Run } from "../../src/tools/exec.js";
import { compareWithBaseline, runTests } from "../../src/tools/tests.js";

const baseline = { tests: 4, passes: 3, pending: 0, failures: 1, failing: ["old failure"] };

const report = (failing: string[], stats: Partial<typeof baseline> = {}) =>
  JSON.stringify(
    {
      stats: { tests: 4, passes: 4 - failing.length, pending: 0, failures: failing.length, ...stats },
      failures: failing.map((fullTitle) => ({ fullTitle, err: { message: `${fullTitle} broke` } }))
    },
    null,
    2
  );

describe("compareWithBaseline", () => {
  it("accepts the known failure", () => {
    const outcome = compareWithBaseline(report(["old failure"]), baseline);
    expect(outcome).toMatchObject({ ok: true, newFailures: [], fixed: [], summary: "3/4 passing, 1 failing", detail: "" });
  });

  it("notes a baseline failure that now passes", () => {
    expect(compareWithBaseline(report([]), baseline)).toMatchObject({ ok: true, fixed: ["old failure"] });
  });

  it("reports a new break with its message", () => {
    const outcome = compareWithBaseline(report(["old failure", "new one"]), baseline);
    expect(outcome.ok).toBe(false);
    expect(outcome.newFailures).toEqual([{ title: "new one", message: "new one broke" }]);
    expect(outcome.detail).toContain("- new one: new one broke");
  });

  it("counts a second failure with a known title as new", () => {
    expect(compareWithBaseline(report(["old failure", "old failure"]), baseline).newFailures).toHaveLength(1);
  });

  it.each([
    [{ tests: 3 }, "only 3 of 4 tests ran"],
    [{ pending: 1 }, "tests were skipped"]
  ])("fails when %j", (stats, problem) => {
    const outcome = compareWithBaseline(report([], stats), baseline);
    expect(outcome.ok).toBe(false);
    expect(outcome.summary).toContain(problem);
  });
});

describe("runTests", () => {
  const exec =
    (stdout: string, over: { timedOut?: boolean } = {}): Run =>
    async (command, args) => {
      expect([command, args[1]]).toEqual(["npx", "mocha"]);
      return { stdout, stderr: "SyntaxError in lib", status: 1, timedOut: false, ...over };
    };

  it.each([
    [report([]), true, "failed once and passed on a rerun: new one"],
    [report(["new one"]), false, "1 new failures"]
  ])("runs again after a new failure", async (secondRun, ok, summary) => {
    const outputs = [report(["new one"]), secondRun];
    const twice: Run = async () => ({ stdout: outputs.shift() as string, stderr: "", status: 1, timedOut: false });
    const outcome = await runTests({ dir: ".", baseline, exec: twice });
    expect(outcome.ok).toBe(ok);
    expect(outcome.summary).toContain(summary);
    expect(outputs).toEqual([]);
  });

  it("compares the run with the baseline", async () => {
    await expect(runTests({ dir: ".", baseline, exec: exec(report([])) })).resolves.toMatchObject({ ok: true });
  });

  it.each([
    ["no report", exec(""), "mocha printed no JSON report"],
    ["a timeout", exec("", { timedOut: true }), "did not finish in time"]
  ])("treats %s as a break", async (_name, broken, message) => {
    const outcome = await runTests({ dir: ".", baseline, exec: broken });
    expect(outcome).toMatchObject({ ok: false, results: undefined });
    expect(outcome.detail).toContain(message);
    expect(outcome.detail).toContain("SyntaxError in lib");
  });
});
