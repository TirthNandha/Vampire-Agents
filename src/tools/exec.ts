import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import type { Env } from "../config.js";

const CREW_BIN = fileURLToPath(new URL("../../node_modules/.bin", import.meta.url));

export interface RunResult {
  stdout: string;
  stderr: string;
  /** Null when the command could not start or was killed. */
  status: number | null;
  timedOut: boolean;
}

export interface RunOptions {
  cwd: string;
  timeoutMs?: number;
  /** Added to the cleaned environment. This is the only way a secret reaches a command. */
  env?: Record<string, string>;
  /** Told the process group of the command once it has started. */
  onStart?: (pid: number) => void;
}

export type Run = (command: string, args: readonly string[], options: RunOptions) => Promise<RunResult>;

export class CommandError extends Error {
  override name = "CommandError";
}

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|WEBHOOK_URL)$/;

/** The environment without secrets: the target's code and its dependencies run with this. */
export function cleanEnv(env: Env): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => !SECRET_NAME.test(entry[0]) && entry[1] !== undefined)
  );
}

/** Runs one command with a time limit. A timeout kills the whole process group. */
export const run: Run = (command, args, { cwd, timeoutMs = 120_000, env = {}, onStart }) =>
  new Promise((resolve) => {
    const merged = { ...cleanEnv(process.env), ...env };
    if (existsSync(CREW_BIN) && !(merged["PATH"] ?? "").split(delimiter).includes(CREW_BIN)) {
      merged["PATH"] = merged["PATH"] ? `${CREW_BIN}${delimiter}${merged["PATH"]}` : CREW_BIN;
    }
    const child = spawn(command, args, {
      cwd,
      env: merged,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true
    });
    if (child.pid !== undefined) onStart?.(child.pid);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;
    let settled = false;
    const stopGroup = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // already gone
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stopGroup();
    }, timeoutMs);
    const settle = (status: number | null, error = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopGroup();
      resolve({
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8") || error,
        status,
        timedOut
      });
    };
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) => settle(null, error.message));
    // Kill lingering grandchildren in the process group so open stdio pipes cannot hang close
    child.on("exit", () => stopGroup());
    child.on("close", (status) => settle(status));
  });

/** Describes a failed command in one line. */
export function failure(command: string, args: readonly string[], result: RunResult): CommandError {
  const why = result.timedOut ? "timed out" : `exited ${result.status}`;
  // npm ends every error with where its debug log is, which says nothing about the error
  const detail = result.stderr
    .trim()
    .split("\n")
    .filter((line) => !/complete log of this run|\/_logs\/\S+\.log/.test(line))
    .slice(-3)
    .join(" ");
  return new CommandError(`${command} ${args.join(" ")} ${why}: ${detail}`);
}

/** Runs a command and returns its stdout, throwing unless it exited 0. */
export async function mustRun(
  exec: Run,
  command: string,
  args: readonly string[],
  options: RunOptions
): Promise<string> {
  const result = await exec(command, args, options);
  if (result.status !== 0) {
    throw failure(command, args, result);
  }
  return result.stdout;
}

export interface RetryOptions {
  attempts?: number;
  backoffMs?: number;
}

/** For network calls: tries again after a failure, waiting longer each time. */
export async function retry<T>(work: () => Promise<T>, { attempts = 3, backoffMs = 2000 }: RetryOptions = {}): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, backoffMs * attempt));
    }
  }
}
