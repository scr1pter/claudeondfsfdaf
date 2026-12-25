import { freeModelsLimitNotice } from "@vectordevai/core/free-model-choice"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createStore, reconcile } from "solid-js/store"
import { type Accessor, batch, createEffect, createMemo, createRoot, getOwner, onCleanup } from "solid-js"
import { useParams, useSearchParams } from "@solidjs/router"
import { createSimpleContext } from "@vectordevai/ui/context"
import type { ServerSDK } from "./server-sdk"
import type { ServerSync } from "./server-sync"
import { usePlatform } from "@/context/platform"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { base64Encode } from "@vectordevai/core/util/encode"
import { decode64 } from "@/utils/base64"
import { EventSessionError } from "@vectordevai/sdk/v2"
import { Persist, persisted } from "@/utils/persist"
import { isPluginFailure } from "@/signature/screens/session-dialogs/plugin-failures"
import { deniedError } from "@/signature/session/denied-turn"
import { playSoundById } from "@/utils/sound"
import { useGlobal } from "./global"
import { ServerConnection, useServer } from "./server"
import { type DraftTab, useTabs } from "./tabs"
import { requireServerKey } from "@/utils/session-route"
import type { ServerScope } from "@/utils/server-scope"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { showSessionErrorOnce } from "@vectordevai/core/util/session-error-once"
import { codiumActions, codiumErrorText } from "@/components/codium-error"
import { useCodiumPurchase } from "@/components/codium-purchase"
import {
  createNotificationEventGate,
  createRepeatGate,
  eventInView,
  sessionNotificationAllowed,
  stoppedByPerson,
} from "./notification-event-gate"
import { alertTitle, sendPhoneAlert } from "./phone-alerts"
import { createHelperPhoneAlerts } from "./helper-phone-alert"

type NotificationBase = {
  directory?: string
  session?: string
  metadata?: unknown
  time: number
  viewed: boolean
}

type TurnCompleteNotification = NotificationBase & {
  type: "turn-complete"
}

type ErrorNotification = NotificationBase & {
  type: "error"
  error: EventSessionError["properties"]["error"]
}

export type Notification = TurnCompleteNotification | ErrorNotification

type NotificationIndex = {
  session: {
    all: Record<string, Notification[]>
    unseen: Record<string, Notification[]>
    unseenCount: Record<string, number>
    unseenHasError: Record<string, boolean>
  }
  project: {
    all: Record<string, Notification[]>
    unseen: Record<string, Notification[]>
    unseenCount: Record<string, number>
    unseenHasError: Record<string, boolean>
  }
}

const MAX_NOTIFICATIONS = 500
const ERROR_TOAST_MS = 10_000
const NOTIFICATION_TTL_MS = 1000 * 60 * 60 * 24 * 30

function pruneNotifications(list: Notification[]) {
  const cutoff = Date.now() - NOTIFICATION_TTL_MS
  const pruned = list.filter((n) => n.time >= cutoff)
  if (pruned.length <= MAX_NOTIFICATIONS) return pruned
  return pruned.slice(pruned.length - MAX_NOTIFICATIONS)
}

function createNotificationIndex(): NotificationIndex {
  return {
    session: {
      all: {},
      unseen: {},
      unseenCount: {},
      unseenHasError: {},
    },
    project: {
      all: {},
      unseen: {},
      unseenCount: {},
      unseenHasError: {},
    },
  }
}

function buildNotificationIndex(list: Notification[]) {
  const index = createNotificationIndex()

  list.forEach((notification) => {
    if (notification.session) {
      const all = index.session.all[notification.session] ?? []
      index.session.all[notification.session] = [...all, notification]
      if (!notification.viewed) {
        const unseen = index.session.unseen[notification.session] ?? []
        index.session.unseen[notification.session] = [...unseen, notification]
        index.session.unseenCount[notification.session] = unseen.length + 1
        if (notification.type === "error") index.session.unseenHasError[notification.session] = true
      }
    }

    if (notification.directory) {
      const all = index.project.all[notification.directory] ?? []
      index.project.all[notification.directory] = [...all, notification]
      if (!notification.viewed) {
        const unseen = index.project.unseen[notification.directory] ?? []
        index.project.unseen[notification.directory] = [...unseen, notification]
        index.project.unseenCount[notification.directory] = unseen.length + 1
        if (notification.type === "error") index.project.unseenHasError[notification.directory] = true
      }
    }
  })

  return index
}

