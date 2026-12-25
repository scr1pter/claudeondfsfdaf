import { useNavigate } from "@solidjs/router"
import { createSimpleContext } from "@vectordevai/ui/context"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { useDialog } from "@vectordevai/ui/context/dialog"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  on,
  onCleanup,
  Show,
  untrack,
  type ParentProps,
} from "solid-js"
import { Option } from "effect"
import { createStore, produce } from "solid-js/store"
import { saidAt } from "@/components/prompt-input/chip-state"
import { draftText, sendFollowupDraft, showComputerRefusal, type FollowupDraft } from "@/components/prompt-input/submit"
import { useGlobal } from "@/context/global"
import type { FolderNeed } from "@/context/global-sync/types"
import { directoryKey } from "@/context/global-sync/utils"
import { useLanguage } from "@/context/language"
import { PermissionProvider, usePermission } from "@/context/permission"
import { mayLeave } from "@/context/permission-mode"
import { usePlatform } from "@/context/platform"
import { ServerConnection, useServer } from "@/context/server"
import { ServerSDKProvider, useServerSDK } from "@/context/server-sdk"
import { ServerSyncProvider, useServerSync, type ServerSync } from "@/context/server-sync"
import type { DirectorySync } from "@/context/sync"
import { openComputerSetup } from "@/features/computer/open-setup"
import { ComputerSendGate } from "@/features/computer/send-gate"
import { ZDR_CONFIRM_MS } from "@/features/zdr/ask"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { Identifier } from "@/utils/id"
import { formatServerError, isLocalSessionNotFoundError, isSessionNotFoundError } from "@/utils/server-errors"
import { sessionHref } from "@/utils/session-route"
import { onStop, stopSignal } from "@/utils/stop-signal"
import { useSignature } from "@/signature/flag"
import { showToast } from "@/utils/toast"
import {
  adopt,
  claim,
  enqueue,
  lastRunBefore,
  lastRunEnded,
  legacyQueues,
  markFailed,
  nextToSend,
  pause,
  putBack,
  queuedAt,
  release,
  remove,
  resume,
  retry,
  SERVER_LIMIT,
  SESSION_LIMIT,
  serversWithItems,
  type FollowupGate,
  type FollowupItem,
  type FollowupQueue,
  type PauseReason,
  type Refusal,
} from "./followup-model"
import {
  broadcastChannel,
  claimsOf,
  createFollowupStore,
  drainsSession,
  followupBackend,
  KEEP,
  navigatorLocks,
  type FollowupChange,
  type FollowupLocks,
  type FollowupStore,
} from "./followup-store"
import type { UnreadQueue } from "./unread"

/*
 * The follow-up queue's drainer (5.I.1). One drainer per server and window. With Web Locks, the window holding
 * `vector.followup.drain:<server>` sends every session's queue, so a queued message goes out when its turn ends even
 * with the session's page closed, while one Vector window is open. Each send runs under
 * `vector.followup.send:<server>:<session>`, so a send the user starts from another window never doubles one in flight.
 */

/** What a drainer needs from the server it drains; the app wires it to the server sync, the tests to fakes. */
export type DrainEnv = {
  /** The engine has answered what the item needs of its folder (`folderNeeds`), and answers health. */
  ready(item: FollowupItem): boolean
  /** Loads the session (`serverSync.session.sync`); rejects with a not-found error when the session is gone. */
  sync(sessionID: string): Promise<void>
  gate(item: FollowupItem): Omit<FollowupGate, "sending">
  /** Whether a run of the session works right now. */
  working(sessionID: string): boolean
  /** Whether this server's engine has said what zero data retention allows. Nothing that asks a model goes before. */
  known(item: FollowupItem): boolean
  /** Waits for that when the user sends the item; false, and the user told, when the engine could not say it. */
  check(item: FollowupItem): Promise<boolean>
  /**
   * sendFollowupDraft with this message ID. What it asks first can take seconds: `running` says, right before the words
   * leave, whether the queue still goes on with this item, as another window may have paused it or taken the item out.
   * False, too, once `stop` says that the conversation was stopped.
   */
  send(item: FollowupItem, messageID: string, stop: AbortSignal, running: () => Promise<boolean>): Promise<boolean>
  /** Whether the engine already has the message a claim named. */
  delivered(item: FollowupItem, messageID: string): Promise<boolean>
  /** Whether a finished reply or another message of the conversation sorts after this ID. */
  passed(sessionID: string, messageID: string): boolean
  notFound(error: unknown, sessionID: string): boolean
  failed(item: FollowupItem, error: unknown): void
  paused(sessionID: string, reason: PauseReason, lastRunID: string | undefined): void
  messageID(sessionID: string): Promise<string> | string
  now(): number
}

