import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { initTarget } from "../../src/init-target.js";
import type { QueueItem } from "../../src/queue.js";
import { scout } from "../../src/tools/audit.js";
import { parseAudit, recordBaseline } from "../../src/tools/baseline.js";
import { run, type Run } from "../../src/tools/exec.js";
import { createRepo, upgrade } from "../../src/tools/git.js";
import {
  groupPnpmAdvisories,
  installedPnpmCopies,
  isPnpm,
  minimumReleaseAge,
  outdatedByName,
  outdatedPackageName,
  releasedBefore,
  workspaceManifests,
  workspaceOverrides,
  writeWorkspaceOverrides
} from "../../src/tools/pnpm.js";

const PNPM_AUDIT = JSON.stringify({
  metadata: { vulnerabilities: { info: 0, low: 1, moderate: 0, high: 2, critical: 0 } },
  advisories: {
    "1": {
      module_name: "nanoid",
      severity: "moderate",
      title: "Predictable ID",
      url: "https://github.com/advisories/GHSA-1",
      vulnerable_versions: "<3.3.20",
      findings: [{ version: "3.3.16", paths: ["apps/desktop > postcss@8.5.23 > nanoid@3.3.16"] }]
    },
    "2": {
      module_name: "nanoid",
      severity: "high",
      title: "Collision",
      url: "https://github.com/advisories/GHSA-2",
      vulnerable_versions: "<3.3.20",
      findings: [{ version: "3.3.16", paths: ["apps/desktop > postcss@8.5.23 > nanoid@3.3.16"] }]
    }
  }
});

