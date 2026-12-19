import { loadConfig } from "./config.js";
import { writeJsonAtomic } from "./state/atomic.js";
import { recordBaseline } from "./tools/baseline.js";

const { target, baselineFile } = loadConfig(process.env["NIGHTSHIFT_CONFIG"] || "nightshift.config.json", process.env);
const baseline = recordBaseline({
  dir: target.path,
  repo: target.repo,
  ...(target.tests ? { runner: target.tests } : {})
});
writeJsonAtomic(baselineFile as string, baseline);
console.log(
  `baseline: ${baseline.tests.passes} passing, ${baseline.tests.failures} failing, ` +
    `${baseline.audit.all.counts.total} vulnerable packages ` +
    `(${baseline.audit.production.counts.total} in production), Node ${baseline.node}`
);
