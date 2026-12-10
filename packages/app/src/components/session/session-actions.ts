// Shared session actions (SESSION 8.2): share, rename, title, delete, plus Pin, Copy link, Archive, Fork, Push to
// GitHub, Transcript view and Open in. The Signature header's session menu calls these; the sidebar row menu and the
// palette can call the same ones. Today's timeline menu keeps its own closures until U35 swaps the dialogs.
import { publicShareError } from "@vectordevai/schema/public-share"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useNavigate, useParams } from "@solidjs/router"
import { createComponent, createSignal, getOwner, runWithOwner } from "solid-js"
import { produce } from "solid-js/store"
import { notifySessionTabsRemoved } from "@/components/titlebar-session-events"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useServer } from "@/context/server"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTabs } from "@/context/tabs"
import { useShellPinned } from "@/signature/frame/stores"
import { isInternalSession } from "@/utils/internal-sessions"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { showToast } from "@/utils/toast"
import { DialogDeleteSession, DialogRenameSession } from "./session-action-dialogs"

export type TranscriptView = "normal" | "verbose"

/** Verbose shows reasoning summaries and opens shell and edit tool parts; Normal hides them (the defaults). */
export function transcriptViewOf(input: { reasoning: boolean; shell: boolean; edit: boolean }): TranscriptView {
  return input.reasoning && input.shell && input.edit ? "verbose" : "normal"
}

/** The sessions a delete removes: the session and every descendant. */
export function sessionsRemovedWith(sessionID: string, sessions: readonly { id: string; parentID?: string }[]) {
  const byParent = new Map<string, string[]>()
  for (const item of sessions) {
    if (!item.parentID) continue
    byParent.set(item.parentID, [...(byParent.get(item.parentID) ?? []), item.id])
  }
  const removed = new Set<string>([sessionID])
  const stack = [sessionID]
  while (stack.length) {
    for (const child of byParent.get(stack.pop()!) ?? []) {
      if (removed.has(child)) continue
      removed.add(child)
      stack.push(child)
    }
  }
  return removed
}

