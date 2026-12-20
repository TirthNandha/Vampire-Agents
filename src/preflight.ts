import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, statSync, statfsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import semver from "semver";
import type { Env, NightshiftConfig } from "./config.js";
import { mustRun, type Run } from "./tools/exec.js";

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export type Get = (url: string, headers: Record<string, string>) => Promise<number>;

export const httpStatus: Get = async (url, headers) =>
  (await fetch(url, { headers, signal: AbortSignal.timeout(30_000) })).status;

const MIN_FREE_BYTES = 2 * 1024 ** 3;

/**
 * Folders above `dir` that other accounts may write to, without the sticky bit that stops them
 * renaming what is inside. Tirion will not keep its home below one, so every fix would fail.
 */
export function openParents(
  dir: string,
  modeOf: (path: string) => number = (path) => statSync(path, { throwIfNoEntry: false })?.mode ?? 0
): string[] {
  const open: string[] = [];
  for (let at = dirname(resolve(dir)); ; at = dirname(at)) {
    const mode = modeOf(at);
    if ((mode & 0o022) !== 0 && (mode & 0o1000) === 0) open.push(at);
    if (dirname(at) === at) return open;
  }
}

export interface PreflightOptions {
  config: NightshiftConfig;
  env: Env;
  exec: Run;
  /** The target's state folder, where Tirion keeps its home. */
  stateDir: string;
  get?: Get;
  nodeVersion?: string;
  omegaHome?: string;
  freeBytes?: (dir: string) => number;
}

const freeSpace = (dir: string) => {
  const stats = statfsSync(dir);
  return stats.bavail * stats.bsize;
};

/** Everything that would otherwise fail hours into an unattended night. Nothing here costs money. */
export async function preflight(options: PreflightOptions): Promise<Check[]> {
  const { config, env, exec, get = httpStatus, nodeVersion = process.version, freeBytes = freeSpace } = options;
  const omegaHome = options.omegaHome ?? env["OMEGA_HOME"] ?? join(homedir(), ".omega");
  const { target } = config;
  const checks: Check[] = [];
  const check = async (name: string, work: () => Promise<string> | string) => {
    try {
      checks.push({ name, ok: true, detail: await work() });
    } catch (error) {
      checks.push({ name, ok: false, detail: (error as Error).message.split("\n")[0] as string });
    }
  };
  const fail = (why: string): never => {
    throw new Error(why);
  };
  const inTarget = (command: string, args: readonly string[], extra: Record<string, string> = {}) =>
    mustRun(exec, command, args, { cwd: target.path, env: extra, timeoutMs: 60_000 });

  await check("Node", () =>
    semver.gte(nodeVersion, "22.18.0") ? nodeVersion : fail(`${nodeVersion} is older than 22.18; run nvm use`)
  );
  await check("Normal terminal", () =>
    env["TIRION_SANDBOX"] ? fail("this is a Tirion session: its sandbox cannot nest Tirion's") : "not inside a sandbox"
  );
  await check("Keys", () => {
    const missing = ["GEMINI_API_KEY", "GITHUB_TOKEN", "SONAR_TOKEN", "SONAR_ORG"].filter((name) => !env[name]);
    return missing.length === 0 ? "all set" : fail(`missing in .env: ${missing.join(", ")}`);
  });
  await check("Tirion", async () => (await mustRun(exec, "tirion", ["--version"], { cwd: "." })).trim());
  await check("npm", async () => {
    const version = (await mustRun(exec, "npm", ["--version"], { cwd: "." })).trim();
    return semver.valid(version) && semver.gte(version, "10.0.0")
      ? version
      : fail(`npm ${version || "unknown"} cannot resolve "$name" overrides; run npm ci, then start the night with npm run night`);
  });
  await check("Private state", () => {
    const open = openParents(options.stateDir);
    return open.length === 0
      ? resolve(options.stateDir)
      : fail(`Tirion will not keep its home where other accounts can write; run: chmod go-w ${open.join(" ")}`);
  });
  await check("Omega home", () => {
    mkdirSync(omegaHome, { recursive: true });
    accessSync(omegaHome, constants.W_OK);
    return omegaHome;
  });
  await check("Disk space", () => {
    const free = freeBytes(".");
    return free >= MIN_FREE_BYTES ? `${Math.floor(free / 1024 ** 3)} GB free` : fail("less than 2 GB free");
  });
  await check("Target clone", async () => {
    const dirty = (await inTarget("git", ["status", "--porcelain"])).trim();
    return dirty === "" ? target.path : fail(`${target.path} has uncommitted changes`);
  });
  await check("Target CI", () => {
    const dir = join(target.path, ".github", "workflows");
    return existsSync(dir) && readdirSync(dir).length > 0
      ? "workflow found"
      : fail("no workflow in the target, so no pull request could ever pass");
  });
  await check("Baseline", async () => {
    const baseline = JSON.parse(readFileSync(config.baselineFile as string, "utf8")) as { revision: string };
    await inTarget("git", ["fetch", "-q", "origin", target.baseBranch]);
    const head = (await inTarget("git", ["rev-parse", `origin/${target.baseBranch}`])).trim();
    return baseline.revision === head ? head.slice(0, 8) : fail("the base branch moved; run npm run baseline");
  });
  await check("GitHub", async () => {
    const tokenEnv = { GH_TOKEN: env["GITHUB_TOKEN"] ?? "" };
    await inTarget("gh", ["repo", "view", target.repo, "--json", "name"], tokenEnv);
    const pushPerm = (await inTarget("gh", ["api", `repos/${target.repo}`, "--jq", ".permissions.push"], tokenEnv)).trim();
    if (pushPerm === "false") {
      fail(`GITHUB_TOKEN has read-only access to ${target.repo}; grant Contents and Pull requests write access`);
    }
    return target.repo;
  });
  await check("Gemini", async () => {
    const status = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", {
      "x-goog-api-key": env["GEMINI_API_KEY"] ?? ""
    });
    return status === 200 ? "key accepted" : fail(`Gemini answered ${status}`);
  });
  await check("SonarQube", async () => {
    const url = `https://sonarcloud.io/api/project_pull_requests/list?project=${encodeURIComponent(target.sonarProjectKey)}`;
    const status = await get(url, { Authorization: `Bearer ${env["SONAR_TOKEN"] ?? ""}` });
    return status === 200 ? target.sonarProjectKey : fail(`SonarQube answered ${status}`);
  });
  return checks;
}
