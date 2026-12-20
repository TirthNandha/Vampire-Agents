// Stands in for headless Tirion in the keyless demo.
// usage: node fake-tirion.mjs <step ms> <tirion options...>, with the task on stdin
import { Buffer } from "node:buffer";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const [stepMs, ...args] = process.argv.slice(2);
const option = (name) => args[args.indexOf(name) + 1];
const task = Buffer.concat(await Array.fromAsync(process.stdin)).toString("utf8");

await sleep(Number(stepMs));
let answer = "lib/app.js calls it.\nVERDICT: reachable";
if (option("--mode") === "build") {
  const [, name] = /Upgrade: (\S+)/.exec(task);
  mkdirSync("lib", { recursive: true });
  appendFileSync("lib/compat.js", `// adapts to ${name}\n`);
  answer = `Updated lib/compat.js for ${name}.`;
}
writeFileSync(
  option("--result-file"),
  JSON.stringify({
    outcome: { status: "completed" },
    final_text: answer,
    usage: { session: { estimated_usd_micros: 0 } },
    permissions: { denied: 0 }
  })
);
