import { MessageOrder } from "@vectordevai/core/session/message-order"
import type { Message, UserMessage } from "@vectordevai/sdk/v2"
import { createMemo, createResource, createSignal, onCleanup, untrack, type Accessor } from "solid-js"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { same } from "@/utils/same"
import { isEngineError } from "@/utils/server-errors"

const emptyUserMessages: UserMessage[] = []
const sessionFreshness = 15_000

export function createTimelineModel(input: {
  sessionID: Accessor<string | undefined>
  revertMessageID: Accessor<string | undefined>
  /**
   * How long a move to a session waits for its messages, in milliseconds. The page comes without them after that, and
   * says itself when they cannot be read. Without a value it comes with them, and every other move waits as long.
   */
  patience?: () => number | undefined
}) {
  const serverSync = useServerSync()
  const sync = useSync()
  let refreshFrame: number | undefined
  let refreshTimer: number | undefined

  // The first reads that failed, by session. An open page is told here, because a read of its own would empty it.
  // One counts for its own visit only: the next visit asks again, and shows nothing old until it knows.
  const visit = createMemo(() => ({ id: input.sessionID() }), undefined, { equals: (a, b) => a?.id === b?.id })
  const [failures, setFailures] = createSignal<Readonly<Record<string, { error: unknown; visit: object } | undefined>>>(
    {},
  )
  const read = (id: string) => {
    const own = untrack(visit)
    setFailures((current) => ({ ...current, [id]: undefined }))
    return sync()
      .session.sync(id)
      .catch((error: unknown) => {
        setFailures((current) => ({ ...current, [id]: { error, visit: own } }))
      })
  }

  const [resource] = createResource(
    () => input.sessionID(),
    (id) => {
      clearRefresh()
      if (!id) return

      const cached = untrack(() => sync().data.message[id] !== undefined)
      const stale = cached && !serverSync().session.fresh(id, sessionFreshness)

      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = undefined
        refreshTimer = window.setTimeout(() => {
          refreshTimer = undefined
          if (input.sessionID() !== id) return
          untrack(() => {
            if (stale) void sync().session.sync(id, { force: true })
          })
        }, 0)
      })

      const patience = input.patience?.()
      if (patience === undefined) return sync().session.sync(id)
      return Promise.race([read(id), new Promise<void>((resolve) => setTimeout(resolve, patience))])
    },
  )
  const messages = createMemo(() => {
    const id = input.sessionID()
    return id ? (sync().data.message[id] ?? []) : []
  })
  const ready = createMemo<{ id: string | undefined; done: boolean }>(
    (before) => {
      const id = input.sessionID()
      if (!id) return { id, done: true }
      const patient = input.patience?.() !== undefined
      if (sync().data.message[id] === undefined && !(patient && serverSync().session.whole(id)))
        return { id, done: false }
      if (!patient) return { id, done: true }
      // Once it is on screen it stays: the first message of a new session is soon the engine's, and no longer only ours.
      return { id, done: (before.id === id && before.done) || serverSync().session.whole(id) }
    },
    { id: undefined, done: false },
    { equals: (a, b) => a.id === b.id && a.done === b.done },
  )
  /** The messages did not come, and may when they are asked for again. */
  const failed = () => {
    const id = input.sessionID()
    const found = id && !ready().done ? failures()[id] : undefined
    return found?.visit === visit() ? found : undefined
  }
  /** The session itself cannot be shown: the engine says why, or nothing is known of it. */
  const broken = () => {
    const id = input.sessionID()
    const found = failed()
    if (!id || !found) return undefined
    return isEngineError(found.error) || serverSync().session.data.info[id] === undefined ? found : undefined
  }
  const retry = () => {
    const id = input.sessionID()
    if (id) void read(id)
  }
  /** The page can stand before its chat does. */
  const chat = {
    coming: () => !!input.sessionID() && input.patience?.() !== undefined && !ready().done,
    /** What a message written before the chat is here waits for; it ends in whether the chat came. */
    arrival: () => {
      const id = input.sessionID()
      if (!id || !chat.coming()) return undefined
      return read(id).then(() => serverSync().session.whole(id))
    },
  }
  const userMessages = createMemo(() => selectUserMessages(messages()), emptyUserMessages, { equals: same })
  const visibleUserMessages = createMemo(
    () => {
      return selectVisibleUserMessages(userMessages(), input.revertMessageID())
    },
    emptyUserMessages,
    { equals: same },
  )
  // Resolve history against the current route at the call site. A memoized
  // boolean can retain the previous session's value across async navigation.
  const more = () => {
    const id = input.sessionID()
    return id ? sync().session.history.more(id) : false
  }
  const loading = () => {
    const id = input.sessionID()
    return id ? sync().session.history.loading(id) : false
  }
  const loadOlder = async (options?: { before?: () => void; after?: (done: boolean) => void }) => {
    return loadOlderTimeline({
      sessionID: input.sessionID,
      more,
      loading,
      loadMore: (sessionID) => sync().session.history.loadMore(sessionID),
      before: options?.before,
      after: options?.after,
    })
  }

  onCleanup(clearRefresh)

  return {
    broken,
    chat,
    failed,
    history: { loadOlder, loading, more },
    lastUserMessage: createMemo(() => visibleUserMessages().at(-1)),
    messages,
    ready: () => ready().done,
    resource,
    retry,
    userMessages,
    visibleUserMessages,
  }

  function clearRefresh() {
    if (refreshFrame !== undefined) cancelAnimationFrame(refreshFrame)
    if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
    refreshFrame = undefined
    refreshTimer = undefined
  }
}

export function selectUserMessages(messages: Message[]) {
  return messages.filter((message): message is UserMessage => message.role === "user")
}

/** Where a message stands to the one with this ID as the engine's Undo has it: by when it was sent, not by the IDs. */
export function messagePlace(messages: UserMessage[], id: string) {
  const place = MessageOrder.to(
    messages.map((info) => ({ info })),
    id,
  )
  return (message: UserMessage) => place({ info: message })
}

export function selectVisibleUserMessages(messages: UserMessage[], revertMessageID?: string) {
  if (!revertMessageID) return messages
  const place = messagePlace(messages, revertMessageID)
  return messages.filter((message) => place(message) < 0)
}

export async function loadOlderTimeline(input: {
  sessionID: Accessor<string | undefined>
  more: Accessor<boolean>
  loading: Accessor<boolean>
  loadMore: (sessionID: string) => Promise<void>
  before?: () => void
  after?: (done: boolean) => void
}) {
  const id = input.sessionID()
  if (!id || !input.more() || input.loading()) return

  input.before?.()
  await input.loadMore(id).catch((error) => {
    if (input.sessionID() === id) input.after?.(true)
    throw error
  })
  if (input.sessionID() !== id) return
  input.after?.(true)
}
