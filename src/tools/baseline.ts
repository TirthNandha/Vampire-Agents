import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { BaselineError, type TestResults } from "./baseline-types.js";
import { cleanEnv } from "./exec.js";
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
  return {
    recordedAt: now().toISOString(),
    repo,
    revision,
    node,
    tests: parseRun(runner, exec(test.command, test.args, testDir)).results,
    audit: {
      all: parseAudit(output(pnpm ? "pnpm" : "npm", ["audit", "--json"])),
      production: parseAudit(output(pnpm ? "pnpm" : "npm", pnpm ? ["audit", "--prod", "--json"] : ["audit", "--omit=dev", "--json"]))
    }
  };
}
