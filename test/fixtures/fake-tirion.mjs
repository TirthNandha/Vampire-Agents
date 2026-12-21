// Stands in for the Tirion CLI in tests. The prompt on stdin picks the behaviour.
/* global setInterval */
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
const resultFile = args[args.indexOf("--result-file") + 1];
const prompt = Buffer.concat(await Array.fromAsync(process.stdin)).toString("utf8");

function finish(result, code) {
  writeFileSync(resultFile, JSON.stringify(result));
  process.exit(code);
}

if (prompt === "hang") {
  setInterval(() => {}, 1000);
} else if (prompt === "drop") {
  process.exit(75);
} else if (prompt === "drop-once") {
  const marker = join(process.env.TIRION_HOME, "dropped-once");
  if (!existsSync(marker)) {
    writeFileSync(marker, "1");
    process.exit(75);
  }
  finish({ outcome: { status: "completed" }, final_text: "recovered", usage: { session: { estimated_usd_micros: 12000 } } }, 0);
} else if (prompt === "broken-pipe-once") {
  const marker = join(process.env.TIRION_HOME, "pipe-once");
  if (!existsSync(marker)) {
    writeFileSync(marker, "1");
    finish({ outcome: { status: "failed" }, tools: { calls: 0 }, error: "Broken pipe (os error 32)" }, 1);
  }
  finish({ outcome: { status: "completed" }, final_text: "recovered from pipe", usage: { session: { estimated_usd_micros: 8000 } } }, 0);
} else if (prompt === "ask") {
  const error = "non-interactive prompt requested permission; use --prompt-permission-mode allow-and-record";
  finish({ outcome: { status: "failed" }, exit_classification: "permission_fail", permissions: { denied: 2 }, error }, 1);
} else if (prompt === "ask-logged") {
  // As real Tirion does: the session's events in its home name what it asked for
  const sessions = join(process.env.TIRION_HOME, "workspaces", "ws-1", "state", "sessions", "sess_1");
  mkdirSync(sessions, { recursive: true });
  const asked = { kind: "approval_requested", payload: { permission: { target: "mocha > /tmp/out.json; rm -f /tmp/out.json" } } };
  writeFileSync(join(sessions, "events.jsonl"), `{"kind":"turn_started"}\n{not json "approval_requested"\n${JSON.stringify(asked)}\n`);
  const error = "non-interactive prompt requested permission; use --prompt-permission-mode allow-and-record";
  finish({ session_id: "sess_1", outcome: { status: "failed" }, exit_classification: "permission_fail", permissions: { denied: 1 }, error }, 1);
} else if (prompt === "deny") {
  finish({ outcome: { status: "incomplete" }, permissions: { denied: 1 }, error: "approval refused" }, 1);
} else {
  const seen = {
    args,
    prompt,
    cwd: process.cwd(),
    home: process.env.TIRION_HOME,
    userHome: process.env.HOME,
    sonarOrg: process.env.SONAR_ORG,
    hasKey: Boolean(process.env.GEMINI_API_KEY),
    sawParentSecret: Boolean(process.env.PARENT_SECRET)
  };
  finish(
    {
      outcome: { status: "completed" },
      final_text: JSON.stringify(seen),
      effective_model: "gemini-4-neon",
      usage: { session: { estimated_usd_micros: 33225 } },
      permissions: { denied: 0 }
    },
    0
  );
}
