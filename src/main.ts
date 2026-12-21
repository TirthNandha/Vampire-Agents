// Thin wiring of the real tools; everything it calls is tested in its own module.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createNightReport, emailSettings } from "./report/night-report.js";
import { createAgentModel } from "./models.js";
import { openBudget } from "./budget.js";
import { loadConfig, runsDirFor, stateDirFor } from "./config.js";
import { configureOmegaTracing } from "./dashboard.js";
import { applySavedRisky, describeQueue, planQueue, runOne } from "./crew.js";
import type { Queue } from "./queue.js";
import { chargeInterrupted, runSession, stopOrphans, type SessionTools } from "./session.js";
import { acquireLock, LockedError, type Night } from "./state/night.js";
import type { Baseline } from "./tools/baseline.js";
import { checkNodeEol } from "./tools/eol.js";
import { mustRun, run } from "./tools/exec.js";
import { createRepo } from "./tools/git.js";
import { createGitHub } from "./tools/github.js";
import { createRunLog, redact, secretsFrom, timestamp, type RunLog } from "./tools/log.js";
import { stopRecorded, trackedRun } from "./tools/processes.js";
import { collectRuntimeCoverage, describeRuntimeCoverage, type RuntimePackageCoverage } from "./tools/reachability.js";
import { testCommand as runnerCommand } from "./tools/runner.js";
import { createSonar } from "./tools/sonar.js";
import { runTests } from "./tools/tests.js";
import { createTirionRunner } from "./tools/tirion.js";
import { savedState } from "./workflows/night.js";

const env = process.env;
const [command, id] = process.argv.slice(2);
const configFile = env["NIGHTSHIFT_CONFIG"] || "nightshift.config.json";
const targetRepo = loadConfig(configFile, env).target.repo;
const runsDir = runsDirFor(configFile, targetRepo);
const stateDir = stateDirFor(configFile, targetRepo);
configureOmegaTracing(process.env, stateDir);
const disposers: (() => void)[] = [];

/** Scout and the baseline, which every command needs. */
function setup() {
  const config = loadConfig(configFile, env);
  const baseline = JSON.parse(readFileSync(config.baselineFile as string, "utf8")) as Baseline;
  const exec = trackedRun(join(stateDir, "children"), run);
  const { path: targetDir, baselineFix } = config.target;
  return {
    config,
    baseline,
    exec,
    planDeps: { targetDir, baseline, exec, stateDir, baselineFix, checkEol: () => checkNodeEol({ dir: targetDir }) }
  };
}

function endOnCrash(log: RunLog) {
  const crash = (error: unknown) => {
    const message = redact(error instanceof Error ? error.message : String(error), secretsFrom(env));
    log.write({ kind: "END", message: `crashed: ${message}` });
    process.exit(1);
  };
  process.on("uncaughtException", crash);
  process.on("unhandledRejection", crash);
}

/** The real tools of one night. */
async function openTools(night: Night, log: RunLog): Promise<SessionTools> {
  endOnCrash(log);
  const { config, baseline, exec, planDeps } = setup();
  const { target, budgets, limits } = config;
  const tirion = createTirionRunner({
    stateDir,
    settingsFile: join("config", "tirion-settings.toml"),
    env,
    timeoutSeconds: limits.tirionTimeoutSeconds
  });
  disposers.push(() => tirion.dispose());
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
    remote: "origin",
    exec
  });
  const tasksDir = "tasks";
  const fetchBase = async () => {
    await mustRun(exec, "git", ["fetch", "-q", "origin", target.baseBranch], { cwd: target.path });
    return (await mustRun(exec, "git", ["rev-parse", `origin/${target.baseBranch}`], { cwd: target.path })).trim();
  };
  await fetchBase();

  let runtimePromise: Promise<Record<string, RuntimePackageCoverage>> | undefined;
  const runtime = async (packageName: string) => {
    runtimePromise ??= collectRuntimeCoverage({
      dir: target.path,
      exec,
      ...(target.tests ? { runner: target.tests } : {}),
      stateDir,
      revision: baseline.revision
    });
    const map = await runtimePromise;
    return describeRuntimeCoverage(packageName, map[packageName]);
  };

  const items = {
    log,
    stateDir,
    triage: {
      tirion,
      budget,
      agent: createAgentModel({ apiKey: env["GEMINI_API_KEY"] }),
      targetDir: target.path,
      tasksDir,
      runtime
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
      test: (worktree: string) =>
        runTests({ dir: worktree, baseline: baseline.tests, exec, ...(target.tests ? { runner: target.tests } : {}) }),
      ...(target.tests
        ? {
            testCommand: (() => {
              const cmd = runnerCommand(target.tests);
              const line = `${cmd.command} ${cmd.args.filter((a) => !a.startsWith("--reporter") && a !== "--json" && a !== "json").join(" ")}`.trim();
              return target.tests.cwd ? `cd ${target.tests.cwd} && ${line}` : line;
            })()
          }
        : {}),
      ...(target.baselineFix ? { wordingTask: target.baselineFix.task } : {}),
      tasksDir,
      stateDir,
      limits,
      ...(baseline.ciFailingJobs ? { knownCiFailures: baseline.ciFailingJobs } : {})
    }
  };
  const report = createNightReport({
    runsDir,
    date: night.date,
    repo: target.repo,
    budget,
    log,
    agent: items.triage.agent,
    webhookUrl: env["DISCORD_WEBHOOK_URL"],
    email: emailSettings(env)
  });
  return { planDeps, tirion, budget, items, report, fetchBase };
}

