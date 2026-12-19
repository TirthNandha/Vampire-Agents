export interface TestResults {
  tests: number;
  passes: number;
  pending: number;
  failures: number;
  failing: string[];
}

export class BaselineError extends Error {
  override name = "BaselineError";
}

export const MOCHA_ARGS = [
  "--no-install",
  "mocha",
  "--require",
  "test/support/env",
  "--reporter",
  "json",
  "--check-leaks",
  "test/",
  "test/acceptance/"
] as const;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new BaselineError("mocha did not print valid JSON", { cause: error });
  }
}

/** Reads mocha's json reporter output, skipping anything the tests printed before it. */
export function parseMochaReport(output: string): TestResults {
  const start = output.search(/^\{\s*$/m);
  if (start === -1) {
    throw new BaselineError("mocha printed no JSON report");
  }
  const report = parseJson(output.slice(start)) as {
    stats?: Partial<Record<"tests" | "passes" | "pending" | "failures", number>>;
    failures?: { fullTitle?: string }[];
  };
  const { tests, passes, pending, failures } = report.stats ?? {};
  if (!tests || passes === undefined || pending === undefined || failures === undefined) {
    throw new BaselineError("mocha report has no test results");
  }
  const failing = (report.failures ?? [])
    .map((failure) => failure.fullTitle ?? "(unnamed)")
    .sort((a, b) => a.localeCompare(b));
  return { tests, passes, pending, failures, failing };
}
