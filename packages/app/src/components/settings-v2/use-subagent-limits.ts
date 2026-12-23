// The limits on subagents (at once, per request, spend), shared by today's card and the Signature Agents page.
import { createEffect, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import {
  SUBAGENT_LIMIT_DEFAULTS,
  parseSubagentLimit,
  parseSubagentLimits,
  readSubagentLimits,
  subagentLimitPatch,
  subagentLimitsChanged,
  subagentLimitsPatch,
  subagentLimitsResetPatch,
  type SubagentLimitKey,
} from "./subagent-limits"

export function useSubagentLimits(props: {
  config: Config
  /** Asks first when running work would stop, then applies. */
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const saved = () => readSubagentLimits(props.config)
  const [draft, setDraft] = createStore<Record<SubagentLimitKey, string>>({ running: "", perRequest: "", usd: "" })
  const [error, setError] = createSignal<string>()
  const [saving, setSaving] = createSignal(false)
  createEffect(
    on(saved, (limits) =>
      setDraft({ running: String(limits.running), perRequest: String(limits.perRequest), usd: String(limits.usd) }),
    ),
  )
  const apply = async (patch: Config) => {
    setSaving(true)
    await props.save(patch).finally(() => setSaving(false))
  }
  const save = () => {
    const parsed = parseSubagentLimits(draft)
    if (!parsed.ok) return setError(parsed.message)
    setError(undefined)
    if (!subagentLimitsChanged(props.config, parsed.limits)) return
    props.confirm("Save subagent limits?", () => void apply(subagentLimitsPatch(parsed.limits)))
  }
  const reset = () => {
    setError(undefined)
    if (!subagentLimitsChanged(props.config, { ...SUBAGENT_LIMIT_DEFAULTS })) return
    props.confirm("Reset subagent limits?", () => void apply(subagentLimitsResetPatch()))
  }
  // One after the other: two updates at once can overwrite each other in the engine's config file.
  let last = Promise.resolve()
  /** Saves one limit and leaves the others as they are. False when the text is not a value the engine takes. */
  const pick = (key: SubagentLimitKey, input: string) => {
    const parsed = parseSubagentLimit(key, input)
    setError(parsed.ok ? undefined : parsed.message)
    if (!parsed.ok) return false
    if (saved()[key] === parsed.value) return true
    // Only this limit: another one picked a moment ago may still be on its way.
    props.confirm("Save subagent limits?", () => {
      last = last.then(() => apply(subagentLimitPatch(key, parsed.value)))
    })
    return true
  }
  const changed = () => subagentLimitsChanged(props.config, { ...SUBAGENT_LIMIT_DEFAULTS })
  return { saved, changed, draft, setDraft, error, setError, saving, save, reset, pick }
}
