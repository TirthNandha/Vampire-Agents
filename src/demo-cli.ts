// Thin entry point of the keyless demo.
import { readWorld, runDemo } from "./demo.js";

const [dir, argument] = process.argv.slice(2);
if (!dir || !argument) {
  console.error("usage: demo-cli <folder> <step ms | --pulls>");
  process.exitCode = 2;
} else if (argument === "--pulls") {
  console.log(JSON.stringify(readWorld(dir).pulls));
} else {
  const states = await runDemo({ dir, stepMs: Number(argument) });
  console.log(states.map((state) => `${state.name}: ${state.status}`).join("\n"));
  process.exitCode = states.every((state) => state.status === "ready") ? 0 : 1;
}
