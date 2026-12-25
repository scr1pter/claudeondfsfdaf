// The open session's plan, worked out from its messages (core's fold), and the comments that wait in the composer.
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { Option } from "effect"
import { createEffect, createMemo, createSignal, on, untrack, type Accessor } from "solid-js"
import { useGlobal } from "@/context/global"
import { usePrompt } from "@/context/prompt"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"

export type PlanSession = { id: string; directory: string }

export type UsePlan = {
  session: Accessor<PlanSession | undefined>
  view: Accessor<Plan.View>
  /** The messages that hold the plan are not here yet. */
  loading: Accessor<boolean>
  /** Every message is here: a version the view does not hold is gone, and does not lie in older ones. */
  whole: Accessor<boolean>
  /** Reading them went wrong. It is tried again when Vector is back, on the next visit, or with `retry`. */
  failed: Accessor<boolean>
  retry(): void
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

/**
 * Whether a plan waits for the person, by the session alone. A turn that answers a question about the plan shows as
 * working. Once it ended without a new plan, the one it was about waits again.
 */
export function planWaits(metadata: Record<string, unknown> | undefined, working: boolean) {
  const plan = planSummary(metadata)
  return !working && (plan?.state === "ready" || (plan?.state === "drafting" && !!plan.version))
}

/** The plan as the conversation has it now, also for one whose pane was closed meanwhile. */
export function readPlan(sync: ReturnType<ReturnType<typeof useSync>>, session: PlanSession) {
  const revert = sync.session.get(session.id)?.revert
  return Plan.fold({
    messages: (sync.data.message[session.id] ?? []).map((message) => ({
      info: message,
      parts: sync.data.part[message.id] ?? [],
    })),
    working: (sync.data.session_status[session.id]?.type ?? "idle") !== "idle",
    root: session.directory,
    ...(revert ? { revert: { messageID: revert.messageID, partID: revert.partID } } : {}),
  })
}

/** `finished`: read a finished plan's older messages too. The pane does; every visit to its session need not. */
export function usePlan(session: Accessor<PlanSession | undefined>, options: { finished: boolean }): UsePlan {
  const sync = useSync()
  const serverSync = useServerSync()
  const global = useGlobal()
  const server = useServerSDK()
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
    const at = session()
    // Sessions without a plan, nearly all of them, are not folded on every streamed word.
    return at && marked() ? readPlan(sync(), at) : EMPTY
  })
  // A long session loads its newest messages first. The plan and every step after it are needed, so older pages are
  // read until the message that holds the plan is here.
  const missing = createMemo(() => {
    const pointer = planSummary(info()?.metadata)?.messageID
    const list = messages()
    if (!pointer || !list || list.some((message) => message.id === pointer)) return undefined
    return pointer
  })
  // Messages that came as events, without the conversation they stand in: a session just made has them when its first
  // read failed, and nothing else reads it again.
  const partial = createMemo(() => {
    const id = session()?.id
    return id && messages() && !serverSync().session.whole(id) ? id : undefined
  })
  // The message, or the session, that could not be reached: asking again at once would only ask forever.
  const [unread, setUnread] = createSignal<string>()
  // The page's own "loading" ends a moment before its failure is known here, which is time enough to ask once more.
  const [asking, setAsking] = createSignal(false)
  createEffect(() => {
    const id = partial()
    if (!id || asking() || unread() === id) return
    setAsking(true)
    // Joins a read that is under way.
    void sync()
      .session.sync(id)
      .catch(() => {})
      .finally(() => {
        if (untrack(partial) === id) setUnread(id)
        setAsking(false)
      })
  })
  createEffect(() => {
    const id = session()?.id
    const pointer = missing()
    if (!id || !pointer || asking() || unread() === pointer) return
    if (!options.finished && planSummary(info()?.metadata)?.state === "done") return
    const history = sync().session.history
    if (!history.more(id) || history.loading(id)) return
    setAsking(true)
    void history
      .loadMore(id)
      .catch(() => setUnread(pointer))
      .finally(() => setAsking(false))
  })
  createEffect(
    on(
      () => global.servers.health[ServerConnection.key(server().server)]?.healthy,
      (healthy, before) => {
        if (healthy && before === false) setUnread(undefined)
      },
    ),
  )
  const id = createMemo(() => session()?.id)
  createEffect(on(id, () => setUnread(undefined), { defer: true }))
  // A plan the events brought is shown although the conversation around it could not be read.
  const failed = createMemo(() => {
    if (partial()) return unread() === partial() && view().state === "empty"
    return !!missing() && unread() === missing()
  })
  return {
    session,
    view,
    working,
    loading: createMemo(() => {
      const id = session()?.id
      if (!id) return false
      // A message another window or a helper writes can be here before the conversation was read. The plan is not in it,
      // which says nothing about the plan yet.
      if (!messages()) return true
      if (partial()) return unread() !== partial()
      return !!missing() && !failed() && sync().session.history.more(id)
    }),
    whole: createMemo(() => {
      const id = session()?.id
      return !!id && sync().session.history.complete(id)
    }),
    failed,
    retry: () => setUnread(undefined),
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
