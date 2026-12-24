// Shared session actions: share, rename, delete and the title mutation (lifted out of the transcript header), plus
// Pin, Copy link, Archive, Fork, Push to GitHub, Transcript view and Open in. One implementation for the transcript
// header's "…" menu, the Signature session menu (signature/header/session-menu.tsx) and, later, the sidebar row menu.
// Call useSessionActions() inside the session route (it reads the SDK, sync, tabs and session-key contexts).
import { useNavigate } from "@solidjs/router"
import { useMutation } from "@tanstack/solid-query"
import { publicShareError } from "@vectordevai/schema/public-share"
import { useDialog } from "@vectordevai/ui/context/dialog"
import type { Session } from "@vectordevai/sdk/v2/client"
import { batch, createComponent } from "solid-js"
import { produce } from "solid-js/store"
import { notifySessionTabsRemoved } from "@/components/titlebar-session-events"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTabs } from "@/context/tabs"
import { useSessionKey } from "@/pages/session/session-layout"
import { createSessionOwnership } from "@/pages/session/session-ownership"
import { pinNames } from "@/signature/frame/pinned-store"
import { useShellPinned } from "@/signature/frame/stores"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { DialogDeleteSession, DialogRenameSession, type DeleteSessionResult } from "./session-action-dialogs"
import {
  archivedTreeIDs,
  sessionAfterRemoval,
  sessionTreeIDs,
  transcriptView,
  type TranscriptView,
} from "./session-actions-model"

/** Leads to a folder's sessions without starting the folder in the engine, as useSync does. */
export function useSessionLink(server?: () => string | undefined) {
  const sdk = useSDK()
  const dialog = useDialog()
  const { params, sessionKey } = useSessionKey()
  const ownership = createSessionOwnership(sessionKey)
  const serverKey = () => (server ? server() : params.serverKey)
  return {
    href: (id: string) =>
      serverKey() ? sessionHref(requireServerKey(serverKey()), id) : legacySessionHref(sdk().directory, id),
    async share(sessionID: string) {
      const owner = ownership.capture()
      const { DialogShareSession } = await import("@/components/dialog-share-session")
      owner.run(() => dialog.show(() => createComponent(DialogShareSession, { sessionID })))
    },
  }
}

