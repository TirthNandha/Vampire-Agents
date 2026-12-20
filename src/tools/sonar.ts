import { retry, type RetryOptions } from "./exec.js";

export interface SonarIssue {
  rule: string;
  message: string;
  file: string;
  line: number | undefined;
  severity: string;
}

export interface Gate {
  status: "OK" | "ERROR";
  /** The conditions that failed, such as new_coverage 40 (needs 80). */
  failed: string[];
}

export class SonarError extends Error {
  override name = "SonarError";
}

export interface Sonar {
  /** Undefined until SonarQube has analysed this exact commit of the pull request. */
  gate(pullRequest: number, sha: string): Promise<Gate | undefined>;
  issues(pullRequest: number): Promise<SonarIssue[]>;
  /** Files with uncovered or duplicated new lines on a pull request, when the gate failed without rule issues. */
  qualityGaps?(pullRequest: number): Promise<string[]>;
}

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;

export function createSonar(options: {
  projectKey: string;
  token?: string | undefined;
  fetch?: Fetch;
  retries?: RetryOptions;
  host?: string;
}): Sonar {
  const { projectKey, token, fetch: request = fetch, retries, host = "https://sonarcloud.io" } = options;

  const get = <T>(path: string, params: Record<string, string>): Promise<T> =>
    retry(async () => {
      const response = await request(`${host}/api/${path}?${new URLSearchParams(params)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(30_000)
      });
      if (!response.ok) {
        throw new SonarError(`SonarQube ${path} answered ${response.status}`);
      }
      return (await response.json()) as T;
    }, retries);

  return {
    async gate(pullRequest, sha) {
      const list = await get<{
        pullRequests: { key: string; commit?: { sha?: string }; status?: { qualityGateStatus?: string } }[];
      }>("project_pull_requests/list", { project: projectKey });
      const found = list.pullRequests.find((entry) => entry.key === String(pullRequest));
      const status = found?.status?.qualityGateStatus;
      if (found?.commit?.sha !== sha || (status !== "OK" && status !== "ERROR")) return undefined;
      const { projectStatus } = await get<{
        projectStatus: {
          conditions: { status: string; metricKey: string; actualValue: string; errorThreshold: string }[];
        };
      }>("qualitygates/project_status", { projectKey, pullRequest: String(pullRequest) });
      return {
        status,
        failed: projectStatus.conditions
          .filter((condition) => condition.status === "ERROR")
          .map((c) => `${c.metricKey} ${c.actualValue} (limit ${c.errorThreshold})`)
      };
    },

    async issues(pullRequest) {
      const { issues } = await get<{
        issues: { rule: string; message: string; component: string; line?: number; severity: string }[];
      }>("issues/search", {
        componentKeys: projectKey,
        pullRequest: String(pullRequest),
        resolved: "false",
        ps: "100"
      });
      return issues.map(({ rule, message, component, line, severity }) => ({
        rule,
        message,
        file: component.slice(component.indexOf(":") + 1),
        line,
        severity
      }));
    },

    async qualityGaps(pullRequest) {
      const { components = [] } = await get<{
        components?: {
          key: string;
          path?: string;
          measures?: { metric: string; value?: string; period?: { value?: string } }[];
        }[];
      }>("measures/component_tree", {
        component: projectKey,
        pullRequest: String(pullRequest),
        metricKeys: "new_uncovered_lines,new_duplicated_lines",
        strategy: "leaves",
        ps: "100"
      });
      const gaps: string[] = [];
      for (const entry of components) {
        const file = entry.path ?? entry.key.slice(entry.key.indexOf(":") + 1);
        for (const measure of entry.measures ?? []) {
          const count = Number(measure.period?.value ?? measure.value ?? 0);
          if (count > 0) {
            const kind = measure.metric === "new_uncovered_lines" ? "uncovered new line(s)" : "duplicated new line(s)";
            gaps.push(`${file}: ${count} ${kind}`);
          }
        }
      }
      return gaps;
    }
  };
}
