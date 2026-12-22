import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_MODEL } from "./models.js";
import { FIXER_MODEL } from "./tools/tirion.js";

export type FriendId = "phoebe" | "ross" | "rachel" | "monica" | "joey" | "chandler";

/** Real Omega runtime entities in Vampires-Agents (workflows, agents, and supervised CLI subagent). */
export type WorkerId =
  | "night-shift"
  | "triage"
  | "maintainer"
  | "night-shift-item"
  | "tirion"
  | "reporter";

export type WorkerState = "toiling" | "communicating" | "waiting" | "resting" | "alert";
export type ToolOrigin = "provided" | "builtin";
export type ToolCategory = "omega_workflow" | "mcp_provided" | "omega_builtin" | "tirion_builtin";
export type MessageChannel = "handoff" | "prompt" | "verdict" | "workflow" | "gate" | "model";
export type FriendProp = "guitar" | "plug" | "board" | "mug" | "spray" | "sandwich" | "papers" | "laptop";

export interface CrewBlueprint {
  id: WorkerId;
  friend: FriendId;
  name: string;
  omegaRole: string;
  kind: "omega_workflow" | "omega_agent" | "omega_subagent";
  model: string;
  defaultProp: FriendProp;
}

export const CREW_BLUEPRINTS: readonly CrewBlueprint[] = [
  {
    id: "night-shift",
    friend: "phoebe",
    name: "Phoebe",
    omegaRole: "defineWorkflow('night-shift')",
    kind: "omega_workflow",
    model: "Omega Workflow",
    defaultProp: "guitar"
  },
  {
    id: "triage",
    friend: "ross",
    name: "Ross",
    omegaRole: "agent('triage')",
    kind: "omega_agent",
    model: AGENT_MODEL,
    defaultProp: "board"
  },
  {
    id: "maintainer",
    friend: "rachel",
    name: "Rachel",
    omegaRole: "agent('maintainer')",
    kind: "omega_agent",
    model: "Approval Handoff",
    defaultProp: "mug"
  },
  {
    id: "night-shift-item",
    friend: "monica",
    name: "Monica",
    omegaRole: "defineWorkflow('night-shift-item')",
    kind: "omega_workflow",
    model: "Omega Workflow",
    defaultProp: "spray"
  },
  {
    id: "tirion",
    friend: "joey",
    name: "Joey",
    omegaRole: "SubagentSupervisor('tirion') + SpendBudgetLedger",
    kind: "omega_subagent",
    model: FIXER_MODEL,
    defaultProp: "sandwich"
  },
  {
    id: "reporter",
    friend: "chandler",
    name: "Chandler",
    omegaRole: "agent('reporter')",
    kind: "omega_agent",
    model: AGENT_MODEL,
    defaultProp: "papers"
  }
];

export interface ToolSeed {
  name: string;
  label: string;
  origin: ToolOrigin;
  category: ToolCategory;
  owner: WorkerId;
  server?: string | undefined;
  description: string;
}

const seed = (
  name: string,
  label: string,
  origin: ToolOrigin,
  category: ToolCategory,
  owner: WorkerId,
  description: string
): ToolSeed => ({ name, label, origin, category, owner, description });

export const PROVIDED_OMEGA_TOOLS: readonly ToolSeed[] = ([
  ["scout", "scout", "night-shift", "Omega night workflow step: runs audit, outdated, dependency tree and Node EOL checks."],
  ["drain", "drain", "night-shift", "Omega night workflow step: drains ranked queue with atomic crash-safe checkpoints."],
  ["report", "report", "reporter", "Omega night workflow step: writes verified morning handover report and Friends comic."],
  ["upgrade", "upgrade", "night-shift-item", "Omega item workflow step: creates isolated nightshift/* worktree and upgrades package."],
  ["test", "test", "night-shift-item", "Omega item workflow step: runs target test suite and diffs failures against baseline."],
  ["fix", "fix", "tirion", "Omega item workflow step: dispatches Tirion in build mode with test-integrity guard."],
  ["draft_pr", "draft-pr", "night-shift-item", "Omega item workflow step: pushes branch and opens idempotent draft pull request."],
  ["gate", "gate", "night-shift-item", "Omega item workflow step: polls GitHub Actions CI and SonarQube Cloud quality gate."],
  ["ci_fix", "ci-fix", "tirion", "Omega item workflow step: dispatches Tirion to repair failing GitHub Actions CI."],
  ["sonar_fix", "sonar-fix", "tirion", "Omega item workflow step: dispatches Tirion to resolve SonarQube PR gate issues."],
  ["publish", "publish", "night-shift-item", "Omega item workflow step: marks green PR ready or flags draft needs-human."]
] as const).map(([n, l, owner, desc]) => seed(n, l, "provided", "omega_workflow", owner, desc));

