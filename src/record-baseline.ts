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
console.log(
  baseline.ciFailingJobs === undefined
    ? `CI: no finished run with job results on ${baseline.revision.slice(0, 8)} (or gh is not logged in), ` +
        `so every failing check on a pull request counts. Run CI on ${target.baseBranch} and record the baseline again to ignore checks that already fail there.`
    : `CI on ${baseline.revision.slice(0, 8)}: ${baseline.ciFailingJobs.length === 0 ? "every check passes" : `already failing, not counted on PRs: ${baseline.ciFailingJobs.join(", ")}`}`
);
