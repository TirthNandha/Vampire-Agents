import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { mustRun, type Run } from "./tools/exec.js";
import { workspaceManifests } from "./tools/pnpm.js";
import type { TestRunner } from "./tools/runner.js";

export class InitError extends Error {
  override name = "InitError";
}

/** Picks the runner from the target's development dependencies; any other project uses npm test. */
export function detectRunner(manifest: {
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}): TestRunner {
  const all = { ...manifest.dependencies, ...manifest.devDependencies };
  if (all["jest"]) return { runner: "jest", args: [] };
  if (all["vitest"]) return { runner: "vitest", args: [] };
  if (all["mocha"]) return { runner: "mocha", args: [] };
  if (manifest.scripts?.["test"]) return { runner: "command", args: ["npm", "test"] };
  throw new InitError("the target has no tests, so the crew has nothing to check upgrades against");
}

export function parseRemote(url: string): string {
  const match = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!match) throw new InitError(`the origin remote is not on GitHub: ${url.trim()}`);
  return `${match[1]}/${match[2]}`;
}

const workflow = (branch: string) => `name: CI

on:
  push:
    branches: [${branch}]
  pull_request:
    branches: [${branch}]

permissions: {}

jobs:
  test:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - run: npm install --ignore-scripts --no-audit --no-fund
      - run: npm test
      - uses: SonarSource/sonarqube-scan-action@df8fcbf68e4d0aa897a60b23717c13dec6bfe079 # v9.0.0
        env:
          SONAR_TOKEN: \${{ secrets.SONAR_TOKEN }}
`;

export interface InitResult {
  configFile: string;
  /** Files written in the target clone, to be committed by a person. */
  written: string[];
}

/** Prepares another repository: writes its config here, and CI and SonarQube files in its clone. */
export async function initTarget(options: {
  targetDir: string;
  crewDir: string;
  sonarOrg: string | undefined;
  exec: Run;
}): Promise<InitResult> {
  const { crewDir, sonarOrg, exec } = options;
  const targetDir = resolve(options.targetDir);
  if (!sonarOrg) throw new InitError("SONAR_ORG is not set");
  const manifests = workspaceManifests(targetDir);
  if (manifests.length === 0) {
    throw new InitError(`${join(targetDir, "package.json")} is missing: only npm projects and pnpm workspaces are supported`);
  }
  let detectedTests: TestRunner | undefined;
  for (const rel of manifests) {
    const manifest = JSON.parse(readFileSync(join(targetDir, rel), "utf8")) as Parameters<typeof detectRunner>[0];
    try {
      const found = detectRunner(manifest);
      const sub = dirname(rel);
      detectedTests = sub === "." ? found : { ...found, cwd: sub };
      break;
    } catch {
      // try the next workspace package
    }
  }
  if (!detectedTests) {
    throw new InitError("the target has no tests, so the crew has nothing to check upgrades against");
  }
  const git = (...args: string[]) => mustRun(exec, "git", args, { cwd: targetDir });
  const repo = parseRemote(await git("remote", "get-url", "origin"));
  const baseBranch = (await git("rev-parse", "--abbrev-ref", "HEAD")).trim();
  const sonarProjectKey = repo.replace("/", "_");

  const name = basename(repo).toLowerCase();
  const configFile = join(crewDir, `nightshift.${name}.config.json`);
  if (existsSync(configFile)) throw new InitError(`${configFile} already exists`);
  const config = {
    target: { repo, path: relative(crewDir, targetDir), baseBranch, sonarProjectKey, tests: detectedTests },
    baselineFile: `nightshift.${name}.baseline.json`,
    budgets: { maxNightUsd: 10, maxItemUsd: 1 },
    limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
  };
  writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);

  const written: string[] = [];
  const write = (file: string, content: string) => {
    writeFileSync(join(targetDir, file), content);
    written.push(file);
  };
  const workflows = join(targetDir, ".github", "workflows");
  if (!existsSync(workflows) || readdirSync(workflows).length === 0) {
    mkdirSync(workflows, { recursive: true });
    write(".github/workflows/ci.yml", workflow(baseBranch));
  }
  if (!existsSync(join(targetDir, "sonar-project.properties"))) {
    write("sonar-project.properties", `sonar.organization=${sonarOrg}\nsonar.projectKey=${sonarProjectKey}\n`);
  }
  return { configFile, written };
}
