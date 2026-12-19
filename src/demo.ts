// The keyless demo: the crew's own night, resume, git, GitHub, SonarQube and Tirion-runner code,
// with stand-ins for npm, mocha, gh, SonarQube's answers, the models and Tirion. Nothing leaves
// this machine and nothing is spent.
import type { ModelProvider } from "@future-agi/omega-core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openBudget } from "./budget.js";
import { runSession } from "./session.js";
import type { Baseline } from "./tools/baseline.js";
import { mustRun, run, type Run } from "./tools/exec.js";
import { createRepo } from "./tools/git.js";
import { createGitHub } from "./tools/github.js";
import { trackedRun } from "./tools/processes.js";
import { createSonar, type Fetch } from "./tools/sonar.js";
import { runTests } from "./tools/tests.js";
import { createTirionRunner } from "./tools/tirion.js";
import type { ItemState } from "./workflows/item.js";

const root = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

export const DEMO_PACKAGES = Array.from({ length: 12 }, (_, index) => `demo-lib-${String(index + 1).padStart(2, "0")}`);

export interface DemoPull {
  number: number;
  headRefName: string;
  state: string;
  isDraft: boolean;
}

interface World {
  pulls: DemoPull[];
  branches: Record<string, string>;
}

export function readWorld(dir: string): World {
  return JSON.parse(readFileSync(join(dir, "world.json"), "utf8")) as World;
}

/** A git target with a local origin. Safe to call again: an existing demo folder is left alone. */
async function createTarget(dir: string): Promise<void> {
  const target = join(dir, "target");
  if (existsSync(join(dir, "world.json"))) return;
  const origin = join(dir, "origin.git");
  mkdirSync(join(target, "test"), { recursive: true });
  mkdirSync(join(target, "lib"), { recursive: true });
  const git = (cwd: string, ...args: string[]) => mustRun(run, "git", args, { cwd });
  await git(dir, "init", "-q", "--bare", "-b", "baseline", origin);
  await git(dir, "init", "-q", "-b", "baseline", target);
  const dependencies = Object.fromEntries(DEMO_PACKAGES.map((name) => [name, "1.0.0"]));
  writeFileSync(join(target, "package.json"), `${JSON.stringify({ name: "demo", dependencies }, null, 2)}\n`);
  writeFileSync(join(target, ".gitignore"), "package-lock.json\n");
  const installed = DEMO_PACKAGES.map((name) => [`node_modules/${name}`, { version: "1.0.0" }]);
  writeFileSync(join(target, "package-lock.json"), JSON.stringify({ packages: Object.fromEntries(installed) }));
  writeFileSync(join(target, "test", "app.js"), "// the demo's tests are simulated\n");
  writeFileSync(join(target, "lib", "compat.js"), "// compatibility shims\n");
  await git(target, "add", "-A");
  await git(target, "commit", "-q", "-m", "demo target");
  await git(target, "remote", "add", "origin", origin);
  await git(target, "push", "-q", "origin", "baseline");
  await git(target, "fetch", "-q", "origin");
  writeFileSync(join(dir, "world.json"), '{"pulls":[],"branches":{}}\n');
}

const model: ModelProvider = {
  id: "demo:triage",
  supports: ["text"],
  honorsMaxOutputTokens: true,
  hardBudget: { estimateInputTokens: () => 100 },
  async generate() {
    return { content: '{"verdict":"reachable","reason":"the demo app calls it"}' };
  }
};

/** Answers what SonarQube would: every pushed pull request passes its gate. */
function sonarFetch(dir: string): Fetch {
  return async (url) => {
    const { pulls, branches } = readWorld(dir);
    const answer = url.includes("project_pull_requests")
      ? {
          pullRequests: pulls.map((pull) => ({
            key: String(pull.number),
            commit: { sha: branches[pull.headRefName] },
            status: { qualityGateStatus: "OK" }
          }))
        }
      : { projectStatus: { conditions: [] } };
    return new Response(JSON.stringify(answer));
  };
}

/** Runs, or resumes, the demo night kept in `dir`. `stepMs` is how long each slow step takes. */
export async function runDemo(options: {
  dir: string;
  stepMs: number;
  orphans?: (stateDir: string) => number;
}): Promise<ItemState[]> {
  const { stepMs, orphans } = options;
  const dir = resolve(options.dir);
  mkdirSync(dir, { recursive: true });
  // Keeps the demo's commits and Omega's store key inside its own folder
  Object.assign(process.env, {
    OMEGA_HOME: join(dir, "omega-home"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "demo",
    GIT_AUTHOR_EMAIL: "demo@example.invalid",
    GIT_COMMITTER_NAME: "demo",
    GIT_COMMITTER_EMAIL: "demo@example.invalid"
  });
  await createTarget(dir);

  const faked: Run = (command, args, opts) =>
    command === "git" && !args.includes("push")
      ? run(command, args, opts)
      : run(process.execPath, [root("demo/fake-tool.mjs"), dir, String(stepMs), command, ...args], opts);
  const targetDir = join(dir, "target");
  const runsDir = join(dir, "runs");
  const stateDir = join(runsDir, "state");
  const tests = { tests: 10, passes: 10, pending: 0, failures: 0, failing: [] };
  const baseline = { node: process.version, tests } as unknown as Baseline;

  let dispose = () => {};
  try {
    return await runSession({
      runsDir,
      env: {},
      ...(orphans ? { orphans } : {}),
      open: async (night, log) => {
        const exec = trackedRun(join(stateDir, "children"), faked);
        const tirion = createTirionRunner({
          stateDir,
          settingsFile: root("config/tirion-settings.toml"),
          env: { GEMINI_API_KEY: "demo-no-key" },
          timeoutSeconds: 600,
          command: [process.execPath, root("demo/fake-tirion.mjs"), String(stepMs)]
        });
        dispose = () => tirion.dispose();
        const budget = openBudget({
          file: join(stateDir, `budget-${night.date}.json`),
          caps: { maxNightUsd: 100, maxItemUsd: 10 }
        });
        const repo = createRepo({ repoDir: targetDir, worktreesDir: join(dir, "worktrees"), baseRef: "origin/baseline", exec });
        const tasksDir = root("tasks");
        return {
          planDeps: { targetDir, baseline, exec, stateDir },
          tirion,
          budget,
          items: {
            log,
            stateDir,
            triage: {
              tirion,
              budget,
              agent: { model, priceTable: { [model.id]: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 } } },
              targetDir,
              tasksDir
            },
            item: {
              repo,
              exec,
              tirion,
              budget,
              github: createGitHub({ repo: "demo/target", baseBranch: "baseline", token: "demo", cwd: targetDir, exec }),
              sonar: createSonar({ projectKey: "demo", fetch: sonarFetch(dir) }),
              test: (worktree) => runTests({ dir: worktree, baseline: tests, exec }),
              tasksDir,
              stateDir,
              limits: { fixAttempts: 3, gateTimeoutMinutes: 1 }
            }
          }
        };
      }
    });
  } finally {
    dispose();
  }
}