/** The pause before what the engine did not answer is asked again. A folder's gets twice as long each time, up to a minute. */
const READ_AGAIN_MS = 5_000
const READ_AGAIN_MAX_MS = 60_000

export type DrainResult = "sent" | "delivered" | "dropped" | "failed" | "held" | "waiting" | "busy" | "empty"

export type FollowupDrain = ReturnType<typeof createFollowupDrain>

export const drainLock = (server: string) => `vector.followup.drain:${server}`
export const sendLock = (server: string, session: string) => `vector.followup.send:${server}:${session}`

/**
 * Holds a Web Lock until released, telling `held` when it is granted and when it ends. A release before the grant gives
 * the lock straight back.
 */
export function holdLock(locks: FollowupLocks, name: string, held: (value: boolean) => void) {
  let disposed = false
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  void locks
    .request(name, async () => {
      if (disposed) return
      held(true)
      await released
      held(false)
    })
    .catch(() => held(false))
  return () => {
    disposed = true
    release()
  }
}

/**
 * Reads a conversation for its queue: from this copy, and anew where the connection was lost since it was last read
 * here. How a run ended meanwhile, with a spend stop or an error, came as no event, and the copy does not say it.
 */
export function readsOf(input: {
  /** Counts how often the connection came back. */
  reconnects: () => number
  sync: (sessionID: string, options?: { force?: boolean }) => Promise<void>
}) {
  const reads = new Map<string, number>()
  const read = async (sessionID: string): Promise<void> => {
    const connection = input.reconnects()
    const missed = connection !== (reads.get(sessionID) ?? 0)
    // A read on its way is shared, and may have been asked for before the connection was lost: it is waited out.
    await input.sync(sessionID).catch((error: unknown) => {
      if (!missed) throw error
    })
    if (missed) await input.sync(sessionID, { force: true })
    if (connection !== input.reconnects()) return read(sessionID)
    reads.set(sessionID, connection)
  }
  return read
}

