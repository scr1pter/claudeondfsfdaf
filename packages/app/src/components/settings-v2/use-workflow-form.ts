// The workflow settings form (on or off, ask or allow, the ceilings of one run), shared by today's card and the
// Signature Playbooks page.
import { createEffect, createSignal, on } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import {
  CEILING_FIELDS,
  ceilingText,
  readWorkflowSettings,
  workflowCeilingsPatch,
  workflowCeilingsResetPatch,
  workflowModePatch,
  workflowSwitchPatch,
  type CeilingKey,
  type WorkflowMode,
} from "./workflow-settings-model"

export const MODE_OPTIONS: readonly { value: WorkflowMode; label: string }[] = [
  { value: "ask", label: "Ask before each run" },
  { value: "allow", label: "Run within these limits without asking" },
]

export function useWorkflowForm(props: {
  config: Config
  /** Asks first when running work would stop, then applies. */
  confirm: (title: string, apply: () => void) => void
  save: (patch: Config) => Promise<void>
}) {
  const settings = () => readWorkflowSettings(props.config)
  const [draft, setDraft] = createStore<Partial<Record<CeilingKey, string>>>({})
  const [error, setError] = createSignal<string>()
  const [saving, setSaving] = createSignal(false)
  createEffect(
    on(
      () => settings().ceilings,
      (ceilings) =>
        setDraft(Object.fromEntries(CEILING_FIELDS.map((field) => [field.key, ceilingText(ceilings, field.key)]))),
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
    if (!result.patch) return
    const patch = result.patch
    props.confirm("Save workflow limits?", () => void apply(patch))
  }
  const reset = () => {
    setError(undefined)
    props.confirm("Reset workflow limits?", () => void apply(workflowCeilingsResetPatch()))
  }
  return { settings, draft, setDraft, error, saving, toggle, pickMode, save, reset }
}
