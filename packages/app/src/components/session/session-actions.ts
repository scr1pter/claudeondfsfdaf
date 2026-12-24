// Shared session actions: share, rename, delete and the title mutation (lifted out of the transcript header), plus
// Pin, Copy link, Archive, Fork, Push to GitHub, Transcript view and Open in. One implementation for the transcript
// header's "…" menu, the Signature session menu (signature/header/session-menu.tsx) and, later, the sidebar row menu.
// Call useSessionActions() inside the session route (it reads the SDK, sync, tabs and session-key contexts).
import { useNavigate } from "@solidjs/router"
import { useMutation } from "@tanstack/solid-query"
import { publicShareError } from "@vectordevai/schema/public-share"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createComponent } from "solid-js"
import { produce } from "solid-js/store"
import { notifySessionTabsRemoved } from "@/components/titlebar-session-events"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTabs } from "@/context/tabs"
import { useSessionKey } from "@/pages/session/session-layout"
import { createSessionOwnership } from "@/pages/session/session-ownership"
import { useShellPinned } from "@/signature/frame/stores"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { DialogDeleteSession, DialogRenameSession, type DeleteSessionResult } from "./session-action-dialogs"
import { sessionAfterRemoval, sessionTreeIDs, transcriptView, type TranscriptView } from "./session-actions-model"

export function useSessionActions(options: { onTitleSaved?: () => void } = {}) {
  const navigate = useNavigate()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const settings = useSettings()
  const tabs = useTabs()
  const dialog = useDialog()
  const language = useLanguage()
  const pinned = useShellPinned()
  const { params, sessionKey } = useSessionKey()
  const ownership = createSessionOwnership(sessionKey)

  const errorMessage = (err: unknown) => {
    if (err && typeof err === "object" && "data" in err) {
      const data = (err as { data?: { message?: string } }).data
      if (data?.message) return data.message
    }
    if (err instanceof Error) return err.message
    return language.t("common.requestFailed")
  }

  const href = (id: string) =>
    params.serverKey ? sessionHref(requireServerKey(params.serverKey), id) : legacySessionHref(sdk().directory, id)
  const visibleSessions = () =>
    (sync().data.session ?? []).filter((s) => !s.parentID && !s.time?.archived && !isInternalSession(s))

  // The app holds recent sessions only. An action on another one reads it first, and says so when that fails.
  const read = (sessionID: string) =>
    serverSync()
      .session.resolve(sessionID)
      .catch((err: unknown) => {
        showToast({ title: language.t("common.requestFailed"), description: errorMessage(err) })
        return undefined
      })

  const share = async (sessionID: string) => {
    const owner = ownership.capture()
    const { DialogShareSession } = await import("@/components/dialog-share-session")
    owner.run(() => dialog.show(() => createComponent(DialogShareSession, { sessionID })))
  }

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
    if (params.id !== sessionID) return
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

  const dropFromList = (removed: Set<string>) => {
    sync().set(
      produce((draft) => {
        draft.session = draft.session.filter((s) => !removed.has(s.id))
      }),
    )
    for (const id of removed) sync().session.evict(id)
    notifySessionTabsRemoved({ directory: sdk().directory, sessionIDs: [...removed] })
  }

  const deleteSession = async (sessionID: string, acknowledgePublicShares = false): Promise<DeleteSessionResult> => {
    const session = sync().session.get(sessionID) ?? (await read(sessionID))
    if (!session) return false
    const nextSession = sessionAfterRemoval(visibleSessions(), sessionID)

    const result = await sdk()
      .client.session.delete(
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

    if (!result) return false
    if (result !== true) return result

    const removed = sessionTreeIDs(sync().data.session, sessionID)
    navigateAfterRemoval(sessionID, session.parentID, nextSession?.id)
    dropFromList(removed)
    return true
  }

  const archive = async (sessionID: string) => {
    const session = sync().session.get(sessionID) ?? (await read(sessionID))
    if (!session) return false
    const nextSession = sessionAfterRemoval(visibleSessions(), sessionID)
    const done = await sdk()
      .client.session.update({ sessionID, time: { archived: Date.now() } }, { throwOnError: false })
      .then((result) => {
        if (result.error) throw result.error
        return true
      })
      .catch((err) => {
        showToast({ title: language.t("common.requestFailed"), description: errorMessage(err) })
        return false
      })
    if (!done) return false
    navigateAfterRemoval(sessionID, session.parentID, nextSession?.id)
    dropFromList(sessionTreeIDs(sync().data.session, sessionID))
    return true
  }

  const pinServer = () => params.serverKey ?? "local"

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
    /** The route of another session in this checkout (the subagent breadcrumb's parent). */
    href,
    open: (sessionID: string) => navigate(href(sessionID)),
    pinned: (sessionID: string) => pinned.isPinned(pinServer(), sessionID),
    togglePin: (sessionID: string) =>
      pinned.isPinned(pinServer(), sessionID)
        ? pinned.unpin(pinServer(), sessionID)
        : pinned.pin(pinServer(), sessionID),
    copyLink: (sessionID: string) =>
      navigator.clipboard
        .writeText(new URL(href(sessionID), location.origin).toString())
        .then(() =>
          showToast({ variant: "success", icon: "circle-check", title: language.t("session.share.copy.copied") }),
        )
        .catch((err: unknown) =>
          showToast({ variant: "error", title: language.t("common.requestFailed"), description: errorMessage(err) }),
        ),
    fork: async () => {
      const { DialogFork } = await import("@/components/dialog-fork")
      dialog.show(() => createComponent(DialogFork, {}))
    },
    pushToGitHub: async () => {
      const { DialogGithubPush } = await import("@/components/session-github-push")
      dialog.show(() => createComponent(DialogGithubPush, { projectPath: sdk().directory }))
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
