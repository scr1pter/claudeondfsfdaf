import type { Agent, PermissionRule } from "@vectordevai/sdk/v2/client"
import { Wildcard } from "@vectordevai/core/util/wildcard"

// The tools Settings › Permissions shows a rule for, in the order the settings strings list them.
export const PERMISSION_TOOLS = [
  "read",
  "edit",
  "glob",
  "grep",
  "list",
  "bash",
  "task",
  "skill",
  "lsp",
  "todowrite",
  "webfetch",
  "websearch",
  "external_directory",
  "doom_loop",
] as const

// A permission's name on the page: its title where the strings have one, else the permission's own name, as for an MCP
// tool such as github_create_issue, terminal or workflow. The app's translator answers a key it has no string for with
// undefined, not with the key.
export function permissionTitle(permission: string, translate: (key: string) => string | undefined) {
  return translate(`settings.permissions.tool.${permission}.title`) || permission
}

// The agent whose rules the page shows: Build, else the first agent a person can pick.
export function permissionAgent(agents: readonly Agent[]) {
  return (
    agents.find((agent) => agent.name === "build") ??
    agents.find((agent) => agent.mode !== "subagent" && agent.hidden !== true)
  )
}

// Each tool's rule for an input no narrower rule names, and the narrower rules after it that decide otherwise. As in
// the engine the last matching rule decides, so a narrower rule before the deciding one is overridden; with no rule at
// all a tool asks.
export function toolDefaults(ruleset: readonly PermissionRule[]) {
  return PERMISSION_TOOLS.map((tool) => {
    const index = ruleset.findLastIndex((rule) => rule.pattern === "*" && Wildcard.match(tool, rule.permission))
    const action = index === -1 ? "ask" : ruleset[index]!.action
    const narrower = new Map(
      ruleset
        .slice(index + 1)
        .filter((rule) => rule.pattern !== "*" && Wildcard.match(tool, rule.permission))
        .map((rule) => [rule.pattern, rule.action] as const),
    )
    return {
      tool,
      action,
      rules: Array.from(narrower, (entry) => ({ pattern: entry[0], action: entry[1] })).filter(
        (rule) => rule.action !== action,
      ),
    }
  })
}
