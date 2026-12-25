import "@/index.css"
import "@/vector-premium.css"
import "@/product-suite.css"
// Vector Signature CSS: every rule is scoped to html[data-shell="signature"], so nothing applies with the flag off.
import "@vectordevai/ui/signature/styles"
import "@/signature/styles.css"
import * as Sentry from "@sentry/solid"
import { I18nProvider } from "@vectordevai/ui/context"
import { DialogProvider, useDialog } from "@vectordevai/ui/context/dialog"
import { FileComponentProvider } from "@vectordevai/ui/context/file"
import { MarkedProvider } from "@vectordevai/ui/context/marked"
import { File } from "@vectordevai/session-ui/file"
import { Font } from "@vectordevai/ui/font"
import { Splash } from "@vectordevai/ui/logo"
import { ThemeProvider, useTheme } from "@vectordevai/ui/theme/context"
import { MetaProvider } from "@solidjs/meta"
import { type BaseRouterProps, Navigate, Route, Router, useParams, useSearchParams } from "@solidjs/router"
import { QueryClientProvider } from "@tanstack/solid-query"
import { Effect } from "effect"
import {
  type Component,
  createEffect,
  createMemo,
  createRenderEffect,
  createResource,
  createSignal,
  ErrorBoundary,
  For,
  type JSX,
  lazy,
  onCleanup,
  onMount,
  type ParentProps,
  Show,
  untrack,
} from "solid-js"
import { Dynamic } from "solid-js/web"
import { CommandProvider, useCommand, type CommandOption } from "@/context/command"
import { CommentsProvider } from "@/context/comments"
import { FileProvider } from "@/context/file"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider } from "@/context/server-sync"
import { GlobalProvider, useGlobal } from "@/context/global"
import { HighlightsProvider } from "@/context/highlights"
import { LanguageProvider, type Locale, useLanguage } from "@/context/language"
import { createQueryClient } from "@/utils/query-client"
import { showToast } from "@/utils/toast"
import { Hands } from "@vectordevai/schema/hands"
import { LayoutProvider } from "@/context/layout"
import { ModelsProvider } from "@/context/models"
import { NotificationProvider } from "@/context/notification"
import { CodiumBrainConsent } from "@/components/settings-v2/memory-brain"
import { PermissionProvider } from "@/context/permission"
import { PlanModeProvider } from "@/context/plan-mode"
import { ProjectTrustProvider } from "@/context/project-trust"
import { usePlatform } from "@/context/platform"
import { PromptProvider } from "@/context/prompt"
import { resolveRouteServer, ServerConnection, ServerProvider, serverName, useServer } from "@/context/server"
import { SettingsProvider, useSettings } from "@/context/settings"
import { TabsProvider, useTabs, type DraftTab } from "@/context/tabs"
import { SDKProvider, useSDK } from "@/context/sdk"
import { WslServersProvider } from "@/wsl/context"
import DirectoryLayout, { AddressDirectory, DirectoryDataProvider } from "@/pages/directory-layout"
import LegacyLayout from "@/pages/layout"
import NewLayout from "@/pages/layout-new"
import { ErrorPage } from "./pages/error"
import type { ExternalAgent } from "@vectordevai/schema/external-agent"
import { LaunchAttach, LaunchReadyProbe, LaunchSettingsMirror } from "@/features/launch/launch-handoff"
import { LaunchYield, yieldLaunchScreen } from "@/features/launch/launch-yield"
import { EngineStoppedGate } from "@/components/engine-stopped"
import { createComputerMotionMirror } from "@/features/computer/motion-mirror"
import { openComputerInputCheck, openComputerShortcut } from "@/features/computer/open-setup"
import { listenForSetup, setupListener } from "@/features/computer/setup-requests"
import { useCheckServerHealth } from "./utils/server-health"
import { afterFirstRun } from "./utils/desktop-local"
import { legacySessionServer, requireServerKey, sessionHref } from "./utils/session-route"

import { SessionPage, TargetSessionRouteContent } from "@/pages/session"
import { NewHome } from "@/pages/home"
import { CloudHome } from "@/features/cloud/cloud-home"
import { FollowupQueueProvider } from "@/features/followup/followup-queue"
import { readSignatureMirror, SignatureRootAttribute, useSignature } from "@/signature/flag"
import { RouteStage } from "@/signature/frame/route-stage"
import { SignatureStores } from "@/signature/frame/stores"
import { SignatureWindowMaterial } from "@/signature/frame/window-material"
import { SignatureHome } from "@/signature/session/home"
import { PlaceOutlet } from "@/signature/places/outlet"
import { SignatureScale } from "@/signature/ui-scale"
import { StartupLaunch } from "@/signature/screens/startup/launch"
import { StartupUnreachable } from "@/signature/screens/startup/unreachable"
import { safely, startupSignature } from "@/signature/screens/startup/startup-model"