describe("pnpm workspace support", () => {
  let dir: string;
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "nightshift-pnpm-")));
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("GIT_AUTHOR_NAME", "t");
    vi.stubEnv("GIT_AUTHOR_EMAIL", "t@t");
    vi.stubEnv("GIT_COMMITTER_NAME", "t");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "t@t");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  const makeWorkspace = () => {
    const repo = join(dir, "nats-studio");
    mkdirSync(join(repo, "apps", "desktop"), { recursive: true });
    mkdirSync(join(repo, "packages", "bindings"), { recursive: true });
    mkdirSync(join(repo, ".github", "workflows"), { recursive: true });
    writeFileSync(join(repo, ".github", "workflows", "ci.yml"), "name: CI\n");
    writeFileSync(join(repo, "pnpm-workspace.yaml"), 'packages:\n  - "apps/*"\n  - "packages/*"\n');
    writeFileSync(
      join(repo, "pnpm-lock.yaml"),
      "lockfileVersion: '9.0'\npackages:\n  '@tanstack/react-query@5.101.2(react@18.3.1)':\n  nanoid@3.3.16:\n  zustand@5.0.14:\n"
    );
    writeFileSync(
      join(repo, "apps", "desktop", "package.json"),
      JSON.stringify({
        name: "desktop",
        dependencies: { "@tanstack/react-query": "^5.62.7", zustand: "^5.0.2" },
        devDependencies: { vitest: "^4.1.10" }
      })
    );
    writeFileSync(join(repo, "packages", "bindings", "package.json"), JSON.stringify({ name: "bindings" }));
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    execFileSync("git", ["remote", "add", "origin", "https://github.com/himanshu-systems/nats-studio.git"], { cwd: repo });
    execFileSync("git", ["add", "-A"], { cwd: repo });
    execFileSync("git", ["commit", "-qm", "init"], { cwd: repo });
    return repo;
  };

  it("detects pnpm workspaces, manifests, lockfile copies, and grouped advisories", () => {
    const repo = makeWorkspace();
    expect(isPnpm(repo)).toBe(true);
    expect(isPnpm(dir)).toBe(false);
    expect(workspaceManifests(repo)).toEqual(["apps/desktop/package.json", "packages/bindings/package.json"]);
    expect(installedPnpmCopies(repo, "@tanstack/react-query")).toEqual(["5.101.2"]);
    expect(installedPnpmCopies(repo, "nanoid")).toEqual(["3.3.16"]);
    expect(installedPnpmCopies(dir, "nanoid")).toEqual([]);

    const grouped = groupPnpmAdvisories(JSON.parse(PNPM_AUDIT).advisories);
    expect(grouped.get("nanoid")).toMatchObject({
      name: "nanoid",
      severity: "high",
      copies: [{ path: "nanoid@3.3.16", version: "3.3.16" }],
      chains: ["apps/desktop > postcss > nanoid"]
    });
    expect(parseAudit(PNPM_AUDIT)).toEqual({
      counts: { info: 0, low: 1, moderate: 0, high: 2, critical: 0, total: 3 },
      packages: { nanoid: "high" }
    });
  });

  it("initializes a pnpm workspace target with subfolder vitest cwd and records its baseline", async () => {
    const repo = makeWorkspace();
    const res = await initTarget({ targetDir: repo, crewDir: dir, sonarOrg: "org", exec: run });
    const cfg = loadConfig(res.configFile);
    expect(cfg.target.tests).toEqual({ runner: "vitest", args: [], cwd: "apps/desktop" });
    await expect(
      initTarget({ targetDir: repo, crewDir: dir, sonarOrg: "org", exec: run })
    ).rejects.toThrow("already exists");

    const baseline = recordBaseline({
      dir: repo,
      repo: cfg.target.repo,
      ...(cfg.target.tests ? { runner: cfg.target.tests } : {}),
      exec: (cmd, args, cwd) => {
        if (cmd === "git") return { stdout: "abc123\n", stderr: "", status: 0 };
        if (cmd === "node") return { stdout: "v22.22.1\n", stderr: "", status: 0 };
        if (cmd === "npx") {
          expect(cwd).toBe(join(repo, "apps/desktop"));
          return { stdout: '{"numTotalTests":178,"numPassedTests":178,"numFailedTests":0,"testResults":[]}', stderr: "", status: 0 };
        }
        return { stdout: args.includes("--prod") ? '{"metadata":{"vulnerabilities":{}},"advisories":{}}' : PNPM_AUDIT, stderr: "", status: 0 };
      }
    });
    expect(baseline.tests.passes).toBe(178);
    expect(baseline.audit.all.counts.total).toBe(3);
    expect(baseline.audit.production.counts.total).toBe(0);
  });

  it("scouts advisories and outdated packages in a pnpm workspace", async () => {
    const repo = makeWorkspace();
    mkdirSync(join(repo, "node_modules"), { recursive: true });
    const exec: Run = async (cmd, args) => {
      const line = `${cmd} ${args.join(" ")}`;
      if (line === "pnpm audit --json") return { stdout: PNPM_AUDIT, stderr: "", status: 1, timedOut: false };
      if (line === "pnpm audit --prod --json") return { stdout: '{"advisories":{},"metadata":{"vulnerabilities":{}}}', stderr: "", status: 0, timedOut: false };
      if (line === "pnpm outdated -r --format json") {
        return {
          stdout: JSON.stringify({
            zustand: { current: "5.0.14", dependencyType: "dependencies", dependentPackages: [{ name: "desktop" }] }
          }),
          stderr: "",
          status: 1,
          timedOut: false
        };
      }
      if (cmd === "npm" && args[0] === "view") {
        const out = args[1] === "nanoid" ? '["3.3.16","3.3.20"]' : '["5.0.14","5.1.0"]';
        return { stdout: out, stderr: "", status: 0, timedOut: false };
      }
      return { stdout: "", stderr: "", status: 0, timedOut: false };
    };
    const report = await scout({ dir: repo, exec });
    expect(report.packages.map((p) => ({ name: p.name, shipped: p.shipped, direct: p.direct }))).toEqual([
      { name: "nanoid", shipped: false, direct: false },
      { name: "zustand", shipped: true, direct: true }
    ]);
  });

  it("upgrades both direct workspace dependencies and transitive pnpm.overrides", async () => {
    const repoDir = makeWorkspace();
    const worktreesDir = join(dir, "worktrees");
    const fakeExec = (lockVersion: string): Run => async (cmd, args, opts) => {
      if (cmd === "git") return run(cmd, args, opts);
      writeFileSync(join(opts.cwd, "pnpm-lock.yaml"), `lockfileVersion: '9.0'\npackages:\n  zustand@${lockVersion}:\n  nanoid@${lockVersion}:\n`);
      return { stdout: "", stderr: "", status: 0, timedOut: false };
    };
    const r = createRepo({ repoDir, worktreesDir, baseRef: "main", exec: fakeExec("5.1.0") });
    const directItem: QueueItem = {
      id: "zustand-5.1.0",
      kind: "upgrade",
      name: "zustand",
      from: "5.0.14",
      to: "5.1.0",
      branch: "nightshift/zustand-5.1.0",
      shipped: true,
      direct: true,
      advisories: [],
      through: [],
      chains: [],
      copies: [{ path: "zustand@5.0.14", from: "5.0.14", to: "5.1.0" }]
    };
    const wt1 = await r.prepare(directItem);
    expect(await upgrade({ item: directItem, worktree: wt1, repo: r, exec: fakeExec("5.1.0") })).toBeUndefined();
    expect(JSON.parse(readFileSync(join(wt1, "apps/desktop/package.json"), "utf8")).dependencies.zustand).toBe("^5.1.0");

    // Two workspaces on different majors: each moves within its own, never across
    writeFileSync(join(repoDir, "packages", "bindings", "package.json"), JSON.stringify({ name: "bindings", devDependencies: { "@types/node": "20.17.22" } }));
    writeFileSync(join(repoDir, "apps", "desktop", "package.json"), JSON.stringify({ name: "desktop", devDependencies: { "@types/node": "22.13.10" } }));
    mkdirSync(join(repoDir, "packages", "old"), { recursive: true });
    writeFileSync(join(repoDir, "packages", "old", "package.json"), JSON.stringify({ name: "old", devDependencies: { "@types/node": "18.0.0" } }));
    execFileSync("git", ["add", "-A"], { cwd: repoDir });
    execFileSync("git", ["commit", "-qm", "types"], { cwd: repoDir });
    const typesItem: QueueItem = {
      ...directItem,
      id: "types-node-22.20.8",
      name: "@types/node",
      from: "20.17.22",
      to: "22.20.8",
      branch: "nightshift/types-node-22.20.8",
      copies: [
        { path: "@types/node@20.17.22", from: "20.17.22", to: "20.19.43" },
        { path: "@types/node@22.13.10", from: "22.13.10", to: "22.20.8" }
      ]
    };
    const typesExec: Run = async (cmd, args, opts) => {
      if (cmd === "git") return run(cmd, args, opts);
      writeFileSync(join(opts.cwd, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\npackages:\n  '@types/node@22.20.8':\n");
      return { stdout: "", stderr: "", status: 0, timedOut: false };
    };
    const r3 = createRepo({ repoDir, worktreesDir, baseRef: "main", exec: typesExec });
    const wt3 = await r3.prepare(typesItem);
    expect(await upgrade({ item: typesItem, worktree: wt3, repo: r3, exec: typesExec })).toBeUndefined();
    const devOf = (rel: string) => JSON.parse(readFileSync(join(wt3, rel), "utf8")).devDependencies["@types/node"];
    expect(devOf("packages/bindings/package.json")).toBe("20.19.43");
    expect(devOf("apps/desktop/package.json")).toBe("22.20.8");
    expect(devOf("packages/old/package.json")).toBe("18.0.0");

    // Transitive vulnerable package: creates root package.json with pnpm.overrides
    let installs = 0;
    const ovExec: Run = async (cmd, args, opts) => {
      if (cmd === "git") return run(cmd, args, opts);
      installs += 1;
      const ver = installs === 1 ? "3.3.16" : "3.3.20";
      writeFileSync(join(opts.cwd, "pnpm-lock.yaml"), `lockfileVersion: '9.0'\npackages:\n  nanoid@${ver}:\n`);
      return { stdout: "", stderr: "", status: 0, timedOut: false };
    };
    const r2 = createRepo({ repoDir, worktreesDir, baseRef: "main", exec: ovExec });
    const transItem: QueueItem = {
      id: "nanoid-3.3.20",
      kind: "upgrade",
      name: "nanoid",
      from: "3.3.16",
      to: "3.3.20",
      branch: "nightshift/nanoid-3.3.20",
      severity: "high",
      shipped: false,
      direct: false,
      advisories: [{ title: "t", url: "u", severity: "high", range: "<3.3.20" }],
      through: [],
      chains: [],
      copies: [{ path: "nanoid@3.3.16", from: "3.3.16", to: "3.3.20" }]
    };
    const wt2 = await r2.prepare(transItem);
    expect(await upgrade({ item: transItem, worktree: wt2, repo: r2, exec: ovExec })).toBeUndefined();
    expect(workspaceOverrides(wt2)).toEqual({ "nanoid@^3.0.0": "3.3.20" });
    expect(readFileSync(join(wt2, "pnpm-workspace.yaml"), "utf8")).toBe(
      'packages:\n  - "apps/*"\n  - "packages/*"\n\noverrides:\n  "nanoid@^3.0.0": "3.3.20"\n'
    );
  }, 15_000);

  it("edits the overrides map in pnpm-workspace.yaml and leaves the rest alone", () => {
    const file = join(dir, "pnpm-workspace.yaml");
    expect(workspaceOverrides(dir)).toEqual({});
    writeWorkspaceOverrides(dir, { a: "1" });
    expect(readFileSync(file, "utf8")).toBe('overrides:\n  "a": "1"\n');

    writeFileSync(file, "packages:\n  - x\n\noverrides: # pins\n  strip-ansi: 6.0.1\n  '@s/p@^1.0.0': \"1.2.0\"\n\nsaveExact: true\n");
    const current = workspaceOverrides(dir);
    expect(current).toEqual({ "strip-ansi": "6.0.1", "@s/p@^1.0.0": "1.2.0" });
    writeWorkspaceOverrides(dir, { ...current, "flatted@^3.0.0": "3.4.2" });
    expect(readFileSync(file, "utf8")).toBe(
      'packages:\n  - x\n\noverrides:\n  "strip-ansi": "6.0.1"\n  "@s/p@^1.0.0": "1.2.0"\n  "flatted@^3.0.0": "3.4.2"\n\nsaveExact: true\n'
    );
    expect(workspaceOverrides(dir)).toEqual({ "strip-ansi": "6.0.1", "@s/p@^1.0.0": "1.2.0", "flatted@^3.0.0": "3.4.2" });

    writeFileSync(file, "overrides:\n  # a: note\n  'npm:x': 1.0.0\n  b : 2.0.0\n");
    expect(workspaceOverrides(dir)).toEqual({ "npm:x": "1.0.0", b: "2.0.0" });

    writeFileSync(file, "overrides: {}\n");
    writeWorkspaceOverrides(dir, { a: "1" });
    expect(workspaceOverrides(dir)).toEqual({ a: "1" });
    writeFileSync(file, "overrides: { a: 1 }\n");
    expect(() => writeWorkspaceOverrides(dir, {})).toThrow("block-style");
  });

  it("reads package names from pnpm 9 and pnpm 11 outdated keys", async () => {
    expect(outdatedPackageName("react")).toBe("react");
    expect(outdatedPackageName("react@19.0.0")).toBe("react");
    expect(outdatedPackageName("react@19.0.0 (dev)")).toBe("react");
    expect(outdatedPackageName("@types/node")).toBe("@types/node");
    expect(outdatedPackageName("@types/node@22.13.10 (dev)")).toBe("@types/node");
    const grouped = outdatedByName({ "a@1.0.0": { v: 1 }, "a@1.0.0 (dev)": [{ v: 2 }], b: { v: 3 } });
    expect([...grouped]).toEqual([
      ["a", [{ v: 1 }, { v: 2 }]],
      ["b", [{ v: 3 }]]
    ]);

    const repo = makeWorkspace();
    mkdirSync(join(repo, "node_modules"), { recursive: true });
    const exec: Run = async (cmd, args) => {
      const line = `${cmd} ${args.join(" ")}`;
      const ok = (stdout: string) => ({ stdout, stderr: "", status: 0, timedOut: false });
      if (line.startsWith("pnpm audit")) return ok('{"advisories":{}}');
      if (line.startsWith("pnpm outdated")) {
        return ok(
          JSON.stringify({
            "zustand@5.0.14": { current: "5.0.14", dependencyType: "devDependencies" },
            "zustand@5.0.10 (dev)": { current: "5.0.10", dependencyType: "devDependencies" }
          })
        );
      }
      if (line === "npm view zustand versions --json") return ok('["5.0.10","5.0.14","5.1.0"]');
      return ok("");
    };
    const report = await scout({ dir: repo, exec });
    expect(report.packages).toHaveLength(1);
    expect(report.packages[0]).toMatchObject({
      name: "zustand",
      direct: true,
      shipped: false,
      copies: [
        { path: "zustand@5.0.14", version: "5.0.14" },
        { path: "zustand@5.0.10", version: "5.0.10" }
      ]
    });
  });

  it("reads minimumReleaseAge and keeps only releases older than it", async () => {
    expect(minimumReleaseAge(dir)).toBeUndefined();
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "minimumReleaseAge: 0\n");
    expect(minimumReleaseAge(dir)).toBeUndefined();
    const times = { "1.0.0": "2026-01-01T00:00:00Z", "1.0.1": "2026-12-20T00:00:00Z" };
    expect(releasedBefore(["1.0.0", "1.0.1", "1.0.2"], times, Date.parse("2026-12-15T00:00:00Z"))).toEqual(["1.0.0", "1.0.2"]);

    const repo = makeWorkspace();
    mkdirSync(join(repo, "node_modules"), { recursive: true });
    writeFileSync(join(repo, "pnpm-workspace.yaml"), 'packages:\n  - "apps/*"\nminimumReleaseAge: 10080\n');
    expect(minimumReleaseAge(repo)).toBe(10080);
    const fresh = new Date(Date.now() - 60_000).toISOString();
    const exec: Run = async (cmd, args) => {
      const line = `${cmd} ${args.join(" ")}`;
      const ok = (stdout: string) => ({ stdout, stderr: "", status: 0, timedOut: false });
      if (line === "pnpm audit --json") return ok(PNPM_AUDIT);
      if (line.startsWith("pnpm audit")) return ok('{"advisories":{}}');
      if (line.startsWith("pnpm outdated")) return ok("{}");
      if (line === "npm view nanoid versions --json") return ok('["3.3.16","3.3.20","3.3.21"]');
      if (line === "npm view nanoid time --json") return ok(JSON.stringify({ "3.3.20": "2026-01-01T00:00:00Z", "3.3.21": fresh }));
      return ok("");
    };
    const report = await scout({ dir: repo, exec });
    expect(report.packages[0]?.releases).toEqual(["3.3.16", "3.3.20"]);
  });
});
