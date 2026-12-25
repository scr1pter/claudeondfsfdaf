// The workflow settings form (on or off, ask or allow, the ceilings of one run), shared by today's card and the
// Signature Playbooks page.
import { createEffect, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import {
  CEILING_FIELDS,
  ceilingDefault,
  ceilingText,
  parseCeiling,
  readWorkflowSettings,
  workflowCeilingsPatch,
  workflowCeilingsResetPatch,
  workflowFixed,
  workflowModePatch,
  workflowSwitchPatch,
  type CeilingKey,
  type Ceilings,
  type WorkflowMode,
} from "./workflow-settings-model"

export const MODE_OPTIONS: readonly { value: WorkflowMode; label: string }[] = [
  { value: "ask", label: "Ask before each run" },
  { value: "allow", label: "Run within these limits without asking" },
]

/** Why the switch and the choice are not offered (workflowFixed). */
export const FIXED_TEXT = {
  company: "Your organization manages these settings.",
  file: "Rules in your settings file decide this. To change it, edit permission there.",
}

const KEYS = CEILING_FIELDS.map((field) => field.key)

export function useWorkflowForm(props: {
  config: Config & { locked?: readonly string[] }
  /** Asks first when running work would stop, then applies. */
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const settings = () => readWorkflowSettings(props.config)
  const fixed = () => workflowFixed(props.config)
  const [draft, setDraft] = createStore<Partial<Record<CeilingKey, string>>>({})
  const [error, setError] = createSignal<string>()
  const show = (ceilings: Ceilings, keys: readonly CeilingKey[]) =>
    setDraft(Object.fromEntries(keys.map((key) => [key, ceilingText(ceilings, key)])))
  const [saving, setSaving] = createSignal(false)
  createEffect(
    on(
      () => settings().ceilings,
      (ceilings, before) => {
        // A field follows its saved value while it shows the last one, or once what is typed there was saved. Anything
        // else is still being typed, whatever else in the config changed.
        const follows = (key: CeilingKey) => {
          const typed = draft[key] ?? ""
          if (!before || typed === ceilingText(before, key)) return true
          const parsed = parseCeiling(key, typed)
          return parsed.ok && (parsed.value ?? ceilingDefault(key, ceilings)) === ceilings[key]
        }
        show(ceilings, CEILING_FIELDS.map((field) => field.key).filter(follows))
      },
    ),
  )
  const apply = async (patch: Config) => {
    setSaving(true)
    await props.save(patch).finally(() => setSaving(false))
  }
  // One after the other, each built from what the one before it saved: "Before a run" picked while workflows are being
  // turned off would otherwise turn them on again, because both are `permission.workflow`.
  let last = Promise.resolve()
  const queue = (build: () => Config | undefined) => {
    last = last.then(() => {
      if (fixed()) return
      const patch = build()
      if (patch) return apply(patch)
    })
  }
  const toggle = (next: boolean) => {
    if (next === settings().enabled) return
    props.confirm(`Turn workflows ${next ? "on" : "off"}?`, () =>
      queue(() => workflowSwitchPatch(props.config, next, settings().mode)),
    )
  }
  const pickMode = (mode: WorkflowMode) => {
    if (mode === settings().mode) return
    props.confirm("Change when workflows ask?", () =>
      queue(() => (settings().enabled ? workflowModePatch(props.config, mode) : undefined)),
    )
  }
  const save = () => {
    const result = workflowCeilingsPatch(settings().ceilings, draft)
    if (!result.ok) return setError(result.message)
    setError(undefined)
    if (!result.patch) return show(settings().ceilings, KEYS)
    const patch = result.patch
    props.confirm("Save workflow limits?", () => void apply(patch))
  }
  const reset = () => {
    setError(undefined)
    props.confirm("Reset workflow limits?", () => {
      // What is typed goes too, in spend and tokens as well: a reset leaves what is saved there, not what is typed.
      show(settings().ceilings, KEYS)
      void apply(workflowCeilingsResetPatch())
    })
  }
  return { settings, fixed, draft, setDraft, error, saving, toggle, pickMode, save, reset }
}