const NewSession = lazy(() => import("@/pages/new-session"))

const SessionRoute = () => {
  const settings = useSettings()
  const params = useParams()
  const [search] = useSearchParams<{ draftId?: string; prompt?: string }>()
  const sdk = useSDK()
  const server = useServer()
  const tabs = useTabs()

  if (params.id && settings.general.newLayoutDesigns()) {
    const sessionID = params.id
    return (
      <Show when={tabs.ready()}>
        {(_) => {
          const persisted = tabs.store.filter((item) => item.type === "session")
          return <Navigate href={sessionHref(legacySessionServer(persisted, sessionID, server.key), sessionID)} />
        }}
      </Show>
    )
  }

  // When the new layout is enabled, the legacy new-session route (/:dir/session with no id)
  // is replaced by a draft at /new-session?draftId=…
  createEffect(() => {
    if (!settings.general.newLayoutDesigns()) return
    if (params.id || search.draftId) return
    if (!tabs.ready() || !sdk().directory) return
    tabs.newDraft({ server: server.key, directory: sdk().directory }, search.prompt)
  })

  return <SessionPage />
}

const TargetSessionRoute = () => (
  <RouteStage>
    <TargetSession />
  </RouteStage>
)

function TargetSession() {
  const params = useParams<{ serverKey: string; id: string }>()
  const global = useGlobal()
  const language = useLanguage()
  const conn = createMemo(() => resolveRouteServer(global.servers.list(), requireServerKey(params.serverKey)))
  // The key, not the connection: a new password or name for the server leaves the open chat alone.
  const key = createMemo(() => {
    const target = conn()
    return target && ServerConnection.key(target)
  })

  return (
    // Owns the server-identity remount. Session changes must NOT remount this
    // subtree (SessionRouteErrorBoundary resets and createSessionLineage
    // re-resolves reactively instead); both rely on this key for server changes.
    // A link to a server that is not in the user's list never connects to it; it says so instead.
    <Show
      when={key()}
      keyed
      fallback={
        <div class="flex h-full items-center justify-center p-6 text-center text-14-regular text-text-weak">
          {language.t("app.server.unknownRoute")}
        </div>
      }
    >
      <ServerSDKProvider server={conn}>
        <ServerSyncProvider server={conn}>
          <TargetSessionRouteContent />
        </ServerSyncProvider>
      </ServerSDKProvider>
    </Show>
  )
}

// Wraps the non-draft routes. They are gated on (and keyed to) the globally selected
// server via ServerKey, then provide the server-scoped shell (Permission/Layout/
// Notification/Models + the visual Layout) for that server.
function SelectedServerProviders(props: ParentProps) {
  return (
    <ServerKey>
      <ServerSDKProvider>
        <ServerSyncProvider>{props.children}</ServerSyncProvider>
      </ServerSDKProvider>
    </ServerKey>
  )
}

function LegacyServerLayout(props: ParentProps) {
  return (
    <SelectedServerProviders>
      <LegacyServerScopedShell>{props.children}</LegacyServerScopedShell>
    </SelectedServerProviders>
  )
}

const DraftRoute = () => (
  <RouteStage>
    <DraftPage />
  </RouteStage>
)

function DraftPage() {
  const [search] = useSearchParams<{ draftId?: string }>()
  const tabs = useTabs()
  const signature = useSignature()
  // Back to a draft that was sent from a place over it: its session, not Home.
  const gone = () => (signature() ? tabs.sentTo(search.draftId) : undefined) ?? "/"
  return (
    <Show when={tabs.ready()}>
      <Show
        when={tabs.store.find((tab): tab is DraftTab => tab.type === "draft" && tab.draftID === search.draftId)}
        keyed
        fallback={<Navigate href={gone()} />}
      >
        {(draft) => <ResolvedDraftRoute draft={draft} />}
      </Show>
    </Show>
  )
}

function ResolvedDraftRoute(props: { draft: DraftTab }) {
  const global = useGlobal()
  const language = useLanguage()
  const conn = createMemo(() => global.servers.list().find((item) => ServerConnection.key(item) === props.draft.server))
  // A server under WSL that is starting is not in the list. Without this the page would take the server in use for it.
  const listed = createMemo(() => !!conn())
  const directory = () => props.draft.directory
  const serverKey = () => props.draft.server

  return (
    <Show
      when={listed() && `${props.draft.server}\0${props.draft.directory}`}
      keyed
      fallback={
        <div class="flex h-full items-center justify-center p-6 text-center text-14-regular text-text-weak">
          {language.t("vxs.frame.draft.serverAway")}
        </div>
      }
    >
      <RouteStage>
        <ServerSDKProvider server={conn}>
          <ServerSyncProvider server={conn}>
            <DraftServerScopedProviders directory={directory}>
              <SDKProvider directory={directory}>
                <DirectoryDataProvider directory={directory} server={serverKey}>
                  <DraftProviders>
                    <NewSession />
                  </DraftProviders>
                </DirectoryDataProvider>
              </SDKProvider>
            </DraftServerScopedProviders>
          </ServerSyncProvider>
        </ServerSDKProvider>
      </RouteStage>
    </Show>
  )
}

