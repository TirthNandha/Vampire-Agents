import { spawnSync } from "node:child_process";

export interface CommandResult {
  stdout: string;
  stderr: string;
  status: number | null;
}

export type Exec = (command: string, args: readonly string[], cwd: string) => CommandResult;

export interface TestResults {
  tests: number;
  passes: number;
  pending: number;
  failures: number;
  failing: string[];
}

const SEVERITIES = ["info", "low", "moderate", "high", "critical", "total"] as const;

export interface AuditSummary {
  counts: Record<(typeof SEVERITIES)[number], number>;
  /** Vulnerable package name to its worst severity. */
  packages: Record<string, string>;
}

/** How the target behaved before the crew touched it. Every change is judged against this. */
export interface Baseline {
  recordedAt: string;
  repo: string;
  revision: string;
  node: string;
  tests: TestResults;
  audit: { all: AuditSummary; production: AuditSummary };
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

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new BaselineError(`${what} did not print valid JSON`, { cause: error });
  }
}

/** Reads mocha's json reporter output, skipping anything the tests printed before it. */
export function parseMochaReport(output: string): TestResults {
  const start = output.search(/^\{\s*$/m);
  if (start === -1) {
    throw new BaselineError("mocha printed no JSON report");
  }
  const report = parseJson(output.slice(start), "mocha") as {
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

/** Reads `npm audit --json` output. */
export function parseAudit(output: string): AuditSummary {
  const audit = parseJson(output, "npm audit") as {
    metadata?: { vulnerabilities?: AuditSummary["counts"] };
    vulnerabilities?: Record<string, { severity: string }>;
    message?: string;
  };
  const found = audit.metadata?.vulnerabilities;
  if (!found) {
    throw new BaselineError(`npm audit failed: ${audit.message ?? "no vulnerability counts"}`);
  }
  return {
    counts: Object.fromEntries(SEVERITIES.map((key) => [key, found[key]])) as AuditSummary["counts"],
    packages: Object.fromEntries(
      Object.entries(audit.vulnerabilities ?? {})
        .map(([name, entry]) => [name, entry.severity] as const)
        .sort(([a], [b]) => a.localeCompare(b))
    )
  };
}

export const spawnExec: Exec = (command, args, cwd) => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "", status: result.status };
};

/**
 * Runs the target's tests and both audits. The target must be installed already, with a
 * package-lock.json. A non-zero exit is normal here: mocha and npm audit use it to report findings.
 */
export function recordBaseline(options: {
  dir: string;
  repo: string;
  exec?: Exec;
  now?: () => Date;
}): Baseline {
  const { dir, repo, exec = spawnExec, now = () => new Date() } = options;
  const output = (command: string, args: readonly string[]) => exec(command, args, dir).stdout;

  const revision = output("git", ["rev-parse", "HEAD"]).trim();
  const node = output("node", ["--version"]).trim();
  if (!revision || !node) {
    throw new BaselineError(`cannot read the revision or Node version in ${dir}`);
  }
  return {
    recordedAt: now().toISOString(),
    repo,
    revision,
    node,
    tests: parseMochaReport(output("npx", MOCHA_ARGS)),
    audit: {
      all: parseAudit(output("npm", ["audit", "--json"])),
      production: parseAudit(output("npm", ["audit", "--omit=dev", "--json"]))
    }
  };
}
