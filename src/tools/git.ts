import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import semver from "semver";
import type { QueueItem } from "../queue.js";
import { mustRun, retry, type RetryOptions, type Run } from "./exec.js";
import { installedPnpmCopies, isPnpm, workspaceManifests } from "./pnpm.js";

export class UpgradeError extends Error {
  override name = "UpgradeError";
}

export interface Repo {
  /** A worktree on the item's branch, made from the base branch the first time. */
  prepare(item: Pick<QueueItem, "id" | "branch">): Promise<string>;
  /** Commits everything. False when there was nothing to commit. */
  commitAll(worktree: string, message: string): Promise<boolean>;
  /** Everything the branch and the working tree change, compared with the base branch. */
  diff(worktree: string): Promise<string>;
  head(worktree: string): Promise<string>;
  /** Commit subjects on the branch, newest first. */
  subjects(worktree: string): Promise<string[]>;
  /** Throws away changes in a night-shift worktree since `to`, left by a crash or a rejected fix. */
  discard(worktree: string, to?: string): Promise<void>;
  /** Frees node_modules once an item finishes, so dozens of worktrees cannot fill the disk overnight. */
  release?(worktree: string): Promise<void> | void;
}

export function createRepo(options: {
  repoDir: string;
  worktreesDir: string;
  baseRef: string;
  exec: Run;
  /** The remote the branches are pushed to. When set, a branch made on another machine is picked up. */
  remote?: string;
}): Repo {
  const { repoDir, worktreesDir, baseRef, exec, remote } = options;
  // Hooks stay off: nothing in the target may run while the crew works
  const git = (cwd: string, ...args: string[]) =>
    mustRun(exec, "git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd });

  const discard = async (worktree: string, to = "HEAD") => {
    if (!worktree.startsWith(worktreesDir)) {
      throw new UpgradeError(`refusing to discard changes outside ${worktreesDir}`);
    }
    await git(worktree, "reset", "--hard", to);
    await git(worktree, "clean", "-fd");
  };

  return {
    async prepare({ id, branch }) {
      if (!branch.startsWith("nightshift/")) throw new UpgradeError(`not a night-shift branch: ${branch}`);
      const worktree = join(worktreesDir, id);
      if (existsSync(join(worktree, ".git"))) {
        const current = (await git(worktree, "rev-parse", "--abbrev-ref", "HEAD")).trim();
        if (current !== branch) throw new UpgradeError(`${worktree} is on ${current}, not ${branch}`);
        // A killed git leaves its lock behind. No other crew is running, so it is stale.
        const lock = (await git(worktree, "rev-parse", "--git-path", "index.lock")).trim();
        rmSync(resolve(worktree, lock), { force: true });
        // The base branch may have moved since. A branch with no commits of its own follows it.
        if ((await git(worktree, "rev-list", "--count", `${baseRef}..HEAD`)).trim() === "0") {
          await discard(worktree);
          await git(worktree, "merge", "-q", "--ff-only", baseRef);
        }
        return worktree;
      }
      await git(repoDir, "worktree", "prune");
      let known = (await git(repoDir, "branch", "--list", branch)).trim() !== "";
      // The branch may already be pushed, from another machine or a lost state folder. Starting it
      // again from the base would redo the work and then be refused as a non-fast-forward push.
      if (!known && remote && (await git(repoDir, "ls-remote", "--heads", remote, `refs/heads/${branch}`)).trim() !== "") {
        await git(repoDir, "fetch", "-q", remote, `refs/heads/${branch}:refs/heads/${branch}`);
        known = true;
      }
      const args = known ? [worktree, branch] : ["-b", branch, worktree, baseRef];
      await git(repoDir, "worktree", "add", ...args);
      return worktree;
    },

    async commitAll(worktree, message) {
      await git(worktree, "add", "-A");
      if ((await git(worktree, "status", "--porcelain")).trim() === "") return false;
      await git(worktree, "commit", "-q", "-m", message);
      return true;
    },

    async diff(worktree) {
      await git(worktree, "add", "-A");
      // Since the branch left the base, so that later merges there do not count as this branch's change
      const from = (await git(worktree, "merge-base", baseRef, "HEAD")).trim();
      return git(worktree, "diff", "--cached", "--no-renames", from);
    },

    head: async (worktree) => (await git(worktree, "rev-parse", "HEAD")).trim(),

    subjects: async (worktree) =>
      (await git(worktree, "log", "--format=%s", `${baseRef}..HEAD`)).split("\n").filter(Boolean),

    discard,

    release(worktree) {
      if (!worktree.startsWith(worktreesDir)) {
        throw new UpgradeError(`refusing to clean outside ${worktreesDir}`);
      }
      rmSync(join(worktree, "node_modules"), { recursive: true, force: true });
      for (const rel of workspaceManifests(worktree)) {
        rmSync(join(worktree, dirname(rel), "node_modules"), { recursive: true, force: true });
      }
    }
  };
}

interface Manifest {
  private?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  pnpm?: { overrides?: Record<string, string> };
}

export function upgradeSubject({ name, from, to }: Pick<QueueItem, "name" | "from" | "to">): string {
  return `fix(deps): upgrade ${name} from ${from} to ${to}`;
}

/** Package install without lifecycle scripts, in the cleaned environment. */
export async function install(dir: string, exec: Run, retries?: RetryOptions): Promise<void> {
  if (isPnpm(dir)) {
    const args = ["install", "--ignore-scripts", "--no-frozen-lockfile"];
    await retry(() => mustRun(exec, "pnpm", args, { cwd: dir, timeoutMs: 300_000 }), retries);
    return;
  }
  const args = ["install", "--ignore-scripts", "--no-audit", "--no-fund"];
  await retry(() => mustRun(exec, "npm", args, { cwd: dir, timeoutMs: 300_000 }), retries);
}

function installedCopies(dir: string, name: string): string[] {
  const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")) as {
    packages: Record<string, { version?: string }>;
  };
  return Object.entries(lock.packages)
    .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
    .flatMap(([, entry]) => entry.version ?? []);
}

