import { type Accessor, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { createStore, produce, unwrap } from "solid-js/store"
import { createSimpleContext } from "@vectordevai/ui/context"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { PermissionRequest, Session, VectorClient } from "@vectordevai/sdk/v2/client"
import { Persist, persisted } from "@/utils/persist"
import { createRefCountMap } from "@/utils/refcount"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "./server-sync"
import { usePlatform } from "./platform"
import { useParams } from "@solidjs/router"
import { decode64 } from "@/utils/base64"
import { formatServerError } from "@/utils/server-errors"
import { stopSignal } from "@/utils/stop-signal"
import { showToast } from "@/utils/toast"
import { trackAutoAnswer } from "./auto-answers"
import { useSignature } from "@/signature/flag"
import { useLanguage } from "./language"
import { modeKey, ownSettingsAllow, setMode } from "./permission-mode"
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

/**
 * What this window is doing about one server's modes and questions. Several of these providers are mounted at once (the
 * layout's, the page's), so they share it: a mode chosen in one counts in all, and a question gets one answer.
 */
const windowState = createRefCountMap(() => {
  // The modes this window is telling the engine, until it has answered.
  const [chosen, setChosen] = createStore<Record<string, PermissionMode.Mode | undefined>>({})
  // Requests auto-accept leaves to a person: a paired phone started their turn (Vector Remote, S6), or its own answer
  // did not reach the engine.
  const [held, setHeld] = createSignal<ReadonlySet<string>>(new Set())
  // The Full access settings, once one of these providers has read them. A page that opens has a provider of its own,
  // whose settings are empty at first: a draft with Full access that became a session was left saying Manual.
  const [accepts, setAccepts] = createSignal<Record<string, boolean>>()
  return {
    accepts,
    setAccepts,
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

export type ManualAsks = ReturnType<ReturnType<typeof usePermission>["manualAsks"]>

export const { use: usePermission, provider: PermissionProvider } = createSimpleContext({
  name: "Permission",
  gate: false,
  init: (props: { directory?: Accessor<string | undefined> }) => {
    const params = useParams()
    const serverSDK = useServerSDK()
    const serverSync = useServerSync()
    const platform = usePlatform()
    const signature = useSignature()
    const language = useLanguage()
    const { accepts, setAccepts, chosen, setChosen, held, setHeld, telling, responded, deciding, enableVersion } =
      windowState(serverSDK().scope)

    const permissionsEnabled = createMemo(() => {
      const directory = props.directory?.() ?? decode64(params.dir)
      if (!directory) return false
      const [store] = serverSync().child(directory)
      return hasPermissionPromptRules(store.config.permission)
    })

    const [store, setStore, _, ready] = persisted(
      {
        ...Persist.serverGlobal(serverSDK().scope, "permission", ["permission.v3"]),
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
      createStore({
        autoAccept: {} as Record<string, boolean>,
      }),
    )

    createEffect(() => {
      if (ready()) setAccepts({ ...store.autoAccept })
    })

    /** The Full access settings the message box speaks from. */
    const accepted = () => (signature() && accepts()) || store.autoAccept

    function change(edit: (accept: Record<string, boolean>) => void) {
      setStore(produce((draft) => edit(draft.autoAccept)))
      setAccepts({ ...unwrap(store).autoAccept })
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
     * person was told why. An engine that knows no modes is told nothing, and its message box says so. One that seems to
     * have the mode is told all the same: another window may have changed it while this one heard nothing.
     */
    function tell(sessionID: string, directory: string, mode: PermissionMode.Mode, to?: VectorClient) {
      const sdk = serverSDK()
      const sync = serverSync()
      setChosen(sessionID, mode)
      const failed = (error: unknown, refused = false) => {
        showToast({
          variant: "error",
          title: language.t("toast.permissions.mode.failed.title"),
          description: refused
            ? language.t("toast.permissions.mode.refused.description")
            : formatServerError(error, language.t, language.t("common.requestFailed")),
        })
        return false
      }
      const run = async () => {
        const read = sync.capabilitiesState() === "answered"
        const engine = read ? sync.capabilities() : (await sync.rereadCapabilities()).data
        if (!engine) return failed(undefined)
        if (!engine.permissionMode) return true
        const result = await setMode(to ?? sdk.client, {
          sessionID,
          directory,
          mode,
          key: await modeKey(sdk.scope, platform),
        })
        if ("error" in result) {
          // Refused is in Manual, whatever this window thought; the message box says so from here on.
          const conversation = known(sessionID, directory).at(-1)?.id ?? sessionID
          if (result.refused) await sync.session.resolve(conversation, { force: true }).catch(() => undefined)
          return failed(result.error, result.refused)
        }
        sync.session.remember(result.session)
        return true
      }
      const told = (telling.get(sessionID) ?? Promise.resolve())
        .then(run)
        .catch((error: unknown) => failed(error))
        .finally(() => {
          if (telling.get(sessionID) !== told) return
          telling.delete(sessionID)
          setChosen(sessionID, undefined)
        })
      telling.set(sessionID, told)
      return told
    }

    // A conversation gets its mode with the first message sent from the message box. Until then a choice there is this
    // window's own, unless something works in it already (a phone or an automation started it); from then on the engine
    // hears of every change at once, also in the middle of a turn.
    function choose(sessionID: string, directory: string, mode: PermissionMode.Mode) {
      if (!telling.has(sessionID) && !engineMode(sessionID, directory) && !working(sessionID, directory))
        return Promise.resolve(true)
      return tell(sessionID, directory, mode)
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

    /** Whether the person wants Full access here: their choice on its way, the engine's mode, or this window's setting. */
    function wantsAutoAccept(sessionID: string, directory?: string) {
      const mode = chosen[sessionID]
      if (mode) return mode === "full"
      return autoRespondsPermission(accepted(), known(sessionID, directory), { sessionID }, directory, signature())
    }

    /**
     * Whether the message box says Full access. It says Manual only where the engine asks: not while the engine has yet
     * to take the choice, and not while something works in a conversation it holds no mode for.
     */
    function isAutoAccepting(sessionID: string, directory?: string) {
      if (wantsAutoAccept(sessionID, directory)) return true
      const sync = serverSync()
      const reached = sync.capabilitiesState() !== "reading" && !sync.capabilitiesUnreached()
      if (reached && !sync.capabilities().permissionMode) return false
      const mode = engineMode(sessionID, directory)
      return mode ? mode === "full" : working(sessionID, directory)
    }

    function isAutoAcceptingDirectory(directory: string) {
      return isDirectoryAutoAccepting(accepted(), directory)
    }

    function shouldAutoRespond(permission: PermissionRequest, directory?: string) {
      if (held().has(permission.id)) return false
      const sessions = known(permission.sessionID, directory)
      // Manual counts from the moment it is chosen, Full access once the engine has taken it.
      if (sessions.some((item) => chosen[item.id] === "manual")) return false
      return autoRespondsPermission(store.autoAccept, sessions, permission, directory, signature())
    }

    async function readAbove(sessionID: string, directory?: string, seen: string[] = []): Promise<void> {
      const session =
        known(sessionID, directory).find((item) => item.id === sessionID) ??
        (await serverSync().session.resolve(sessionID))
      if (!session.parentID || seen.includes(sessionID)) return
      return readAbove(session.parentID, directory, [...seen, sessionID])
    }

    const hold = (id: string) => setHeld((current) => new Set([...current].slice(-999)).add(id))

    // Whether auto-accept answers this request: its settings say so and no paired phone started its turn. A request in
    // a phone's turn is held for a person, shown here as any other request is (Vector Remote, S6).
    async function willAutoRespond(permission: PermissionRequest, directory?: string) {
      if (!shouldAutoRespond(permission, directory)) return false
      // The conversation above a helper may be one this window has not read, and in Manual.
      const complete = await readAbove(permission.sessionID, directory).then(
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
      const key = directoryAcceptKey(directory)
      change((accept) => {
        accept[key] = true
      })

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
      const key = directoryAcceptKey(directory)
      change((accept) => {
        accept[key] = false
      })
    }

    function enable(sessionID: string, directory: string) {
      const key = acceptKey(sessionID, directory)
      const version = bumpEnableVersion(sessionID, directory)
      change((accept) => {
        accept[key] = true
        delete accept[sessionID]
      })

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
      change((accept) => {
        accept[acceptKey(sessionID, directory)] = false
        delete accept[sessionID]
      })
      return choose(sessionID, directory, "manual")
    }

    const allowsAll = createMemo(() => ownSettingsAllow(serverSync().globalConfig()?.permission))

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
      isAutoAcceptingDirectory,
      toggleAutoAccept(sessionID: string, directory: string) {
        if (isAutoAccepting(sessionID, directory)) return disable(sessionID, directory)
        return enable(sessionID, directory)
      },
      toggleAutoAcceptDirectory(directory: string) {
        if (isAutoAcceptingDirectory(directory)) {
          disableDirectory(directory)
          return
        }
        enableDirectory(directory)
      },
      /** Full access for a conversation. Resolves to whether it has it; when not, the person was told why. */
      enableAutoAccept(sessionID: string, directory: string) {
        if (wantsAutoAccept(sessionID, directory)) return telling.get(sessionID) ?? Promise.resolve(true)
        return enable(sessionID, directory)
      },
      disableAutoAccept: disable,
      /**
       * What Manual can keep of its promise here. `mode`: the engine asks by the mode it is told. `rules`: it knows no
       * modes (an older one, or one this person is a guest of), so its permission rules alone decide. `nothing`: the
       * person's own settings let every edit and command run, which is Full access.
       */
      manualAsks: () => {
        if (allowsAll()) return "nothing" as const
        const sync = serverSync()
        if (sync.capabilitiesState() === "reading" || sync.capabilitiesUnreached()) return "mode" as const
        if (sync.capabilities().permissionMode) return "mode" as const
        return "rules" as const
      },
      /**
       * Before the person sends a message or starts work in a conversation: the engine it goes to has the mode the box
       * shows. False when it did not take it, and the person was told why, or when they stopped the conversation
       * meanwhile: then nothing may be sent.
       */
      async settle(sessionID: string, directory: string, client?: VectorClient) {
        const stop = stopSignal(sessionID)
        const full = wantsAutoAccept(sessionID, directory)
        const taken = !full && allowsAll() ? true : await tell(sessionID, directory, full ? "full" : "manual", client)
        return taken && !stop.aborted
      },
      permissionsEnabled,
    }
  },
})
