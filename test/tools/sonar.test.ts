import { describe, expect, it } from "vitest";
import { poll } from "../../src/tools/poll.js";
import { createSonar, type Fetch } from "../../src/tools/sonar.js";

const pullRequests = (sha: string, qualityGateStatus: string) => ({
  pullRequests: [{ key: "7", commit: { sha }, status: { qualityGateStatus } }]
});

function fake(answers: Record<string, unknown>, status = 200) {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetch: Fetch = async (url, { headers }) => {
    seen.push({ url, headers });
    const path = new URL(url).pathname.replace("/api/", "");
    return new Response(JSON.stringify(answers[path] ?? {}), { status });
  };
  return { seen, fetch };
}

const conditions = {
  projectStatus: {
    conditions: [
      { status: "OK", metricKey: "new_reliability_rating", actualValue: "1", errorThreshold: "1" },
      { status: "ERROR", metricKey: "new_coverage", actualValue: "40", errorThreshold: "80" }
    ]
  }
};

describe("createSonar", () => {
  const sonar = (answers: Record<string, unknown>, token?: string) => {
    const server = fake(answers);
    return { ...server, api: createSonar({ projectKey: "o_r", token, fetch: server.fetch }) };
  };

  it("reports the gate and what failed, once the commit is analysed", async () => {
    const { api, seen } = sonar(
      { "project_pull_requests/list": pullRequests("abc", "ERROR"), "qualitygates/project_status": conditions },
      "tkn"
    );
    await expect(api.gate(7, "abc")).resolves.toEqual({ status: "ERROR", failed: ["new_coverage 40 (limit 80)"] });
    expect(seen[0]?.headers).toEqual({ Authorization: "Bearer tkn" });
    expect(seen[1]?.url).toContain("projectKey=o_r&pullRequest=7");
  });

  it.each([
    ["an older commit", pullRequests("old", "OK"), 7],
    ["no result yet", pullRequests("abc", "NONE"), 7],
    ["another pull request", pullRequests("abc", "OK"), 8]
  ])("waits when SonarQube shows %s", async (_name, list, pr) => {
    const { api, seen } = sonar({ "project_pull_requests/list": list });
    await expect(api.gate(pr, "abc")).resolves.toBeUndefined();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers).toEqual({});
  });

  it("lists a pull request's issues by file", async () => {
    const { api } = sonar({
      "issues/search": {
        issues: [{ rule: "js:S1", message: "fix", component: "o_r:lib/a.js", line: 3, severity: "MAJOR" }]
      }
    });
    await expect(api.issues(7)).resolves.toEqual([
      { rule: "js:S1", message: "fix", file: "lib/a.js", line: 3, severity: "MAJOR" }
    ]);
  });

  it("lists uncovered and duplicated new lines by file when a gate fails on coverage or duplication", async () => {
    const { api } = sonar({
      "measures/component_tree": {
        components: [
          {
            key: "o_r:lib/a.js",
            path: "lib/a.js",
            measures: [
              { metric: "new_uncovered_lines", period: { value: "6" } },
              { metric: "new_duplicated_lines", period: { value: "0" } }
            ]
          },
          {
            key: "o_r:lib/b.js",
            measures: [{ metric: "new_duplicated_lines", value: "14" }]
          }
        ]
      }
    });
    await expect(api.qualityGaps?.(7)).resolves.toEqual([
      "lib/a.js: 6 uncovered new line(s)",
      "lib/b.js: 14 duplicated new line(s)"
    ]);
  });

  it("retries and then fails on an error answer", async () => {
    const server = fake({}, 500);
    const api = createSonar({ projectKey: "o_r", fetch: server.fetch, retries: { attempts: 2, backoffMs: 1 } });
    await expect(api.issues(7)).rejects.toThrow("answered 500");
    expect(server.seen).toHaveLength(2);
  });
});

describe("poll", () => {
  const clock = () => {
    let time = 0;
    return { now: () => time, sleep: async (ms: number) => void (time += ms) };
  };

  it("returns the first answer", async () => {
    let calls = 0;
    const answer = await poll(async () => (++calls === 3 ? "done" : undefined), { timeoutMs: 100_000, ...clock() });
    expect(answer).toBe("done");
  });

  it("gives up when time runs out", async () => {
    let calls = 0;
    const answer = await poll(async () => void calls++, { timeoutMs: 30_000, intervalMs: 10_000, ...clock() });
    expect(answer).toBeUndefined();
    expect(calls).toBe(4);
  });

  it("uses a real timer by default", async () => {
    let calls = 0;
    await expect(poll(async () => (++calls === 2 ? 1 : undefined), { timeoutMs: 1000, intervalMs: 1 })).resolves.toBe(1);
  });

  it("keeps polling through transient check errors when onError is given", async () => {
    const errors: string[] = [];
    let calls = 0;
    const answer = await poll(
      async () => {
        calls += 1;
        if (calls === 1) throw new Error("socket hang up");
        return calls === 3 ? "recovered" : undefined;
      },
      { timeoutMs: 100_000, onError: (err) => errors.push((err as Error).message), ...clock() }
    );
    expect(answer).toBe("recovered");
    expect(errors).toEqual(["socket hang up"]);
    await expect(
      poll(
        async () => {
          throw new Error("fatal");
        },
        { timeoutMs: 1000, ...clock() }
      )
    ).rejects.toThrow("fatal");
  });
});
