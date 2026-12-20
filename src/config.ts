import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { RUNNERS, type TestRunner } from "./tools/runner.js";

/** Settings for one night, read from nightshift.config.json. */
export interface NightshiftConfig {
  target: {
    repo: string;
    path: string;
    baseBranch: string;
    sonarProjectKey: string;
    /** Unset means the Express target's mocha run. */
    tests?: TestRunner;
    /** Makes a queue item out of the tests that already fail, fixed with this task file. */
    baselineFix?: { id: string; name: string; task: string };
  };
  /** Where the baseline is kept, next to the config file unless set. */
  baselineFile?: string;
  budgets: { maxNightUsd: number; maxItemUsd: number };
  limits: { fixAttempts: number; gateTimeoutMinutes: number; tirionTimeoutSeconds: number };
}

export type Env = Readonly<Record<string, string | undefined>>;

export class ConfigError extends Error {
  override name = "ConfigError";
}

function section(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ConfigError(`${name} must be a non-empty string`);
  }
  return value;
}

function positive(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new ConfigError(`${name} must be a number above 0`);
  }
  return value;
}

function count(value: unknown, name: string): number {
  const result = positive(value, name);
  if (!Number.isInteger(result)) {
    throw new ConfigError(`${name} must be a whole number`);
  }
  return result;
}

function testRunner(value: unknown): TestRunner {
  const { runner, args = [], cwd } = section(value, "target.tests");
  if (!(RUNNERS as readonly unknown[]).includes(runner)) {
    throw new ConfigError(`target.tests.runner must be one of ${RUNNERS.join(", ")}`);
  }
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === "string")) {
    throw new ConfigError("target.tests.args must be a list of strings");
  }
  if (cwd !== undefined && (typeof cwd !== "string" || cwd.trim() === "" || /(^|\/)\.\.(\/|$)/.test(cwd))) {
    throw new ConfigError("target.tests.cwd must be a relative subfolder");
  }
  return {
    runner: runner as TestRunner["runner"],
    args: args as string[],
    ...(cwd === undefined ? {} : { cwd })
  };
}

function baselineFix(value: unknown) {
  const fix = section(value, "target.baselineFix");
  const id = text(fix["id"], "target.baselineFix.id");
  if (!/^[\w.-]+$/.test(id)) throw new ConfigError("target.baselineFix.id may hold letters, digits, . _ and -");
  return { id, name: text(fix["name"], "target.baselineFix.name"), task: text(fix["task"], "target.baselineFix.task") };
}

/** Each target keeps its own state, so their queues never mix. */
export function stateDirFor(configFile: string, repo: string): string {
  return basename(configFile) === "nightshift.config.json" ? "runs/state" : `runs/state-${repo.replace("/", "__")}`;
}

/** Each target also keeps its own logs and morning reports, so two projects never write into one folder. */
export function runsDirFor(configFile: string, repo: string): string {
  return basename(configFile) === "nightshift.config.json" ? "runs" : `runs/${repo.replace("/", "__")}`;
}

/** Checks the parsed JSON. TARGET_REPO_PATH, when set, replaces target.path. */
export function parseConfig(raw: unknown, env: Env = {}): NightshiftConfig {
  const root = section(raw, "config");
  const target = section(root["target"], "target");
  const budgets = section(root["budgets"], "budgets");
  const limits = section(root["limits"], "limits");

  const repo = text(target["repo"], "target.repo");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new ConfigError("target.repo must look like owner/name");
  }

  const maxNightUsd = positive(budgets["maxNightUsd"], "budgets.maxNightUsd");
  const maxItemUsd = positive(budgets["maxItemUsd"], "budgets.maxItemUsd");
  if (maxItemUsd > maxNightUsd) {
    throw new ConfigError("budgets.maxItemUsd must not exceed budgets.maxNightUsd");
  }

  return {
    target: {
      repo,
      path: env["TARGET_REPO_PATH"] || text(target["path"], "target.path"),
      baseBranch: text(target["baseBranch"], "target.baseBranch"),
      sonarProjectKey: text(target["sonarProjectKey"], "target.sonarProjectKey"),
      ...(target["tests"] === undefined ? {} : { tests: testRunner(target["tests"]) }),
      ...(target["baselineFix"] === undefined ? {} : { baselineFix: baselineFix(target["baselineFix"]) })
    },
    ...(root["baselineFile"] === undefined ? {} : { baselineFile: text(root["baselineFile"], "baselineFile") }),
    budgets: { maxNightUsd, maxItemUsd },
    limits: {
      fixAttempts: count(limits["fixAttempts"], "limits.fixAttempts"),
      gateTimeoutMinutes: positive(limits["gateTimeoutMinutes"], "limits.gateTimeoutMinutes"),
      tirionTimeoutSeconds: positive(limits["tirionTimeoutSeconds"], "limits.tirionTimeoutSeconds")
    }
  };
}

/** Reads and checks the config file. A relative target.path is resolved from the file's folder. */
export function loadConfig(file: string, env: Env = {}): NightshiftConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`cannot read ${file}: ${(error as Error).message}`, { cause: error });
  }
  const config = parseConfig(raw, env);
  config.target.path = resolve(dirname(file), config.target.path);
  config.baselineFile = resolve(dirname(file), config.baselineFile ?? "nightshift.baseline.json");
  return config;
}