/** The drainer itself, free of Solid so the tests drive it directly. */
export function createFollowupDrain(input: {
  server: string
  store: FollowupStore
  locks?: FollowupLocks
  env: DrainEnv
  /** Sessions this window shows; without Web Locks only these drain. */
  showing?: () => ReadonlySet<string>
  onHolding?: (holding: boolean) => void
  onSending?: (session: string, id: string | undefined) => void
  /** Before a conversation that could not be read is read again, in milliseconds. */
  pause?: number
}) {
  const { server, store, env } = input
  const running = new Set<string>()
  const again = new Set<string>()
  const later = new Map<string, ReturnType<typeof setTimeout>>()
  let holding = false
  let disposed = false
  let releaseDrain: (() => void) | undefined

  const update = store.update.bind(store, server)

  // Stop, an undo and a Discard hold the queue until the person resumes it, wherever they are pressed: what waited in it
  // is given up, and must not go by itself a moment later.
  const unlisten = onStop((session) => {
    const idle = !env.working(session)
    void update(session, (current) => pause(current, "aborted", env.now(), idle) ?? KEEP).catch(() => undefined)
  })

  const exclusive = async <T,>(session: string, run: () => Promise<T>): Promise<T | undefined> => {
    if (!input.locks) return run()
    let result: T | undefined
    await input.locks.request(sendLock(server, session), { ifAvailable: true }, async (lock) => {
      if (lock) result = await run()
    })
    return result
  }

  const fail = async (item: FollowupItem, error: unknown): Promise<DrainResult> => {
    if (env.notFound(error, item.sessionID)) {
      await update(item.sessionID, () => undefined)
      return "dropped"
    }
    await update(item.sessionID, (current) => markFailed(current, item.id) ?? KEEP)
    env.failed(item, error)
    return "failed"
  }

  const deliver = async (head: FollowupItem, stop: AbortSignal): Promise<DrainResult> => {
    const session = head.sessionID
    if (head.claim) {
      // We hold this session's send lock, so the claim is from a send that never finished (a reload, a crash, a failure).
      const delivered = await env.delivered(head, head.claim.messageID).catch((error: unknown) => error)
      if (delivered instanceof Error || typeof delivered !== "boolean") return fail(head, delivered)
      if (delivered) {
        await update(session, (current) => remove(current, head.id))
        return "delivered"
      }
    }
    // The claim's ID keeps a message that is still on its way from going out twice. The engine refuses it for good once
    // the conversation has gone on past it.
    const kept = head.claim && !env.passed(session, head.claim.messageID) ? head.claim.messageID : undefined
    const messageID = kept ?? (await env.messageID(session))
    if (!kept) {
      let claimed = false
      await update(session, (current) => {
        const item = current?.items.find((entry) => entry.id === head.id)
        if (!current || !item || item.claim?.messageID !== head.claim?.messageID) return KEEP
        claimed = true
        return claim(current, head.id, messageID, env.now()) ?? KEEP
      })
      if (!claimed) return "held"
    }

    input.onSending?.(session, head.id)
    try {
      const sent = await env.send(head, messageID, stop, async () => {
        const now = await store.read(server, session)
        return !!now && !now.paused && now.items.some((item) => item.id === head.id)
      })
      if (!sent) {
        await update(session, (current) => release(current, head.id) ?? KEEP)
        return "held"
      }
      await update(session, (current) => remove(current, head.id))
      return "sent"
    } catch (error) {
      return fail(head, error)
    } finally {
      input.onSending?.(session, undefined)
    }
  }

  const step = async (session: string, manual: string | undefined): Promise<DrainResult> => {
    const stop = stopSignal(session)
    const queue = await store.read(server, session)
    const head = manual === undefined ? queue?.items[0] : queue?.items.find((item) => item.id === manual)
    if (!queue || !head) return "empty"
    if (!env.ready(head)) return "waiting"
    if (manual !== undefined) {
      if (!(await env.check(head))) return "held"
      // Stop pressed meanwhile paused the queue again, which takes this send back.
      if ((await store.read(server, session))?.paused?.at !== queue.paused?.at) return "held"
    }
    try {
      await env.sync(session)
    } catch (error) {
      if (!env.notFound(error, session)) {
        // Nothing else wakes a queue whose conversation could not be read.
        if (!disposed && !later.has(session))
          later.set(
            session,
            setTimeout(() => {
              later.delete(session)
              void attempt(session)
            }, input.pause ?? READ_AGAIN_MS),
          )
        return "waiting"
      }
      await update(session, () => undefined)
      return "dropped"
    }
    const gate = { ...env.gate(head), sending: false }
    if (manual !== undefined) {
      if (gate.child) return "held"
      // Send now and Retry are the user resuming the queue: the pause, the failure and the last run's ending go. How a
      // run that still works will end, nobody has seen yet. Unless it was stopped meanwhile: that pause stays.
      const seen = gate.busy ? undefined : gate.lastRun.id
      await update(session, (current) => (stop.aborted ? KEEP : (retry(current, seen) ?? KEEP)))
      return stop.aborted ? "held" : deliver(head, stop)
    }
    const next = nextToSend(queue, gate)
    if ("send" in next) return env.known(next.send) ? deliver(next.send, stop) : "waiting"
    if (next.hold === "ended") {
      const reason = next.reason
      await update(session, (current) => pause(current, reason, env.now()) ?? KEEP)
      env.paused(session, reason, gate.lastRun.id)
    }
    return "held"
  }

  const attempt = async (session: string, manual?: string): Promise<DrainResult> => {
    if (disposed) return "held"
    if (
      manual === undefined &&
      !drainsSession({ locked: !!input.locks, holding, showing: input.showing?.() ?? new Set() }, session)
    )
      return "held"
    if (running.has(session)) {
      if (manual === undefined) again.add(session)
      return "busy"
    }
    running.add(session)
    try {
      return (await exclusive(session, () => step(session, manual))) ?? "busy"
    } catch {
      return "failed"
    } finally {
      running.delete(session)
      if (again.delete(session)) void attempt(session)
    }
  }

  return {
    /** Takes the server's drain lock (a no-op without Web Locks, where the pages shown drain). */
    start() {
      if (!input.locks || releaseDrain || disposed) return
      releaseDrain = holdLock(input.locks, drainLock(server), (value) => {
        holding = value && !disposed
        input.onHolding?.(holding)
      })
    },
    dispose() {
      disposed = true
      later.forEach(clearTimeout)
      later.clear()
      unlisten()
      releaseDrain?.()
      releaseDrain = undefined
      if (holding) {
        holding = false
        input.onHolding?.(false)
      }
    },
    holding: () => holding,
    /** Sends a session's head when its gate opens. Safe to call often: a held queue returns without writing. */
    attempt: (session: string) => attempt(session),
    /** Send now or Retry: sends that item even while the session works, which steers the running turn. */
    async send(session: string, id: string) {
      const result = await attempt(session, id)
      return result === "sent" || result === "delivered"
    },
  }
}

