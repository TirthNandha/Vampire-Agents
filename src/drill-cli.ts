// Thin entry point for scripts/pull-the-plug.sh.
import { readFileSync } from "node:fs";
import { checkDrill, takeSnapshot, type Snapshot } from "./drill.js";
import { readEvents } from "./tools/log.js";

// usage: drill-cli snapshot <runs folder> [state folder] | drill-cli check <snapshot file> <pulls file>
const [command, snapshotFile, pullsFile] = process.argv.slice(2);

if (command === "snapshot") {
  const runsDir = snapshotFile ?? "runs";
  console.log(JSON.stringify(pullsFile ? takeSnapshot(runsDir, pullsFile) : takeSnapshot(runsDir)));
} else {
  const snapshot = JSON.parse(readFileSync(snapshotFile as string, "utf8")) as Snapshot;
  const after = readEvents(snapshot.jsonlFile).slice(snapshot.events);
  const problems = checkDrill(snapshot, after, JSON.parse(readFileSync(pullsFile as string, "utf8")));
  console.log(
    `${problems.length === 0 ? "PASS" : "FAIL"}: ${snapshot.finished.length} item(s) finished before the kill` +
      (problems.length > 0 ? `; ${problems.join("; ")}` : "")
  );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
