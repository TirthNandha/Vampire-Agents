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
    }
  };
}