/**
 * sendFollowupDraft as the drainer sends an item. From an idle session the session reads busy until the engine says
 * otherwise, so the next item waits for this turn to end. Send now and Retry while the session works steer the running
 * turn instead: that send marks nothing busy, and when it fails it never shows the running session idle (5.I.1).
 * `settle` sees to it that the conversation has a mode in the engine: an item an older version queued can wait in one
 * that has none. Where the engine does not take it, the item fails and stays for Retry; a stop meanwhile is no failure.
 * `allowed` is the last question before the words leave: what zero data retention says by then. A no leaves the item
 * where it is. `changing`: a mode the person picked meanwhile, which the item waits for.
 */
export async function sendQueued(input: {
  client: Parameters<typeof sendFollowupDraft>[0]["client"]
  scope: Parameters<typeof sendFollowupDraft>[0]["scope"]
  computer: Parameters<typeof sendFollowupDraft>[0]["computer"]
  sync: DirectorySync
  serverSync: ServerSync
  item: FollowupItem
  messageID: string
  settle: () => Promise<boolean>
  allowed: () => Promise<boolean>
  changing: () => Promise<boolean> | undefined
  t: (key: string) => string
  stop?: AbortSignal
}) {
  if (!(await input.settle())) {
    if (input.stop?.aborted) return false
    throw new Error(input.t("toast.permissions.mode.failed.title"))
  }
  if (!(await mayLeave(input.allowed, input.changing))) return false
  const steering = input.serverSync.session.data.session_working(input.item.sessionID)
  return sendFollowupDraft({
    client: input.client,
    scope: input.scope,
    computer: input.computer,
    sync: input.sync,
    serverSync: input.serverSync,
    draft: input.item,
    messageID: input.messageID,
    optimisticBusy: !steering,
    // Asked once more where it waited for the message before it.
    leave: () => mayLeave(input.allowed, input.changing),
    stop: input.stop,
  })
}

/**
 * What has to be known of its folder before an item goes out by itself: what runs and what waits for an answer there,
 * and the agent and the budget it runs with. One that begins like a command waits for their names too, as without them
 * it would go out as words. Nothing else of the folder holds it: its branch or its project say nothing to a message.
 */
export function folderNeeds(item: Pick<FollowupItem, "prompt" | "shell">): FolderNeed[] {
  const needs: FolderNeed[] = ["status", "permission", "question", "agent", "config"]
  return !item.shell && draftText(item.prompt).startsWith("/") ? [...needs, "command"] : needs
}

/** The item a draft becomes when it is queued: always mid-session, so it is marked replied (no repository file map). */
export function queuedItem(draft: FollowupDraft, id = Identifier.ascending("message")): FollowupItem {
  // A message that was sent from the queue still says which message it was: the next send is another one.
  return { ...draft, replied: true, id, claim: undefined }
}

/** A refused enqueue's toast. */
function refusalToast(
  refusal: Refusal | "failed",
  t: (key: string, params?: Record<string, string | number>) => string,
  error?: unknown,
) {
  if (refusal === "failed")
    return showToast({
      variant: "error",
      title: t("followup.toast.saveFailed.title"),
      description: formatServerError(error, t),
    })
  if (refusal === "attachments")
    return showToast({
      variant: "error",
      title: t("followup.toast.attachments.title"),
      description: t("followup.toast.attachments.description"),
    })
  showToast({
    variant: "error",
    title: t("followup.toast.full.title"),
    description:
      refusal === "session"
        ? t("followup.toast.full.session", { count: SESSION_LIMIT })
        : t("followup.toast.full.server", { count: SERVER_LIMIT }),
  })
}

