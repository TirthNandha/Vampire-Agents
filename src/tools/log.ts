import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "../config.js";

export type LogKind = "START" | "STEP" | "RETRY" | "PARK" | "RESUME" | "BUDGET-STOP" | "END";

export interface LogItem {
  index: number;
  total: number;
  pkg: string;
  from: string;
  to: string;
}

export interface LogEntry {
  kind: LogKind;
  message: string;
  item?: LogItem;
  step?: string;
}

export interface LogEvent extends LogEntry {
  at: string;
}

export interface RunLog {
  textFile: string;
  jsonlFile: string;
  write(entry: LogEntry): LogEvent;
}

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASSWORD|WEBHOOK_URL)$/;

const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /github_pat_\w{20,}/g,
  /AIza[\w-]{30,}/g,
  /sq[apu]_[a-f0-9]{40}/g,
  /https:\/\/discord(?:app)?\.com\/api\/webhooks\/\S+/g
];

const REDACTED = "[redacted]";

/** Values of the environment variables that hold secrets. */
export function secretsFrom(env: Env): string[] {
  return Object.entries(env)
    .filter(([name, value]) => SECRET_NAME.test(name) && value !== undefined && value.length >= 8)
    .map(([, value]) => value as string);
}

/** Removes known secret values and anything shaped like a token. */
export function redact(text: string, secrets: readonly string[] = []): string {
  const withoutValues = secrets.reduce((result, secret) => result.replaceAll(secret, REDACTED), text);
  return SECRET_PATTERNS.reduce((result, pattern) => result.replaceAll(pattern, REDACTED), withoutValues);
}

/** ISO 8601 in local time with its offset, such as 2026-12-21T23:14:05+05:30. */
export function timestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  const zone = `${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${day}T${time}${sign}${zone}`;
}

function describeItem({ index, total, pkg, from, to }: LogItem): string {
  const width = Math.max(2, String(total).length);
  const number = (value: number) => String(value).padStart(width, "0");
  return `item ${number(index)}/${number(total)}  ${pkg} ${from} -> ${to}`;
}

/** One human-readable line per event, in the format of docs/PLAN.md Step 4. */
export function formatLine(event: LogEvent): string {
  const parts = [event.at];
  if (event.kind !== "STEP") parts.push(event.kind.padEnd(8));
  if (event.item) parts.push(describeItem(event.item));
  if (event.step) parts.push(event.step.padEnd(8));
  parts.push(event.message);
  return parts.join("  ");
}

/** True when a crash left the file's last line unfinished. */
function endsMidLine(file: string): boolean {
  if (!existsSync(file)) return false;
  const handle = openSync(file, "r");
  try {
    const { size } = fstatSync(handle);
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    readSync(handle, last, 0, 1, size - 1);
    return last.toString() !== "\n";
  } finally {
    closeSync(handle);
  }
}

/**
 * Opens the log of one night in runs/<night>/. `night` is the date the night started, so a run
 * that passes midnight, or resumes after a crash, keeps writing to the same files.
 */
export function createRunLog(options: {
  runsDir: string;
  night: string;
  env?: Env;
  now?: () => Date;
}): RunLog {
  const { runsDir, night, env = {}, now = () => new Date() } = options;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) {
    throw new RangeError(`night must be a date such as 2026-12-21, not ${night}`);
  }
  const dir = join(runsDir, night);
  mkdirSync(dir, { recursive: true });
  const textFile = join(dir, "night-shift.log");
  const jsonlFile = join(dir, "events.jsonl");
  for (const file of [textFile, jsonlFile]) {
    if (endsMidLine(file)) appendFileSync(file, "\n");
  }
  const secrets = secretsFrom(env);
  // One event per line, so line breaks become spaces
  const clean = (text: string) =>
    redact(text, secrets)
      .split(/[\r\n]/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ");

  return {
    textFile,
    jsonlFile,
    write(entry) {
      const event: LogEvent = { at: timestamp(now()), ...entry, message: clean(entry.message) };
      if (entry.step !== undefined) event.step = clean(entry.step);
      appendFileSync(textFile, `${formatLine(event)}\n`);
      appendFileSync(jsonlFile, `${JSON.stringify(event)}\n`);
      return event;
    }
  };
}

/** Reads the JSONL events back, skipping a line a crash cut short. */
export function readEvents(jsonlFile: string): LogEvent[] {
  if (!existsSync(jsonlFile)) return [];
  return readFileSync(jsonlFile, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as LogEvent];
      } catch {
        return [];
      }
    });
}
