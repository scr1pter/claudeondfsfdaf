import { Binary } from "@vectordevai/core/util/binary"
import { retry } from "@vectordevai/core/util/retry"
import type {
  Message,
  VectorClient,
  Part,
  PermissionRequest,
  QuestionRequest,
  Session,
  SessionStatus,
  SnapshotFileDiff,
  Todo,
} from "@vectordevai/sdk/v2/client"
import { batch } from "solid-js"
import { createStore, produce, reconcile, unwrap } from "solid-js/store"
import { ComputerScreenshotHistory } from "@/features/computer/screenshot-history"
import { diffs as cleanDiffs, message as cleanMessage } from "@/utils/diffs"
import { readSignatureMirror } from "@/signature/flag"
import { Identifier } from "@/utils/id"
import { isFolderGoneError, isPassingError, sessionNotFoundError } from "@/utils/server-errors"
import { rootSession } from "@/utils/session-route"
import { stopWaits } from "@/utils/stop-signal"
import { dropSessionCaches, pickSessionCacheEvictions, SESSION_CACHE_LIMIT } from "./global-sync/session-cache"

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const cmpMessage = (a: Message, b: Message) => a.time.created - b.time.created || cmp(a.id, b.id)
const SKIP_PARTS = new Set(["patch", "step-start", "step-finish"])
const initialMessagePageSize = 2
const historyMessagePageSize = 200
const sessionInfoLimit = 2_048
const emptyIDs: ReadonlySet<string> = new Set()
const ANCESTOR_REFRESH_MS = 400
// Screenshot deletions a page fetched before them must still apply. Deletions are hourly at most, plus task ends and
// Delete all, so a page older than this many of them is treated as predating every deletion.
const REMOVALS_KEPT = 32

// Events that settle model spend on their session: a finished step (v1 part or V2 event), ancillary model work, or a
// compaction summary.
function spendEvent(event: { type: string; properties?: unknown }) {
  if (
    event.type === "session.next.step.ended" ||
    event.type === "session.next.ancillary.usage" ||
    event.type === "session.next.compaction.ended" ||
    event.type === "session.next.compaction.failed"
  )
    return true
  if (event.type !== "message.part.updated") return false
  const part = (event.properties as { part?: { type?: string } } | undefined)?.part
  return part?.type === "step-finish"
}

type OptimisticItem = {
  message: Message
  parts: Part[]
  confirmedParts?: Part[]
  confirmedMessage?: boolean
}

type MessagePage = {
  session: Message[]
  part: { id: string; part: Part[] }[]
  cursor?: string
  complete: boolean
}

// Most markers describe the current HTTP attempt; deltaParts persists non-durable stream state across retries.
type MessageLoadState = {
  touchedMessages: Set<string>
  removedMessages: Set<string>
  retainedMessages: Set<string>
  touchedParts: Map<string, Set<string>>
  deltaParts: Map<string, Set<string>>
  carriedDeltaParts: Map<string, Set<string>>
  removedParts: Map<string, Set<string>>
  optimisticParts: Map<string, Set<string>>
  orphanParents: Set<string>
  clearedMessageParts: Set<string>
}

function mergeOptimisticPage(page: MessagePage, items: OptimisticItem[]) {
  if (items.length === 0) return { ...page, observed: [] as { messageID: string; parts: Part[] }[] }
  const session = [...page.session]
  const part = new Map(page.part.map((item) => [item.id, item.part]))
  const observed: { messageID: string; parts: Part[] }[] = []
  for (const item of items) {
    const result = Binary.search(session, item.message.id, (message) => message.id)
    if (!result.found) session.splice(result.index, 0, item.message)
    const current = part.get(item.message.id)
    const confirmed = result.found
      ? item.parts.filter((part) => Binary.search(current ?? [], part.id, (value) => value.id).found)
      : []
    if (result.found) observed.push({ messageID: item.message.id, parts: confirmed })
    part.set(
      item.message.id,
      merge(
        result.found ? (current ?? []) : merge(item.confirmedParts ?? [], current ?? []),
        item.parts.filter((part) => !confirmed.includes(part)),
      ),
    )
  }
  return {
    ...page,
    session,
    part: [...part.entries()].sort((a, b) => cmp(a[0], b[0])).map(([id, parts]) => ({ id, part: parts })),
    observed,
  }
}

function runInflight(map: Map<string, Promise<void>>, key: string, task: () => Promise<void>) {
  const pending = map.get(key)
  if (pending) return pending
  const promise = task().finally(() => {
    if (map.get(key) === promise) map.delete(key)
  })
  map.set(key, promise)
  return promise
}

function merge<T extends { id: string }>(a: readonly T[], b: readonly T[]) {
  const items = new Map(a.map((item) => [item.id, item] as const))
  for (const item of b) items.set(item.id, item)
  return [...items.values()].sort((x, y) => cmp(x.id, y.id))
}

function reconcileFetched<T extends { id: string }>(
  fetched: T[],
  current: readonly T[],
  options: {
    touched?: ReadonlySet<string>
    retained?: ReadonlySet<string>
    preserveUnfetched?: boolean | ((item: T) => boolean)
  } = {},
) {
  const result = new Map(fetched.map((item) => [item.id, item]))
  const live = new Map(current.map((item) => [item.id, item]))
  if (options.preserveUnfetched) {
    for (const item of current) {
      if (!result.has(item.id) && (options.preserveUnfetched === true || options.preserveUnfetched(item)))
        result.set(item.id, item)
    }
  }
  for (const id of options.retained ?? emptyIDs) {
    if (result.has(id)) continue
    const item = live.get(id)
    if (item) result.set(id, item)
  }
  // Events observed while the request is pending are the freshest client state for those identities.
  for (const id of options.touched ?? emptyIDs) {
    const item = live.get(id)
    if (item) result.set(id, item)
    if (!item) result.delete(id)
  }
  return [...result.values()].sort((a, b) => cmp(a.id, b.id))
}

