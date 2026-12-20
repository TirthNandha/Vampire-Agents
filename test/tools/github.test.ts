import { describe, expect, it } from "vitest";
import type { Run } from "../../src/tools/exec.js";
import { createGitHub, LABELS } from "../../src/tools/github.js";

interface Call {
  command: string;
  line: string;
  env: Record<string, string> | undefined;
}

/** A gh stand-in that remembers the pull requests and comments it was asked to make. */
function fakeGh(state: { prs?: object[]; comments?: { body: string }[]; runs?: object[]; failCreate?: number } = {}) {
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
});
