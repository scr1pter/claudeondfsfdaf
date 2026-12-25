import type { Project, UserMessage } from "@vectordevai/sdk/v2"
import { useDialogContext } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { skipToken, useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  batch,
  ErrorBoundary,
  onCleanup,
  Show,
  Match,
  Switch,
  createMemo,
  createEffect,
  createComputed,
  createSignal,
  on,
  onMount,
  type ParentProps,
  untrack,
} from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createMediaQuery } from "@solid-primitives/media"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { debounce } from "@solid-primitives/scheduled"
import { useLocal } from "@/context/local"
import { FileProvider, selectionFromLines, useFile, type FileSelection, type SelectedLineRange } from "@/context/file"
import { createStore, reconcile, unwrap } from "solid-js/store"
import type { SessionReviewLineComment } from "@vectordevai/session-ui/session-review"
import { ResizeHandle } from "@vectordevai/ui/resize-handle"
import { Select } from "@vectordevai/ui/select"
import { isScrollKeyTarget, scrollKey, scrollKeyOwner } from "@vectordevai/ui/scroll-view"
import { Tabs } from "@vectordevai/ui/tabs"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { createAutoScroll } from "@vectordevai/ui/hooks"
import { previewSelectedLines } from "@vectordevai/session-ui/pierre/selection-bridge"
import { Button } from "@vectordevai/ui/button"
import { Dialog } from "@vectordevai/ui/dialog"
import { TextField } from "@vectordevai/ui/text-field"
import { showToast } from "@/utils/toast"
import { createObservedQuery } from "@/utils/observed-query"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { NewSessionView, SessionHeader } from "@/components/session"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useSignature } from "@/signature/flag"
import { handFocus } from "@/signature/frame/hand-focus"
import { setPanelFacts } from "@/signature/session/panel-slots"
import { RouteStage } from "@/signature/frame/route-stage"
import { giveToBox } from "@/signature/composer/keep-keyboard"
import { agentSource } from "@/signature/data/agent-folders"
import { SignatureHeader } from "@/signature/header"
import { isBrowserShot } from "@/signature/screens/browser/steps"
import { SessionNotFound } from "@/signature/screens/session-tools/not-found"
import { PlanChanges } from "@/signature/screens/plan/plan-rows"
import { panels } from "@/signature/registry/load.glob"
import { PANEL_WIDTH } from "@/signature/registry/panels"
import { ChatPlace } from "@/signature/session/chat-place"
import { useOpeningWidth } from "@/signature/session/panel-width"
import { TasksPane } from "@/signature/screens/tasks"
import { GitOffer } from "@/signature/panels/git-offer"
import { SessionContextPopup } from "@/components/session/session-context-popup"
import { useUndoFiles } from "@/components/session/undo-files-dialog"
import { ErrorPage } from "@/pages/error"
import { CommentsProvider, useComments } from "@/context/comments"
import { DirectoryDataProvider } from "@/pages/directory-layout"
import { useServerSync } from "@/context/server-sync"
import { useProjectTrust } from "@/context/project-trust"
import { useLanguage } from "@/context/language"
import { DEFAULT_SESSION_WIDTH, useLayout } from "@/context/layout"
import { ModelsProvider } from "@/context/models"
import { useNotification } from "@/context/notification"
import { PermissionProvider } from "@/context/permission"
import { useSettleMode } from "@/context/settle-mode"
import { PromptProvider, usePrompt } from "@/context/prompt"
import { usePlatform } from "@/context/platform"
import { SDKProvider, useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTabs } from "@/context/tabs"
import { TerminalProvider, useTerminal } from "@/context/terminal"
import { PromptInput } from "@/components/prompt-input"
import {
  type FollowupDraft,
  isCommand,
  putBack,
  queueEnabled,
  restorePastes,
  showComputerRefusal,
  stillWaits,
  terminalBox,
} from "@/components/prompt-input/submit"
import { cameInFront, inFront, promptWords, same } from "@/components/prompt-input/submission-state"
import { ComputerSendGate } from "@/features/computer/send-gate"
import { openComputerSetup } from "@/features/computer/open-setup"
import { stopComputer } from "@/features/computer/stop-computer"
import { useGlobal } from "@/context/global"
import { firstSteerNotice, steerSupported } from "@/features/background-tasks/engine-capabilities"
import { lastRunEnded, previewText } from "@/features/followup/followup-model"
import { pausedText, useFollowups } from "@/features/followup/followup-queue"
import {
  createPromptInputController,
  createSessionComposerController,
  createSessionComposerRegionController,
  SessionComposerRegion,
} from "@/pages/session/composer"
import {
  createOpenReviewFile,
  createSessionTabs,
  createSizing,
  focusTerminalById,
  shouldFocusTerminalOnKeyDown,
  shouldShowFileTree,
  typingTerminal,
} from "@/pages/session/helpers"
import {
  checkCommitMessage,
  commitTarget,
  commitWarning,
  leftOutText,
  type CommitCheck,
} from "@/pages/session/commit-check"
import { readVcsChanges, vcsKey } from "@/pages/session/vcs-changes"
import { MessageTimeline } from "@/pages/session/timeline/message-timeline"
import { createTimelineModel, messagePlace } from "@/pages/session/timeline/model"
import { type DiffStyle, SessionReviewTab, type SessionReviewTabProps } from "@/pages/session/review-tab"
import { useSessionLayout } from "@/pages/session/session-layout"
import { syncSessionModel } from "@/pages/session/session-model-helpers"
import "@/pages/session/session-registrations"
import { SessionSidePanel } from "@/pages/session/session-side-panel"
import { BrowserStage } from "@/signature/screens/browser/browser-stage"
import { askCopies, browserRuns, chatInCard, onCopyAsks, surface } from "@/signature/screens/browser/control-store"
import { BackgroundTasksPane } from "@/features/background-tasks/background-tasks-pane"
import { BrowserActivity } from "@/features/browser-agent/browser-activity"
import { backgroundTasksPane, DOCKED_WIDTH } from "@/features/background-tasks/background-tasks-state"
import { BackgroundTasksProvider } from "@/features/background-tasks/use-background-tasks"
import { SessionReviewEmptyChangesV2 } from "@vectordevai/session-ui/v2/session-review-empty-changes-v2"
import { SessionReviewEmptyNoGitV2 } from "@vectordevai/session-ui/v2/session-review-empty-no-git-v2"
import { ReviewPanelV2 } from "@/pages/session/v2/review-panel-v2"
import { createReviewBlockActions } from "@/pages/session/v2/review-blocks"
import { createReviewPanelV2State } from "@/pages/session/v2/review-panel-v2-state"
import { fitsBesideChat, MIN_CHAT_WIDTH, MIN_REVIEW_PANEL_WIDTH } from "@/pages/session/chat-room"
import { TerminalPanel } from "@/pages/session/terminal-panel"
import { useTerminalRequests } from "@/features/agents/terminal-requests"
import { messageAtCursor } from "@/pages/session/message-cursor"
import { useComposerCommands } from "@/pages/session/use-composer-commands"
import { SessionTaskCommands, useSessionCommands } from "@/pages/session/use-session-commands"
import { useSessionHashScroll } from "@/pages/session/use-session-hash-scroll"
import { diffs as list } from "@/utils/diffs"
import { Persist, persisted } from "@/utils/persist"
import { WORKSPACE_FILE_SAVED_EVENT, workspaceFileSavedMatchesDirectory } from "@/utils/workspace-file-saved"
import { extractPromptFromParts, ranCommand, takenBack } from "@/utils/prompt"
import {
  formatServerError,
  isFolderGoneError,
  isLocalSessionNotFoundError,
  isPassingError,
  isSessionNotFoundError,
} from "@/utils/server-errors"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { stopWaits } from "@/utils/stop-signal"
import { isInternalSession } from "@/utils/internal-sessions"
import { createSessionOwnership } from "./session/session-ownership"
import { createSessionLineage } from "./session/session-lineage"
import { composerTakes, handoffPrompt, onComposerPrompt } from "@/utils/composer-handoff"

type ChangeMode = "git" | "branch" | "turn"
type VcsMode = "git" | "branch"

// What a panel that opens at its board's width leaves the chat, while a panel this wide still fits beside it. A person
// can drag the chat narrower.
const MIN_OPENING_CHAT_WIDTH = 360
const MIN_OPENING_PANEL_WIDTH = 440

const sessionViewState = () => ({
  messageId: undefined as string | undefined,
  mobileTab: "session" as "session" | "changes",
  changes: "git" as ChangeMode,
})

function isCurrentSessionNotFoundError(error: unknown, sessionID: string | undefined) {
  if (!sessionID) return false
  return isSessionNotFoundError(error, sessionID) || isLocalSessionNotFoundError(error, sessionID)
}

async function runPromptRollbackMutation<R>(input: {
  capturePrompt: () => Parameters<typeof putBack>[0]
  optimistic: (prompt: Parameters<typeof putBack>[0]) => void
  request: () => Promise<R>
  complete: (result: R) => void
  rollback: () => void
  fail: (error: unknown) => void
}) {
  const prompt = input.capturePrompt()
  const previous = prompt.current().slice()
  const terminal = prompt.terminal()
  batch(() => input.optimistic(prompt))
  const shown = prompt.current().slice()
  await input
    .request()
    .then(input.complete)
    .catch((error) => {
      batch(() => {
        input.rollback()
        // Words written meanwhile are nowhere else.
        if (!same(prompt.current(), shown)) return
        prompt.set(previous)
        prompt.setShell(terminal)
      })
      input.fail(error)
    })
}

export function SessionPage() {
  return (
    <SessionProviders>
      <Page />
    </SessionProviders>
  )
}

// Rendered under app.tsx's TargetSessionRoute, which owns the per-server keyed
// remount around the server-scoped providers. Nothing here may key on the
// session ID: session tabs on the same server share this route instance, and
// workspace-scoped state (terminal, directory providers) lives below.
export function TargetSessionRouteContent() {
  const params = useParams<{ serverKey: string; id: string }>()
  return (
    <SessionRouteErrorBoundary sessionID={params.id} serverKey={requireServerKey(params.serverKey)} padded>
      <ResolvedTargetSessionRoute />
    </SessionRouteErrorBoundary>
  )
}

function SessionRouteErrorBoundary(
  props: ParentProps<{ sessionID?: string; serverKey?: ServerConnection.Key; padded?: boolean }>,
) {
  const settings = useSettings()
  const signature = useSignature()
  const servers = useGlobal().servers
  const sync = useServerSync()
  return (
    <ErrorBoundary
      fallback={(error, reset) => {
        // One route shows every session of a server: another session starts afresh, not on this one's error.
        createEffect(on(() => props.sessionID, reset, { defer: true }))
        // One its server could not be asked for comes once the server is back.
        createEffect(
          on(
            () => props.serverKey && servers.health[props.serverKey]?.healthy,
            (healthy, before) => {
              if (signature() && healthy && before === false) reset()
            },
          ),
        )
        // The event stream sees a short outage that the health check misses.
        createEffect(
          on(
            () => sync().reconnects(),
            () => {
              if (signature()) reset()
            },
            { defer: true },
          ),
        )
        return settings.general.newLayoutDesigns() ? (
          <SessionRouteFrame padded={props.padded}>
            <Show when={signature()}>
              <SignatureHeader kind="place" />
            </Show>
            <SessionPanelFrame newLayout raised={!!props.sessionID}>
              <SessionErrorFallback
                error={error}
                sessionID={props.sessionID}
                serverKey={props.serverKey}
                onRetry={reset}
              />
            </SessionPanelFrame>
          </SessionRouteFrame>
        ) : (
          <ErrorPage error={error} />
        )
      }}
    >
      {props.children}
    </ErrorBoundary>
  )
}

function SessionErrorFallback(props: {
  error: unknown
  sessionID?: string
  serverKey?: ServerConnection.Key
  onRetry: () => void
}) {
  const language = useLanguage()
  const server = useServer()
  const tabs = useTabs()
  const conn = createMemo(() =>
    server.list.find((item) => ServerConnection.key(item) === (props.serverKey ?? server.key)),
  )
  const displayServer = createMemo(() => {
    const found = conn()
    return found ? serverName(found) : (props.serverKey ?? server.key)
  })
  const signature = useSignature()
  const navigate = useNavigate()
  const closeTab = () => {
    if (!props.sessionID) return
    const key = props.serverKey ?? server.key
    // A link to a session that was never found has no tab, so there is none to go on to.
    if (!tabs.store.some((tab) => tab.type === "session" && tab.server === key && tab.sessionId === props.sessionID))
      return navigate("/")
    tabs.removeSessionTab({ server: key, sessionId: props.sessionID })
  }
  if (signature() && isFolderGoneError(props.error))
    return (
      <SessionNotFound
        gone
        server={conn() ?? displayServer()}
        sessionID={props.sessionID}
        onRetry={props.onRetry}
        onClose={closeTab}
      />
    )
  if (isCurrentSessionNotFoundError(props.error, props.sessionID)) {
    if (signature())
      return <SessionNotFound server={conn() ?? displayServer()} sessionID={props.sessionID} onClose={closeTab} />
    return (
      <div class="flex-1 min-h-0 overflow-hidden">
        <div class="h-full px-6 pb-42 -mt-4 flex flex-col items-center justify-center text-center gap-4">
          <div class="flex flex-col items-center gap-2">
            <div class="text-16-medium text-text max-w-md">{language.t("session.error.notFound")}</div>
            <div class="text-13-regular text-text-weak max-w-md">
              {language.t("session.error.notFound.description")}
            </div>
          </div>
          <Show when={props.sessionID}>
            {(sessionID) => (
              <div class="max-w-full flex flex-col items-center gap-1">
                <div class="max-w-full text-11-regular text-text-faint break-all">{displayServer()}</div>
                <code class="max-w-full rounded-[4px] px-1 py-0.5 font-mono text-xs font-medium leading-4 text-text-base break-all bg-[color-mix(in_oklch,var(--v2-text-text-base)_8%,transparent)]">
                  {sessionID()}
                </code>
              </div>
            )}
          </Show>
          <ButtonV2 variant="neutral" size="normal" icon="xmark-small" onClick={closeTab}>
            {language.t("session.error.notFound.closeTab")}
          </ButtonV2>
        </div>
      </div>
    )
  }
  return (
    <ErrorPage error={props.error} onRetry={signature() && isPassingError(props.error) ? props.onRetry : undefined} />
  )
}

