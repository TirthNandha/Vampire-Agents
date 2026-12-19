import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock, finishNight, LockedError, openNight } from "../../src/state/night.js";

describe("night state", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-night-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("lets one crew run at a time and frees the lock", () => {
    const file = join(dir, "state", "crew.lock");
    const release = acquireLock(file);
    expect(readFileSync(file, "utf8")).toBe(String(process.pid));
    expect(() => acquireLock(file)).toThrow(LockedError);
    release();
    expect(existsSync(file)).toBe(false);
  });

  it.each([String(spawnSync(process.execPath, ["-e", ""]).pid), "", "junk"])("takes over the lock %j", (holder) => {
    const file = join(dir, "crew.lock");
    writeFileSync(file, holder);
    acquireLock(file);
    expect(readFileSync(file, "utf8")).toBe(String(process.pid));
  });

  it("fails when the lock cannot be created", () => {
    writeFileSync(join(dir, "plain"), "");
    expect(() => acquireLock(join(dir, "plain", "crew.lock"))).toThrow();
  });

  it("resumes an unfinished night and starts a new one after it finished", () => {
    const first = { date: "2026-12-19", key: "1" };
    expect(openNight(dir, first)).toEqual({ ...first, resumed: false });
    expect(openNight(dir, { date: "2026-12-20", key: "2" })).toEqual({ ...first, resumed: true });
    finishNight(dir, first);
    expect(openNight(dir, { date: "2026-12-20", key: "3" })).toMatchObject({ key: "3", resumed: false });
  });
});