function UiI18nBridge(props: ParentProps) {
  const language = useLanguage()
  return <I18nProvider value={{ locale: language.intl, t: language.t }}>{props.children}</I18nProvider>
}

type ParallelWorkspaceStatus =
  | "queued"
  | "planning"
  | "editing"
  | "running commands"
  | "testing"
  | "complete"
  | "failed"
  | "needs review"
  | "stopped"
  | "merged"
  | "discarded"

type ParallelWorkspaceRecord = {
  id: string
  name: string
  taskPrompt: string
  runtime: "vector" | ExternalAgent.ChatId
  provider: string
  model: string
  sourcePath: string
  sourceBranch?: string
  isolatedPath: string
  isolation: "git-worktree" | "copy"
  gitBranch?: string
  parentSessionId?: string
  status: ParallelWorkspaceStatus
  progress: number
  lastAction: string
  createdAt: string
  lastActivityAt: string
  changedFilesCount: number
  riskLevel: "low" | "medium" | "high"
  estimatedCost: string
  actualCost?: string
  finalSummary: string
  mergeState: "none" | "merged" | "discarded"
  logs: string[]
  terminalOutput: string[]
  browserResults: string[]
  changedFiles: string[]
  diff: string
  checkpointPath?: string
  baselineHashes?: Record<string, string>
  agentSessionId?: string
  backgroundTaskId?: string
  agent?: string
  swarmRunId?: string
  swarmTaskId?: string
  swarmRole?: "coordinator" | "worker"
  contextFiles?: string[]
  contextIndexedFiles?: number
  contextTokenEstimate?: number
  contextSummary?: string
  validationReport?: {
    startedAt: string
    completedAt: string
    passed: boolean
    hadChecks: boolean
    checks: {
      id: string
      label: string
      command: string
      args: string[]
      reason: string
      status: "passed" | "failed" | "skipped"
      exitCode?: number
      durationMs: number
      output: string
    }[]
    failureSummary: string
  }
  validationPassed?: boolean
  repairAttempts?: number
  error?: string
}

type CreateParallelWorkspaceInput = {
  sourcePath: string
  parentSessionId?: string
  name?: string
  taskPrompt: string
  runtime?: "vector" | ExternalAgent.ChatId
  provider?: string
  model?: string
  agent?: string
  swarmRunId?: string
  swarmTaskId?: string
  swarmRole?: "coordinator" | "worker"
}

type SwarmTaskRecord = {
  id: string
  title: string
  prompt: string
  role: "explore" | "implement" | "debug" | "test" | "review" | "security" | "docs"
  dependsOn: string[]
  fileHints: string[]
  provider: string
  model: string
  status:
    | "planned"
    | "blocked"
    | "creating"
    | "queued"
    | "running"
    | "merging"
    | "complete"
    | "failed"
    | "canceled"
    | "interrupted"
  workspaceId?: string
  startedAt?: string
  completedAt?: string
  lastAction: string
  changedFilesCount: number
  riskLevel: "low" | "medium" | "high"
  summary: string
  error?: string
}

type SwarmRunRecord = {
  id: string
  name: string
  objective: string
  sourcePath: string
  parentSessionId?: string
  strategy: "economy" | "balanced" | "quality"
  maxAgents: number
  maxConcurrency: number
  modelPool: { provider: string; model: string; label?: string }[]
  plannerProvider: string
  plannerModel: string
  plannerSessionId?: string
  coordinatorWorkspaceId?: string
  status:
    | "planning"
    | "running"
    | "needs review"
    | "complete"
    | "failed"
    | "canceled"
    | "interrupted"
    | "merged"
    | "discarded"
  currentStep: string
  progress: number
  planSummary: string
  tasks: SwarmTaskRecord[]
  createdAt: string
  updatedAt: string
  completedAt?: string
  changedFiles: string[]
  diff: string
  riskLevel: "low" | "medium" | "high"
  summary: string
  logs: string[]
  error?: string
}

