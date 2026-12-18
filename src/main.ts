import { run } from "./cli.js";

process.exitCode = run("nightshift.config.json", process.env, console);
