import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanEnv, CommandError, failure, mustRun, retry, run } from "../../src/tools/exec.js";

const node = (script: string, timeoutMs?: number) =>
  run(process.execPath, ["-e", script], { cwd: ".", ...(timeoutMs === undefined ? {} : { timeoutMs }) });

describe("run", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns output and exit status", async () => {
    const result = await node("process.stdout.write('hi'); process.stderr.write('no'); process.exit(3)");
    expect(result).toEqual({ stdout: "hi", stderr: "no", status: 3, timedOut: false });
  });

  it("keeps secrets from the command unless they are passed in", async () => {
    vi.stubEnv("SONAR_TOKEN", "hidden");
    const script = "process.stdout.write(`${process.env.SONAR_TOKEN} ${process.env.GH_TOKEN}`)";
    const result = await run(process.execPath, ["-e", script], { cwd: ".", env: { GH_TOKEN: "given" } });
    expect(result.stdout).toBe("undefined given");
  });

  it("kills a command and its children after the time limit", async () => {
    const script = "require('child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {stdio: 'inherit'})";
    const result = await node(`${script}; setInterval(()=>{},1000)`, 500);
    expect(result).toMatchObject({ timedOut: true, status: null });
  });

  it("cleans up lingering grandchildren when the main command finishes, without hanging on open pipes", async () => {
    const script =
      "const child = require('child_process').spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {stdio: 'inherit'});" +
      "process.stdout.write(String(child.pid)); process.exit(0)";
    const result = await node(script, 5000);
    expect(result.timedOut).toBe(false);
    expect(result.status).toBe(0);
    const grandchildPid = Number(result.stdout);
    expect(grandchildPid).toBeGreaterThan(1);
    await vi.waitFor(() => {
      expect(() => process.kill(grandchildPid, 0)).toThrow();
    });
  });

  it("reports a command that cannot start", async () => {
    const result = await run("no-such-command-here", [], { cwd: "." });
    expect(result.status).toBeNull();
    expect(result.stderr).toContain("ENOENT");
  });
});

describe("cleanEnv", () => {
  it("drops secrets and unset values", () => {
    expect(cleanEnv({ PATH: "/bin", GEMINI_API_KEY: "k", GH_TOKEN: "t", EMPTY: undefined })).toEqual({ PATH: "/bin" });
  });
});

describe("mustRun", () => {
  it("returns stdout on success", async () => {
    await expect(mustRun(run, process.execPath, ["-p", "1"], { cwd: "." })).resolves.toBe("1\n");
  });

  it("throws with the exit status and the end of stderr", async () => {
    const script = "console.error('boom'); process.exit(2)";
    await expect(mustRun(run, process.execPath, ["-e", script], { cwd: "." })).rejects.toThrow("exited 2: boom");
  });

  it("leaves out npm's pointer to its debug log", () => {
    const stderr = "npm ERR! Unable to resolve reference $qs\nnpm ERR! A complete log of this run can be found in:\nnpm ERR!     /home/u/.npm/_logs/2026-debug-0.log\n";
    expect(failure("npm", ["install"], { stdout: "", stderr, status: 1, timedOut: false }).message).toBe(
      "npm install exited 1: npm ERR! Unable to resolve reference $qs"
    );
  });

  it("says when a command timed out", async () => {
    const hang = mustRun(run, process.execPath, ["-e", "setInterval(()=>{},1000)"], { cwd: ".", timeoutMs: 200 });
    await expect(hang).rejects.toThrow("timed out");
  });
});

describe("retry", () => {
  it("tries again until it works", async () => {
    let calls = 0;
    const work = async () => {
      calls += 1;
      if (calls < 3) throw new CommandError("flaky");
      return calls;
    };
    await expect(retry(work, { backoffMs: 1 })).resolves.toBe(3);
  });

  it("gives up after the last attempt", async () => {
    let calls = 0;
    const work = async () => {
      calls += 1;
      throw new CommandError("down");
    };
    await expect(retry(work, { attempts: 2, backoffMs: 1 })).rejects.toThrow("down");
    expect(calls).toBe(2);
  });
});
