import { describe, expect, it } from "vitest";
import type { Run } from "../../src/tools/exec.js";
import { ciVerdict, createGitHub, failedJobNames, ignoredChecksComment, LABELS, summarizeCiLog } from "../../src/tools/github.js";

interface Call {
  command: string;
  line: string;
  env: Record<string, string> | undefined;
}

/** A gh stand-in that remembers the pull requests and comments it was asked to make. */
function fakeGh(state: { prs?: object[]; comments?: { body: string }[]; runs?: object[]; failedLog?: string; failCreate?: number } = {}) {
  const calls: Call[] = [];
  const prs = state.prs ?? [];
  const comments = state.comments ?? [];
  let failCreate = state.failCreate ?? 0;
  const exec: Run = async (command, args, options) => {
    const line = args.join(" ");
    calls.push({ command, line, env: options.env });
    let stdout = "";
    let status = 0;
    if (line.startsWith("pr list")) stdout = JSON.stringify(prs);
    if (line.startsWith("pr view")) stdout = JSON.stringify({ comments });
    if (line.startsWith("run list")) stdout = JSON.stringify(state.runs ?? []);
    if (line.startsWith("run view")) stdout = state.failedLog ?? "";
    if (line.startsWith("pr comment")) comments.push({ body: args.at(-1) as string });
    if (line.startsWith("pr create") && state.failCreate !== -1) {
      prs.push({ number: 7, url: "u", isDraft: true, state: "OPEN" });
      if (failCreate-- > 0) status = 1;
    }
    if (line.includes("--remove-label")) status = 1;
    return { stdout, stderr: "", status, timedOut: false };
  };
  const github = createGitHub({
    repo: "o/r",
    baseBranch: "baseline",
    token: "tkn",
    cwd: ".",
    exec,
    retries: { backoffMs: 1 }
  });
  const count = (start: string) => calls.filter((call) => call.line.startsWith(start)).length;
  return { github, calls, count, comments };
}

const input = { branch: "nightshift/qs-6.15.0", title: "t", body: "b" };