export function useSessionActions(
  options: {
    onTitleSaved?: () => void
    /** The route segment of the sessions' own server, for a list that stays on screen on another server's route. */
    serverKey?: () => string | undefined
  } = {},
) {
  const navigate = useNavigate()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const settings = useSettings()
  const tabs = useTabs()
  const dialog = useDialog()
  const language = useLanguage()
  const pinned = useShellPinned()
  const server = useServer()
  const { params } = useSessionKey()
  const serverSDK = useServerSDK()
  const platform = usePlatform()
  const serverKey = () => (options.serverKey ? options.serverKey() : params.serverKey)

  const errorMessage = (err: unknown) => {
    if (err && typeof err === "object" && "data" in err) {
      const data = (err as { data?: { message?: string } }).data
      if (data?.message) return data.message
    }
    if (err instanceof Error) return err.message
    return language.t("common.requestFailed")
  }

  const link = useSessionLink(options.serverKey)
  const href = link.href
  // The app holds recent sessions only. An action on another one reads it first, and says so when that fails.
  const read = (sessionID: string) =>
    serverSync()
      .session.resolve(sessionID)
      .catch((err: unknown) => {
        showToast({ title: language.t("common.requestFailed"), description: errorMessage(err) })
        return undefined
      })

  const share = link.share

  const title = useMutation(() => ({
    mutationFn: (input: { id: string; title: string }) =>
      sdk().client.session.update({ sessionID: input.id, title: input.title }),
    onSuccess: (_, input) => {
      sync().set(
        produce((draft) => {
          const index = draft.session.findIndex((s) => s.id === input.id)
          if (index !== -1) draft.session[index].title = input.title
        }),
      )
      options.onTitleSaved?.()
    },
    onError: (err) => {
      showToast({
        title: language.t("common.requestFailed"),
        description: errorMessage(err),
      })
    },
  }))

  const navigateAfterRemoval = (sessionID: string, parentID?: string, nextSessionID?: string) => {
    if (params.id !== sessionID || params.serverKey !== serverKey()) return
    if (parentID) {
      navigate(href(parentID))
      return
    }
    if (nextSessionID) {
      navigate(href(nextSessionID))
      return
    }
    if (params.serverKey) {
      tabs.newDraft({ server: requireServerKey(params.serverKey), directory: sdk().directory })
      return
    }
    navigate(`/${params.dir}/session`)
  }

  // The server can be switched before the answer comes: the list and the tab are the ones the session was in.
  const origin = () => ({
    sync: sync(),
    client: sdk().client,
    event: serverSDK().event,
    directory: sdk().directory,
    server: ServerConnection.key(serverSDK().server),
    /** The server in the address. */
    route: params.serverKey,
  })

  const nextAfter = (from: ReturnType<typeof origin>, sessionID: string) =>
    sessionAfterRemoval(
      (from.sync.data.session ?? []).filter((s) => !s.parentID && !s.time?.archived && !isInternalSession(s)),
      sessionID,
    )

  const dropFromList = (from: ReturnType<typeof origin>, removed: Set<string>) => {
    from.sync.set(
      produce((draft) => {
        draft.session = draft.session.filter((s) => !removed.has(s.id))
      }),
    )
    for (const id of removed) from.sync.session.evict(id)
    notifySessionTabsRemoved({ server: from.server, directory: from.directory, sessionIDs: [...removed] })
  }

  const deleteSession = async (sessionID: string, acknowledgePublicShares = false): Promise<DeleteSessionResult> => {
    const from = origin()
    const session = from.sync.session.get(sessionID) ?? (await read(sessionID))
    if (!session) return false
    const nextSession = nextAfter(from, sessionID)

    from.sync.session.markDeleted(sessionID)
    const result = await from.client.session
      .delete(
        { sessionID, acknowledgePublicShares: acknowledgePublicShares ? "true" : undefined },
        { throwOnError: false },
      )
      .then((result): DeleteSessionResult => {
        if (result.error) throw result.error
        return true
      })
      .catch((err): DeleteSessionResult => {
        const warning = publicShareError(err)
        if (warning) return warning
        showToast({
          title: language.t("session.delete.failed.title"),
          description: errorMessage(err),
        })
        return false
      })

    if (result !== true) {
      from.sync.session.markDeleted(sessionID, false)
      return result
    }

    const removed = sessionTreeIDs(from.sync.data.session, sessionID)
    for (const id of removed) from.sync.session.markDeleted(id)
    // On another server by now: the same id there is another session.
    if (params.serverKey === from.route) navigateAfterRemoval(sessionID, session.parentID, nextSession?.id)
    dropFromList(from, removed)
    return true
  }

  /** True once the session is archived, and false when it is not: refused, or taken out again meanwhile. */
  const archive = async (sessionID: string) => {
    const from = origin()
    const session = from.sync.session.get(sessionID) ?? (await read(sessionID))
    if (!session) return false
    // Read first: the engine's event can take the session off the list before its answer comes.
    const nextSession = nextAfter(from, sessionID)
    const at = Date.now()
    // What the events say of the archive until the answer is here. An agent's own update can be older than it is told.
    const told: { archived?: number; back: boolean }[] = []
    const unlisten = from.event.listen((event) => {
      if (event.details.type !== "session.updated" || event.details.properties.info.id !== sessionID) return
      told.push({ archived: event.details.properties.info.time.archived, back: !!event.details.properties.unarchived })
    })
    const done = await from.client.session
      .update({ sessionID, time: { archived: at } }, { throwOnError: false })
      .then((result) => {
        if (result.error) throw result.error
        return true
      })
      .catch((err) => {
        showToast({ title: language.t("common.requestFailed"), description: errorMessage(err) })
        return false
      })
    unlisten()
    if (!done) return false
    // Another window has taken it out of the archive again, and the events have put it back in the list.
    const ours = told.findIndex((item) => item.archived === at)
    if (ours !== -1 && told.slice(ours).findLast((item) => item.archived || item.back)?.back) return false
    const data = from.sync.data
    // On another server by now: the same id there is another session.
    if (params.serverKey === from.route) navigateAfterRemoval(sessionID, session.parentID, nextSession?.id)
    dropFromList(
      from,
      archivedTreeIDs(
        data.session,
        sessionID,
        (id) => data.session_working(id) || !!data.permission[id]?.length || !!data.question[id]?.length,
      ),
    )
    return true
  }

  /**
   * Takes a session out of the archive. `restored` runs together with its return to the session list, so a list that
   * shows it does not draw a moment without it. True once the session is back.
   */
  const unarchive = async (sessionID: string, restored?: (session: Session) => void) => {
    // The server can be switched before the answer comes; the session is this one's.
    const target = sync()
    const before = target.session.get(sessionID)?.time.archived
    // null clears the archive time.
    const result = await sdk()
      .client.session.update({ sessionID, time: { archived: null } }, { throwOnError: false })
      .catch(() => undefined)
    if (!result?.data?.id) {
      showToast({ variant: "error", title: language.t("vxs.tree.row.unarchiveFailed") })
      return false
    }
    // Another window can archive it again before this answer arrives; its event has been applied by then.
    const now = target.session.get(sessionID)?.time.archived
    if (now && now !== before) return false
    const session = result.data
    batch(() => {
      restored?.(session)
      target.session.remember(session)
    })
    return true
  }

  // Pinned under any name of the session's server is pinned, and Unpin takes away each of them, so the header, the row
  // and the sidebar's Pinned group always agree.
  // `server.key` can name one that is no longer in the list; the app uses the first of the list then.
  const inUse = () => (server.current ? ServerConnection.key(server.current) : server.key)
  const pinServer = () => {
    const key = serverKey()
    return key ? requireServerKey(key) : inUse()
  }
  const pinServers = () => pinNames(pinServer(), pinServer() === inUse())
  const isPinned = (sessionID: string) => pinServers().some((name) => pinned.isPinned(name, sessionID))

  const canPush = () => ServerConnection.here(platform.platform, serverSDK().server)
  const refusePush = () =>
    showToast({
      variant: "error",
      title: language.t("vxs.dialogs.push.elsewhere", { server: serverName(serverSDK().server) }),
      description: language.t("vxs.dialogs.push.elsewhere.description"),
    })

  return {
    share,
    title,
    rename: async (sessionID: string) => {
      // The dialog starts from the session's title.
      if (!sync().session.get(sessionID) && !(await read(sessionID))) return
      dialog.show(() =>
        createComponent(DialogRenameSession, {
          sessionID,
          onRename: (id, next) => title.mutateAsync({ id, title: next }),
          pending: () => title.isPending,
        }),
      )
    },
    remove: (sessionID: string) =>
      dialog.show(() => createComponent(DialogDeleteSession, { sessionID, onDelete: deleteSession })),
    deleteSession,
    archive,
    unarchive,
    /** The route of another session in this checkout (the subagent breadcrumb's parent). */
    href,
    open: (sessionID: string) => navigate(href(sessionID)),
    pinned: isPinned,
    togglePin: (sessionID: string) =>
      isPinned(sessionID)
        ? pinServers().forEach((name) => pinned.unpin(name, sessionID))
        : // Under the server's own key: "local" would be the pin of whichever server is selected later.
          pinned.pin(pinServer(), sessionID),
    copyLink: (sessionID: string, copied: string) =>
      navigator.clipboard
        .writeText(new URL(href(sessionID), location.origin).toString())
        .then(() => showToast({ variant: "success", icon: "circle-check", title: copied }))
        .catch((err: unknown) =>
          showToast({ variant: "error", title: language.t("common.requestFailed"), description: errorMessage(err) }),
        ),
    fork: async () => {
      const { DialogFork } = await import("@/components/dialog-fork")
      dialog.show(() => createComponent(DialogFork, {}))
    },
    canPush,
    pushToGitHub: async () => {
      if (!canPush()) return void refusePush()
      // Read before the wait: another chat can be on screen after it.
      const projectPath = sdk().directory
      const { DialogGithubPush } = await import("@/components/session-github-push")
      dialog.show(() => createComponent(DialogGithubPush, { projectPath }))
    },
    pushToGitLab: async () => {
      if (!canPush()) return void refusePush()
      const projectPath = sdk().directory
      const { DialogGitlabPush } = await import("@/components/session-gitlab-push")
      dialog.show(() => createComponent(DialogGitlabPush, { projectPath }))
    },
    transcriptView: () =>
      transcriptView({
        reasoning: settings.general.showReasoningSummaries(),
        shell: settings.general.shellToolPartsExpanded(),
        edits: settings.general.editToolPartsExpanded(),
      }),
    setTranscriptView: (view: TranscriptView) => {
      settings.general.setShowReasoningSummaries(view === "verbose")
      settings.general.setShellToolPartsExpanded(view === "verbose")
      settings.general.setEditToolPartsExpanded(view === "verbose")
    },
  }
}
