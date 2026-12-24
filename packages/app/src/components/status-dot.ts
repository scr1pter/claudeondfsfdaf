// What the status button's dot says: today's two (status-popover.tsx) and the Signature chip
// (signature/screens/session-dialogs/status-chip.tsx).
import type { McpStatus } from "@vectordevai/sdk/v2/client"

/** The worst of the MCP servers: one that failed, or one that waits for a sign-in. */
export function mcpIssue(servers: Record<string, McpStatus> | undefined) {
  const all = Object.values(servers ?? {}).map((item) => item.status)
  if (all.some((status) => status === "failed" || status === "needs_client_registration")) return "critical" as const
  if (all.includes("needs_auth")) return "warning" as const
}

/** One color at a time: an unreachable server is critical, and one not heard from yet is neither good nor bad. */
export function statusDotColor(state: {
  ready: boolean | undefined
  healthy: boolean
  serverHealth: boolean | undefined
  issue?: "critical" | "warning"
}) {
  const answers = state.ready && state.serverHealth === true
  return {
    "bg-icon-success-base": answers && state.healthy,
    "bg-icon-warning-base": answers && state.issue === "warning",
    "bg-icon-critical-base": state.serverHealth === false || (answers && state.issue === "critical"),
    "bg-border-weak-base": state.serverHealth === undefined || (state.serverHealth && !state.ready),
  }
}
