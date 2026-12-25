// The Vectorscope review settings (on or off, the model and its variant), shared by today's card and the Signature
// Vectorscope page: the draft until it is saved, and what the engine answered.
import { createEffect, createMemo, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import { MIN_CONTEXT } from "@vectordevai/core/review/plan"
import type { ModelSelectorModelState } from "@/components/dialog-select-model"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { formatServerError } from "@/utils/server-errors"
import type { useRunningWork } from "./use-running-work"
import {
  readVectorScope,
  vectorScopeDraft,
  vectorScopeKey,
  vectorScopeLocked,
  vectorScopeOwner,
  vectorScopePatch,
  type VectorScopeSettings,
} from "./vectorscope-model"

/** Whether this person may change the review settings on this server, and the save that checks it again. */
export function useVectorScopeAccess(work: Pick<ReturnType<typeof useRunningWork>, "capabilities" | "owner" | "ownerCheck">) {
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const owner = () => vectorScopeOwner(work.ownerCheck(), serverSDK(), work.ownerCheck.loading)
  return {
    offered: () =>
      work.capabilities().subagentLimits &&
      work.owner() === true &&
      owner() &&
      work.capabilities().vectorscopeSettings &&
      serverSync().globalConfig()?.experimental?.vectorscope === true,
    save: async (patch: Config) => {
      if (!owner()) throw new Error("Owner access for this server is not available. Reopen Settings.")
      const result = await serverSync().updateConfig(patch)
      if (!result.data) throw new Error("The engine returned no saved settings.")
      return result.data
    },
  }
}

export function useVectorScope(props: {
  config: (Config & { locked?: readonly string[] }) | undefined
  save: (patch: Config) => Promise<Config>
}) {
  const models = useModels()
  const language = useLanguage()
  let disposed = false
  onCleanup(() => {
    disposed = true
  })
  const saved = createMemo(() => readVectorScope(props.config))
  const [state, setState] = createStore({
    draft: { model: "", variant: "", disabled: false } as VectorScopeSettings,
    base: "",
    pending: false,
    error: "",
    saved: false,
  })
  const dirty = () => vectorScopeKey(state.draft) !== state.base
  const locked = () => vectorScopeLocked(props.config?.locked ?? [])
  const inactive = () => disposed || !saved() || state.pending || locked()
  createEffect(
    on(saved, (value) => {
      if (!value || state.pending || (state.base && dirty())) return
      setState({ draft: value, base: vectorScopeKey(value) })
    }),
  )
  const current = () => models.list().find((model) => `${model.provider.id}/${model.id}` === state.draft.model)
  const variants = () => [
    { value: "", label: "Default" },
    ...Object.keys(current()?.variants ?? {}).map((value) => ({ value, label: value })),
    ...(state.draft.variant && !(state.draft.variant in (current()?.variants ?? {}))
      ? [{ value: state.draft.variant, label: `Unavailable: ${state.draft.variant}` }]
      : []),
  ]
  const picker: ModelSelectorModelState = {
    list: () => models.list().filter((model) => model.capabilities.toolcall && model.limit.context >= MIN_CONTEXT),
    visible: models.visible,
    current,
    set: (key) => {
      if (!key || inactive()) return
      setState({
        draft: { ...state.draft, model: `${key.providerID}/${key.modelID}`, variant: "" },
        error: "",
        saved: false,
      })
    },
  }
  const change = (patch: Partial<VectorScopeSettings>) => {
    if (inactive()) return
    const next = vectorScopeDraft(state.draft, patch)
    if (next) setState({ draft: next, error: "", saved: false })
  }
  const apply = async () => {
    if (inactive() || !dirty()) return
    const request = { ...state.draft }
    setState({ pending: true, error: "", saved: false })
    await props
      .save(vectorScopePatch(request))
      .then((config) => {
        if (disposed) return
        const actual = readVectorScope(config)!
        if (vectorScopeKey(actual) !== vectorScopeKey(request)) {
          setState("error", "The engine kept different settings. Discard your changes to view the saved values.")
          return
        }
        setState({ draft: actual, base: vectorScopeKey(actual), saved: true })
      })
      .catch((error: unknown) => {
        if (!disposed) setState("error", formatServerError(error, language.t))
      })
      .finally(() => {
        if (!disposed) setState("pending", false)
      })
  }
  const discard = () => {
    const value = saved()
    if (value) setState({ draft: value, base: vectorScopeKey(value), error: "", saved: false })
  }
  return { state, dirty, locked, inactive, current, variants, picker, change, apply, discard }
}
