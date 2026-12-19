// Thin wiring of the real tools; everything it calls is tested in its own module.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { writeReport } from "./agents/reporter.js";
import { createAgentModel } from "./models.js";
import { openBudget } from "./budget.js";
import { loadConfig } from "./config.js";
import { describeQueue, planQueue, runOne, runQueueItem } from "./crew.js";
import { acquireLock, finishNight, openNight, type Night } from "./state/night.js";
import type { Baseline } from "./tools/baseline.js";
import { mustRun, run } from "./tools/exec.js";
import { createRepo } from "./tools/git.js";
import { createGitHub } from "./tools/github.js";
import { createRunLog, redact, secretsFrom, timestamp, type RunLog } from "./tools/log.js";
import { stopMatching, stopRecorded, trackedRun } from "./tools/processes.js";
import { createSonar } from "./tools/sonar.js";
import { runTests } from "./tools/tests.js";
import { createTirionRunner } from "./tools/tirion.js";
import { runNight, savedState } from "./workflows/night.js";

const env = process.env;
const [command, id] = process.argv.slice(2);
const stateDir = join("runs", "state");
/** The most a cut-off Tirion run is assumed to have cost: the dearest run seen so far. */
const ASSUMED_LOST_USD = 0.45;

/** Scout and the baseline, which every command needs. */
function setup() {
  const config = loadConfig("nightshift.config.json", env);
  const baseline = JSON.parse(readFileSync("nightshift.baseline.json", "utf8")) as Baseline;
  const exec = trackedRun(join(stateDir, "children"), run);
  return { config, baseline, exec, planDeps: { targetDir: config.target.path, baseline, exec, stateDir } };
}

/** The real tools of one night. */
async function tools(night: Night, log: RunLog) {
  const { config, baseline, exec, planDeps } = setup();
  const { target, budgets, limits } = config;
  const tirion = createTirionRunner({
    stateDir,
    settingsFile: join("config", "tirion-settings.toml"),
    env,
    timeoutSeconds: limits.tirionTimeoutSeconds
  });
  const stop = () => {
    log.write({ kind: "END", message: "stopped by a signal; the next start resumes" });
    void tirion.stop("the crew was stopped").finally(() => {
      stopRecorded(join(stateDir, "children"));
      process.exit(143);
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  const budget = openBudget({ file: join(stateDir, `budget-${night.date}.json`), caps: budgets });
  const repo = createRepo({
    repoDir: target.path,
    worktreesDir: `${target.path}-worktrees`,
    baseRef: `origin/${target.baseBranch}`,
    exec
  });
  const tasksDir = "tasks";
  await mustRun(exec, "git", ["fetch", "-q", "origin", target.baseBranch], { cwd: target.path });

  const items = {
    log,
    stateDir,
    triage: {
      tirion,
      budget,
      agent: createAgentModel({ apiKey: env["GEMINI_API_KEY"] }),
      targetDir: target.path,
      tasksDir
    },
    item: {
      repo,
      exec,
      tirion,
      budget,
      github: createGitHub({
        repo: target.repo,
        baseBranch: target.baseBranch,
        token: env["GITHUB_TOKEN"],
        cwd: target.path,
        exec
      }),
      sonar: createSonar({ projectKey: target.sonarProjectKey, token: env["SONAR_TOKEN"] }),
      test: (worktree: string) => runTests({ dir: worktree, baseline: baseline.tests, exec }),
      tasksDir,
      stateDir,
      limits
    }
  };
  return { planDeps, tirion, budget, items };
}

const reportFile = (night: Night) => join("runs", night.date, "morning-report.md");

async function main(): Promise<number> {
  if (command === "plan") {
    console.log(describeQueue(await planQueue(setup().planDeps)));
    return 0;
  }
  if (command === "report") {
    const { date } = JSON.parse(readFileSync(join(stateDir, "current-night.json"), "utf8")) as Night;
    const queue = await planQueue(setup().planDeps);
    writeReport(reportFile({ date, key: "" }), queue.items.flatMap((item) => savedState(stateDir, item.id) ?? []));
    console.log(reportFile({ date, key: "" }));
    return 0;
  }
  if (command !== undefined && !(command === "item" && id)) {
    console.error("usage: nightshift [plan | report | item <id>]");
    return 2;
  }

  const release = acquireLock(join(stateDir, "crew.lock"));
  process.once("exit", release);

  const at = timestamp(new Date());
  const now = { date: at.slice(0, 10), key: at.replaceAll(/\D/g, "").slice(0, 14) };
  const night = command === "item" ? { ...now, resumed: false } : openNight(stateDir, now);
  const log = createRunLog({ runsDir: "runs", night: night.date, env });
  const crash = (error: unknown) => {
    const message = redact(error instanceof Error ? error.message : String(error), secretsFrom(env));
    log.write({ kind: "END", message: `crashed: ${message}` });
    process.exit(1);
  };
  process.on("uncaughtException", crash);
  process.on("unhandledRejection", crash);

  // A killed crew leaves Tirion and other commands running; stop them before touching anything
  const orphans =
    stopMatching(resolve(stateDir, "tirion-results")) + stopRecorded(join(stateDir, "children"));
  const { planDeps, tirion, budget, items } = await tools(night, log);
  try {
    const interrupted = await tirion.sweep();
    for (const item of interrupted) {
      // Its cost was never reported
      budget.recordTirion(item, Math.min(ASSUMED_LOST_USD, budget.remainingUsd(item)));
    }
    if (command === "item") {
      const state = await runOne(id as string, { ...planDeps, ...items, reportFile: reportFile(night) });
      console.log(`${state.id}: ${state.status}: ${state.reason ?? ""}`);
      return state.status === "ready" || state.status === "needs_human" ? 0 : 1;
    }

    log.write(
      night.resumed
        ? {
            kind: "RESUME",
            message:
              `unfinished night found; stopped ${orphans} left-over process(es), ` +
              `${interrupted.length} Tirion run(s) cut off`
          }
        : { kind: "START", message: "new night" }
    );
    const maxItems = Number(env["NIGHTSHIFT_MAX_ITEMS"]) || undefined;
    const states = await runNight({
      night,
      stateDir,
      plan: () => planQueue(planDeps),
      runItem: (item, about) => runQueueItem(item, about, items),
      canStartItem: () => budget.canStartItem(),
      report: (done) => writeReport(reportFile(night), done),
      log,
      ...(maxItems === undefined ? {} : { maxItems })
    });
    finishNight(stateDir, night);
    log.write({ kind: "END", message: `night finished: ${states.length} items, $${budget.nightUsd().toFixed(2)} spent` });
    return 0;
  } finally {
    tirion.dispose();
  }
}

process.exitCode = await main();