declare global {
  interface Window {
    __VECTOR__?: {
      deepLinks?: string[]
    }
    api?: {
      agentTasks?: {
        list: (input: {
          parentSessionID: string
          sourcePath: string
        }) => Promise<import("@vectordevai/schema/task").ListResult>
        inspect: (input: {
          parentSessionID: string
          sourcePath: string
          taskID: string
        }) => Promise<import("@vectordevai/schema/task").InspectResult>
        message: (input: {
          parentSessionID: string
          sourcePath: string
          taskID: string
          text: string
        }) => Promise<import("@vectordevai/schema/task").MessageResult>
        stop: (input: {
          parentSessionID: string
          sourcePath: string
          taskID: string
        }) => Promise<import("@vectordevai/schema/task").StopResult>
        onChange: (callback: () => void) => () => void
      }
      // Research browsers' chips, snapshots and Stop, for the Sources tab (desktop only).
      researchWatch?: {
        list: () => Promise<import("@/features/research/research-model").BrowserChip[]>
        snapshot: (id: string) => Promise<string | undefined>
        stop: (id: string) => Promise<boolean>
        onChange: (callback: () => void) => () => void
      }
      setTitlebar?: (theme: { mode: "light" | "dark" }) => Promise<void>
      openLink?: (url: string) => void
      exportDebugLogs?: () => Promise<string>
      getMicrophonePermission?: () => Promise<"not-determined" | "granted" | "denied" | "restricted" | "unknown">
      requestMicrophonePermission?: () => Promise<"not-determined" | "granted" | "denied" | "restricted" | "unknown">
      runBrowserAgent?: (
        input: import("@/features/browser-agent/types").BrowserAgentInput,
      ) => Promise<import("@/features/browser-agent/types").BrowserAutomationRun>
      prepareAgentTask?: (
        root: string,
        task: string,
      ) => Promise<import("@/utils/task-intelligence").AgentTaskPreparation>
      onBrowserAgentPageEvent?: (
        cb: (event: import("@/features/browser-agent/types").BrowserAgentPageEvent) => void,
      ) => () => void
      onBrowserAgentActivity?: (
        cb: (event: import("@/features/browser-agent/types").BrowserAgentActivity) => void,
      ) => () => void
      onZoomFactorChanged?: (cb: (factor: number) => void) => () => void
      vectorLocal?: {
        status: () => Promise<import("@/utils/desktop-local").DesktopLocal>
      }
      importSignins?: import("@/features/browser-agent/import-signins").ImportSigninsAPI
      voice?: {
        speak: (text: string) => Promise<{
          status: "spoken" | "unavailable" | "stopped" | "failed"
          message?: string
        }>
        stop: () => Promise<void>
      }
      parallelWorkspaces?: {
        list: (scope?: { sourcePath?: string; parentSessionId?: string }) => Promise<ParallelWorkspaceRecord[]>
        create: (input: CreateParallelWorkspaceInput) => Promise<ParallelWorkspaceRecord>
        refresh: (id: string) => Promise<ParallelWorkspaceRecord>
        run: (id: string, concurrency?: number) => Promise<ParallelWorkspaceRecord>
        stop: (id: string) => Promise<ParallelWorkspaceRecord>
        merge: (id: string, force?: boolean) => Promise<ParallelWorkspaceRecord>
        mergeSelection: (
          id: string,
          selection: { hunkIds?: string[]; files?: string[] },
          force?: boolean,
        ) => Promise<ParallelWorkspaceRecord>
        discard: (id: string) => Promise<ParallelWorkspaceRecord>
        remove: (id: string) => Promise<ParallelWorkspaceRecord[]>
      }
      swarmOrchestrator?: {
        list: (scope?: { sourcePath?: string; parentSessionId?: string }) => Promise<SwarmRunRecord[]>
        create: (input: {
          sourcePath: string
          parentSessionId?: string
          name?: string
          objective: string
          primaryProvider: string
          primaryModel: string
          modelPool?: {
            provider: string
            model: string
            label?: string
            codium?: { locked?: boolean; manualOnly?: boolean; auto?: boolean }
          }[]
          strategy?: "economy" | "balanced" | "quality"
          maxAgents?: number
          maxConcurrency?: number
        }) => Promise<SwarmRunRecord>
        resume: (id: string) => Promise<SwarmRunRecord>
        stop: (id: string) => Promise<SwarmRunRecord>
        merge: (id: string, force?: boolean) => Promise<SwarmRunRecord>
        mergeSelection: (
          id: string,
          selection: { hunkIds?: string[]; files?: string[] },
          force?: boolean,
        ) => Promise<SwarmRunRecord>
        discard: (id: string) => Promise<SwarmRunRecord>
      }
    }
  }
}

function QueryProvider(props: ParentProps) {
  const client = createQueryClient()
  return <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
}

