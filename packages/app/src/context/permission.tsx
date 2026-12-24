import { type Accessor, createEffect, createMemo, createRoot, createSignal, onCleanup, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { createSimpleContext } from "@vectordevai/ui/context"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { PermissionRequest, Session, VectorClient } from "@vectordevai/sdk/v2/client"
import { Persist, persisted } from "@/utils/persist"
import { createRefCountMap } from "@/utils/refcount"
import type { ServerScope } from "@/utils/server-scope"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "./server-sync"
import { usePlatform } from "./platform"
import { useParams } from "@solidjs/router"
import { decode64 } from "@/utils/base64"
import { formatServerError } from "@/utils/server-errors"
import { stopSignal } from "@/utils/stop-signal"
import { showToast } from "@/utils/toast"
import { trackAutoAnswer } from "./auto-answers"
import { useLanguage } from "./language"
import { ANSWER_WITHIN_MS, modeKey, ownSettingsAllow, setMode } from "./permission-mode"
import {
  acceptKey,
  directoryAcceptKey,
  isDirectoryAutoAccepting,
  autoRespondsPermission,
  phoneReviewAsk,
  phoneTurnAllows,
  sessionLineage,
} from "./permission-auto-respond"

type PermissionRespondFn = (input: {
  sessionID: string
  permissionID: string
  response: "once" | "always" | "reject"
  directory?: string
}) => Promise<boolean>

function isNonAllowRule(rule: unknown) {
  if (!rule) return false
  if (typeof rule === "string") return rule !== "allow"
  if (typeof rule !== "object") return false
  if (Array.isArray(rule)) return false

  for (const action of Object.values(rule)) {
    if (action !== "allow") return true
  }

  return false
}

function hasPermissionPromptRules(permission: unknown) {
  if (!permission) return false
  if (typeof permission === "string") return permission !== "allow"
  if (typeof permission !== "object") return false
  if (Array.isArray(permission)) return false

  const config = permission as Record<string, unknown>
  return Object.values(config).some(isNonAllowRule)
}

/** How long after a failed automatic answer it is given again. After the last one the question is the person's. */
const ANSWER_AGAIN_MS = [1_000, 3_000, 10_000]

/** Changes to the windows' own Full access settings, by key. Undefined takes one away. */
type Accepts = Record<string, boolean | undefined>
/** The changes made since this window opened, here and in the others (`elsewhere`), each with its time. */
type Changes = Record<string, { accept: boolean | undefined; at: number; elsewhere?: boolean }>

/**
 * What this window holds and does about one server's modes and questions. Several of these providers are mounted at once
 * (the layout's, the page's), so they share it: a mode chosen in one counts in all, and a question gets one answer.
 */
const windowState = createRefCountMap((scope) => {
  const [store, setStore] = createStore({ autoAccept: {} as Record<string, boolean> })
  const [, save, init] = persisted(
    {
      ...Persist.serverGlobal(scope as ServerScope, "permission", ["permission.v3"]),
      migrate(value) {
        if (!value || typeof value !== "object" || Array.isArray(value)) return value

        const data = value as Record<string, unknown>
        if (data.autoAccept) return value

        return {
          ...data,
          autoAccept:
            typeof data.autoAcceptEdits === "object" && data.autoAcceptEdits && !Array.isArray(data.autoAcceptEdits)
              ? data.autoAcceptEdits
              : {},
        }
      },
    },
    [store, setStore],
  )
  // The desktop reads the stored settings from the disk, and they then replace all that is held here. What was chosen
  // before that is only held, not saved over them, and is put on top of them once they are read.
  const [ready, setReady] = createSignal(!(init instanceof Promise))
  const changes: Changes = {}
  // All of them each time: a window saves its whole copy, and one that did so meanwhile may not have had them yet.
  const put = (stored = untrack(ready)) => {
    if (Object.keys(changes).length === 0) return
    const accepts = Object.fromEntries(Object.entries(changes).map(([key, item]) => [key, item.accept]))
    if (stored) save("autoAccept", accepts)
    else setStore("autoAccept", accepts)
  }
  const read = Promise.resolve(init)
    .catch(() => undefined)
    .then(() => {
      if (untrack(ready)) return
      put(true)
      setReady(true)
    })
  // Every window answers questions by its own copy, and an engine that knows no modes tells the others of no choice. The
  // latest choice counts in all of them, and Manual where two are made at the same time. A window that opens asks for
  // what the disk may not have yet.
  const others = new BroadcastChannel("vector.permission")
  others.onmessage = (event: MessageEvent<{ scope: string; changes?: Changes }>) => {
    if (event.data.scope !== scope) return
    if (!event.data.changes) return others.postMessage({ scope, changes })
    const later = Object.entries(event.data.changes).filter(([key, item]) => {
      const own = changes[key]
      return !own || item.at > own.at || (item.at === own.at && own.accept === true && item.accept !== true)
    })
    Object.assign(changes, Object.fromEntries(later.map(([key, item]) => [key, { ...item, elsewhere: true }])))
    put()
  }
  others.postMessage({ scope })
  onCleanup(() => others.close())
  // The modes this window is telling the engine, until it has answered.
  const [chosen, setChosen] = createStore<Record<string, { mode: PermissionMode.Mode; picked: boolean } | undefined>>(
    {},
  )
  // Requests auto-accept leaves to a person: a paired phone started their turn (Vector Remote, S6), or its own answer
  // did not reach the engine.
  const [held, setHeld] = createSignal<ReadonlySet<string>>(new Set())
  return {
    store,
    ready,
    /** The stored settings are read. */
    read,
    /** `at`: when the person chose it, where the engine has taken it only since. */
    change(accepts: Accepts, at = Date.now()) {
      const made = Object.fromEntries(
        Object.entries(accepts).map(([key, accept]) => [
          key,
          { accept, at: Math.max(at, (changes[key]?.at ?? 0) + 1) },
        ]),
      )
      Object.assign(changes, made)
      others.postMessage({ scope, changes: made })
      put()
    },
    /** The time of a choice made now: later than every one this window knows for the key. */
    moment: (key: string) => Math.max(Date.now(), (changes[key]?.at ?? 0) + 1),
    /** Whether Manual was chosen in another window after `at`. */
    manualSince(key: string, at: number) {
      const last = changes[key]
      return last?.accept === false && last.elsewhere === true && last.at > at
    },
    chosen,
    setChosen,
    held,
    setHeld,
    // One at a time for each conversation, so the person's last choice is the one that stays.
    telling: new Map<string, Promise<boolean>>(),
    responded: new Map<string, number>(),
    deciding: new Set<string>(),
    enableVersion: new Map<string, number>(),
  }
})

/** Keeps what the window holds about a server while something in it goes on, also when its last page has gone. */
const keep = (scope: string) =>
  createRoot((dispose) => {
    windowState(scope)
    return dispose
  })

export type ManualAsks = ReturnType<ReturnType<typeof usePermission>["manualAsks"]>

export const { use: usePermission, provider: PermissionProvider } = createSimpleContext({
  name: "Permission",
  gate: false,
  init: (props: { directory?: Accessor<string | undefined> }) => {
    const params = useParams()
    const serverSDK = useServerSDK()
    const serverSync = useServerSync()
    const platform = usePlatform()
    const language = useLanguage()
    const {
      store,
      change,
      moment,
      manualSince,
      ready,
      read,
      chosen,
      setChosen,
      held,
      setHeld,
      telling,
      responded,
      deciding,
      enableVersion,
    } = windowState(serverSDK().scope)
    if (!ready()) void read.then(keep(serverSDK().scope))

    const permissionsEnabled = createMemo(() => {
      const directory = props.directory?.() ?? decode64(params.dir)
      if (!directory) return false
      const [store] = serverSync().child(directory)
      return hasPermissionPromptRules(store.config.permission)
    })

    /** Whether the engine said what it can do, or is one from before it could. */
    function capabilitiesKnown() {
      const sync = serverSync()
      return sync.capabilitiesState() !== "reading" && !sync.capabilitiesUnreached()
    }

    /** A session and those above it, nearest first, as far as this window knows them. */
    function known(sessionID: string, directory?: string) {
      const listed = directory ? serverSync().child(directory, { bootstrap: false })[0].session : []
      const above = (id: string | undefined, seen: Session[]): Session[] => {
        const session = id && (serverSync().session.peek(id) ?? listed.find((item) => item.id === id))
        if (!session || seen.some((item) => item.id === session.id)) return seen
        return above(session.parentID, [...seen, session])
      }
      return above(sessionID, [])
    }

    /** The conversation a session works for, as far as this window knows it: the one whose mode a choice here sets. */
    const conversation = (sessionID: string, directory?: string) => {
      const lineage = known(sessionID, directory)
      const own = lineage.findIndex(PermissionMode.separate)
      return (own === -1 ? lineage : lineage.slice(0, Math.max(own, 1))).at(-1)?.id ?? sessionID
    }

    /** The mode on its way to the engine for the conversation of a session. */
    const choice = (sessionID: string, directory?: string) => chosen[conversation(sessionID, directory)]

    /** The mode the engine holds for a conversation, with none for one nobody sent into from a message box. */
    const engineMode = (sessionID: string, directory?: string) => PermissionMode.of(known(sessionID, directory))?.mode

    /** Whether anything works in a conversation: itself, or a helper below it. */
    const working = (sessionID: string, directory?: string) =>
      Object.entries(serverSync().session.data.session_status).some(
        ([id, status]) =>
          (status?.type ?? "idle") !== "idle" &&
          (id === sessionID || known(id, directory).some((item) => item.id === sessionID)),
      )

    /**
     * Tells the engine the mode of a conversation. Resolves to whether it runs in that mode from here on; when not, the
     * person was told why. An engine that knows no modes is told nothing, and its message box says so. While nobody
     * knows whether it does, the mode is not set, and only a message in Full access may go. One that seems to have the
     * mode is told all the same: another window may have changed it while this one heard nothing.
     */
    function tell(
      sessionID: string,
      directory: string,
      mode: PermissionMode.Mode,
      input: { to?: VectorClient; taken?: (at: number) => void } = {},
    ) {
      const sdk = serverSDK()
      const sync = serverSync()
      const top = conversation(sessionID, directory)
      const done = keep(sdk.scope)
      const at = moment(acceptKey(top, directory))
      setChosen(top, { mode, picked: input.taken !== undefined || untrack(() => chosen[top]?.picked === true) })
      const failed = (description: string) => {
        showToast({ variant: "error", title: language.t("toast.permissions.mode.failed.title"), description })
        return false
      }
      const reason = (error: unknown) => formatServerError(error, language.t, language.t("common.requestFailed"))
      const run = async () => {
        const engine = capabilitiesKnown()
          ? { data: sync.capabilities(), isSuccess: true }
          : await Promise.race([
              sync.rereadCapabilities(),
              new Promise<undefined>((resolve) => setTimeout(resolve, ANSWER_WITHIN_MS)),
            ])
        if (!engine?.data?.permissionMode) {
          const known = engine?.isSuccess && !engine.data?.failed
          if (known || (mode === "full" && !input.taken)) return true
          return failed(language.t("toast.permissions.mode.unknown.description"))
        }
        const result = await setMode(input.to ?? sdk.client, {
          sessionID,
          directory,
          mode,
          key: await modeKey(sdk.scope, platform),
        })
        if ("error" in result) {
          if (!result.refused) return failed(reason(result.error))
          // Refused is in Manual, whatever this window thought; the message box says so from here on.
          await sync.session.resolve(top, { force: true }).catch(() => undefined)
          return failed(language.t("toast.permissions.mode.refused.description"))
        }
        sync.session.remember(result.session)
        return true
      }
      const told = (telling.get(top) ?? Promise.resolve())
        .then(run)
        .catch((error: unknown) => failed(reason(error)))
        .then((taken) => {
          // Full access that was long on its way: Manual chosen meanwhile in another window is the latest choice.
          const late = taken && mode === "full" && manualSince(acceptKey(top, directory), at)
          if (late) void choose(top, directory, "manual")
          if (taken && !late) input.taken?.(at)
          return taken
        })
        .finally(() => {
          done()
          if (telling.get(top) !== told) return
          telling.delete(top)
          setChosen(top, undefined)
        })
      telling.set(top, told)
      return told
    }

    // The engine hears of a choice in a conversation at once, whether or not it has a mode or something works in it: the
    // next message may come from somewhere else (a phone, an automation), and the person's latest choice wins there too.
    // This window keeps the choice once the engine has taken it, so one that fails leaves the old mode in the box.
    function choose(sessionID: string, directory: string, mode: PermissionMode.Mode) {
      return tell(sessionID, directory, mode, {
        taken: (at) => remember(conversation(sessionID, directory), directory, mode === "full", at),
      })
    }

    /** This window's own setting for a conversation. The mode the engine holds comes before it. */
    function remember(sessionID: string, directory: string, accept: boolean, at?: number) {
      change({ [sessionID]: undefined, [acceptKey(sessionID, directory)]: accept }, at)
    }

    const MAX_RESPONDED = 1000
    const RESPONDED_TTL_MS = 60 * 60 * 1000

    function pruneResponded(now: number) {
      for (const [id, ts] of responded) {
        if (now - ts < RESPONDED_TTL_MS) break
        responded.delete(id)
      }

      for (const id of responded.keys()) {
        if (responded.size <= MAX_RESPONDED) break
        responded.delete(id)
      }
    }

    const respond: PermissionRespondFn = (input) =>
      serverSDK()
        .client.permission.respond(input)
        .then(
          () => true,
          () => {
            responded.delete(input.permissionID)
            return false
          },
        )

    function respondOnce(permission: PermissionRequest, directory?: string) {
      const now = Date.now()
      const hit = responded.has(permission.id)
      responded.delete(permission.id)
      responded.set(permission.id, now)
      pruneResponded(now)
      if (hit) return Promise.resolve(true)
      return respond({
        sessionID: permission.sessionID,
        permissionID: permission.id,
        response: "once",
        directory,
      })
    }

    /** Whether a conversation has Full access: by the mode the engine holds, or else by this window's setting. */
    const hasAutoAccept = (sessionID: string, directory?: string) =>
      autoRespondsPermission(store.autoAccept, known(sessionID, directory), { sessionID }, directory)

    /** Whether the person wants Full access here: their choice on its way, or what the conversation has. */
    function wantsAutoAccept(sessionID: string, directory?: string) {
      const mode = choice(sessionID, directory)?.mode
      return mode ? mode === "full" : hasAutoAccept(sessionID, directory)
    }

    const knowsNoModes = () => capabilitiesKnown() && !serverSync().capabilities().permissionMode

    /**
     * Whether the message box says Full access. It says what holds in the engine: a choice counts once the engine has
     * taken it, and a conversation it holds no mode for asks nothing while something works in it.
     */
    function isAutoAccepting(sessionID: string, directory?: string) {
      if (hasAutoAccept(sessionID, directory)) return true
      if (knowsNoModes()) return false
      const mode = engineMode(sessionID, directory)
      return mode ? mode === "full" : working(sessionID, directory)
    }

    /**
     * What the mode in the message box waits for: the mode the engine has yet to take, or `reading` while this window
     * has yet to read what the engine can do, the conversation, or whether something works in one without a mode. One
     * the person picks waits also where the box says it already: the engine may hold none yet.
     */
    function modePending(sessionID: string, directory: string) {
      const own = choice(sessionID, directory)
      if (own) {
        const shown = (own.mode === "full") === isAutoAccepting(sessionID, directory)
        const holds = !own.picked || knowsNoModes() || engineMode(sessionID, directory) === own.mode
        return shown && holds ? undefined : own.mode
      }
      if (!ready()) return "reading" as const
      if (knowsNoModes() || engineMode(sessionID, directory)) return undefined
      if (!serverSync().capabilitiesRead() || serverSync().capabilitiesUnreached()) return "reading" as const
      const top = known(sessionID, directory).at(-1)
      if (top && !top.parentID && serverSync().child(directory, { bootstrap: false })[0].status_read) return undefined
      return "reading" as const
    }

    function isAutoAcceptingDirectory(directory: string) {
      return isDirectoryAutoAccepting(store.autoAccept, directory)
    }

    function shouldAutoRespond(permission: PermissionRequest, directory?: string) {
      // What is stored may say Manual. The question waits, and is answered or shown once it is read.
      if (!ready()) return false
      if (held().has(permission.id)) return false
      const sessions = known(permission.sessionID, directory)
      // Manual counts from the moment it is chosen, Full access once the engine has taken it.
      if (sessions.some((item) => chosen[item.id]?.mode === "manual")) return false
      return autoRespondsPermission(store.autoAccept, sessions, permission, directory)
    }

    // Another window or computer may have chosen Manual while this one heard nothing, so the engine is asked again.
    async function readAbove(sessionID: string, seen: string[] = []): Promise<void> {
      const session = await serverSync().session.resolve(sessionID, { force: true })
      if (!session.parentID || seen.includes(sessionID)) return
      return readAbove(session.parentID, [...seen, sessionID])
    }

    const hold = (id: string) => setHeld((current) => new Set([...current].slice(-999)).add(id))

    // Whether auto-accept answers this request: its settings say so and no paired phone started its turn. A request in
    // a phone's turn is held for a person, shown here as any other request is (Vector Remote, S6).
    async function willAutoRespond(permission: PermissionRequest, directory?: string) {
      if (!shouldAutoRespond(permission, directory)) return false
      const complete = await readAbove(permission.sessionID).then(
        () => true,
        () => false,
      )
      if (!complete) {
        hold(permission.id)
        return false
      }
      const session = known(permission.sessionID, directory)
      const review = phoneReviewAsk(permission, directory)
      const allowed = await phoneTurnAllows(
        platform.remote ? (ids) => platform.remote!.isPhoneTurn(ids, review) : undefined,
        sessionLineage(session, permission.sessionID),
      )
      if (!allowed) hold(permission.id)
      return allowed && shouldAutoRespond(permission, directory)
    }

    // An answer the engine did not get is given again, as the question is shown to nobody meanwhile. One that never
    // arrives leaves the question to the person, so no work waits unseen.
    async function answer(
      permission: PermissionRequest,
      directory?: string,
      again = ANSWER_AGAIN_MS,
    ): Promise<boolean> {
      if (!(await willAutoRespond(permission, directory))) return false
      if (await respondOnce(permission, directory)) return true
      const [delay, ...rest] = again
      if (delay === undefined) {
        hold(permission.id)
        return false
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
      // Answered elsewhere, or withdrawn.
      if (!serverSync().session.data.permission[permission.sessionID]?.some((item) => item.id === permission.id))
        return false
      return answer(permission, directory, rest)
    }

    function autoRespond(permission: PermissionRequest, directory?: string) {
      if (deciding.has(permission.id)) return
      deciding.add(permission.id)
      // Shared before the desktop is asked about a phone's turn, so a helper's phone alert waits for this answer
      // however long it takes (helper-phone-alert.ts).
      trackAutoAnswer(
        permission.id,
        answer(permission, directory).finally(() => deciding.delete(permission.id)),
      )
    }

    // What Full access answers is shown to nobody, so a question that came before a reload, or while no window was open,
    // is answered as soon as this window has it. It waits in the folder of the conversation at the top.
    createEffect(() => {
      if (!ready()) return
      for (const item of Object.values(serverSync().session.data.permission).flat()) {
        const directory = known(item.sessionID).at(-1)?.directory
        if (directory && shouldAutoRespond(item, directory)) untrack(() => autoRespond(item, directory))
      }
    })

    function bumpEnableVersion(sessionID: string, directory?: string) {
      const key = acceptKey(sessionID, directory)
      const next = (enableVersion.get(key) ?? 0) + 1
      enableVersion.set(key, next)
      return next
    }

    const unsubscribe = serverSDK().event.listen((e) => {
      const event = e.details
      if (event?.type === "permission.replied") {
        const requestID = (event.properties as { requestID?: string }).requestID
        if (requestID && held().has(requestID))
          setHeld((current) => new Set([...current].filter((id) => id !== requestID)))
        return
      }
      if (event?.type !== "permission.asked") return
      autoRespond(event.properties, e.name)
    })
    onCleanup(unsubscribe)

    function enableDirectory(directory: string) {
      change({ [directoryAcceptKey(directory)]: true })

      serverSDK()
        .client.permission.list({ directory })
        .then((x) => {
          if (!isAutoAcceptingDirectory(directory)) return
          for (const perm of x.data ?? []) {
            if (!perm?.id) continue
            autoRespond(perm, directory)
          }
        })
        .catch(() => undefined)
    }

    function disableDirectory(directory: string) {
      change({ [directoryAcceptKey(directory)]: false })
    }

    function enable(sessionID: string, directory: string) {
      const key = acceptKey(sessionID, directory)
      const version = bumpEnableVersion(sessionID, directory)
      const taken = choose(sessionID, directory, "full")
      const client = serverSDK().client
      void taken
        .then((taken) => (taken ? client.permission.list({ directory }) : undefined))
        .then((x) => {
          if (enableVersion.get(key) !== version) return
          if (!isAutoAccepting(sessionID, directory)) return
          for (const perm of x?.data ?? []) {
            if (!perm?.id) continue
            autoRespond(perm, directory)
          }
        })
        .catch(() => undefined)
      return taken
    }

    function disable(sessionID: string, directory: string) {
      bumpEnableVersion(sessionID, directory)
      return choose(sessionID, directory, "manual")
    }

    const ownSettings = createMemo(() => ownSettingsAllow(serverSync().globalConfig()?.permission))

    /**
     * Before the person sends a message or starts work in a conversation: the engine it goes to has the mode the box
     * shows. False when it did not take it, and the person was told why, or when they stopped the conversation
     * meanwhile: then nothing may be sent.
     */
    async function settle(sessionID: string, directory: string, client?: VectorClient): Promise<boolean> {
      const stop = stopSignal(sessionID)
      if (!ready()) await read
      const full = wantsAutoAccept(sessionID, directory)
      const taken =
        !full && ownSettings() === "everything"
          ? true
          : await tell(sessionID, directory, full ? "full" : "manual", { to: client })
      return taken && !stop.aborted
    }

    return {
      ready,
      respond,
      autoResponds(permission: PermissionRequest, directory?: string) {
        return shouldAutoRespond(permission, directory)
      },
      /** As autoResponds, also asking the desktop whether a paired phone started the request's turn. */
      willAutoRespond,
      isAutoAccepting,
      wantsAutoAccept,
      modePending,
      /** Whether the engine holds a mode for the conversation, as far as this window knows. */
      hasMode: (sessionID: string, directory: string) => engineMode(sessionID, directory) !== undefined,
      /**
       * The choice of a message box for the conversation it has just made. The engine is told before anything is sent
       * there, by `settle`.
       */
      startWith: remember,
      isAutoAcceptingDirectory,
      toggleAutoAccept(sessionID: string, directory: string) {
        const full = choice(sessionID, directory)
          ? wantsAutoAccept(sessionID, directory)
          : isAutoAccepting(sessionID, directory)
        return full ? disable(sessionID, directory) : enable(sessionID, directory)
      },
      toggleAutoAcceptDirectory(directory: string) {
        if (isAutoAcceptingDirectory(directory)) {
          disableDirectory(directory)
          return
        }
        enableDirectory(directory)
      },
      /** Full access for a conversation. Resolves to whether it has it; when not, the person was told why. */
      enableAutoAccept: enable,
      disableAutoAccept: disable,
      /**
       * What Manual can keep of its promise here. `mode`: the engine asks before every edit and every command. `rules`:
       * the person's own settings let some of them run, or the engine knows no modes (an older one, or one this person
       * is a guest of) and its permission rules alone decide. `nothing`: their own settings let every edit and command
       * run, which is Full access.
       */
      manualAsks: () => {
        if (ownSettings() === "everything") return "nothing" as const
        return ownSettings() === "some" || knowsNoModes() ? ("rules" as const) : ("mode" as const)
      },
      settle,
      /** The modes on their way to the engine for a conversation, until it has answered for the last of them. */
      changing: (sessionID: string, directory: string) => telling.get(conversation(sessionID, directory)),
      permissionsEnabled,
    }
  },
})