function createFollowups() {
  const platform = usePlatform()
  const language = useLanguage()
  const store = createFollowupStore({
    backend: followupBackend(platform),
    locks: navigatorLocks(),
    channel: broadcastChannel(),
  })
  onCleanup(store.close)

  const [state, setState] = createStore({
    queues: {} as Record<string, Record<string, FollowupQueue | undefined> | undefined>,
    loaded: false,
    showing: {} as Record<string, Record<string, number | undefined> | undefined>,
    sending: {} as Record<string, Record<string, string | undefined> | undefined>,
  })

  const put = (server: string, session: string, queue: FollowupQueue | undefined) =>
    setState(
      "queues",
      produce((draft) => {
        draft[server] ??= {}
        const sessions = draft[server]!
        if (queue) sessions[session] = queue
        else delete sessions[session]
        if (Object.keys(sessions).length === 0) delete draft[server]
      }),
    )

  // A queue another window (or this one) changed is read again; only the newest read of a queue lands.
  const reads = new Map<string, number>()
  const touched = new Set<string>()
  const reload = (server: string, session: string) => {
    const key = `${server}\0${session}`
    const seq = (reads.get(key) ?? 0) + 1
    reads.set(key, seq)
    touched.add(key)
    void store
      .read(server, session)
      .then((queue) => {
        if (reads.get(key) === seq) put(server, session, queue)
      })
      .catch(() => undefined)
  }
  // One window sends every queue, so what was queued here can leave from another, and the other way round. Which one
  // sends it says nothing about the speed: when it was queued does.
  const queuedHere = new Set<string>()
  const queueHere = (draft: FollowupDraft) => {
    const item = queuedItem(draft)
    queuedHere.add(item.id)
    return item
  }
  const leaving = (claims: FollowupChange["claims"]) =>
    claims?.forEach((claim) => saidAt.set(claim.messageID, queuedHere.has(claim.id) ? 0 : queuedAt(claim.id)))
  onCleanup(
    store.subscribe((change) => {
      leaving(change.claims)
      reload(change.server, change.session)
    }),
  )

  void store
    .load()
    .then((all) => {
      for (const [server, sessions] of Object.entries(all))
        for (const [session, queue] of Object.entries(sessions)) {
          leaving(claimsOf(queue))
          if (!touched.has(`${server}\0${session}`)) put(server, session, queue)
        }
    })
    .catch(() => undefined)
    .finally(() => setState("loaded", true))

  const drains = new Map<string, FollowupDrain>()
  const queueOf = (server: string, session: string) => state.queues[server]?.[session]
  const total = (server: string) =>
    Object.values(state.queues[server] ?? {}).reduce((sum, queue) => sum + (queue?.items.length ?? 0), 0)

  return {
    store,
    /** False until the stored queues have been read. */
    loaded: () => state.loaded,
    /** Whether queues drain with their page closed (Web Locks); otherwise only the page showing a session drains. */
    locked: store.locked,
    queue: queueOf,
    items: (server: string, session: string) => queueOf(server, session)?.items ?? [],
    /** Sessions of a server that have queued items. */
    sessions: (server: string) =>
      Object.entries(state.queues[server] ?? {})
        .filter(([, queue]) => (queue?.items.length ?? 0) > 0)
        .map(([session]) => session),
    servers: () => serversWithItems(state.queues),
    sending: (server: string, session: string) => state.sending[server]?.[session],
    setSending: (server: string, session: string, id: string | undefined) =>
      setState("sending", server, (current) => ({ ...(current ?? {}), [session]: id })),
    /**
     * Queues a draft behind the session's others, marked replied (it is always queued mid-session). Refusals and
     * storage errors show a toast; the answer is undefined when it was queued.
     */
    async enqueue(server: string, draft: FollowupDraft): Promise<Refusal | "failed" | undefined> {
      const item = queueHere(draft)
      let refused: Refusal | undefined
      const error = await store
        .update(server, draft.sessionID, (current, context) => {
          const result = enqueue(current, item, context.total)
          if ("refused" in result) {
            refused = result.refused
            return KEEP
          }
          return result.queue
        })
        .then(
          () => undefined,
          (cause: unknown) => cause ?? new Error("storage"),
        )
      if (error) {
        refusalToast("failed", language.t, error)
        return "failed"
      }
      if (refused) refusalToast(refused, language.t)
      return refused
    },
    /** What enqueue would refuse, from this window's copy, so the composer can keep the text it would lose. */
    refusal(server: string, draft: FollowupDraft): Refusal | undefined {
      const result = enqueue(queueOf(server, draft.sessionID), { ...draft, id: "" }, total(server))
      if (!("refused" in result)) return
      refusalToast(result.refused, language.t)
      return result.refused
    },
    /** Holds what a stopped run had not read in front of the queue, unless it does not fit or cannot be stored. */
    unread: (server: string, session: string): UnreadQueue => ({
      keep(drafts) {
        const items = drafts.map(queueHere)
        return store
          .update(server, session, (current, context) => {
            const result = putBack(current, items, context.total, Date.now())
            return "refused" in result ? KEEP : result.queue
          })
          .then(
            (queue) =>
              queue?.items.some((item) => item.id === items[0]?.id) ? items.map((item) => item.id) : undefined,
            () => undefined,
          )
      },
      drop: (id) => store.update(server, session, (current) => remove(current, id)).catch(() => undefined),
    }),
    remove: (server: string, session: string, id: string) =>
      store.update(server, session, (current) => remove(current, id)).catch(() => undefined),
    /** `working`: a run is going on, which is what stops. */
    pause: (server: string, session: string, reason: PauseReason, working: boolean) =>
      store
        .update(server, session, (current) => pause(current, reason, Date.now(), !working) ?? KEEP)
        .catch(() => undefined),
    resume: (server: string, session: string, lastRunID?: string) =>
      store.update(server, session, (current) => resume(current, lastRunID) ?? KEEP).catch(() => undefined),
    /** Send now or Retry from the dock. False when nothing went out (no drainer, the item gone, another send). */
    send(server: string, session: string, id: string) {
      const drain = drains.get(server)
      if (!drain) return Promise.resolve(false)
      return drain.send(session, id)
    },
    /** Moves an older page's `followup.v1` queues into this store; how many sessions it moved. */
    async adoptLegacy(server: string, legacy: unknown) {
      const queues = legacyQueues(legacy)
      for (const [session, queue] of Object.entries(queues))
        await store.update(server, session, (current, context) => adopt(current, queue, context.total) ?? KEEP)
      return Object.keys(queues).length
    },
    /** A page shows this session: without Web Locks, only shown sessions drain. */
    showing(server: string, session: string) {
      setState("showing", server, (current) => ({ ...(current ?? {}), [session]: (current?.[session] ?? 0) + 1 }))
      return () =>
        setState("showing", server, (current) => ({ ...(current ?? {}), [session]: (current?.[session] ?? 1) - 1 }))
    },
    shown: (server: string) =>
      new Set(
        Object.entries(state.showing[server] ?? {})
          .filter(([, count]) => (count ?? 0) > 0)
          .map(([session]) => session),
      ),
    registerDrain(server: string, drain: FollowupDrain) {
      drains.set(server, drain)
      return () => {
        if (drains.get(server) === drain) drains.delete(server)
      }
    },
  }
}

