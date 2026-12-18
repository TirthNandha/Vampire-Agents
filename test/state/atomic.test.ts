import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeJsonAtomic } from "../../src/state/atomic.js";

describe("writeJsonAtomic", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-atomic-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates folders and writes JSON", () => {
    const file = join(dir, "state", "night.json");
    writeJsonAtomic(file, { done: 1 });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ done: 1 });
  });

  it("keeps the old file whole and leaves no temp file when writing fails", () => {
    const file = join(dir, "night.json");
    writeFileSync(file, "old");
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    expect(() => writeJsonAtomic(file, circular)).toThrow(TypeError);
    expect(readFileSync(file, "utf8")).toBe("old");
    expect(readdirSync(dir)).toEqual(["night.json"]);
  });
});
