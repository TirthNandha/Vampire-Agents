import type { Budget } from "../budget.js";
import type { QueueItem } from "../queue.js";
import type { Repo } from "./git.js";
import { checkIntegrity } from "./integrity.js";
import type { TestOutcome } from "./tests.js";
import type { TirionRunner } from "./tirion.js";

export interface FixDeps {
  tirion: Pick<TirionRunner, "run">;
  budget: Budget;
  repo: Pick<Repo, "diff" | "head" | "discard" | "commitAll">;
  test: (worktree: string) => Promise<TestOutcome>;
}

export interface FixResult {
  ok: boolean;
  attempts: number;
  /** The last test run on a change that was kept. */
  tests?: TestOutcome;
  /** Why it gave up. */
  reason?: string;
}

/** The files that decide which dependencies are installed. The upgrade is the crew's change, never Tirion's. */
const DEPENDENCY_FILE = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/;

/** Each file's section of a `git diff`, by path. */
function byFile(diff: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const header = section.split("\n")[0] as string;
    files.set(header.slice(header.lastIndexOf(" b/") + 3), section);
  }
  return files;
}

/**
 * The test guard, the rule that a fix leaves the dependencies as the upgrade set them (so Tirion can
 * neither pin the package back nor add another), and the rule that rewording expectations touches tests only.
 */
function rejections(diff: string, item: Pick<QueueItem, "kind">, before: string): string[] {
  const problems = checkIntegrity(diff);
  const now = byFile(diff);
  const was = byFile(before);
  for (const path of new Set([...now.keys(), ...was.keys()])) {
    if (DEPENDENCY_FILE.test(path) && now.get(path) !== was.get(path)) {
      problems.push(`${path}: the dependencies are the crew's job, so a fix must not change them`);
    }
  }
  if (item.kind === "wording") {
    for (const [, path] of diff.matchAll(/^diff --git a\/.+ b\/(.+)$/gm)) {
      if (!/^tests?\//.test(path as string)) problems.push(`${path}: only test expectations may change`);
    }
  }
  return problems;
}

/**
 * Asks Tirion to fix, at most `attempts` times. A change that weakens tests is thrown away.
 * A passing change is committed; after the last failure the worktree is as it was.
 */
export async function fix(options: {
  item: Pick<QueueItem, "id" | "kind">;
  worktree: string;
  attempts: number;
  message: string;
  /** Builds the task from the latest test run, the diff and a note on a rejected attempt. */
  brief: (tests: TestOutcome | undefined, diff: string, note: string) => string;
  tests?: TestOutcome;
  deps: FixDeps;
}): Promise<FixResult> {
  const { item, worktree, attempts, message, brief, deps } = options;
  const start = await deps.repo.head(worktree);
  const upgradeDiff = await deps.repo.diff(worktree);
  let tests = options.tests;
  let note = "";
  let used = 0;
  let reason = "no attempts allowed";

  while (used < attempts) {
    if (deps.budget.remainingUsd(item.id) <= 0) {
      reason = "the item's budget is used up";
      break;
    }
    used += 1;
    const before = used === 1 ? upgradeDiff : await deps.repo.diff(worktree);
    const run = await deps.tirion.run({ itemId: item.id, prompt: brief(tests, before, note), mode: "build" }, worktree);
    deps.budget.recordTirion(item.id, run.costUsd);

    const problems = rejections(await deps.repo.diff(worktree), item, upgradeDiff);
    if (problems.length > 0) {
      reason = `rejected: ${problems.join("; ")}`;
      note = `Your last attempt was thrown away: ${problems.join("; ")}.`;
      await deps.repo.discard(worktree, start);
      tests = options.tests;
      continue;
    }
    tests = await deps.test(worktree);
    if (!run.ok) {
      reason = run.error ?? `Tirion ${run.status}`;
      note = `Your last attempt stopped short (${reason}). Stay inside workspace files and local build/test commands; do not run gh.`;
      if (used < attempts) {
        await deps.repo.discard(worktree, start);
        tests = options.tests;
      }
    } else if (tests.ok) {
      const changed = await deps.repo.commitAll(worktree, message);
      // Tirion may have committed by itself, so also compare with where this started
      if (changed || (await deps.repo.head(worktree)) !== start) return { ok: true, attempts: used, tests };
      reason = "Tirion changed nothing";
    } else {
      reason = tests.summary;
    }
  }

  await deps.repo.discard(worktree, start);
  return { ok: false, attempts: used, reason, ...(tests ? { tests } : {}) };
}