export type Followups = ReturnType<typeof createFollowups>

export const { use: useFollowups, provider: FollowupProvider } = createSimpleContext({
  name: "Followups",
  gate: false,
  init: createFollowups,
})

/** Why a queue paused, as the toast and the dock say it. */
export function pausedText(reason: PauseReason, t: (key: string) => string) {
  return t(`followup.paused.${reason}`)
}

const ZDR_RETRY_MS = 30_000

/** One server's drainer, mounted under that server's SDK and sync providers. */
function ServerDrain() {
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const global = useGlobal()
  const followups = useFollowups()
  const language = useLanguage()
  const permission = usePermission()
  const platform = usePlatform()
  const dialog = useDialog()
  const navigate = useNavigate()
  const signature = useSignature()
  const server = untrack(() => ServerConnection.key(serverSDK().server))

  const [holding, setHolding] = createSignal(false)
  // The directory syncs this drainer holds. A map, not a store: a store would wrap their proxies.
  const directories = new Map<string, DirectorySync>()
  const [held, setHeld] = createSignal(0)
  const directoryOf = (path: string) => {
    held()
    return directories.get(directoryKey(path))
  }

  const env: DrainEnv = {
    ready(item) {
      // This window's own setting is the mode of a conversation that has none yet.
      if (!permission.ready()) return false
      if (!global.servers.health[server as ServerConnection.Key]?.healthy) return false
      const known = directoryOf(item.sessionDirectory)?.data.known
      return folderNeeds(item).every((need) => known?.[need])
    },
    sync: readsOf({
      reconnects: () => serverSync().reconnects(),
      sync: (sessionID, options) => serverSync().session.sync(sessionID, options),
    }),
    working: (sessionID) => serverSync().session.data.session_working(sessionID),
    gate(item) {
      const sync = serverSync()
      const info = sync.session.get(item.sessionID)
      const plan = Option.getOrUndefined(SessionPlan.decodeSummary(info?.metadata?.plan))
      const waits = plan && ["drafting", "ready"].includes(plan.state) ? plan.messageID : undefined
      const messages = sync.session.data.message[item.sessionID]
      const sessions = directoryOf(info?.directory ?? item.sessionDirectory)?.data.session ?? []
      return {
        busy: env.working(item.sessionID),
        blocked:
          !!sessionPermissionRequest(sessions, sync.session.data.permission, item.sessionID) ||
          !!sessionQuestionRequest(sessions, sync.session.data.question, item.sessionID),
        child: !!info?.parentID,
        lastRun: lastRunBefore(
          item,
          lastRunEnded(messages),
          waits,
          messages?.find((message) => message.id === waits)?.time.created,
        ),
      }
    },
    // A shell command asks no model.
    known: (item) => item.shell === true || zdr.answer() === "known",
    async check(item) {
      if (item.shell || (await zdr.confirm(ZDR_CONFIRM_MS))) return true
      showToast({
        variant: "error",
        title: language.t("prompt.zdr.unknown.title"),
        description: language.t("prompt.zdr.unknown.description"),
      })
      return false
    },
    async send(item, messageID, stop, running) {
      // The claim took time, and an engine that reloaded its settings meanwhile is being asked again.
      if (!env.known(item)) return false
      const sync = directoryOf(item.sessionDirectory)
      if (!sync) throw new Error("The session's folder is not loaded")
      const client = serverSDK().createClient({ directory: item.sessionDirectory, throwOnError: true })
      return sendQueued({
        client,
        scope: serverSDK().scope,
        computer: platform.computer,
        sync,
        serverSync: serverSync(),
        item,
        messageID,
        stop,
        // One that goes out by itself leaves the mode of a conversation that has one: the latest choice may have been
        // made in another window. Send now and Resume settle it where they are pressed (pages/session.tsx).
        settle: async () =>
          permission.hasMode(item.sessionID, item.sessionDirectory) ||
          permission.settle(item.sessionID, item.sessionDirectory, client),
        allowed: async () => (item.shell === true || (await zdr.confirm(ZDR_CONFIRM_MS))) && (await running()),
        changing: () => permission.changing(item.sessionID, item.sessionDirectory),
        t: language.t,
      })
    },
    async delivered(item, messageID) {
      if ((serverSync().session.data.message[item.sessionID] ?? []).some((message) => message.id === messageID))
        return true
      const result = await serverSDK()
        .createClient({ directory: item.sessionDirectory, throwOnError: false })
        .session.message({ sessionID: item.sessionID, messageID }, { throwOnError: false })
      if (result.data) return true
      if (result.response?.status === 404) return false
      throw result.error instanceof Error ? result.error : new Error(language.t("common.requestFailed"))
    },
    passed: (sessionID, messageID) =>
      (serverSync().session.data.message[sessionID] ?? []).some(
        (message) => message.id > messageID && (message.role === "user" || message.time.completed !== undefined),
      ),
    notFound: (error, sessionID) =>
      isSessionNotFoundError(error, sessionID) || isLocalSessionNotFoundError(error, sessionID),
    failed(item, error) {
      if (error instanceof ComputerSendGate.Refusal) {
        const computer = platform.computer
        showComputerRefusal(
          error,
          language.t,
          computer ? (target) => void openComputerSetup(dialog, computer, { target }) : undefined,
        )
        return
      }
      showToast({
        variant: "error",
        title: language.t("followup.toast.failed.title"),
        description: formatServerError(error, language.t),
        actions: [
          {
            label: language.t("followup.toast.openSession"),
            onClick: () => navigate(sessionHref(server as ServerConnection.Key, item.sessionID)),
          },
        ],
      })
    },
    paused(sessionID, reason, lastRunID) {
      // In the redesign the chat that is open says it over its message box, with the same Resume.
      if (signature() && followups.shown(server).has(sessionID)) return
      showToast({
        title: language.t("followup.toast.paused.title", { reason: pausedText(reason, language.t) }),
        actions: [
          {
            label: language.t("followup.toast.resume"),
            onClick: () => void followups.resume(server, sessionID, lastRunID),
          },
          {
            label: language.t("followup.toast.openSession"),
            onClick: () => navigate(sessionHref(server as ServerConnection.Key, sessionID)),
          },
        ],
      })
    },
    messageID: async (sessionID) => {
      const session = serverSync().session
      await session.readLastID(sessionID)
      return session.nextID(sessionID)
    },
    now: () => Date.now(),
  }

  const drain = createFollowupDrain({
    server,
    store: followups.store,
    locks: navigatorLocks(),
    env,
    showing: () => untrack(() => followups.shown(server)),
    onHolding: setHolding,
    onSending: (session, id) => followups.setSending(server, session, id),
  })
  onCleanup(followups.registerDrain(server, drain))
  drain.start()
  onCleanup(drain.dispose)

  const sessions = createMemo(() => followups.sessions(server), [], {
    equals: (a, b) => a.length === b.length && a.every((value, index) => value === b[index]),
  })
  // Of this drainer's own server, whichever one is selected in the app.
  const zdr = useZdrStatus({ sdk: serverSDK, when: () => sessions().length > 0 })
  const paths = createMemo(
    () => [
      ...new Set(
        sessions().flatMap((session) => followups.items(server, session).map((item) => item.sessionDirectory)),
      ),
    ],
    [],
    { equals: (a, b) => a.length === b.length && a.every((value, index) => value === b[index]) },
  )

  // Sessions with queued items keep their messages loaded, so their last run's ending stays readable.
  createEffect(
    on(sessions, (list) => {
      const sync = untrack(serverSync)
      for (const session of list) {
        sync.session.pin(session)
        onCleanup(() => sync.session.unpin(session))
      }
    }),
  )

  // Wakes the drainer whenever a queue's gate may have opened; a held queue costs no storage read.
  createEffect(() => {
    const shown = followups.locked ? undefined : followups.shown(server)
    if (followups.locked && !holding()) return
    for (const session of sessions()) {
      if (shown && !shown.has(session)) continue
      const queue = followups.queue(server, session)
      const head = queue?.items[0]
      if (!head || !env.ready(head)) continue
      const next = nextToSend(queue, { ...env.gate(head), sending: !!followups.sending(server, session) })
      if ("send" in next ? env.known(head) : next.hold === "ended") untrack(() => void drain.attempt(session))
    }
  })

  // A queue nobody is looking at has no Enter to ask again with, so it asks by itself.
  createEffect(() => {
    if (sessions().length === 0 || zdr.answer() !== "failed") return
    const timer = setTimeout(zdr.refresh, ZDR_RETRY_MS)
    onCleanup(() => clearTimeout(timer))
  })

  return (
    <For each={paths()}>
      {(path) => {
        // Holding the directory's sync keeps its bootstrap (agents, commands, config, statuses) loaded and current.
        const sync = serverSync().ensureDirSyncContext(path)
        void serverSync().project.open(path)
        const key = directoryKey(path)
        directories.set(key, sync)
        setHeld((count) => count + 1)
        onCleanup(() => {
          if (directories.get(key) === sync) directories.delete(key)
          setHeld((count) => count + 1)
        })
        const missing = () => {
          const known = sync.data.known
          return [
            ...new Set(
              sessions()
                .flatMap((session) => followups.items(server, session))
                .filter((item) => item.sessionDirectory === path)
                .flatMap(folderNeeds),
            ),
          ].filter((need) => !known?.[need])
        }
        const waits = createMemo(() => (!followups.locked || holding()) && missing().length > 0)
        // One request that failed, or that nobody answered, would hold the queue for as long as the window is open.
        createEffect(() => {
          if (!waits()) return
          const next: { timer?: ReturnType<typeof setTimeout> } = {}
          const again = (pause: number) => {
            next.timer = setTimeout(() => {
              void untrack(serverSync).project.readAgain(path, untrack(missing))
              again(Math.min(pause * 2, READ_AGAIN_MAX_MS))
            }, pause)
          }
          again(READ_AGAIN_MS)
          onCleanup(() => clearTimeout(next.timer))
        })
        return null
      }}
    </For>
  )
}

