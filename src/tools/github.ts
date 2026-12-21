import { stripVTControlCharacters } from "node:util";
import { mustRun, retry, type RetryOptions, type Run } from "./exec.js";

export interface PullRequest {
  number: number;
  url: string;
  isDraft: boolean;
}

export const LABELS = { ready: "night-shift:ready", needsHuman: "night-shift:needs-human" } as const;

export type CiStatus = "success" | "failure";

export class GitHubError extends Error {
  override name = "GitHubError";
}

export interface GitHub {
  /** Pushes a night-shift branch. Pushing the same commits twice is harmless. */
  push(worktree: string, branch: string): Promise<void>;
  /** The open or merged pull request for a branch. */
  findPullRequest(branch: string): Promise<PullRequest | undefined>;
  /** Opens a draft pull request unless the branch already has one. */
  ensureDraftPullRequest(input: { branch: string; title: string; body: string }): Promise<PullRequest>;
  markReady(pr: PullRequest): Promise<void>;
  setLabel(pr: PullRequest, label: (typeof LABELS)[keyof typeof LABELS]): Promise<void>;
  comment(pr: PullRequest, body: string): Promise<void>;
  /** Undefined while CI for the commit is missing or still running. */
  ciStatus(sha: string): Promise<CiStatus | undefined>;
  /** Names of the CI jobs that failed on `sha`; see failedJobNames for a run that failed before any job. */
  failedJobs?(sha: string): Promise<string[]>;
  /** Extracted error output from failed GitHub Actions runs on `sha`, for Tirion to fix. */
  ciFailureLogs?(sha: string): Promise<string>;
}

export interface WorkflowRun {
  databaseId: number;
  name: string;
  status: string;
  conclusion: string;
}

const PASSED: ReadonlySet<string> = new Set(["success", "skipped", "neutral"]);

/** Finished runs that did not pass. */
export const failedRuns = (runs: readonly WorkflowRun[]): WorkflowRun[] =>
  runs.filter((run) => run.status === "completed" && !PASSED.has(run.conclusion));

/** The failed jobs in `gh run view --json jobs` output; none for a run that failed before any job started. */
export function failedJobNames(jobsJson: string): string[] {
  const jobs = (JSON.parse(jobsJson) as { jobs?: { name: string; conclusion: string }[] }).jobs ?? [];
  return jobs.filter((job) => !PASSED.has(job.conclusion)).map((job) => job.name);
}

/**
 * The CI verdict for a pull request commit. CI that fails only in jobs that already fail on the base
 * branch (recorded in the baseline) counts as passing, and those jobs are returned so the PR and
 * the report say so. Any other failing job, or an unknown base, keeps the failure.
 */
export async function ciVerdict(
  github: Pick<GitHub, "ciStatus" | "failedJobs">,
  sha: string,
  knownFailures: readonly string[] = []
): Promise<{ ci: CiStatus | undefined; ignored: string[] }> {
  const ci = await github.ciStatus(sha);
  if (ci !== "failure" || knownFailures.length === 0 || !github.failedJobs) return { ci, ignored: [] };
  const failed = await github.failedJobs(sha);
  const excused = failed.length > 0 && failed.every((job) => knownFailures.includes(job));
  return excused ? { ci: "success", ignored: failed } : { ci, ignored: [] };
}

/** The PR comment that names the checks a ready PR did not have to pass. */
export const ignoredChecksComment = (ignored: readonly string[]): string =>
  `CI: these checks also fail on the base branch without this change, so they were not counted: ${ignored.join(", ")}. ` +
  "Jobs that depend on them may have been skipped; the crew ran the tests itself against the baseline.";

