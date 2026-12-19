import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRunLog, formatLine, readEvents, redact, secretsFrom, timestamp } from "../../src/tools/log.js";

const item = { index: 7, total: 22, pkg: "qs", from: "6.7.0", to: "6.7.3" };
const at = "2026-12-21T23:14:05+05:30";

describe("formatLine", () => {
  it("writes a step line like the plan's example", () => {
    expect(formatLine({ at, kind: "STEP", item, step: "test", message: "PASS 1146/1150" })).toBe(
      `${at}  item 07/22  qs 6.7.0 -> 6.7.3  test      PASS 1146/1150`
    );
  });

  it.each(["START", "RESUME", "RETRY", "PARK", "BUDGET-STOP", "END"] as const)("names a %s event", (kind) => {
    expect(formatLine({ at, kind, message: "why" })).toBe(`${at}  ${kind.padEnd(8)}  why`);
  });

  it("widens item numbers for long queues", () => {
    const line = formatLine({ at, kind: "PARK", item: { ...item, total: 120 }, message: "major" });
    expect(line).toContain("item 007/120");
  });
});

describe("timestamp", () => {
  it("is local time with its offset and names the same instant", () => {
    const date = new Date("2026-12-21T17:44:05Z");
    const text = timestamp(date);
    expect(text).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(new Date(text).getTime()).toBe(date.getTime());
  });
});

describe("redact", () => {
  it.each([
    "ghp_" + "a1".repeat(18),
    "github_pat_" + "b2".repeat(20),
    "AIza" + "c3".repeat(18),
    "squ_" + "d4".repeat(20),
    "https://discord.com/api/webhooks/" + "1/e"
  ])("removes a value shaped like %#", (token) => {
    expect(redact(`failed with ${token} here`)).toBe("failed with [redacted] here");
  });

  it("removes the values of secret variables only", () => {
    const env = { SONAR_TOKEN: "plain-value-123", SONAR_ORG: "my-org-name", EMPTY_KEY: "", SHORT_KEY: "abc" };
    expect(secretsFrom(env)).toEqual(["plain-value-123"]);
    expect(redact("plain-value-123 my-org-name abc", secretsFrom(env))).toBe("[redacted] my-org-name abc");
  });
});

describe("createRunLog", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-log-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const open = (env = {}) =>
    createRunLog({ runsDir: dir, night: "2026-12-21", env, now: () => new Date("2026-12-21T17:44:05Z") });

  it("writes a text line and a JSONL event for each entry", () => {
    const log = open();
    log.write({ kind: "START", message: "22 items queued" });
    log.write({ kind: "STEP", item, step: "gate", message: "OK  PR #14 ready" });
    const lines = readFileSync(log.textFile, "utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("gate      OK  PR #14 ready");
    expect(readEvents(log.jsonlFile).map((event) => event.kind)).toEqual(["START", "STEP"]);
  });

  it("keeps secrets and line breaks out of both files", () => {
    const log = open({ GEMINI_API_KEY: "super-secret-value" });
    log.write({ kind: "PARK", step: "fix super-secret-value", message: "error:\n  super-secret-value" });
    const written = readFileSync(log.textFile, "utf8") + readFileSync(log.jsonlFile, "utf8");
    expect(written).not.toContain("super-secret-value");
    expect(readEvents(log.jsonlFile)[0]?.message).toBe("error: [redacted]");
  });

  it("starts a new line after one a crash cut short", () => {
    const first = open();
    first.write({ kind: "START", message: "begin" });
    appendFileSync(first.jsonlFile, '{"kind":"STE');
    appendFileSync(first.textFile, "2026-12");

    const second = open();
    second.write({ kind: "RESUME", message: "crash detected" });
    expect(readEvents(second.jsonlFile).map((event) => event.kind)).toEqual(["START", "RESUME"]);
    expect(readFileSync(second.textFile, "utf8").trimEnd().split("\n")).toHaveLength(3);
  });

  it("accepts empty existing files", () => {
    const first = open();
    writeFileSync(first.textFile, "");
    open().write({ kind: "END", message: "done" });
    expect(readFileSync(first.textFile, "utf8").startsWith("2026-12-21T")).toBe(true);
  });

  it("rejects a night that is not a date", () => {
    expect(() => createRunLog({ runsDir: dir, night: "../x" })).toThrow(RangeError);
  });

  it("returns no events before anything is written", () => {
    expect(readEvents(join(dir, "absent.jsonl"))).toEqual([]);
  });
});