export const { use: useNotification, provider: NotificationProvider } = createSimpleContext({
  name: "Notification",
  gate: false,
  init: () => {
    const params = useParams<{ serverKey?: string; dir?: string; id?: string }>()
    const [search] = useSearchParams<{ draftId?: string }>()
    const global = useGlobal()
    const server = useServer()
    const tabs = useTabs()
    const platform = usePlatform()
    const purchase = useCodiumPurchase()
    const settings = useSettings()
    const language = useLanguage()
    const owner = getOwner()
    const states = new Map<ServerScope, { dispose: () => void; state: NotificationState }>()

    const activeServer = createMemo(() => {
      if (params.serverKey) return requireServerKey(params.serverKey)
      if (search.draftId) {
        const draft = tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === search.draftId)
        if (draft) return draft.server
      }
      return server.key
    })
    const activeDirectory = createMemo(() => decode64(params.dir))
    const activeSession = createMemo(() => params.id)

    const ensure = (key: ServerConnection.Key) => {
      const conn = global.servers.list().find((item) => ServerConnection.key(item) === key)
      if (!conn) throw new Error(`Notification server not found: ${key}`)
      const ctx = global.ensureServerCtx(conn)
      const existing = states.get(ctx.sdk.scope)
      if (existing) return existing.state
      const root = createRoot(
        (dispose) => ({
          dispose,
          state: createServerNotificationState({
            sdk: ctx.sdk,
            sync: ctx.sync,
            active: () => server.scope(activeServer()) === ctx.sdk.scope,
            directory: activeDirectory,
            sessionID: activeSession,
            platform,
            purchase,
            settings,
            language,
          }),
        }),
        owner ?? undefined,
      )
      states.set(ctx.sdk.scope, root)
      return root.state
    }

    createEffect(() => {
      global.servers.list().forEach((conn) => ensure(ServerConnection.key(conn)))
    })

    createEffect(() => {
      const scopes = new Set(global.servers.list().map((conn) => server.scope(ServerConnection.key(conn))))
      states.forEach((value, scope) => {
        if (scopes.has(scope)) return
        value.dispose()
        states.delete(scope)
      })
    })

    onCleanup(() => states.forEach((value) => value.dispose()))

    const selected = () => ensure(activeServer())

    return {
      ready: () => selected().ready(),
      ensureServerState: ensure,
      session: {
        all: (session: string) => selected().session.all(session),
        unseen: (session: string) => selected().session.unseen(session),
        unseenCount: (session: string) => selected().session.unseenCount(session),
        unseenHasError: (session: string) => selected().session.unseenHasError(session),
        markViewed: (session: string) => selected().session.markViewed(session),
      },
      project: {
        all: (directory: string) => selected().project.all(directory),
        unseen: (directory: string) => selected().project.unseen(directory),
        unseenCount: (directory: string) => selected().project.unseenCount(directory),
        unseenHasError: (directory: string) => selected().project.unseenHasError(directory),
        markViewed: (directory: string) => selected().project.markViewed(directory),
      },
    }
  },
})

type NotificationState = ReturnType<typeof createServerNotificationState>

