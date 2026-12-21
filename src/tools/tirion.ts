import {
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
  createShellSubagentProfile,
  type SubagentSessionRecord,
  type SubagentSessionStatus
} from "@future-agi/omega-core";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Env } from "../config.js";
import { writeJsonAtomic } from "../state/atomic.js";

/** The stronger model, for fixes. The agents' cheaper model is in src/models.ts. */
export const FIXER_MODEL = "gemini-4-neon";

export interface TirionTask {
  /** The queue item this run belongs to; a restart uses it to find interrupted work. */
  itemId: string;
  prompt: string;
  mode: "ask" | "build";
}

export interface TirionRun {
  /** True only when Tirion exited 0 and reported the task completed. */
  ok: boolean;
  status: SubagentSessionStatus;
  exitCode: number;
  /** Exit 75: the provider connection dropped and a rerun is safe. */
  retryable: boolean;
  outcome: string | undefined;
  finalText: string;
  /** The model Tirion says it used. */
  model: string | undefined;
  /** Tirion's own estimate. Undefined when it wrote no result, for example after a timeout. */
  costUsd: number | undefined;
  denials: number;
  error: string | undefined;
}

export interface TirionRunnerOptions {
  /** Folder for session records, raw results and Tirion's home. It must not be committed. */
  stateDir: string;
  /** The crew's Tirion settings. They name the variable holding the Gemini key. */
  settingsFile: string;
  env: Env;
  timeoutSeconds: number;
  /** Extra time for Tirion to write its result after its own timeout, before it is killed. */
  graceSeconds?: number;
  /** Retries when Tirion exits 75 because the provider connection dropped. */
  connectionRetries?: number;
  retryBackoffMs?: number;
  command?: readonly [string, ...string[]];
  model?: string;
}

export interface TirionRunner {
  run(task: TirionTask, worktree: string): Promise<TirionRun>;
  /** Finds the runs a dead crew left open, once each, and returns their items. */
  sweep(): Promise<string[]>;
  /** Cancels every run in flight, so closing the crew does not leave Tirion working. */
  stop(reason: string): Promise<void>;
  dispose(): void;
}

interface ResultJson {
  session_id?: string;
  outcome?: { status?: string };
  exit_classification?: string;
  final_text?: string;
  effective_model?: string;
  tools?: { calls?: number };
  usage?: { session?: { estimated_usd_micros?: number } };
  permissions?: { denied?: number };
  error?: string;
}

/** A session in one of these states has not ended. */
const OPEN: ReadonlySet<SubagentSessionStatus> = new Set(["queued", "running", "cancel_requested"]);

/** Makes a folder only its owner can use. Tirion refuses a home that other accounts could replace. */
function privateDir(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

function readResult(file: string): ResultJson | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ResultJson;
  } catch {
    return undefined;
  }
}

/**
 * What a headless run asked a person for, from the session's own event log in Tirion's home, so a
 * run that stopped on an approval says which command it wanted instead of only that it asked.
 */
export function askedFor(home: string, sessionId: string | undefined): string | undefined {
  const workspaces = join(home, "workspaces");
  if (!sessionId || !existsSync(workspaces)) return undefined;
  for (const workspace of readdirSync(workspaces)) {
    const events = join(workspaces, workspace, "state", "sessions", sessionId, "events.jsonl");
    if (!existsSync(events)) continue;
    for (const line of readFileSync(events, "utf8").split("\n")) {
      if (!line.includes('"approval_requested"')) continue;
      try {
        const target = (JSON.parse(line) as { payload?: { permission?: { target?: unknown } } }).payload?.permission?.target;
        if (typeof target === "string") return target.length > 200 ? `${target.slice(0, 200)}...` : target;
      } catch {
        // A line cut off by a crash says nothing
      }
    }
  }
  return undefined;
}

function toRun(session: SubagentSessionRecord, result: ResultJson | undefined, home: string): TirionRun {
  const exitCode = session.result?.exitCode ?? -1;
  const outcome = result?.outcome?.status;
  const micros = result?.usage?.session?.estimated_usd_micros;
  const startupDrop =
    (result?.tools?.calls ?? 0) === 0 &&
    /\bbroken pipe\b|\bconnection reset\b|\beconnreset\b|\betimedout\b/i.test(result?.error ?? "");
  return {
    ok: session.status === "succeeded" && outcome === "completed",
    status: session.status,
    exitCode,
    retryable: exitCode === 75 || startupDrop,
    outcome,
    finalText: result?.final_text ?? "",
    model: result?.effective_model,
    costUsd: micros === undefined ? undefined : micros / 1_000_000,
    denials: result?.permissions?.denied ?? 0,
    error: result?.exit_classification === "permission_fail" ? permissionError(result, home) : (result?.error ?? session.error)
  };
}

function permissionError(result: ResultJson, home: string): string {
  const asked = askedFor(home, result.session_id);
  const why = asked ? `it asked to run \`${asked}\`` : (result.error ?? "no detail").split(";")[0];
  return `Tirion needed a permission that nobody grants at night (${why})`;
}

