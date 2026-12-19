import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_PACKAGES, readWorld, runDemo } from "../src/demo.js";

describe("keyless demo", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-demo-"));
    for (const name of ["OMEGA_HOME", "GIT_CONFIG_GLOBAL", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL"]) {
      vi.stubEnv(name, "");
    }
    vi.stubEnv("GIT_COMMITTER_NAME", "");
    vi.stubEnv("GIT_COMMITTER_EMAIL", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it("runs a whole night offline, fixing the upgrades that break, with one pull request each", async () => {
    const states = await runDemo({ dir, stepMs: 0, orphans: () => 0 });
    expect(states.map((state) => state.status)).toEqual(DEMO_PACKAGES.map(() => "ready"));
    expect(states.filter((state) => state.fixAttempts)).toHaveLength(4);
    const { pulls } = readWorld(dir);
    expect(new Set(pulls.map((pull) => pull.headRefName)).size).toBe(DEMO_PACKAGES.length);
    expect(pulls.every((pull) => !pull.isDraft)).toBe(true);

    // A second night finds everything done
    await runDemo({ dir, stepMs: 0, orphans: () => 0 });
    expect(readWorld(dir).pulls).toHaveLength(DEMO_PACKAGES.length);
    const [night] = readdirSync(join(dir, "runs")).filter((name) => name !== "state");
    const log = readFileSync(join(dir, "runs", night as string, "night-shift.log"), "utf8");
    expect(log).toContain("already ready");
    expect(log).toContain("night finished");
  }, 120_000);
});
