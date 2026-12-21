import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { BaselineError, type TestResults } from "./baseline-types.js";
import { cleanEnv } from "./exec.js";
import { failedJobNames, failedRuns, type WorkflowRun } from "./github.js";
import { groupPnpmAdvisories, isPnpm, type PnpmAuditAdvisory } from "./pnpm.js";
import { DEFAULT_RUNNER, parseRun, testCommand, type TestRunner } from "./runner.js";

export { BaselineError, MOCHA_ARGS, parseMochaReport, type TestResults } from "./baseline-types.js";

export interface CommandResult {
  stdout: string;
  stderr: string;
  status: number | null;
}

export type Exec = (command: string, args: readonly string[], cwd: string) => CommandResult;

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
  /** CI jobs that already fail on this revision. Missing when that is unknown, and then no failing check is ever ignored. */
  ciFailingJobs?: string[];
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new BaselineError(`${what} did not print valid JSON`, { cause: error });
  }
}

/** Reads `npm audit --json` or `pnpm audit --json` output. */
export function parseAudit(output: string): AuditSummary {
  const audit = parseJson(output, "npm audit") as {
    metadata?: { vulnerabilities?: Partial<AuditSummary["counts"]> };
    vulnerabilities?: Record<string, { severity: string }>;
    advisories?: Record<string, PnpmAuditAdvisory>;
    message?: string;
  };
  const found = audit.metadata?.vulnerabilities;
  if (!found) {
    throw new BaselineError(`npm audit failed: ${audit.message ?? "no vulnerability counts"}`);
  }
  const counts = Object.fromEntries(
    SEVERITIES.filter((key) => key !== "total").map((key) => [key, found[key] ?? 0])
  ) as Omit<AuditSummary["counts"], "total">;
  const total =
    found.total ?? counts.info + counts.low + counts.moderate + counts.high + counts.critical;
  const entries = audit.vulnerabilities
    ? Object.entries(audit.vulnerabilities).map(([name, entry]) => [name, entry.severity] as const)
    : [...groupPnpmAdvisories(audit.advisories).values()].map((pkg) => [pkg.name, pkg.severity] as const);
  return {
    counts: { ...counts, total },
    packages: Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)))
  };
}

export const spawnExec: Exec = (command, args, cwd) => {
  const result = spawnSync(command, args, { cwd, env: cleanEnv(process.env), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "", status: result.status };
};

/**
 * The CI jobs that already fail on `revision`, read from its finished GitHub Actions runs through
 * the user's `gh` login. Undefined when that cannot be known: gh fails, there is no run, a run is
 * still going, or a run failed before any job started.
 */
export function recordCiFailures(exec: Exec, dir: string, repo: string, revision: string): string[] | undefined {
  const list = exec("gh", ["run", "list", "--repo", repo, "--commit", revision, "--json", "databaseId,name,status,conclusion"], dir);
  if (list.status !== 0) return undefined;
  try {
    const runs = JSON.parse(list.stdout) as WorkflowRun[];
    if (!Array.isArray(runs) || runs.length === 0 || runs.some((run) => run.status !== "completed")) return undefined;
    const names: string[] = [];
    for (const run of failedRuns(runs)) {
      const view = exec("gh", ["run", "view", String(run.databaseId), "--repo", repo, "--json", "jobs"], dir);
      const jobs = view.status === 0 ? failedJobNames(view.stdout) : [];
      if (jobs.length === 0) return undefined;
      names.push(...jobs);
    }
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
  } catch {
    // Output gh did not mean as run JSON: unknown, never a guess
    return undefined;
  }
}

/**
 * Runs the target's tests and both audits. The target must be installed already, with a
 * package-lock.json. A non-zero exit is normal here: mocha and npm audit use it to report findings.
 */
export function recordBaseline(options: {
  dir: string;
  repo: string;
  exec?: Exec;
  now?: () => Date;
  runner?: TestRunner;
}): Baseline {
  const { dir, repo, exec = spawnExec, now = () => new Date(), runner = DEFAULT_RUNNER } = options;
  const output = (command: string, args: readonly string[]) => exec(command, args, dir).stdout;

  const revision = output("git", ["rev-parse", "HEAD"]).trim();
  const node = output("node", ["--version"]).trim();
  if (!revision || !node) {
    throw new BaselineError(`cannot read the revision or Node version in ${dir}`);
  }
  const test = testCommand(runner);
  const testDir = runner.cwd ? join(dir, runner.cwd) : dir;
  const pnpm = isPnpm(dir);
  const ciFailingJobs = recordCiFailures(exec, dir, repo, revision);
  return {
    recordedAt: now().toISOString(),
    repo,
    revision,
    node,
    tests: parseRun(runner, exec(test.command, test.args, testDir)).results,
    audit: {
      all: parseAudit(output(pnpm ? "pnpm" : "npm", ["audit", "--json"])),
      production: parseAudit(output(pnpm ? "pnpm" : "npm", pnpm ? ["audit", "--prod", "--json"] : ["audit", "--omit=dev", "--json"]))
    },
    ...(ciFailingJobs ? { ciFailingJobs } : {})
  };
}