function BodyDesignClass() {
  const settings = useSettings()

  createRenderEffect(() => {
    if (typeof document === "undefined") return

    const enabled = settings.general.newLayoutDesigns()
    document.body.toggleAttribute("data-new-layout", enabled)
    document.body.classList.toggle("text-12-regular", !enabled)
    document.body.classList.toggle("font-(family-name:--font-family-text)", enabled)
    document.body.classList.toggle("text-[13px]", enabled)
    document.body.classList.toggle("font-[440]", enabled)
  })

  return null
}

// Server-agnostic providers shared across every route. These live in the shared
// shell (router root) so they stay mounted regardless of the active server/route.
function SharedProviders(props: ParentProps) {
  return (
    <>
      <BodyDesignClass />
      <PlanModeProvider>
        <ProjectTrustProvider>
          <CommandProvider>
            <DesktopCommands />
            <CodiumBrainConsent />
            <HighlightsProvider>{props.children}</HighlightsProvider>
          </CommandProvider>
        </ProjectTrustProvider>
      </PlanModeProvider>
    </>
  )
}

function DesktopCommands() {
  const command = useCommand()
  const language = useLanguage()
  const platform = usePlatform()

  command.register("desktop", () => {
    const commands: CommandOption[] = []
    if (platform.platform === "desktop" && platform.exportDebugLogs) {
      commands.push({
        id: "logs.export",
        title: "Export logs",
        category: language.t("command.category.settings"),
        onSelect: () => {
          void platform.exportDebugLogs?.()
        },
      })
    }
    return commands
  })

  return null
}

// Server-scoped providers shared by the legacy shell and the top-level new shell.
type ServerScopedShellProps = ParentProps<{
  directory?: () => string | undefined
  sessionID?: () => string | undefined
}>

function ServerScopedProviders(props: ServerScopedShellProps) {
  return (
    <PermissionProvider directory={props.directory}>
      <LayoutProvider>
        <ModelsProvider directory={props.directory}>{props.children}</ModelsProvider>
      </LayoutProvider>
    </PermissionProvider>
  )
}

function LegacyServerScopedShell(props: ServerScopedShellProps) {
  return (
    <ServerScopedProviders directory={props.directory} sessionID={props.sessionID}>
      <LegacyLayout>{props.children}</LegacyLayout>
    </ServerScopedProviders>
  )
}

function NewAppLayout(props: ParentProps) {
  return (
    <SelectedServerProviders>
      <ServerScopedProviders>
        <NewLayout>{props.children}</NewLayout>
        <LaunchReadyProbe />
        <ComputerSetupRequests />
      </ServerScopedProviders>
    </SelectedServerProviders>
  )
}

function DraftServerScopedProviders(props: ParentProps<{ directory?: () => string | undefined }>) {
  return (
    <PermissionProvider directory={props.directory}>
      <ModelsProvider directory={props.directory}>{props.children}</ModelsProvider>
    </PermissionProvider>
  )
}

// The draft page only renders the prompt composer, so it drops TerminalProvider.
// FileProvider and CommentsProvider stay because PromptInput uses file search and comment context.
function DraftProviders(props: ParentProps) {
  return (
    <FileProvider>
      <PromptProvider>
        <CommentsProvider>{props.children}</CommentsProvider>
      </PromptProvider>
    </FileProvider>
  )
}

// Inside SettingsProvider, beside LaunchSettingsMirror: Hands' glow and banner follow the app's Reduced motion
// setting, which main cannot read. Only a supported desktop has anything to sync.
function ComputerMotionMirror() {
  const computer = usePlatform().computer
  if (!computer?.supported) return null
  const settings = useSettings()
  const mirror = createComputerMotionMirror(computer)
  onCleanup(mirror.dispose)
  createEffect(() => {
    if (!settings.ready()) return
    void mirror.push(settings.appearance.reduceAnimations() || settings.appearance.animationSpeed() === "off")
  })
  return null
}

// A banner button or a notification opens its fix in Vector's own window; a run it belongs to waits for the person.
// It stands with the layout: a dialog lives under whoever opens it, and the pages of Settings need the router, the
// commands and the server's contexts.
// Another server mounts it again: the notice is still on screen, is not said twice, and opens Settings of the new one.
const setupNotice: { shortcut: boolean; running?: boolean; open?: () => void } = { shortcut: false }
function ComputerSetupRequests() {
  const computer = setupListener(usePlatform())
  if (!computer) return null
  const dialog = useDialog()
  const language = useLanguage()
  const openShortcut = () => openComputerShortcut(dialog)
  setupNotice.open = openShortcut
  onCleanup(
    listenForSetup(
      computer,
      {
        checkInput: () => void openComputerInputCheck(dialog, computer),
        openShortcut,
        shortcutTaken: () =>
          showToast({
            title: language.t("computer.stopShortcut.stopped", { name: Hands.NAME }),
            description: language.t("computer.stopShortcut.taken"),
            persistent: true,
            actions: [{ label: language.t("computer.action.changeShortcut"), onClick: () => setupNotice.open?.() }],
          }),
        turnRunning: () =>
          showToast({
            title: language.t("computer.stopShortcut.stopped", { name: Hands.NAME }),
            description: language.t("computer.turnRunning"),
            persistent: true,
          }),
      },
      setupNotice,
    ),
  )
  return null
}

