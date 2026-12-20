import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig, parseConfig, runsDirFor, stateDirFor } from "../src/config.js";
import { detectRunner, initTarget, parseRemote } from "../src/init-target.js";
import { reset } from "../src/reset.js";
import { run, type Run } from "../src/tools/exec.js";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "nightshift-target-")));
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("initTarget", () => {
  const clone = () => {
    const target = join(dir, "some-lib");
    execFileSync("git", ["init", "-q", "-b", "main", target]);
    execFileSync("git", ["remote", "add", "origin", "git@github.com:me/some-lib.git"], { cwd: target });
    writeFileSync(join(target, "package.json"), '{"devDependencies":{"jest":"29"}}');
    execFileSync("git", ["add", "-A"], { cwd: target });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x"], { cwd: target });
    return target;
  };

  it("writes a config the crew accepts, plus CI and SonarQube files", async () => {
    const target = clone();
    const result = await initTarget({ targetDir: target, crewDir: dir, sonarOrg: "org", exec: run });
    const config = loadConfig(result.configFile);
    expect(config.target).toMatchObject({
      repo: "me/some-lib",
      baseBranch: "main",
      sonarProjectKey: "me_some-lib",
      path: target,
      tests: { runner: "jest" }
    });
    expect(config.baselineFile).toBe(join(dir, "nightshift.some-lib.baseline.json"));
    expect(result.written).toEqual([".github/workflows/ci.yml", "sonar-project.properties"]);
    expect(readFileSync(join(target, ".github/workflows/ci.yml"), "utf8")).toContain("${{ secrets.SONAR_TOKEN }}");
    await expect(initTarget({ targetDir: target, crewDir: dir, sonarOrg: "org", exec: run })).rejects.toThrow(
      "already exists"
    );
  });

  it("needs an organization and an npm project", async () => {
    await expect(initTarget({ targetDir: dir, crewDir: dir, sonarOrg: "", exec: run })).rejects.toThrow("SONAR_ORG");
    await expect(initTarget({ targetDir: dir, crewDir: dir, sonarOrg: "o", exec: run })).rejects.toThrow("npm projects");
  });

  it.each([
    [{ devDependencies: { vitest: "1" } }, "vitest"],
    [{ devDependencies: { mocha: "1" } }, "mocha"],
    [{ scripts: { test: "node t.js" } }, "command"]
  ])("detects the runner of %j", (manifest, runner) => {
    expect(detectRunner(manifest).runner).toBe(runner);
  });

  it("refuses a project without tests or a remote elsewhere", () => {
    expect(() => detectRunner({})).toThrow("no tests");
    expect(parseRemote("https://github.com/a/b")).toBe("a/b");
    expect(() => parseRemote("https://example.com/a/b")).toThrow("not on GitHub");
  });
});

describe("reset", () => {
  const state = () => {
    const stateDir = join(dir, "state");
    mkdirSync(join(stateDir, "items"), { recursive: true });
    writeFileSync(join(stateDir, "items", "a.json"), "{}");
    writeFileSync(join(stateDir, "budget-2026-12-19.json"), '{"entries":[]}');
    return stateDir;
  };
  const archiveDir = () => join(dir, "archive");

  it("archives the state and keeps the day's spend", async () => {
    const stateDir = state();
    const result = await reset({ stateDir, archiveDir: archiveDir(), stamp: "1" });
    expect(result).toEqual({ closed: 0, archive: join(archiveDir(), "state-1") });
    expect(existsSync(join(stateDir, "items"))).toBe(false);
    expect(existsSync(join(stateDir, "budget-2026-12-19.json"))).toBe(true);
    expect(existsSync(join(result.archive as string, "items", "a.json"))).toBe(true);
    await expect(reset({ stateDir: join(dir, "none"), archiveDir: archiveDir(), stamp: "2" })).resolves.toEqual({
      closed: 0,
      archive: undefined
    });
  });

  it("closes only the crew's pull requests and removes its worktrees and branches", async () => {
    const calls: string[] = [];
    const exec: Run = async (command, args) => {
      const line = `${command} ${args.join(" ")}`;
      calls.push(line);
      let stdout = "";
      if (line.startsWith("gh pr list")) stdout = '[{"number":1,"headRefName":"nightshift/a"},{"number":2,"headRefName":"feature"}]';
      if (line.startsWith("git branch --list")) stdout = "nightshift/a\n";
      return { stdout, stderr: "", status: 0, timedOut: false };
    };
    const worktreesDir = join(dir, "worktrees");
    mkdirSync(join(worktreesDir, "a"), { recursive: true });
    const result = await reset({
      stateDir: state(),
      archiveDir: archiveDir(),
      stamp: "1",
      startOver: { repo: "o/r", repoDir: dir, worktreesDir, exec }
    });
    expect(result.closed).toBe(1);
    expect(calls).toContain("gh pr close 1 --repo o/r --delete-branch");
    expect(calls.join("\n")).not.toContain("gh pr close 2");
    expect(calls).toContain(`git worktree remove --force ${join(worktreesDir, "a")}`);
    expect(calls).toContain("git branch -D nightshift/a");
  });
});

describe("target settings", () => {
  const base = {
    target: { repo: "o/r", path: "p", baseBranch: "b", sonarProjectKey: "k" },
    budgets: { maxNightUsd: 10, maxItemUsd: 1 },
    limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
  };
  const fix = { id: "x", name: "n", task: "t.md" };

  it("reads the runner and the baseline item", () => {
    const config = parseConfig({ ...base, target: { ...base.target, tests: { runner: "jest" }, baselineFix: fix } });
    expect(config.target.tests).toEqual({ runner: "jest", args: [] });
    expect(config.target.baselineFix).toEqual(fix);
  });

  it.each([
    [{ tests: { runner: "ava" } }, "runner must be one of"],
    [{ tests: { runner: "jest", args: [1] } }, "list of strings"],
    [{ baselineFix: { ...fix, id: "a b" } }, "may hold letters"]
  ])("rejects %j", (extra, message) => {
    expect(() => parseConfig({ ...base, target: { ...base.target, ...extra } })).toThrow(message);
  });

  it("keeps each target's state, logs and reports apart", () => {
    expect(stateDirFor("nightshift.config.json", "o/r")).toBe("runs/state");
    expect(stateDirFor("nightshift.lib.config.json", "o/r")).toBe("runs/state-o__r");
    expect(runsDirFor("nightshift.config.json", "o/r")).toBe("runs");
    expect(runsDirFor("nightshift.lib.config.json", "o/r")).toBe("runs/o__r");
  });
});