// `gh run view` converts ESC (0x1b) into the two literal ASCII chars `^[` when stdout is piped
const PIPED_VT = /\^\[(?:\[[0-9;?]*[ -/]*[@-~]|[@-_])/g;
const BUILD_NOISE = /^\s*(?:Compiling|Checking|Downloading|Downloaded)\s+\S+\s+v\d/;
const ERROR_SIGNAL = /\berror(?:\[[^\]]+\])?:|##\[error\]|\bFAIL(?:ED)?\b|AssertionError|ERR_/i;

/**
 * Condenses `gh run view --log-failed` output per failed job/step so multi-thousand-line logs keep
 * every job's actual compiler/linter/advisory errors instead of slicing only the head or tail.
 */
export function summarizeCiLog(raw: string, maxChars = 10_000): string {
  const cleaned = stripVTControlCharacters(raw).replaceAll(PIPED_VT, "");
  const byJob = new Map<string, string[]>();
  for (const rawLine of cleaned.split("\n")) {
    if (!rawLine.trim()) continue;
    const parts = rawLine.split("\t");
    const key = parts.length >= 3 ? `${parts[0]} / ${parts[1]}` : "CI output";
    const body = (parts.length >= 3 ? parts.slice(2).join("\t") : rawLine).replace(/^\d{4}-\d{2}-\d{2}T\S+\s*/, "");
    if (BUILD_NOISE.test(body)) continue;
    const list = byJob.get(key) ?? [];
    list.push(body);
    byJob.set(key, list);
  }
  const sections: string[] = [];
  for (const [job, lines] of byJob) {
    const keep = new Set<number>();
    lines.forEach((line, idx) => {
      if (ERROR_SIGNAL.test(line)) {
        for (let i = Math.max(0, idx - 2); i <= Math.min(lines.length - 1, idx + 12); i += 1) keep.add(i);
      }
    });
    for (let i = Math.max(0, lines.length - 30); i < lines.length; i += 1) keep.add(i);
    const picked = [...keep]
      .sort((a, b) => a - b)
      .map((i) => lines[i] as string);
    sections.push(`=== ${job} ===\n${picked.join("\n")}`);
  }
  return sections.join("\n\n").slice(0, maxChars);
}

/** GitHub through gh, with a token limited to the target repository. There is no way to merge. */
export function createGitHub(options: {
  repo: string;
  baseBranch: string;
  token: string | undefined;
  cwd: string;
  exec: Run;
  retries?: RetryOptions;
}): GitHub {
  const { repo, baseBranch, token, cwd, exec, retries } = options;
  if (!token) {
    throw new GitHubError("GITHUB_TOKEN is not set");
  }
  const env = { GH_TOKEN: token, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" };
  const gh = (args: readonly string[]) => mustRun(exec, "gh", args, { cwd, env });
  const ghRetried = (args: readonly string[]) => retry(() => gh(args), retries);

  const findPullRequest = async (branch: string) => {
    const out = await ghRetried([
      "pr", "list", "--repo", repo, "--head", branch, "--base", baseBranch,
      "--state", "all", "--json", "number,url,isDraft,state"
    ]);
    const found = (JSON.parse(out) as (PullRequest & { state: string })[]).find((pr) => pr.state !== "CLOSED");
    return found && { number: found.number, url: found.url, isDraft: found.isDraft };
  };

  return {
    findPullRequest,

    async push(worktree, branch) {
      if (!branch.startsWith("nightshift/") || branch === baseBranch) {
        throw new GitHubError(`refusing to push ${branch}: only night-shift branches are pushed`);
      }
      // No hooks: code run by the tests must not get to see the token
      const args = [
        "-c", "core.hooksPath=/dev/null",
        "-c", "credential.helper=",
        "-c", "credential.helper=!gh auth git-credential",
        "push", `https://github.com/${repo}.git`, `refs/heads/${branch}:refs/heads/${branch}`
      ];
      await retry(() => mustRun(exec, "git", args, { cwd: worktree, env }), retries);
    },

    async ensureDraftPullRequest({ branch, title, body }) {
      // Looked up again on every attempt: a create that failed halfway may have succeeded
      return retry(async () => {
        const existing = await findPullRequest(branch);
        if (existing) return existing;
        await gh(["pr", "create", "--repo", repo, "--draft", "--base", baseBranch, "--head", branch, "--title", title, "--body", body]);
        const created = await findPullRequest(branch);
        if (!created) throw new GitHubError(`created a pull request for ${branch} but cannot find it`);
        return created;
      }, retries);
    },

    async markReady(pr) {
      if (!pr.isDraft) return;
      await ghRetried(["pr", "ready", String(pr.number), "--repo", repo]);
    },

    async setLabel(pr, label) {
      const other = label === LABELS.ready ? LABELS.needsHuman : LABELS.ready;
      await ghRetried(["label", "create", label, "--repo", repo, "--force"]);
      const edit = ["pr", "edit", String(pr.number), "--repo", repo];
      await ghRetried([...edit, "--add-label", label]);
      // Fails when the label is not on the pull request, which is fine
      await exec("gh", [...edit, "--remove-label", other], { cwd, env });
    },

    async comment(pr, body) {
      const out = await ghRetried(["pr", "view", String(pr.number), "--repo", repo, "--json", "comments"]);
      const { comments } = JSON.parse(out) as { comments: { body: string }[] };
      if (comments.some((comment) => comment.body === body)) return;
      await ghRetried(["pr", "comment", String(pr.number), "--repo", repo, "--body", body]);
    },

    async ciStatus(sha) {
      const out = await ghRetried(["run", "list", "--repo", repo, "--commit", sha, "--json", "status,conclusion"]);
      const runs = JSON.parse(out) as { status: string; conclusion: string }[];
      if (runs.length === 0 || runs.some((run) => run.status !== "completed")) return undefined;
      // Secondary workflows (such as release or path-filtered jobs) may end skipped or neutral; at least one real run must succeed
      const ok =
        runs.some((run) => run.conclusion === "success") &&
        runs.every((run) => run.conclusion === "success" || run.conclusion === "skipped" || run.conclusion === "neutral");
      return ok ? "success" : "failure";
    },

    async failedJobs(sha) {
      const out = await ghRetried(["run", "list", "--repo", repo, "--commit", sha, "--json", "databaseId,name,status,conclusion"]);
      const names: string[] = [];
      for (const run of failedRuns(JSON.parse(out) as WorkflowRun[])) {
        const jobs = failedJobNames(await ghRetried(["run", "view", String(run.databaseId), "--repo", repo, "--json", "jobs"]));
        // A run that failed before any job (a startup failure) is named as a whole, so it never matches a known job
        names.push(...(jobs.length > 0 ? jobs : [`whole workflow "${run.name}"`]));
      }
      return [...new Set(names)];
    },

    async ciFailureLogs(sha) {
      const out = await ghRetried([
        "run", "list", "--repo", repo, "--commit", sha, "--json", "databaseId,name,status,conclusion"
      ]);
      const runs = failedRuns(JSON.parse(out) as WorkflowRun[]);
      const chunks: string[] = [];
      for (const failedRun of runs.slice(0, 3)) {
        const res = await exec("gh", ["run", "view", String(failedRun.databaseId), "--repo", repo, "--log-failed"], {
          cwd,
          env,
          timeoutMs: 120_000
        });
        if (res.stdout.trim()) chunks.push(summarizeCiLog(res.stdout));
      }
      return chunks.join("\n\n").slice(0, 10_000);
    }
  };
}
