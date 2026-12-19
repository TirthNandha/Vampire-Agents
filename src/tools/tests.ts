import { BaselineError, MOCHA_ARGS, parseMochaReport, type TestResults } from "./baseline.js";
import type { Run } from "./exec.js";

export interface TestFailure {
  title: string;
  message: string;
}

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

interface Report {
  failures?: { fullTitle?: string; err?: { message?: string } }[];
}

/** Judges one mocha JSON report against the baseline. */
export function compareWithBaseline(output: string, baseline: TestResults): TestOutcome {
  const results = parseMochaReport(output);
  const report = JSON.parse(output.slice(output.search(/^\{\s*$/m))) as Report;
  // Two tests can share a title, so each baseline failure excuses one failure only
  const known = [...baseline.failing];
  const newFailures: TestFailure[] = [];
  for (const failure of report.failures ?? []) {
    const title = failure.fullTitle ?? "(unnamed)";
    const at = known.indexOf(title);
    if (at === -1) newFailures.push({ title, message: failure.err?.message ?? "" });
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

/** Runs the target's tests with mocha directly, never through npm test. */
export async function runTests(options: {
  dir: string;
  baseline: TestResults;
  exec: Run;
  timeoutMs?: number;
}): Promise<TestOutcome> {
  const { dir, baseline, exec, timeoutMs = 600_000 } = options;
  const once = () => runOnce(dir, baseline, exec, timeoutMs);
  const first = await once();
  if (first.newFailures.length === 0) return first;
  // A test can fail by chance, for example when another program answers on its port. Only a failure
  // that comes back is worth paying Tirion to fix.
  const second = await once();
  if (!second.ok) return second;
  const flaky = first.newFailures.map((failure) => failure.title).join(", ");
  return { ...second, summary: `${second.summary}; failed once and passed on a rerun: ${flaky}` };
}

async function runOnce(dir: string, baseline: TestResults, exec: Run, timeoutMs: number): Promise<TestOutcome> {
  const result = await exec("npx", MOCHA_ARGS, { cwd: dir, timeoutMs });
  try {
    if (result.timedOut) throw new BaselineError("the tests did not finish in time");
    return compareWithBaseline(result.stdout, baseline);
  } catch (error) {
    if (!(error instanceof BaselineError)) throw error;
    // A change can stop mocha from starting at all; that is a break to fix, not a crew error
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