function createServerNotificationState(input: {
  sdk: ServerSDK
  sync: ServerSync
  active: Accessor<boolean>
  directory: Accessor<string | undefined>
  sessionID: Accessor<string | undefined>
  platform: ReturnType<typeof usePlatform>
  /** Opens the Codium plans, for a notice about this month's usage or a plan the model needs. */
  purchase: () => void
  settings: ReturnType<typeof useSettings>
  language: ReturnType<typeof useLanguage>
}) {
  const serverSDK = () => input.sdk
  const serverSync = () => input.sync
  const platform = input.platform
  const settings = input.settings
  const language = input.language

  const empty: Notification[] = []

  const currentDirectory = input.directory
  const currentSession = input.sessionID

  const [store, setStore, _, ready] = persisted(
    Persist.serverGlobal(serverSDK().scope, "notification", ["notification.v1"]),
    createStore({
      list: [] as Notification[],
    }),
  )
  const [index, setIndex] = createStore<NotificationIndex>(buildNotificationIndex(store.list))

  const meta = { pruned: false, disposed: false }
  const admitCompletionEvent = createNotificationEventGate()
  // One toast at a time for an error of no session, such as a plugin that failed in each folder the engine loaded.
  const admitProjectError = createRepeatGate(ERROR_TOAST_MS)

  const updateUnseen = (scope: "session" | "project", key: string, unseen: Notification[]) => {
    setIndex(scope, "unseen", key, unseen)
    setIndex(scope, "unseenCount", key, unseen.length)
    setIndex(
      scope,
      "unseenHasError",
      key,
      unseen.some((notification) => notification.type === "error"),
    )
  }

  const appendToIndex = (notification: Notification) => {
    if (notification.session) {
      setIndex("session", "all", notification.session, (all = []) => [...all, notification])
      if (!notification.viewed) {
        setIndex("session", "unseen", notification.session, (unseen = []) => [...unseen, notification])
        setIndex("session", "unseenCount", notification.session, (count = 0) => count + 1)
        if (notification.type === "error") setIndex("session", "unseenHasError", notification.session, true)
      }
    }

    if (notification.directory) {
      setIndex("project", "all", notification.directory, (all = []) => [...all, notification])
      if (!notification.viewed) {
        setIndex("project", "unseen", notification.directory, (unseen = []) => [...unseen, notification])
        setIndex("project", "unseenCount", notification.directory, (count = 0) => count + 1)
        if (notification.type === "error") setIndex("project", "unseenHasError", notification.directory, true)
      }
    }
  }

  const removeFromIndex = (notification: Notification) => {
    if (notification.session) {
      setIndex("session", "all", notification.session, (all = []) => all.filter((n) => n !== notification))
      if (!notification.viewed) {
        const unseen = (index.session.unseen[notification.session] ?? empty).filter((n) => n !== notification)
        updateUnseen("session", notification.session, unseen)
      }
    }

    if (notification.directory) {
      setIndex("project", "all", notification.directory, (all = []) => all.filter((n) => n !== notification))
      if (!notification.viewed) {
        const unseen = (index.project.unseen[notification.directory] ?? empty).filter((n) => n !== notification)
        updateUnseen("project", notification.directory, unseen)
      }
    }
  }

  createEffect(() => {
    if (!ready()) return
    if (meta.pruned) return
    meta.pruned = true
    const list = pruneNotifications(store.list)
    batch(() => {
      setStore("list", list)
      setIndex(reconcile(buildNotificationIndex(list), { merge: false }))
    })
  })

  const append = (notification: Notification) => {
    const list = pruneNotifications([...store.list, notification])
    const keep = new Set(list)
    const removed = store.list.filter((n) => !keep.has(n))

    batch(() => {
      if (keep.has(notification)) appendToIndex(notification)
      removed.forEach((n) => removeFromIndex(n))
      setStore("list", list)
    })
  }

  // An event has no Solid owner, so the lookup brings its own: what it opened for the project goes with it.
  const lookup = async (directory: string, sessionID?: string) => {
    if (!sessionID || serverSync().session.deleted(sessionID)) return undefined
    return createRoot((dispose) => {
      const sync = serverSync().ensureDirSyncContext(directory)
      const session = sync.session.get(sessionID)
      if (session) {
        dispose()
        return session
      }
      return sync.session
        .sync(sessionID)
        .then(() => sync.session.get(sessionID))
        .catch(() => undefined)
        .finally(dispose)
    })
  }

  const inView = (directory: string, sessionID?: string) =>
    eventInView(
      { active: input.active(), directory: currentDirectory(), session: currentSession() },
      directory,
      sessionID,
    )
  const viewedInCurrentSession = (directory: string, sessionID?: string) => !!sessionID && inView(directory, sessionID)

  const handleSessionIdle = (directory: string, event: { properties: { sessionID?: string } }, time: number) => {
    const sessionID = event.properties.sessionID
    void lookup(directory, sessionID).then((session) => {
      if (meta.disposed) return
      if (!session) return
      if (!sessionNotificationAllowed(sessionID, session)) return

      // A second copy of the app hears the same events: only the main window makes a sound.
      if (!platform.surface && settings.sounds.agentEnabled()) {
        void playSoundById(settings.sounds.agent())
      }

      append({
        directory,
        time,
        viewed: viewedInCurrentSession(directory, sessionID),
        type: "turn-complete",
        session: sessionID,
      })

      const href = `/${base64Encode(directory)}/session/${sessionID}`
      const data = serverSync().session.data
      const stopped = stoppedByPerson(data.message[session.id], data.part)
      if (settings.notifications.agent()) {
        void platform.notify(
          language.t(stopped ? "notification.session.stopped.title" : "notification.session.responseReady.title"),
          session.title ?? sessionID,
          href,
          { force: true },
        )
      }
      // The paired phones hear of it too, unless the person is looking at this session here (WP A41).
      if (!viewedInCurrentSession(directory, sessionID))
        void sendPhoneAlert(platform, settings.notifications, {
          event: "finished",
          title: alertTitle(stopped ? "Stopped" : "Finished", session.title),
          route: "sessions",
        })
    })
  }

  // Run Guard's first warning in a session reaches the paired phones (WP A41); its figures stay on this computer.
  const runGuardWarned = new Set<string>()
  const handleSpend = (directory: string, properties: { sessionID?: string; state?: string }) => {
    const sessionID = properties.sessionID
    if (!sessionID || properties.state !== "warn" || runGuardWarned.has(sessionID)) return
    runGuardWarned.add(sessionID)
    if (runGuardWarned.size > 500) runGuardWarned.delete(runGuardWarned.values().next().value!)
    void lookup(directory, sessionID).then((session) => {
      if (meta.disposed || !session || !sessionNotificationAllowed(sessionID, session)) return
      void sendPhoneAlert(platform, settings.notifications, {
        event: "runGuard",
        title: alertTitle("Run Guard: close to its limit", session.title),
        route: "sessions",
      })
    })
  }

  const handleSessionError = (
    directory: string,
    event: { properties: { sessionID?: string; error?: EventSessionError["properties"]["error"] } },
    time: number,
  ) => {
    // The engine reports a stopped run this way too. That is no error: the person stopped it, and the chat says so.
    if (event.properties.error?.name === "MessageAbortedError") return
    // Nor is the person's own Deny, which the chat says in its own words.
    const reason = event.properties.error?.data?.message
    if (settings.shell.signature() && typeof reason === "string" && deniedError(reason)) return
    const sessionID = event.properties.sessionID
    void lookup(directory, sessionID).then((session) => {
      if (meta.disposed) return
      if (!sessionNotificationAllowed(sessionID, session)) return

      if (!platform.surface && settings.sounds.errorsEnabled()) {
        void playSoundById(settings.sounds.errors())
      }

      const error = "error" in event.properties ? event.properties.error : undefined
      const description = formatServerError(
        error,
        language.t,
        language.t("notification.session.error.fallbackDescription"),
      )
      append({
        directory,
        time,
        viewed: viewedInCurrentSession(directory, sessionID),
        type: "error",
        session: sessionID ?? "global",
        error,
      })
      const href = `/${base64Encode(directory)}/session${sessionID ? `/${sessionID}` : ""}`
      if (
        // The main window tells it: the browser's own copies stand over the page or the chat.
        !platform.surface &&
        inView(directory, sessionID) &&
        !freeModelsLimitNotice(error) &&
        // A refused prompt is also the failed send's reply, which the composer shows.
        (sessionID ? showSessionErrorOnce("event", sessionID, description) : admitProjectError(description))
      ) {
        const codium = ModelPlanStatus.failureAction(error)
        showToast({
          title: language.t(
            settings.shell.signature() && !sessionID && isPluginFailure(description)
              ? "vxs.dialogs.status.pluginFailed"
              : "notification.session.error.title",
          ),
          description: codium ? codiumErrorText(description, platform) : description,
          variant: "error",
          duration: ERROR_TOAST_MS,
          // A Codium notice offers what fixes it, such as Update card or signing in to Vector again; its gateway code
          // tells a subscriber's used-up month from no plan at all.
          ...(codium
            ? {
                actions: codiumActions(
                  { action: codium, text: description, code: ModelPlanStatus.failureCode(error) },
                  platform,
                  input.purchase,
                ),
              }
            : {}),
        })
      }
      if (settings.notifications.errors()) {
        void platform.notify(language.t("notification.session.error.title"), description, href)
      }
    })
  }

  // A helper's waiting or interrupted state reaches the paired phones once, from one place (Track B B09).
  const helperAlerts = createHelperPhoneAlerts({
    lookup,
    allowed: sessionNotificationAllowed,
    viewed: viewedInCurrentSession,
    disposed: () => meta.disposed,
    send: (alert) => sendPhoneAlert(platform, settings.notifications, alert),
  })
  const unsub = serverSDK().event.listen((e) => {
    const event = e.details
    if (event.type === "session.updated") {
      void helperAlerts(e.name, event.properties.info)
      return
    }
    if (event.type === "tui.toast.show") {
      if (platform.surface) return
      showToast({
        title: event.properties.title,
        description: event.properties.message,
        variant: ["info", "warning"].includes(event.properties.variant)
          ? "default"
          : event.properties.variant === "success"
            ? "success"
            : "error",
        duration: event.properties.duration,
      })
      return
    }
    if (event.type === "session.spend") {
      handleSpend(e.name, event.properties)
      return
    }
    if (event.type !== "session.idle" && event.type !== "session.error") return

    const directory = e.name
    const time = Date.now()
    if (event.type === "session.idle") {
      if (!admitCompletionEvent(event.id)) return
      handleSessionIdle(directory, event, time)
      return
    }
    handleSessionError(directory, event, time)
  })
  onCleanup(() => {
    meta.disposed = true
    unsub()
  })

  return {
    ready,
    session: {
      all(session: string) {
        return index.session.all[session] ?? empty
      },
      unseen(session: string) {
        return index.session.unseen[session] ?? empty
      },
      unseenCount(session: string) {
        return index.session.unseenCount[session] ?? 0
      },
      unseenHasError(session: string) {
        return index.session.unseenHasError[session] ?? false
      },
      markViewed(session: string) {
        const unseen = index.session.unseen[session] ?? empty
        if (!unseen.length) return

        const projects = [
          ...new Set(unseen.flatMap((notification) => (notification.directory ? [notification.directory] : []))),
        ]
        batch(() => {
          setStore("list", (n) => n.session === session && !n.viewed, "viewed", true)
          updateUnseen("session", session, [])
          projects.forEach((directory) => {
            const next = (index.project.unseen[directory] ?? empty).filter(
              (notification) => notification.session !== session,
            )
            updateUnseen("project", directory, next)
          })
        })
      },
    },
    project: {
      all(directory: string) {
        return index.project.all[directory] ?? empty
      },
      unseen(directory: string) {
        return index.project.unseen[directory] ?? empty
      },
      unseenCount(directory: string) {
        return index.project.unseenCount[directory] ?? 0
      },
      unseenHasError(directory: string) {
        return index.project.unseenHasError[directory] ?? false
      },
      markViewed(directory: string) {
        const unseen = index.project.unseen[directory] ?? empty
        if (!unseen.length) return

        const sessions = [
          ...new Set(unseen.flatMap((notification) => (notification.session ? [notification.session] : []))),
        ]
        batch(() => {
          setStore("list", (n) => n.directory === directory && !n.viewed, "viewed", true)
          updateUnseen("project", directory, [])
          sessions.forEach((session) => {
            const next = (index.session.unseen[session] ?? empty).filter(
              (notification) => notification.directory !== directory,
            )
            updateUnseen("session", session, next)
          })
        })
      },
    },
  }
}
