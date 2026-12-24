export * as CodiumUsage from "./codium-usage"

import { Billing } from "@vectordevai/schema/billing"
import type { Task } from "@vectordevai/schema/task"

/** Own usage keeps its normal wording; Codium contributes a label, never a quantity. */
export function withCodium(ownText: string | undefined, codiumSteps = 0) {
  if (!(codiumSteps > 0)) return ownText ?? ""
  return ownText ? `${ownText} + ${Billing.LABEL}` : Billing.LABEL
}

/** Session totals include Codium in unpriced steps; run-guard unknown counts do not. */
export function ownUnpricedSteps(unpricedSteps = 0, codiumSteps = 0) {
  return Math.max(0, unpricedSteps - codiumSteps)
}

/** Shared CLI/TUI task figures. Undefined leaves an ordinary task's existing presentation unchanged. */
export function taskText(task: Pick<Task.Info, "usage" | "costKind" | "measuredCost" | "billing">) {
  const codium = task.usage?.codiumSteps || (task.billing === "codium" || task.costKind === "codium" ? 1 : 0)
  if (!codium) {
    if (!task.usage || task.usage.tokensOwnOnly === true) return
    const cost = task.usage.cost
      ? `$${task.usage.cost.toFixed(4)}${task.costKind === "unknown" || task.usage.unpricedSteps ? " + unpriced" : ""}`
      : task.costKind === "plan"
        ? "covered by plan"
        : task.costKind === "free"
          ? "free model"
          : "cost unknown"
    return ["tokens unavailable", cost]
  }
  if (!task.usage) {
    const own = task.measuredCost
      ? `$${task.measuredCost.toFixed(4)} reported${task.costKind === "unknown" ? " + unpriced" : ""}`
      : task.costKind === "unknown"
        ? "cost unknown"
        : task.costKind === "plan"
          ? "covered by plan"
          : task.costKind === "free"
            ? "free model"
            : undefined
    return [withCodium(own, codium)]
  }
  // An old task observation cannot partition mixed tokens or unpriced steps.
  const legacy = task.usage.tokensOwnOnly !== true
  const unknown = task.costKind === "unknown" || (!legacy && ownUnpricedSteps(task.usage.unpricedSteps, codium) > 0)
  const ownCost = task.usage.cost
    ? `$${task.usage.cost.toFixed(4)}${unknown ? " + unpriced" : ""}`
    : unknown
      ? "cost unknown"
      : task.costKind === "plan"
        ? "covered by plan"
        : task.costKind === "free"
          ? "free model"
          : undefined
  const tokens = !legacy && task.usage.total ? `${task.usage.total.toLocaleString("en-US")} tokens` : undefined
  return [withCodium(tokens, codium), ...(ownCost ? [withCodium(ownCost, codium)] : [])]
}

const AT_WORK = new Set<Task.Status>(["queued", "running", "waiting_on_user"])

/**
 * A conversation's limits, without the subagent spend while the request paid nothing in dollars and every agent at work
 * runs on Codium, whose usage is a share of the month. A workflow run names no model: its agents do when they are
 * listed too, else what its steps were billed to.
 */
export function limits(
  value: Task.Limits,
  tasks: readonly Pick<Task.Info, "id" | "status" | "model" | "billing" | "costKind" | "workflow">[],
): Task.Limits {
  const spend = value.spend
  if (!spend || spend.spentUsd > 0 || spend.unknownSteps > 0 || spend.stopped) return value
  const working = tasks.filter((task) => AT_WORK.has(task.status))
  const listed = working.length ? working : tasks
  const agents = listed.filter(
    (task) =>
      task.workflow?.role !== "run" ||
      !listed.some((item) => item.workflow?.role === "agent" && item.workflow.runID === task.id),
  )
  const codium = Billing.onlyCodium(
    agents.map((task) => {
      if (task.workflow?.role === "run")
        return { model: Billing.of(task) && task.costKind !== "unknown" ? Billing.CODIUM_PROVIDER_ID : undefined }
      return { model: task.model?.providerID }
    }),
  )
  return codium ? { ...value, spend: undefined } : value
}

type BillingMessage = Parameters<typeof Billing.of>[0] & { role?: string }
export type Aggregate = Parameters<typeof Billing.of>[0] & {
  codiumSteps?: number
  subagentCodiumSteps?: number
  tokensOwnOnly?: boolean
  subagentTokensOwnOnly?: boolean
}

/** Evidence of Codium activity never certifies the token aggregates beside it. */
export function hasCodium(
  source: Aggregate | undefined,
  messages: readonly BillingMessage[] = [],
  children: readonly Aggregate[] = [],
): boolean {
  return Boolean(
    (source?.codiumSteps ?? 0) > 0 ||
      (source?.subagentCodiumSteps ?? 0) > 0 ||
      (source && Billing.of(source)) ||
      messages.some((message) => message.role === "assistant" && Billing.of(message)) ||
      children.some((child) => hasCodium(child)),
  )
}