function ResolvedTargetSessionRoute() {
  const params = useParams<{ serverKey: string; id: string }>()
  const settings = useSettings()
  const signature = useSignature()
  const tabs = useTabs()
  const sync = useServerSync()
  const serverKey = createMemo(() => requireServerKey(params.serverKey))
  const current = createSessionLineage(
    () => params.id,
    () => sync().session.lineage,
  )
  const directory = createMemo(() => current()?.session.directory)
  const targetDirectory = () => directory()!
  // Vector's helper sessions (a Vectorscope review, autocomplete) report to the surface that launched them. A link to
  // one, from a tab or notification kept from before helpers were hidden, goes to the session that launched it.
  const helper = createMemo(() => {
    const session = current()?.session
    return session && isInternalSession(session) ? session : undefined
  })

  createEffect(() => {
    const session = current()
    if (!session || helper()) return
    tabs.addSessionTab({
      server: serverKey(),
      sessionId: session.root.id,
    })
  })

  return (
    <TargetServerScopedProviders directory={directory} sessionID={() => params.id}>
      <Show when={helper()}>
        {(session) => <Navigate href={session().parentID ? sessionHref(serverKey(), session().parentID!) : "/"} />}
      </Show>
      {/* The app's list does not have this session, so its server is asked first, and that can take a while. */}
      <Show when={signature() && !current()}>
        <SessionRouteFrame>
          <SignatureHeader kind="place" />
          <SessionPanelFrame newLayout>
            <div data-vxs-session-lookup class="flex-1 min-h-0">
              <ChatPlace failed={false} centered onRetry={() => {}} />
            </div>
          </SessionPanelFrame>
        </SessionRouteFrame>
      </Show>
      {/* Non-keyed: closes only while the target's directory is unknown (uncached
          lineage mid-resolution), which tears down the workspace subtree including
          the terminal. Same-workspace tab switches keep it open because warm
          targets resolve synchronously from the sync cache. */}
      <Show when={directory() && !helper()}>
        <Show
          when={settings.general.newLayoutDesigns()}
          fallback={<Navigate href={legacySessionHref(directory()!, params.id)} />}
        >
          <SDKProvider directory={targetDirectory}>
            <DirectoryDataProvider directory={targetDirectory} server={serverKey}>
              <TargetSessionPage />
            </DirectoryDataProvider>
          </SDKProvider>
        </Show>
      </Show>
    </TargetServerScopedProviders>
  )
}

// Owns the workspace-identity remount. Must not include the session ID in the
// key: SessionPage handles session changes reactively, and remounting here
// destroys workspace-scoped state (terminal PTYs, file/prompt providers).
function TargetSessionPage() {
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  return (
    <Show when={`${serverSDK().scope}\0${sdk().directory}`} keyed>
      <RouteStage>
        <SessionPage />
      </RouteStage>
    </Show>
  )
}

function TargetServerScopedProviders(
  props: ParentProps<{ directory?: () => string | undefined; sessionID?: () => string | undefined }>,
) {
  return (
    <PermissionProvider directory={props.directory}>
      <MarkSessionNotificationsViewed sessionID={props.sessionID} />
      <ModelsProvider directory={props.directory}>{props.children}</ModelsProvider>
    </PermissionProvider>
  )
}

function MarkSessionNotificationsViewed(props: { sessionID?: () => string | undefined }) {
  const notification = useNotification()
  createEffect(() => {
    const sessionID = props.sessionID?.()
    if (!notification.ready() || !sessionID) return
    if (notification.session.unseenCount(sessionID) === 0) return
    notification.session.markViewed(sessionID)
  })
  return null
}

function SessionProviders(props: ParentProps) {
  return (
    <TerminalProvider>
      <FileProvider>
        <PromptProvider>
          <CommentsProvider>{props.children}</CommentsProvider>
        </PromptProvider>
      </FileProvider>
    </TerminalProvider>
  )
}

function SessionRouteFrame(props: ParentProps<{ padded?: boolean }>) {
  // Signature (seam 7): the stage colour, no radius (signature/frame/frame.css).
  const signature = useSignature()
  return (
    <div
      data-vector-session-route
      data-vxs-session-route={signature() ? "" : undefined}
      class="relative size-full overflow-clip flex flex-col"
    >
      {props.children}
    </div>
  )
}

function SessionPanelFrame(props: ParentProps<{ newLayout: boolean; raised?: boolean }>) {
  return (
    <div
      data-vector-session-panel
      classList={{
        "flex-1 min-h-0 flex flex-col overflow-hidden": true,
        "bg-transparent": props.newLayout,
        "bg-background-stronger": !props.newLayout,
      }}
      style={{ background: props.newLayout ? "var(--vector-workspace-bg, #1d1d1f)" : undefined }}
    >
      {props.children}
    </div>
  )
}

