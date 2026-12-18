import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigError, loadConfig, parseConfig } from "../src/config.js";

const valid = () => ({
  target: { repo: "owner/express-nightshift", path: "../target", baseBranch: "baseline", sonarProjectKey: "key" },
  budgets: { maxNightUsd: 10, maxItemUsd: 1 },
  limits: { fixAttempts: 3, gateTimeoutMinutes: 20, tirionTimeoutSeconds: 1200 }
});

const withValue = (group: "target" | "budgets" | "limits", key: string, value: unknown) => {
  const config = valid();
  return { ...config, [group]: { ...config[group], [key]: value } };
};

describe("parseConfig", () => {
  it("accepts a complete config", () => {
    expect(parseConfig(valid())).toEqual(valid());
  });

  it("lets TARGET_REPO_PATH replace target.path", () => {
    expect(parseConfig(valid(), { TARGET_REPO_PATH: "/srv/target" }).target.path).toBe("/srv/target");
  });

  it("ignores an empty TARGET_REPO_PATH", () => {
    expect(parseConfig(valid(), { TARGET_REPO_PATH: "" }).target.path).toBe("../target");
  });

  it.each([null, [], "text", 5])("rejects %j as the config", (raw) => {
    expect(() => parseConfig(raw)).toThrow("config must be an object");
  });

  it.each(["target", "budgets", "limits"])("rejects a missing %s section", (name) => {
    expect(() => parseConfig({ ...valid(), [name]: undefined })).toThrow(`${name} must be an object`);
  });

  it.each([
    ["target", "repo", "no-slash", "owner/name"],
    ["target", "repo", "", "non-empty string"],
    ["target", "path", 7, "non-empty string"],
    ["target", "baseBranch", "  ", "non-empty string"],
    ["target", "sonarProjectKey", undefined, "non-empty string"],
    ["budgets", "maxNightUsd", 0, "above 0"],
    ["budgets", "maxItemUsd", "1", "above 0"],
    ["budgets", "maxItemUsd", 11, "must not exceed"],
    ["limits", "fixAttempts", 1.5, "whole number"],
    ["limits", "gateTimeoutMinutes", Number.POSITIVE_INFINITY, "above 0"],
    ["limits", "tirionTimeoutSeconds", -1, "above 0"]
  ] as const)("rejects %s.%s = %j", (group, key, value, message) => {
    expect(() => parseConfig(withValue(group, key, value))).toThrow(message);
  });
});

describe("loadConfig", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nightshift-config-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("resolves target.path from the config file's folder", () => {
    const file = join(dir, "config.json");
    writeFileSync(file, JSON.stringify(valid()));
    expect(loadConfig(file).target.path).toBe(resolve(dir, "../target"));
  });

  it("reports a missing file as a ConfigError", () => {
    expect(() => loadConfig(join(dir, "absent.json"))).toThrow(ConfigError);
  });

  it("reports invalid JSON as a ConfigError", () => {
    const file = join(dir, "config.json");
    writeFileSync(file, "{not json");
    expect(() => loadConfig(file)).toThrow(ConfigError);
  });
});
