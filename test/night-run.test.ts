import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NightshiftConfig } from "../src/config.js";
import { openParents, preflight, type PreflightOptions } from "../src/preflight.js";
import type { Run } from "../src/tools/exec.js";

let dir: string;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "nightshift-night-run-")));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

describe("preflight", () => {
  const env = { GEMINI_API_KEY: "g", GITHUB_TOKEN: "h", SONAR_TOKEN: "s", SONAR_ORG: "o" };
  const options = (over: Partial<PreflightOptions> = {}): PreflightOptions => {
    const target = join(dir, "target");
    mkdirSync(join(target, ".github", "workflows"), { recursive: true });
    writeFileSync(join(target, ".github", "workflows", "ci.yml"), "x");
    writeFileSync(join(dir, "baseline.json"), '{"revision":"abc"}');
    const exec: Run = async (command, args) => ({
      stdout: command === "tirion" ? "tirion 1\n" : command === "npm" ? "10.9.0\n" : args[0] === "rev-parse" ? "abc\n" : "",
      stderr: "",
      status: 0,
      timedOut: false
    });
    return {
      config: {
        target: { repo: "o/r", path: target, baseBranch: "main", sonarProjectKey: "o_r" },
        baselineFile: join(dir, "baseline.json")
      } as NightshiftConfig,
      env,
      exec,
      stateDir: join(dir, "state"),
      get: async () => 200,
      nodeVersion: "v22.24.0",
      omegaHome: join(dir, "omega"),
      freeBytes: () => 10 * 1024 ** 3,
      ...over
    };
  };

  it("passes a ready machine and rejects a read-only GitHub token", async () => {
    const checks = await preflight(options());
    expect(checks.filter((check) => !check.ok)).toEqual([]);
    expect(checks).toHaveLength(14);

    const readOnly = await preflight(
      options({
        exec: async (command, args) => ({
          stdout:
            command === "tirion"
              ? "tirion 1\n"
              : command === "npm"
                ? "10.9.0\n"
                : args[0] === "rev-parse"
                  ? "abc\n"
                  : args[0] === "api"
                    ? "false\n"
                    : "",
          stderr: "",
          status: 0,
          timedOut: false
        })
      })
    );
    expect(readOnly.find((c) => c.name === "GitHub")).toMatchObject({
      ok: false,
      detail: expect.stringContaining("read-only access")
    });
  });

  it("names everything that is not ready", async () => {
    const base = options();
    rmSync(join(base.config.target.path, ".github"), { recursive: true });
    const open = join(dir, "open");
    mkdirSync(open, { mode: 0o777 });
    chmodSync(open, 0o777);
    const checks = await preflight({
      ...base,
      stateDir: join(open, "state"),
      env: { TIRION_SANDBOX: "1" },
      exec: async (_command, args) => ({
        stdout: args[0] === "status" ? " M a" : args[0] === "rev-parse" ? "moved" : "",
        stderr: "",
        status: args[0] === "repo" ? 1 : 0,
        timedOut: false
      }),
      get: async () => 401,
      nodeVersion: "v20.0.0",
      freeBytes: () => 1
    });
    expect(checks.filter((check) => !check.ok).map((check) => check.name)).toEqual([
      "Node",
      "Normal terminal",
      "Keys",
      "npm",
      "Private state",
      "Disk space",
      "Target clone",
      "Target CI",
      "Baseline",
      "GitHub",
      "Gemini",
      "SonarQube"
    ]);
  });

  it("uses the real disk and the default Omega home", async () => {
    vi.stubEnv("HOME", dir);
    // Commands stay faked: this test is about the real disk and Omega home only
    const rest: PreflightOptions = { ...options() };
    delete rest.omegaHome;
    delete rest.freeBytes;
    const checks = await preflight(rest);
    expect(checks.find((check) => check.name === "Omega home")?.ok).toBe(true);
    expect(checks.find((check) => check.name === "Disk space")?.detail).toMatch(/free/);
  });

  it("names each folder others may write to, but not one with the sticky bit", () => {
    const modes: Record<string, number> = { "/": 0o755, "/tmp": 0o1777, "/tmp/a": 0o775, "/tmp/a/b": 0o700 };
    const modeOf = (path: string) => modes[path] ?? 0o755;
    expect(openParents("/tmp/a/b/state", modeOf)).toEqual(["/tmp/a"]);
    expect(openParents("/tmp/a/b/state", () => 0o777)).toEqual(["/tmp/a/b", "/tmp/a", "/tmp", "/"]);
    expect(openParents(dir)).toEqual([]);
  });
});