/** Runs Tirion headless and records every run as an Omega subagent session. */
export function createTirionRunner(options: TirionRunnerOptions): TirionRunner {
  const {
    env,
    timeoutSeconds,
    graceSeconds = 30,
    connectionRetries = 2,
    retryBackoffMs = 2000,
    command = ["tirion"],
    model = FIXER_MODEL
  } = options;
  const key = env["GEMINI_API_KEY"];
  if (!key) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  // Private: it holds Tirion's raw results, which may include unredacted output
  const stateDir = resolve(options.stateDir);
  // Ubuntu's default umask creates `runs/` group-writable (0775); strip go-w so Tirion accepts a home below it
  const parent = dirname(stateDir);
  if (existsSync(parent) && (statSync(parent).mode & 0o1000) === 0) {
    try {
      chmodSync(parent, statSync(parent).mode & ~0o022);
    } catch {
      // owned by another account; preflight reports it
    }
  }
  const results = join(stateDir, "tirion-results");
  // Tirion gets its own home, so the crew never depends on the user's personal settings
  const home = join(stateDir, "tirion-home");
  for (const dir of [stateDir, results, home, join(home, "config")]) privateDir(dir);
  const cargoRegistry = join(env["CARGO_HOME"] ?? join(homedir(), ".cargo"), "registry");
  let settingsText = readFileSync(options.settingsFile, "utf8");
  if (existsSync(cargoRegistry) && settingsText.includes("allow = [")) {
    settingsText = settingsText.replace("allow = [", `allow = ["Read(${cargoRegistry.replaceAll("\\", "/")}/**)", `);
  }
  writeFileSync(join(home, "config", "user-settings.toml"), settingsText);

  const store = new FileSubagentSessionStore(join(stateDir, "subagent-sessions.json"));
  const supervisor = new SubagentSupervisor({ store });
  const active = new Set<string>();
  // Sessions a dead crew left open that were already charged, so a second restart does not charge them again
  const sweptFile = join(stateDir, "swept-sessions.json");

  const runOnce = async (task: TirionTask, worktree: string): Promise<TirionRun> => {
    const resultFile = join(results, `${task.itemId.replaceAll(/[^\w.-]/g, "_")}-${randomUUID()}.json`);
    const [program, ...prefix] = command;
    const rustupHome = env["RUSTUP_HOME"] ?? join(homedir(), ".rustup");
    const cargoHome = env["CARGO_HOME"] ?? join(homedir(), ".cargo");
    const toolchainsDir = join(rustupHome, "toolchains");
    const rustBins = existsSync(toolchainsDir)
      ? readdirSync(toolchainsDir).map((tc) => join(toolchainsDir, tc, "bin")).filter((b) => existsSync(b))
      : [];
    const extraPath = [
      ...rustBins,
      ...(existsSync(join(cargoHome, "bin")) ? [join(cargoHome, "bin")] : []),
      ...(env["PATH"] ? [env["PATH"]] : [])
    ].join(":");
    const profile = createShellSubagentProfile({
      id: "tirion-fixer",
      name: "Tirion",
      command: program,
      // The prompt goes to stdin ("--prompt -"), so it never shows up in the process list
      args: [
        ...prefix,
        "--prompt", "-",
        "--format", "result-json",
        "--prompt-permission-mode", "fail-on-ask",
        "--mode", task.mode,
        "--access", "workspace",
        "--shell-sandbox", "required",
        "--allow-network",
        "--build-base-model", model,
        "--timeout", String(timeoutSeconds),
        "--result-file", resultFile
      ],
      // The SonarQube pair is for Tirion's read-only SonarQube tools; no other secret is passed
      env: {
        GEMINI_API_KEY: key,
        TIRION_HOME: home,
        // Tirion never reads the user's own home: no personal settings, caches or credentials
        HOME: home,
        ...(extraPath ? { PATH: extraPath } : {}),
        ...(existsSync(rustupHome) ? { RUSTUP_HOME: rustupHome } : {}),
        ...(existsSync(cargoHome) ? { CARGO_HOME: cargoHome } : {}),
        ...(env["SONAR_TOKEN"] ? { SONAR_TOKEN: env["SONAR_TOKEN"], SONAR_ORG: env["SONAR_ORG"] ?? "" } : {})
      },
      timeoutMs: (timeoutSeconds + graceSeconds) * 1000
    });
    // inheritEnv false: the GitHub token never reaches Tirion
    const sandbox = new LocalSandbox({ mode: "local", root: worktree, inheritEnv: false });
    const started = await supervisor.start({ task: task.prompt, profile, sandbox, metadata: { itemId: task.itemId } });
    active.add(started.id);
    try {
      const session = await supervisor.wait(started.id);
      return toRun(session, readResult(resultFile), home);
    } finally {
      active.delete(started.id);
    }
  };

  return {
    async run(task, worktree) {
      let knownCost: number | undefined;
      for (let attempt = 0; ; attempt += 1) {
        const current = await runOnce(task, worktree);
        if (current.costUsd !== undefined) knownCost = (knownCost ?? 0) + current.costUsd;
        if (!current.retryable || attempt >= connectionRetries) {
          return knownCost === undefined ? current : { ...current, costUsd: knownCost };
        }
        await new Promise((resolve) => setTimeout(resolve, retryBackoffMs * (attempt + 1)));
      }
    },

    async sweep() {
      // Only the crew holding the lock runs Tirion, and it sweeps before its first run, so a session
      // the store still shows as open was cut off with the crew that started it
      const swept = existsSync(sweptFile) ? (JSON.parse(readFileSync(sweptFile, "utf8")) as { ids: string[] }).ids : [];
      const cutOff = (await store.list()).filter(
        (record) => OPEN.has(record.status) && !active.has(record.id) && !swept.includes(record.id)
      );
      if (cutOff.length === 0) return [];
      writeJsonAtomic(sweptFile, { ids: [...swept, ...cutOff.map((record) => record.id)] });
      const items = cutOff.map((record) => record.metadata?.["itemId"]);
      return [...new Set(items.filter((itemId): itemId is string => typeof itemId === "string"))];
    },

    async stop(reason) {
      await Promise.all([...active].map((id) => supervisor.cancel(id, reason)));
    },

    dispose() {
      supervisor.dispose();
    }
  };
}
