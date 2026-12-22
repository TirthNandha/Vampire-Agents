import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readEvents, type LogEvent, type LogItem } from "./tools/log.js";
import { STEPS, type ItemState, type Step } from "./workflows/item.js";

/** A night rebuilt from its committed run log, for a machine that does not hold the crew's state. */
export interface SavedNight {
  date: string;
  status: "finished" | "interrupted";
  queued: number;
  items: ItemState[];
  events: LogEvent[];
  totalUsd: number;
  /** The cap that night ran under, which may differ from today's config. */
  capUsd: number | undefined;
  tirionRuns: number;
}

function latestLoggedDate(runsDir: string): string | undefined {
  if (!existsSync(runsDir)) return undefined;
  return readdirSync(runsDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}$/.test(name) && existsSync(join(runsDir, name, "events.jsonl")))
    .sort((a, b) => a.localeCompare(b))
    .at(-1);
}

function newItem({ pkg, from, to }: LogItem): ItemState {
  const id = `${pkg.replace(/^@/, "").replaceAll("/", "-")}-${to}`;
  return { id, name: pkg, from, to, status: "running", done: [] };
}

function applyOutcome(state: ItemState, event: LogEvent): void {
  if (event.kind === "PARK") {
    // As in the night workflow: an item stopped from outside its steps keeps its open pull request
    state.status = !event.step && state.pr ? "needs_human" : "parked";
    state.reason = event.message.replace(/^parked: /, "");
    return;
  }
  const outcome = /^(ready|needs_human|parked): (.*)$/s.exec(event.message);
  if (!outcome) return;
  state.status = outcome[1] as ItemState["status"];
  state.reason = outcome[2] as string;
}

function applyStep(state: ItemState, step: string, message: string): void {
  if (step === "triage") state.triage = message;
  if (step === "upgrade") {
    const branch = /^nightshift\/(\S+)/.exec(message);
    if (branch) state.id = branch[1] as string;
  }
  const verdict = /^(?:PASS|FAIL)\b/.exec(message)?.[0];
  const summary = /\d{1,9}\/\d{1,9} passing.*/.exec(message)?.[0];
  if (verdict && summary) {
    state.tests = { ok: verdict === "PASS", newFailures: [], fixed: [], results: undefined, summary, detail: "" };
  }
  const attempts = /after (\d+) attempt/.exec(message);
  if (attempts) state.fixAttempts = Number(attempts[1]);
  const pr = /^PR #(\d+) (https:\/\/\S+)/.exec(message);
  if (pr) state.pr = { number: Number(pr[1]), url: pr[2] as string, isDraft: true };
  const gate = /^CI (success|failure)(?:, SonarQube (OK|ERROR))?/.exec(message);
  if (gate) {
    state.ci = gate[1] as "success" | "failure";
    if (gate[2]) state.gate = { status: gate[2] as "OK" | "ERROR", failed: [] };
  }
}

/** What the log says about each package. The last outcome of the day wins. */
function itemsFrom(events: readonly LogEvent[]): ItemState[] {
  const states = new Map<string, ItemState>();
  for (const event of events) {
    if (!event.item) continue;
    const state = states.get(event.item.pkg) ?? newItem(event.item);
    states.set(event.item.pkg, state);
    if (event.step) applyStep(state, event.step, event.message);
    if (event.kind === "PARK" || event.step === "item") applyOutcome(state, event);
    const step = STEPS.find((known) => known === event.step) as Step | undefined;
    if (step && !state.done?.includes(step)) state.done?.push(step);
  }
  for (const state of states.values()) {
    if (state.status !== "ready") continue;
    if (state.pr) state.pr.isDraft = false;
    if (!state.done?.includes("publish")) state.done?.push("publish");
  }
  return [...states.values()];
}

/** The spend line of the morning report, or the log's own total when there is no report. */
function spendFrom(reportFile: string, events: readonly LogEvent[]): Pick<SavedNight, "totalUsd" | "capUsd" | "tirionRuns"> {
  const report = existsSync(reportFile) ? readFileSync(reportFile, "utf8") : "";
  const line = /(\d{1,9}) Tirion runs?, \$(\d{1,9}\.\d{1,9}) of \$(\d{1,9}\.\d{1,9}) spent/.exec(report);
  if (line) return { tirionRuns: Number(line[1]), totalUsd: Number(line[2]), capUsd: Number(line[3]) };
  const end = events.findLast((event) => event.kind === "END" && event.message.startsWith("night finished"));
  const total = /\$(\d+\.\d+) spent/.exec(end?.message ?? "");
  return { tirionRuns: 0, totalUsd: total ? Number(total[1]) : 0, capUsd: undefined };
}

/** Rebuilds the latest logged night in `runsDir`, or undefined when nothing was logged. */
export function savedNight(runsDir: string): SavedNight | undefined {
  const date = latestLoggedDate(runsDir);
  if (!date) return undefined;
  const events = readEvents(join(runsDir, date, "events.jsonl"));
  if (events.length === 0) return undefined;
  const items = itemsFrom(events);
  const last = events.at(-1) as LogEvent;
  return {
    date,
    status: last.kind === "END" && last.message.startsWith("night finished") ? "finished" : "interrupted",
    queued: Math.max(items.length, ...events.map((event) => event.item?.total ?? 0)),
    items,
    events,
    ...spendFrom(join(runsDir, date, "morning-report.md"), events)
  };
}