describe("scripts/night.sh", () => {
  const script = fileURLToPath(new URL("../scripts/night.sh", import.meta.url));

  /** A stand-in crew that exits with the codes given, one per start. */
  const night = (codes: number[], extra: Record<string, string> = {}, targets: string[] = ["a.json"]) => {
    writeFileSync(join(dir, "codes"), codes.join("\n"));
    writeFileSync(
      join(dir, "crew.sh"),
      `n=$(cat "${dir}/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${dir}/n"\n` +
        `echo "$NIGHTSHIFT_CONFIG" >> "${dir}/targets"\nexit $(sed -n "\${n}p" "${dir}/codes")\n`
    );
    const result = spawnSync("bash", [script, ...targets], {
      encoding: "utf8",
      env: {
        PATH: process.env["PATH"] ?? "",
        NIGHT_AWAKE: "1",
        BUILD_CMD: "true",
        PREFLIGHT_CMD: "true",
        CREW_CMD: `bash ${join(dir, "crew.sh")}`,
        RESTART_DELAY: "0",
        SUPERVISOR_LOG: join(dir, "log"),
        ...extra
      }
    });
    return { status: result.status, log: readFileSync(join(dir, "log"), "utf8") };
  };

  it("restarts after a crash and moves on to the next target", () => {
    const { status, log } = night([1, 137, 0, 0], {}, ["a.json", "b.json"]);
    expect(status).toBe(0);
    expect(log.match(/RESTART/g)).toHaveLength(2);
    expect(log).toContain("DONE b.json");
    expect(readFileSync(join(dir, "targets"), "utf8")).toBe("a.json\na.json\na.json\nb.json\n");
  });

  it("does not restart a crew a person stopped", () => {
    const { status, log } = night([143]);
    expect(status).toBe(143);
    expect(log).not.toContain("RESTART");
  });

  it("does not loop restarting a target that is already running elsewhere", () => {
    const locked = night([73, 0], {}, ["a.json", "b.json"]);
    expect(locked.status).toBe(0);
    expect(locked.log).toContain("ALREADY RUNNING a.json");
    expect(locked.log).not.toContain("RESTART");
    expect(locked.log).toContain("DONE b.json");
  });

  it("gives up after the restart cap", () => {
    const { status, log } = night([1, 1, 1], { MAX_RESTARTS: "2" });
    expect(status).toBe(1);
    expect(log).toContain("GAVE UP a.json after 2 restarts");
  });

  it.skipIf(spawnSync("sh", ["-c", "command -v caffeinate"]).status === 0)(
    "keeps a Linux machine awake with systemd-inhibit",
    () => {
      const bin = join(dir, "bin");
      mkdirSync(bin);
      const inhibit = join(bin, "systemd-inhibit");
      writeFileSync(inhibit, `#!/bin/bash\necho "$@" > "${dir}/inhibit"\nwhile [[ "$1" == --* ]]; do shift; done\nexec "$@"\n`);
      chmodSync(inhibit, 0o755);
      const { status, log } = night([0], { NIGHT_AWAKE: "", PATH: `${bin}:${process.env["PATH"] ?? ""}` });
      expect(status).toBe(0);
      expect(log).toContain("DONE a.json");
      expect(readFileSync(join(dir, "inhibit"), "utf8")).toContain("--what=idle:sleep");
    }
  );

  it("skips a target that fails preflight", () => {
    const { status, log } = night([0], { PREFLIGHT_CMD: "false" });
    expect(status).toBe(1);
    expect(log).toContain("SKIP a.json");
  });

  it("parses as bash", () => {
    expect(() => execFileSync("bash", ["-n", script])).not.toThrow();
  });
});
