// Stands in for the Tirion CLI in tests. The prompt on stdin picks the behaviour.
/* global setInterval */
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

const args = process.argv.slice(2);
const resultFile = args[args.indexOf("--result-file") + 1];
const prompt = readFileSync(0, "utf8");

function finish(result, code) {
  writeFileSync(resultFile, JSON.stringify(result));
  process.exit(code);
}

if (prompt === "hang") {
  setInterval(() => {}, 1000);
} else if (prompt === "drop") {
  process.exit(75);
} else if (prompt === "ask") {
  const error = "non-interactive prompt requested permission; use --prompt-permission-mode allow-and-record";
  finish({ outcome: { status: "failed" }, exit_classification: "permission_fail", permissions: { denied: 2 }, error }, 1);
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