// Vector has one look: its own theme in dark. The preload paints it before the first frame (it puts back a theme or
// colour scheme saved by an earlier version); this keeps it if anything picks another one while the app runs.
function VectorThemeSync() {
  const theme = useTheme()

  createEffect(() => {
    if (theme.themeId() !== "vector-modern") theme.setTheme("vector-modern")
    if (theme.colorScheme() !== "dark") theme.setColorScheme("dark")
  })

  return null
}

export function AppBaseProviders(props: ParentProps<{ locale?: Locale }>) {
  return (
    <MetaProvider>
      <Font />
      <ThemeProvider
        onThemeApplied={(_, mode) => {
          void window.api?.setTitlebar?.({ mode })
        }}
      >
        <LanguageProvider locale={props.locale}>
          <UiI18nBridge>
            <LaunchAttach />
            <ErrorBoundary
              fallback={(error) => {
                // Hand the window to the error page first, so the launch glass
                // can never cover it, even if rendering the page throws.
                yieldLaunchScreen("error")
                // Reporting an error that throws when it is read throws too, and then there would be no error page.
                if (startupSignature()) safely(() => Sentry.captureException(error), undefined)
                if (!startupSignature()) Sentry.captureException(error)
                return <ErrorPage error={error} />
              }}
            >
              <QueryProvider>
                <WslServersProvider>
                  <DialogProvider>
                    <MarkedProvider>
                      <FileComponentProvider component={File}>{props.children}</FileComponentProvider>
                    </MarkedProvider>
                  </DialogProvider>
                </WslServersProvider>
              </QueryProvider>
            </ErrorBoundary>
          </UiI18nBridge>
        </LanguageProvider>
      </ThemeProvider>
    </MetaProvider>
  )
}

function ConnectionGate(props: ParentProps<{ disableHealthCheck?: boolean }>) {
  const server = useServer()
  const checkServerHealth = useCheckServerHealth()
  const signature = useSignature()
  // Signature only: a server was picked on the unreachable screen and has not answered yet.
  const [switching, setSwitching] = createSignal(false)
  const [picked, setPicked] = createSignal(false)

  const [checkMode, setCheckMode] = createSignal<"blocking" | "background">("blocking")

  // performs repeated health check with a grace period for
  // non-http connections, otherwise fails instantly
  const [startupHealthCheck, healthCheckActions] = createResource(() =>
    props.disableHealthCheck
      ? true
      : Effect.gen(function* () {
          if (!server.current) return true
          const { http, type } = server.current

          while (true) {
            const res = yield* Effect.promise(() => checkServerHealth(http))
            if (res.healthy) return true
            if (checkMode() === "background" || type === "http") return false
            // The last answer is kept for a moment and comes back at once: without a pause this would spin until then.
            yield* Effect.sleep("250 millis")
          }
        }).pipe(
          Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.succeed(false) }),
          Effect.ensuring(Effect.sync(() => setCheckMode("background"))),
          Effect.runPromise,
        ),
  )
  const checking = createMemo(
    () => checkMode() === "blocking" && ["unresolved", "pending"].includes(startupHealthCheck.state),
  )

  const retry = () => {
    if (checkMode() === "background") void healthCheckActions.refetch()
  }
  const select = (key: ServerConnection.Key) => {
    setCheckMode("blocking")
    server.setActive(key)
    return healthCheckActions.refetch()
  }

  return (
    <Show
      when={!checking() && !switching()}
      fallback={
        <Show
          when={signature()}
          fallback={
            <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base">
              <Splash class="w-16 h-20 opacity-50 animate-pulse" />
            </div>
          }
        >
          <StartupLaunch />
        </Show>
      }
    >
      <Show
        when={startupHealthCheck.latest}
        fallback={
          <Show
            when={signature()}
            fallback={<ConnectionError onRetry={retry} onServerSelected={(key) => void select(key)} />}
          >
            <StartupUnreachable
              returned={picked()}
              onRetry={retry}
              onServerSelected={(key) => {
                setSwitching(true)
                setPicked(true)
                void Promise.resolve(select(key)).finally(() => setSwitching(false))
              }}
            />
          </Show>
        }
      >
        {/* The startup check passed; after that, the desktop says when its engine stops. */}
        <EngineStoppedGate>{props.children}</EngineStoppedGate>
      </Show>
    </Show>
  )
}

