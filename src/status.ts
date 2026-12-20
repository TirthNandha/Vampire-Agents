import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SpendEntry } from "./budget.js";
import type { Queue } from "./queue.js";
import { isAlive, type Night } from "./state/night.js";
import { readEvents, type LogEvent } from "./tools/log.js";
import { savedState } from "./workflows/night.js";

/** No step of an item takes longer than this, CI and the gate included, so a quieter log is worth a look. */
const QUIET_MS = 30 * 60_000;

function readJson<T>(file: string): T | undefined {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
  } catch {
    return undefined;
  }
}

const minutes = (ms: number) => `${Math.max(0, Math.round(ms / 60_000))} min`;

function describeEvent(event: LogEvent): string {
  const about = event.item ? `${event.item.pkg} ${event.item.from} -> ${event.item.to} ` : "";
  return `${event.kind === "STEP" ? "" : `${event.kind} `}${about}${event.step ? `${event.step}: ` : ""}${event.message}`;
}

/**
 * What a night is doing, read only from what the crew saved. Nothing is changed and nothing is
 * asked, so it is safe to run at any time, also while the crew works.
 */
export function nightStatus(options: {
  runsDir: string;
  stateDir: string;
  repo?: string;
  configFile?: string;
  now?: number;
  alive?: (pid: number) => boolean;
}): string {
  const { runsDir, stateDir, repo, configFile, now = Date.now(), alive = isAlive } = options;
  const header = repo ? [`Project: ${repo}${configFile ? ` (${configFile})` : ""} · logs: ${runsDir}/`] : [];
  const startCmd = configFile && configFile !== "nightshift.config.json" ? `npm run night -- ${configFile}` : "npm run night";
  const night = readJson<Night & { finished: boolean }>(join(stateDir, "current-night.json"));
  if (!night) return [...header, `No night has started yet in ${stateDir}. Start one with: ${startCmd}`].join("\n");

  const lines: string[] = [...header];
  const pid = Number(readJson<number>(join(stateDir, "crew.lock")) ?? Number.NaN);
  const running = Number.isInteger(pid) && alive(pid);
  const state = night.finished ? "finished" : running ? `running (process ${pid})` : "stopped before it finished; the next start resumes it";
  lines.push(`Night ${night.date}: ${state}`);

  const queue = readJson<Queue>(join(stateDir, `queue-${night.key}.json`));
  if (queue) {
    const states = queue.items.map((item) => savedState(stateDir, item.id));
    const count = (status: string) => states.filter((s) => s?.status === status).length;
    const finished = states.filter((s) => s && s.status !== "running").length;
    lines.push(
      `Items: ${finished} of ${queue.items.length} finished (${count("ready")} ready, ${count("needs_human")} need you, ${count("parked")} parked)`
    );
    const current = states.find((s) => s?.status === "running");
    if (current) {
      const done = current.done?.length ? `, done: ${current.done.join(", ")}` : "";
      lines.push(`Now: ${current.name} ${current.from} -> ${current.to}${done}`);
    }
  } else {
    lines.push("Items: the Scout is still building the queue");
  }

  const entries = readJson<{ entries: SpendEntry[] }>(join(stateDir, `budget-${night.date}.json`))?.entries ?? [];
  const spent = entries.reduce((sum, entry) => sum + entry.usd, 0);
  lines.push(`Spent today: $${spent.toFixed(2)} over ${entries.filter((e) => e.source === "tirion").length} Tirion runs`);

  const events = readEvents(join(runsDir, night.date, "events.jsonl"));
  const last = events.at(-1);
  if (last) {
    const quiet = now - Date.parse(last.at);
    lines.push(`Last log line, ${minutes(quiet)} ago: ${describeEvent(last).slice(0, 200)}`);
    if (!night.finished && running && quiet > QUIET_MS) {
      lines.push(`Warning: nothing logged for ${minutes(quiet)}; look at ${join(runsDir, night.date, "night-shift.log")}`);
    }
  }
  const restarts = events.filter((event) => event.kind === "RESUME").length;
  if (restarts > 0) lines.push(`Restarts survived: ${restarts}`);
  if (night.finished) lines.push(`Report: ${join(runsDir, night.date, "morning-report.html")}`);
  return lines.join("\n");
}
