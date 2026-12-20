import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Queue } from "./queue.js";
import type { Night } from "./state/night.js";
import { readEvents, type LogEvent } from "./tools/log.js";
import { savedState } from "./workflows/night.js";

/** What had happened when the plug was pulled. */
export interface Snapshot {
  jsonlFile: string;
  events: number;
  finished: string[];
}

function readJson<T>(file: string): T | undefined {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined;
}

/** `stateDir` is runs/state for the main target and runs/state-<owner>__<name> for the others. */
export function takeSnapshot(runsDir: string, stateDir = join(runsDir, "state")): Snapshot {
  const night = readJson<Night & { finished: boolean }>(join(stateDir, "current-night.json"));
  if (!night || night.finished) throw new Error("no unfinished night: the crew ended before the kill");
  const jsonlFile = join(runsDir, night.date, "events.jsonl");
  const queue = readJson<Queue>(join(stateDir, `queue-${night.key}.json`));
  const finished = (queue?.items ?? [])
    .filter((item) => (savedState(stateDir, item.id)?.status ?? "running") !== "running")
    .map((item) => item.name);
  return { jsonlFile, events: readEvents(jsonlFile).length, finished };
}

/** The drill's three assertions, over the log lines written after the restart. */
export function checkDrill(
  snapshot: Pick<Snapshot, "finished">,
  after: readonly LogEvent[],
  pullRequests: readonly { headRefName: string; state: string }[]
): string[] {
  const problems: string[] = [];
  if (!after.some((event) => event.kind === "RESUME")) problems.push("no RESUME line");
  for (const pkg of snapshot.finished) {
    const about = after.filter((event) => event.item?.pkg === pkg);
    if (!about.some((event) => event.step === "skip")) problems.push(`${pkg}: finished, but no skip line`);
    if (about.some((event) => event.kind === "START")) problems.push(`${pkg}: finished, but run again`);
  }
  const branches = pullRequests
    .filter((pr) => pr.state !== "CLOSED" && pr.headRefName.startsWith("nightshift/"))
    .map((pr) => pr.headRefName);
  for (const branch of new Set(branches.filter((name, index) => branches.indexOf(name) !== index))) {
    problems.push(`duplicate pull requests for ${branch}`);
  }
  return problems;
}
