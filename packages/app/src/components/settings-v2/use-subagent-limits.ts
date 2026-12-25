// The limits on subagents (at once, per request, spend), shared by today's card and the Signature Agents page.
import { createEffect, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import {
  SUBAGENT_LIMIT_DEFAULTS,
  SUBAGENT_LIMIT_FIELDS,
  parseSubagentLimit,
  parseSubagentLimits,
  readSubagentLimits,
  subagentLimitPatch,
  subagentLimitsChanged,
  subagentLimitsPatch,
  subagentLimitsResetPatch,
  type SubagentLimitKey,
  type SubagentLimits,
} from "./subagent-limits"

const KEYS = SUBAGENT_LIMIT_FIELDS.map((field) => field.key)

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
  const show = (limits: SubagentLimits, keys: readonly SubagentLimitKey[]) =>
    setDraft(Object.fromEntries(keys.map((key) => [key, String(limits[key])])))
  createEffect(
    on(saved, (limits, before) => {
      // A field follows its saved value while it shows the last one, or once what is typed there was saved. Anything
      // else is still being typed, whatever else in the config changed.
      const follows = (key: SubagentLimitKey) => {
        if (!before || draft[key] === String(before[key])) return true
        const parsed = parseSubagentLimit(key, draft[key])
        return parsed.ok && parsed.value === limits[key]
      }
      show(limits, KEYS.filter(follows))
    }),
  )
  const apply = async (patch: Config) => {
    setSaving(true)
    await props.save(patch).finally(() => setSaving(false))
  }
  const save = () => {
    const parsed = parseSubagentLimits(draft)
    if (!parsed.ok) return setError(parsed.message)
    setError(undefined)
    if (!subagentLimitsChanged(props.config, parsed.limits)) return show(saved(), KEYS)
    props.confirm("Save subagent limits?", () => void apply(subagentLimitsPatch(parsed.limits)))
  }
  const reset = () => {
    setError(undefined)
    if (!subagentLimitsChanged(props.config, { ...SUBAGENT_LIMIT_DEFAULTS })) return show(saved(), KEYS)
    props.confirm("Reset subagent limits?", () => {
      // What is typed goes too.
      show(saved(), KEYS)
      void apply(subagentLimitsResetPatch())
    })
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