/** By its key: a drainer goes on when its server gets a new name or password. */
function DrainFor(props: { server: ServerConnection.Key }) {
  const global = useGlobal()
  const conn = createMemo(() => global.servers.list().find((item) => ServerConnection.key(item) === props.server))
  return (
    <ServerSDKProvider server={conn}>
      <ServerSyncProvider server={conn}>
        {/* No folder: the one in the address is the selected server's, which need not be this one. */}
        <PermissionProvider directory={() => ""}>
          <ServerDrain />
        </PermissionProvider>
      </ServerSyncProvider>
    </ServerSDKProvider>
  )
}

/** Drainers for the servers that are not selected, mounted only while they have queued items. */
export function FollowupBackgroundDrains() {
  const global = useGlobal()
  const server = useServer()
  const followups = useFollowups()
  const keys = createMemo(
    () => {
      const queued = new Set(followups.servers())
      return global.servers
        .list()
        .map((conn) => ServerConnection.key(conn))
        .filter((key) => key !== server.key && queued.has(key))
    },
    [],
    { equals: (a, b) => a.length === b.length && a.every((value, index) => value === b[index]) },
  )
  return <For each={keys()}>{(key) => <DrainFor server={key} />}</For>
}

/** The selected server's drainer and the background ones. Mounted once, in the router root. */
export function FollowupDrains(): JSX.Element {
  const server = useServer()
  return (
    <>
      <Show when={server.current && ServerConnection.key(server.current)} keyed>
        {(key) => <DrainFor server={key} />}
      </Show>
      <FollowupBackgroundDrains />
    </>
  )
}

/** The queue's store and drainers for the whole app. */
export function FollowupQueueProvider(props: ParentProps) {
  return (
    <FollowupProvider>
      {props.children}
      <FollowupDrains />
    </FollowupProvider>
  )
}
