// Thin entry point for `npm run reset` and `npm run init-target`.
import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { loadConfig, runsDirFor, stateDirFor } from "./config.js";
import { ensureTraceFile } from "./dashboard.js";
import { initTarget } from "./init-target.js";
import { preflight } from "./preflight.js";
import { reset } from "./reset.js";
import { exportStaticDashboard } from "./static-site.js";
import { nightStatus } from "./status.js";
import { run } from "./tools/exec.js";
import { timestamp } from "./tools/log.js";

const env = process.env;
const [command, argument] = process.argv.slice(2);
const configFile = env["NIGHTSHIFT_CONFIG"] || "nightshift.config.json";

if (command === "preflight") {
  const config = loadConfig(configFile, env);
  const stateDir = stateDirFor(configFile, config.target.repo);
  const checks = await preflight({ config, env, exec: run, stateDir });
  for (const { name, ok, detail } of checks) console.log(`${ok ? "ok  " : "FAIL"}  ${name}: ${detail}`);
  process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
} else if (command === "status") {
  const show = (file: string) => {
    const { target } = loadConfig(file, env);
    const stateDir = stateDirFor(file, target.repo);
    if (existsSync(stateDir)) ensureTraceFile(join(stateDir, "omega-traces.json"));
    return nightStatus({
      runsDir: runsDirFor(file, target.repo),
      stateDir,
      repo: target.repo,
      configFile: basename(file)
    });
  };
  const blocks = [show(configFile)];
  if (!env["NIGHTSHIFT_CONFIG"]) {
    const others = readdirSync(".")
      .filter((name) => /^nightshift\..+\.config\.json$/.test(name) && name !== basename(configFile))
      .sort((a, b) => a.localeCompare(b));
    for (const other of others) {
      try {
        blocks.push(show(other));
      } catch {
        // ignore unreadable extra config files
      }
    }
  }
  console.log(blocks.join("\n\n"));
} else if (command === "reset") {
  const { target } = loadConfig(configFile, env);
  const token = env["GITHUB_TOKEN"];
  const result = await reset({
    stateDir: stateDirFor(configFile, target.repo),
    archiveDir: join("runs", "archive"),
    stamp: timestamp(new Date()).replaceAll(/\D/g, "").slice(0, 14),
    ...(argument === "--close-prs"
      ? {
          startOver: {
            repo: target.repo,
            repoDir: target.path,
            worktreesDir: `${target.path}-worktrees`,
            exec: run,
            ...(token ? { env: { GH_TOKEN: token } } : {})
          }
        }
      : {})
  });
  console.log(`state archived to ${result.archive ?? "(none)"}; ${result.closed} pull request(s) closed`);
} else if (command === "init-target" && argument) {
  const result = await initTarget({ targetDir: argument, crewDir: ".", sonarOrg: env["SONAR_ORG"], exec: run });
  console.log(`wrote ${result.configFile}; in the target: ${result.written.join(", ") || "nothing"}`);
  console.log("next: see docs/OTHER_REPO.md");
} else if (command === "export-site") {
  const result = exportStaticDashboard({
    cwd: ".",
    ...(argument ? { outDir: argument } : {}),
    env
  });
  console.log(
    `exported static dashboard (${result.projects} target(s), ${result.reports.length} report(s)) to ${result.outDir}/`
  );
} else {
  console.error("usage: tools-cli preflight | status | reset [--close-prs] | init-target <clone folder> | export-site [out folder]");
  process.exitCode = 2;
}