function CommitDialog(props: {
  /** "Commit to <branch>", as on the button that opens it. */
  label: string
  defaultMessage: string
  onConfirm: (message: string) => void
  check: (message: string) => Promise<CommitCheck>
}) {
  const dialog = useDialog()
  const dialogContext = useDialogContext()
  const [message, setMessage] = createSignal(props.defaultMessage)
  const [checking, setChecking] = createSignal(false)
  // What the posting check said about the message as it stands; editing the message checks it again.
  const [warned, setWarned] = createSignal<{ message: string; warning: ReturnType<typeof commitWarning> }>()
  const valid = () => message().trim().length > 0 && !checking()
  const warning = () => (warned()?.message === message().trim() ? warned()?.warning : undefined)

  const closed = new AbortController()
  onCleanup(() => closed.abort())

  const submit = async () => {
    if (!valid()) return
    const value = message().trim()
    if (!warning()) {
      setChecking(true)
      const result = await props.check(value)
      // Closed while the check ran: that is a no.
      if (closed.signal.aborted || !dialogContext.isOpen()) return
      setChecking(false)
      // The message was edited while the check ran: what was checked is not what would go out.
      if (value !== message().trim()) return
      if (result.status !== "clean") {
        setWarned({ message: value, warning: commitWarning(result) })
        return
      }
    }
    dialog.close()
    props.onConfirm(value)
  }

  return (
    <Dialog title={props.label} class="vector-commit-dialog">
      <div data-slot="commit-form" class="flex flex-col gap-4 min-w-96">
        <TextField
          label="Commit message"
          multiline
          value={message()}
          onChange={setMessage}
          autofocus
          onKeyDown={(event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault()
              void submit()
            }
          }}
        />
        <Show when={warning()}>
          {(shown) => (
            <div
              class="text-13-regular text-text-weak flex flex-col gap-1"
              role="alert"
              style={{ "line-height": "var(--line-height-normal)" }}
            >
              <span class="text-text-strong">{shown().title}</span>
              {shown().sentences.map((sentence) => (
                <span>• {sentence}</span>
              ))}
            </div>
          )}
        </Show>
        <div
          data-slot="commit-note"
          class="text-13-regular text-text-weak"
          style={{ "line-height": "var(--line-height-normal)" }}
        >
          Stages every change and commits it to the current branch. This is reversible with{" "}
          <code>git reset --soft HEAD~1</code>.
        </div>
        <div data-slot="commit-actions" class="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => dialog.close()}>
            Cancel
          </Button>
          <Button disabled={!valid()} onClick={() => void submit()}>
            {checking() ? "Checking…" : (warning()?.button ?? props.label)}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

export default function Page() {
  const serverSync = useServerSync()
  const layout = useLayout()
  const local = useLocal()
  const file = useFile()
  const sync = useSync()
  const queryClient = useQueryClient()
  const dialog = useDialog()
  const language = useLanguage()
  const sdk = useSDK()
  const settle = useSettleMode()
  const serverSDK = useServerSDK()
  const settings = useSettings()
  const servers = useGlobal().servers
  const platform = usePlatform()
  const prompt = usePrompt()
  const comments = useComments()
  const trust = useProjectTrust()
  const terminal = useTerminal()
  const [searchParams, setSearchParams] = useSearchParams<{ prompt?: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const { params, sessionKey, workspaceKey, tabs, view } = useSessionLayout()
  const signature = useSignature()
  const sessionOwnership = createSessionOwnership(sessionKey)
  const newSessionDesign = createMemo(() => settings.general.newLayoutDesigns())
  // A command handed over from the app shell, such as a coding agent started from Host locally, runs as a new tab
  // here. The panel opens only once the tab exists, so it never adds an empty terminal of its own beside it.
  useTerminalRequests({
    ready: terminal.ready,
    run: (request) =>
      void terminal.run(request.command, request.onExit).then((id) => {
        if (id) view().terminal.open()
        request.onStart?.(Boolean(id))
      }),
  })

  createEffect(() => {
    if (!prompt.ready()) return
    untrack(() => {
      if (params.id) return
      const text = searchParams.prompt
      if (!text) return
      prompt.set([{ type: "text", content: text, start: 0, end: text.length }], text.length)
      setSearchParams({ ...searchParams, prompt: undefined })
    })
  })

  const [ui, setUi] = createStore({
    pendingMessage: undefined as string | undefined,
    reviewSnap: false,
    scrollGesture: 0,
    scroll: {
      overflow: false,
      bottom: true,
      jump: false,
    },
  })

  const composer = createSessionComposerController()
  const inputController = createPromptInputController({
    sessionKey,
    sessionID: () => params.id,
    queryOptions: serverSync().queryOptions,
  })

  const workspaceTabs = createMemo(() => layout.tabs(workspaceKey))
  const sessionPanelKey = createMemo(() => (params.id ? `${serverSDK().scope}\0${params.id}` : undefined))

  createEffect(
    on(
      () => params.id,
      (id, prev) => {
        if (!id) return
        if (prev) return

        const pending = layout.handoff.tabs()
        if (!pending) return
        if (Date.now() - pending.at > 60_000) {
          layout.handoff.clearTabs()
          return
        }
        if (pending.scope !== serverSDK().scope) return

        if (pending.id !== id) return
        layout.handoff.clearTabs()
        if (pending.dir !== base64Encode(sdk().directory)) return

        const from = workspaceTabs().tabs()
        if (from.all.length === 0 && !from.active) return

        const current = tabs().tabs()
        if (current.all.length > 0 || current.active) return

        const all = normalizeTabs(from.all)
        const active = from.active ? normalizeTab(from.active) : undefined
        tabs().setAll(all)
        tabs().setActive(active && all.includes(active) ? active : all[0])

        workspaceTabs().setAll([])
        workspaceTabs().setActive(undefined)
      },
      { defer: true },
    ),
  )

  const isDesktop = createMediaQuery("(min-width: 768px)")
  // Today's design has tabs for the changes below that width. Signature draws the side panel there too, over the
  // conversation (panel-host.css): what a button lights is on screen.
  const hasSidePanel = createMemo(() => isDesktop() || signature())
  const size = createSizing()
  const desktopReviewOpen = createMemo(() => hasSidePanel() && view().reviewPanel.opened())
  const desktopFileTreeOpen = createMemo(
    () =>
      hasSidePanel() &&
      shouldShowFileTree({
        visible: settings.visibility.fileTree(),
        opened: layout.fileTree.opened(),
      }),
  )
  const desktopSidePanelOpen = createMemo(() => desktopReviewOpen() || desktopFileTreeOpen())
  const desktopCodespaceOpen = createMemo(() => desktopReviewOpen() && tabs().active() === "codespace")
  const least = createMemo(
    () => (signature() && panels.forTab(tabs().active() ?? "review")?.least) || MIN_REVIEW_PANEL_WIDTH,
  )
  // The row the chat, the panel and the docked Tasks pane share.
  let split: HTMLDivElement | undefined
  const [splitWidth, setSplitWidth] = createSignal<number>()
  createResizeObserver(
    () => (signature() && (desktopReviewOpen() || backgroundTasksPane.opened()) ? split : undefined),
    () => setSplitWidth(split?.offsetWidth),
  )
  // Docked Tasks leaves the chat its least width: with less room it floats over the chat. Its narrow width counts, since
  // an expanded one takes only what the chat can spare. The browser's full view has no chat beside it.
  createEffect(() => {
    const width = splitWidth()
    backgroundTasksPane.setCrowded(
      signature() &&
        isDesktop() &&
        !!width &&
        backgroundTasksPane.opened() &&
        !browserRuns(sessionKey()) &&
        width - DOCKED_WIDTH < MIN_CHAT_WIDTH,
    )
  })
  onCleanup(() => backgroundTasksPane.setCrowded(false))
  // A wide window has no room for both either, once the sidebar and Tasks have taken theirs.
  const crowded = createMemo(() => {
    const width = splitWidth()
    if (!width || !isDesktop() || !desktopReviewOpen() || browserRuns(sessionKey())) return false
    return params.id ? !fitsBesideChat(width, least()) : width < MIN_CHAT_WIDTH + least()
  })
  // The editor has the stage in any window, and its own place for the conversation.
  const panelCovers = createMemo(() => (!isDesktop() || crowded()) && desktopSidePanelOpen() && !desktopCodespaceOpen())
  // The message box it covers lets go of the keyboard, which goes along to the panel.
  createEffect(
    on(panelCovers, (covers) => covers && handFocus(() => {}, ['#review-panel [role="tab"][aria-selected="true"]']), {
      defer: true,
    }),
  )
  // The docked Background tasks pane is the split row's last column, mounted
  // here rather than as a side-panel tab, so it never touches the side panel's
  // own tabs. The conversation gives up its width; the review panel is flex-1
  // and absorbs the rest on its own.
  const tasksPaneReserve = createMemo(() =>
    isDesktop() && params.id ? backgroundTasksPane.dockedReserve() : undefined,
  )
  const paneWidth = useOpeningWidth({
    open: desktopReviewOpen,
    pane: () => {
      const pane = panels.forTab(tabs().active() ?? "review")
      return { width: pane?.width ?? PANEL_WIDTH, chat: pane?.chat }
    },
  })
  const openingWidth = () => (signature() && layout.session.width() === DEFAULT_SESSION_WIDTH ? paneWidth() : undefined)
  let conversationColumn: HTMLDivElement | undefined
  // How wide that column is drawn: what the separator between it and the panel says it is.
  const [chatWidth, setChatWidth] = createSignal<number>()
  createResizeObserver(
    () => (signature() && desktopReviewOpen() ? conversationColumn : undefined),
    () => setChatWidth(conversationColumn?.offsetWidth),
  )
  const sessionPanelWidth = createMemo(() => {
    const reserve = tasksPaneReserve()
    const less = reserve ? ` - ${reserve}` : ""
    if (panelCovers()) return reserve ? `calc(100%${less})` : "100%"
    // Codespace (the editor) takes the whole surface: collapse the session chat pane.
    if (desktopCodespaceOpen()) return "0px"
    if (!desktopSidePanelOpen()) return reserve ? `calc(100%${less})` : "100%"
    // With Background tasks docked beside it, the review keeps a usable width
    // and the conversation gives up the difference instead.
    const floor = reserve ? Math.max(least(), 360) : least()
    // Signature: the panel takes its board's width and the chat the rest, until a person drags the handle.
    const opening = desktopReviewOpen() ? openingWidth() : undefined
    if (opening) {
      const kept = opening.chat
        ? `min(${opening.chat}px, calc(100% - ${floor}px${less}))`
        : `min(${MIN_OPENING_CHAT_WIDTH}px, calc(100% - ${MIN_OPENING_PANEL_WIDTH}px${less}))`
      return `max(${MIN_CHAT_WIDTH}px, ${kept}, calc(100% - ${opening.width}px${less}))`
    }
    if (desktopReviewOpen())
      return `min(${layout.session.width()}px, max(${MIN_CHAT_WIDTH}px, calc(100% - ${floor}px${less})))`
    return `calc(100% - ${layout.fileTree.width()}px${less})`
  })
  const centered = createMemo(() => isDesktop() && !desktopReviewOpen())
  // Signature (B19): the terminal sits at the bottom of the conversation column, so the side panel keeps the
  // stage's full height beside it (SessionTools view=terminal). The editor takes the whole stage and collapses that
  // column, so there the terminal stays under the split row, as today.
  // In the Browser's full view that column floats over the page, so the terminal goes under the page too. So it does
  // under a panel that covers the column.
  const terminalInColumn = createMemo(
    () => signature() && !desktopCodespaceOpen() && !panelCovers() && !browserRuns(sessionKey()),
  )
  // Signature: the handle between the chat column and the panel is the boards' separator, a 6 px hit area over the
  // panel's edge with a 1 px line on hover (drawn by panel-host.css from the hook below).
  // The widest a resize makes the conversation column.
  const chatMax = () =>
    typeof window === "undefined" ? 1200 : Math.max(520, window.innerWidth - MIN_REVIEW_PANEL_WIDTH)
  // The default width means "never dragged" (openingWidth), so a resize stops one pixel past it.
  const resizeChat = (width: number) => layout.session.resize(width === DEFAULT_SESSION_WIDTH ? width + 1 : width)
  // ← → by 16 px, Home the narrowest, End the widest. The step starts from what is on screen: a narrow window makes
  // that less than what is stored, and until the first resize the panel decides it.
  const chatResizeKeys = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const shown = event.currentTarget.closest<HTMLElement>("[data-vector-session-conversation]")?.offsetWidth
    const stored = layout.session.width()
    const current = openingWidth() === undefined ? Math.min(stored, shown || stored) : shown || stored
    const width = { ArrowLeft: current - 16, ArrowRight: current + 16, Home: 280, End: chatMax() }[event.key]
    if (width === undefined) return
    event.preventDefault()
    event.stopPropagation()
    size.touch()
    resizeChat(Math.min(chatMax(), Math.max(280, width)))
  }
  const chatResize = () => ({
    "data-vxs-part": "chat-resize",
    tabindex: "0",
    "aria-valuemin": 280,
    "aria-valuemax": chatMax(),
    "aria-valuenow": Math.min(chatMax(), chatWidth() ?? layout.session.width()),
    onKeyDown: chatResizeKeys,
    role: "separator" as const,
    "aria-orientation": "vertical" as const,
    "aria-label": language.t("vxs.panels.resize"),
    title: language.t("vxs.panels.resizeTip"),
  })

  function normalizeTab(tab: string) {
    if (!tab.startsWith("file://")) return tab
    return file.tab(tab)
  }

  function normalizeTabs(list: string[]) {
    const seen = new Set<string>()
    const next: string[] = []
    for (const item of list) {
      const value = normalizeTab(item)
      if (seen.has(value)) continue
      seen.add(value)
      next.push(value)
    }
    return next
  }

  const openReviewPanel = () => {
    // The chat card is a copy of the app without a side panel: the window it floats in opens Changes.
    if (surface() === "chat") return askCopies(sessionKey(), { do: "pane", pane: "review" })
    if (!view().reviewPanel.opened()) view().reviewPanel.open()
  }

  const info = createMemo(() => (params.id ? sync().session.get(params.id) : undefined))
  const isChildSession = createMemo(() => !!info()?.parentID)

  // Surfaces outside the session hand their prompts to this composer through
  // requestComposerPrompt. One sent with `send` goes through the composer's
  // own submission, and queues behind a running turn the way a typed follow-up
  // does. The composer declines when it holds an unsent draft or shows no
  // message box (a subagent session, or a permission or question waiting), and
  // the surface starts a new session.
  // This page stays mounted across sessions, so a pending send belongs to the
  // session that took it and is dropped on leaving it.
  const [handoff, setHandoff] = createSignal<{ session?: string; text: string }>()
  createEffect(
    on(
      () => params.id,
      () => setHandoff(undefined),
      { defer: true },
    ),
  )
  onCleanup(
    onComposerPrompt((request) => {
      // The new design keeps its message box beside a question; a message sent then queues, as a typed one does.
      const open = !isChildSession() && (signature() || !composer.blocked())
      if (!composerTakes({ dirty: prompt.dirty(), context: prompt.context.items(), open })) return false
      // The box is empty, but may wait for a terminal command: these are words for the agent.
      prompt.capture().setShell(false)
      prompt.set(handoffPrompt(request), request.text.length)
      if (request.send) setHandoff({ session: params.id, text: request.text })
      return true
    }),
  )

  const diffs = createMemo(() => (params.id ? list(sync().data.session_diff[params.id]) : []))
  const canReview = createMemo(() => !!sync().project)
  const reviewTab = hasSidePanel
  const tabState = createSessionTabs({
    tabs,
    pathFromTab: file.pathFromTab,
    normalizeTab,
    review: reviewTab,
    hasReview: canReview,
  })
  const activeTab = tabState.activeTab
  const activeFileTab = tabState.activeFileTab
  const revertMessageID = createMemo(() => info()?.revert?.messageID)
  const timeline = createTimelineModel({
    sessionID: () => params.id,
    revertMessageID,
    // Long enough that a chat which is quick to read never shows its page empty first.
    patience: () => (signature() ? 150 : undefined),
  })
  const historyLoading = timeline.history.loading
  // The visit whose older messages could not be read. Nothing asks for them again until the connection returns, the
  // person scrolls, or the session is opened again: whatever waits for them would ask without end.
  const [historyFailed, setHistoryFailed] = createSignal<string>()
  const retryHistory = () => {
    if (!historyFailed()) return
    setHistoryFailed(undefined)
    onHistoryScroll()
  }
  const historyMore = () => historyFailed() !== sessionOwnership.key() && timeline.history.more()
  createEffect(
    on(
      () => servers.health[ServerConnection.key(serverSDK().server)]?.healthy,
      (healthy, before) => {
        if (!healthy || before !== false) return
        retryHistory()
        if (timeline.failed()) timeline.retry()
      },
    ),
  )
  const lastUserMessage = timeline.lastUserMessage
  const messages = timeline.messages
  const messagesReady = timeline.ready
  const sessionSync = () => {
    const broken = timeline.broken()
    if (broken) throw broken.error
    const failed = timeline.failed()
    if (failed && isCurrentSessionNotFoundError(failed.error, params.id)) throw failed.error
    return timeline.resource()
  }
  const userMessages = timeline.userMessages
  const visibleUserMessages = timeline.visibleUserMessages

  createEffect(() => {
    const tab = activeFileTab()
    if (!tab) return

    const path = file.pathFromTab(tab)
    if (path) void file.load(path)
  })

  createEffect(
    on(
      () => lastUserMessage()?.id,
      () => {
        const msg = lastUserMessage()
        if (!msg) return
        syncSessionModel(local, msg)
      },
    ),
  )

  createEffect(
    on(
      () => ({ dir: sdk().directory, id: params.id }),
      (next, prev) => {
        if (!prev) return
        if (next.dir === prev.dir && next.id === prev.id) return
        if (prev.id && !next.id) local.session.reset()
      },
      { defer: true },
    ),
  )

  const [store, setStore] = createStore({
    ...sessionViewState(),
    newSessionWorktree: "main",
    deferRender: false,
  })

  // Before the shared queue (features/followup), each page kept its queues under `followup.v1`. They move into the
  // shared queue once, and this store stays only for that (5.I.1).
  const [legacyFollowup, setLegacyFollowup, , legacyFollowupReady] = persisted(
    Persist.serverWorkspace(serverSDK().scope, sdk().directory, "followup", ["followup.v1"]),
    createStore<{
      items: Record<string, unknown[] | undefined>
      failed: Record<string, string | undefined>
      paused: Record<string, boolean | undefined>
    }>({
      items: {},
      failed: {},
      paused: {},
    }),
  )

  createComputed((prev) => {
    const key = sessionKey()
    if (key !== prev) setStore("deferRender", true)
    return key
  })

  // Computeds run inside pending route transitions. Schedule the release after
  // commit so its ownership is not invalidated by the still-current route.
  createEffect(
    on(sessionKey, () => {
      const owner = sessionOwnership.capture()
      requestAnimationFrame(() => {
        setTimeout(() => owner.run(() => setStore("deferRender", false)), 0)
      })
    }),
  )

  let reviewFrame: number | undefined
  let todoFrame: number | undefined
  let todoTimer: number | undefined
  let diffFrame: number | undefined
  let diffTimer: number | undefined

  createComputed((prev) => {
    const open = desktopReviewOpen()
    if (prev === undefined || prev === open) return open

    if (reviewFrame !== undefined) cancelAnimationFrame(reviewFrame)
    setUi("reviewSnap", true)
    reviewFrame = requestAnimationFrame(() => {
      reviewFrame = undefined
      setUi("reviewSnap", false)
    })
    return open
  }, desktopReviewOpen())

  const turnDiffs = createMemo(() => list(lastUserMessage()?.summary?.diffs))
  const nogit = createMemo(() => {
    const project = sync().project
    return !!project && project.vcs !== "git"
  })
  const changesOptions = createMemo<ChangeMode[]>(() => {
    const list: ChangeMode[] = []
    const project = sync().project
    const vcs = sync().data.vcs
    if (project?.vcs === "git") list.push("git")
    if (project?.vcs === "git" && vcs?.branch && vcs?.default_branch && vcs.branch !== vcs.default_branch) {
      list.push("branch")
    }
    list.push("turn")
    return list
  })
  const mobileChanges = createMemo(() => !isDesktop() && store.mobileTab === "changes")
  const wantsReview = createMemo(() =>
    hasSidePanel()
      ? desktopFileTreeOpen() || (desktopReviewOpen() && activeTab() === "review")
      : store.mobileTab === "changes",
  )
  const vcsMode = createMemo<VcsMode | undefined>(() => {
    if (store.changes === "git" || store.changes === "branch") return store.changes
  })
  const checkout = createMemo(() => vcsKey(sdk().directory, sync().data.vcs))
  // Observed: read through a resource, the answer would take the whole page out for an instant, and the chat lose its place.
  const vcsQuery = createObservedQuery(() => {
    const mode = vcsMode()
    const enabled = wantsReview() && sync().project?.vcs === "git"

    return {
      queryKey: [...checkout(), mode] as const,
      enabled,
      // A change put back from a notice while another page is open marks this out of date, to be read on return.
      refetchOnMount: true,
      queryFn: mode ? () => readVcsChanges(() => sdk().client.vcs.diff({ mode }), language.t) : skipToken,
    }
  })
  const refreshVcs = debounce(() => void queryClient.invalidateQueries({ queryKey: checkout() }), 100)
  const reviewDiffs = () => {
    if (store.changes === "git" || store.changes === "branch") return vcsQuery().data?.files ?? []
    return turnDiffs()
  }
  const reviewProblem = () => (vcsMode() ? vcsQuery().data?.problem : undefined)
  const reviewCount = () => reviewDiffs().length
  const hasReview = () => reviewCount() > 0
  const reviewReady = () => {
    if (store.changes === "git" || store.changes === "branch") return !vcsQuery().isPending
    return true
  }

  createEffect(() =>
    setPanelFacts(
      "listed",
      signature() && store.changes !== "git" && reviewReady() && !reviewProblem() ? reviewCount() : undefined,
    ),
  )
  onCleanup(() => setPanelFacts("listed", undefined))

  // The commit goes to the branch that is checked out, which its button, dialog and notice name.
  const target = (from = sync()) => commitTarget(from.data.vcs?.branch)
  // Only for the git working-tree view, with actual changes.
  const canCommit = () => reviewCount() > 0 && sync().project?.vcs === "git" && vcsMode() === "git"

  const commitDefaultMessage = () => {
    const diffs = reviewDiffs()
    const name = diffs[0]?.file
    if (diffs.length === 1 && name) return `Update ${name.split("/").pop() || name}`
    return `Update ${diffs.length} files`
  }

  const commitMutation = useMutation(() => ({
    mutationFn: async (input: {
      client: ReturnType<typeof sdk>["client"]
      from: ReturnType<typeof sync>
      message: string
    }) => {
      const res = await input.client.vcs.commit({ message: input.message })
      if (res.error) throw res.error
      return res.data
    },
    onSuccess: (data, input) => {
      refreshVcs()
      if (!data?.committed) {
        showToast({
          variant: "default",
          title: "Nothing to commit",
          description: "The working tree is already clean.",
        })
        return
      }
      const sha = data.sha ? data.sha.slice(0, 7) : undefined
      if (data.leftOut?.length) {
        showToast({
          variant: "default",
          title: "Some changes were not committed",
          description: leftOutText(data.leftOut),
        })
        return
      }
      showToast({
        variant: "success",
        title: `Committed${target(input.from)}`,
        // The board's toast is the title alone; its dialog has said how to undo a commit.
        description: signature()
          ? undefined
          : sha
            ? `Commit ${sha} created. Reversible with git reset --soft HEAD~1.`
            : "Changes committed to the current branch.",
      })
    },
    onError: (error) => {
      showToast({
        variant: "error",
        title: "Commit failed",
        description: formatServerError(error, language.t, "Could not commit the working tree."),
      })
    },
  }))

  const openCommitDialog = () => {
    if (!canCommit() || commitMutation.isPending) return
    // Another repository can be behind the dialog by the time it is answered.
    const client = sdk().client
    const from = sync()
    dialog.show(() => (
      <CommitDialog
        label={`Commit${target(from)}`}
        defaultMessage={commitDefaultMessage()}
        onConfirm={(message) => commitMutation.mutate({ client, from, message })}
        check={(message) => checkCommitMessage(message, (input) => client.memory.posting.check(input))}
      />
    ))
  }

  const commitAction = () => {
    if (!canCommit()) return null
    return (
      <Button
        class="session-review-commit-main"
        size="small"
        variant="ghost"
        disabled={commitMutation.isPending}
        onClick={openCommitDialog}
      >
        <span class="max-w-56 truncate">{commitMutation.isPending ? "Committing…" : `Commit${target()}`}</span>
      </Button>
    )
  }

  const newSessionWorktree = createMemo(() => {
    if (store.newSessionWorktree !== "main") return store.newSessionWorktree
    const project = sync().project
    if (project && sdk().directory !== project.worktree) return sdk().directory
    return "main"
  })

  const setActiveMessage = (message: UserMessage | undefined) => {
    messageMark = scrollMark
    setStore("messageId", message?.id)
  }

  const anchor = (id: string) => `message-${id}`

  const cursor = () => (scroller ? messageAtCursor(scroller) : undefined) ?? store.messageId

  function navigateMessageByOffset(offset: number) {
    const msgs = visibleUserMessages()
    if (msgs.length === 0) return

    const current = store.messageId && messageMark === scrollMark ? store.messageId : cursor()
    const base = current ? msgs.findIndex((m) => m.id === current) : msgs.length
    const currentIndex = base === -1 ? msgs.length : base
    const targetIndex = currentIndex + offset
    if (targetIndex < 0 || targetIndex > msgs.length) return

    if (targetIndex === msgs.length) {
      resumeScroll()
      return
    }

    autoScroll.pause()
    scrollToMessage(msgs[targetIndex], "auto")
  }

  function upsert(next: Project) {
    const list = serverSync().data.project
    sync().set("project", next.id)
    const idx = list.findIndex((item) => item.id === next.id)
    if (idx >= 0) {
      serverSync().set(
        "project",
        list.map((item, i) => (i === idx ? { ...item, ...next } : item)),
      )
      return
    }
    const at = list.findIndex((item) => item.id > next.id)
    if (at >= 0) {
      serverSync().set("project", [...list.slice(0, at), next, ...list.slice(at)])
      return
    }
    serverSync().set("project", [...list, next])
  }

  const gitMutation = useMutation(() => ({
    mutationFn: () => sdk().client.project.initGit(),
    onSuccess: (x) => {
      if (!x.data) return
      upsert(x.data)
    },
    onError: (err) => {
      showToast({
        variant: "error",
        title: language.t("common.requestFailed"),
        description: formatServerError(err, language.t),
      })
    },
  }))

  function initGit() {
    if (gitMutation.isPending) return
    gitMutation.mutate()
  }

  let inputRef!: HTMLDivElement
  let promptDock: HTMLDivElement | undefined
  let dockHeight = 0
  let scroller: HTMLDivElement | undefined
  // The chat may arrive after its page, and each session has its own.
  const [content, setContent] = createSignal<HTMLDivElement>()
  let revealMessage = (_id: string) => {}
  let scrollToEnd = () => {}
  let scrollMark = 0
  let messageMark = 0

  const scrollGestureWindowMs = 250

  const markScrollGesture = (target?: EventTarget | null) => {
    const root = scroller
    if (!root) return

    const el = target instanceof Element ? target : undefined
    const nested = el?.closest("[data-scrollable]")
    if (nested && nested !== root) return

    // Once per gesture, not for each of its events.
    if (!hasScrollGesture()) retryHistory()
    setUi("scrollGesture", Date.now())
  }

  const hasScrollGesture = () => Date.now() - ui.scrollGesture < scrollGestureWindowMs

  createEffect(
    on(
      () => {
        const id = params.id
        return [
          sdk().directory,
          id,
          id ? (sync().data.session_status[id]?.type ?? "idle") : "idle",
          id ? composer.blocked() : false,
        ] as const
      },
      ([dir, id, status, blocked]) => {
        if (todoFrame !== undefined) cancelAnimationFrame(todoFrame)
        if (todoTimer !== undefined) window.clearTimeout(todoTimer)
        todoFrame = undefined
        todoTimer = undefined
        if (!id) return
        if (status === "idle" && !blocked) return
        const cached = untrack(() => sync().data.todo[id] !== undefined)

        todoFrame = requestAnimationFrame(() => {
          todoFrame = undefined
          todoTimer = window.setTimeout(() => {
            todoTimer = undefined
            if (sdk().directory !== dir || params.id !== id) return
            untrack(() => {
              void sync().session.todo(id, cached ? { force: true } : undefined)
            })
          }, 0)
        })
      },
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => visibleUserMessages().at(-1)?.id,
      (lastId, prevLastId) => {
        if (lastId && prevLastId && lastId > prevLastId) {
          setStore("messageId", undefined)
        }
      },
      { defer: true },
    ),
  )

  createEffect(
    on(
      sessionKey,
      () => {
        setStore(sessionViewState())
        setUi("pendingMessage", undefined)
      },
      { defer: true },
    ),
  )

  const stopVcs = sdk().event.listen((evt) => {
    if (evt.details.type !== "file.watcher.updated") return
    const props =
      typeof evt.details.properties === "object" && evt.details.properties
        ? (evt.details.properties as Record<string, unknown>)
        : undefined
    const file = typeof props?.file === "string" ? props.file : undefined
    if (!file || file.startsWith(".git/")) return
    refreshVcs()
  })
  onCleanup(stopVcs)

  onMount(() => {
    const refreshSavedFile = (event: Event) => {
      if (!workspaceFileSavedMatchesDirectory(event, sdk().directory)) return
      refreshVcs()
    }
    globalThis.window?.addEventListener(WORKSPACE_FILE_SAVED_EVENT, refreshSavedFile)
    onCleanup(() => globalThis.window?.removeEventListener(WORKSPACE_FILE_SAVED_EVENT, refreshSavedFile))
  })

  createEffect(
    on(
      () => sdk().directory,
      (dir) => {
        if (!dir) return
        setStore("newSessionWorktree", "main")
      },
      { defer: true },
    ),
  )

  const selectionPreview = (path: string, selection: FileSelection) => {
    const content = file.get(path)?.content?.content
    if (!content) return undefined
    return previewSelectedLines(content, { start: selection.startLine, end: selection.endLine })
  }

  const addCommentToContext = (input: {
    file: string
    selection: SelectedLineRange
    comment: string
    preview?: string
    origin?: "review" | "file"
  }) => {
    const selection = selectionFromLines(input.selection)
    const preview = input.preview ?? selectionPreview(input.file, selection)
    const saved = comments.add({
      file: input.file,
      selection: input.selection,
      comment: input.comment,
    })
    prompt.context.add({
      type: "file",
      path: input.file,
      selection,
      comment: input.comment,
      commentID: saved.id,
      commentOrigin: input.origin,
      preview,
    })
  }

  const updateCommentInContext = (input: {
    id: string
    file: string
    selection: SelectedLineRange
    comment: string
    preview?: string
  }) => {
    comments.update(input.file, input.id, input.comment)
    prompt.context.updateComment(input.file, input.id, {
      comment: input.comment,
      ...(input.preview ? { preview: input.preview } : {}),
    })
  }

  const removeCommentFromContext = (input: { id: string; file: string }) => {
    comments.remove(input.file, input.id)
    prompt.context.removeComment(input.file, input.id)
  }

  const reviewCommentActions = createMemo(() => ({
    moreLabel: language.t("common.moreOptions"),
    editLabel: language.t("common.edit"),
    deleteLabel: language.t("common.delete"),
    saveLabel: language.t(signature() ? "ui.lineComment.submit" : "common.save"),
  }))

  const isEditableTarget = (target: EventTarget | null | undefined) => {
    if (!(target instanceof HTMLElement)) return false
    // The code editor types through an edit context: its field is a plain element with this role.
    return (
      /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName) ||
      target.isContentEditable ||
      target.closest('[role="textbox"]') !== null ||
      // The redesign's row of a step in the chat.
      target.matches('[data-slot="collapsible-trigger"][role="button"]')
    )
  }

  const deepActiveElement = () => {
    let current: Element | null = document.activeElement
    while (current instanceof HTMLElement && current.shadowRoot?.activeElement) {
      current = current.shadowRoot.activeElement
    }
    return current instanceof HTMLElement ? current : undefined
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    // A key another handler took (the Changes panel's < > [ ]) is spent, and the
    // Changes panel keeps typed keys to itself rather than sending them to the composer.
    if (event.defaultPrevented) return
    const path = event.composedPath()
    const target = path.find((item): item is HTMLElement => item instanceof HTMLElement)
    const activeElement = deepActiveElement()
    if ([target, activeElement].some((item) => item?.closest("#review-panel"))) return

    const protectedTarget = path.some(
      (item) => item instanceof HTMLElement && item.closest("[data-prevent-autofocus]") !== null,
    )
    if (protectedTarget || isEditableTarget(target)) return

    if (activeElement) {
      const isProtected = activeElement.closest("[data-prevent-autofocus]")
      const isInput = isEditableTarget(activeElement)
      if (isProtected || isInput) return
    }
    if (dialog.active) return

    if (activeElement === inputRef) {
      if (event.key === "Escape") inputRef?.blur()
      return
    }

    // Prefer the open terminal over the composer when it can take focus, unless an agent's program runs there
    if (view().terminal.opened()) {
      const id = typingTerminal(terminal.all(), terminal.active())
      if (id && shouldFocusTerminalOnKeyDown(event) && focusTerminalById(id)) return
    }

    const key = scrollKey(event)
    if (key) {
      if (!scroller || !isScrollKeyTarget(target ?? null, key)) return
      if (scrollKeyOwner(scroller, target ?? null, key) !== scroller) return
      markScrollGesture(scroller)
      return
    }

    if (event.key.length === 1 && event.key !== "Unidentified" && !(event.ctrlKey || event.metaKey)) {
      if ((composer.blocked() && !signature()) || isChildSession()) return
      inputRef?.focus()
    }
  }

  createEffect(() => {
    if (!sync().project) return
    const list = changesOptions()
    if (list.includes(store.changes)) return
    const next = list[0]
    if (!next) return
    setStore("changes", next)
  })

  createEffect(
    on(
      () => sync().data.session_status[params.id ?? ""]?.type,
      (next, prev) => {
        if (next !== "idle" || prev === undefined || prev === "idle") return
        refreshVcs()
      },
      { defer: true },
    ),
  )

  const fileTreeTab = () => layout.fileTree.tab()
  const setFileTreeTab = (value: "changes" | "all") => layout.fileTree.setTab(value)

  const [tree, setTree] = createStore({
    reviewScroll: undefined as HTMLDivElement | undefined,
    pendingDiff: undefined as string | undefined,
    activeDiff: undefined as string | undefined,
    // The chat's Edited files card, waiting for the changes to be read: the file it named, if any.
    asked: undefined as { file?: string; tried?: boolean } | undefined,
  })

  createEffect(
    on(
      sessionKey,
      () => {
        setTree({
          reviewScroll: undefined,
          pendingDiff: undefined,
          activeDiff: undefined,
          asked: undefined,
        })
      },
      { defer: true },
    ),
  )

  const showAllFiles = () => {
    if (fileTreeTab() !== "changes") return
    setFileTreeTab("all")
  }

  const focusInput = () => {
    if (isChildSession()) return
    inputRef?.focus()
  }

  useComposerCommands()
  useSessionCommands({
    navigateMessageByOffset,
    setActiveMessage,
    focusInput,
    review: reviewTab,
  })

  const openReviewFile = createOpenReviewFile({
    showAllFiles,
    tabForPath: file.tab,
    // The button that opened the file goes with the reader; the keyboard goes on in the file.
    openTab: (tab) =>
      signature()
        ? handFocus(() => void tabs().open(tab), ['#review-panel [role="tabpanel"] [role="region"]'])
        : void tabs().open(tab),
    setActive: tabs().setActive,
    loadFile: file.load,
  })

  const changesLabel = (option: ChangeMode) => {
    if (option === "git") return language.t("ui.sessionReview.title.git")
    if (option === "branch") return language.t("ui.sessionReview.title.branch")
    return language.t("ui.sessionReview.title.lastTurn")
  }

  const changesTitle = () => {
    if (!canReview()) {
      return null
    }

    return (
      <div class="flex min-w-0 max-w-full flex-wrap items-center gap-1">
        <Select
          options={changesOptions()}
          current={store.changes}
          label={changesLabel}
          onSelect={(option) => option && setStore("changes", option)}
          variant="ghost"
          size="small"
          valueClass="text-14-medium"
        />
        {commitAction()}
      </div>
    )
  }

  // The Changes list's footer: what the list compares, and the commit action.
  const reviewFooterV2 = () => {
    if (!hasReview()) return null
    const note = () => {
      if (store.changes === "git") return language.t("ui.sessionReviewV2.note.git")
      if (store.changes === "branch")
        return language.t("ui.sessionReviewV2.note.branch", { branch: sync().data.vcs?.default_branch ?? "" })
      return language.t("ui.sessionReviewV2.note.turn")
    }
    return (
      <>
        <span>{note()}</span>
        {commitAction()}
      </>
    )
  }

  const empty = (text: string) => (
    <div class="h-full pb-64 -mt-4 flex flex-col items-center justify-center text-center gap-6">
      <div class="text-14-regular text-text-weak max-w-56">{text}</div>
    </div>
  )

  const createGit = (input: { emptyClass: string }) => (
    <div class={input.emptyClass}>
      <div class="flex flex-col gap-3">
        <div class="text-14-medium text-text-strong">{language.t("session.review.noVcs.createGit.title")}</div>
        <div class="text-14-regular text-text-base max-w-md" style={{ "line-height": "var(--line-height-normal)" }}>
          {language.t("session.review.noVcs.createGit.description")}
        </div>
      </div>
      <Button size="large" disabled={gitMutation.isPending} onClick={initGit}>
        {gitMutation.isPending
          ? language.t("session.review.noVcs.createGit.actionLoading")
          : language.t("session.review.noVcs.createGit.action")}
      </Button>
    </div>
  )

  const reviewEmptyText = createMemo(() => {
    if (store.changes === "git") return language.t("session.review.noUncommittedChanges")
    if (store.changes === "branch") return language.t("session.review.noBranchChanges")
    return language.t("session.review.noChanges")
  })

  const reviewEmpty = (input: { loadingClass: string; emptyClass: string }) => {
    if (store.changes === "git" || store.changes === "branch") {
      if (!reviewReady()) return <div class={input.loadingClass}>{language.t("session.review.loadingChanges")}</div>
      const problem = reviewProblem()
      if (problem)
        return (
          <div class={input.emptyClass}>
            <div class="text-14-medium text-text-strong">{language.t("ui.sessionReviewV2.empty.problem.title")}</div>
            <div class="text-14-regular text-text-weak max-w-md break-words select-text">{problem}</div>
          </div>
        )
      return empty(reviewEmptyText())
    }

    if (store.changes === "turn") {
      if (nogit()) return createGit(input)
      return empty(reviewEmptyText())
    }

    return (
      <div class={input.emptyClass}>
        <div class="text-14-regular text-text-weak max-w-56">{reviewEmptyText()}</div>
      </div>
    )
  }

  // Changes that are read now take the button's place, and the keyboard goes on in them.
  const retryChanges = () =>
    void vcsQuery()
      .refetch()
      .then((read) => {
        if (read.data && !read.data.problem) setTree("asked", {})
      })

  const reviewEmptyV2 = () => {
    // The list styles its empty slot; the loading text needs no classes of its own.
    if ((store.changes === "git" || store.changes === "branch") && !reviewReady()) {
      return language.t("session.review.loadingChanges")
    }
    if (store.changes === "turn" && nogit()) {
      if (signature()) return <GitOffer pending={gitMutation.isPending} onCreate={initGit} />
      return <SessionReviewEmptyNoGitV2 pending={gitMutation.isPending} onInitGit={initGit} />
    }
    // A folder that Vector did not read says so before anything about a plan.
    const problem = reviewProblem()
    if (problem)
      return (
        <SessionReviewEmptyChangesV2
          problem={problem}
          action={
            <Show when={signature()}>
              <VxsButton kind="secondary" size={24} aria-busy={vcsQuery().isFetching} onClick={retryChanges}>
                {language.t("vxs.review.tryAgain")}
              </VxsButton>
            </Show>
          }
        />
      )
    return (
      <PlanChanges sessionID={params.id}>
        <SessionReviewEmptyChangesV2 />
      </PlanChanges>
    )
  }

  const reviewContent = (input: {
    diffStyle: DiffStyle
    onDiffStyleChange?: (style: DiffStyle) => void
    classes?: SessionReviewTabProps["classes"]
    loadingClass: string
    emptyClass: string
  }) => (
    <Show when={!store.deferRender}>
      <SessionReviewTab
        title={changesTitle()}
        empty={reviewEmpty(input)}
        diffs={reviewDiffs}
        view={view}
        diffStyle={input.diffStyle}
        onDiffStyleChange={input.onDiffStyleChange}
        onScrollRef={(el) => setTree("reviewScroll", el)}
        focusedFile={tree.activeDiff}
        onLineComment={(comment) => addCommentToContext({ ...comment, origin: "review" })}
        onLineCommentUpdate={updateCommentInContext}
        onLineCommentDelete={removeCommentFromContext}
        lineCommentActions={reviewCommentActions()}
        commentMentions={{
          items: file.searchFilesAndDirectories,
        }}
        comments={comments.all()}
        focusedComment={comments.focus()}
        onFocusedCommentChange={comments.setFocus}
        onViewFile={openReviewFile}
        classes={input.classes}
      />
    </Show>
  )

  const reviewBlocks = createReviewBlockActions({
    source: () => store.changes,
    sessionID: () => params.id,
    messageID: () => lastUserMessage()?.id,
    composer: () => !isChildSession(),
    focusComposer: focusInput,
    refresh: () => queryClient.invalidateQueries({ queryKey: checkout() }),
  })

  const reviewV2State = createReviewPanelV2State()
  // Session tabs share this route instance; the list's filter, expanded rows, scroll
  // and last-read file belong to the session they were set in.
  createEffect(on(sessionKey, () => reviewV2State.reset(), { defer: true }))

  // Getters defer reactive reads to the consuming scope. Eager reads here ran inside
  // the side panel's Show children and remounted the whole review panel on unrelated
  // updates such as session switches.
  const commentMode = (path: string) => {
    if (reviewDiffs().some((diff) => diff.file === path)) return
    if (store.changes !== "git" && changesOptions().includes("git")) return "git" as const
    if (store.changes !== "turn" && turnDiffs().some((diff) => diff.file === path)) return "turn" as const
  }
  const reviewPanelV2Props = () => ({
    get mode() {
      return store.changes
    },
    get modes() {
      return changesOptions()
    },
    onModeChange: (mode: ChangeMode) => setStore("changes", mode),
    get empty() {
      return reviewEmptyV2()
    },
    get unread() {
      return !!reviewProblem()
    },
    get footer() {
      return reviewFooterV2()
    },
    diffs: reviewDiffs,
    // A list still being read again may not have the file that "Open diff" was pressed on.
    diffsReady: () => reviewReady() && !(signature() && vcsQuery().isFetching),
    get activeFile() {
      return tree.activeDiff
    },
    onSelectFile: focusReviewDiff,
    onCloseFile: () => setTree({ activeDiff: undefined, pendingDiff: undefined }),
    onOpenFile: openReviewFile,
    get diffStyle() {
      return layout.review.diffStyle()
    },
    onDiffStyleChange: layout.review.setDiffStyle,
    state: reviewV2State,
    get blocks() {
      return reviewBlocks()
    },
    onLineComment: (comment: SessionReviewLineComment) => addCommentToContext({ ...comment, origin: "review" }),
    onLineCommentUpdate: updateCommentInContext,
    onLineCommentDelete: removeCommentFromContext,
    get lineCommentActions() {
      return reviewCommentActions()
    },
    get comments() {
      return comments.all()
    },
    get focusedComment() {
      return comments.focus()
    },
    onFocusedCommentChange: (focus: { file: string; id: string } | null) => {
      // The preview clears the focus once it has opened the comment; persist the
      // focused file as the active selection so the preview stays on it. Skip
      // files outside the current diff set (their focus is cleared unhandled).
      if (!focus) {
        const current = comments.focus()
        // Its file is not in the list on show, but in the working tree or the last turn: show the comment there.
        const mode = current && signature() && commentMode(current.file)
        if (mode) return setStore("changes", mode)
        if (current && reviewDiffs().some((diff) => diff.file === current.file)) focusReviewDiff(current.file)
      }
      comments.setFocus(focus)
    },
  })

  const reviewPanelV2 = () => (
    <div class="flex flex-col h-full overflow-hidden bg-background-stronger contain-strict">
      {/* The route remounts per session; defer the diff render off the switch critical path
          like the legacy review tab does. */}
      <Show when={!store.deferRender}>
        <ReviewPanelV2 {...reviewPanelV2Props()} />
      </Show>
    </div>
  )

  const reviewPanel = () => (
    <div
      classList={{
        "flex flex-col h-full overflow-hidden contain-strict": true,
        "bg-v2-background-bg-base": settings.general.newLayoutDesigns(),
        "bg-background-stronger": !settings.general.newLayoutDesigns(),
      }}
    >
      <div class="relative pt-2 flex-1 min-h-0 overflow-hidden">
        {reviewContent({
          diffStyle: layout.review.diffStyle(),
          onDiffStyleChange: layout.review.setDiffStyle,
          loadingClass: "px-6 py-4 text-text-weak",
          emptyClass: "h-full pb-64 -mt-4 flex flex-col items-center justify-center text-center gap-6",
        })}
      </div>
    </div>
  )

  createEffect(
    on(
      activeFileTab,
      (active) => {
        if (!active) return
        if (fileTreeTab() !== "changes") return
        showAllFiles()
      },
      { defer: true },
    ),
  )

  const reviewDiffId = (path: string) => {
    const sum = checksum(path)
    if (!sum) return
    return `session-review-diff-${sum}`
  }

  const reviewDiffTop = (path: string) => {
    const root = tree.reviewScroll
    if (!root) return

    const id = reviewDiffId(path)
    if (!id) return

    const el = document.getElementById(id)
    if (!(el instanceof HTMLElement)) return
    if (!root.contains(el)) return

    const a = el.getBoundingClientRect()
    const b = root.getBoundingClientRect()
    return a.top - b.top + root.scrollTop
  }

  const scrollToReviewDiff = (path: string) => {
    const root = tree.reviewScroll
    if (!root) return false

    const top = reviewDiffTop(path)
    if (top === undefined) return false

    view().setScroll("review", { x: root.scrollLeft, y: top })
    root.scrollTo({ top, behavior: "auto" })
    return true
  }

  // Counts the files and lists asked for in Changes, so that a read which ends late does not undo a newer choice.
  let reviewPick = 0
  // What was pressed in the chat's card. The list takes the focus from it once it is read.
  let reviewAsker: Element | undefined
  const focusReviewDiff = (path: string) => {
    reviewPick += 1
    openReviewPanel()
    view().review.openPath(path)
    setTree({ activeDiff: path, pendingDiff: path })
  }

  // "Review" and "Open diff" on the chat's Edited files card. Changes comes up whichever pane is on show; a file opens
  // in the reader, with its row open in the list behind it.
  const reviewFromChat = (path?: string) => {
    if (!signature()) return openReviewPanel()
    if (surface() === "chat") return askCopies(sessionKey(), { do: "pane", pane: "review", file: path })
    const pressed = document.activeElement
    reviewAsker = pressed?.closest('[data-component="vxs-edited-card"]') ? pressed : undefined
    const shown = desktopReviewOpen()
    openReviewPanel()
    tabs().setActive("review")
    if (path) {
      reviewV2State.setExpanded(path, true)
      focusReviewDiff(path)
    }
    if (!path) {
      reviewPick += 1
      setTree({ activeDiff: undefined, pendingDiff: undefined })
    }
    if (!path && !shown) return
    if (!path || !vcsMode() || reviewDiffs().some((diff) => diff.file === path)) return setTree("asked", { file: path })
    // Edited a moment ago: the list is read again before it is asked for the file.
    const key = sessionKey()
    const pick = reviewPick
    void queryClient.invalidateQueries({ queryKey: checkout() }).then(() => {
      if (sessionKey() === key && reviewPick === pick && tabs().active() === "review") setTree("asked", { file: path })
    })
  }

  // The chat card has no side panel: the window it floats in opens the file.
  createEffect(() => {
    const key = sessionKey()
    if (!signature() || surface()) return
    onCleanup(
      onCopyAsks(key, (act) => {
        if (act.do === "pane" && act.pane === "review" && browserRuns(key)) reviewFromChat(act.file)
      }),
    )
  })

  createEffect(() => {
    const asked = tree.asked
    if (!asked) return
    // The pane was closed or left before its changes were read.
    if (!desktopReviewOpen() || activeTab() !== "review") return setTree("asked", undefined)
    // A list read before is out of date until it has been read again.
    if (!reviewReady() || (vcsMode() && vcsQuery().isFetching)) return
    const file = asked.file
    const listed = (diffs: { file?: string }[]) => diffs.some((diff) => diff.file === file)
    if (file && !listed(reviewDiffs())) {
      // An earlier turn's file is not in the last turn's changes, but may still be uncommitted.
      if (!vcsMode() && !asked.tried && changesOptions().includes("git")) {
        setTree("asked", { file, tried: true })
        return setStore("changes", "git")
      }
      // A file that is committed by now is still in the last turn's changes.
      if (asked.tried || listed(turnDiffs())) setStore("changes", "turn")
    }
    setTree("asked", undefined)
    // Again: the panel lets go of a file that its list did not hold.
    if (file && listed(reviewDiffs())) focusReviewDiff(file)
    requestAnimationFrame(() => {
      const panel = document.getElementById("review-panel")
      if (file) panel?.querySelector('[data-slot="session-review-v2-diff-scroll"]')?.scrollTo({ top: 0 })
      // Not from someone who went on meanwhile, to the message box or to the card's next button.
      const active = document.activeElement
      if (active && active !== document.body && active !== reviewAsker && !active.closest("#review-panel")) return
      const target = [
        '[data-slot="session-review-v2-back"]',
        '[data-slot="session-review-v2-file-row"][data-opened]',
        '[data-slot="session-review-v2-file-row"]',
        '[data-vxs-part="panel-tabs"] [role="tab"][aria-selected="true"]',
      ].flatMap((selector) => panel?.querySelector<HTMLElement>(selector) ?? [])[0]
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: "nearest" })
    })
  })

  createEffect(() => {
    const pending = tree.pendingDiff
    if (!pending) return
    if (!tree.reviewScroll) return
    if (!reviewReady()) return

    const attempt = (count: number) => {
      if (tree.pendingDiff !== pending) return
      if (count > 60) {
        setTree("pendingDiff", undefined)
        return
      }

      const root = tree.reviewScroll
      if (!root) {
        requestAnimationFrame(() => attempt(count + 1))
        return
      }

      if (!scrollToReviewDiff(pending)) {
        requestAnimationFrame(() => attempt(count + 1))
        return
      }

      const top = reviewDiffTop(pending)
      if (top === undefined) {
        requestAnimationFrame(() => attempt(count + 1))
        return
      }

      if (Math.abs(root.scrollTop - top) <= 1) {
        setTree("pendingDiff", undefined)
        return
      }

      requestAnimationFrame(() => attempt(count + 1))
    }

    requestAnimationFrame(() => attempt(0))
  })

  createEffect(() => {
    const id = params.id
    if (!id) return

    if (!wantsReview()) return
    if (sync().data.session_diff[id] !== undefined) return
    if (sync().status === "loading") return

    void sync().session.diff(id)
  })

  createEffect(
    on(
      () => [sessionKey(), wantsReview()] as const,
      ([key, wants]) => {
        if (diffFrame !== undefined) cancelAnimationFrame(diffFrame)
        if (diffTimer !== undefined) window.clearTimeout(diffTimer)
        diffFrame = undefined
        diffTimer = undefined
        if (!wants) return

        const id = params.id
        if (!id) return
        if (!untrack(() => sync().data.session_diff[id] !== undefined)) return

        diffFrame = requestAnimationFrame(() => {
          diffFrame = undefined
          diffTimer = window.setTimeout(() => {
            diffTimer = undefined
            if (sessionKey() !== key) return
            void sync().session.diff(id, { force: true })
          }, 0)
        })
      },
      { defer: true },
    ),
  )

  let treeDir: string | undefined
  createEffect(() => {
    const dir = sdk().directory
    if (!hasSidePanel()) return
    if (!layout.fileTree.opened()) return
    if (sync().status === "loading") return

    fileTreeTab()
    const refresh = treeDir !== dir
    treeDir = dir
    void (refresh ? file.tree.refresh("") : file.tree.list(""))
  })

  createEffect(
    on(
      () => sdk().directory,
      () => {
        const tab = activeFileTab()
        if (!tab) return
        const path = file.pathFromTab(tab)
        if (!path) return
        void file.load(path, { force: true })
      },
      { defer: true },
    ),
  )

  const autoScroll = createAutoScroll({
    working: () => true,
    overflowAnchor: "none",
  })
  createEffect(
    on(
      () => params.id,
      (id, previous) => {
        if (!id || !previous || id === previous) return
        if (location.hash || store.messageId || ui.pendingMessage) return
        autoScroll.resume()
      },
    ),
  )

  let scrollStateFrame: number | undefined
  let scrollStateTarget: HTMLDivElement | undefined
  let fillFrame: number | undefined

  const jumpThreshold = (el: HTMLDivElement) => Math.max(400, el.clientHeight)

  const updateScrollState = (el: HTMLDivElement) => {
    const max = el.scrollHeight - el.clientHeight
    const distance = max - el.scrollTop
    const overflow = max > 1
    const bottom = !overflow || distance <= 2
    const jump = overflow && distance > jumpThreshold(el)

    if (ui.scroll.overflow === overflow && ui.scroll.bottom === bottom && ui.scroll.jump === jump) return
    setUi("scroll", { overflow, bottom, jump })
  }

  const scheduleScrollState = (el: HTMLDivElement) => {
    scrollStateTarget = el
    if (scrollStateFrame !== undefined) return

    scrollStateFrame = requestAnimationFrame(() => {
      scrollStateFrame = undefined

      const target = scrollStateTarget
      scrollStateTarget = undefined
      if (!target) return

      updateScrollState(target)
    })
  }

  const resumeScroll = () => {
    setStore("messageId", undefined)
    autoScroll.resume()
    scrollToEnd()
    clearMessageHash()

    const el = scroller
    if (el) scheduleScrollState(el)
  }

  // When the user returns to the bottom, treat the active message as "latest".
  createEffect(
    on(
      autoScroll.userScrolled,
      (scrolled) => {
        if (scrolled) return
        setStore("messageId", undefined)
        clearMessageHash()
      },
      { defer: true },
    ),
  )

  let fill = (_measured = false) => {}

  const setScrollRef = (el: HTMLDivElement | undefined) => {
    scroller = el
    autoScroll.scrollRef(el)
    if (!el) return
    scheduleScrollState(el)
    fill()
  }

  const markUserScroll = () => {
    scrollMark += 1
  }

  createResizeObserver(content, () => {
    const el = scroller
    if (el) scheduleScrollState(el)
    fill()
  })

  let captureHistoryAnchor = () => {}
  let restoreHistoryAnchor = (_done: boolean) => {}
  const historyRequests = new Set<string>()
  let historyContinuationFrame: number | undefined
  const loadOlder = async () => {
    const owner = sessionOwnership.capture()
    if (historyFailed() === owner.key || historyLoading() || historyRequests.has(owner.key)) return
    historyRequests.add(owner.key)
    const before = timeline.messages().length
    await timeline.history
      .loadOlder({
        before: () => owner.run(captureHistoryAnchor),
        after: (done) => owner.run(() => restoreHistoryAnchor(done)),
      })
      .catch(() => setHistoryFailed(owner.key))
      .finally(() => historyRequests.delete(owner.key))
    if (!owner.current() || timeline.messages().length <= before) return
    if (!autoScroll.userScrolled() || !scroller || scroller.scrollTop >= 200 || !historyMore()) return
    if (historyContinuationFrame !== undefined) cancelAnimationFrame(historyContinuationFrame)
    historyContinuationFrame = requestAnimationFrame(() => {
      historyContinuationFrame = undefined
      owner.run(onHistoryScroll)
    })
  }
  const onHistoryScroll = () => {
    // The scrollbar marks no gesture: leaving the top is what lets coming back to it ask again. With a message link in
    // the address the page scrolls by itself, which is not the person asking.
    if (scroller && scroller.scrollTop >= 200 && autoScroll.userScrolled() && !location.hash)
      setHistoryFailed(undefined)
    if (
      historyRequests.has(sessionOwnership.key()) ||
      historyLoading() ||
      !autoScroll.userScrolled() ||
      !scroller ||
      scroller.scrollTop >= 200
    )
      return
    void loadOlder()
  }

  onCleanup(() => {
    if (historyContinuationFrame !== undefined) cancelAnimationFrame(historyContinuationFrame)
  })

  fill = (measured = false) => {
    if (fillFrame !== undefined) return

    fillFrame = requestAnimationFrame(() => {
      fillFrame = undefined

      if (!params.id || !messagesReady()) return
      if (autoScroll.userScrolled() || historyLoading()) return

      const el = scroller
      if (!el) return
      if (el.scrollHeight > el.clientHeight + 1) return
      if (!historyMore()) return
      // A new row has its guessed height until the end of this frame: a long answer is only seen to fill the chat in the
      // next one.
      if (signature() && !measured) return fill(true)

      void loadOlder()
    })
  }

  createEffect(
    on(
      () =>
        [
          params.id,
          messagesReady(),
          historyMore(),
          historyLoading(),
          autoScroll.userScrolled(),
          visibleUserMessages().length,
        ] as const,
      ([id, ready, more, loading, scrolled]) => {
        if (!id || !ready || loading || scrolled) return
        if (!more) return
        fill()
      },
      { defer: true },
    ),
  )

  const draft = (id: string) =>
    extractPromptFromParts(sync().data.part[id] ?? [], {
      directory: sdk().directory,
      attachmentName: language.t("common.attachment"),
    })

  const back = (id: string) =>
    takenBack(sync().data.part[id] ?? [], {
      directory: sdk().directory,
      attachmentName: language.t("common.attachment"),
    })

  const line = (id: string) => {
    const text = draft(id)
      .map((part) => (part.type === "image" ? `[image:${part.filename}]` : part.content))
      .join("")
      .replace(/\s+/g, " ")
      .trim()
    if (text) return text
    // A command that ran in the terminal has no words of its own: the row says the command.
    const ran = params.id && ranCommand(id, sync().data.message[params.id] ?? [], sync().data.part)
    if (ran) return ran.replace(/\s+/g, " ").trim()
    return `[${language.t("common.attachment")}]`
  }

  const fail = (err: unknown) => {
    // A queued computer mention refused at dispatch stays queued; [Set up] opens onboarding without touching it.
    if (err instanceof ComputerSendGate.Refusal) {
      const computer = platform.computer
      showComputerRefusal(
        err,
        language.t,
        computer ? (target) => void openComputerSetup(dialog, computer, { target }) : undefined,
      )
      return
    }
    showToast({
      variant: "error",
      title: language.t("common.requestFailed"),
      description: formatServerError(err, language.t),
    })
  }

  const merge = (next: NonNullable<ReturnType<typeof info>>, target = sync()) => target.session.remember(next)

  const roll = (sessionID: string, next: NonNullable<ReturnType<typeof info>>["revert"], target = sync()) => {
    const session = target.session.get(sessionID)
    if (!session) return
    target.session.remember({ ...session, revert: next })
  }

  const busy = (sessionID: string) => sync().data.session_working(sessionID)

  // The queue lives in features/followup and drains from there, with this page open or not (5.I.1).
  const followups = useFollowups()
  const followupServer = createMemo(() => ServerConnection.key(serverSDK().server))
  const followupQueue = createMemo(() => (params.id ? followups.queue(followupServer(), params.id) : undefined))
  const lastRun = createMemo(() => (params.id ? lastRunEnded(sync().data.message[params.id]) : undefined))

  createEffect(() => {
    if (!legacyFollowupReady() || !followups.loaded()) return
    const legacy = untrack(() => JSON.parse(JSON.stringify(legacyFollowup)) as { items?: Record<string, unknown> })
    if (Object.keys(legacy.items ?? {}).length === 0) return
    const server = untrack(followupServer)
    void followups
      .adoptLegacy(server, legacy)
      .then(() => setLegacyFollowup(reconcile({ items: {}, failed: {}, paused: {} })))
      .catch(() => undefined)
  })

  // Without Web Locks, a queue drains only on the page showing its session.
  createEffect(() => {
    const id = params.id
    if (!id || isChildSession()) return
    onCleanup(followups.showing(followupServer(), id))
  })

  // Engines before 1.99.100 cannot take a message mid-run, so on them Enter queues (5.I.1); an unknown version steers.
  const steer = createMemo(() => steerSupported(servers.health[ServerConnection.key(serverSDK().server)]?.version))
  const shouldQueueFollowup = (alternate: boolean) => {
    const id = params.id
    if (!id) return false
    // Hands keeps the composer available during its ask, but a new message waits for that answer. A queued send
    // checking readiness must also keep later messages behind it before the engine reports busy.
    if (!isChildSession() && (composer.computerPending() || followups.sending(followupServer(), id))) return true
    return queueEnabled({
      busy: busy(id),
      blocked: composer.blocked(),
      child: isChildSession(),
      followup: settings.general.followup(),
      steer: steer(),
      alternate,
    })
  }

  const followupText = (item: FollowupDraft) => {
    const shots = signature() ? item.prompt.filter(isBrowserShot).length : 0
    const text = previewText(shots ? item.prompt.filter((part) => !isBrowserShot(part)) : item.prompt)
    if (text) return text
    if (shots) return language.t(shots === 1 ? "vxs.browser.queued.shot" : "vxs.browser.queued.shots", { count: shots })
    return `[${language.t("common.attachment")}]`
  }

  const queueFollowup = (draft: FollowupDraft) => {
    const server = followupServer()
    // Refused from this window's copy first, so the composer keeps a message the queue cannot take.
    if (followups.refusal(server, draft)) return false
    // The message's own session: a reply to a plan can be queued after another one was opened.
    const box = prompt.capture({ dir: base64Encode(sdk().directory), id: draft.sessionID })
    void followups.enqueue(server, draft).then((refused) => {
      // A terminal command stays in the history: here it would come back as a message to the model.
      if (!refused || draft.shell) return
      // Another window filled the queue first, or the storage refused: the message goes back into its own session's box,
      // whichever is open now, in front of anything written there since.
      const text = promptWords(draft.prompt)
      const used = box.dirty()
      // A terminal's box would run it as a command; it stays in the history.
      if (terminalBox(box)) return
      // A slash command shares the box with nothing: joined, it would no longer be one.
      if (used && [text, promptWords(box.current())].some((words) => isCommand(words, sync().data.command))) return
      const next = used ? inFront(draft.prompt, box.current()) : draft.prompt
      if (used) cameInFront(box, box.current(), next)
      box.set(next, promptWords(next).length)
      restorePastes(box, text)
      draft.context.forEach(box.context.add)
    })
    if (!steer() && firstSteerNotice(ServerConnection.key(serverSDK().server)))
      showToast({
        title: language.t("prompt.toast.steerUnsupported.title"),
        description: language.t("prompt.toast.steerUnsupported.description"),
      })
    return true
  }

  // A row that says the same as before is the same row: drawn anew, it would drop the keyboard from its buttons.
  const followupDock = createMemo<{ id: string; text: string; failed: boolean }[]>((before) => {
    const queue = followupQueue()
    return (queue?.items ?? []).map((item) => {
      const row = { id: item.id, text: followupText(item), failed: queue?.failed === item.id }
      return before.find((old) => old.id === row.id && old.text === row.text && old.failed === row.failed) ?? row
    })
  }, [])

  // Send now and Retry: the item goes out at once (steering a running turn), and the queue resumes. An item can have
  // been queued before the engine knew modes, so it is told here too.
  const sendFollowup = async (id: string) => {
    const sessionID = params.id
    if (!sessionID) return
    const owner = sessionOwnership.capture()
    const server = followupServer()
    if (!(await settle(sessionID))) return
    if (await followups.send(server, sessionID, id)) owner.run(resumeScroll)
  }

  const resumeFollowups = async (sessionID: string) => {
    const server = followupServer()
    // How a run that still works will end, nobody has seen yet.
    const run = busy(sessionID) ? undefined : lastRun()?.id
    if (await settle(sessionID)) await followups.resume(server, sessionID, run)
  }

  const removeFollowup = (id: string) => {
    const sessionID = params.id
    if (!sessionID) return
    if (followups.sending(followupServer(), sessionID) === id) return
    void followups.remove(followupServer(), sessionID, id)
  }

  // Where an undo or a restore was asked for. A question about changed files may come first, and the page may show
  // another session by the time it is answered.
  const askUndoFiles = useUndoFiles()
  const origin = (message: string | undefined, again: boolean) => {
    const target = sync()
    const value = message === undefined ? undefined : back(message)
    const parts = message === undefined ? undefined : target.data.part[message]
    // The messages an undo before this one can have put into the box.
    const held = again ? userMessages().flatMap((item) => (stillWaits(item.id) ? [] : [back(item.id)])) : []
    // A message that ran a command in the terminal has no words; its command comes back for the terminal.
    const answers = params.id ? (target.data.message[params.id] ?? []) : []
    const ran = {
      command: message === undefined ? undefined : ranCommand(message, answers, target.data.part),
      before: again ? userMessages().flatMap((item) => ranCommand(item.id, answers, target.data.part) ?? []) : [],
    }
    return {
      client: sdk().client,
      target,
      box: prompt.capture(),
      server: followupServer(),
      put: (box: Parameters<typeof putBack>[0]) => putBack(box, value, held, parts, ran),
    }
  }
  // Handed to a mutation behind a function: a mutation keeps its input in a store, which would swap the live state in
  // it for the bare copy underneath.
  type Origin = ReturnType<typeof origin> & { files: { overwrite?: string[] } }

  const halt = (sessionID: string, from: Origin) => {
    // As Stop does, also between two runs: a queued message sent now would make the undo final.
    const working = from.target.data.session_working(sessionID)
    void followups.pause(from.server, sessionID, "aborted", working)
    if (!working) return Promise.resolve()
    stopComputer(platform, sessionID)
    return from.client.session.abort({ sessionID }).catch(() => {})
  }

  const revertMutation = useMutation(() => ({
    mutationFn: async (input: { sessionID: string; messageID: string; from: () => Origin }) => {
      const from = input.from()
      const { client, target, box, files } = from
      // So would one that waits to go out.
      stopWaits(input.sessionID)
      // A copy: the store writes the next mark into the same object.
      const last = structuredClone(unwrap(target.session.get(input.sessionID)?.revert))
      await runPromptRollbackMutation({
        capturePrompt: () => box,
        optimistic: (prompt) => {
          roll(input.sessionID, { messageID: input.messageID }, target)
          from.put(prompt)
        },
        request: () =>
          halt(input.sessionID, from).then(() =>
            client.session.revert({ sessionID: input.sessionID, messageID: input.messageID, ...files }),
          ),
        complete: (result) => {
          if (result.data) merge(result.data, target)
        },
        rollback: () => roll(input.sessionID, last, target),
        fail,
      })
    },
  }))

  const restoreMutation = useMutation(() => ({
    mutationFn: async (input: { id: string; sessionID: string; next?: string; from: () => Origin }) => {
      const from = input.from()
      const { client, target, box, files } = from
      const { sessionID, next } = input
      stopWaits(sessionID)
      const last = structuredClone(unwrap(target.session.get(sessionID)?.revert))

      await runPromptRollbackMutation({
        capturePrompt: () => box,
        optimistic: (promptSession) => {
          roll(sessionID, next ? { messageID: next } : undefined, target)
          from.put(promptSession)
        },
        request: () =>
          !next
            ? halt(sessionID, from).then(() => client.session.unrevert({ sessionID, ...files }))
            : halt(sessionID, from).then(() => client.session.revert({ sessionID, messageID: next, ...files })),
        complete: (result) => {
          if (result.data) merge(result.data, target)
        },
        rollback: () => roll(sessionID, last, target),
        fail,
      })
    },
  }))

  const reverting = createMemo(() => revertMutation.isPending || restoreMutation.isPending)
  const restoring = createMemo(() => (restoreMutation.isPending ? restoreMutation.variables.id : undefined))

  const revert = async (input: { sessionID: string; messageID: string }) => {
    if (reverting()) return
    // It has not left yet: stopped, it goes back into its box by itself.
    if (stillWaits(input.messageID)) return stopWaits(input.sessionID)
    const focused = document.activeElement !== document.body
    const pending = !!sync().session.get(input.sessionID)?.revert
    const from = origin(input.messageID, pending)
    const files = await askUndoFiles({ client: from.client, ...input, pending, undo: true })
    if (!files) return
    return revertMutation.mutateAsync({ ...input, from: () => ({ ...from, files }) }).finally(() => {
      if (!signature() || !focused) return
      // The button goes with the turn it took back; the keyboard follows the message into the box. A second Enter was
      // meant for the button: sent from the box, the message would make the undo final.
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) giveToBox(inputRef)
      })
    })
  }

  const restore = async (id: string) => {
    const sessionID = params.id
    if (!sessionID || reverting()) return
    const place = messagePlace(userMessages(), id)
    const next = userMessages()
      .toSorted(MessageOrder.compare)
      .find((item) => place(item) > 0)?.id
    const from = origin(next, true)
    const files = await askUndoFiles({
      client: from.client,
      sessionID,
      messageID: next,
      pending: true,
      undo: false,
    })
    if (!files) return
    return restoreMutation.mutateAsync({ id, sessionID, next, from: () => ({ ...from, files }) })
  }

  const rolled = createMemo(() => {
    const id = revertMessageID()
    if (!id) return []
    const place = messagePlace(userMessages(), id)
    return userMessages()
      .filter((item) => place(item) >= 0)
      .toSorted(MessageOrder.compare)
      .map((item) => ({ id: item.id, text: line(item.id) }))
  })

  const actions = { revert }

  createResizeObserver(
    () => promptDock,
    ({ height }) => {
      const next = Math.ceil(height)

      if (next === dockHeight) return

      const el = scroller
      const delta = next - dockHeight
      const stick = el
        ? !autoScroll.userScrolled() || el.scrollHeight - el.clientHeight - el.scrollTop < 10 + Math.max(0, delta)
        : false

      dockHeight = next

      if (stick) scrollToEnd()

      if (el) scheduleScrollState(el)
      fill()
    },
  )

  // The read's own "loading" ends a moment before its failure is noted, which is time enough to ask once more.
  const [linkLoading, setLinkLoading] = createSignal(false)
  const { clearMessageHash, scrollToMessage } = useSessionHashScroll({
    sessionKey,
    sessionID: () => params.id,
    messagesReady,
    visibleUserMessages,
    historyMore,
    historyLoading: () => linkLoading() || historyLoading(),
    loadMore: async (sessionID) => {
      const owner = sessionOwnership.capture()
      setLinkLoading(true)
      await sync()
        .session.history.loadMore(sessionID)
        .catch(() => setHistoryFailed(owner.key))
        .finally(() => setLinkLoading(false))
    },
    currentMessageId: () => store.messageId,
    pendingMessage: () => ui.pendingMessage,
    setPendingMessage: (value) => setUi("pendingMessage", value),
    setActiveMessage,
    autoScroll: {
      pause: autoScroll.pause,
      forceScrollToBottom: () => {
        autoScroll.resume()
        scrollToEnd()
      },
    },
    scroller: () => scroller,
    anchor,
    revealMessage: (id) => revealMessage(id),
    scheduleScrollState,
    consumePendingMessage: layout.pendingMessage.consume,
  })

  createEffect(
    on(
      () => params.id,
      (id) => {
        if (!id) requestAnimationFrame(() => inputRef?.focus())
      },
    ),
  )

  onMount(() => {
    makeEventListener(document, "keydown", handleKeyDown)
  })

  onCleanup(() => {
    if (reviewFrame !== undefined) cancelAnimationFrame(reviewFrame)
    if (todoFrame !== undefined) cancelAnimationFrame(todoFrame)
    if (todoTimer !== undefined) window.clearTimeout(todoTimer)
    if (diffFrame !== undefined) cancelAnimationFrame(diffFrame)
    if (diffTimer !== undefined) window.clearTimeout(diffTimer)
    if (scrollStateFrame !== undefined) cancelAnimationFrame(scrollStateFrame)
    if (fillFrame !== undefined) cancelAnimationFrame(fillFrame)
  })

  const composerRegion = () => {
    const controller = createSessionComposerRegionController({
      state: composer,
      sessionKey,
      sessionID: () => params.id,
      prompt,
      ready: () => !store.deferRender && messagesReady(),
      centered,
      todo: {
        collapsed: () => view().todoCollapsed.get(),
        onToggle: () => view().todoCollapsed.set(!view().todoCollapsed.get()),
      },
      followup: () => {
        const sessionID = params.id
        if (!sessionID || isChildSession()) return undefined
        const paused = followupQueue()?.paused
        return {
          items: followupDock(),
          sending: followups.sending(followupServer(), sessionID),
          paused: paused && (paused.idle ? "" : pausedText(paused.reason, language.t)),
          onSend: (id) => void sendFollowup(id),
          onDelete: removeFollowup,
          onResume: () => void resumeFollowups(sessionID),
        }
      },
      revert: () =>
        rolled().length > 0
          ? {
              items: rolled(),
              restoring: restoring(),
              disabled: reverting(),
              note: nogit() ? language.t("session.undo.messagesOnly") : undefined,
              onRestore: restore,
            }
          : undefined,
      onResponseSubmit: resumeScroll,
      openParent: () => {
        const id = info()?.parentID
        if (!id) return
        navigate(
          params.serverKey
            ? sessionHref(requireServerKey(params.serverKey), id)
            : legacySessionHref(sdk().directory, id),
        )
      },
      setPromptRef: (el) => {
        inputRef = el
      },
      setDockRef: (el) => {
        promptDock = el
      },
    })
    return (
      <SessionComposerRegion
        controller={controller}
        promptInput={
          <PromptInput
            controls={inputController()}
            compact={chatInCard(sessionKey())}
            ref={(el) => {
              inputRef = el
            }}
            chat={timeline.chat}
            newSessionWorktree={newSessionWorktree()}
            onNewSessionWorktreeReset={() => setStore("newSessionWorktree", "main")}
            onNewSessionWorktreeMade={(directory, from) => {
              if (from.directory === sdk().directory) setStore("newSessionWorktree", directory)
            }}
            onSubmit={() => {
              comments.clear()
              resumeScroll()
              trust.recheck()
            }}
            shouldQueue={shouldQueueFollowup}
            queueWhileBlocked={() => !isChildSession() && composer.computerPending()}
            onQueue={queueFollowup}
            autoSubmit={handoff()?.session === params.id ? handoff()?.text : undefined}
            onAutoSubmit={() => setHandoff(undefined)}
            onAbort={() => {
              const id = params.id
              if (!id) return
              // Stop pauses the session's queue until Resume or a message sent from it (I7).
              void followups.pause(followupServer(), id, "aborted", sync().data.session_working(id))
            }}
            unread={(id) => followups.unread(followupServer(), id)}
          />
        }
      />
    )
  }

  const mobileTabs = (compact = false, bottom = false) => (
    <Tabs value={store.mobileTab} class="h-auto">
      <Tabs.List
        classList={{
          "!h-9": compact,
          "[&::after]:!border-b-0 [&::after]:!border-t [&::after]:!border-border-weak-base": bottom,
        }}
      >
        <Tabs.Trigger
          value="session"
          classList={{
            "!w-1/2 !max-w-none": true,
            "!border-b-0 !border-t !border-border-weak-base [&:has([data-selected])]:!border-t-transparent": bottom,
          }}
          classes={{ button: compact ? "w-full !py-2" : "w-full" }}
          onClick={() => setStore("mobileTab", "session")}
        >
          {language.t("session.tab.session")}
        </Tabs.Trigger>
        <Tabs.Trigger
          value="changes"
          classList={{
            "!w-1/2 !max-w-none !border-r-0": true,
            "!border-b-0 !border-t !border-border-weak-base [&:has([data-selected])]:!border-t-transparent": bottom,
          }}
          classes={{ button: compact ? "w-full !py-2" : "w-full" }}
          onClick={() => setStore("mobileTab", "changes")}
        >
          {hasReview()
            ? language.t("session.review.filesChanged", { count: reviewCount() })
            : language.t("session.review.change.other")}
        </Tabs.Trigger>
      </Tabs.List>
    </Tabs>
  )
  const mobileTabsBottom = createMemo(
    () =>
      !isDesktop() && !settings.general.newLayoutDesigns() && settings.general.mobileTitlebarPosition() === "bottom",
  )

  const sessionErrorFallback = (error: unknown, reset: () => void) => {
    createEffect(on(sessionKey, reset, { defer: true }))
    // The messages are asked for again once the server is back: what was wrong may be over. That can be so before this
    // runs for the first time, as it waits for a page that is still loading: it starts from what was wrong then.
    createEffect((before: boolean) => {
      const now = !!timeline.broken()
      if (before && !now) reset()
      return now
    }, !!timeline.broken())
    return (
      <SessionErrorFallback
        error={error}
        sessionID={params.id}
        serverKey={params.serverKey ? requireServerKey(params.serverKey) : undefined}
        onRetry={() => {
          // A folder that was away has not started, so its agents are read again too.
          void serverSync().project.open(sdk().directory, { again: true })
          timeline.retry()
          reset()
        }}
      />
    )
  }

  const sessionPanelContent = () => (
    <>
      {sessionSync() ?? ""}
      <Show when={!isDesktop() && !!params.id && !settings.general.newLayoutDesigns() && !mobileTabsBottom()}>
        {mobileTabs(true)}
      </Show>
      <div class="flex-1 min-h-0 overflow-hidden">
        <Switch>
          <Match when={params.id && mobileChanges()}>
            <div class="relative h-full overflow-hidden">
              {reviewContent({
                diffStyle: "unified",
                classes: {
                  root: "pb-8 [&_[data-slot=session-review-list]]:pb-0",
                  header: "px-4 !h-16 !pb-4",
                  container: "px-4",
                },
                loadingClass: "px-4 py-4 text-text-weak",
                emptyClass: "h-full pb-64 -mt-4 flex flex-col items-center justify-center text-center gap-6",
              })}
            </div>
          </Match>
          <Match when={params.id}>
            <Show
              when={messagesReady() ? params.id : undefined}
              keyed
              fallback={
                <Show when={signature() ? params.id : undefined} keyed>
                  {(_id) => <ChatPlace failed={!!timeline.failed()} centered={centered()} onRetry={timeline.retry} />}
                </Show>
              }
            >
              {(_id) => (
                <MessageTimeline
                  actions={actions}
                  onReviewChanges={reviewFromChat}
                  scroll={ui.scroll}
                  onResumeScroll={resumeScroll}
                  setScrollRef={setScrollRef}
                  onScheduleScrollState={scheduleScrollState}
                  onAutoScrollHandleScroll={autoScroll.handleScroll}
                  onMarkScrollGesture={markScrollGesture}
                  hasScrollGesture={hasScrollGesture}
                  onUserScroll={markUserScroll}
                  onHistoryScroll={onHistoryScroll}
                  onAutoScrollInteraction={autoScroll.handleInteraction}
                  shouldAnchorBottom={() =>
                    !location.hash && !store.messageId && !ui.pendingMessage && !autoScroll.userScrolled()
                  }
                  centered={centered()}
                  setContentRef={(el) => {
                    setContent(el)
                    autoScroll.contentRef(el)

                    const root = scroller
                    if (root) scheduleScrollState(root)
                  }}
                  userMessages={visibleUserMessages()}
                  older={timeline.history.more()}
                  setHistoryAnchor={(handlers) => {
                    captureHistoryAnchor = handlers.capture
                    restoreHistoryAnchor = handlers.restore
                  }}
                  anchor={anchor}
                  setRevealMessage={(fn) => {
                    revealMessage = fn
                  }}
                  setScrollToEnd={(fn) => {
                    scrollToEnd = fn
                  }}
                />
              )}
            </Show>
          </Match>
          <Match when={true}>
            <NewSessionView worktree={newSessionWorktree()} />
          </Match>
        </Switch>
      </div>

      <Show when={(params.id || !newSessionDesign()) && !mobileChanges()}>{(_) => composerRegion()}</Show>
      <Show when={!!params.id && mobileTabsBottom()}>{mobileTabs(true, true)}</Show>
    </>
  )

  return (
    <BackgroundTasksProvider sessionID={() => params.id}>
      <SessionTaskCommands />
      <SessionRouteFrame>
        <Show when={signature()} fallback={<SessionHeader />}>
          <SignatureHeader
            kind="session"
            title={info()?.title}
            project={getFilename(agentSource(info()) ?? sdk().directory)}
          />
        </Show>
        <div
          ref={split}
          data-vector-session-split
          data-vxs-covered={signature() && panelCovers() ? "" : undefined}
          class="relative flex-1 min-h-0 flex flex-col md:flex-row"
          style={{ "--vxs-beside": tasksPaneReserve() }}
        >
          <Show when={!isDesktop() && !!params.id && !settings.general.newLayoutDesigns()}>{mobileTabs()}</Show>

          <div
            ref={conversationColumn}
            data-vector-session-conversation
            // Under the panel. The Browser's full view keeps it on top, as a card.
            inert={panelCovers() && !browserRuns(sessionKey())}
            classList={{
              "@container relative shrink-0 flex flex-col min-h-0 h-full flex-1 md:flex-none transition-[width]": true,
              "duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[width] motion-reduce:transition-none":
                !size.active() && !ui.reviewSnap,
            }}
            style={{
              width: sessionPanelWidth(),
            }}
          >
            {settings.general.newLayoutDesigns() ? (
              <Show when={sessionPanelKey()} keyed>
                {(_) => (
                  <SessionPanelFrame newLayout raised={!!params.id}>
                    <ErrorBoundary fallback={sessionErrorFallback}>{sessionPanelContent()}</ErrorBoundary>
                  </SessionPanelFrame>
                )}
              </Show>
            ) : (
              <SessionPanelFrame newLayout={false} raised={!!params.id}>
                {sessionPanelContent()}
              </SessionPanelFrame>
            )}

            <Show when={terminalInColumn()}>
              <TerminalPanel />
            </Show>

            <Show when={isDesktop() && desktopReviewOpen() && !desktopCodespaceOpen()}>
              <div onPointerDown={() => size.start()}>
                <ResizeHandle
                  {...(signature() ? chatResize() : {})}
                  classList={{
                    "-right-1": settings.general.newLayoutDesigns(),
                  }}
                  direction="horizontal"
                  size={
                    openingWidth() === undefined
                      ? layout.session.width()
                      : (conversationColumn?.offsetWidth ?? layout.session.width())
                  }
                  min={280}
                  max={chatMax()}
                  onResize={(width) => {
                    size.touch()
                    if (signature()) return resizeChat(width)
                    layout.session.resize(width)
                  }}
                />
              </div>
            </Show>
          </div>

          <SessionSidePanel
            canReview={canReview}
            diffs={reviewDiffs}
            diffsReady={reviewReady}
            empty={reviewEmptyText}
            hasReview={hasReview}
            reviewCount={reviewCount}
            reviewPanel={() => (newSessionDesign() ? reviewPanelV2() : reviewPanel())}
            activeDiff={tree.activeDiff}
            focusReviewDiff={focusReviewDiff}
            reviewSnap={ui.reviewSnap}
            size={size}
            chat={timeline.chat}
            asking={composer.blocked}
          />

          <Show when={signature()} fallback={<BackgroundTasksPane />}>
            <TasksPane />
          </Show>
          <BrowserStage />
          <SessionContextPopup />
          <BrowserActivity
            sessionID={params.id}
            parentOf={(sessionID) => sync().session.get(sessionID)?.parentID}
            focusAfter={focusInput}
          />
        </div>

        <Show when={!terminalInColumn()}>
          <TerminalPanel />
        </Show>
      </SessionRouteFrame>
    </BackgroundTasksProvider>
  )
}