export function useSessionActions() {
  const sdk = useSDK()
  const sync = useSync()
  const dialog = useDialog()
  const language = useLanguage()
  const navigate = useNavigate()
  const params = useParams()
  const tabs = useTabs()
  const server = useServer()
  const settings = useSettings()
  const pinned = useShellPinned()
  const owner = getOwner()
  const [renaming, setRenaming] = createSignal(false)

  const errorMessage = (err: unknown) => {
    if (err && typeof err === "object" && "data" in err) {
      const data = (err as { data?: { message?: string } }).data
      if (data?.message) return data.message
    }
    if (err instanceof Error) return err.message
    return language.t("common.requestFailed")
  }
  const failed = (err: unknown) =>
    showToast({ variant: "error", title: language.t("common.requestFailed"), description: errorMessage(err) })

  const href = (id: string) =>
    params.serverKey ? sessionHref(requireServerKey(params.serverKey), id) : legacySessionHref(sdk().directory, id)

  const show = (render: () => ReturnType<typeof createComponent>) =>
    runWithOwner(owner, () => dialog.show(render))

  const setTitle = async (sessionID: string, title: string) => {
    setRenaming(true)
    try {
      await sdk().client.session.update({ sessionID, title }, { throwOnError: true })
      sync().set(
        produce((draft) => {
          const index = draft.session.findIndex((s) => s.id === sessionID)
          if (index !== -1) draft.session[index].title = title
        }),
      )
      return true
    } catch (err) {
      failed(err)
      return false
    } finally {
      setRenaming(false)
    }
  }

  const navigateAfterRemoval = (sessionID: string, parentID?: string, nextSessionID?: string) => {
    if (params.id !== sessionID) return
    if (parentID) return navigate(href(parentID))
    if (nextSessionID) return navigate(href(nextSessionID))
    if (params.serverKey) {
      tabs.newDraft({ server: requireServerKey(params.serverKey), directory: sdk().directory })
      return
    }
    navigate(`/${params.dir}/session`)
  }

  /** Deletes a session and its descendants. A public share needs `acknowledgePublicShares`: returns its links. */
  const deleteSession = async (sessionID: string, acknowledgePublicShares = false) => {
    const session = sync().session.get(sessionID)
    if (!session) return false
    const roots = (sync().data.session ?? []).filter((s) => !s.parentID && !s.time?.archived && !isInternalSession(s))
    const index = roots.findIndex((s) => s.id === sessionID)
    const next = index === -1 ? undefined : (roots[index + 1] ?? roots[index - 1])

    const result = await sdk()
      .client.session.delete(
        { sessionID, acknowledgePublicShares: acknowledgePublicShares ? "true" : undefined },
        { throwOnError: false },
      )
      .then((result) => {
        if (result.error) throw result.error
        return true as const
      })
      .catch((err) => {
        const warning = publicShareError(err)
        if (warning) return warning
        showToast({ title: language.t("session.delete.failed.title"), description: errorMessage(err) })
        return false as const
      })
    if (result !== true) return result

    const removed = sessionsRemovedWith(sessionID, sync().data.session)
    navigateAfterRemoval(sessionID, session.parentID, next?.id)
    sync().set(
      produce((draft) => {
        draft.session = draft.session.filter((s) => !removed.has(s.id))
      }),
    )
    for (const id of removed) sync().session.evict(id)
    notifySessionTabsRemoved({ directory: sdk().directory, sessionIDs: [...removed] })
    return true as const
  }

  const share = async (sessionID: string) => {
    const { DialogShareSession } = await import("@/components/dialog-share-session")
    show(() => createComponent(DialogShareSession, { sessionID }))
  }

  const copyLink = async (sessionID: string) => {
    const url = sync().session.get(sessionID)?.share?.url
    if (!url) return share(sessionID)
    await navigator.clipboard
      .writeText(url)
      .then(() => showToast({ variant: "success", icon: "circle-check", title: "Link copied" }))
      .catch(failed)
  }

  const archive = async (sessionID: string) => {
    const session = sync().session.get(sessionID)
    if (!session) return
    await sdk()
      .client.session.update({ sessionID, time: { archived: Date.now() } }, { throwOnError: true })
      .then(() => {
        const roots = (sync().data.session ?? []).filter((s) => !s.parentID && !s.time?.archived)
        const index = roots.findIndex((s) => s.id === sessionID)
        const next = index === -1 ? undefined : (roots[index + 1] ?? roots[index - 1])
        navigateAfterRemoval(sessionID, session.parentID, next?.id)
        sync().set(
          produce((draft) => {
            draft.session = draft.session.filter((s) => s.id !== sessionID)
          }),
        )
        notifySessionTabsRemoved({ directory: sdk().directory, sessionIDs: [sessionID] })
      })
      .catch(failed)
  }

  const transcriptView = (): TranscriptView =>
    transcriptViewOf({
      reasoning: settings.general.showReasoningSummaries(),
      shell: settings.general.shellToolPartsExpanded(),
      edit: settings.general.editToolPartsExpanded(),
    })
  const setTranscriptView = (value: TranscriptView) => {
    const on = value === "verbose"
    settings.general.setShowReasoningSummaries(on)
    settings.general.setShellToolPartsExpanded(on)
    settings.general.setEditToolPartsExpanded(on)
  }

  return {
    share,
    rename: (sessionID: string) =>
      show(() => createComponent(DialogRenameSession, { sessionID, setTitle, pending: renaming })),
    setTitle,
    renaming,
    remove: (sessionID: string) => show(() => createComponent(DialogDeleteSession, { sessionID, deleteSession })),
    deleteSession,
    pin: {
      isPinned: (sessionID: string) => pinned.isPinned(server.key, sessionID),
      toggle: (sessionID: string) =>
        pinned.isPinned(server.key, sessionID) ? pinned.unpin(server.key, sessionID) : pinned.pin(server.key, sessionID),
    },
    copyLink,
    archive,
    fork: async () => {
      const { DialogFork } = await import("@/components/dialog-fork")
      show(() => createComponent(DialogFork, {}))
    },
    pushToGithub: async () => {
      const { DialogGithubPush } = await import("@/components/session-github-push")
      show(() => createComponent(DialogGithubPush, { projectPath: sdk().directory }))
    },
    transcriptView,
    setTranscriptView,
  }
}

export type SessionActions = ReturnType<typeof useSessionActions>