/** Caret floor of a version's major (3.0.4 -> ^3.0.0, 0.5.1 -> ^0.5.0, 0.0.4 -> ^0.0.4). */
export function majorRange(version: string): string {
  const parsed = semver.parse(version);
  if (!parsed) return `^${version}`;
  if (parsed.major > 0) return `^${parsed.major}.0.0`;
  if (parsed.minor > 0) return `^0.${parsed.minor}.0`;
  return `^0.0.${parsed.patch}`;
}

/**
 * Changes package.json, installs and commits. A dependency that pins an old copy gets an override.
 * Returns why nothing could be committed, or undefined. Running it again does no harm.
 */
export async function upgrade(options: {
  item: QueueItem;
  worktree: string;
  repo: Repo;
  exec: Run;
  retries?: RetryOptions;
}): Promise<string | undefined> {
  const { item, worktree, repo, exec, retries } = options;
  const subject = upgradeSubject(item);
  // A crash can leave half an edit behind, whether or not the upgrade was committed
  await repo.discard(worktree);
  const done = (await repo.subjects(worktree)).includes(subject);
  if (done || item.kind === "wording") {
    await install(worktree, exec, retries);
    return undefined;
  }

  if (isPnpm(worktree)) {
    let direct = false;
    for (const rel of workspaceManifests(worktree)) {
      const file = join(worktree, rel);
      const manifest = JSON.parse(readFileSync(file, "utf8")) as Manifest;
      const before = JSON.stringify(manifest);
      for (const group of [manifest.dependencies, manifest.devDependencies]) {
        const spec = group?.[item.name];
        if (group && spec !== undefined) {
          direct = true;
          group[item.name] = `${/^[\^~]/.exec(spec)?.[0] ?? ""}${item.to}`;
        }
      }
      if (JSON.stringify(manifest) !== before) {
        writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
      }
    }
    const stalePnpm = () =>
      installedPnpmCopies(worktree, item.name).filter((version) =>
        item.advisories.some((advisory) => semver.satisfies(version, advisory.range))
      );
    await install(worktree, exec, retries);
    const pinned = [...new Set(stalePnpm())];
    if (pinned.length > 0) {
      const rootFile = join(worktree, "package.json");
      const root: Manifest = existsSync(rootFile)
        ? (JSON.parse(readFileSync(rootFile, "utf8")) as Manifest)
        : { private: true };
      const overrides: Record<string, string> = { ...(root.pnpm?.overrides ?? {}) };
      for (const version of pinned) {
        const target = item.copies.find((copy) => semver.satisfies(copy.to, `^${version}`))?.to;
        if (!target) return `a copy at ${version} stays vulnerable and has no fix in its major version`;
        overrides[`${item.name}@${majorRange(version)}`] = target;
      }
      root.pnpm = { ...root.pnpm, overrides };
      writeFileSync(rootFile, `${JSON.stringify(root, null, 2)}\n`);
      await install(worktree, exec, retries);
      const left = stalePnpm();
      if (left.length > 0) return `still vulnerable after an override: ${left.join(", ")}`;
    } else if (!direct && item.advisories.length === 0 && !installedPnpmCopies(worktree, item.name).includes(item.to)) {
      const rootFile = join(worktree, "package.json");
      const root: Manifest = existsSync(rootFile)
        ? (JSON.parse(readFileSync(rootFile, "utf8")) as Manifest)
        : { private: true };
      const overrides: Record<string, string> = { ...(root.pnpm?.overrides ?? {}) };
      for (const copy of item.copies) overrides[`${item.name}@${majorRange(copy.from)}`] = copy.to;
      root.pnpm = { ...root.pnpm, overrides };
      writeFileSync(rootFile, `${JSON.stringify(root, null, 2)}\n`);
      await install(worktree, exec, retries);
    }
    if (item.advisories.length === 0 && !installedPnpmCopies(worktree, item.name).includes(item.to)) {
      return `pnpm did not install ${item.name} ${item.to}`;
    }
    if (!(await repo.commitAll(worktree, subject))) {
      return "a fresh install already gets the fixed version, so there is nothing to change";
    }
    return undefined;
  }

  const manifestFile = join(worktree, "package.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as Manifest;
  let saved = JSON.stringify(manifest);
  const save = () => {
    // Only a real change is written, so reformatting alone never becomes a commit
    if (JSON.stringify(manifest) === saved) return;
    saved = JSON.stringify(manifest);
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  };
  for (const group of [manifest.dependencies, manifest.devDependencies]) {
    const spec = group?.[item.name];
    // Keep the project's style: an exact version stays exact, ~ stays ~
    if (group && spec !== undefined) group[item.name] = `${/^[\^~]/.exec(spec)?.[0] ?? ""}${item.to}`;
  }
  save();

  const reinstall = async () => {
    rmSync(join(worktree, "package-lock.json"), { force: true });
    await install(worktree, exec, retries);
  };
  const stale = () =>
    installedCopies(worktree, item.name).filter((version) =>
      item.advisories.some((advisory) => semver.satisfies(version, advisory.range))
    );

  await reinstall();
  const pinned = [...new Set(stale())];
  // npm ignores a versioned override for a package the project also depends on directly; "$name"
  // works. It applies to every copy, so only when all of them may move to the new version.
  const direct = manifest.dependencies?.[item.name] ?? manifest.devDependencies?.[item.name];
  const allMayMove = installedCopies(worktree, item.name).every(
    (version) => version === item.to || semver.satisfies(item.to, `^${version}`)
  );
  if (pinned.length > 0) {
    const targets = new Map<string, string>();
    for (const version of pinned) {
      const target = item.copies.find((copy) => semver.satisfies(copy.to, `^${version}`))?.to;
      if (!target) return `a copy at ${version} stays vulnerable and has no fix in its major version`;
      targets.set(version, target);
      const override = direct !== undefined && allMayMove ? { [item.name]: `$${item.name}` } : { [`${item.name}@${version}`]: target };
      manifest.overrides = { ...manifest.overrides, ...override };
    }
    save();
    // npm keeps an old nested copy it finds installed, override or not
    rmSync(join(worktree, "node_modules"), { recursive: true, force: true });
    await reinstall();
    let left = stale();
    // Parent packages often declare ranges (~1.0.1, ^3.0.4, 2 || 3) that exact pkg@ver misses; escalate to the major floor
    if (left.length > 0 && direct === undefined) {
      const next = { ...manifest.overrides };
      for (const [version, target] of targets) {
        delete next[`${item.name}@${version}`];
        next[`${item.name}@${majorRange(version)}`] = target;
      }
      manifest.overrides = next;
      save();
      rmSync(join(worktree, "node_modules"), { recursive: true, force: true });
      await reinstall();
      left = stale();
    }
    if (left.length > 0) return `still vulnerable after an override: ${left.join(", ")}`;
  } else if (direct === undefined && item.advisories.length === 0 && !installedCopies(worktree, item.name).includes(item.to)) {
    for (const copy of item.copies) {
      manifest.overrides = { ...manifest.overrides, [`${item.name}@${majorRange(copy.from)}`]: copy.to };
    }
    save();
    rmSync(join(worktree, "node_modules"), { recursive: true, force: true });
    await reinstall();
  }
  if (item.advisories.length === 0 && !installedCopies(worktree, item.name).includes(item.to)) {
    return `npm did not install ${item.name} ${item.to}`;
  }
  if (!(await repo.commitAll(worktree, subject))) {
    return "a fresh install already gets the fixed version, so there is nothing to change";
  }
  return undefined;
}
