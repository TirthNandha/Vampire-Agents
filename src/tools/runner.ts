import { BaselineError, MOCHA_ARGS, parseMochaReport, type TestResults } from "./baseline-types.js";

/** How the target's tests are run. "command" is any command, judged by its exit code alone. */
export interface TestRunner {
  runner: "mocha" | "jest" | "vitest" | "command";
  /** Extra arguments; for "command", the whole command line. */
  args?: readonly string[];
  /** Relative subfolder where tests run, for a workspace repository such as apps/desktop. */
  cwd?: string;
}

export const RUNNERS = ["mocha", "jest", "vitest", "command"] as const;

/** The Express target's own test run, used when a config names no runner. */
export const DEFAULT_RUNNER: TestRunner = { runner: "mocha", args: MOCHA_ARGS.filter((a) => !["--no-install", "mocha", "--reporter", "json"].includes(a)) };

export interface TestFailure {
  title: string;
  message: string;
}

export interface ParsedRun {
  results: TestResults;
  failures: TestFailure[];
}

export function testCommand({ runner, args = [] }: TestRunner): { command: string; args: readonly string[] } {
  if (runner === "mocha") return { command: "npx", args: ["--no-install", "mocha", "--reporter", "json", ...args] };
  if (runner === "jest") return { command: "npx", args: ["--no-install", "jest", "--json", "--ci", ...args] };
  if (runner === "vitest") return { command: "npx", args: ["--no-install", "vitest", "run", "--reporter=json", ...args] };
  const [command = "npm", ...rest] = args.length > 0 ? args : ["npm", "test"];
  return { command, args: rest };
}

const byName = (failures: TestFailure[]) => failures.map((f) => f.title).sort((a, b) => a.localeCompare(b));

function parseMocha(output: string): ParsedRun {
  const results = parseMochaReport(output);
  const report = JSON.parse(output.slice(output.search(/^\{\s*$/m))) as {
    failures?: { fullTitle?: string; err?: { message?: string } }[];
  };
  const failures = (report.failures ?? []).map((f) => ({ title: f.fullTitle ?? "(unnamed)", message: f.err?.message ?? "" }));
  return { results, failures };
}

interface JestReport {
  numTotalTests?: number;
  numPassedTests?: number;
  numFailedTests?: number;
  numPendingTests?: number;
  numTodoTests?: number;
  testResults?: {
    message?: string;
    assertionResults?: { fullName?: string; status?: string; failureMessages?: string[] }[];
  }[];
}

/** Jest's `--json` report; vitest's json reporter has the same shape. */
function parseJest(output: string): ParsedRun {
  let report: JestReport;
  try {
    report = JSON.parse(output.slice(output.indexOf('{"'))) as JestReport;
  } catch (error) {
    throw new BaselineError("the test runner printed no JSON report", { cause: error });
  }
  const { numTotalTests, numPassedTests = 0, numFailedTests = 0 } = report;
  if (!numTotalTests) throw new BaselineError("the report has no test results");
  const failures = (report.testResults ?? []).flatMap((suite) =>
    (suite.assertionResults ?? [])
      .filter((test) => test.status === "failed")
      .map((test) => ({ title: test.fullName ?? "(unnamed)", message: (test.failureMessages ?? []).join("\n").slice(0, 2000) }))
  );
  const pending = (report.numPendingTests ?? 0) + (report.numTodoTests ?? 0);
  return {
    results: { tests: numTotalTests, passes: numPassedTests, pending, failures: numFailedTests, failing: byName(failures) },
    failures
  };
}

/** Turns one finished test run into counts and failures. Throws BaselineError when it cannot. */
export function parseRun(runner: TestRunner, result: { stdout: string; stderr: string; status: number | null }): ParsedRun {
  if (runner.runner === "mocha") return parseMocha(result.stdout);
  if (runner.runner !== "command") return parseJest(result.stdout);
  if (result.status === null) throw new BaselineError("the test command could not run");
  const failed = result.status === 0 ? 0 : 1;
  const failures = failed ? [{ title: "test command", message: `${result.stdout}\n${result.stderr}`.slice(-4000) }] : [];
  return { results: { tests: 1, passes: 1 - failed, pending: 0, failures: failed, failing: byName(failures) }, failures };
}
