// The open session's plan, worked out from its messages (core's fold), and the comments that wait in the composer.
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { Option } from "effect"
import { createEffect, createMemo, type Accessor } from "solid-js"
import { usePrompt } from "@/context/prompt"
import { useSync } from "@/context/sync"

export type PlanSession = { id: string; directory: string }

export type UsePlan = {
  session: Accessor<PlanSession | undefined>
  view: Accessor<Plan.View>
  /** The messages that hold the plan are not here yet. */
  loading: Accessor<boolean>
  /** Comments waiting in the composer, by step id. */
  comments: Accessor<Record<string, string>>
  working: Accessor<boolean>
  /** What the run is doing now: the newest file tool that has not finished. */
  editing: Accessor<string | undefined>
}

const EMPTY: Plan.View = { state: "empty", status: {}, reached: {}, changed: [], versions: [] }

/** The engine's own copy of where the plan stands, for a session whose messages are not loaded. */
export function planSummary(metadata: Record<string, unknown> | undefined) {
  return Option.getOrUndefined(SessionPlan.decodeSummary(metadata?.plan))
}

export function usePlan(session: Accessor<PlanSession | undefined>): UsePlan {
  const sync = useSync()
  const prompt = usePrompt()
  const info = createMemo(() => {
    const id = session()?.id
    return id ? sync().session.get(id) : undefined
  })
  const messages = createMemo(() => {
    const id = session()?.id
    return id ? sync().data.message[id] : undefined
  })
  const working = createMemo(() => {
    const id = session()?.id
    return !!id && (sync().data.session_status[id]?.type ?? "idle") !== "idle"
  })
  const marked = createMemo(() =>
    messages()?.some((message) =>
      (sync().data.part[message.id] ?? []).some(
        (part) => part.type === "text" && part.metadata && SessionPlan.KEY in part.metadata,
      ),
    ),
  )
  const view = createMemo(() => {
    const list = messages()
    // Sessions without a plan, nearly all of them, are not folded on every streamed word.
    if (!list || !marked()) return EMPTY
    const revert = info()?.revert
    return Plan.fold({
      messages: list.map((message) => ({ info: message, parts: sync().data.part[message.id] ?? [] })),
      working: working(),
      root: session()?.directory,
      ...(revert ? { revert: { messageID: revert.messageID, partID: revert.partID } } : {}),
    })
  })
  // A long session loads its newest messages first. The plan and every step after it are needed, so older pages are
  // read until the message that holds the plan is here.
  const missing = createMemo(() => {
    const pointer = planSummary(info()?.metadata)?.messageID
    const list = messages()
    return !!pointer && !!list && !list.some((message) => message.id === pointer)
  })
  createEffect(() => {
    const id = session()?.id
    if (!id || !missing()) return
    const history = sync().session.history
    if (!history.more(id) || history.loading(id)) return
    void history.loadMore(id)
  })
  return {
    session,
    view,
    working,
    loading: createMemo(() => {
      const id = session()?.id
      if (!id) return false
      if (!messages()) return true
      return missing() && sync().session.history.more(id)
    }),
    comments: createMemo(() =>
      Object.fromEntries(
        prompt.context.items().flatMap((item) => (item.plan && item.comment ? [[item.plan.step, item.comment]] : [])),
      ),
    ),
    editing: createMemo(() => {
      if (view().state !== "running") return undefined
      return messages()
        ?.slice(-1)
        .flatMap((message) => sync().data.part[message.id] ?? [])
        .flatMap((part) =>
          part.type === "tool" && (part.state.status === "running" || part.state.status === "pending")
            ? Plan.touched(part.tool, part.state.input, "metadata" in part.state ? part.state.metadata : undefined)
            : [],
        )
        .map((path) => Plan.relative(path, session()?.directory))
        .at(-1)
    }),
  }
}
