import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueItem } from "../../src/queue.js";
import { run, type Run } from "../../src/tools/exec.js";
import { createRepo, majorRange, upgrade } from "../../src/tools/git.js";

const item: QueueItem = {
  id: "qs-6.15.0",
  kind: "upgrade",
  name: "qs",
  from: "6.7.0",
  to: "6.15.0",
  branch: "nightshift/qs-6.15.0",
  severity: "high",
  shipped: true,
  direct: true,
  advisories: [{ title: "t", url: "u", severity: "high", range: "<6.14.0" }],
  through: [],
  chains: [],
  copies: [{ path: "node_modules/qs", from: "6.7.0", to: "6.15.0" }]
};

describe("repo and upgrade", () => {
  let root: string;
  let repoDir: string;
  let worktreesDir: string;
  let installs: number;

  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const manifest = (dir: string) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "nightshift-git-")));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_AUTHOR_NAME", "t");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "t@example.com");
    vi.stubEnv("GIT_COMMITTER_NAME", "t");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "t@example.com");
    repoDir = join(root, "repo");
    worktreesDir = join(root, "worktrees");
    installs = 0;
    git(root, "init", "-q", "-b", "baseline", repoDir);
    writeFileSync(join(repoDir, ".gitignore"), "package-lock.json\n");
    writeFileSync(join(repoDir, "package.json"), JSON.stringify({ dependencies: { qs: "~6.7.0" } }));
    git(repoDir, "add", "-A");
    git(repoDir, "commit", "-q", "-m", "base");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  /** Real git; npm only writes the lock file it is told to produce. */
  const exec =
    (lock: (pkg: { overrides?: Record<string, string> }) => Record<string, string> = () => ({ "node_modules/qs": "6.15.0" })): Run =>
    async (command, args, options) => {
      if (command !== "npm") return run(command, args, options);
      installs += 1;
      const packages = Object.fromEntries(
        Object.entries(lock(manifest(options.cwd))).map(([path, version]) => [path, { version }])
      );
      writeFileSync(join(options.cwd, "package-lock.json"), JSON.stringify({ packages: { "": {}, ...packages } }));
      return { stdout: "", stderr: "", status: 0, timedOut: false };
    };
  const repo = (run: Run) => createRepo({ repoDir, worktreesDir, baseRef: "baseline", exec: run });

  const upgradeOnce = async (npm: Run, target: QueueItem = item) => {
    const r = repo(npm);
    const worktree = await r.prepare(target);
    const problem = await upgrade({ item: target, worktree, repo: r, exec: npm });
    return { r, worktree, problem };
  };

  it("commits the new version on the item's branch, once", async () => {
    const npm = exec();
    const first = await upgradeOnce(npm);
    expect(first.problem).toBeUndefined();
    expect(manifest(first.worktree).dependencies).toEqual({ qs: "~6.15.0" });
    expect(manifest(first.worktree).overrides).toBeUndefined();
    const second = await upgradeOnce(npm);
    expect(second.worktree).toBe(first.worktree);
    expect(await second.r.subjects(second.worktree)).toEqual(["fix(deps): upgrade qs from 6.7.0 to 6.15.0"]);
    expect(installs).toBe(2);
    expect(await second.r.diff(second.worktree)).toContain("~6.15.0");
    expect(git(repoDir, "log", "--format=%s", "baseline")).toBe("base\n");
    expect(await second.r.head(second.worktree)).toMatch(/^[0-9a-f]{40}$/);
  });

  it("picks up a branch that was already pushed, instead of starting it again", async () => {
    const origin = join(root, "origin.git");
    const elsewhere = join(root, "elsewhere");
    git(root, "init", "-q", "--bare", "-b", "baseline", origin);
    git(repoDir, "remote", "add", "origin", origin);
    git(repoDir, "push", "-q", "origin", "baseline");
    git(root, "clone", "-q", origin, elsewhere);
    git(elsewhere, "switch", "-q", "-c", item.branch);
    git(elsewhere, "commit", "-q", "--allow-empty", "-m", "fix(deps): upgrade qs from 6.7.0 to 6.15.0");
    git(elsewhere, "push", "-q", "origin", item.branch);

    const r = createRepo({ repoDir, worktreesDir, baseRef: "baseline", exec: run, remote: "origin" });
    const worktree = await r.prepare(item);
    expect(await r.subjects(worktree)).toEqual(["fix(deps): upgrade qs from 6.7.0 to 6.15.0"]);
    // A branch nobody pushed still starts from the base
    const other = await r.prepare({ id: "send-0.19.0", branch: "nightshift/send-0.19.0" });
    expect(await r.subjects(other)).toEqual([]);
  });

  it("adds an override when a dependency pins the old copy", async () => {
    const npm = exec((pkg) => ({
      "node_modules/qs": "6.15.0",
      "node_modules/body-parser/node_modules/qs": pkg.overrides?.["qs"] === "$qs" ? "6.15.0" : "6.7.0"
    }));
    const { problem, worktree } = await upgradeOnce(npm);
    expect(problem).toBeUndefined();
    expect(manifest(worktree).overrides).toEqual({ qs: "$qs" });
  });

  it("clears node_modules before installing with an override", async () => {
    const seen: boolean[] = [];
    const npm = exec((pkg) => ({
      "node_modules/qs": "6.15.0",
      "node_modules/body-parser/node_modules/qs": pkg.overrides?.["qs"] === "$qs" ? "6.15.0" : "6.7.0"
    }));
    const spy: Run = async (command, args, options) => {
      if (command === "npm") {
        const modules = join(options.cwd, "node_modules");
        seen.push(existsSync(modules));
        mkdirSync(modules, { recursive: true });
      }
      return npm(command, args, options);
    };
    const { problem } = await upgradeOnce(spy);
    expect(problem).toBeUndefined();
    expect(seen).toEqual([false, false]);
  });

  it("overrides only the pinned version of a package the project does not depend on", async () => {
    const npm = exec((pkg) => ({ "node_modules/a/node_modules/m": pkg.overrides?.["m@1.0.0"] ?? "1.0.0" }));
    const transitive = {
      ...item,
      name: "m",
      to: "1.2.0",
      advisories: [{ title: "t", url: "u", severity: "high", range: "<1.1.0" }],
      copies: [{ path: "node_modules/a/node_modules/m", from: "1.0.0", to: "1.2.0" }]
    };
    const { problem, worktree } = await upgradeOnce(npm, transitive);
    expect(problem).toBeUndefined();
    expect(manifest(worktree).overrides).toEqual({ "m@1.0.0": "1.2.0" });
  });

  it("escalates to a major-floor override when parents pin ranges, and overrides transitive outdated copies", async () => {
    expect(majorRange("3.0.4")).toBe("^3.0.0");
    expect(majorRange("0.5.1")).toBe("^0.5.0");
    expect(majorRange("0.0.4")).toBe("^0.0.4");
    expect(majorRange("bad")).toBe("^bad");

    const rangePinned = exec((pkg) => ({
      "node_modules/morgan/node_modules/on-headers": pkg.overrides?.["on-headers@^1.0.0"] ?? "1.0.2"
    }));
    const onHeaders = {
      ...item,
      name: "on-headers",
      direct: false,
      from: "1.0.2",
      to: "1.1.0",
      branch: "nightshift/on-headers-1.1.0",
      advisories: [{ title: "t", url: "u", severity: "low", range: "<1.1.0" }],
      copies: [{ path: "node_modules/on-headers", from: "1.0.2", to: "1.1.0" }]
    };
    const first = await upgradeOnce(rangePinned, onHeaders);
    expect(first.problem).toBeUndefined();
    expect(manifest(first.worktree).overrides).toEqual({ "on-headers@^1.0.0": "1.1.0" });

    const rimrafExec = exec((pkg) => ({ "node_modules/rimraf": pkg.overrides?.["rimraf@^2.0.0"] ?? "2.6.3" }));
    const rimraf = {
      ...item,
      id: "rimraf-2.7.1",
      name: "rimraf",
      direct: false,
      from: "2.6.3",
      to: "2.7.1",
      branch: "nightshift/rimraf-2.7.1",
      advisories: [],
      through: ["glob"],
      copies: [{ path: "node_modules/rimraf", from: "2.6.3", to: "2.7.1" }]
    };
    const second = await upgradeOnce(rimrafExec, rimraf);
    expect(second.problem).toBeUndefined();
    expect(manifest(second.worktree).overrides).toEqual({ "rimraf@^2.0.0": "2.7.1" });
  });

  it.each([
    ["5.0.0", "has no fix in its major version"],
    ["6.7.0", "still vulnerable after an override"]
  ])("reports a copy stuck at %s", async (version, message) => {
    const { problem } = await upgradeOnce(exec(() => ({ "node_modules/a/node_modules/qs": version })));
    expect(problem).toContain(message);
  });

  it("says when there is nothing to change", async () => {
    const transitive = { ...item, name: "minimist", direct: false };
    const { problem } = await upgradeOnce(exec(() => ({ "node_modules/minimist": "6.15.0" })), transitive);
    expect(problem).toContain("nothing to change");
  });

  it("checks an outdated package really got the version", async () => {
    const { problem } = await upgradeOnce(exec(() => ({ "node_modules/qs": "6.9.0" })), { ...item, advisories: [] });
    expect(problem).toBe("npm did not install qs 6.15.0");
  });

  it("only installs for the wording item", async () => {
    const { problem, r, worktree } = await upgradeOnce(exec(), { ...item, kind: "wording" });
    expect(problem).toBeUndefined();
    expect(installs).toBe(1);
    expect(await r.subjects(worktree)).toEqual([]);
    expect(await r.commitAll(worktree, "nothing")).toBe(false);
  });

  it("reuses a branch whose worktree is gone, and drops uncommitted changes", async () => {
    const npm = exec();
    const { worktree, r } = await upgradeOnce(npm);
    writeFileSync(join(worktree, "package.json"), "{}");
    writeFileSync(join(worktree, "junk.js"), "");
    await r.discard(worktree);
    expect(existsSync(join(worktree, "junk.js"))).toBe(false);
    expect(manifest(worktree).dependencies).toEqual({ qs: "~6.15.0" });
    rmSync(worktree, { recursive: true, force: true });
    const again = await upgradeOnce(npm);
    expect(await again.r.subjects(again.worktree)).toHaveLength(1);
  });

  it("follows a moved base until the branch has commits, and never blames it for the move", async () => {
    const r = repo(exec());
    const move = (file: string) => {
      writeFileSync(join(repoDir, file), "merged elsewhere");
      git(repoDir, "add", "-A");
      git(repoDir, "commit", "-q", "-m", file);
    };
    const worktree = await r.prepare(item);
    move("first.js");
    await r.prepare(item);
    expect(existsSync(join(worktree, "first.js"))).toBe(true);

    await upgradeOnce(exec());
    move("second.js");
    await r.prepare(item);
    expect(existsSync(join(worktree, "second.js"))).toBe(false);
    const diff = await r.diff(worktree);
    expect(diff).toContain("6.15.0");
    expect(diff).not.toContain("second.js");
  });

  it("clears the lock a killed git left", async () => {
    const r = repo(exec());
    const worktree = await r.prepare(item);
    const lock = git(worktree, "rev-parse", "--git-path", "index.lock").trim();
    writeFileSync(lock, "");
    await r.prepare(item);
    expect(existsSync(lock)).toBe(false);
  });

  it("releases node_modules from a finished worktree and refuses paths outside worktrees", async () => {
    const r = repo(exec());
    const worktree = await r.prepare(item);
    mkdirSync(join(worktree, "node_modules", "qs"), { recursive: true });
    writeFileSync(join(worktree, "node_modules", "qs", "index.js"), "");
    await r.release?.(worktree);
    expect(existsSync(join(worktree, "node_modules"))).toBe(false);
    expect(() => r.release?.(repoDir)).toThrow("refusing to clean");
  });

  it("refuses other branches and other folders", async () => {
    const r = repo(exec());
    await expect(r.prepare({ id: "x", branch: "baseline" })).rejects.toThrow("not a night-shift branch");
    await expect(r.discard(repoDir)).rejects.toThrow("refusing to discard");
    await r.prepare(item);
    await expect(r.prepare({ id: item.id, branch: "nightshift/other" })).rejects.toThrow("is on nightshift/qs-6.15.0");
  });
});