function ConnectionError(props: { onRetry?: () => void; onServerSelected?: (key: ServerConnection.Key) => void }) {
  const language = useLanguage()
  const server = useServer()
  const others = () => server.list.filter((s) => ServerConnection.key(s) !== server.key)
  const name = createMemo(() => server.name || server.key)
  const serverToken = "\u0000server\u0000"
  const unreachable = createMemo(() => language.t("app.server.unreachable", { server: serverToken }).split(serverToken))

  const timer = setInterval(() => props.onRetry?.(), 1000)
  onCleanup(() => clearInterval(timer))

  return (
    <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base gap-6 p-6">
      <LaunchYield reason="unreachable" />
      <div class="flex flex-col items-center max-w-md text-center">
        <Splash class="w-12 h-15 mb-4" />
        <p class="text-14-regular text-text-base">
          {unreachable()[0]}
          <span class="text-text-strong font-medium">{name()}</span>
          {unreachable()[1]}
        </p>
        <p class="mt-1 text-12-regular text-text-weak">{language.t("app.server.retrying")}</p>
      </div>
      <Show when={others().length > 0}>
        <div class="flex flex-col gap-2 w-full max-w-sm">
          <span class="text-12-regular text-text-base text-center">{language.t("app.server.otherServers")}</span>
          <div class="flex flex-col gap-1 bg-surface-base rounded-lg p-2">
            <For each={others()}>
              {(conn) => {
                const key = ServerConnection.key(conn)
                return (
                  <button
                    type="button"
                    class="flex items-center gap-3 w-full px-3 py-2 rounded-md hover:bg-surface-raised-base-hover transition-colors text-left"
                    onClick={() => props.onServerSelected?.(key)}
                  >
                    <span class="text-14-regular text-text-strong truncate">{serverName(conn)}</span>
                  </button>
                )
              }}
            </For>
          </div>
        </div>
      </Show>
    </div>
  )
}

function ServerKey(props: ParentProps) {
  const server = useServer()
  return (
    <Show when={server.key} keyed>
      {props.children}
    </Show>
  )
}

export function AppInterface(props: {
  children?: JSX.Element
  defaultServer: ServerConnection.Key
  canonicalLocalServer?: ServerConnection.Key
  servers?: Array<ServerConnection.Any>
  router?: Component<BaseRouterProps>
  disableHealthCheck?: boolean
}) {
  // Desktop dictation transcribes on-device with Whisper; pre-warm the worker
  // and its ~40MB model during idle time so the first dictation doesn't stall
  // on a download. No-op on web, which uses the browser speech engine instead.
  // A first run holds the pre-warm until the person has chosen how to run models
  // (asked again every 15 seconds, with no timeout), and with Vector Local on the
  // worker loads only a model already on this computer (local-transcription.ts).
  onMount(() => {
    if (!globalThis.window?.api) return
    const timer: { current?: ReturnType<typeof setTimeout> } = {}
    onCleanup(() => clearTimeout(timer.current))
    const warm = () =>
      void import("@/services/local-transcription").then((mod) => mod.warmupLocalTranscription()).catch(() => undefined)
    onCleanup(
      afterFirstRun(() => {
        if (typeof globalThis.requestIdleCallback === "function")
          globalThis.requestIdleCallback(warm, { timeout: 5000 })
        else timer.current = setTimeout(warm, 2500)
      }),
    )
  })

  // The visual new layout lives in the router root so it remains mounted across
  // route changes. Draft and session routes override only their server-bound data
  // providers beneath it.
  const ServerShell = (shellProps: ParentProps) => (
    <QueryProvider>
      <SharedProviders>
        {props.children}
        {shellProps.children}
      </SharedProviders>
    </QueryProvider>
  )

  return (
    <ServerProvider
      defaultServer={props.defaultServer}
      canonicalLocalServer={props.canonicalLocalServer}
      servers={props.servers}
    >
      <GlobalProvider>
        <SettingsProvider>
          <VectorThemeSync />
          <SignatureRootAttribute />
          <SignatureScale />
          <SignatureStores />
          <SignatureWindowMaterial />
          <LaunchSettingsMirror />
          <ComputerMotionMirror />
          <ConnectionGate disableHealthCheck={props.disableHealthCheck}>
            <Show when={useSettings().general.newLayoutDesigns().toString()} keyed>
              <Dynamic
                component={props.router ?? Router}
                root={(routerProps) => (
                  <TabsProvider>
                    <NotificationProvider>
                      {/* The follow-up queue and its drainers stay mounted across routes, so a queue drains with its
                          session's page closed (5.I.1). */}
                      <FollowupQueueProvider>
                        <ServerShell>
                          <Show when={useSettings().general.newLayoutDesigns()} fallback={routerProps.children}>
                            <NewAppLayout>{routerProps.children}</NewAppLayout>
                          </Show>
                        </ServerShell>
                      </FollowupQueueProvider>
                    </NotificationProvider>
                  </TabsProvider>
                )}
              >
                <Routes />
              </Dynamic>
            </Show>
          </ConnectionGate>
        </SettingsProvider>
      </GlobalProvider>
    </ServerProvider>
  )
}

