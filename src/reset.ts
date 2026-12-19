import { cpSync, existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { acquireLock } from "./state/night.js";
import { mustRun, type Run } from "./tools/exec.js";

export interface ResetOptions {
  stateDir: string;
  archiveDir: string;
  /** Names the archive folder. */
  stamp: string;
  /** Also throws away the crew's pull requests and branches, to start the queue over. */
  startOver?: {
    repo: string;
    repoDir: string;
    worktreesDir: string;
    exec: Run;
    env?: Record<string, string>;
  };
}

async function closeCrewWork({ repo, repoDir, worktreesDir, exec, env = {} }: NonNullable<ResetOptions["startOver"]>) {
  const options = { cwd: repoDir, env };
  const listed = await mustRun(
    exec,
    "gh",
    ["pr", "list", "--repo", repo, "--state", "open", "--limit", "200", "--json", "number,headRefName"],
    options
  );
  const pulls = (JSON.parse(listed) as { number: number; headRefName: string }[]).filter((pr) =>
    pr.headRefName.startsWith("nightshift/")
  );
  for (const pr of pulls) {
    await mustRun(exec, "gh", ["pr", "close", String(pr.number), "--repo", repo, "--delete-branch"], options);
  }
  if (existsSync(worktreesDir)) {
    for (const name of readdirSync(worktreesDir)) {
      await mustRun(exec, "git", ["worktree", "remove", "--force", join(worktreesDir, name)], options);
    }
  }
  await mustRun(exec, "git", ["worktree", "prune"], options);
  const branches = await mustRun(exec, "git", ["branch", "--list", "nightshift/*", "--format=%(refname:short)"], options);
  for (const branch of branches.split("\n").filter((name) => name.startsWith("nightshift/"))) {
    await mustRun(exec, "git", ["branch", "-D", branch], options);
  }
  return pulls.length;
}

/**
 * Forgets the saved nights, so the next run starts fresh. Nothing is deleted: the state is moved to
 * the archive. The day's spend stays, so a reset never raises the budget.
 */
export async function reset(options: ResetOptions): Promise<{ closed: number; archive: string | undefined }> {
  const { stateDir, archiveDir, stamp, startOver } = options;
  if (!existsSync(stateDir)) {
    return { closed: startOver ? await closeCrewWork(startOver) : 0, archive: undefined };
  }
  const release = acquireLock(join(stateDir, "crew.lock"));
  let closed: number;
  try {
    closed = startOver ? await closeCrewWork(startOver) : 0;
  } finally {
    release();
  }
  const archive = join(archiveDir, `${basename(stateDir)}-${stamp}`);
  mkdirSync(archiveDir, { recursive: true });
  renameSync(stateDir, archive);
  mkdirSync(stateDir, { recursive: true });
  for (const name of readdirSync(archive).filter((entry) => /^budget-.*\.json$/.test(entry))) {
    cpSync(join(archive, name), join(stateDir, name));
  }
  return { closed, archive };
}
