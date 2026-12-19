// Thin wiring of the real tools; everything it calls is tested in its own module.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createAgentModel } from "./models.js";
import { openBudget } from "./budget.js";
import { run as checkConfig } from "./cli.js";
import { loadConfig } from "./config.js";
import { describeQueue, planQueue, runOne } from "./crew.js";
import type { Baseline } from "./tools/baseline.js";
import { mustRun, run } from "./tools/exec.js";
import { createRepo } from "./tools/git.js";
import { createGitHub } from "./tools/github.js";
import { createRunLog, timestamp } from "./tools/log.js";
import { createSonar } from "./tools/sonar.js";
import { runTests } from "./tools/tests.js";
import { createTirionRunner } from "./tools/tirion.js";

const CONFIG = "nightshift.config.json";
const [command, id] = process.argv.slice(2);

async function main(): Promise<number> {
  if (command === undefined) return checkConfig(CONFIG, process.env, console);
  if (command !== "plan" && !(command === "item" && id)) {
    console.error("usage: nightshift [plan | item <id>]");
    return 2;
  }

  const env = process.env;
  const config = loadConfig(CONFIG, env);
  const { target, budgets, limits } = config;
  const baseline = JSON.parse(readFileSync("nightshift.baseline.json", "utf8")) as Baseline;
  const stateDir = join("runs", "state");
  const planDeps = { targetDir: target.path, baseline, exec: run, stateDir };
  if (command === "plan") {
    console.log(describeQueue(await planQueue(planDeps)));
    return 0;
  }

  const night = timestamp(new Date()).slice(0, 10);
  const tirion = createTirionRunner({
    stateDir,
    settingsFile: join("config", "tirion-settings.toml"),
    env,
    timeoutSeconds: limits.tirionTimeoutSeconds
  });
  const stop = () => void tirion.stop("the crew was stopped").finally(() => process.exit(143));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  const budget = openBudget({ file: join(stateDir, `budget-${night}.json`), caps: budgets });
  const repo = createRepo({
    repoDir: target.path,
    worktreesDir: `${target.path}-worktrees`,
    baseRef: `origin/${target.baseBranch}`,
    exec: run
  });
  const tasksDir = "tasks";
  await mustRun(run, "git", ["fetch", "-q", "origin", target.baseBranch], { cwd: target.path });

  try {
    const state = await runOne(id as string, {
      ...planDeps,
      log: createRunLog({ runsDir: "runs", night, env }),
      reportFile: join("runs", night, "morning-report.md"),
      triage: {
        tirion,
        budget,
        agent: createAgentModel({ apiKey: env["GEMINI_API_KEY"] }),
        targetDir: target.path,
        tasksDir
      },
      item: {
        repo,
        exec: run,
        tirion,
        budget,
        github: createGitHub({
          repo: target.repo,
          baseBranch: target.baseBranch,
          token: env["GITHUB_TOKEN"],
          cwd: target.path,
          exec: run
        }),
        sonar: createSonar({ projectKey: target.sonarProjectKey, token: env["SONAR_TOKEN"] }),
        test: (worktree) => runTests({ dir: worktree, baseline: baseline.tests, exec: run }),
        tasksDir,
        stateDir,
        limits
      }
    });
    console.log(`${state.id}: ${state.status}: ${state.reason ?? ""}`);
    return state.status === "ready" || state.status === "needs_human" ? 0 : 1;
  } finally {
    tirion.dispose();
  }
}

process.exitCode = await main();
