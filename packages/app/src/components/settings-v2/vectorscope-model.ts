import type { Config } from "@vectordevai/sdk/v2/client"

export type VectorScopeSettings = { model: string; variant: string; disabled: boolean }

// What the card governs. agent.vectorscope is read only for the reviews the VectorScope service runs itself
// (ReviewModel.resolveReviewModel with the VectorScope identity): Local reviews, Code review after each task and
// connected reviews. The Pull requests review and `vector review` resolve the Review subagent's model and run with
// VectorScope off, so the copy says so rather than promising to cover every VectorScope-named review.
export const VECTORSCOPE_CARD_DESCRIPTION =
  "Choose the model for the reviews VectorScope runs itself, such as Local reviews and Code review after each task. Pull request reviews and the vector review command use the Review subagent's model instead."
export const VECTORSCOPE_ENABLE_DESCRIPTION =
  "Turning reviews off stops new reviews that VectorScope runs itself. Pull request reviews and vector review still run, on the Review subagent's model."

export function readVectorScope(config: Config | undefined): VectorScopeSettings | undefined {
  if (!config) return
  const entry = config.agent?.vectorscope
  const model = entry?.model?.trim() ?? ""
  return { model, variant: model ? (entry?.variant?.trim() ?? "") : "", disabled: entry?.disable === true }
}

export function vectorScopePatch(settings: VectorScopeSettings): Config {
  return {
    agent: {
      vectorscope: {
        model: settings.model.trim(),
        variant: settings.model.trim() ? settings.variant.trim() : "",
        disable: settings.disabled,
      },
    },
  }
}

export function vectorScopeKey(settings: VectorScopeSettings) {
  return JSON.stringify([settings.model, settings.variant, settings.disabled])
}

/** A controlled option may report its current value while its catalog refreshes. */
export function vectorScopeDraft(settings: VectorScopeSettings, patch: Partial<VectorScopeSettings>) {
  const next = { ...settings, ...patch }
  return vectorScopeKey(next) === vectorScopeKey(settings) ? undefined : next
}

export function vectorScopeLocked(paths: readonly string[]) {
  return paths.some((path) =>
    [
      "agent",
      "agent.vectorscope",
      "agent.vectorscope.model",
      "agent.vectorscope.variant",
      "agent.vectorscope.disable",
    ].includes(path),
  )
}

export function vectorScopeOwner<T>(proof: { sdk: T; provedOwner: boolean } | undefined, current: T, loading: boolean) {
  return proof !== undefined && !loading && proof.sdk === current && proof.provedOwner === true
}
