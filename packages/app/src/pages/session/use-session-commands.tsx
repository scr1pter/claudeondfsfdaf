import { createEffect } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { onCleanup } from "solid-js"
import { useCommand, type CommandOption } from "@/context/command"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { previewSelectedLines } from "@vectordevai/session-ui/pierre/selection-bridge"
import { useFile, selectionFromLines, type FileSelection, type SelectedLineRange } from "@/context/file"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useLocal } from "@/context/local"
import { usePermission } from "@/context/permission"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTerminal } from "@/context/terminal"
import { showToast } from "@/utils/toast"
import { useSignature } from "@/signature/flag"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { findLast } from "@vectordevai/core/util/array"
import { createSessionTabs } from "@/pages/session/helpers"
import { putBack, stillWaits } from "@/components/prompt-input/submit"
import { ranCommand, takenBack } from "@/utils/prompt"
import { UserMessage } from "@vectordevai/sdk/v2"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useTabs } from "@/context/tabs"
import { openDoor } from "@/signature/frame/doors"
import { editorFiles, registerSessionFiles } from "@/signature/screens/palette/session-files"
import { requireServerKey } from "@/utils/session-route"
import { stopSignal, stopWaits } from "@/utils/stop-signal"
import { announceWorkspaceMode } from "@/utils/workspace-mode"
import { createSessionOwnership } from "./session-ownership"
import { undoDescriptionKey } from "./undo-scope"
import { BACKGROUND_TASKS_COMMAND, backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { makeEventListener } from "@solid-primitives/event-listener"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { ServerConnection } from "@/context/server"
import { messagePlace, selectVisibleUserMessages } from "@/pages/session/timeline/model"
import { useFollowups } from "@/features/followup/followup-queue"
import { beforeStop } from "@/features/followup/unread"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { stopComputer } from "@/features/computer/stop-computer"
import { helperTargets, stopSession } from "@/features/background-tasks/stop-helpers"
import { isLive } from "@/features/background-tasks/subagent-model"
import {
  appendWorkflowRequest,
  WORKFLOW_EVENT,
  type WorkflowOpenDetail,
} from "@/features/background-tasks/workflow-model"
import { WORKFLOW_COMMAND } from "@/components/prompt-input/slash-popover"
import { contextPopup } from "@/components/session/session-context-popup-state"
import { useUndoFiles } from "@/components/session/undo-files-dialog"
import { giveToBox, guardBox } from "@/signature/composer/keep-keyboard"
import { ZDR_CONFIRM_MS, ZDR_UNKNOWN } from "@/features/zdr/ask"

export type SessionCommandContext = {
  navigateMessageByOffset: (offset: number) => void
  setActiveMessage: (message: UserMessage | undefined) => void
  focusInput: () => void
  review?: () => boolean
}

const withCategory = (category: string) => {
  return (option: Omit<CommandOption, "category">): CommandOption => ({
    ...option,
    category,
  })
}

export const useSessionCommands = (actions: SessionCommandContext) => {
  const command = useCommand()
  const signature = useSignature()
  const dialog = useDialog()
  const file = useFile()
  const language = useLanguage()
  const local = useLocal()
  const permission = usePermission()
  const prompt = usePrompt()
  const sdk = useSDK()
  const platform = usePlatform()
  const settings = useSettings()
  const sync = useSync()
  const serverSync = useServerSync()
  const terminal = useTerminal()
  const sessionTabs = useTabs()
  const layout = useLayout()
  const navigate = useNavigate()
  const { params, sessionKey, tabs, view } = useSessionLayout()
  const sessionOwnership = createSessionOwnership(sessionKey)
  const openDialog = async <T,>(load: () => Promise<T>, show: (value: T) => void) => {
    const owner = sessionOwnership.capture()
    const value = await load()
    owner.run(() => show(value))
  }
  const runCommand = async <T,>(input: {
    owner: ReturnType<ReturnType<typeof createSessionOwnership>["capture"]>
    prompt: T
    request: () => Promise<unknown>
    updatePrompt: (prompt: T) => void
    updateViewport: () => void
  }) => {
    await input.request()
    input.updatePrompt(input.prompt)
    input.owner.run(input.updateViewport)
  }

  const info = () => {
    const id = params.id
    if (!id) return
    return sync().session.get(id)
  }
  const hasReview = () => !!params.id
  const normalizeTab = (tab: string) => {
    if (!tab.startsWith("file://")) return tab
    return file.tab(tab)
  }
  const tabState = createSessionTabs({
    tabs,
    pathFromTab: file.pathFromTab,
    normalizeTab,
    review: actions.review,
    hasReview,
  })
  const activeFileTab = tabState.activeFileTab
  const closableTab = tabState.closableTab
  const shown = settings.visibility.fileTree

  const messages = () => {
    const id = params.id
    if (!id) return []
    return sync().data.message[id] ?? []
  }
  const userMessages = () => messages().filter((m) => m.role === "user") as UserMessage[]
  const visibleUserMessages = () => {
    return selectVisibleUserMessages(userMessages(), info()?.revert?.messageID)
  }

  const showAllFiles = () => {
    if (layout.fileTree.tab() !== "changes") return
    layout.fileTree.setTab("all")
  }

  const selectionPreview = (path: string, selection: FileSelection) => {
    const content = file.get(path)?.content?.content
    if (!content) return undefined
    return previewSelectedLines(content, { start: selection.startLine, end: selection.endLine })
  }

  const addSelectionToContext = (path: string, selection: FileSelection) => {
    const preview = selectionPreview(path, selection)
    prompt.context.add({ type: "file", path, selection, preview })
  }

  const canAddSelectionContext = () => {
    const tab = activeFileTab()
    if (!tab) return false
    const path = file.pathFromTab(tab)
    if (!path) return false
    return file.selectedLines(path) != null
  }

  const navigateMessageByOffset = actions.navigateMessageByOffset
  const setActiveMessage = actions.setActiveMessage
  const focusInput = actions.focusInput

  const sessionCommand = withCategory(language.t("command.category.session"))
  const fileCommand = withCategory(language.t("command.category.file"))
  const contextCommand = withCategory(language.t("command.category.context"))
  const viewCommand = withCategory(language.t("command.category.view"))
  const terminalCommand = withCategory(language.t("command.category.terminal"))
  const mcpCommand = withCategory(language.t("command.category.mcp"))
  const permissionsCommand = withCategory(language.t("command.category.permissions"))

  const isAutoAcceptActive = () => {
    const sessionID = params.id
    if (sessionID) return permission.isAutoAccepting(sessionID, sdk().directory)
    return permission.isAutoAcceptingDirectory(sdk().directory)
  }
  const openFile = () => {
    openDoor("palette", {}, () => {
      void openDialog(
        () => import("@/components/dialog-select-file"),
        (x) => dialog.show(() => <x.DialogSelectFile onOpenFile={showAllFiles} />),
      )
    })
  }
  // The Signature palette stands in the frame, outside this session: its files come from here.
  onCleanup(
    registerSessionFiles({
      recent: () => {
        const active = tabState.activeFileTab()
        const open = tabState.openedTabs().filter((tab) => tab !== active)
        return [...(active ? [active] : []), ...open].flatMap((tab) => file.pathFromTab(tab) ?? [])
      },
      root: async () => {
        if (!file.tree.state("")?.loaded) await file.tree.list("")
        return file.tree
          .children("")
          .filter((node) => node.type === "file")
          .map((node) => node.path)
      },
      search: (query) => file.searchFiles(query),
      open: (path) => {
        // A file tab would close the code editor: the editor opens the file itself.
        const edit = tabs().active() === "codespace" ? editorFiles() : undefined
        if (edit) return edit(path)
        const tab = file.tab(path)
        void tabs().open(tab)
        void file.load(path)
        if (!view().reviewPanel.opened()) view().reviewPanel.open()
        layout.fileTree.setTab("all")
        tabs().setActive(tab)
      },
    }),
  )

  const closeTab = () => {
    const tab = closableTab()
    if (!tab) return
    tabs().close(tab)
  }

  const addSelection = () => {
    const tab = activeFileTab()
    if (!tab) return

    const path = file.pathFromTab(tab)
    if (!path) return

    const range = file.selectedLines(path) as SelectedLineRange | null | undefined
    if (!range) {
      showToast({
        title: language.t("toast.context.noLineSelection.title"),
        description: language.t("toast.context.noLineSelection.description"),
      })
      return
    }

    addSelectionToContext(path, selectionFromLines(range))
  }

  const openTerminal = () => {
    if (terminal.all().length > 0) terminal.new()
    view().terminal.open()
  }

  const vectorspace = () => {
    const alreadyOpen = view().reviewPanel.opened() && tabs().active() === "codespace"
    layout.fileTree.close()
    view().reviewPanel.open("other")
    void tabs().open("codespace")
    tabs().setActive("codespace")
    announceWorkspaceMode("editor")
    // Signature's editor fills the window: it needs no notice saying that it opened.
    if (alreadyOpen || signature()) return
    showToast({
      title: "Vector Codespace opened",
      description: "The synced editor is open. Pick a file in Codespace to inspect or review code.",
    })
  }

  // Each session remembers whether its Editor is open. In the redesign the sidebar's Agent and Editor switch says what
  // the session on screen shows, also when it was reached by Back or a reload.
  createEffect(() => {
    if (!settings.shell.signature()) return
    sessionKey()
    announceWorkspaceMode(view().reviewPanel.opened() && tabs().active() === "codespace" ? "editor" : "agent")
  })

  const closeCodespace = () => {
    view().reviewPanel.close()
    layout.fileTree.close()
    if (tabs().active() === "codespace") tabs().close("codespace")
    announceWorkspaceMode("agent")
  }

  const closeWorkspacePanel = () => {
    view().reviewPanel.close()
    layout.fileTree.close()
    if (tabs().active() === "codespace") tabs().close("codespace")
    if (tabs().active() === "preview") tabs().close("preview")
    announceWorkspaceMode("agent")
  }

  const openPreview = () => {
    const alreadyOpen = view().reviewPanel.opened() && tabs().active() === "preview"
    layout.fileTree.close()
    view().reviewPanel.open("other")
    void tabs().open("preview")
    tabs().setActive("preview")
    if (alreadyOpen) return
    showToast({
      title: "Browser opened",
      description: "Browse any URL or start your app in Terminal and open its localhost address here.",
    })
  }

  const vectorWorkflowCmds = () => [
    viewCommand({
      id: "vector.codespace.open",
      title: "Open Vector Codespace",
      description: "Open the synced editor with files, review, and repository context.",
      slash: "codespace",
      onSelect: vectorspace,
    }),
    viewCommand({
      id: "vector.codespace.close",
      title: "Return to Vector Agent",
      description: "Close the full-screen editor and return to the current agent conversation.",
      onSelect: closeCodespace,
    }),
    viewCommand({
      id: "vector.workspace-panel.close",
      title: "Close workspace panel",
      description: "Close the active editor or browser panel before opening another full-screen workspace.",
      onSelect: closeWorkspacePanel,
    }),
    viewCommand({
      id: "vector.preview.open",
      title: "Toggle Browser",
      description: "Open Vector's controlled browser beside the current task.",
      slash: "browser",
      onSelect: openPreview,
    }),
  ]

  const chooseMcp = () =>
    openDoor("connections", { rest: "mcp" }, () => {
      void openDialog(
        () => import("@/components/dialog-select-mcp"),
        (x) => dialog.show(() => <x.DialogSelectMcp />),
      )
    })

  const choosePlugins = () =>
    openDoor("connections", { rest: "plugins" }, () => {
      void openDialog(
        () => import("@/components/dialog-select-plugins"),
        (x) => dialog.show(() => <x.DialogSelectPlugins />),
      )
    })

  const toggleAutoAccept = async () => {
    const sessionID = params.id
    const directory = sdk().directory
    const active = !isAutoAcceptActive()
    if (!sessionID) permission.toggleAutoAcceptDirectory(directory)
    // The engine did not take it, and the person was told why.
    if (sessionID && !(await permission.toggleAutoAccept(sessionID, directory))) return
    showToast({
      title: active
        ? language.t("toast.permissions.autoaccept.on.title")
        : language.t("toast.permissions.autoaccept.off.title"),
      description: active
        ? language.t("toast.permissions.autoaccept.on.description")
        : language.t("toast.permissions.autoaccept.off.description"),
    })
  }

  const askUndoFiles = useUndoFiles()

  /** The messages as an undo writes them into the box: one of them can stand there. */
  const takenBefore = (messages: UserMessage[]) =>
    messages
      .filter((item) => !stillWaits(item.id))
      .map((item) => takenBack(sync().data.part[item.id] ?? [], { directory: sdk().directory }))
  /** The commands among them that ran in the terminal. */
  const ranBefore = (items: UserMessage[]) =>
    items.flatMap((item) => ranCommand(item.id, messages(), sync().data.part) ?? [])

  /** Ends what works or waits in this conversation, as Stop does: a message sent now would make an undo final. */
  const halting = (sessionID: string) => {
    const data = sync().data
    const client = sdk().client
    return async () => {
      stopWaits(sessionID)
      if (!data.session_working(sessionID)) return
      stopComputer(platform, sessionID)
      await client.session.abort({ sessionID }).catch(() => {})
    }
  }

  const undo = async () => {
    const sessionID = params.id
    if (!sessionID) return
    const halt = halting(sessionID)
    const owner = sessionOwnership.capture()
    const client = sdk().client
    const directory = sdk().directory
    const promptSession = prompt.capture()
    const revert = info()?.revert?.messageID
    const messages = userMessages().toSorted(MessageOrder.compare)
    // The last one has not left yet: stopped, it goes back into its box by itself.
    if (messages.some((item) => stillWaits(item.id))) return stopWaits(sessionID)
    const message = selectVisibleUserMessages(messages, revert).at(-1)
    if (!message) return
    const parts = sync().data.part[message.id]
    const held = revert ? takenBefore(messages) : []
    const ran = {
      command: ranCommand(message.id, sync().data.message[sessionID] ?? [], sync().data.part),
      before: revert ? ranBefore(messages) : [],
    }
    const files = await askUndoFiles({ client, sessionID, messageID: message.id, pending: !!revert, undo: true })
    if (!files) return
    await halt()

    await runCommand({
      owner,
      prompt: promptSession,
      request: () => client.session.revert({ sessionID, messageID: message.id, ...files }),
      updatePrompt: (promptSession) => {
        if (!parts) return
        putBack(promptSession, takenBack(parts, { directory }), held, parts, ran)
      },
      updateViewport: () => setActiveMessage(selectVisibleUserMessages(messages, message.id).at(-1)),
    })
  }

  const redo = async () => {
    const sessionID = params.id
    if (!sessionID) return
    const halt = halting(sessionID)
    const owner = sessionOwnership.capture()
    const client = sdk().client
    const messages = userMessages().toSorted(MessageOrder.compare)
    const promptSession = prompt.capture()

    const revertMessageID = info()?.revert?.messageID
    if (!revertMessageID) return

    const place = messagePlace(messages, revertMessageID)
    const next = messages.find((x) => place(x) > 0)
    const held = next ? [] : takenBefore(messages)
    const ran = { before: next ? [] : ranBefore(messages) }
    const files = await askUndoFiles({ client, sessionID, messageID: next?.id, pending: true, undo: false })
    if (!files) return
    await halt()
    if (!next) {
      await runCommand({
        owner,
        prompt: promptSession,
        request: () => client.session.unrevert({ sessionID, ...files }),
        updatePrompt: (promptSession) => putBack(promptSession, undefined, held, [], ran),
        updateViewport: () => setActiveMessage(findLast(messages, (x) => place(x) >= 0)),
      })
      return
    }

    await runCommand({
      owner,
      prompt: promptSession,
      request: () => client.session.revert({ sessionID, messageID: next.id, ...files }),
      updatePrompt: () => undefined,
      updateViewport: () => setActiveMessage(selectVisibleUserMessages(messages, next.id).at(-1)),
    })
  }

  let compactWaits = false
  const compact = async () => {
    const sessionID = params.id
    if (!sessionID) return

    await serverSync().providersSettled(sdk().directory)
    if (params.id !== sessionID) return
    const model = local.model.current()
    if (!model) {
      showToast({
        title: language.t("toast.model.none.title"),
        description: language.t("toast.model.none.description"),
      })
      return
    }

    // The summary sends the whole conversation to the model, so it waits as a message does.
    if (compactWaits) return
    compactWaits = true
    const client = sdk().client
    const ended = stopSignal(sessionID)
    const known = await local.zdr.confirm(ZDR_CONFIRM_MS)
    compactWaits = false
    // Stopped or undone while it waited: a summary would make the undo final.
    if (ended.aborted) return
    if (!known) {
      showToast({ title: language.t("command.session.compact"), description: ZDR_UNKNOWN, variant: "error" })
      return
    }
    await client.session.summarize({
      sessionID,
      modelID: model.id,
      providerID: model.provider.id,
    })
  }

  const fork = () => {
    void openDialog(
      () => import("@/components/dialog-fork"),
      (x) => dialog.show(() => <x.DialogFork />),
    )
  }

  const unarchive = async () => {
    const sessionID = params.id
    if (!sessionID) return
    // null clears the archive time. The updated session goes back into the session list.
    const updated = await sdk()
      .client.session.update({ sessionID, time: { archived: null } })
      .catch((error: unknown) => {
        if (!settings.shell.signature()) throw error
        showToast({ variant: "error", title: language.t("vxs.tree.row.unarchiveFailed") })
      })
    if (updated?.data) sync().session.remember(updated.data)
  }

  const sessionCmds = () => [
    sessionCommand({
      id: "session.share",
      title: "Share session publicly…",
      description: "Review the public copy, publish, copy its link, or unshare",
      slash: "share",
      disabled: !params.id,
      onSelect: () => {
        const sessionID = params.id
        if (!sessionID) return
        void openDialog(
          () => import("@/components/dialog-share-session"),
          (x) => dialog.show(() => <x.DialogShareSession sessionID={sessionID} />),
        )
      },
    }),
    sessionCommand({
      id: "session.new",
      // The new design's own name and key for it (signature/commands/frame.command.ts), which Settings lists. This
      // command of the open session stands before that one in the search box and answers the menu.
      title: language.t(signature() ? "vxs.frame.command.sessionNew" : "command.session.new"),
      keybind: signature() ? "mod+n,mod+shift+s" : "mod+shift+s",
      slash: "new",
      onSelect: () => {
        if (params.serverKey) {
          sessionTabs.newDraft({ server: requireServerKey(params.serverKey), directory: sdk().directory })
          return
        }
        navigate(`/${params.dir}/session`)
      },
    }),
    sessionCommand({
      id: "session.undo",
      title: language.t("command.session.undo"),
      description: language.t(undoDescriptionKey(sync().project)),
      slash: "undo",
      disabled: !params.id || visibleUserMessages().length === 0,
      onSelect: undo,
    }),
    sessionCommand({
      id: "session.redo",
      title: language.t("command.session.redo"),
      description: language.t("command.session.redo.description"),
      slash: "redo",
      disabled: !params.id || !info()?.revert?.messageID,
      onSelect: redo,
    }),
    sessionCommand({
      id: "session.compact",
      title: language.t("command.session.compact"),
      description: language.t("command.session.compact.description"),
      slash: "compact",
      // The engine deletes what is rolled back before it compacts.
      disabled: !params.id || visibleUserMessages().length === 0 || !!info()?.revert,
      onSelect: compact,
    }),
    sessionCommand({
      id: "session.fork",
      title: language.t("command.session.fork"),
      description: language.t("command.session.fork.description"),
      slash: "fork",
      disabled: !params.id || visibleUserMessages().length === 0,
      onSelect: fork,
    }),
    ...(info()?.time.archived !== undefined
      ? [
          sessionCommand({
            id: "session.unarchive",
            title: language.t("command.session.unarchive"),
            onSelect: () => void unarchive(),
          }),
        ]
      : []),
  ]

  const fileCmds = () => {
    const tab = closableTab()
    return [
      fileCommand({
        id: "file.open",
        title: language.t("command.file.open"),
        description: language.t("palette.search.placeholder"),
        keybind: "mod+k,mod+p",
        slash: "open",
        onSelect: openFile,
      }),
      tab &&
        fileCommand({
          id: "tab.close",
          title: language.t("command.tab.close"),
          keybind: "mod+w",
          onSelect: closeTab,
        }),
    ].filter((v) => !!v)
  }

  const contextCmds = () => [
    contextCommand({
      id: "context.window.open",
      title: language.t("command.context.show"),
      description: language.t("command.context.show.description"),
      slash: "context",
      // The palette goes as this opens, so the focus goes back to the message and not to the palette's own field.
      onSelect: (source) =>
        contextPopup.open(
          source === "palette"
            ? (document.querySelector<HTMLElement>('[data-component="prompt-input"]') ?? undefined)
            : undefined,
        ),
    }),
    contextCommand({
      id: "context.addSelection",
      title: language.t("command.context.addSelection"),
      description: language.t("command.context.addSelection.description"),
      keybind: "mod+shift+l",
      disabled: !canAddSelectionContext(),
      onSelect: addSelection,
    }),
  ]

  const viewCmds = () => [
    viewCommand({
      id: "terminal.toggle",
      title: language.t("command.terminal.toggle"),
      keybind: "ctrl+`",
      slash: "terminal",
      onSelect: () => view().terminal.toggle(),
    }),
    viewCommand({
      id: "review.toggle",
      title: language.t("command.review.toggle"),
      keybind: "mod+shift+r",
      onSelect: () => {
        view().reviewPanel.toggle()
        if (view().reviewPanel.opened()) tabs().setActive("review")
      },
    }),
    viewCommand({
      id: "review.open",
      title: language.t("command.review.toggle"),
      hidden: true,
      onSelect: () => {
        view().reviewPanel.open()
        tabs().setActive("review")
      },
    }),
    viewCommand({
      id: BACKGROUND_TASKS_COMMAND,
      title: "Toggle background tasks",
      description: "Show the subagents and subagent specialists working for this session.",
      keybind: "mod+shift+b",
      disabled: !params.id,
      onSelect: () => backgroundTasksPane.toggle(),
    }),
    ...(shown()
      ? [
          viewCommand({
            id: "fileTree.toggle",
            title: language.t("command.fileTree.toggle"),
            keybind: "mod+\\",
            onSelect: () => layout.fileTree.toggle(),
          }),
        ]
      : []),
    viewCommand({
      id: "input.focus",
      title: language.t("command.input.focus"),
      keybind: "ctrl+l",
      onSelect: focusInput,
    }),
  ]

  const terminalCmds = () => [
    terminalCommand({
      id: "terminal.new",
      title: language.t("command.terminal.new"),
      description: language.t("command.terminal.new.description"),
      keybind: "ctrl+alt+t",
      onSelect: openTerminal,
    }),
  ]

  const messageCmds = () => [
    sessionCommand({
      id: "message.previous",
      title: language.t("command.message.previous"),
      description: language.t("command.message.previous.description"),
      keybind: "mod+alt+[",
      disabled: !params.id,
      onSelect: () => navigateMessageByOffset(-1),
    }),
    sessionCommand({
      id: "message.next",
      title: language.t("command.message.next"),
      description: language.t("command.message.next.description"),
      keybind: "mod+alt+]",
      disabled: !params.id,
      onSelect: () => navigateMessageByOffset(1),
    }),
  ]

  const mcpCmds = () => [
    mcpCommand({
      id: "mcp.toggle",
      title: language.t("command.mcp.toggle"),
      description: language.t("command.mcp.toggle.description"),
      keybind: "mod+;",
      slash: "mcp",
      onSelect: chooseMcp,
    }),
    mcpCommand({
      id: "plugins.open",
      title: "Plugins",
      description: "Connect GitHub, Linear, Sentry and more to Vector.",
      slash: "plugins",
      onSelect: choosePlugins,
    }),
  ]

  const permissionsCmds = () => [
    permissionsCommand({
      id: "permissions.autoaccept",
      title: isAutoAcceptActive()
        ? language.t("command.permissions.autoaccept.disable")
        : language.t("command.permissions.autoaccept.enable"),
      keybind: "mod+shift+a",
      disabled: false,
      onSelect: toggleAutoAccept,
    }),
  ]

  command.register("session", () => [
    ...sessionCmds(),
    ...fileCmds(),
    ...contextCmds(),
    ...vectorWorkflowCmds(),
    ...viewCmds(),
    ...terminalCmds(),
    ...messageCmds(),
    ...mcpCmds(),
    ...permissionsCmds(),
  ])
}

/*
 * Commands that act on the open conversation's helpers (5.I.4): Move to background (Ctrl+Alt+B), Stop including
 * helpers, Resume interrupted helpers, and /workflow. They need the Background tasks state, which the session page
 * provides below its own component body, so the page mounts SessionTaskCommands inside its provider.
 */
export function SessionTaskCommands() {
  useSessionTaskCommands()
  return null
}

export const useSessionTaskCommands = () => {
  const command = useCommand()
  const dialog = useDialog()
  const language = useLanguage()
  const permission = usePermission()
  const prompt = usePrompt()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const sync = useSync()
  const followups = useFollowups()
  const tasks = useBackgroundTasks()
  const platform = usePlatform()
  const params = useParams()
  const sessionCommand = withCategory(language.t("command.category.session"))

  const root = () => {
    const id = params.id
    return id && tasks?.rootID() === id ? id : undefined
  }
  const agents = () => tasks?.cards().flatMap((card) => card.agents) ?? []
  const live = () => agents().filter((agent) => isLive(agent.status))
  const promotable = () => (tasks ? tasks.promotable(live()) : [])
  const blocked = () => !!tasks?.promoteBlocked(live())
  const resumable = () =>
    tasks?.capabilities().taskResume ? tasks.interrupted().filter((agent) => agent.task?.controls.resume === true) : []

  // Move to background frees the main turn from every blocking subagent the engine can move, batches included.
  const promote = async () => {
    if (!tasks) return
    if (blocked()) {
      showToast({ title: language.t("backgroundTasks.promote.batchUnsupported") })
      return
    }
    if (!promotable().length) {
      showToast({
        title: language.t("backgroundTasks.promote.none.title"),
        description: language.t("backgroundTasks.promote.none.description"),
      })
      return
    }
    await tasks.promote(live())
  }

  // "Stop including helpers" from the palette, which works while the main turn is idle too (5.I.2).
  const stopAll = async () => {
    const sessionID = tasks?.rootID() ?? params.id
    if (!sessionID || !tasks) return
    stopWaits(sessionID)
    stopComputer(platform, sessionID)
    // Stop pauses the conversation's queue until Resume, as the composer's Stop does (I7).
    const server = ServerConnection.key(serverSDK().server)
    void followups.pause(server, sessionID, "aborted", sync().data.session_working(sessionID))
    const client = sdk().client
    const unread = beforeStop({ client, sessionID, queue: followups.unread(server, sessionID) })
    const result = await stopSession({
      client,
      sessionID,
      capabilities: tasks.capabilities(),
      targets: helperTargets(agents()),
    }).catch((error: unknown) => {
      showToast({
        variant: "error",
        title: language.t("prompt.toast.stopFailed.title"),
        description: error instanceof Error ? error.message : undefined,
      })
      return undefined
    })
    if (!result || result.goesOn) unread.failed()
    if (!result) return
    if (!result.goesOn) void unread.stopped()
    if (result.failed > 0)
      showToast({
        variant: "error",
        title: language.t("prompt.toast.stopHelpersFailed.title"),
        description: language.t("prompt.toast.stopHelpersFailed.description"),
      })
    else if (result.excluded > 0)
      showToast({
        title: language.t("prompt.toast.workspacesKept.title"),
        description: language.t("prompt.toast.workspacesKept.description"),
      })
  }

  const resumeInterrupted = async () => {
    const targets = resumable()
    if (!tasks || !targets.length) return
    await tasks.resume(targets)
  }

  const openWorkflow = (name?: string) => {
    const sessionID = root()
    if (!sessionID || !tasks?.capabilities().workflows) return
    const client = sdk().client
    const directory = sdk().directory
    const props = {
      client,
      sessionID,
      name,
      settle: () => permission.settle(sessionID, directory),
      busy: () => sync().data.session_working(sessionID),
      compose: (text: string) => {
        const target = prompt.capture()
        const next = appendWorkflowRequest(target.current(), text)
        // For the agent, also when the box waited for a terminal command.
        target.setShell(false)
        target.set(
          next,
          next.reduce((end, part) => (part.type === "image" ? end : Math.max(end, part.end)), 0),
        )
        // A second Enter was meant for the button: here it would send the message. The box is guarded at once, because the
        // closing form can give it the focus before the next frame; ours waits until the form is gone.
        const box = document.querySelector<HTMLElement>('[data-component="prompt-input"]')
        if (!box) return
        guardBox(box)
        requestAnimationFrame(() => {
          if (document.activeElement !== box) giveToBox(box)
        })
      },
    }
    openDoor("workflow", props, () => {
      void import("@/features/background-tasks/workflow-dialog").then((x) =>
        dialog.show(() => <x.DialogWorkflow {...props} />),
      )
    })
  }

  // `/workflow <name>` sent from the composer (submit.ts) opens the form for that saved workflow.
  makeEventListener(window, WORKFLOW_EVENT, (event) => {
    const detail = (event as CustomEvent<WorkflowOpenDetail>).detail
    if (!detail || detail.sessionID !== root()) return
    openWorkflow(detail.name)
  })

  command.register("session-tasks", () => [
    sessionCommand({
      id: "backgroundTasks.promote",
      title: language.t("command.backgroundTasks.promote"),
      description: language.t("command.backgroundTasks.promote.description"),
      keybind: "ctrl+alt+b",
      disabled: !root() || (promotable().length === 0 && !blocked()),
      onSelect: () => void promote(),
    }),
    sessionCommand({
      id: "session.stopAll",
      title: language.t("command.session.stopAll"),
      description: language.t("command.session.stopAll.description"),
      disabled: !params.id || !tasks,
      onSelect: () => void stopAll(),
    }),
    sessionCommand({
      id: "backgroundTasks.resumeInterrupted",
      title: language.t("command.backgroundTasks.resumeInterrupted"),
      description: language.t("command.backgroundTasks.resumeInterrupted.description"),
      disabled: !root() || resumable().length === 0,
      onSelect: () => void resumeInterrupted(),
    }),
    sessionCommand({
      id: WORKFLOW_COMMAND,
      title: language.t("command.workflow.open"),
      description: language.t("command.workflow.open.description"),
      slash: "workflow",
      disabled: !root() || !tasks?.capabilities().workflows,
      onSelect: () => openWorkflow(),
    }),
  ])
}