export function createServerSession(client: VectorClient, options?: { retry?: typeof retry }) {
  const [data, setData] = createStore({
    info: {} as Record<string, Session | undefined>,
    session_status: {} as Record<string, SessionStatus>,
    session_diff: {} as Record<string, SnapshotFileDiff[]>,
    todo: {} as Record<string, Todo[]>,
    permission: {} as Record<string, PermissionRequest[]>,
    question: {} as Record<string, QuestionRequest[]>,
    message: {} as Record<string, Message[]>,
    part: {} as Record<string, Part[]>,
    part_text_accum_delta: {} as Record<string, string>,
    session_working(id: string) {
      return (this.session_status[id]?.type ?? "idle") !== "idle"
    },
  })
  const requests = new Map<string, Promise<Session>>()
  const inflight = new Map<string, Promise<void>>()
  // Reads of a page of older messages.
  const older = new Map<string, Promise<void>>()
  const inflightDiff = new Map<string, Promise<void>>()
  const inflightTodo = new Map<string, Promise<void>>()
  const optimistic = new Map<string, Map<string, OptimisticItem>>()
  const messageLoads = new Map<string, MessageLoadState>()
  const pendingParts = new Map<string, Map<string, Set<string>>>()
  const orphanParts = new Map<string, Set<string>>()
  const removedMessages = new Map<string, Set<string>>()
  const deltaBases = new Map<string, { base: string; sessionID: string }>()
  // Words of a part that came before the ones in front of them, which the page on its way brings. A part keeps its place
  // here until it is stored, so one that a page did not help is not read again and again.
  const ahead = new Map<string, { sessionID: string; events: { type: string; properties?: unknown }[] }>()
  // Screenshot deletions in order (D23). A message page fetched before one of them applies it before it lands.
  const removals: { seq: number; removal: ComputerScreenshotHistory.Removal }[] = []
  let removalSeq = 0
  const removalsSince = (seq: number): ComputerScreenshotHistory.Removal[] => {
    if (seq === removalSeq) return []
    const first = removals[0]
    if (!first || first.seq > seq + 1) return [{ all: true }]
    return removals.filter((item) => item.seq > seq).map((item) => item.removal)
  }
  const deleteMessageParts = (
    cache: { part: Record<string, Part[] | undefined>; part_text_accum_delta: Record<string, string | undefined> },
    messageID: string,
  ) => {
    for (const part of cache.part[messageID] ?? []) {
      delete cache.part_text_accum_delta[part.id]
      deltaBases.delete(part.id)
    }
    delete cache.part[messageID]
  }
  // Sessions the engine deleted, or is deleting for this client. A turn still running then goes on to its end, so events
  // for the session arrive after it is gone; reading it again because of one only gets a 404.
  const deleted = new Set<string>()
  const seen = new Set<string>()
  const infoSeen = new Set<string>()
  const infoRevisions = new Map<string, object>()
  // For each read of a directory's open requests on its way, the requests an event spoke of since it began.
  const hearing = new Set<Set<string>>()
  const heard = (requestID: string) => hearing.forEach((ids) => ids.add(requestID))
  const pinned = new Map<string, number>()
  const generations = new Map<string, object>()
  const generation = (sessionID: string) => {
    const current = generations.get(sessionID)
    if (current) return current
    const created = {}
    generations.set(sessionID, created)
    return created
  }
  const [meta, setMeta] = createStore({
    limit: {} as Record<string, number | undefined>,
    cursor: {} as Record<string, string | undefined>,
    complete: {} as Record<string, boolean | undefined>,
    loading: {} as Record<string, boolean | undefined>,
    at: {} as Record<string, number | undefined>,
  })

  // Sessions this app made itself: there is nothing in them that was not written here.
  const made = new Set<string>()
  const remember = (session: Session) => {
    const before = data.info[session.id]
    // Undone, here or in another window: a message that still waits would make that final if it went out.
    if (before && session.revert && session.revert.messageID !== before.revert?.messageID) stopWaits(session.id)
    infoRevisions.set(session.id, {})
    setData("info", session.id, reconcile(session))
    infoSeen.delete(session.id)
    infoSeen.add(session.id)
    if (infoSeen.size > sessionInfoLimit) {
      const preserve = new Set([
        ...pinned.keys(),
        ...requests.keys(),
        ...inflight.keys(),
        ...inflightDiff.keys(),
        ...inflightTodo.keys(),
        ...messageLoads.keys(),
        ...optimistic.keys(),
        ...Object.entries(data.permission)
          .filter(([, items]) => items.length > 0)
          .map(([sessionID]) => sessionID),
        ...Object.entries(data.question)
          .filter(([, items]) => items.length > 0)
          .map(([sessionID]) => sessionID),
        ...Object.entries(data.session_status)
          .filter(([, status]) => status.type !== "idle")
          .map(([sessionID]) => sessionID),
      ])
      for (const sessionID of preserve) {
        let current = data.info[sessionID]
        while (current) {
          preserve.add(current.id)
          current = current.parentID ? data.info[current.parentID] : undefined
        }
      }
      const stale: string[] = []
      for (const sessionID of infoSeen) {
        if (infoSeen.size - stale.length <= sessionInfoLimit) break
        if (!preserve.has(sessionID)) stale.push(sessionID)
      }
      stale.forEach((sessionID) => infoSeen.delete(sessionID))
      stale.forEach((sessionID) => infoRevisions.delete(sessionID))
      stale.forEach((sessionID) => generations.delete(sessionID))
      setData(
        "info",
        produce((draft) => stale.forEach((sessionID) => delete draft[sessionID])),
      )
    }
    return session
  }

  // How many wait for each read of a session.
  const waiting = new WeakMap<Promise<Session>, { count: number; stop: AbortController }>()
  /** Waits for a read until `signal`: then the next one starts anew, and this one ends unless somebody else waits. */
  const wait = (sessionID: string, request: Promise<Session>, signal?: AbortSignal) => {
    const read = waiting.get(request)
    if (read) read.count++
    signal?.addEventListener(
      "abort",
      () => {
        if (requests.get(sessionID) === request) requests.delete(sessionID)
        if (read && --read.count === 0) read.stop.abort()
      },
      { once: true },
    )
    return request
  }

  const resolve = (sessionID: string, options?: { force?: boolean; signal?: AbortSignal }): Promise<Session> => {
    const cached = data.info[sessionID]
    if (cached && !options?.force) return Promise.resolve(cached)
    if (options?.signal?.aborted) return Promise.reject(options.signal.reason)
    const pending = requests.get(sessionID)
    if (pending) return wait(sessionID, pending, options?.signal)
    const stop = new AbortController()
    const active = generation(sessionID)
    const revision = infoRevisions.get(sessionID)
    const request = client.session.get({ sessionID }, { signal: stop.signal }).then((result) => {
      if (!result.data) throw sessionNotFoundError(sessionID)
      if (generations.get(sessionID) !== active) return result.data
      // Title and archive events can keep the same timestamp. Prefer an event that arrived during the read when
      // its durable revision is at least as recent, including equal timestamps.
      const current = data.info[sessionID]
      if (
        current &&
        (current.time.updated > result.data.time.updated ||
          (infoRevisions.get(sessionID) !== revision && current.time.updated === result.data.time.updated))
      )
        return current
      return remember(result.data)
    })
    requests.set(sessionID, request)
    waiting.set(request, { count: 0, stop })
    const cleanup = () => {
      if (requests.get(sessionID) === request) requests.delete(sessionID)
      if (
        generations.get(sessionID) === active &&
        !data.info[sessionID] &&
        !requests.has(sessionID) &&
        !messageLoads.has(sessionID) &&
        !inflight.has(sessionID) &&
        !inflightDiff.has(sessionID) &&
        !inflightTodo.has(sessionID)
      )
        generations.delete(sessionID)
    }
    void request.then(cleanup, cleanup)
    return wait(sessionID, request, options?.signal)
  }

  const peekLineage = (sessionID: string) => {
    const session = data.info[sessionID]
    if (!session) return
    const seen = new Set([session.id])
    let root = session
    while (root.parentID) {
      if (seen.has(root.parentID)) throw new Error(`Session parent cycle: ${root.parentID}`)
      seen.add(root.parentID)
      const parent = data.info[root.parentID]
      if (!parent) return
      root = parent
    }
    return { session, root }
  }

  const clearOptimistic = (sessionID: string, messageID?: string) => {
    if (!messageID) {
      optimistic.delete(sessionID)
      return
    }
    const items = optimistic.get(sessionID)
    if (!items) return
    items.delete(messageID)
    if (items.size === 0) optimistic.delete(sessionID)
  }

  const clearOptimisticPart = (sessionID: string, messageID: string, partID: string) => {
    const items = optimistic.get(sessionID)
    const item = items?.get(messageID)
    if (!items || !item) return
    const parts = item.parts.filter((part) => part.id !== partID)
    const confirmedParts = item.confirmedParts?.filter((part) => part.id !== partID)
    if (parts.length === 0) {
      clearOptimistic(sessionID, messageID)
      return
    }
    items.set(messageID, { ...item, parts, confirmedParts, confirmedMessage: true })
  }

  const confirmOptimisticPart = (sessionID: string, messageID: string, part: Part) => {
    const items = optimistic.get(sessionID)
    const item = items?.get(messageID)
    if (!items || !item) return
    const parts = item.parts.filter((value) => value.id !== part.id)
    if (parts.length === 0) {
      clearOptimistic(sessionID, messageID)
      return
    }
    items.set(messageID, {
      ...item,
      parts,
      confirmedParts: merge(item.confirmedParts ?? [], [part]),
      confirmedMessage: true,
    })
  }

  const confirmOptimistic = (sessionID: string, messageID: string, confirmedParts: Part[]) => {
    const items = optimistic.get(sessionID)
    const item = items?.get(messageID)
    if (!items || !item) return
    const confirmed = new Set(confirmedParts.map((part) => part.id))
    const parts = item.parts.filter((part) => !confirmed.has(part.id))
    if (parts.length === 0) {
      clearOptimistic(sessionID, messageID)
      return
    }
    items.set(messageID, {
      ...item,
      parts,
      confirmedParts: merge(item.confirmedParts ?? [], confirmedParts),
      confirmedMessage: true,
    })
  }

  const trackPartChange = (sessionID: string, messageID: string, partID: string) => {
    const load = messageLoads.get(sessionID)
    if (!load) return
    // A part event keeps an existing parent when the fetched page omits it without overriding fetched metadata.
    const messages = data.message[sessionID]
    if (messages && Binary.search(messages, messageID, (message) => message.id).found)
      load.retainedMessages.add(messageID)
    const parts = load.touchedParts.get(messageID)
    if (parts) {
      parts.add(partID)
      return
    }
    load.touchedParts.set(messageID, new Set([partID]))
  }

  const resetMessageLoad = (sessionID: string, load: MessageLoadState) => {
    load.touchedMessages.clear()
    load.retainedMessages.clear()
    load.touchedParts.clear()
    load.carriedDeltaParts.clear()
    load.clearedMessageParts.clear()
    for (const messageID of load.removedMessages) {
      load.touchedMessages.add(messageID)
      load.clearedMessageParts.add(messageID)
    }
    for (const [messageID, parts] of load.deltaParts) {
      load.touchedParts.set(messageID, new Set(parts))
      load.carriedDeltaParts.set(messageID, new Set(parts))
      const messages = data.message[sessionID]
      if (messages && Binary.search(messages, messageID, (message) => message.id).found)
        load.retainedMessages.add(messageID)
    }
    for (const [messageID, parts] of load.removedParts) {
      const touched = load.touchedParts.get(messageID) ?? new Set<string>()
      parts.forEach((partID) => touched.add(partID))
      load.touchedParts.set(messageID, touched)
      const messages = data.message[sessionID]
      if (messages && Binary.search(messages, messageID, (message) => message.id).found)
        load.retainedMessages.add(messageID)
    }
    for (const [messageID, parts] of load.optimisticParts) {
      load.removedMessages.delete(messageID)
      load.clearedMessageParts.add(messageID)
      load.touchedMessages.add(messageID)
      const touched = load.touchedParts.get(messageID) ?? new Set<string>()
      parts.forEach((partID) => touched.add(partID))
      load.touchedParts.set(messageID, touched)
    }
  }

  const evict = (sessionIDs: string[]) => {
    if (sessionIDs.length === 0) return
    const evicted = new Set(sessionIDs)
    for (const [partID, item] of deltaBases) {
      if (evicted.has(item.sessionID)) deltaBases.delete(partID)
    }
    for (const [partID, item] of ahead) {
      if (evicted.has(item.sessionID)) ahead.delete(partID)
    }
    sessionIDs.forEach((sessionID) => {
      generations.delete(sessionID)
      clearOptimistic(sessionID)
      made.delete(sessionID)
      requests.delete(sessionID)
      inflight.delete(sessionID)
      older.delete(sessionID)
      inflightDiff.delete(sessionID)
      inflightTodo.delete(sessionID)
      messageLoads.delete(sessionID)
      pendingParts.delete(sessionID)
      orphanParts.delete(sessionID)
      removedMessages.delete(sessionID)
    })
    setData(
      produce((draft) => {
        dropSessionCaches(draft, sessionIDs)
      }),
    )
    setMeta(
      produce((draft) => {
        for (const sessionID of sessionIDs) {
          delete draft.limit[sessionID]
          delete draft.cursor[sessionID]
          delete draft.complete[sessionID]
          delete draft.loading[sessionID]
          delete draft.at[sessionID]
        }
      }),
    )
  }

  const protectedSessions = () =>
    new Set([
      ...pinned.keys(),
      ...requests.keys(),
      ...inflight.keys(),
      ...inflightDiff.keys(),
      ...inflightTodo.keys(),
      ...messageLoads.keys(),
      ...optimistic.keys(),
      ...Object.entries(data.permission)
        .filter(([, items]) => items.length > 0)
        .map(([sessionID]) => sessionID),
      ...Object.entries(data.question)
        .filter(([, items]) => items.length > 0)
        .map(([sessionID]) => sessionID),
      ...Object.entries(data.session_status)
        .filter(([, status]) => status.type !== "idle")
        .map(([sessionID]) => sessionID),
    ])

  const touch = (sessionID: string) =>
    evict(
      pickSessionCacheEvictions({ seen, keep: sessionID, limit: SESSION_CACHE_LIMIT, preserve: protectedSessions() }),
    )

  const fetchMessages = async (sessionID: string, limit: number, before?: string, onAttempt?: () => void) => {
    const response = await (options?.retry ?? retry)(() => {
      onAttempt?.()
      return client.session.messages({ sessionID, limit, before })
    })
    const items = (response.data ?? []).filter((item) => !!item?.info?.id)
    return {
      session: items.map((item) => cleanMessage(item.info)).sort((a, b) => cmp(a.id, b.id)),
      part: items.map((item) => ({
        id: item.info.id,
        part: item.parts.filter((part) => !!part?.id).sort((a, b) => cmp(a.id, b.id)),
      })),
      cursor: response.response.headers.get("x-next-cursor") ?? undefined,
      complete: !response.response.headers.get("x-next-cursor"),
    }
  }

  const replaceMessages = (sessionID: string, messages: Message[]) => {
    const messageIDs = new Set(messages.map((message) => message.id))
    const dropped = (data.message[sessionID] ?? []).filter((message) => !messageIDs.has(message.id))
    setData("message", sessionID, reconcile(messages, { key: "id" }))
    setData(
      produce((draft) => {
        for (const message of dropped) deleteMessageParts(draft, message.id)
      }),
    )
    return messageIDs
  }

  const replaceParts = (
    sessionID: string,
    items: MessagePage["part"],
    messageIDs: Set<string>,
    load?: MessageLoadState,
  ) => {
    for (const item of items) {
      if (!messageIDs.has(item.id)) continue
      const fetched = load?.clearedMessageParts.has(item.id)
        ? []
        : item.part.filter((part) => !SKIP_PARTS.has(part.type))
      const fetchedIDs = new Set(fetched.map((part) => part.id))
      const pending = pendingParts.get(sessionID)?.get(item.id)
      const touched = new Set([...(load?.touchedParts.get(item.id) ?? []), ...(pending ?? [])])
      for (const part of fetched) {
        const accumulated = data.part_text_accum_delta[part.id]
        const base = deltaBases.get(part.id)?.base
        const preserveDelta =
          base !== undefined &&
          accumulated !== undefined &&
          "text" in part &&
          typeof part.text === "string" &&
          part.text.startsWith(base) &&
          accumulated.startsWith(part.text) &&
          accumulated !== part.text
        if (preserveDelta) touched.add(part.id)
        if (load?.carriedDeltaParts.get(item.id)?.has(part.id) && !preserveDelta) touched.delete(part.id)
        // Words this copy missed are in the page.
        if (ahead.has(part.id) && !preserveDelta) touched.delete(part.id)
      }
      for (const partID of load?.carriedDeltaParts.get(item.id) ?? []) {
        if (!fetchedIDs.has(partID)) touched.delete(partID)
      }
      const parts = reconcileFetched(fetched, data.part[item.id] ?? [], { touched })
      if (!parts.length) {
        orphanParts.get(sessionID)?.delete(item.id)
        setData(produce((draft) => deleteMessageParts(draft, item.id)))
        continue
      }
      const partIDs = new Set(parts.map((part) => part.id))
      setData(
        "part_text_accum_delta",
        produce((draft) => {
          for (const part of data.part[item.id] ?? []) {
            if (!partIDs.has(part.id) || !touched.has(part.id)) {
              delete draft[part.id]
              deltaBases.delete(part.id)
            }
          }
        }),
      )
      setData("part", item.id, reconcile(parts, { key: "id" }))
      orphanParts.get(sessionID)?.delete(item.id)
    }
  }

  const applyMessagePage = (
    sessionID: string,
    page: MessagePage,
    load: MessageLoadState | undefined,
    preserveUnfetched: boolean | ((message: Message) => boolean),
    cleanupOrphans: boolean,
  ) => {
    const merged = mergeOptimisticPage(page, [...(optimistic.get(sessionID)?.values() ?? [])])
    merged.observed.forEach((item) => {
      if (!load?.clearedMessageParts.has(item.messageID)) confirmOptimistic(sessionID, item.messageID, item.parts)
    })
    const touchedMessages = new Set([...(load?.touchedMessages ?? []), ...(removedMessages.get(sessionID) ?? [])])
    const messages = reconcileFetched(merged.session, data.message[sessionID] ?? [], {
      touched: touchedMessages,
      retained: load?.retainedMessages,
      preserveUnfetched,
    })
    batch(() => {
      const messageIDs = replaceMessages(sessionID, messages)
      replaceParts(sessionID, merged.part, messageIDs, load)
      const orphans = orphanParts.get(sessionID)
      if (cleanupOrphans && page.complete && orphans) {
        for (const messageID of orphans) {
          if (!messageIDs.has(messageID)) setData(produce((draft) => deleteMessageParts(draft, messageID)))
        }
        orphanParts.delete(sessionID)
      }
      setMeta("limit", sessionID, messages.length)
      setMeta("cursor", sessionID, merged.cursor)
      setMeta("complete", sessionID, merged.complete)
      setMeta("at", sessionID, Date.now())
    })
  }

  const loadMessages = async (
    sessionID: string,
    limit: number,
    before?: string,
    mode?: "replace" | "prepend",
  ): Promise<void> => {
    // An older page on its way has nothing of what came since, so the newest messages are read once it is there.
    const pending = mode === "prepend" ? undefined : older.get(sessionID)
    if (pending) {
      await pending.catch(() => {})
      if (data.message[sessionID] === undefined) return
      return loadMessages(sessionID, Math.max(limit, meta.limit[sessionID] ?? 0), before, mode)
    }
    if (meta.loading[sessionID]) return
    const active = generation(sessionID)
    const load: MessageLoadState = {
      touchedMessages: new Set(),
      removedMessages: new Set(),
      retainedMessages: new Set(),
      touchedParts: new Map(),
      deltaParts: new Map(),
      carriedDeltaParts: new Map(),
      removedParts: new Map(),
      optimisticParts: new Map(),
      orphanParents: new Set(),
      clearedMessageParts: new Set(),
    }
    messageLoads.set(sessionID, load)
    setMeta("loading", sessionID, true)
    let applied = false
    const removalsSeen = removalSeq
    await fetchMessages(sessionID, limit, before, () => resetMessageLoad(sessionID, load))
      .then((fetched) => {
        if (generations.get(sessionID) !== active) return
        // The page may have been read before a screenshot deletion finished; it must not bring those screenshots back.
        const removed = removalsSince(removalsSeen)
        const created = removed.length
          ? new Map(fetched.session.map((item) => [item.id, item.time.created]))
          : undefined
        const page = created
          ? {
              ...fetched,
              part: fetched.part.map((item) => ({
                id: item.id,
                part: ComputerScreenshotHistory.apply(item.part, removed, created.get(item.id)),
              })),
            }
          : fetched
        const first = page.session.reduce<Message | undefined>(
          (oldest, message) => (!oldest || cmpMessage(message, oldest) < 0 ? message : oldest),
          undefined,
        )
        const preserveUnfetched =
          mode === "prepend" || (!page.complete && (!first || ((message: Message) => cmpMessage(message, first) < 0)))
        applyMessagePage(
          sessionID,
          page,
          messageLoads.get(sessionID) === load ? load : undefined,
          preserveUnfetched,
          mode !== "prepend",
        )
        applied = true
      })
      .finally(() => {
        if (!applied && generations.get(sessionID) === active && messageLoads.get(sessionID) === load) {
          for (const messageID of load.orphanParents) {
            if (!orphanParts.get(sessionID)?.has(messageID)) continue
            setData(produce((draft) => deleteMessageParts(draft, messageID)))
            orphanParts.get(sessionID)?.delete(messageID)
          }
          if (orphanParts.get(sessionID)?.size === 0) orphanParts.delete(sessionID)
        }
        if (messageLoads.get(sessionID) === load) messageLoads.delete(sessionID)
        if (generations.get(sessionID) === active) setMeta("loading", sessionID, false)
        for (const item of ahead.values()) {
          if (item.sessionID === sessionID) item.events.splice(0).forEach(apply)
        }
      })
  }

  const sync = (sessionID: string, options?: { force?: boolean; messageLimit?: number }) => {
    touch(sessionID)
    return runInflight(inflight, sessionID, async () => {
      const cached = data.message[sessionID] !== undefined && meta.limit[sessionID] !== undefined
      if (cached && data.info[sessionID] && !options?.force) return
      await Promise.all([
        resolve(sessionID, options),
        cached && !options?.force
          ? Promise.resolve()
          : loadMessages(sessionID, options?.messageLimit ?? meta.limit[sessionID] ?? initialMessagePageSize),
      ])
    })
  }

  // Of a conversation whose IDs are ahead of this device's clock, the one that sorts last: read, or given out here.
  const lastIDs = new Map<string, string>()
  const knownIDs = (sessionID: string) => {
    const given = lastIDs.get(sessionID)
    return [...(data.message[sessionID] ?? []), ...(given ? [{ id: given }] : [])]
  }

  /**
   * Whether the messages here are the conversation: they were read, or all of them were written here, as in a session
   * that was just made, also before its first message is there. An event brings one of them without those before it.
   */
  const whole = (sessionID: string) => {
    const messages = data.message[sessionID]
    if (!messages?.length && made.has(sessionID)) return true
    if (!messages) return false
    if (meta.limit[sessionID] !== undefined) return true
    return messages.length > 0 && messages.every((message) => optimistic.get(sessionID)?.has(message.id))
  }

  /**
   * Waits until this copy knows which message ID of the conversation sorts last, for `nextID`. One that is not read yet
   * is read. In a conversation from before the time in an ID started over, the newest messages can be from after that
   * day and sort first, so older ones are asked for until one of before is among them.
   */
  const readLastID = async (sessionID: string) => {
    if (!whole(sessionID)) await sync(sessionID).catch(() => {})
    const clock = Identifier.ascending("message")
    const created = data.info[sessionID]?.time.created
    if (created === undefined || created >= Identifier.startedOver()) return
    const reached = (messages: Message[]) => messages.some((item) => item.time.created < Identifier.startedOver())
    if ((Identifier.last(knownIDs(sessionID)) ?? "") > clock || reached(data.message[sessionID] ?? [])) return
    const look = async (before?: string): Promise<void> => {
      const response = await client.session.messages({ sessionID, limit: 20, before })
      const messages = (response.data ?? []).map((item) => item.info)
      const last = Identifier.last(messages)
      if (last && last > clock) return void lastIDs.set(sessionID, last)
      const cursor = response.response.headers.get("x-next-cursor")
      if (cursor && !reached(messages)) return look(cursor)
    }
    await look().catch(() => {})
  }

  /** The ID for a message that goes out now, after every message this copy knows of (`readLastID`). */
  const nextID = (sessionID: string) => {
    const known = knownIDs(sessionID)
    const id = Identifier.next(known)
    // The clock's own follow one another. Kept, one made while the clock was wrong would outlive its correction.
    if ((Identifier.last(known) ?? "") > Identifier.ascending("message")) lastIDs.set(sessionID, id)
    return id
  }

  /**
   * Desktop main deleted computer screenshots (D23). The engine never republishes the parts it changed, so this copy
   * changes them the same way at once, keeping each removal marker, and every conversation it touched is read again
   * once any read already under way has finished. Returns the conversations it touched.
   */
  const removeComputerScreenshots = (removal: ComputerScreenshotHistory.Removal) => {
    removalSeq++
    removals.push({ seq: removalSeq, removal })
    if (removals.length > REMOVALS_KEPT) removals.shift()
    const created = new Map<string, number>()
    for (const messages of Object.values(data.message))
      for (const message of messages ?? []) created.set(message.id, message.time.created)
    const sessions = new Set<string>()
    batch(() => {
      for (const [messageID, parts] of Object.entries(data.part)) {
        if (!parts) continue
        const current = unwrap(parts)
        const next = ComputerScreenshotHistory.apply(current, [removal], created.get(messageID))
        let changed = false
        next.forEach((part, index) => {
          if (part === current[index]) return
          changed = true
          sessions.add(part.sessionID)
          trackPartChange(part.sessionID, messageID, part.id)
        })
        if (changed) setData("part", messageID, reconcile(next, { key: "id" }))
      }
    })
    for (const sessionID of sessions) {
      if (data.message[sessionID] === undefined) continue
      void (inflight.get(sessionID) ?? Promise.resolve())
        .catch(() => {})
        .then(() => (data.message[sessionID] === undefined ? undefined : sync(sessionID, { force: true })))
        .catch(() => {})
    }
    return [...sessions]
  }

  const prefetch = async (sessionID: string, limit: number) => {
    touch(sessionID)
    await inflight.get(sessionID)
    if (
      Date.now() - (meta.at[sessionID] ?? 0) <= 15_000 &&
      (meta.complete[sessionID] || (data.message[sessionID]?.length ?? 0) >= limit)
    )
      return
    await runInflight(inflight, sessionID, () => loadMessages(sessionID, limit))
  }

  const eventSessionID = (event: { type: string; properties?: unknown }) => {
    const properties = event.properties
    if (!properties || typeof properties !== "object") return
    if ("sessionID" in properties && typeof properties.sessionID === "string") return properties.sessionID
    if (
      "info" in properties &&
      properties.info &&
      typeof properties.info === "object" &&
      "sessionID" in properties.info &&
      typeof properties.info.sessionID === "string"
    )
      return properties.info.sessionID
    if (
      "part" in properties &&
      properties.part &&
      typeof properties.part === "object" &&
      "sessionID" in properties.part &&
      typeof properties.part.sessionID === "string"
    )
      return properties.part.sessionID
  }

  // A subagent's or Vector helper's spend is added to every session above it, but only the session that spent publishes
  // events. Re-read the ancestors this client holds, once per burst of steps, so their meters include it.
  const ancestorRefresh = new Map<string, ReturnType<typeof setTimeout>>()
  const refreshAncestors = (sessionID: string) => {
    const seen = new Set<string>()
    const walk = (parentID: string | undefined): void => {
      if (!parentID || seen.has(parentID)) return
      seen.add(parentID)
      if (!ancestorRefresh.has(parentID))
        ancestorRefresh.set(
          parentID,
          setTimeout(() => {
            ancestorRefresh.delete(parentID)
            if (data.info[parentID]) void resolve(parentID, { force: true }).catch(() => {})
          }, ANCESTOR_REFRESH_MS),
        )
      walk(data.info[parentID]?.parentID)
    }
    walk(data.info[sessionID]?.parentID)
  }

  // The V2 engine runs the agents the desktop launches. It announces the steps it records, not the messages they change,
  // so an open conversation is read again: once for the events that arrive while a read is under way, and with room for
  // the messages added since the last one.
  const rereads = new Set<string>()
  const reread = (sessionID: string) => {
    if (rereads.has(sessionID)) return
    if (data.message[sessionID] === undefined && !inflight.has(sessionID)) return
    rereads.add(sessionID)
    void (inflight.get(sessionID) ?? Promise.resolve())
      .catch(() => {})
      .then(() => {
        rereads.delete(sessionID)
        if (data.message[sessionID] === undefined) return
        const loaded = meta.limit[sessionID] ?? initialMessagePageSize
        // With older ones left to load the page is always full, and room added each time would only bring more of those.
        const limit = meta.complete[sessionID] ? loaded + 20 : Math.max(loaded, initialMessagePageSize + 20)
        return runInflight(inflight, sessionID, () => loadMessages(sessionID, limit))
      })
      .catch(() => {})
  }

  const apply = (event: { type: string; properties?: unknown }) => {
    const eventID = eventSessionID(event)
    const gone = eventID !== undefined && deleted.has(eventID)
    // A helper may already have been running when we reconnected, so learn its parent before refreshing ancestors.
    if (eventID && !gone && spendEvent(event))
      void resolve(eventID)
        .then(() => refreshAncestors(eventID))
        .catch(() => {})
    if (eventID) {
      touch(eventID)
      if (
        !data.info[eventID] &&
        !gone &&
        event.type !== "session.created" &&
        event.type !== "session.updated" &&
        event.type !== "session.deleted"
      )
        void resolve(eventID).catch(() => {})
    }
    switch (event.type) {
      case "session.created": {
        const info = (event.properties as { info: Session }).info
        deleted.delete(info.id)
        remember(info)
        return
      }
      case "session.updated": {
        const info = (event.properties as { info: Session }).info
        remember(info)
        // An archived session keeps updating: a rename, a message, each agent step. What it holds stays for as long as it
        // is open, works or waits for an answer.
        if (info.time.archived && !protectedSessions().has(info.id)) evict([info.id])
        return
      }
      case "session.deleted": {
        const sessionID = (event.properties as { info: Session }).info.id
        deleted.add(sessionID)
        infoSeen.delete(sessionID)
        infoRevisions.delete(sessionID)
        setData(
          "info",
          produce((draft) => void delete draft[sessionID]),
        )
        evict([sessionID])
        return
      }
      case "session.diff": {
        const props = event.properties as { sessionID: string; diff: SnapshotFileDiff[] }
        setData("session_diff", props.sessionID, reconcile(cleanDiffs(props.diff), { key: "file" }))
        return
      }
      case "todo.updated": {
        const props = event.properties as { sessionID: string; todos: Todo[] }
        setData("todo", props.sessionID, reconcile(props.todos, { key: "id" }))
        return
      }
      case "session.status": {
        const props = event.properties as { sessionID: string; status: SessionStatus }
        setData("session_status", props.sessionID, reconcile(props.status))
        return
      }
      // Ancillary spend, such as the title request, changes this session's cost without a session.updated event
      // when no title follows. Re-read that one session; a directory re-bootstrap reloads the whole model catalog.
      case "session.next.ancillary.usage": {
        if (eventID && data.info[eventID]) void resolve(eventID, { force: true }).catch(() => {})
        return
      }
      case "session.next.prompted":
      case "session.next.tool.called":
      case "session.next.step.ended":
      case "session.next.step.failed":
      case "session.next.compaction.ended": {
        if (eventID) reread(eventID)
        return
      }
      case "message.updated": {
        const info = cleanMessage((event.properties as { info: Message }).info)
        const load = messageLoads.get(info.sessionID)
        load?.touchedMessages.add(info.id)
        load?.removedMessages.delete(info.id)
        const items = optimistic.get(info.sessionID)
        const item = items?.get(info.id)
        if (items && item) {
          if (item.parts.length === 0) clearOptimistic(info.sessionID, info.id)
          if (item.parts.length > 0) items.set(info.id, { ...item, confirmedMessage: true })
        }
        const orphans = orphanParts.get(info.sessionID)
        orphans?.delete(info.id)
        if (orphans?.size === 0) orphanParts.delete(info.sessionID)
        const removedMessagesForSession = removedMessages.get(info.sessionID)
        removedMessagesForSession?.delete(info.id)
        if (removedMessagesForSession?.size === 0) removedMessages.delete(info.sessionID)
        const messages = data.message[info.sessionID]
        if (!messages) {
          setData("message", info.sessionID, [info])
          return
        }
        const result = Binary.search(messages, info.id, (message) => message.id)
        if (result.found) setData("message", info.sessionID, result.index, reconcile(info))
        if (!result.found)
          setData("message", info.sessionID, (value = []) => {
            const next = value.slice()
            next.splice(result.index, 0, info)
            return next
          })
        return
      }
      case "message.removed": {
        const props = event.properties as { sessionID: string; messageID: string }
        const load = messageLoads.get(props.sessionID)
        load?.touchedMessages.add(props.messageID)
        load?.removedMessages.add(props.messageID)
        load?.clearedMessageParts.add(props.messageID)
        load?.deltaParts.delete(props.messageID)
        load?.carriedDeltaParts.delete(props.messageID)
        load?.removedParts.delete(props.messageID)
        load?.optimisticParts.delete(props.messageID)
        pendingParts.get(props.sessionID)?.delete(props.messageID)
        if (pendingParts.get(props.sessionID)?.size === 0) pendingParts.delete(props.sessionID)
        const removedMessagesForSession = removedMessages.get(props.sessionID) ?? new Set<string>()
        removedMessagesForSession.add(props.messageID)
        removedMessages.set(props.sessionID, removedMessagesForSession)
        clearOptimistic(props.sessionID, props.messageID)
        setData(
          produce((draft) => {
            const messages = draft.message[props.sessionID]
            if (messages) {
              const result = Binary.search(messages, props.messageID, (message) => message.id)
              if (result.found) messages.splice(result.index, 1)
            }
            deleteMessageParts(draft, props.messageID)
          }),
        )
        return
      }
      case "message.part.updated": {
        const part = (event.properties as { part: Part }).part
        if (SKIP_PARTS.has(part.type)) return
        const messages = data.message[part.sessionID]
        const load = messageLoads.get(part.sessionID)
        const missing = !messages || !Binary.search(messages, part.messageID, (message) => message.id).found
        // Outside a page load, accepting a part without its ordered parent event would create an unbounded orphan.
        if (
          missing &&
          (!load ||
            load.clearedMessageParts.has(part.messageID) ||
            removedMessages.get(part.sessionID)?.has(part.messageID))
        )
          return
        if (missing) {
          const orphans = orphanParts.get(part.sessionID) ?? new Set<string>()
          orphans.add(part.messageID)
          orphanParts.set(part.sessionID, orphans)
          load?.orphanParents.add(part.messageID)
        }
        const deltas = load?.deltaParts.get(part.messageID)
        deltas?.delete(part.id)
        if (deltas?.size === 0) load?.deltaParts.delete(part.messageID)
        const carried = load?.carriedDeltaParts.get(part.messageID)
        carried?.delete(part.id)
        if (carried?.size === 0) load?.carriedDeltaParts.delete(part.messageID)
        const removed = load?.removedParts.get(part.messageID)
        removed?.delete(part.id)
        if (removed?.size === 0) load?.removedParts.delete(part.messageID)
        const pending = pendingParts.get(part.sessionID)?.get(part.messageID)
        pending?.delete(part.id)
        if (pending?.size === 0) pendingParts.get(part.sessionID)?.delete(part.messageID)
        if (pendingParts.get(part.sessionID)?.size === 0) pendingParts.delete(part.sessionID)
        const optimistic = load?.optimisticParts.get(part.messageID)
        optimistic?.delete(part.id)
        if (optimistic?.size === 0) load?.optimisticParts.delete(part.messageID)
        deltaBases.delete(part.id)
        ahead.delete(part.id)
        trackPartChange(part.sessionID, part.messageID, part.id)
        confirmOptimisticPart(part.sessionID, part.messageID, part)
        setData(
          "part_text_accum_delta",
          produce((draft) => void delete draft[part.id]),
        )
        const parts = data.part[part.messageID]
        if (!parts) {
          setData("part", part.messageID, [part])
          return
        }
        const result = Binary.search(parts, part.id, (item) => item.id)
        if (result.found) setData("part", part.messageID, result.index, reconcile(part))
        if (!result.found)
          setData("part", part.messageID, (value = []) => {
            const next = value.slice()
            next.splice(result.index, 0, part)
            return next
          })
        return
      }
      case "message.part.removed": {
        const props = event.properties as { sessionID: string; messageID: string; partID: string }
        // Part removal is event-only on the server, so its tombstone lasts until a later update or eviction.
        const pending = pendingParts.get(props.sessionID) ?? new Map<string, Set<string>>()
        const parts = pending.get(props.messageID) ?? new Set<string>()
        parts.add(props.partID)
        pending.set(props.messageID, parts)
        pendingParts.set(props.sessionID, pending)
        const deltas = messageLoads.get(props.sessionID)?.deltaParts.get(props.messageID)
        deltas?.delete(props.partID)
        if (deltas?.size === 0) messageLoads.get(props.sessionID)?.deltaParts.delete(props.messageID)
        const load = messageLoads.get(props.sessionID)
        const carried = load?.carriedDeltaParts.get(props.messageID)
        carried?.delete(props.partID)
        if (carried?.size === 0) load?.carriedDeltaParts.delete(props.messageID)
        if (load) {
          const parts = load.removedParts.get(props.messageID) ?? new Set<string>()
          parts.add(props.partID)
          load.removedParts.set(props.messageID, parts)
          const optimistic = load.optimisticParts.get(props.messageID)
          optimistic?.delete(props.partID)
          if (optimistic?.size === 0) load.optimisticParts.delete(props.messageID)
        }
        trackPartChange(props.sessionID, props.messageID, props.partID)
        clearOptimisticPart(props.sessionID, props.messageID, props.partID)
        setData(
          produce((draft) => {
            delete draft.part_text_accum_delta[props.partID]
            deltaBases.delete(props.partID)
            ahead.delete(props.partID)
            const parts = draft.part[props.messageID]
            if (!parts) return
            const result = Binary.search(parts, props.partID, (part) => part.id)
            if (result.found) parts.splice(result.index, 1)
            if (parts.length === 0) delete draft.part[props.messageID]
          }),
        )
        return
      }
      case "message.part.delta": {
        const props = event.properties as {
          sessionID: string
          messageID: string
          partID: string
          field: string
          delta: string
          at?: number
        }
        const parts = data.part[props.messageID]
        const result = parts ? Binary.search(parts, props.partID, (part) => part.id) : { found: false, index: 0 }
        const field = props.field as keyof Part
        const current = result.found ? parts?.[result.index]?.[field] : undefined
        const held = typeof current === "string" ? current.length : 0
        // The engine says where these words stand. A page may already hold them, or not yet the ones before them.
        if (props.at !== undefined && (!result.found || held < props.at)) {
          const waiting = ahead.get(props.partID)
          const loading = messageLoads.has(props.sessionID)
          if (!loading && (!result.found || waiting)) return
          if (waiting) waiting.events.push(event)
          else ahead.set(props.partID, { sessionID: props.sessionID, events: [event] })
          if (!loading) reread(props.sessionID)
          return
        }
        if (!parts || !result.found) return
        const delta = props.at === undefined ? props.delta : props.delta.slice(held - props.at)
        if (!delta) return
        trackPartChange(props.sessionID, props.messageID, props.partID)
        const load = messageLoads.get(props.sessionID)
        if (load) {
          const parts = load.deltaParts.get(props.messageID) ?? new Set<string>()
          parts.add(props.partID)
          load.deltaParts.set(props.messageID, parts)
          const carried = load.carriedDeltaParts.get(props.messageID)
          carried?.delete(props.partID)
          if (carried?.size === 0) load.carriedDeltaParts.delete(props.messageID)
        }
        if (!deltaBases.has(props.partID) && typeof current === "string")
          deltaBases.set(props.partID, { base: current, sessionID: props.sessionID })
        setData(
          "part_text_accum_delta",
          props.partID,
          (value) => (value ?? (typeof current === "string" ? current : "")) + delta,
        )
        setData(
          "part",
          props.messageID,
          produce((draft) => {
            if (!draft) return
            const part = draft[result.index]
            const field = props.field as keyof typeof part
            ;(part[field] as string) = ((part[field] as string | undefined) ?? "") + delta
          }),
        )
        return
      }
      case "permission.asked": {
        const permission = event.properties as PermissionRequest
        heard(permission.id)
        const permissions = data.permission[permission.sessionID]
        if (!permissions) {
          setData("permission", permission.sessionID, [permission])
          return
        }
        const result = Binary.search(permissions, permission.id, (item) => item.id)
        if (result.found) setData("permission", permission.sessionID, result.index, reconcile(permission))
        if (!result.found)
          setData(
            "permission",
            permission.sessionID,
            produce((draft) => void draft.splice(result.index, 0, permission)),
          )
        return
      }
      case "permission.replied": {
        const props = event.properties as { sessionID: string; requestID: string }
        heard(props.requestID)
        setData(
          "permission",
          props.sessionID,
          produce((draft) => {
            if (!draft) return
            const result = Binary.search(draft, props.requestID, (item) => item.id)
            if (result.found) draft.splice(result.index, 1)
          }),
        )
        return
      }
      case "question.asked": {
        const question = event.properties as QuestionRequest
        heard(question.id)
        const questions = data.question[question.sessionID]
        if (!questions) {
          setData("question", question.sessionID, [question])
          return
        }
        const result = Binary.search(questions, question.id, (item) => item.id)
        if (result.found) setData("question", question.sessionID, result.index, reconcile(question))
        if (!result.found)
          setData(
            "question",
            question.sessionID,
            produce((draft) => void draft.splice(result.index, 0, question)),
          )
        return
      }
      case "question.replied":
      case "question.rejected": {
        const props = event.properties as { sessionID: string; requestID: string }
        heard(props.requestID)
        setData(
          "question",
          props.sessionID,
          produce((draft) => {
            if (!draft) return
            const result = Binary.search(draft, props.requestID, (item) => item.id)
            if (result.found) draft.splice(result.index, 1)
          }),
        )
      }
    }
  }

  return {
    data,
    set: setData,
    get: (sessionID: string) => data.info[sessionID],
    peek: (sessionID: string) => data.info[sessionID],
    remember,
    /** As remember, for a session this app has just made. */
    begin(session: Session) {
      made.add(session.id)
      return remember(session)
    },
    resolve,
    lineage: {
      peek: peekLineage,
      async resolve(sessionID: string) {
        // The page of a chat asks once. A folder that is not there is said at once, and today's design says it all at once.
        const session = await (options?.retry ?? retry)(() => resolve(sessionID), {
          retryIf: (error) => readSignatureMirror() && isPassingError(error) && !isFolderGoneError(error),
        })
        return { session, root: await rootSession(session, resolve) }
      },
    },
    sync,
    prefetch,
    shouldPrefetch(sessionID: string, limit: number) {
      if (data.message[sessionID] === undefined) return true
      if (Date.now() - (meta.at[sessionID] ?? 0) > 15_000) return true
      if (meta.complete[sessionID]) return false
      return (meta.limit[sessionID] ?? 0) <= limit
    },
    fresh(sessionID: string, ttl: number) {
      return Date.now() - (meta.at[sessionID] ?? 0) <= ttl
    },
    whole,
    readLastID,
    nextID,
    optimistic: {
      add(input: { sessionID: string; message: Message; parts: Part[] }) {
        const parts = input.parts
          .filter((part) => !!part?.id && !SKIP_PARTS.has(part.type))
          .sort((a, b) => cmp(a.id, b.id))
        const load = messageLoads.get(input.sessionID)
        if (load?.clearedMessageParts.has(input.message.id)) {
          const touched = load.touchedParts.get(input.message.id) ?? new Set<string>()
          parts.forEach((part) => touched.add(part.id))
          load.touchedParts.set(input.message.id, touched)
        }
        if (load) {
          load.removedMessages.delete(input.message.id)
          load.optimisticParts.set(input.message.id, new Set(parts.map((part) => part.id)))
        }
        const items = optimistic.get(input.sessionID)
        const removedMessagesForSession = removedMessages.get(input.sessionID)
        removedMessagesForSession?.delete(input.message.id)
        if (removedMessagesForSession?.size === 0) removedMessages.delete(input.sessionID)
        if (items) items.set(input.message.id, { ...input, parts, confirmedParts: [] })
        if (!items)
          optimistic.set(input.sessionID, new Map([[input.message.id, { ...input, parts, confirmedParts: [] }]]))
        setData("message", input.sessionID, (messages = []) => merge(messages, [input.message]))
        setData(
          "part_text_accum_delta",
          produce((draft) => {
            for (const part of [...(data.part[input.message.id] ?? []), ...parts]) {
              delete draft[part.id]
              deltaBases.delete(part.id)
            }
          }),
        )
        setData("part", input.message.id, parts)
      },
      remove(input: { sessionID: string; messageID: string }) {
        const item = optimistic.get(input.sessionID)?.get(input.messageID)
        if (!item) return
        messageLoads.get(input.sessionID)?.optimisticParts.delete(input.messageID)
        clearOptimistic(input.sessionID, input.messageID)
        if (item.confirmedMessage) {
          const partIDs = new Set(item.parts.map((part) => part.id))
          setData(
            produce((draft) => {
              for (const part of item.parts) {
                delete draft.part_text_accum_delta[part.id]
                deltaBases.delete(part.id)
              }
              const parts = draft.part[input.messageID]
              if (!parts) return
              draft.part[input.messageID] = parts.filter((part) => !partIDs.has(part.id))
              if (draft.part[input.messageID]?.length === 0) delete draft.part[input.messageID]
            }),
          )
          return
        }
        setData("message", input.sessionID, (messages) => messages?.filter((message) => message.id !== input.messageID))
        setData(produce((draft) => deleteMessageParts(draft, input.messageID)))
      },
    },
    diff(sessionID: string, options?: { force?: boolean }) {
      touch(sessionID)
      if (data.session_diff[sessionID] !== undefined && !options?.force) return Promise.resolve()
      return runInflight(inflightDiff, sessionID, () => {
        const active = generation(sessionID)
        return retry(() => client.session.diff({ sessionID })).then((result) => {
          if (generations.get(sessionID) !== active) return
          setData("session_diff", sessionID, reconcile(cleanDiffs(result.data), { key: "file" }))
        })
      })
    },
    todo(sessionID: string, options?: { force?: boolean }) {
      touch(sessionID)
      if (data.todo[sessionID] !== undefined && !options?.force) return Promise.resolve()
      return runInflight(inflightTodo, sessionID, () => {
        const active = generation(sessionID)
        return retry(() => client.session.todo({ sessionID })).then((result) => {
          if (generations.get(sessionID) !== active) return
          setData("todo", sessionID, reconcile(result.data ?? [], { key: "id" }))
        })
      })
    },
    history: {
      more: (sessionID: string) =>
        data.message[sessionID] !== undefined &&
        meta.limit[sessionID] !== undefined &&
        !meta.complete[sessionID] &&
        !!meta.cursor[sessionID],
      loading: (sessionID: string) => meta.loading[sessionID] ?? false,
      /** Every message of the session is here, so what is counted in them is all there is. */
      complete: (sessionID: string) => meta.complete[sessionID] ?? false,
      async loadMore(sessionID: string, count = historyMessagePageSize) {
        touch(sessionID)
        if (meta.loading[sessionID] || meta.complete[sessionID] || !meta.cursor[sessionID]) return
        await runInflight(older, sessionID, () => loadMessages(sessionID, count, meta.cursor[sessionID], "prepend"))
      },
    },
    removeComputerScreenshots,
    /** Whether the engine deleted this session, or is deleting it for this client: an event for it is no reason to read it. */
    deleted: (sessionID: string) => deleted.has(sessionID),
    /** Set before asking the engine to delete a session, and taken back when it refuses. */
    markDeleted(sessionID: string, value = true) {
      if (value) deleted.add(sessionID)
      if (!value) deleted.delete(sessionID)
    },
    evict(sessionID: string) {
      if (protectedSessions().has(sessionID)) return
      seen.delete(sessionID)
      evict([sessionID])
    },
    pin(sessionID: string) {
      pinned.set(sessionID, (pinned.get(sessionID) ?? 0) + 1)
      touch(sessionID)
    },
    unpin(sessionID: string) {
      const count = pinned.get(sessionID)
      if (!count || count === 1) pinned.delete(sessionID)
      if (count && count > 1) pinned.set(sessionID, count - 1)
    },
    apply,
    /** Collects the permission and question requests events speak of until `stop`: newer than a list asked for before. */
    hear() {
      const ids = new Set<string>()
      hearing.add(ids)
      return { ids, stop: () => void hearing.delete(ids) }
    },
  }
}

export type ServerSession = ReturnType<typeof createServerSession>