/** One named item, outside the nightly workflow. */
async function runNamedItem(itemId: string): Promise<number> {
  const release = acquireLock(join(stateDir, "crew.lock"));
  try {
    const date = timestamp(new Date()).slice(0, 10);
    const log = createRunLog({ runsDir, night: date, env });
    stopOrphans(stateDir);
    const tools = await openTools({ date, key: "item" }, log);
    await chargeInterrupted(tools.tirion, tools.budget);
    const state = await runOne(itemId, {
      ...tools.planDeps,
      ...tools.items,
      reportFile: join(runsDir, date, "morning-report.md")
    });
    console.log(`${state.id}: ${state.status}: ${state.reason ?? ""}`);
    return state.status === "ready" || state.status === "needs_human" ? 0 : 1;
  } finally {
    release();
  }
}

async function main(): Promise<number> {
  if (command === "plan") {
    console.log(describeQueue(await planQueue(setup().planDeps)));
    return 0;
  }
  if (command === "report") {
    // Rebuilds the last night's report from what was saved. Nothing is scanned; only the Reporter's
    // note is asked for again, when there is a key
    const { date, key } = JSON.parse(readFileSync(join(stateDir, "current-night.json"), "utf8")) as Night;
    const queue = applySavedRisky(
      JSON.parse(readFileSync(join(stateDir, `queue-${key}.json`), "utf8")) as Queue,
      stateDir
    );
    const { budgets, target } = loadConfig(configFile, env);
    const budget = openBudget({ file: join(stateDir, `budget-${date}.json`), caps: budgets });
    const log = createRunLog({ runsDir, night: date, env });
    const agent = env["GEMINI_API_KEY"] ? createAgentModel({ apiKey: env["GEMINI_API_KEY"] }) : undefined;
    const report = createNightReport({ runsDir, date, repo: target.repo, budget, log, ...(agent ? { agent } : {}) });
    console.log(await report(queue.items.flatMap((item) => savedState(stateDir, item.id) ?? []), queue));
    return 0;
  }
  if (command === "item" && id) return runNamedItem(id);
  if (command !== undefined) {
    console.error("usage: nightshift [plan | report | item <id>]");
    return 2;
  }
  const maxItems = Number(env["NIGHTSHIFT_MAX_ITEMS"]) || undefined;
  const minHours = Number(env["NIGHTSHIFT_MIN_HOURS"]) || undefined;
  const watchIntervalMinutes = Number(env["NIGHTSHIFT_WATCH_MINUTES"]) || undefined;
  await runSession({
    runsDir,
    stateDir,
    env,
    open: openTools,
    ...(maxItems === undefined ? {} : { maxItems }),
    ...(minHours === undefined ? {} : { minHours }),
    ...(watchIntervalMinutes === undefined ? {} : { watchIntervalMinutes })
  });
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof LockedError) {
    console.error(`already running on ${targetRepo}: ${error.message}. Check progress with: npm run status`);
    process.exitCode = 73;
  } else {
    throw error;
  }
} finally {
  disposers.forEach((dispose) => dispose());
}
