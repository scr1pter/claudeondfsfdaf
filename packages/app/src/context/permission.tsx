import { type Accessor, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { createSimpleContext } from "@vectordevai/ui/context"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { PermissionRequest, Session, VectorClient } from "@vectordevai/sdk/v2/client"
import { Persist, persisted } from "@/utils/persist"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "./server-sync"
import { usePlatform } from "./platform"
import { useParams } from "@solidjs/router"
import { decode64 } from "@/utils/base64"
import { formatServerError } from "@/utils/server-errors"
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
    // Requests auto-accept leaves to a person because a paired phone started their turn (Vector Remote, S6).
    const [held, setHeld] = createSignal<ReadonlySet<string>>(new Set())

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

    // The modes this window is telling the engine, until it has answered; the message box shows them at once.
    const [chosen, setChosen] = createStore<Record<string, PermissionMode.Mode | undefined>>({})
    // One at a time for each conversation, so the person's last choice is the one that stays.
    const telling = new Map<string, Promise<boolean>>()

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

    /**
     * Tells the engine the mode of a conversation. Resolves to whether it runs in that mode from here on; when not, the
     * person was told why. An engine that knows no modes is told nothing, and its message box says so.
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
        if (!engine.permissionMode || engineMode(sessionID, directory) === mode) return true
        const result = await setMode(to ?? sdk.client, {
          sessionID,
          directory,
          mode,
          key: await modeKey(sdk.scope, platform),
        })
        if ("error" in result) return failed(result.error, result.refused)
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
    // window's own; from then on the engine hears of every change at once, also in the middle of a turn.
    function choose(sessionID: string, directory: string, mode: PermissionMode.Mode) {
      if (!telling.has(sessionID) && !engineMode(sessionID, directory)) return Promise.resolve(true)
      return tell(sessionID, directory, mode)
    }

    const MAX_RESPONDED = 1000
    const RESPONDED_TTL_MS = 60 * 60 * 1000
    const responded = new Map<string, number>()
    const enableVersion = new Map<string, number>()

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

    function isAutoAccepting(sessionID: string, directory?: string) {
      const mode = chosen[sessionID]
      if (mode) return mode === "full"
      return autoRespondsPermission(store.autoAccept, known(sessionID, directory), { sessionID }, directory, signature())
    }

    function isAutoAcceptingDirectory(directory: string) {
      return isDirectoryAutoAccepting(store.autoAccept, directory)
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

    // Whether auto-accept answers this request: its settings say so and no paired phone started its turn. A request in
    // a phone's turn is held for a person, shown here as any other request is (Vector Remote, S6).
    async function willAutoRespond(permission: PermissionRequest, directory?: string) {
      if (!shouldAutoRespond(permission, directory)) return false
      const hold = () => setHeld((current) => new Set([...current].slice(-999)).add(permission.id))
      // The conversation above a helper may be one this window has not read, and in Manual.
      const complete = await readAbove(permission.sessionID, directory).then(
        () => true,
        () => false,
      )
      if (!complete) {
        hold()
        return false
      }
      const session = known(permission.sessionID, directory)
      const review = phoneReviewAsk(permission, directory)
      const allowed = await phoneTurnAllows(
        platform.remote ? (ids) => platform.remote!.isPhoneTurn(ids, review) : undefined,
        sessionLineage(session, permission.sessionID),
      )
      if (!allowed) hold()
      return allowed && shouldAutoRespond(permission, directory)
    }

    const deciding = new Set<string>()

    function autoRespond(permission: PermissionRequest, directory?: string) {
      if (deciding.has(permission.id)) return
      deciding.add(permission.id)
      // Shared before the desktop is asked about a phone's turn, so a helper's phone alert waits for this answer
      // however long it takes (helper-phone-alert.ts).
      trackAutoAnswer(
        permission.id,
        willAutoRespond(permission, directory)
          .then((answer) => answer && respondOnce(permission, directory))
          .finally(() => deciding.delete(permission.id)),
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
      setStore(
        produce((draft) => {
          draft.autoAccept[key] = true
        }),
      )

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
      setStore(
        produce((draft) => {
          draft.autoAccept[key] = false
        }),
      )
    }

    function enable(sessionID: string, directory: string) {
      const key = acceptKey(sessionID, directory)
      const version = bumpEnableVersion(sessionID, directory)
      setStore(
        produce((draft) => {
          draft.autoAccept[key] = true
          delete draft.autoAccept[sessionID]
        }),
      )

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
      setStore(
        produce((draft) => {
          draft.autoAccept[acceptKey(sessionID, directory)] = false
          delete draft.autoAccept[sessionID]
        }),
      )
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
        if (isAutoAccepting(sessionID, directory)) return Promise.resolve(true)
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
       * Before a message goes out from the message box: the engine it goes to has the mode the box shows. False when it
       * did not take it, and then nothing may be sent.
       */
      settle(sessionID: string, directory: string, client: VectorClient) {
        if (isAutoAccepting(sessionID, directory)) return tell(sessionID, directory, "full", client)
        if (allowsAll()) return Promise.resolve(true)
        return tell(sessionID, directory, "manual", client)
      },
      permissionsEnabled,
    }
  },
})
