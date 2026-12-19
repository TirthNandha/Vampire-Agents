import { describe, expect, it } from "vitest";
import { BaselineError } from "../../src/tools/baseline-types.js";
import type { Run } from "../../src/tools/exec.js";
import { DEFAULT_RUNNER, parseRun, testCommand } from "../../src/tools/runner.js";
import { runTests } from "../../src/tools/tests.js";

const jest = (failed: boolean) =>
  JSON.stringify({
    numTotalTests: 3,
    numPassedTests: failed ? 1 : 2,
    numFailedTests: failed ? 1 : 0,
    numPendingTests: 0,
    numTodoTests: 1,
    testResults: [
      {
        assertionResults: [
          { fullName: "adds", status: "passed" },
          { fullName: "subtracts", status: failed ? "failed" : "passed", failureMessages: ["expected 1"] }
        ]
      }
    ]
  });

const done = (stdout: string, status: number | null = 0) => ({ stdout, stderr: "err", status });

describe("testCommand", () => {
  it.each([
    [{ runner: "jest" as const }, "npx --no-install jest --json --ci"],
    [{ runner: "vitest" as const, args: ["--dir", "t"] }, "npx --no-install vitest run --reporter=json --dir t"],
    [{ runner: "command" as const }, "npm test"],
    [{ runner: "command" as const, args: ["make", "check"] }, "make check"]
  ])("builds %j", (runner, line) => {
    const { command, args } = testCommand(runner);
    expect([command, ...args].join(" ")).toBe(line);
  });

  it("keeps the Express mocha run as the default", () => {
    expect(testCommand(DEFAULT_RUNNER).args.join(" ")).toBe(
      "--no-install mocha --reporter json --require test/support/env --check-leaks test/ test/acceptance/"
    );
  });
});

describe("parseRun", () => {
  it("reads a jest or vitest report, skipping what was printed before it", () => {
    const run = parseRun({ runner: "jest" }, done(`> test\n${jest(true)}`, 1));
    expect(run.results).toEqual({ tests: 3, passes: 1, pending: 1, failures: 1, failing: ["subtracts"] });
    expect(run.failures).toEqual([{ title: "subtracts", message: "expected 1" }]);
  });

  it.each(["", "not json", '{"numTotalTests":0}'])("rejects the report %j", (output) => {
    expect(() => parseRun({ runner: "vitest" }, done(output))).toThrow(BaselineError);
  });

  it("judges a plain command by its exit code", () => {
    expect(parseRun({ runner: "command" }, done("ok")).results).toMatchObject({ tests: 1, failures: 0 });
    expect(parseRun({ runner: "command" }, done("boom", 2)).failures[0]?.message).toContain("boom");
    expect(() => parseRun({ runner: "command" }, done("", null))).toThrow("could not run");
  });

  it("lets the Tester compare a jest run with its baseline", async () => {
    const exec: Run = async () => ({ ...done(jest(true), 1), timedOut: false });
    const baseline = { tests: 3, passes: 2, pending: 1, failures: 0, failing: [] };
    const outcome = await runTests({ dir: ".", baseline, exec, runner: { runner: "jest" } });
    expect(outcome.ok).toBe(false);
    expect(outcome.newFailures.map((failure) => failure.title)).toEqual(["subtracts"]);
  });
});
