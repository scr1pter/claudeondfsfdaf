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

// Each tool's rule for an input no narrower rule names, and the narrower rules after it, in their order: as in the
// engine the last one that fits decides. Left out is one that a later rule replaces, and one that says again what the
// rules before it leave. With no rule at all a tool asks.
export function toolDefaults(ruleset: readonly PermissionRule[]) {
  return PERMISSION_TOOLS.map((tool) => {
    const own = ruleset.filter((rule) => Wildcard.match(tool, rule.permission))
    const index = own.findLastIndex((rule) => Wildcard.covers(rule.pattern, "*"))
    const action = own[index]?.action ?? "ask"
    const narrower = own
      .slice(index + 1)
      .filter((rule, at, rules) => !rules.slice(at + 1).some((later) => Wildcard.covers(later.pattern, rule.pattern)))
    return {
      tool,
      action,
      rules: narrower
        .filter(
          (rule, at) =>
            rule.action !== action ||
            narrower
              .slice(0, at)
              .some(
                (before) => before.action !== action && Wildcard.overlap(before.pattern, rule.pattern)?.length !== 0,
              ),
        )
        .map((rule) => ({ pattern: rule.pattern, action: rule.action })),
    }
  })
}
