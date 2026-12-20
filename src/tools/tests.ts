import { join } from "node:path";
import { BaselineError, type TestResults } from "./baseline-types.js";
import type { Run } from "./exec.js";
import { DEFAULT_RUNNER, parseRun, testCommand, type ParsedRun, type TestFailure, type TestRunner } from "./runner.js";

export type { TestFailure } from "./runner.js";

export interface TestOutcome {
  /** True when nothing that passed in the baseline fails, disappeared or got skipped. */
  ok: boolean;
  /** Failures the baseline did not have. */
  newFailures: TestFailure[];
  /** Baseline failures that pass now. */
  fixed: string[];
  /** Undefined when mocha gave no report. */
  results: TestResults | undefined;
  /** One line for the log and the pull request. */
  summary: string;
  /** What to show Tirion when the run is not ok. */
  detail: string;
}

/** Judges one mocha JSON report against the baseline. */
export function compareWithBaseline(output: string, baseline: TestResults): TestOutcome {
  return compare(parseRun(DEFAULT_RUNNER, { stdout: output, stderr: "", status: 0 }), baseline);
}

function compare({ results, failures }: ParsedRun, baseline: TestResults): TestOutcome {
  // Two tests can share a title, so each baseline failure excuses one failure only
  const known = [...baseline.failing];
  const newFailures: TestFailure[] = [];
  for (const failure of failures) {
    const at = known.indexOf(failure.title);
    if (at === -1) newFailures.push(failure);
    else known.splice(at, 1);
  }

  const problems: string[] = [];
  if (newFailures.length > 0) problems.push(`${newFailures.length} new failures`);
  if (results.tests < baseline.tests) problems.push(`only ${results.tests} of ${baseline.tests} tests ran`);
  if (results.pending > baseline.pending) problems.push("tests were skipped");
  const counts = `${results.passes}/${results.tests} passing, ${results.failures} failing`;
  return {
    ok: problems.length === 0,
    newFailures,
    fixed: known,
    results,
    summary: problems.length === 0 ? counts : `${counts} (${problems.join(", ")})`,
    detail: [...problems, ...newFailures.map(({ title, message }) => `- ${title}: ${message}`)].join("\n")
  };
}

/** Runs the target's tests with its runner directly, so that the results can be compared one by one. */
export async function runTests(options: {
  dir: string;
  baseline: TestResults;
  exec: Run;
  timeoutMs?: number;
  runner?: TestRunner;
}): Promise<TestOutcome> {
  const { dir, baseline, exec, timeoutMs = 600_000, runner = DEFAULT_RUNNER } = options;
  const once = () => runOnce(dir, baseline, exec, timeoutMs, runner);
  const first = await once();
  if (first.newFailures.length === 0) return first;
  // A test can fail by chance, for example when another program answers on its port. Only a failure
  // that comes back is worth paying Tirion to fix.
  const second = await once();
  if (!second.ok) return second;
  const flaky = first.newFailures.map((failure) => failure.title).join(", ");
  return { ...second, summary: `${second.summary}; failed once and passed on a rerun: ${flaky}` };
}

async function runOnce(
  dir: string,
  baseline: TestResults,
  exec: Run,
  timeoutMs: number,
  runner: TestRunner
): Promise<TestOutcome> {
  const test = testCommand(runner);
  const cwd = runner.cwd ? join(dir, runner.cwd) : dir;
  const result = await exec(test.command, test.args, { cwd, timeoutMs });
  try {
    if (result.timedOut) throw new BaselineError("the tests did not finish in time");
    return compare(parseRun(runner, result), baseline);
  } catch (error) {
    if (!(error instanceof BaselineError)) throw error;
    // A change can stop the tests from starting at all; that is a break to fix, not a crew error
    return {
      ok: false,
      newFailures: [],
      fixed: [],
      results: undefined,
      summary: error.message,
      detail: `${error.message}\n${result.stderr.slice(-4000)}`
    };
  }
}