describe("createGitHub", () => {
  it("needs a token", () => {
    expect(() => createGitHub({ repo: "o/r", baseBranch: "b", token: "", cwd: ".", exec: fakeGh().github as never })).toThrow(
      "GITHUB_TOKEN is not set"
    );
  });

  it("opens one draft pull request however often it is asked", async () => {
    const { github, count } = fakeGh();
    const first = await github.ensureDraftPullRequest(input);
    const second = await github.ensureDraftPullRequest(input);
    expect(first).toEqual({ number: 7, url: "u", isDraft: true });
    expect(second).toEqual(first);
    expect(count("pr create")).toBe(1);
  });

  it("does not create a second one when creating failed halfway", async () => {
    const { github, count } = fakeGh({ failCreate: 1 });
    await expect(github.ensureDraftPullRequest(input)).resolves.toMatchObject({ number: 7 });
    expect(count("pr create")).toBe(1);
  });

  it("opens a new one when the old one was closed", async () => {
    const { github, count } = fakeGh({ prs: [{ number: 1, url: "old", isDraft: true, state: "CLOSED" }] });
    await expect(github.ensureDraftPullRequest(input)).resolves.toMatchObject({ number: 7 });
    expect(count("pr create")).toBe(1);
  });

  it("fails when the new pull request cannot be found", async () => {
    const { github } = fakeGh({ failCreate: -1 });
    await expect(github.ensureDraftPullRequest(input)).rejects.toThrow("cannot find it");
  });

  it("pushes only night-shift branches, with hooks off and the token in the environment", async () => {
    const { github, calls } = fakeGh();
    await github.push(".", input.branch);
    expect(calls[0]?.command).toBe("git");
    expect(calls[0]?.line).toContain("core.hooksPath=/dev/null");
    expect(calls[0]?.line).toContain("push https://github.com/o/r.git refs/heads/nightshift/qs-6.15.0");
    expect(calls[0]?.line).not.toContain("tkn");
    expect(calls[0]?.env).toMatchObject({ GH_TOKEN: "tkn" });
    await expect(github.push(".", "baseline")).rejects.toThrow("refusing to push");
  });

  it("marks only a draft ready", async () => {
    const { github, count } = fakeGh();
    await github.markReady({ number: 7, url: "u", isDraft: false });
    expect(count("pr ready")).toBe(0);
    await github.markReady({ number: 7, url: "u", isDraft: true });
    expect(count("pr ready 7")).toBe(1);
  });

  it("swaps the label", async () => {
    const { github, calls } = fakeGh();
    await github.setLabel({ number: 7, url: "u", isDraft: true }, LABELS.ready);
    await github.setLabel({ number: 7, url: "u", isDraft: true }, LABELS.needsHuman);
    const lines = calls.map((call) => call.line);
    expect(lines).toContain("pr edit 7 --repo o/r --add-label night-shift:ready");
    expect(lines).toContain("pr edit 7 --repo o/r --remove-label night-shift:ready");
  });

  it("does not repeat a comment", async () => {
    const { github, comments } = fakeGh();
    const pr = { number: 7, url: "u", isDraft: true };
    await github.comment(pr, "why");
    await github.comment(pr, "why");
    expect(comments).toEqual([{ body: "why" }]);
  });

  it.each([
    [[], undefined],
    [[{ status: "in_progress", conclusion: "" }], undefined],
    [[{ status: "completed", conclusion: "success" }], "success"],
    [
      [
        { status: "completed", conclusion: "success" },
        { status: "completed", conclusion: "skipped" },
        { status: "completed", conclusion: "neutral" }
      ],
      "success"
    ],
    [[{ status: "completed", conclusion: "skipped" }], "failure"],
    [[{ status: "completed", conclusion: "failure" }], "failure"]
  ])("reads CI runs %j", async (runs, expected) => {
    const { github } = fakeGh({ runs });
    await expect(github.ciStatus("abc")).resolves.toBe(expected);
  });

  it("names the failed jobs of a commit, and a run that failed before any job as a whole", async () => {
    const jobs = JSON.stringify({
      jobs: [
        { name: "cargo-deny", conclusion: "failure" },
        { name: "Frontend", conclusion: "success" },
        { name: "Build + test", conclusion: "skipped" }
      ]
    });
    const { github } = fakeGh({
      runs: [
        { databaseId: 1, name: "CI", status: "completed", conclusion: "failure" },
        { databaseId: 2, name: "Pages", status: "completed", conclusion: "success" }
      ],
      failedLog: jobs
    });
    await expect(github.failedJobs?.("abc")).resolves.toEqual(["cargo-deny"]);

    const startup = fakeGh({
      runs: [{ databaseId: 3, name: "CI", status: "completed", conclusion: "startup_failure" }],
      failedLog: JSON.stringify({ jobs: [] })
    });
    await expect(startup.github.failedJobs?.("abc")).resolves.toEqual(['whole workflow "CI"']);
    expect(failedJobNames("{}")).toEqual([]);
  });

  it("extracts per-job errors from multi-job failed CI logs while stripping ANSI codes and build noise", async () => {
    const raw = [
      "cargo-deny\tcheck\t2026-12-20T13:39:16Z ^[[0m^[[1m^[[38;5;9merror[yanked]^[[0m^[[1m: detected yanked crate serde 1.0.229^[[0m",
      "cargo-deny\tcheck\t2026-12-20T13:39:17Z   try cargo update -p serde",
      ...Array.from({ length: 120 }, (_, i) => `clippy\tlint\t2026-12-20T13:39:18Z ^[[1m^[[92m   Compiling^[[0m crate-${i} v1.0.0`),
      "clippy\tlint\t2026-12-20T13:39:20Z \x1b[91merror\x1b[0m: use of deprecated function ring::default_provider",
      "clippy\tlint\t2026-12-20T13:39:20Z  --> crates/ns-security/src/tls.rs:37:35"
    ].join("\n");
    const summary = summarizeCiLog(raw);
    expect(summary).toContain("=== cargo-deny / check ===");
    expect(summary).toContain("error[yanked]: detected yanked crate serde 1.0.229");
    expect(summary).toContain("=== clippy / lint ===");
    expect(summary).toContain("crates/ns-security/src/tls.rs:37:35");
    expect(summary).not.toContain("Compiling crate-");
    expect(summary).not.toContain("\x1b[");

    const { github } = fakeGh({
      runs: [
        { databaseId: 101, name: "CI", status: "completed", conclusion: "failure" },
        { databaseId: 102, name: "Pages", status: "completed", conclusion: "skipped" }
      ],
      failedLog: raw
    });
    const out = await github.ciFailureLogs?.("abc");
    expect(out).toContain("error[yanked]");
    expect(out).toContain("tls.rs:37:35");
  });
});

describe("ciVerdict", () => {
  const stub = (ci: "success" | "failure" | undefined, failed: string[]) => ({
    ciStatus: async () => ci,
    failedJobs: async () => failed
  });

  it("counts a failure made only of jobs that already fail on the base branch as passing, and names them", async () => {
    await expect(ciVerdict(stub("failure", ["b", "a"]), "sha", ["a", "b", "c"])).resolves.toEqual({
      ci: "success",
      ignored: ["b", "a"]
    });
  });

  it.each([
    ["a new failing job", stub("failure", ["a", "new"]), ["a"]],
    ["no known failures", stub("failure", ["a"]), []],
    ["no job names", stub("failure", []), ["a"]],
    ["a whole-workflow failure", stub("failure", ['whole workflow "CI"']), ["a"]]
  ])("keeps the failure with %s", async (_name, github, known) => {
    await expect(ciVerdict(github, "sha", known)).resolves.toEqual({ ci: "failure", ignored: [] });
  });

  it("passes success and pending through without asking for jobs", async () => {
    const github = { ciStatus: async () => undefined, failedJobs: async () => { throw new Error("not called"); } };
    await expect(ciVerdict(github, "sha", ["a"])).resolves.toEqual({ ci: undefined, ignored: [] });
    await expect(ciVerdict({ ciStatus: async () => "failure" as const }, "sha", ["a"])).resolves.toEqual({ ci: "failure", ignored: [] });
  });

  it("writes a comment that names the ignored checks", () => {
    expect(ignoredChecksComment(["cargo-deny", "fmt"])).toContain("not counted: cargo-deny, fmt.");
  });
});