export const BUILTIN_TOOL_SEEDS: readonly ToolSeed[] = [
  ...(
    [
      ["omega_handoff", "omega_handoff", "triage", "Omega built-in handoff tool (recipe 45): escalates risky upgrades to Maintainer."],
      ["omega_llm_generate", "chatCompletionsModel", "triage", "Omega built-in Gemini model turn generator for Triage and Reporter agents."],
      ["omega_subagent_supervisor", "SubagentSupervisor", "night-shift", "Omega built-in CLI supervisor & LocalSandbox (recipe 52) isolating Tirion runs."],
      ["omega_spend_ledger", "SpendBudgetLedger", "tirion", "Omega built-in budget ledger (recipe 09) enforcing $1/item and $20/night caps."]
    ] as const
  ).map(([n, l, owner, desc]) => seed(n, l, "builtin", "omega_builtin", owner, desc)),
  ...(
    [
      ["read_slice", "Tirion built-in tool: reads exact source file slices inside the target repository."],
      ["grep", "Tirion built-in tool: searches target source text with regex."],
      ["glob", "Tirion built-in tool: finds target files by glob pattern."],
      ["shell", "Tirion built-in tool: runs sandboxed test, build and git commands."],
      ["apply_patch", "Tirion built-in tool: applies atomic search/replace edits in the worktree."],
      ["write_file", "Tirion built-in tool: writes or replaces files in the worktree."],
      ["definition_search", "Tirion built-in code-graph symbol definition lookup."],
      ["reference_search", "Tirion built-in code-graph symbol reference lookup."],
      ["repo_map", "Tirion built-in semantic repository mapper."],
      ["list_dir", "Tirion built-in directory inspector."]
    ] as const
  ).map(([n, desc]) => seed(n, n, "builtin", "tirion_builtin", "tirion", desc))
];

const MCP_DESCRIPTIONS: Readonly<Record<string, string>> = {
  mcp__sonarqube__get_project_quality_gate_status: "Provided SonarQube MCP tool: reads PR quality gate conditions.",
  mcp__sonarqube__search_sonar_issues_in_projects: "Provided SonarQube MCP tool: lists issues on the target project.",
  mcp__sonarqube__show_rule: "Provided SonarQube MCP tool: inspects SonarQube rule docs and compliant examples.",
  mcp__sonarqube__get_component_measures: "Provided SonarQube MCP tool: reads coverage and duplication metrics.",
  mcp__sonarqube__get_file_coverage_details: "Provided SonarQube MCP tool: inspects line-by-line uncovered branches."
};

/** Discovers MCP tools provisioned for Tirion in config/tirion-settings.toml or tirion-home without mutating disk. */
export function discoverProvidedMcpTools(cwd: string, stateDir: string): ToolSeed[] {
  const files = [join(cwd, "config", "tirion-settings.toml"), join(stateDir, "tirion-home", "config", "user-settings.toml")];
  const found = new Map<string, ToolSeed>();
  for (const file of files) {
    if (!existsSync(file)) continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    let currentServer: string | undefined;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      const header = /^\[mcp\.servers\.([\w-]+)\]$/.exec(line);
      if (header) {
        currentServer = header[1];
        continue;
      }
      if (line.startsWith("[") && line.endsWith("]")) {
        currentServer = undefined;
        continue;
      }
      if (currentServer && line.startsWith("enabled_tools")) {
        for (const match of line.matchAll(/"([^"]+)"/g)) {
          const shortName = match[1];
          if (!shortName) continue;
          const fullName = shortName.startsWith("mcp__") ? shortName : `mcp__${currentServer}__${shortName}`;
          found.set(fullName, {
            name: fullName,
            label: `${currentServer}:${shortName}`,
            origin: "provided",
            category: "mcp_provided",
            owner: "tirion",
            server: currentServer,
            description: MCP_DESCRIPTIONS[fullName] ?? `Provided ${currentServer} MCP tool (${shortName}).`
          });
        }
      }
      let cursor = 0;
      const prefix = "MCP(mcp__";
      while (cursor < line.length) {
        const start = line.indexOf(prefix, cursor);
        if (start === -1) break;
        const innerStart = start + prefix.length;
        const end = line.indexOf(")", innerStart);
        if (end === -1) break;
        cursor = end + 1;
        const inner = line.slice(innerStart, end);
        const sep = inner.indexOf("__");
        if (sep <= 0 || sep + 2 >= inner.length) continue;
        const server = inner.slice(0, sep);
        const shortName = inner.slice(sep + 2);
        if (!/^[\w-]+$/.test(server) || !/^[\w-]+$/.test(shortName)) continue;
        const fullName = `mcp__${server}__${shortName}`;
        if (!found.has(fullName)) {
          found.set(fullName, {
            name: fullName,
            label: `${server}:${shortName}`,
            origin: "provided",
            category: "mcp_provided",
            owner: "tirion",
            server,
            description: MCP_DESCRIPTIONS[fullName] ?? `Provided ${server} MCP tool (${shortName}).`
          });
        }
      }
    }
  }
  return [...found.values()];
}