function Routes() {
  const settings = useSettings()
  const signature = useSignature()
  // The first address is matched before the settings have loaded: until then the first paint's copy of the switch counts.
  const inShell = { dir: () => (settings.ready() ? signature() : readSignatureMirror()) }

  return (
    <>
      {/* The old layout's addresses, which links and notifications still use. In the Signature shell they redirect by
          themselves: under LegacyServerLayout the redirect builds that whole layout and throws it away again. Today's
          design keeps that, since its list of shortcuts is made of what the old layout registers meanwhile. */}
      <Route path="/:dir/session/:id" matchFilters={inShell} component={LegacyTargetSessionRoute} />
      <Route path={["/:dir", "/:dir/session"]} matchFilters={inShell} component={LegacyNewSessionRoute} />
      <Route component={LegacyServerLayout}>
        <Route path="/:dir" component={DirectoryLayout}>
          <Route path="/" component={() => <Navigate href="session" />} />
          <Route path="/session/:id?" component={SessionRoute} />
        </Route>
      </Route>
      <Show when={settings.general.newLayoutDesigns()}>
        <Route path="/" component={HomeRoute} />
        <Route
          path="/place/:id/*rest"
          component={() => (
            <RouteStage>
              <PlaceOutlet />
            </RouteStage>
          )}
        />
        <Route path="/code" component={() => <Navigate href="/" />} />
        <Route path="/work" component={() => <Navigate href="/" />} />
        <Route
          path="/cloud"
          component={() => (
            // The new design has no deploy console: a window last left there, or an old link to it, opens the start.
            <Show when={!inShell.dir()} fallback={<Navigate href="/" />}>
              <RouteStage>
                <CloudHome />
              </RouteStage>
            </Show>
          )}
        />
        <Route path="/canvas" component={() => <Navigate href="/" />} />
        <Route path="/parallel-workspaces" component={() => null} />
        <Route path="/parallel-workspaces/swarm/:swarmId" component={() => null} />
        <Route path="/parallel-workspaces/:workspaceId" component={() => null} />
        <Route path="/parallel-workspaces/:workspaceId/server/:serverKey/session/:id" component={TargetSessionRoute} />
        <Route path="/:dir/session/:id" component={LegacyTargetSessionRoute} />
      </Show>
      <Route path="/new-session" component={DraftRoute} />
      <Route path="/server/:serverKey/session/:id" component={TargetSessionRoute} />
    </>
  )
}

// "/" is Home, or the Signature Home while the flag is on: one static route, so flipping the flag never rebuilds the
// route table.
function HomeRoute() {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<NewHome />}>
      <RouteStage>
        <SignatureHome />
      </RouteStage>
    </Show>
  )
}

function LegacyTargetSessionRoute() {
  const global = useGlobal()
  const server = useServer()
  const tabs = useTabs()
  const params = useParams<{ id: string }>()
  // A stored tab may still name a server that has left the list: the tabs are cleaned up only after they are read.
  const open = () =>
    tabs.store
      .filter((item) => item.type === "session")
      .filter((item) => resolveRouteServer(global.servers.list(), item.server))

  return (
    <AddressDirectory>
      {() => (
        <Show when={tabs.ready()}>
          <Navigate href={sessionHref(legacySessionServer(open(), params.id, server.key), params.id)} />
        </Show>
      )}
    </AddressDirectory>
  )
}

// `/:dir/session` without a session is a new session's draft: /new-session?draftId=…
function LegacyNewSessionRoute() {
  const server = useServer()
  const tabs = useTabs()
  const [search] = useSearchParams<{ prompt?: string }>()

  return (
    <AddressDirectory>
      {(directory) => {
        createEffect(() => {
          if (!tabs.ready()) return
          untrack(() => tabs.newDraft({ server: server.key, directory }, search.prompt, { replace: true }))
        })
        return null
      }}
    </AddressDirectory>
  )
}
