import { createSimpleContext } from "@vectordevai/ui/context"
import { useLocation } from "@solidjs/router"
import { createEffect, createSignal, untrack } from "solid-js"
import { useSignature } from "@/signature/flag"
import { planModeRouteScope, sentDrafts, shouldResetPlanMode } from "./plan-mode-scope"

export const PLAN_MODE_INSTRUCTION = [
  "PLAN MODE is ON.",
  "Do not create, edit, delete, rename, or overwrite files.",
  "Do not run shell commands or use tools that mutate the workspace.",
  "You may inspect the request, reason about the repository, identify relevant files, list risks, and propose a concise implementation plan.",
  "If the user asks for code changes, explain exactly what you would change and wait for the user to exit Plan Mode before making edits.",
].join(" ")

export const { use: usePlanMode, provider: PlanModeProvider } = createSimpleContext({
  name: "PlanMode",
  gate: false,
  init: () => {
    // Plan mode is deliberately ephemeral. Persisting it across launches made
    // ordinary build prompts silently inherit read-only behavior from an old
    // task, which is both surprising and difficult to diagnose.
    const [enabled, setEnabledSignal] = createSignal(false)
    const location = useLocation<unknown>()
    let activeScope = planModeRouteScope(location.pathname, location.search)
    // In the new design Settings and the other places are pages, and every new session has a Plan of its own: it is
    // again as it was in a draft, and in a conversation that only a place stood over.
    const signature = useSignature()
    const address = () => `${location.pathname}?${location.query.draftId ?? ""}`
    const plans = new Map<string, boolean>()
    const draft = () => (location.pathname === "/new-session" ? String(location.query.draftId ?? "") : undefined)
    const shown = { at: address(), page: address(), draft: draft() }

    createEffect(() => {
      const next = planModeRouteScope(location.pathname, location.search)
      const at = address()
      const moved = at !== shown.at
      const place = location.pathname.startsWith("/place/")
      if (moved) plans.set(shown.at, untrack(enabled))
      // A chat opened beside a draft is not the one its message makes.
      const beside = untrack(signature) && !!shown.draft && !sentDrafts.has(shown.draft)
      if (shouldResetPlanMode(activeScope, next) || (moved && beside)) setEnabledSignal(false)
      if (moved && untrack(signature) && (draft() !== undefined || (!place && at === shown.page)))
        setEnabledSignal(plans.get(at) ?? false)
      activeScope = next
      shown.at = at
      shown.draft = draft()
      if (!place) shown.page = at
    })

    return {
      enabled,
      setEnabled: setEnabledSignal,
      toggle: () => setEnabledSignal((value) => !value),
    }
  },
})
