export * as Billing from "./billing.js"

import { Schema } from "effect"

/** Vector Codium's provider id. It stays "vector-plan" in storage and on the wire; people see "Vector Codium". */
export const CODIUM_PROVIDER_ID = "vector-plan"

/** What Vector shows for work on a Vector Codium model, in place of its tokens and dollars. */
export const LABEL = "Codium"

/** How a step, message or request was billed, when not by its own tokens: "codium" is the account's Codium plan. */
export const Kind = Schema.Literal("codium").annotate({ identifier: "Billing.Kind" })
export type Kind = typeof Kind.Type

export const isCodium = (providerID?: string) => providerID === CODIUM_PROVIDER_ID

/**
 * True when every agent of a workflow plan, its checkers included, runs on Vector Codium, whose usage is a share of the
 * month: its ceilings then name no tokens or dollars. A connector's stage starts no agent; a stage without a model may
 * run on any account.
 */
export const onlyCodium = (stages: readonly { kind?: string; model?: string; verify?: { model?: string } }[]) => {
  const models = stages.flatMap((stage) =>
    stage.kind === "connect" ? [] : [stage.model, ...(stage.verify?.model ? [stage.verify.model] : [])],
  )
  // "codium:default" and its like are a Playbook's roles: a model of the plan that the engine has yet to name.
  return models.length > 0 && models.every((model) => isCodium(model?.split("/")[0]) || model?.startsWith("codium:"))
}

// The flag first; else the provider id (an in-flight message, or a record written before the flag existed).
// For display only: accounting reads a record's stored flag alone. Records written before the flag were counted as
// ordinary steps and are not backfilled, so reading one as Codium when it is reverted would subtract a Codium step
// that was never added.
export const of = (x: { billing?: string; providerID?: string; model?: { providerID?: string } }) =>
  x.billing === "codium" || isCodium(x.providerID ?? x.model?.providerID) ? ("codium" as const) : undefined

/** Positive attribution for public per-message usage; absence of Codium is not proof of own usage. */
export const hasOwnIdentity = (x: Parameters<typeof of>[0]) => {
  const providerID = x.providerID ?? x.model?.providerID
  return !of(x) && Boolean(providerID?.trim()) && providerID === providerID?.trim()
}
