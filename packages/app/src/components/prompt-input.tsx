import fuzzysort from "fuzzysort"
import { useFilteredList } from "@vectordevai/ui/hooks"
import { useSpring } from "@vectordevai/ui/motion-spring"
import {
  batch,
  createEffect,
  on,
  Component,
  Show,
  onCleanup,
  createMemo,
  createSignal,
  createResource,
  createUniqueId,
  Switch,
  Match,
  untrack,
  type Accessor,
  type JSX,
} from "solid-js"
import { createStore, type SetStoreFunction, type Store } from "solid-js/store"
import type { useLocal } from "@/context/local"
import { selectionFromLines, type SelectedLineRange, useFile } from "@/context/file"
import { ContentPart, DEFAULT_PROMPT, isPromptEqual, Prompt, usePrompt, ImageAttachmentPart } from "@/context/prompt"
import { useLayout } from "@/context/layout"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { useServerSync } from "@/context/server-sync"
import { codeReviewOffered } from "./settings-v2/code-review-model"
import { useComments } from "@/context/comments"
import { useTabs } from "@/context/tabs"
import { Button } from "@vectordevai/ui/button"
import { DockShellForm, DockTray } from "@vectordevai/ui/dock-surface"
import { Icon } from "@vectordevai/ui/icon"
import { ProviderIcon } from "@vectordevai/ui/provider-icon"
import { Tooltip, TooltipKeybind } from "@vectordevai/ui/tooltip"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { KeybindV2 } from "@vectordevai/ui/v2/keybind-v2"
import { MenuV2 } from "@vectordevai/ui/v2/menu-v2"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"
import { IconButton } from "@vectordevai/ui/icon-button"
import { Spinner } from "@vectordevai/ui/spinner"
import { Select } from "@vectordevai/ui/select"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useCommand } from "@/context/command"
import { Persist, persisted } from "@/utils/persist"
import { usePermission } from "@/context/permission"
import { usePlanMode } from "@/context/plan-mode"
import { useSettings } from "@/context/settings"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { createSessionTabs } from "@/pages/session/helpers"
import {
  createPill,
  createTextFragment,
  getCursorPosition,
  getTextLength,
  isNormalizedEditor,
  leavePill,
  parsePromptFromDOM,
  setCursorPosition,
  setRangeEdge,
} from "./prompt-input/editor-dom"
import { createPromptAttachments, filesComing } from "./prompt-input/attachments"
import { appendPromptText } from "./prompt-input/append-text"
import { ComputerMention } from "@/features/computer/mention"
import { ComputerMentionLookup } from "@/features/computer/mention-lookup"
import { ComputerSendGate } from "@/features/computer/send-gate"
import { Hands } from "@vectordevai/schema/hands"
import { findCovers } from "@vectordevai/session-ui/pierre/find-cover"
import { openComputerSetup } from "@/features/computer/open-setup"
import { supportsImageInput } from "@/utils/task-intelligence"
import { ACCEPTED_FILE_TYPES, pickAttachmentFiles } from "./prompt-input/files"
import {
  canNavigateHistoryAtCursor,
  navigatePromptHistory,
  prependHistoryEntry,
  type PromptHistoryComment,
  type PromptHistoryEntry,
  type PromptHistoryStoredEntry,
  promptLength,
} from "./prompt-input/history"
import {
  createPromptSubmit,
  isCommand,
  pastedIn,
  queues,
  rememberPaste,
  restorePastes,
  showZdrRefusal,
  followBox,
  terminalBox,
  type FollowupDraft,
  type ForegroundHold,
  type NewSessionWorktreeMade,
} from "./prompt-input/submit"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { isLive } from "@/features/background-tasks/subagent-model"
import { NO_HELPERS, helperTargets, type HelperTargets, type StopScope } from "@/features/background-tasks/stop-helpers"
import { watchLearned } from "@/features/memory/learned"
import { DialogFreeModelTraining } from "./dialog-free-model-training"
import { acceptFreeModelTraining, freeModelTrainingGate } from "@/utils/free-model-policy-notice"
import { PromptPopover, type AtOption, type SlashCommand } from "./prompt-input/slash-popover"
import { PromptContextItems } from "./prompt-input/context-items"
import { PromptImageAttachments } from "./prompt-input/image-attachments"
import { PromptRemember } from "./prompt-input/remember-chips"
import { documentKind, pasteKept, pasteName } from "./prompt-input/remember"
import { refusal, refusalLabel } from "./settings-v2/memory-documents-model"
import { ServerConnection } from "@/context/server"
import { PromptDragOverlay } from "./prompt-input/drag-overlay"
import { FreeModelStart } from "./prompt-input/free-model-start"
import { promptPlaceholder } from "./prompt-input/placeholder"
import { createPromptInputTransientState } from "./prompt-input/transient-state"
import { keepSettings, sameChoice, restoreSettings, type KeptSettings } from "@/signature/composer/kept-settings"
import { draftPicksKey, leavePicks, leftPicks } from "@/signature/composer/left-picks"
import {
  type ComposerMode,
  createComposerMode,
  createEffort,
  createSendState,
  createSpeed,
} from "./prompt-input/chip-state"
import { useSignature } from "@/signature/flag"
import { sessionPermissionRequest, sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import { SignatureComposerBox } from "@/signature/composer/box"
import {
  hasLoneChip,
  SignatureAttachments,
  SignatureContextChips,
  SignatureDropOverlay,
  SignatureResearchChips,
} from "@/signature/composer/box-rows"
import { SignatureDocuments } from "@/signature/screens/brain/in-session"
import { SignatureChipRow } from "@/signature/composer/chip-row"
import { SessionUsage } from "@/signature/header/usage"
import { SignatureDelegatePill, SignatureModelPill } from "@/signature/composer/suggestion-pill"
import { giveToBox } from "@/signature/composer/keep-keyboard"
import { SignatureWhere } from "@/signature/composer/where-chips"
import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import { useTypeBehind } from "@/utils/type-behind"
import { promptWords, same } from "@/components/prompt-input/submission-state"
import { typedMention } from "@/components/prompt-input/build-request-parts"
import {
  cloudDraft,
  cloudSession,
  setCloudDraft,
  setCloudSession,
  type CloudPlace,
} from "@/signature/composer/cloud-place"
import { SignatureZdrCard, zdrNote } from "@/signature/composer/zdr"
import { AT_ROWS, atOptionID, slashOptionID } from "@/signature/composer/popover"
import { slashCatalogue } from "@/signature/commands/slash-catalogue"
import {
  isVectors,
  rankSlash,
  releadPrompt,
  slashRows,
  slashSend,
  type SlashNote,
  type SlashRow,
} from "@/signature/commands/slash-model"
import { registerComposerActions } from "@/signature/commands/composer-actions"
import { OFF_STATE, lacksSize, modelsKeptOff, offInLocal } from "@/features/local/local-model"
import { DialogRunOnCloudComputer } from "@/features/cloud/hosted/hosted-composer"
import { openDoor } from "@/signature/frame/doors"
import { toaster } from "@vectordevai/ui/toast"
import { showToast } from "@/utils/toast"
import { dictationAvailable, dictationOff, startDictation, type DictationHandle } from "@/services/dictation"
import { DictationIndicator } from "@/components/dictation-indicator"
import { ImagePreview } from "@vectordevai/ui/image-preview"
import type { ReferenceInfo } from "@vectordevai/sdk/v2/client"
import { modelVariantDescription, modelVariantLabel, visibleModelVariants } from "@/context/model-variant"
import { pickerModelName } from "@/utils/provider-brand"
import type { UnreadQueue } from "@/features/followup/unread"
import { stopSignal, stopWaits } from "@/utils/stop-signal"
import { freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { detectParallelIntent } from "@/features/delegation/delegation"
import { holdsHandoff } from "@/utils/composer-handoff"
import { createOutcomes } from "@/features/economics/economics-repository"
import { recommendationAvailable, recommendModel } from "@/features/economics/economics-recommender"
import { categorizeTask } from "@/features/economics/task-categorizer"
import {
  DEPTHS,
  MODES,
  PLACEHOLDER as RESEARCH_PLACEHOLDER,
  PREVIEW,
  SCOPES,
  capLabel,
  hasResearch,
  scopeLabel,
  type Depth,
  type Mode,
} from "@/features/research/research-model"
import type { Research } from "@vectordevai/schema/research"
import { LocalStatusPill } from "@/features/local/status-pill"
import { HostedBar, HostedRunButton, useHostedComputer } from "@/features/cloud/hosted/hosted-composer"
import { useCloudInLocal } from "@/features/local/use-cloud-in-local"
import { useChatSettings } from "@/features/chat-settings"
import { useLocalStatus } from "@/features/local/use-local"
import { replyText, usePlanQuestion } from "@/features/research/use-plan-question"
import { useServerSDK } from "@/context/server-sdk"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { ZDR_CONFIRM_MS } from "@/features/zdr/ask"
import { useZdrStatus } from "@/features/zdr/use-zdr"
import { ZdrBanner, ZdrChip } from "@/features/zdr/zdr-chip"
import { ContextSizeNote, DialogContextSize } from "@/features/local/context-size"
import { readyNow, refusalOf } from "@/components/settings-v2/zdr-model"
import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import "@/features/research/research.css"

export type PromptInputState = ReturnType<typeof usePrompt>

export type PromptInputHistory = {
  entries: (mode: "normal" | "shell") => PromptHistoryStoredEntry[]
  add: (prompt: Prompt, mode: "normal" | "shell", comments: PromptHistoryComment[]) => void
}

export type PromptInputSubmission = {
  /** Without a scope, the Stop button setting decides. */
  abort: (scope?: StopScope) => Promise<void> | void
  /** `alternate`: Alt+Enter flips Steer and Queue for this one message. */
  handleSubmit: (event: Event, options?: { alternate?: boolean }) => Promise<void> | void
  /** Makes the draft's session with its words in the box, and sends nothing. */
  openUnsent?: (made: (sessionID: string) => void) => Promise<void>
  /** The first message of a new session is on its way: Send is busy and takes no other. */
  sending?: () => boolean
}

export type PromptInputControls = {
  agents: {
    available: { name: string; description?: string; hidden?: boolean; mode: string }[]
    options: string[]
    current: string
    loading: boolean
    /** They could not be read. */
    failed?: boolean
    visible: boolean
    select: (name: string | undefined) => void
  }
  model: {
    selection: ReturnType<typeof useLocal>["model"]
    paid: boolean
    loading: boolean
  }
  session: {
    id?: string
    tabs: {
      active: () => string | undefined
      all: () => string[]
      open: (tab: string) => void | Promise<void>
      setActive: (tab: string) => void
    }
    reviewPanel: {
      opened: () => boolean
      open: () => void
    }
  }
  /** Reads the agents and models again. */
  reload?: () => Promise<void>
  newLayoutDesigns: boolean
}

export function createPromptInputHistory(): PromptInputHistory {
  const [normal, setNormal] = createStore<PromptHistoryState>({ entries: [] })
  const [shell, setShell] = createStore<PromptHistoryState>({ entries: [] })
  return createPromptInputHistoryStore(normal, setNormal, shell, setShell)
}

type PromptHistoryState = { entries: PromptHistoryStoredEntry[] }

function createPromptInputHistoryStore(
  normal: Store<PromptHistoryState>,
  setNormal: SetStoreFunction<PromptHistoryState>,
  shell: Store<PromptHistoryState>,
  setShell: SetStoreFunction<PromptHistoryState>,
): PromptInputHistory {
  return {
    entries: (mode) => (mode === "shell" ? shell.entries : normal.entries),
    add(prompt, mode, comments) {
      const current = mode === "shell" ? shell : normal
      const setCurrent = mode === "shell" ? setShell : setNormal
      const next = prependHistoryEntry(current.entries, prompt, comments)
      if (next === current.entries) return
      setCurrent("entries", next)
    },
  }
}

function createPersistedPromptInputHistory() {
  const [normal, setNormal] = persisted(
    Persist.global("prompt-history", ["prompt-history.v1"]),
    createStore<PromptHistoryState>({ entries: [] }),
  )
  const [shell, setShell] = persisted(
    Persist.global("prompt-history-shell", ["prompt-history-shell.v1"]),
    createStore<PromptHistoryState>({ entries: [] }),
  )
  return createPromptInputHistoryStore(normal, setNormal, shell, setShell)
}

export interface PromptInputProps {
  class?: string
  variant?: "dock" | "new-session"
  state?: PromptInputState
  history?: PromptInputHistory
  submission?: PromptInputSubmission
  controls: PromptInputControls
  ref?: (el: HTMLDivElement) => void
  newSessionWorktree?: string
  onNewSessionWorktreeReset?: (draftID: string | undefined) => void
  onNewSessionWorktreeMade?: NewSessionWorktreeMade
  /** Whether a message sent now queues instead of steering; `alternate` is Alt+Enter, which flips the mode. */
  shouldQueue?: (alternate: boolean) => boolean
  queueWhileBlocked?: () => boolean
  onQueue?: (draft: FollowupDraft) => boolean | void
  onAbort?: () => void
  /** Keeps the messages a stopped run had not read. */
  unread?: (sessionID: string) => UnreadQueue
  onSubmit?: () => void
  toolbar?: JSX.Element
  /** Signature: the chips row's where group (host, project, branch). Left out, the composer shows its own. */
  where?: JSX.Element | ((cloud: CloudPlace) => JSX.Element)
  /** Signature: no where group, for a composer that sits where the host and project are already named. */
  compact?: boolean
  /**
   * Signature, New session: the page itself says how to connect a model, so the composer's own card for that stays
   * away, and a message that has no model to go to opens this instead.
   */
  connect?: () => void
  /**
   * Signature, New session: what a message still needs before it can go out. Send says so and opens it instead of
   * sending. `folder` means no project is chosen yet, so there are no files to mention either.
   */
  needs?: { tip: string; open: (settings: KeptSettings) => void; folder?: boolean }
  /**
   * What the chips showed when this message was held for want of a repository. They are set back as soon as the
   * composer has its models and agents, and until `onSettingsBack` nothing is sent. False: one of them cannot be had.
   */
  keptSettings?: KeptSettings
  onSettingsBack?: (all: boolean) => void
  /** The chips as they were left, once they are the person's again. */
  onSettingsLeft?: (settings: KeptSettings) => void
  /** Where the page is with the repository's agents and models, when it follows that itself. */
  reading?: "loading" | "failed" | "ready"
  /** A message that waited for `before` stays, because it or its model, agent or access is another one now. */
  onChanged?: () => void
  /**
   * The conversation while it is read for the first time. The session's model, agent and speed come with it, so no chip
   * guesses one while it is `coming`, and a message waits for its `arrival` and then goes out as if it had been here;
   * false when it cannot be read, and nothing is sent.
   */
  chat?: { coming: Accessor<boolean>; arrival: () => Promise<boolean> | undefined }
  /** Something the message must wait for, such as a branch switch; false when it failed, and nothing is sent. */
  before?: () => Promise<boolean> | undefined
  /**
   * A prompt handed to this composer to send as soon as models and agents have
   * loaded. It is sent only while the composer still holds exactly this text;
   * `true` sends whatever the composer holds.
   */
  autoSubmit?: string | true
  /** Called once when that automatic submission starts. */
  onAutoSubmit?: () => void
}

/** Waits for what a message must wait for, and for what was started meanwhile; false when one of them failed. */
async function settled(next: () => Promise<boolean> | undefined, running = next()): Promise<boolean> {
  if (!running) return true
  return (await running) ? settled(next) : false
}

const unpictured = (words: Prompt) => words.filter((part) => part.type !== "image")

/** What the "@" list matches the typed letters against. */
const AT_KEYS = ["display", "search"]

const EXAMPLES = [
  "prompt.example.1",
  "prompt.example.2",
  "prompt.example.3",
  "prompt.example.4",
  "prompt.example.5",
  "prompt.example.6",
  "prompt.example.7",
  "prompt.example.8",
  "prompt.example.9",
  "prompt.example.10",
  "prompt.example.11",
  "prompt.example.12",
  "prompt.example.13",
  "prompt.example.14",
  "prompt.example.15",
  "prompt.example.16",
  "prompt.example.17",
  "prompt.example.18",
  "prompt.example.19",
  "prompt.example.20",
  "prompt.example.21",
  "prompt.example.22",
  "prompt.example.23",
  "prompt.example.24",
  "prompt.example.25",
] as const

export const PromptInput: Component<PromptInputProps> = (props) => {
  const sdk = useSDK()

  const sync = useSync()
  const serverSync = useServerSync()
  const files = useFile()
  const prompt = props.state ?? usePrompt()
  const layout = useLayout()
  const comments = useComments()
  const dialog = useDialog()
  const command = useCommand()
  const permission = usePermission()
  const planMode = usePlanMode()
  const settings = useSettings()
  const language = useLanguage()
  const platform = usePlatform()
  // The cloud computer (WP A56): "Run on my cloud computer" and the bar that says Vector is using it.
  const cloudComputer = useHostedComputer(() => props.controls.session.id)
  const signature = useSignature()
  // Signature keeps the box on screen while a permission ask or a question waits for its answer. A message sent then
  // joins the queue behind that answer, as it does under a computer ask, instead of steering a turn that cannot take it.
  const asking = () =>
    signature() &&
    (!!sessionPermissionRequest(
      sync().data.session,
      sync().data.permission,
      props.controls.session.id,
      (item) => !permission.autoResponds(item, sdk().directory),
    ) ||
      !!sessionQuestionRequest(sync().data.session, sync().data.question, props.controls.session.id))
  // The same box stays under a waiting research plan, and there a plain message is the plan's reply.
  const plan = usePlanQuestion(() => props.controls.session.id)
  // The "/" and "@" list's id: the Signature editor names it in `aria-controls` while it is open.
  const popoverID = createUniqueId()
  const tabs = () => props.controls.session.tabs
  let editorRef!: HTMLDivElement
  let fileInputRef: HTMLInputElement | undefined
  let scrollRef!: HTMLDivElement
  let slashPopoverRef!: HTMLDivElement
  let restoreEndOnFocus = true

  const mirror = { input: false }
  const inset = 56
  const space = `${inset}px`

  createEffect(() => {
    if (planMode.enabled()) return
    if (props.controls.agents.current !== "plan") return

    const next = props.controls.agents.available.find(
      (agent) => agent.name !== "plan" && agent.mode !== "subagent" && !agent.hidden,
    )
    if (!next) return
    props.controls.agents.select(next.name)
  })

  const scrollCursorIntoView = () => {
    const container = scrollRef
    const selection = window.getSelection()
    if (!container || !selection || selection.rangeCount === 0) return

    const range = selection.getRangeAt(0)
    if (!editorRef.contains(range.startContainer)) return

    const cursor = getCursorPosition(editorRef)
    const length = promptLength(prompt.current().filter((part) => part.type !== "image"))
    if (cursor >= length) {
      container.scrollTop = container.scrollHeight
      return
    }

    const rect = range.getClientRects().item(0) ?? range.getBoundingClientRect()
    if (!rect.height) return

    const containerRect = container.getBoundingClientRect()
    const top = rect.top - containerRect.top + container.scrollTop
    const bottom = rect.bottom - containerRect.top + container.scrollTop
    const padding = 12

    if (top < container.scrollTop + padding) {
      container.scrollTop = Math.max(0, top - padding)
      return
    }

    if (bottom > container.scrollTop + container.clientHeight - inset) {
      container.scrollTop = bottom - container.clientHeight + inset
    }
  }

  const queueScroll = (count = 2) => {
    requestAnimationFrame(() => {
      scrollCursorIntoView()
      if (count > 1) queueScroll(count - 1)
    })
  }

  const activeFileTab = createSessionTabs({
    tabs,
    pathFromTab: files.pathFromTab,
    normalizeTab: (tab) => (tab.startsWith("file://") ? files.tab(tab) : tab),
  }).activeFileTab

  const commentInReview = (path: string) => {
    const sessionID = props.controls.session.id
    if (!sessionID) return false

    const diffs = sync().data.session_diff[sessionID]
    if (!diffs) return false
    return diffs.some((diff) => diff.file === path)
  }

  const openComment = (item: { path: string; commentID?: string; commentOrigin?: "review" | "file" }) => {
    if (!item.commentID) return

    const focus = { file: item.path, id: item.commentID }
    comments.setActive(focus)

    const queueCommentFocus = (attempts = 6) => {
      const schedule = (left: number) => {
        requestAnimationFrame(() => {
          comments.setFocus({ ...focus })
          if (left <= 0) return
          requestAnimationFrame(() => {
            const current = comments.focus()
            if (!current) return
            if (current.file !== focus.file || current.id !== focus.id) return
            schedule(left - 1)
          })
        })
      }

      schedule(attempts)
    }

    const wantsReview = item.commentOrigin === "review" || (item.commentOrigin !== "file" && commentInReview(item.path))
    if (wantsReview) {
      if (!props.controls.session.reviewPanel.opened()) props.controls.session.reviewPanel.open()
      layout.fileTree.setTab("changes")
      tabs().setActive("review")
      queueCommentFocus()
      return
    }

    if (!props.controls.session.reviewPanel.opened()) props.controls.session.reviewPanel.open()
    layout.fileTree.setTab("all")
    const tab = files.tab(item.path)
    void tabs().open(tab)
    tabs().setActive(tab)
    void Promise.resolve(files.load(item.path)).finally(() => queueCommentFocus())
  }

  const recent = createMemo(() => {
    const all = tabs().all()
    const active = activeFileTab()
    const order = active ? [active, ...all.filter((x) => x !== active)] : all
    const seen = new Set<string>()
    const paths: string[] = []

    for (const tab of order) {
      const path = files.pathFromTab(tab)
      if (!path) continue
      if (seen.has(path)) continue
      seen.add(path)
      paths.push(path)
    }

    return paths
  })
  const info = createMemo(() => (props.controls.session.id ? sync().session.get(props.controls.session.id) : undefined))
  const working = createMemo(() => sync().data.session_working(props.controls.session.id ?? ""))
  const imageAttachments = createMemo(() =>
    prompt.current().filter((part): part is ImageAttachmentPart => part.type === "image"),
  )
  const loneChip = createMemo(() => signature() && hasLoneChip(imageAttachments()))

  const [store, setStore] = createPromptInputTransientState(
    () => prompt.capture(),
    Math.floor(Math.random() * EXAMPLES.length),
  )
  const buttonsSpring = useSpring(() => (store.mode === "normal" ? 1 : 0), { visualDuration: 0.2, bounce: 0 })
  const motion = (value: number) => ({
    opacity: value,
    transform: `scale(${0.98 + value * 0.02})`,
    filter: `blur(${(1 - value) * 2}px)`,
    "pointer-events": value > 0.5 ? ("auto" as const) : ("none" as const),
  })
  const buttons = createMemo(() => motion(buttonsSpring()))
  const shell = createMemo(() => motion(1 - buttonsSpring()))
  const control = createMemo(() => ({ height: "28px", ...buttons() }))

  const commentCount = createMemo(() => {
    if (store.mode === "shell") return 0
    return prompt.context.items().filter((item) => !!item.comment?.trim()).length
  })
  // While the agent is busy, Enter either steers the running turn or queues the message; slash commands and shell input
  // always queue. `send` says which one Enter does ("Send" or "Queue"), and when the button stops the turn instead.
  const send = createSendState({
    working,
    text: () =>
      prompt
        .current()
        .map((part) => ("content" in part ? part.content : ""))
        .join(""),
    // A picture beside a terminal command waits for the next message.
    images: () => (store.mode === "shell" ? 0 : imageAttachments().length),
    comments: commentCount,
    queues: (text) =>
      queues(props.shouldQueue, {
        alternate: false,
        command: store.mode === "shell" || isCommand(text, sync().data.command),
      }),
  })
  // The live background helpers under the root session: the Stop menu's "Stop including helpers (N)" and the toast after
  // a main-only Stop. A subagent's own page shows none; workspace tasks are never counted.
  const backgroundTasks = useBackgroundTasks()
  const helpers = createMemo<HelperTargets>(() => {
    const id = props.controls.session.id
    if (!backgroundTasks || !id || backgroundTasks.rootID() !== id) return NO_HELPERS
    return helperTargets(backgroundTasks.cards().flatMap((card) => card.agents))
  })
  // The root's subagents running in the foreground hold its turn, so a steer waits for them (5.I.1). Move to background
  // is offered for the ones this engine can move.
  const foreground = createMemo<ForegroundHold | undefined>(() => {
    const id = props.controls.session.id
    const tasks = backgroundTasks
    if (!tasks || !id || tasks.rootID() !== id) return undefined
    const agents = tasks
      .cards()
      .flatMap((card) => card.agents)
      .filter(
        (agent) =>
          !agent.background &&
          isLive(agent.status) &&
          (!agent.task || (agent.task.source === "subagent" && agent.task.parentSessionID === id)),
      )
    if (agents.length === 0) return undefined
    const movable = tasks.promoteBlocked(agents) ? [] : tasks.promotable(agents)
    if (movable.length === 0) return {}
    // A toast clicked after the user opened another conversation moves nothing.
    return { promote: () => (tasks.rootID() === id ? tasks.promote(movable) : Promise.resolve(false)) }
  })
  const tip = () => {
    if (send.stopping()) {
      return (
        <div class="flex items-center gap-2">
          <span>{language.t("prompt.action.stop")}</span>
          <span class="text-icon-base text-12-medium text-[10px]!">{language.t("common.key.esc")}</span>
        </div>
      )
    }

    return (
      <div class="flex items-center gap-2">
        <span>{language.t(send.queueing() ? "prompt.action.queue" : "prompt.action.send")}</span>
        <Icon name="enter" size="small" class="text-icon-base" />
      </div>
    )
  }
  const [listening, setListening] = createSignal(false)
  const [transcribing, setTranscribing] = createSignal(false)
  const [recordingLevel, setRecordingLevel] = createSignal(0)
  let dictation: DictationHandle | undefined
  let dictationStarting = false
  let voiceDisposed = false
  const appendTranscript = (box: ReturnType<typeof prompt.capture>, text: string, terminal: boolean) => {
    const next = appendPromptText(box.current(), text)
    if (!next) return
    // Said for the agent: no part of a command that was begun while the words were being read.
    if (!terminal) box.setShell(false)
    box.set(next.prompt, next.cursor)
    if (voiceDisposed || prompt.capture() !== box) return
    requestAnimationFrame(() => {
      if (voiceDisposed || prompt.capture() !== box) return
      editorRef?.focus()
      if (editorRef) setCursorPosition(editorRef, next.cursor)
    })
  }
  const micAvailable = createMemo(() => dictationAvailable())
  const micOff = () => dictationOff(zdr.hold(zdrStarted))
  // Turned on while the browser listens: nothing more of what is said goes to it.
  createEffect(() => {
    if (!micOff()) return
    dictation?.cancel()
    dictation = undefined
  })

  // One engine per runtime, chosen by the shared dictation service: desktop
  // always records natively and transcribes on-device with Whisper (Electron's
  // SpeechRecognition engine always fails with "network"); web uses the
  // browser's SpeechRecognition.
  const startVoiceInput = async () => {
    if (transcribing()) return
    if (dictation) {
      dictation.stop()
      return
    }
    if (dictationStarting) return
    dictationStarting = true
    // The words are for the box they were spoken for, wherever the page is by the time they are read.
    const spoken = followBox(prompt.capture())
    const terminal = store.mode === "shell"
    try {
      const handle = await startDictation({
        hold: () => zdr.holdNow(zdrStarted),
        onState: (state) => {
          if (voiceDisposed) return
          setListening(state === "listening")
          setTranscribing(state === "transcribing")
          if (state !== "listening") setRecordingLevel(0)
        },
        onLevel: setRecordingLevel,
        onFinal: (text) => {
          dictation = undefined
          setRecordingLevel(0)
          appendTranscript(spoken.take(), text, terminal)
        },
        onError: (message) => {
          dictation = undefined
          setRecordingLevel(0)
          spoken.take()
          // Also after the page was left: what was said is gone, and nothing else would say so.
          showToast({ title: "Dictation", description: message })
        },
      })
      // Left before the microphone was on: nothing was said yet.
      if (voiceDisposed || prompt.capture() !== spoken.box()) {
        handle?.cancel()
        return
      }
      dictation = handle
      // The Signature box shows a pill with its own Stop in the microphone's place, which says it all.
      if (handle && globalThis.window?.api && !signature()) {
        showToast({ title: "Listening", description: "Tap the microphone again when you are finished." })
      }
    } finally {
      dictationStarting = false
    }
  }

  // The microphone does not go along to another box; what was said until then still comes to its own.
  createEffect(
    on(
      () => prompt.capture(),
      () => dictation?.stop(),
      { defer: true },
    ),
  )
  onCleanup(() => {
    voiceDisposed = true
    dictation?.stop()
    dictation = undefined
  })

  const contextItems = createMemo(() => {
    const items = prompt.context.items()
    if (store.mode !== "shell") return items
    return items.filter((item) => !item.comment?.trim())
  })

  const hasUserPrompt = createMemo(() => {
    const sessionID = props.controls.session.id
    if (!sessionID) return false
    const messages = sync().data.message[sessionID]
    if (!messages) return false
    return messages.some((m) => m.role === "user")
  })

  const history = props.history ?? createPersistedPromptInputHistory()

  // Parallel-delegation suggestion: cheap to compute (skipped entirely in
  // shell mode) and purely additive — it never intercepts submit, only
  // offers to hand the current prompt to Parallel Workspaces.
  const delegationPromptText = createMemo(() => {
    if (store.mode === "shell") return ""
    return prompt
      .current()
      .map((part) => ("content" in part ? part.content : ""))
      .join("")
  })
  const delegationIntent = createMemo(() => {
    const text = delegationPromptText()
    if (!text) return undefined
    return detectParallelIntent(text)
  })
  const [delegationDismissedFor, setDelegationDismissedFor] = createSignal("")
  const showDelegationChip = createMemo(() => {
    if (!props.controls.newLayoutDesigns) return false
    if (!delegationIntent()) return false
    return delegationDismissedFor() !== delegationPromptText()
  })
  const dismissDelegation = () => setDelegationDismissedFor(delegationPromptText())
  const delegateToParallel = () => {
    const intent = delegationIntent()
    if (!intent) return
    globalThis.window?.dispatchEvent(
      new CustomEvent("vector:delegate-parallel", { detail: { missions: intent.missions } }),
    )
    setDelegationDismissedFor(delegationPromptText())
  }

  // Recommend only available models with enough completed or positively validated work.
  // Execution failures remain in the ranking evidence; completion itself does not imply passing checks.
  const taskCategory = createMemo(() => categorizeTask(delegationPromptText()))
  const economicsOutcomes = createOutcomes(() => sdk().directory)
  const recommendationModels = createMemo(() =>
    props.controls.model.selection
      .list()
      .map((model) => ({
        providerID: model.provider.id,
        modelID: model.id,
        variants: visibleModelVariants(Object.keys(model.variants ?? {})),
      }))
      .filter((model) => props.controls.model.selection.visible(model)),
  )
  const modelRecommendation = createMemo(() =>
    recommendModel(economicsOutcomes() ?? [], taskCategory(), 3, recommendationModels()),
  )
  const recommendedModel = () => {
    const rec = modelRecommendation()
    return props.controls.model.selection
      .list()
      .find((model) => model.provider.id === rec?.provider && model.id === rec?.model)
  }
  const recommendedTraining = () => {
    const model = recommendedModel()
    return model && freeModelTrainingLabel(model)
  }
  const [recommendationDismissedFor, setRecommendationDismissedFor] = createSignal("")
  const recommendationDiffersFromCurrent = createMemo(() => {
    const rec = modelRecommendation()
    if (!rec) return false
    const current = props.controls.model.selection.current()
    return (
      current?.provider?.id !== rec.provider ||
      current?.id !== rec.model ||
      props.controls.model.selection.variant.current() !== rec.variant
    )
  })
  const recommendationKey = createMemo(() =>
    JSON.stringify([
      taskCategory(),
      modelRecommendation()?.provider,
      modelRecommendation()?.model,
      modelRecommendation()?.variant,
    ]),
  )
  const showRecommendationChip = createMemo(() => {
    if (!props.controls.newLayoutDesigns) return false
    if (!modelRecommendation()) return false
    if (!recommendationDiffersFromCurrent()) return false
    return recommendationDismissedFor() !== recommendationKey()
  })
  const dismissRecommendation = () => setRecommendationDismissedFor(recommendationKey())
  const useRecommendedModel = () => {
    const rec = modelRecommendation()
    if (!rec || !recommendationAvailable(rec, recommendationModels())) return
    props.controls.model.selection.set(
      { providerID: rec.provider, modelID: rec.model, variant: rec.variant },
      { recent: true },
    )
    dismissRecommendation()
  }

  const suggest = createMemo(() => !hasUserPrompt())

  // Vector Local as this chat's engine holds it, for the pill, the Mode menu and the image check on send.
  const serverSDK = useServerSDK()
  const localMode = useLocalStatus({ sdk: serverSDK })
  const cloudInLocal = useCloudInLocal()
  // Zero data retention as the engine holds it, for the chip, the banner and Send. A conversation that started under it
  // stays under it (its `vector.zdr` metadata) after it is turned off.
  const zdr = useZdrStatus({ directory: () => sdk().directory, sdk: serverSDK })
  const zdrSticky = () => info()?.metadata?.[ZDR_STICKY_METADATA] !== undefined
  // The same, for what the app itself would send out: not known until the conversation is loaded.
  const zdrStarted = () => (props.controls.session.id && !info() ? undefined : zdrSticky())
  // While zero data retention is on the engine lists only Ready models, so a saved free model resolves to nothing:
  // the saved choice stands in, so the banner names it.
  const selectedKey = () => {
    const current = props.controls.model.selection.current()
    return current
      ? { providerID: current.provider.id, modelID: current.id }
      : props.controls.model.selection.selected()
  }
  // Why the selected model cannot be sent to under zero data retention: Send is off and the banner says why. No model
  // resolves until the provider list loads, so an empty choice holds Send only after that.
  const zdrHeld = createMemo(() => {
    if (store.mode === "shell") return undefined
    const key = selectedKey()
    if (!key && !sync().data.provider_loaded) return undefined
    return refusalOf(zdr.status(), zdrSticky(), key)
  })
  // The message whose send waits for the engine to say what zero data retention allows: the composer says so until then,
  // unless the draft changed or became a shell command, which keeps it here, or another conversation is open.
  const [zdrWaiting, setZdrWaiting] = createSignal<{ message: Prompt; target: ReturnType<typeof prompt.capture> }>()
  const zdrWaits = () => {
    if (store.mode === "shell" && !planMode.enabled()) return false
    const waiting = zdrWaiting()
    if (!waiting || zdr.answer() !== "reading") return false
    return waiting.target === prompt.capture() && isPromptEqual(waiting.message, prompt.current())
  }
  const chatSettings = useChatSettings()
  const openZdrSettings = () => chatSettings("zdr")
  const zdrChosen = { at: -Infinity }
  const useZdrModel = (model: { providerID: string; modelID: string }) => {
    zdrChosen.at = performance.now()
    props.controls.model.selection.set({ providerID: model.providerID, modelID: model.modelID })
  }
  const zdrSend = () => {
    const status = zdr.status()
    if (!status) return undefined
    return {
      refusal: (model?: { providerID: string; modelID: string }) =>
        refusalOf(status, zdrSticky(), model ?? selectedKey()),
      ready: (model?: { providerID: string; modelID: string }) => readyNow(status, model ?? selectedKey()),
      use: useZdrModel,
      settings: () => void openZdrSettings(),
    }
  }
  // Where the engine says the selected model's requests go: on a server someone hosts (this computer, the user's network
  // or the Vector Local list) Fast is hidden, and a research cap is a step count only when the engine counts the
  // model's steps as having no per-token price.
  const hosted = createMemo(() => props.controls.model.selection.hosted())
  // A model on a model server with no context size gets no message (the quick lane aside): the note says so and leads
  // to the field, and so does sending.
  const lacking = (key?: { providerID: string; modelID: string }) => {
    const selection = props.controls.model.selection
    const model = key
      ? selection.list().find((item) => item.provider.id === key.providerID && item.id === key.modelID)
      : selection.current()
    return model && selection.hosted(key) && lacksSize(model) ? model : undefined
  }
  const askSize = (model = lacking()) => {
    if (!model) return
    const client = sdk().client
    void dialog.show(() => (
      <DialogContextSize
        client={client}
        model={{ providerID: model.provider.id, modelID: model.id, name: model.name }}
      />
    ))
  }
  const sessionTitle = (id: string) => sync().data.session.find((item) => item.id === id)?.title
  // Settings is a page in the new design: what was picked here is there again after it.
  const [search] = useSearchParams<{ draftId?: string; prompt?: string }>()
  const picksKey = () => {
    if (!signature()) return undefined
    const draftID = props.controls.session.id ? undefined : search.draftId
    if (!draftID) return props.controls.session.id
    return draftPicksKey(draftID, ServerConnection.key(serverSDK().server), sdk().directory)
  }
  const picksLeft = () => leftPicks(picksKey() ?? "")
  const leave = (picks: Parameters<typeof leavePicks>[1]) => {
    const key = picksKey()
    if (key) leavePicks(key, picks)
  }
  // The speed (Normal, Quick, Fast, Deep research) is per session; see createSpeed for what is remembered.
  const speed = createSpeed({
    sessionID: () => props.controls.session.id,
    directory: () => sdk().directory,
    hosted: () => hosted() !== undefined,
    research: () => hasResearch(sync().data.agent),
    messages: (id) => sync().data.message?.[id],
    shell: () => store.mode === "shell",
    left: {
      on: signature,
      get: () => picksLeft().speed,
      set: (speed) => leave({ speed }),
      parts: (id) => sync().data.part?.[id],
    },
  })
  // Quick answers with a hidden agent, which runs without a context size.
  const unsized = createMemo(() => (store.mode !== "shell" && speed.value() !== "quick" ? lacking() : undefined))
  const [researchDepth, setResearchDepth] = createSignal<Depth>(picksLeft().depth ?? "auto")
  const [researchScope, setResearchScope] = createSignal<Research.Scope>(picksLeft().scope ?? "web+brain")
  createEffect(on([researchDepth, researchScope], ([depth, scope]) => leave({ depth, scope }), { defer: true }))
  const researchCap = createMemo(() =>
    capLabel({
      depth: researchDepth(),
      local: hosted()?.local === true,
      codium: Billing.isCodium(props.controls.model.selection.current()?.provider?.id),
      own: sync().data.config.budget?.run,
      limits: sync().data.config.research?.limits,
    }),
  )
  const placeholder = createMemo(() =>
    store.mode !== "shell" && speed.value() === "research" && !commentCount()
      ? RESEARCH_PLACEHOLDER
      : promptPlaceholder({
          mode: store.mode,
          commentCount: commentCount(),
          example: suggest() ? (store.mode === "shell" ? "git status" : language.t(EXAMPLES[store.placeholder])) : "",
          suggest: suggest(),
          t: (key, params) => language.t(key as Parameters<typeof language.t>[0], params as never),
        }),
  )

  const historyComments = () => {
    const byID = new Map(comments.all().map((item) => [`${item.file}\n${item.id}`, item] as const))
    return prompt.context.items().flatMap((item) => {
      if (item.type !== "file") return []
      const comment = item.comment?.trim()
      if (!comment) return []

      const selection = item.commentID ? byID.get(`${item.path}\n${item.commentID}`)?.selection : undefined
      const nextSelection =
        selection ??
        (item.selection
          ? ({
              start: item.selection.startLine,
              end: item.selection.endLine,
            } satisfies SelectedLineRange)
          : undefined)
      if (!nextSelection) return []

      return [
        {
          id: item.commentID ?? item.key,
          path: item.path,
          selection: { ...nextSelection },
          comment,
          time: item.commentID ? (byID.get(`${item.path}\n${item.commentID}`)?.time ?? Date.now()) : Date.now(),
          origin: item.commentOrigin,
          preview: item.preview,
          diff: item.diff,
        } satisfies PromptHistoryComment,
      ]
    })
  }

  const applyHistoryComments = (items: PromptHistoryComment[]) => {
    const noted = items.filter((item) => !item.diff)
    comments.replace(
      noted.map((item) => ({
        id: item.id,
        file: item.path,
        selection: { ...item.selection },
        comment: item.comment,
        time: item.time,
      })),
    )
    prompt.context.replaceComments(
      items.map((item) => ({
        type: "file" as const,
        path: item.path,
        selection: selectionFromLines(item.selection),
        comment: item.comment,
        commentID: item.diff ? undefined : item.id,
        commentOrigin: item.origin,
        preview: item.preview,
        diff: item.diff,
      })),
    )
  }

  const applyHistoryPrompt = (entry: PromptHistoryEntry, position: "start" | "end") => {
    // A command takes the place of the words only: the pictures and the comments wait for the next message.
    const command = store.mode === "shell"
    const p = command ? [...entry.prompt.filter((part) => part.type !== "image"), ...imageAttachments()] : entry.prompt
    const length = position === "start" ? 0 : promptLength(p)
    setStore("applyingHistory", true)
    if (!command) applyHistoryComments(entry.comments)
    prompt.set(p, length)
    requestAnimationFrame(() => {
      editorRef.focus()
      setCursorPosition(editorRef, length)
      setStore("applyingHistory", false)
      queueScroll()
    })
  }

  const getCaretState = () => {
    const selection = window.getSelection()
    const textLength = promptLength(prompt.current())
    if (!selection || selection.rangeCount === 0) {
      return { collapsed: false, cursorPosition: 0, textLength }
    }
    const anchorNode = selection.anchorNode
    if (!anchorNode || !editorRef.contains(anchorNode)) {
      return { collapsed: false, cursorPosition: 0, textLength }
    }
    return {
      collapsed: selection.isCollapsed,
      cursorPosition: getCursorPosition(editorRef),
      textLength,
    }
  }

  const escBlur = () => platform.platform === "desktop" && platform.os === "macos"

  const pick = () => {
    pickAttachmentFiles({
      picker: platform.openAttachmentPickerDialog,
      directory: () => sdk().directory,
      fallback: () => fileInputRef?.click(),
      onFile: addAttachment,
      onError: (error) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: error instanceof Error ? error.message : String(error),
        }),
    })
  }

  /** The box remembers with its words that they are a terminal command, so they never come back as a message. */
  const changeMode = (mode: "normal" | "shell") =>
    batch(() => {
      prompt.capture().setShell(mode === "shell")
      setStore("mode", mode)
    })
  // An empty box that is left, or opened, is a message box.
  createEffect(() => {
    const box = prompt.capture()
    if (!prompt.ready()) return
    const tidy = () => {
      if (!box.dirty()) box.setShell(false)
    }
    untrack(tidy)
    onCleanup(tidy)
  })
  // Follows the box, also when another window or the page changes it. Only what the person does here writes to it.
  createEffect(() => {
    const box = prompt.capture()
    if (!prompt.ready()) return
    const mode = box.terminal() ? "shell" : "normal"
    if (untrack(() => store.mode) !== mode) setStore("mode", mode)
  })

  const setMode = (mode: "normal" | "shell") => {
    if (mode === "shell" && planMode.enabled()) {
      showToast({
        title: "Plan Mode is on",
        description: "Exit Plan Mode before running shell commands.",
      })
      return
    }
    changeMode(mode)
    setStore("popover", null)
    requestAnimationFrame(() => editorRef?.focus())
  }

  const shellModeKey = "mod+shift+x"
  const normalModeKey = "mod+shift+e"

  command.register("prompt-input", () => [
    {
      id: "file.attach",
      title: language.t("prompt.action.attachFile"),
      category: language.t("command.category.file"),
      keybind: "mod+u",
      disabled: store.mode !== "normal",
      onSelect: pick,
    },
    {
      id: "prompt.mode.shell",
      title: language.t("command.prompt.mode.shell"),
      category: language.t("command.category.session"),
      keybind: shellModeKey,
      disabled: store.mode === "shell" || planMode.enabled(),
      onSelect: () => setMode("shell"),
    },
    {
      id: "prompt.mode.normal",
      title: language.t("command.prompt.mode.normal"),
      category: language.t("command.category.session"),
      keybind: normalModeKey,
      disabled: store.mode === "normal",
      onSelect: () => setMode("normal"),
    },
  ])

  const closePopover = () => setStore("popover", null)
  // One file search per @ query while the popover is open, the files last found, and the query the list is for.
  let fileSearch: { query: string; paths: Promise<string[]> } | undefined
  const [filesFound, setFilesFound] = createSignal<{ query: string; paths: string[]; search: typeof fileSearch }>()
  const listed = { typed: "", shown: "" }

  const resetHistoryNavigation = (force = false) => {
    if (!force && (store.historyIndex < 0 || store.applyingHistory)) return
    setStore("historyIndex", -1)
    setStore("savedPrompt", null)
  }

  const clearEditor = () => {
    editorRef.innerHTML = ""
  }

  const setEditorText = (text: string) => {
    clearEditor()
    editorRef.textContent = text
  }

  const focusEditorEnd = () => {
    const place = () => {
      editorRef.focus()
      const range = document.createRange()
      const selection = window.getSelection()
      range.selectNodeContents(editorRef)
      range.collapse(false)
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    // At once, or a letter typed before the next frame would stand in front of the text.
    place()
    requestAnimationFrame(place)
  }

  const currentCursor = () => {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0 || !editorRef.contains(selection.anchorNode)) return null
    return getCursorPosition(editorRef)
  }

  // The draft knows where the caret was after the last change of its words, not where an arrow key or a press took it
  // since. That is kept here when the box loses the keyboard, and holds for these words only.
  let caretLeft: { draft: ReturnType<typeof prompt.capture>; words: string; at: number } | undefined
  const caret = () =>
    caretLeft && caretLeft.draft === prompt.capture() && caretLeft.words === promptWords(prompt.current())
      ? caretLeft.at
      : (prompt.cursor() ?? promptLength(prompt.current()))

  const surfaceInFocus = () =>
    document.activeElement?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')

  const restoreFocus = () => {
    const from = surfaceInFocus()
    requestAnimationFrame(() => {
      // On a slow computer the person can have opened the next menu before this frame: taking its focus closes it, and
      // what they type for it lands in the message.
      const now = surfaceInFocus()
      if (signature() && now && now !== from && !now.contains(editorRef)) return
      const cursor = (document.activeElement === editorRef ? currentCursor() : null) ?? caret()
      editorRef.focus()
      setCursorPosition(editorRef, cursor)
      queueScroll()
    })
  }

  /**
   * Takes a tile or a chip out of the box, with the button that was pressed: by keyboard, the words have it next. A
   * second Enter was meant for the button, so it does not send them.
   */
  const removing = (run: () => void) => {
    const keyboard = document.activeElement?.matches(":focus-visible")
    run()
    if (!keyboard) return
    restoreFocus()
    requestAnimationFrame(() => giveToBox(editorRef))
  }
  const removeItem = (item: ReturnType<typeof contextItems>[number]) =>
    removing(() => {
      if (item.commentID) comments.remove(item.path, item.commentID)
      prompt.context.remove(item.key)
    })

  const handleFocus = () => {
    if (!restoreEndOnFocus) {
      // A menu's search field took the caret, and the browser gives it back at the start. A press puts it where it lands
      // after this. Words that are still selected, as after a look at another window, stay so.
      if (currentCursor() !== null && !window.getSelection()?.isCollapsed) return
      setCursorPosition(editorRef, caret())
      return
    }
    restoreEndOnFocus = false
    const over = new AbortController()
    const restore = () => {
      if (document.activeElement !== editorRef) return
      setCursorPosition(editorRef, caret())
      queueScroll()
    }
    const settle = () => {
      if (over.signal.aborted) return
      over.abort()
      restore()
    }
    // Now, for a key pressed on the page: it moves the focus here and is written before the next frame. And in that
    // frame, for a press with the pointer, which puts the caret where it landed after this. Or with the next key, if
    // the frame comes later than that: the caret is where the person took it from then on.
    restore()
    editorRef.addEventListener("keydown", settle, { capture: true, signal: over.signal })
    requestAnimationFrame(settle)
  }

  const renderEditorWithCursor = (parts: Prompt) => {
    const cursor = currentCursor()
    const empty = !editorRef.textContent?.replace(/\u200B/g, "")
    renderEditor(parts)
    // Written in the other copy of the app, in front of this one: the caret is where it was left there. So it is for
    // words that come into an empty box, as those typed while a first message opened its session: more may follow them.
    const there = empty || !document.hasFocus() ? prompt.cursor() : undefined
    if (cursor !== null) setCursorPosition(editorRef, there ?? cursor)
  }

  createEffect(() => {
    props.controls.session.id
    if (props.controls.session.id) return
    if (!suggest()) return
    const interval = setInterval(() => {
      setStore("placeholder", (prev) => (prev + 1) % EXAMPLES.length)
    }, 6500)
    onCleanup(() => clearInterval(interval))
  })

  const [composing, setComposing] = createSignal(false)
  const isImeComposing = (event: KeyboardEvent) => event.isComposing || composing() || event.keyCode === 229

  const handleBlur = () => {
    const at = currentCursor()
    if (at !== null) caretLeft = { draft: prompt.capture(), words: promptWords(prompt.current()), at }
    closePopover()
    setComposing(false)
  }

  const handleCompositionStart = () => {
    setComposing(true)
  }

  const handleCompositionEnd = () => {
    setComposing(false)
    requestAnimationFrame(() => {
      if (composing()) return
      reconcile(prompt.current().filter((part) => part.type !== "image"))
    })
  }

  const referenceDescription = (reference: ReferenceInfo) =>
    reference.source.type === "git" ? reference.source.repository : reference.source.path

  const referenceList = createMemo(() =>
    sync()
      .data.reference.filter((reference) => !reference.hidden)
      .map(
        (reference): AtOption => ({
          type: "reference",
          name: reference.name,
          path: reference.path,
          display: reference.name,
          description: reference.description ?? referenceDescription(reference),
        }),
      ),
  )

  const agentList = createMemo(() =>
    props.controls.agents.available
      .filter((agent) => !agent.hidden && agent.mode !== "primary")
      .map(
        (agent): AtOption => ({
          type: "agent",
          name: agent.name,
          display: agent.name,
          description: agent.description,
        }),
      ),
  )

  const mcpResourceList = createMemo(() =>
    Object.values(sync().data.mcp_resource).map(
      (resource): AtOption => ({
        type: "resource",
        name: resource.name,
        uri: resource.uri,
        client: resource.client,
        display: resource.name,
        description: resource.description,
        mime: resource.mimeType,
      }),
    ),
  )

  // The Computer group exists only on a desktop that supports Hands. Its rows come from a debounced lookup that the
  // popover drives; nothing is read until the popover opens.
  const computer = platform.computer?.supported ? platform.computer : undefined
  const [computerRows, setComputerRows] = createStore<ComputerMentionLookup.State>({ apps: [] })
  let computerDisposed = false
  const mentionLookup = computer
    ? ComputerMentionLookup.create({
        computer,
        publish: (state) => setComputerRows({ readiness: state.readiness, apps: state.apps }),
      })
    : undefined
  onCleanup(() => {
    computerDisposed = true
    mentionLookup?.dispose()
  })
  // However the popover closes, late app answers are dropped and the next opening starts fresh.
  createEffect(
    on(
      () => store.popover,
      (popover) => {
        if (popover === "at") return
        mentionLookup?.close()
        fileSearch = undefined
      },
    ),
  )
  // The engine that would get the message can refuse Hands whatever this computer says (another computer's engine, for
  // example). Asked when a list opens, as readiness is; no answer yet shows no state.
  const [engineRefusal, setEngineRefusal] = createSignal<{ client: unknown; key?: ComputerSendGate.RefusalKey }>()
  const readHandsRefusal = async () => {
    if (!mentionLookup || !signature()) return
    const client = sdk().client
    const readiness = await mentionLookup.refresh()
    const key = await ComputerSendGate[readiness.ready ? "engine" : "beyondSetup"](client)
    const known = engineRefusal()
    if (computerDisposed || (known?.client === client && known?.key === key)) return
    setEngineRefusal({ client, key })
  }
  /** What stops Hands here and setup cannot fix. */
  const handsRefusal = createMemo((): ComputerSendGate.RefusalKey | "computer.availability.guest" | undefined => {
    if (localMode.guest()) return "computer.availability.guest"
    const readiness = computerRows.readiness
    if (!readiness) return undefined
    if (readiness.blocked && !ComputerSendGate.needsSetup(readiness)) return readiness.blocked
    const refusal = engineRefusal()
    return refusal?.client === sdk().client ? refusal.key : undefined
  })
  const showHandsRefusal = (key: NonNullable<ReturnType<typeof handsRefusal>>) =>
    showToast({ title: language.t(key, { name: Hands.NAME, mention: Hands.MENTION }), variant: "error" })
  // The row's label waits for this composer's first readiness read, so it never shows the wrong one. What setup cannot
  // fix shows its own sentence instead of "Off — set it up".
  const computerList = createMemo((): AtOption[] => {
    const readiness = computerRows.readiness
    if (!computer || !readiness) return []
    const blocked = handsRefusal()
    const option = ComputerMention.featureOption({ ready: readiness.ready && !blocked, supported: true, blocked })
    return option ? [option] : []
  })
  const slashNotes = createMemo((): Record<string, SlashNote | undefined> => {
    const local = localMode.status()
    const hands = () => {
      const refusal = handsRefusal()
      if (refusal) return { text: language.t(refusal, { name: Hands.NAME, mention: Hands.MENTION }), blocked: true }
      const readiness = computerRows.readiness
      if (!readiness || !ComputerSendGate.needsSetup(readiness)) return undefined
      return { text: language.t("computer.mention.off"), blocked: false }
    }
    const cloud =
      local?.policy.enabled === true
        ? offInLocal(local).find((item) => item.source.id === "cloud-computer" && ["off", "never"].includes(item.state))
        : undefined
    return { hands: hands(), cloud: cloud && { text: OFF_STATE[cloud.state], blocked: true } }
  })
  const appList = createMemo((): AtOption[] => (computer ? computerRows.apps : []))
  const setupComputer = computer
    ? (
        target?: ComputerSendGate.SetupTarget,
        options: Pick<NonNullable<Parameters<typeof openComputerSetup>[2]>, "active" | "next"> = {},
      ) =>
        void openComputerSetup(dialog, computer, {
          target,
          active: () => !computerDisposed,
          onFinished: () => void mentionLookup?.refresh(),
          ...options,
        })
    : undefined

  let handsPicks = 0
  /**
   * After Hands was picked: opens what is missing, while the draft stays, or runs `send`. What setup cannot fix keeps
   * the row's sentence, and the send gate refuses with it. Today's design reads no permissions and opens the whole
   * setup, whatever is missing.
   */
  const afterHands = async (send?: () => void) => {
    const pick = ++handsPicks
    const target = prompt.capture()
    const covers = findCovers()
    const client = sdk().client
    const design = signature()
    // Another session may be open when the answer comes: neither setup nor the message belongs to it.
    const here = () => !computerDisposed && prompt.capture() === target
    // Only the newest pick opens setup, and never over what was opened since: it would replace a dialog and its words.
    const free = () => here() && pick === handsPicks && findCovers().every((cover) => covers.includes(cover))
    const readiness = design
      ? await ComputerSendGate.readiness(computer, { permissions: "consented" })
      : await mentionLookup?.refresh()
    if (!readiness || !here()) return
    if (!ComputerSendGate.needsSetup(readiness)) return send?.()
    // Someone would go through the setup only to be refused by this conversation's engine at the end.
    const refusal = await ComputerSendGate.beyondSetup(client)
    if (!free()) return
    if (refusal) return void showHandsRefusal(refusal)
    if (!design) return setupComputer?.()
    setupComputer?.(readiness.only ?? "setup", { active: free, next: send ? "send" : "write" })
  }

  const handleAtSelect = (option: AtOption | undefined) => {
    if (!option) return
    // Enter, Tab and a click all arrive here: a company-denied app is never inserted.
    if (option.type === "app" && option.disabled) return
    if (option.type === "computer" || option.type === "app") {
      if (localMode.guest()) return void showHandsRefusal("computer.availability.guest")
      // A pill is a hint, never permission.
      addPart({
        type: "computer",
        content: option.display,
        start: 0,
        end: 0,
        ...(option.type === "app" ? { app: { key: option.key, name: option.name } } : {}),
      })
      return void afterHands()
    }
    if (option.type === "agent") {
      addPart({ type: "agent", name: option.name, content: "@" + option.name, start: 0, end: 0 })
      return
    }
    if (option.type === "reference") {
      addPart({
        type: "file",
        path: option.path,
        content: "@" + option.name,
        start: 0,
        end: 0,
        mime: "application/x-directory",
        filename: option.name,
      })
      return
    }
    if (option.type === "resource") {
      addPart({
        type: "file",
        path: option.uri,
        content: "@" + option.name,
        start: 0,
        end: 0,
        mime: option.mime ?? "text/plain",
        filename: option.name,
        url: option.uri,
        source: {
          type: "resource",
          text: { value: "@" + option.name, start: 0, end: 0 },
          clientName: option.client,
          uri: option.uri,
        },
      })
      return
    }
    addPart({ type: "file", path: option.path, content: "@" + option.path, start: 0, end: 0 })
  }

  const atKey = (x: AtOption | undefined) => {
    if (!x) return ""
    if (x.type === "computer") return "computer:feature"
    if (x.type === "app") return `app:${x.key}`
    if (x.type === "agent") return `agent:${x.name}`
    if (x.type === "reference") return `reference:${x.name}`
    if (x.type === "resource") return `resource:${x.client}:${x.uri}`
    return `file:${x.path}`
  }

  const {
    grouped: atGrouped,
    flat: atFlat,
    active: atActive,
    setActive: setAtActive,
    onInput: atOnInput,
    onKeyDown: atOnKeyDown,
  } = useFilteredList<AtOption>({
    items: async (query) => {
      // Everything read before the first await is tracked, so computer rows arriving later refresh the list.
      const references = referenceList()
      const agents = agentList()
      const feature = computerList()
      const apps = appList()
      const mcpResources = mcpResourceList()
      const open = recent()
      const seen = new Set(open)
      const pinned: AtOption[] = open.map((path) => ({ type: "file", path, display: path, recent: true }))
      const found = filesFound()
      listed.typed = query
      const rows = (paths: string[], earlier = false): AtOption[] => [
        ...references,
        ...agents,
        ...feature,
        // The popover shows ten rows and the Computer group ranks above files: while the query finds files, at most
        // three apps show, so short queries that match many apps still leave the files in view.
        ...(paths.length ? apps.slice(0, 3) : apps),
        ...mcpResources,
        ...pinned,
        ...paths
          .filter((path) => !seen.has(path))
          .map((path): AtOption => ({ type: "file", path, display: path, ...(earlier ? { earlier } : {}) })),
      ]
      const show = (options: AtOption[]) => {
        if (listed.typed === query) listed.shown = query
        return options
      }
      if (!query.trim()) return show(rows([]))
      // That refresh reuses this query's file search instead of searching again.
      if (fileSearch?.query !== query) {
        const search = {
          query,
          paths: props.needs?.folder ? Promise.resolve([]) : files.searchFilesAndDirectories(query),
        }
        fileSearch = search
        void search.paths.then((paths) => {
          if (fileSearch === search) setFilesFound({ query, paths, search })
        })
      }
      if (found?.query === query && found.search === fileSearch) return show(rows(found.paths))
      // What matches already shows at once, with the files of the letters before, so that Enter never takes a row that
      // was not typed while the search is out.
      const early = rows(found?.paths ?? [], true)
      if (fuzzysort.go(query, early, { keys: AT_KEYS, limit: 1 }).length) return show(early)
      return show(rows(await fileSearch.paths))
    },
    key: atKey,
    // App rows and readiness land after the files; they never move a row the user already arrowed or pointed to.
    keepActive: true,
    limit: AT_ROWS,
    filterKeys: AT_KEYS,
    skipFilter: (item) => item.type === "file" && !item.recent && !item.earlier,
    groupBy: (item) => {
      if (item.type === "reference") return "reference"
      if (item.type === "agent") return "agent"
      if (item.type === "computer" || item.type === "app") return "computer"
      if (item.type === "resource") return "resource"
      if (item.type === "file" && item.recent) return "recent"
      return "file"
    },
    // The @Hands row leads its group whatever an app's match score; every other group keeps its order.
    sortBy: (a, b) => Number(b.type === "computer") - Number(a.type === "computer"),
    sortGroupsBy: (a, b) => {
      const rank = (category: string) => {
        if (category === "reference") return 0
        if (category === "agent") return 1
        if (category === "computer") return 2
        if (category === "resource") return 3
        if (category === "recent") return 4
        return 5
      }
      return rank(a.category) - rank(b.category)
    },
    onSelect: handleAtSelect,
  })

  const slashCommands = createMemo<SlashCommand[]>(() => {
    const builtin = command.options
      .filter((opt) => !opt.disabled && !opt.id.startsWith("suggested.") && opt.slash)
      .map((opt) => ({
        id: opt.id,
        trigger: opt.slash!,
        title: opt.title,
        description: opt.description,
        keybind: opt.keybind,
        type: "builtin" as const,
      }))

    const custom = sync().data.command.map((cmd) => ({
      id: `custom.${cmd.name}`,
      trigger: cmd.name,
      title: cmd.name,
      description: cmd.description,
      type: "custom" as const,
      source: cmd.source,
    }))

    return [...custom, ...builtin]
  })

  // The Signature "/" menu (signature/commands): the same commands in the board's groups, words and order.
  const slashMenu = createMemo<SlashRow[]>(() =>
    signature()
      ? slashRows({
          entries: slashCatalogue,
          options: command.options.filter((option) => !option.disabled),
          engine: sync().data.command,
          notes: slashNotes(),
          t: (key) => language.t(key),
        })
      : [],
  )

  // Replaces the draft from a command: the pill, or what was typed after the command.
  const setDraft = (parts: Prompt) => {
    closePopover()
    resetHistoryNavigation()
    renderEditor(parts)
    // Now, not a frame later (restoreFocus): drawing leaves the caret at the start, and the next key can come before.
    if (document.activeElement === editorRef) setCursorPosition(editorRef, promptLength(parts))
    prompt.set(parts, promptLength(parts))
  }

  /**
   * Zero data retention keeps the words here, and says so. The engine keeps the agent off the cloud computer by the
   * same rule (ZdrState.webOff), but a job goes to it straight from the app, so what is not known counts as on, and
   * letting the web in lets no words out to it.
   */
  const cloudShut = async (again: () => void, sessionID = props.controls.session.id) => {
    const checking =
      zdr.answer() === "known"
        ? undefined
        : showToast({ title: language.t("vxs.commands.cloud.checking"), persistent: true })
    await zdr.ensure(5_000)
    // Whether this conversation began under it is not known until the conversation itself is read.
    const started = () => {
      if (!sessionID) return false
      const session = sync().session.get(sessionID)
      return session && session.metadata?.[ZDR_STICKY_METADATA] !== undefined
    }
    // Asked of the engine itself last, which may know of a change the app has not heard of.
    const hold =
      zdr.hold(started) ??
      (await Promise.race([
        zdr.holdNow(started),
        new Promise<"unknown">((resolve) => setTimeout(() => resolve("unknown"), 5_000)),
      ]))
    if (checking !== undefined) toaster.dismiss(checking)
    if (!hold) return false
    if (hold === "unknown")
      showToast({
        title: language.t("vxs.commands.cloud.unread"),
        variant: "error",
        actions: [{ label: language.t("vxs.commands.cloud.again"), onClick: again }],
      })
    if (hold === "started") showToast({ title: language.t("vxs.commands.cloud.zdr.started"), variant: "error" })
    if (hold === "on")
      showToast({
        title: language.t("vxs.commands.cloud.zdr"),
        variant: "error",
        actions: [{ label: language.t("sidebar.settings"), onClick: () => void openZdrSettings() }],
      })
    return true
  }

  // By draft: this box stays while the conversation changes, and one that asks holds up no other.
  const [cloudAsked, setCloudAsked] = createSignal<readonly ReturnType<typeof prompt.capture>[]>([])
  /** Why the button would say no, for its title: a press asks the engine again and says it. */
  const cloudOff = () => {
    const hold = zdr.hold(zdrStarted)
    return hold && ZdrCopy.outside("cloud-computer", hold)
  }

  /** Runs `open` once zero data retention allows the cloud computer, if this is still the conversation it was asked in. */
  const whenCloudOpen = async (open: () => void) => {
    const target = prompt.capture()
    if (cloudAsked().includes(target)) return
    setCloudAsked((asked) => [...asked, target])
    const here = () => !computerDisposed && prompt.capture() === target
    const again = () => {
      if (here()) void whenCloudOpen(open)
    }
    const shut = (await cloudShut(again)) || (await cloudInLocal(serverSDK(), again))
    setCloudAsked((asked) => asked.filter((item) => item !== target))
    if (!shut && here()) open()
  }

  /**
   * Opens the box that starts a cloud job. It takes words of its own, so zero data retention is asked before it opens,
   * and again at Start. `started` runs once the job has started or is queued; closing the box, or a refusal, never does.
   */
  const showCloud = (text: string, started?: (cut: boolean) => void) => {
    const sessionID = props.controls.session.id
    const job = {
      computer: cloudComputer,
      prompt: text,
      // The box may be gone by then (a question takes its place): this is still about the conversation it was in.
      shut: (again: () => void) => cloudShut(again, sessionID),
      onStarted: (cut: boolean) => {
        if (cut) showToast({ title: language.t("vxs.commands.cloud.cut") })
        started?.(cut)
      },
    }
    openDoor("morning", { ...job, mode: "now" }, () => dialog.show(() => <DialogRunOnCloudComputer {...job} />))
  }

  /** Only a draft that went out whole goes. Its attachments were not part of the job. */
  const cloudTook = (target: ReturnType<typeof prompt.capture>, own: Prompt, kept: boolean) => {
    if (kept || !same(target.current(), own)) return
    target.set([...DEFAULT_PROMPT, ...own.filter((part) => part.type === "image")], 0)
  }

  /** Done once the form is open, or was refused. `text` is read as the form opens. */
  const openCloud = async (text: () => string, started?: (cut: boolean) => void) => {
    const note = slashNotes().cloud
    if (note?.blocked) return void showToast({ title: note.text, variant: "error" })
    await whenCloudOpen(() => {
      const held = zdrHeld()
      if (held) return void showZdrRefusal(held, zdrSend())
      showCloud(text(), started)
    })
  }

  const route = useLocation()
  const navigate = useNavigate()
  const openTabs = useTabs()
  /** The cloud computer in the "Run on" menu: a draft keeps the choice until Send, a conversation opens the form. */
  const cloudPlace: CloudPlace = {
    shown: () => cloudComputer.shown() && !localMode.guest(),
    blocked: () => {
      const note = slashNotes().cloud
      if (note?.blocked) return note.text
      // Not known yet blocks nothing here: Send asks the engine first.
      const hold = zdr.hold(zdrStarted)
      if (hold === "on") return language.t("vxs.commands.cloud.zdr")
      return hold === "started" ? language.t("vxs.commands.cloud.zdr.started") : undefined
    },
    chosen: () => signature() && !props.controls.session.id && cloudDraft(search.draftId),
    running: () => cloudComputer.running() !== undefined,
    choose: (cloud) => {
      if (props.controls.session.id) return cloud ? void openCloud(delegationPromptText) : undefined
      if (search.draftId) setCloudDraft(search.draftId, cloud)
    },
  }
  // Each composer reads the plan anew. One that never answers holds nothing up for good.
  const [planLate, setPlanLate] = createSignal(false)
  const planLimit = setTimeout(() => setPlanLate(true), 10_000)
  onCleanup(() => clearTimeout(planLimit))
  const planRead = () => cloudComputer.shown() || cloudComputer.settled() || planLate()
  const cloudGone = () =>
    cloudPlace.shown() ? false : !!showToast({ title: language.t("vxs.composer.host.cloud.gone"), variant: "error" })
  // Send of a draft for the cloud computer. It never runs here, whatever is not known or not allowed.
  const [cloudWaits, setCloudWaits] = createSignal<string>()
  const sendToCloud = () => {
    // The job is a task in words; as one, a terminal command would come out as a message.
    if (store.mode === "shell")
      return void showToast({ title: language.t("vxs.composer.host.cloud.shell"), variant: "error" })
    if (!planRead()) return void setCloudWaits(search.draftId)
    if (cloudGone()) return
    const note = slashNotes().cloud
    if (note?.blocked) return void showToast({ title: note.text, variant: "error" })
    // Asked before the conversation is made, so a refusal leaves no empty one behind.
    void whenCloudOpen(() => {
      if (!cloudPlace.chosen() || send.blank()) return
      void submission.openUnsent?.((sessionID) => setCloudSession(sessionID, true))
    })
  }
  createEffect(() => {
    const draft = cloudWaits()
    const left = draft !== search.draftId
    if (!draft || (!left && cloudPlace.chosen() && !planRead())) return
    untrack(() => {
      setCloudWaits(undefined)
      if (left && !openTabs.store.some((tab) => tab.type === "draft" && tab.draftID === draft)) return
      if (left)
        return void showToast({
          title: language.t("prompt.toast.promptSendFailed.title"),
          description: "You went to another page before it was sent. It is still in its message box.",
        })
      if (cloudPlace.chosen() && !send.blank()) sendToCloud()
    })
  })
  // The conversation such a draft made: its words stand in the box, and nothing goes out before Start in the form.
  const [cloudOpening, setCloudOpening] = createSignal(false)
  createEffect(() => {
    const sessionID = props.controls.session.id
    if (!sessionID || !cloudSession(sessionID) || !planRead() || !prompt.ready()) return
    // Another conversation's check, or a /cloud, is still running in this composer: this one comes after it.
    if (cloudOpening() || cloudAsked().length > 0) return
    untrack(async () => {
      setCloudOpening(true)
      const target = prompt.capture()
      const words = { sent: target.current() }
      if (!cloudGone())
        await openCloud(
          () => {
            words.sent = target.current()
            return delegationPromptText()
          },
          (cut) => cloudTook(target, words.sent, cut),
        )
      // Left meanwhile, the form is still to open when the conversation is.
      if (!computerDisposed && prompt.capture() === target) setCloudSession(sessionID, false)
      setCloudOpening(false)
    })
  })

  /** One pill at the start of `draft`, then setup when Hands needs it. `send` runs only if it does not. */
  const insertHands = (draft: Prompt, send?: () => void) => {
    const note = slashNotes().hands
    if (note?.blocked) return void showToast({ title: note.text, variant: "error" })
    setDraft(draft)
    restoreFocus()
    const own = prompt.current()
    const stop = props.controls.session.id ? stopSignal(props.controls.session.id) : undefined
    // Edited since: that is not the message that was sent. Or its session was stopped.
    void afterHands(send && (() => prompt.current() === own && !stop?.aborted && send()))
  }

  /** Runs one of Vector's own rows, picked or typed. `send` sends the words typed after it. */
  const runSlash = (row: SlashRow, text: string, send?: () => void) => {
    if (row.blocked) return void showToast({ title: row.note, variant: "error" })
    const rest = releadPrompt(prompt.current(), { strip: true })
    if (row.id === "vxs.computer") return insertHands(releadPrompt(rest, { lead: "hands" }), send)
    if (row.id === "vxs.cloud") {
      const target = prompt.capture()
      const own = target.current()
      if (!text) setDraft(rest)
      return void openCloud(
        () => text,
        (cut) => cloudTook(target, own, cut || !text),
      )
    }
    // A command that takes no words was the whole draft, a title of several words included.
    setDraft(row.text === "stays" ? [...DEFAULT_PROMPT, ...rest.filter((part) => part.type === "image")] : rest)
    if (row.id !== "vxs.plan") command.trigger(row.id, "slash")
    if (row.id === "vxs.plan") {
      access.set("plan")
      restoreFocus()
    }
    send?.()
  }

  // Quick answers with an agent that has no Hands, so there a message with its pill goes out in Normal.
  const quickHands = () =>
    signature() &&
    speed.value() === "quick" &&
    !planMode.enabled() &&
    store.mode !== "shell" &&
    ComputerSendGate.marked(prompt.current())
  // What the message being sent has to say about Hands, told once it really goes.
  let handsSays: string | undefined
  const tellHands = () => {
    if (handsSays) showToast({ title: handsSays })
    handsSays = undefined
  }
  const sendDraft = (event: Event, options?: { alternate?: boolean }) => {
    const looking = signature() && planMode.enabled() && ComputerSendGate.marked(prompt.current())
    const key = quickHands() ? "vxs.commands.computer.normal" : looking ? "vxs.commands.computer.look" : undefined
    handsSays = key && language.t(key, { name: Hands.NAME })
    return handleSubmit(event, options)
  }

  // Signature: a typed "/command" does what picking its row does, and never reaches the model as plain words.
  const submitDraft = (event: Event, options?: { alternate?: boolean }) => {
    if (!signature()) return sendDraft(event, options)
    // "Use {model}" frees Send, and the box takes the focus and the card's place: the second half of a double press or
    // a double click on it must not send the draft.
    if (!send.stopping() && performance.now() - zdrChosen.at < 500) return event.preventDefault()
    const sent = slashSend({
      text: delegationPromptText(),
      mode: store.mode,
      rows: slashMenu(),
      // Until the engine has listed its commands, nobody can say that one is missing.
      entries: sync().data.command.length ? slashCatalogue : slashCatalogue.filter((entry) => "app" in entry.source),
    })
    if (sent.kind === "pass") return sendDraft(event, options)
    event.preventDefault()
    closePopover()
    // Words are a message, whatever stands before them: while zero data retention holds Send, none leave, not even as a
    // cloud job.
    const held = sent.kind === "run" && sent.text ? zdrHeld() : undefined
    if (held) return void showZdrRefusal(held, zdrSend())
    if (sent.kind === "run")
      return runSlash(sent.row, sent.text, sent.text ? () => void sendDraft(event, options) : undefined)
    if (sent.why === "absent" && sent.trigger === "hands")
      return void showToast({ title: language.t("computer.availability.desktop", { name: Hands.NAME }) })
    showToast({
      title: language.t(sent.why === "text" ? "vxs.commands.stays.text" : "vxs.commands.stays.absent", {
        command: sent.trigger,
      }),
      variant: "error",
    })
  }

  // The commands in ⌘K that need this composer (signature/commands/composer.command.ts).
  createEffect(() => {
    if (!signature() || props.submission) return
    const normal = () => store.mode === "normal" || setMode("normal")
    onCleanup(
      registerComposerActions({
        insertHands: () => {
          normal()
          restoreFocus()
          const target = prompt.capture()
          // ⌘K's row shows no state, so what stops Hands is asked before the pill goes in.
          void readHandsRefusal().then(() => {
            if (computerDisposed || prompt.capture() !== target) return
            insertHands(releadPrompt(prompt.current(), { lead: "hands" }))
          })
        },
        setPlan: () => {
          normal()
          access.set("plan")
          restoreFocus()
        },
        openCloud: (text) => void openCloud(() => text ?? delegationPromptText()),
        insertCommand: (trigger) => {
          normal()
          setDraft(releadPrompt(prompt.current(), { lead: `/${trigger} ` }))
          restoreFocus()
        },
        shown: (id) => {
          if (id === "computer") return computer !== undefined
          if (id === "cloud") return cloudComputer.shown() && !localMode.guest()
          // From the engine's list, not the menu: the menu is built from the commands that ask this.
          return sync().data.command.some((item) => item.name === id && isVectors(item))
        },
        rows: slashMenu,
      }),
    )
  })

  const handleSlashSelect = (cmd: SlashCommand | undefined) => {
    if (!cmd) return
    const row = signature() ? slashMenu().find((item) => item.id === cmd.id) : undefined
    if (row && row.text !== "engine") {
      closePopover()
      return runSlash(row, "")
    }
    closePopover()
    const images = imageAttachments()

    if (cmd.type === "custom") {
      const text = `/${cmd.trigger} `
      setEditorText(text)
      prompt.set([{ type: "text", content: text, start: 0, end: text.length }, ...images], text.length)
      focusEditorEnd()
      return
    }

    clearEditor()
    prompt.set([...DEFAULT_PROMPT, ...images], 0)
    command.trigger(cmd.id, "slash")
  }

  const {
    grouped: slashGrouped,
    flat: slashFlat,
    active: slashActive,
    setActive: setSlashActive,
    onInput: slashOnInput,
    onKeyDown: slashOnKeyDown,
    reset: slashReset,
  } = useFilteredList<SlashCommand>({
    items: (query) => (signature() ? rankSlash(slashMenu(), query) : slashCommands()),
    key: (x) => x?.id,
    filterKeys: ["trigger", "title"],
    // The Signature rows arrive ranked.
    skipFilter: () => signature(),
    // A row's state can arrive after the list has opened: the row the user moved to stays selected.
    get keepActive() {
      return signature()
    },
    onSelect: handleSlashSelect,
  })

  const renderEditor = (parts: Prompt) => {
    clearEditor()
    for (const part of parts) {
      if (part.type === "text") {
        editorRef.appendChild(createTextFragment(part.content))
        continue
      }
      if (part.type === "file" || part.type === "agent" || part.type === "computer") {
        editorRef.appendChild(pillOf(part))
      }
    }

    const last = editorRef.lastChild
    if (last?.nodeType === Node.ELEMENT_NODE && (last as HTMLElement).tagName === "BR") {
      editorRef.appendChild(document.createTextNode("\u200B"))
    }
  }

  const scrollSlashActiveIntoView = () => {
    const activeId = slashActive()
    if (!activeId || !slashPopoverRef) return

    requestAnimationFrame(() => {
      const element = slashPopoverRef.querySelector(`[data-slash-id="${activeId}"]`)
      element?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    })
  }
  const foundNothing = () =>
    store.popover === "at"
      ? atFlat().length === 0 && !atGrouped.loading
      : slashFlat().length === 0 && !slashGrouped.loading
  const selectPopoverActive = () => {
    if (store.popover === "at") {
      const items = atFlat()
      if (items.length === 0 || listed.typed !== listed.shown) return
      const active = atActive()
      const item = items.find((entry) => atKey(entry) === active) ?? items[0]
      handleAtSelect(item)
      return
    }

    if (store.popover === "slash") {
      const items = slashFlat()
      if (items.length === 0) return
      const active = slashActive()
      const item = items.find((entry) => entry.id === active) ?? items[0]
      handleSlashSelect(item)
    }
  }

  const reconcile = (input: Prompt) => {
    if (mirror.input) {
      mirror.input = false
      if (isNormalizedEditor(editorRef)) return

      renderEditorWithCursor(input)
      return
    }

    const dom = parsePromptFromDOM(editorRef)
    if (isNormalizedEditor(editorRef) && isPromptEqual(input, dom)) return

    renderEditorWithCursor(input)
  }

  createEffect(
    on(
      () => prompt.current(),
      (parts) => {
        if (composing()) return
        reconcile(parts.filter((part) => part.type !== "image"))
      },
    ),
  )
  // Each design draws an editor of its own, which starts empty: what is written goes into the new one. Only when the
  // design is really another one: the controls are new at every choice in a chip, and drawing the words again takes
  // the focus from the chip's menu, which closes it.
  const design = createMemo(() => `${signature()} ${props.controls.newLayoutDesigns}`)
  createEffect(
    on(
      design,
      () => {
        mirror.input = false
        setComposing(false)
        renderEditorWithCursor(prompt.current().filter((part) => part.type !== "image"))
      },
      { defer: true },
    ),
  )

  const pillOf = (part: Parameters<typeof createPill>[0]) =>
    createPill(
      part,
      signature()
        ? {
            label: language.t("vxs.composer.attachment.remove", { name: part.content.replace(/^@/, "") }),
            title: language.t("vxs.composer.attachment.removeTip"),
          }
        : undefined,
    )

  /** A press on a pill's × takes it out, with the space behind it; anywhere else on a pill the caret goes beside it. */
  const pressPill = (event: MouseEvent) => {
    const pill =
      event.target instanceof Element && event.target.closest('[data-slot="pill-remove"]')?.closest("[data-type]")
    if (!pill) return leavePill(editorRef)
    const next = pill.nextSibling
    const before = document.createRange()
    before.selectNodeContents(editorRef)
    before.setEndBefore(pill)
    const position = getTextLength(before.cloneContents())
    pill.remove()
    if (next instanceof Text && next.data.startsWith(" ")) next.deleteData(0, 1)
    editorRef.focus()
    setCursorPosition(editorRef, position)
    handleInput()
  }

  const handleInput = () => {
    const rawParts = parsePromptFromDOM(editorRef)
    const images = imageAttachments()
    const cursorPosition = getCursorPosition(editorRef)
    const rawText =
      rawParts.length === 1 && rawParts[0]?.type === "text"
        ? rawParts[0].content
        : rawParts.map((p) => ("content" in p ? p.content : "")).join("")
    const hasNonText = rawParts.some((part) => part.type !== "text")
    const textContent = (editorRef.textContent ?? "").replace(/\u200B/g, "")
    const shouldReset =
      textContent.length === 0 && rawText.replace(/\n/g, "").length === 0 && !hasNonText && images.length === 0

    if (shouldReset) {
      closePopover()
      resetHistoryNavigation()
      if (prompt.dirty()) {
        mirror.input = true
        prompt.set(DEFAULT_PROMPT, 0)
      }
      queueScroll()
      return
    }

    const shellMode = store.mode === "shell"

    if (!shellMode) {
      const mention = typedMention(rawText.substring(0, cursorPosition))
      const slashMatch = rawText.match(/^\/(\S*)$/)

      if (mention) {
        if (store.popover !== "at") {
          mentionLookup?.open()
          void readHandsRefusal()
        }
        mentionLookup?.query(mention.query)
        atOnInput(mention.query)
        setStore("popover", "at")
      } else if (slashMatch) {
        if (signature() && store.popover !== "slash") {
          void readHandsRefusal()
          slashReset()
        }
        slashOnInput(slashMatch[1])
        setStore("popover", "slash")
      } else {
        closePopover()
      }
    } else {
      closePopover()
    }

    resetHistoryNavigation()

    mirror.input = true
    prompt.set([...rawParts, ...images], cursorPosition)
    queueScroll()
  }

  const addPart = (part: ContentPart) => {
    if (part.type === "image") return false

    const selection = window.getSelection()
    if (!selection) return false

    if (selection.rangeCount === 0 || !editorRef.contains(selection.anchorNode)) {
      const cursor = caret()
      editorRef.focus()
      setCursorPosition(editorRef, cursor)
    }

    if (selection.rangeCount === 0) return false
    const range = selection.getRangeAt(0)
    if (!editorRef.contains(range.startContainer)) return false

    if (part.type === "file" || part.type === "agent" || part.type === "computer") {
      const cursorPosition = getCursorPosition(editorRef)
      const rawText = prompt
        .current()
        .map((p) => ("content" in p ? p.content : ""))
        .join("")
      const textBeforeCursor = rawText.substring(0, cursorPosition)
      const mention = typedMention(textBeforeCursor)
      const pill = pillOf(part)
      const gap = document.createTextNode(" ")

      if (mention) {
        setRangeEdge(editorRef, range, "start", mention.start)
        setRangeEdge(editorRef, range, "end", cursorPosition)
      }

      range.deleteContents()
      range.insertNode(gap)
      range.insertNode(pill)
      range.setStartAfter(gap)
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    }

    if (part.type === "text") {
      const fragment = createTextFragment(part.content)
      const last = fragment.lastChild
      range.deleteContents()
      range.insertNode(fragment)
      if (last) {
        if (last.nodeType === Node.TEXT_NODE) {
          const text = last.textContent ?? ""
          if (text === "\u200B") {
            range.setStart(last, 0)
          }
          if (text !== "\u200B") {
            range.setStart(last, text.length)
          }
        }
        if (last.nodeType !== Node.TEXT_NODE) {
          const isBreak = last.nodeType === Node.ELEMENT_NODE && (last as HTMLElement).tagName === "BR"
          const next = last.nextSibling
          const emptyText = next?.nodeType === Node.TEXT_NODE && (next.textContent ?? "") === ""
          if (isBreak && (!next || emptyText)) {
            const placeholder = next && emptyText ? next : document.createTextNode("\u200B")
            if (!next) last.parentNode?.insertBefore(placeholder, null)
            placeholder.textContent = "\u200B"
            range.setStart(placeholder, 0)
          } else {
            range.setStartAfter(last)
          }
        }
      }
      range.collapse(true)
      selection.removeAllRanges()
      selection.addRange(range)
    }

    handleInput()
    closePopover()
    return true
  }

  const addToHistory = (prompt: Prompt, mode: "normal" | "shell") => {
    history.add(prompt, mode, mode === "shell" ? [] : historyComments())
  }

  const navigateHistory = (direction: "up" | "down") => {
    const result = navigatePromptHistory({
      direction,
      entries: history.entries(store.mode),
      historyIndex: store.historyIndex,
      currentPrompt: prompt.current(),
      currentComments: historyComments(),
      savedPrompt: store.savedPrompt,
    })
    if (!result.handled) return false
    setStore("historyIndex", result.historyIndex)
    setStore("savedPrompt", result.savedPrompt)
    applyHistoryPrompt(result.entry, result.cursor)
    return true
  }

  // Long pasted prose the composer offers to keep as a document, until the user keeps it, dismisses it or sends.
  const [pasted, setPasted] = createSignal<{ text: string; name: string; busy: boolean; kept?: boolean }>()
  const { addAttachment, addAttachments, removeAttachment, updateAttachment, handlePaste } = createPromptAttachments({
    prompt,
    editor: () => editorRef,
    isDialogActive: () => !!dialog.active,
    setDraggingType: (type) => setStore("draggingType", type),
    focusEditor: () => {
      editorRef.focus()
      setCursorPosition(editorRef, promptLength(prompt.current()))
    },
    addPart,
    readClipboardImage: platform.readClipboardImage,
    getPathForFile: platform.getPathForFile,
    onProse: (text) => setPasted({ text, name: pasteName(text), busy: false }),
    refused: (why) => {
      const own = early()
      if (!own?.files) return false
      own.why ??= why
      return true
    },
  })
  createEffect(() => {
    if (send.blank()) setPasted(undefined)
  })
  // What the user pastes is someone else's words (an email, a log), so the message marks where it sits and Vector never
  // learns from it.
  const paste = (event: ClipboardEvent) => {
    rememberPaste(prompt.capture(), event.clipboardData?.getData("text/plain") ?? "")
    leavePill(editorRef, true)
    return handlePaste(event)
  }
  // A message brought back whole (from history, by Undo, by a fork or from the queue) marks what was pasted into it
  // again, as this window sent it or as the session's copy of it says. Typing changes the text a character at a time
  // and brings back nothing.
  createEffect(
    on(
      () =>
        prompt
          .current()
          .map((part) => ("content" in part ? part.content : ""))
          .join(""),
      (text, previous) => {
        if (!text || (previous !== undefined && Math.abs(text.length - previous.length) <= 1)) return
        const sessionID = props.controls.session.id
        const data = sync().data
        const marked = (sessionID ? (data.message[sessionID] ?? []) : []).flatMap((message) =>
          message.role !== "user"
            ? []
            : (data.part[message.id] ?? []).flatMap((part) =>
                part.type === "text" && part.text === text ? pastedIn(part) : [],
              ),
        )
        restorePastes(prompt.capture(), text, marked)
      },
    ),
  )
  // The "Learned 2 things" chip under a reply reads what Vector learned from the events of this composer's sessions.
  createEffect(() => watchLearned(sdk().event))

  // A PDF attached from this computer, to the app's own engine, is counted by the engine (pages and tokens), so the
  // composer can suggest remembering it instead of sending every page. Anything else is judged by its size.
  const probed = new Set<string>()
  createEffect(() => {
    // Of the chat's server: another one has no file at that path, or one of its own.
    if (!ServerConnection.builtin(serverSDK().server)) return
    for (const attachment of imageAttachments()) {
      if (documentKind(attachment) !== "pdf" || !attachment.sourcePath || attachment.probe || probed.has(attachment.id))
        continue
      probed.add(attachment.id)
      void sdk()
        .client.memory.documents.probe({ path: attachment.sourcePath })
        .then((result) => {
          if (result.data) updateAttachment(attachment.id, { probe: result.data })
        })
        .catch(() => undefined)
    }
  })

  const keepPasted = async () => {
    const current = pasted()
    if (!current || current.busy || current.kept) return
    setPasted({ ...current, busy: true })
    const sessionID = props.controls.session.id
    const result = await sdk()
      .client.memory.documents.text({ name: current.name, text: current.text, ...(sessionID ? { sessionID } : {}) })
      .catch((cause: unknown) => ({ error: cause, data: undefined }))
    // The new design's chip stays, with a tick. Once it was put away or sent, the notice says it instead.
    if (signature() && result.data && pasted()?.busy) {
      setPasted({ ...current, busy: false, kept: true })
      return
    }
    // A newer paste has an offer of its own by now.
    setPasted((now) => (now?.busy ? undefined : now))
    if (result.data) {
      showToast({ title: pasteKept(current.name) })
      return
    }
    const why = refusal(result.error)
    showToast({ title: refusalLabel(why.reason, why.message, current.name), variant: "error" })
  }
  const rememberChips = () => (
    <PromptRemember
      attachments={imageAttachments()}
      onMode={(id, remember) => updateAttachment(id, { remember })}
      onRemove={(id) => removing(() => removeAttachment(id))}
      paste={pasted() ? { name: pasted()!.name, busy: pasted()!.busy } : undefined}
      onPasteKeep={() => void keepPasted()}
      onPasteDismiss={() => setPasted(undefined)}
    />
  )

  const fileAttachmentInput = () => (
    <input
      ref={(el) => (fileInputRef = el)}
      type="file"
      multiple
      accept={ACCEPTED_FILE_TYPES.join(",")}
      class="hidden"
      onChange={(e) => {
        const list = e.currentTarget.files
        if (list) void addAttachments(Array.from(list))
        e.currentTarget.value = ""
      }}
    />
  )

  // Effort, the access mode and the menus' open state. The rules live in prompt-input/chip-state.ts, shared with the
  // Signature chips row.
  const effort = createEffort(props.controls.model.selection.variant)
  const [executionModeMenuOpen, setExecutionModeMenuOpen] = createSignal(false)
  // The approval modes (Manual, Plan, Full access), mapped onto Vector's real state: plan mode and auto-accept.
  // Kept with a message from before it had a repository: for its own session only, never for the whole folder.
  const [acceptOnce, setAcceptOnce] = createSignal<boolean>()
  const accepting = createMemo(() => {
    const id = props.controls.session.id
    if (!id) return acceptOnce() ?? permission.isAutoAcceptingDirectory(sdk().directory)
    return permission.isAutoAccepting(id, sdk().directory)
  })
  const access = createComposerMode({
    plan: planMode.enabled,
    setPlan: planMode.setEnabled,
    accepting,
    wanted: () => {
      const id = props.controls.session.id
      return id ? permission.wantsAutoAccept(id, sdk().directory) : accepting()
    },
    toggleAccepting: (next) => {
      const id = props.controls.session.id
      if (id) return void permission[next ? "enableAutoAccept" : "disableAutoAccept"](id, sdk().directory)
      if (accepting() === next) return
      setAcceptOnce(undefined)
      if (permission.isAutoAcceptingDirectory(sdk().directory) !== next)
        permission.toggleAutoAcceptDirectory(sdk().directory)
    },
    asks: permission.manualAsks,
    pending: () => {
      const id = props.controls.session.id
      return id ? permission.modePending(id, sdk().directory) : undefined
    },
  })
  const [composerModeMenuOpen, setComposerModeMenuOpen] = createSignal(false)
  // Mirrors the submit guard: with no connected provider, a send points here instead of failing.
  const needsModel = createMemo(() => sync().data.provider_loaded && props.controls.model.selection.list().length === 0)
  const [modelStartNudge, setModelStartNudge] = createSignal(0)
  // The question whether a free model may train on the message is open: the message waits for the person, not to go.
  const [trainingAsked, setTrainingAsked] = createSignal(false)

  /** False when the queue did not take the message, so its words stay. The queue says why itself; without one, this does. */
  const enqueue = (draft: FollowupDraft) => {
    if (props.onQueue) return props.onQueue(draft) !== false
    showToast({
      title: language.t("vxs.commands.queue.none.title"),
      description: language.t("vxs.commands.queue.none"),
    })
    return false
  }

  const submission =
    props.submission ??
    createPromptSubmit({
      prompt,
      info,
      imageAttachments,
      commentCount,
      autoAccept: () => accepting(),
      askInSession: () => acceptOnce() === false,
      mode: () => store.mode,
      working,
      signature,
      editor: () => editorRef,
      queueScroll,
      promptLength,
      addToHistory,
      resetHistoryNavigation: () => {
        resetHistoryNavigation(true)
      },
      setMode: (mode) => changeMode(mode),
      beforeClear: () => {
        // A word being composed (IME) keeps the editor from being drawn again, and the sent message would stay in it.
        if (!composing()) return
        mirror.input = false
        setComposing(false)
      },
      setPopover: (popover) => setStore("popover", popover),
      enter: (event) => handleSubmit(event),
      newSessionWorktree: () => props.newSessionWorktree,
      onNewSessionWorktreeReset: props.onNewSessionWorktreeReset,
      onNewSessionWorktreeMade: props.onNewSessionWorktreeMade,
      shouldQueue: props.shouldQueue,
      queueWhileBlocked: () => !!props.queueWhileBlocked?.() || asking() || plan.waiting(),
      onQueue: (draft) => {
        if (!plan.waiting() || !replyText(draft)) {
          if (!enqueue(draft)) return false
          return tellHands()
        }
        // Someone who may not answer the plan still has their message: it waits in the queue, and when that is full it
        // goes back into this session's box, after anything typed there since.
        const target = prompt.capture()
        void plan.send(draft).then((sent) => {
          if (sent || enqueue(draft)) return
          const text = replyText(draft)
          // A terminal's box would run it as a command.
          if (terminalBox(target)) return addToHistory(draft.prompt, "normal")
          const next = target.dirty() && text ? appendPromptText(target.current(), text) : undefined
          target.set(next?.prompt ?? draft.prompt, next?.cursor ?? promptLength(draft.prompt))
        })
      },
      plan,
      onAbort: props.onAbort,
      unread: (sessionID) => props.unread?.(sessionID),
      onSubmit: () => {
        tellHands()
        props.onSubmit?.()
      },
      stopScope: settings.general.stopScope,
      helpers,
      foreground,
      executionMode: () => (quickHands() ? "normal" : speed.value()),
      onBegin: speed.begin,
      researchDepth,
      researchScope,
      llmJudge: settings.general.llmJudge,
      judgeScope: settings.general.judgeScope,
      secondOpinion: settings.general.secondOpinion,
      // A setting left on while its row is hidden (VectorScope off, or an older engine) sends nothing.
      codeReview: () =>
        settings.general.codeReview() &&
        codeReviewOffered({
          capability: serverSync().capabilities().codeReviewAfterTask,
          vectorscope: serverSync().globalConfig()?.experimental?.vectorscope,
          disabled: serverSync().globalConfig()?.agent?.vectorscope?.disable,
        }),
      autoModelRouting: settings.general.autoModelRouting,
      connectProvider: () => (props.connect ? props.connect() : setModelStartNudge((count) => count + 1)),
      localMode: () => localMode.status()?.policy.enabled === true,
      openComputerSetup: setupComputer,
      switchModel: () => command.trigger("model.choose"),
      zdr: zdrSend,
      elsewhere: cloudPlace.chosen,
      unsized: (key) => {
        const model = lacking(key)
        if (!model) return false
        askSize(model)
        return true
      },
      zdrGate: {
        open: () => zdr.answer() === "known",
        wait: (message) => {
          if (message) setZdrWaiting({ message, target: prompt.capture() })
          return zdr.known()
        },
        done: () => setZdrWaiting(undefined),
        now: () => zdr.confirm(ZDR_CONFIRM_MS),
      },
      confirmFreeModelTraining: (model) => {
        const client = sdk().client
        return freeModelTrainingGate({
          model,
          consent: () => client.provider.freeModels.consent().then((result) => result.data?.training === true),
          ask: () => {
            setTrainingAsked(true)
            return new Promise<boolean>((resolve) =>
              dialog.show(
                () => {
                  // Also when another dialog takes its place, which closes nothing: the send must not wait for ever.
                  onCleanup(() => resolve(false))
                  return (
                    <DialogFreeModelTraining
                      model={model}
                      onAccept={() => {
                        resolve(true)
                        dialog.close()
                      }}
                      onCancel={() => dialog.close()}
                    />
                  )
                },
                () => resolve(false),
              ),
            ).finally(() => setTrainingAsked(false))
          },
          accept: () =>
            acceptFreeModelTraining(client.provider.freeModels, (description) =>
              showToast({ title: "Nothing was sent", description, variant: "error" }),
            ),
        })
      },
    })
  const { abort } = submission
  // Esc and Ctrl+G stop what runs, or a message that still waits to go to a conversation where nothing does.
  const stoppable = () =>
    working() || (!!props.controls.session.id && !trainingAsked() && (!!early() || submission.sending?.() === true))
  const stopHere = () => (working() ? void abort() : stopWaits(props.controls.session.id!))
  // The new design's button does the same for such a message; today's only says that it is busy.
  const stopsWait = () => signature() && !working() && stoppable()
  // Set while the message waits for `props.before`: Send is busy, as it is while the session is being made.
  const [waiting, setWaiting] = createSignal<{ words: Prompt; shown: KeptSettings }>()
  const waitingFirst = () => !!waiting()
  // What waits for `props.chat` or for a file of its own: the words with their files and comments, and whether they were
  // a command and what they were allowed to do.
  const [early, setEarly] = createSignal<{
    words: Prompt
    beside: string
    shell: boolean
    access: ComposerMode
    research: boolean
    sessionID?: string
    page: string
    /** Its box, while a file is on its way there. */
    files?: ReturnType<typeof prompt.capture>
    /** Why a file did not get there. */
    why?: string
    /** Whether its session was deleted. */
    gone: () => boolean
  }>()
  // A comment keeps its key when it is written anew.
  const beside = () =>
    JSON.stringify(prompt.context.items().map((item) => [item.key, item.type === "file" ? item.comment : undefined]))
  const unsent = (description: string, back?: () => void) =>
    void showToast({
      title: language.t("vxs.chatPlace.unsent"),
      description,
      ...(back ? { actions: [{ label: language.t("followup.toast.openSession"), onClick: back }] } : {}),
    })
  const leftBehind = (own: { files?: object }, back?: () => void) =>
    unsent(language.t(own.files ? "vxs.unsent.files.left" : "vxs.chatPlace.unsent.left"), back)
  const sending = () =>
    !!early() ||
    waitingFirst() ||
    !!cloudWaits() ||
    cloudSession(props.controls.session.id) ||
    (!!props.keptSettings && !props.needs) ||
    submission.sending?.() === true
  const chips = {
    controls: () => props.controls,
    shell: () => store.mode === "shell",
    setShell: (shell: boolean) => changeMode(shell ? "shell" : "normal"),
    access: access.value,
    setAccess: (mode: ComposerMode) => {
      planMode.setEnabled(mode === "plan")
      setAcceptOnce(mode === "full")
    },
    speed,
    depth: researchDepth,
    setDepth: setResearchDepth,
    scope: researchScope,
    setScope: setResearchScope,
    cloud: cloudPlace.chosen,
  }
  // Noted while the composer stands. Read as it goes, a value that is not up to date is computed again in the middle of
  // the page being taken down, and the whole app ends with it.
  const left: { settings?: KeptSettings } = {}
  createEffect(() => {
    left.settings = props.onSettingsLeft && !props.keptSettings ? keepSettings(chips) : undefined
  })
  const composerGone = { value: false }
  onCleanup(() => {
    composerGone.value = true
    const own = early()
    // A session that was deleted took its message box along.
    if (own && !own.gone()) leftBehind(own, own.sessionID ? () => navigate(own.page) : undefined)
    if (left.settings) props.onSettingsLeft?.(left.settings)
  })
  const handleSubmit: PromptInputSubmission["handleSubmit"] = (event, options) => {
    const needs = props.needs
    if (props.keptSettings && !needs) return event.preventDefault()
    if (!needs && waitingFirst()) return event.preventDefault()
    if (cloudWaits() || cloudSession(props.controls.session.id)) return event.preventDefault()
    // A picture alone can be the message, so an empty box waits too, unless the button is Stop. A command takes no files.
    const files =
      needs || early() || send.stopping() || store.mode === "shell" ? undefined : filesComing(prompt.capture())
    if (!needs && !files && !early() && cloudPlace.chosen() && !send.blank()) {
      event.preventDefault()
      return sendToCloud()
    }
    if (early()) return event.preventDefault()
    const chat = needs || (send.blank() && !files) ? undefined : props.chat?.arrival()
    if (chat || files) {
      event.preventDefault()
      const id = props.controls.session.id
      const sessions = serverSync().session
      const own: NonNullable<ReturnType<typeof early>> = {
        words: prompt.current(),
        beside: beside(),
        shell: chips.shell(),
        access: chips.access(),
        research: speed.researching(),
        sessionID: id,
        page: route.pathname,
        files: files && prompt.capture(),
        gone: () => !!id && sessions.deleted(id),
      }
      setEarly(own)
      return Promise.all([chat ?? true, files ?? true]).then(([came, added]) => {
        if (composerGone.value || early() !== own) return
        setEarly(undefined)
        if (!came) return
        if (!added) return unsent(own.why ?? language.t("vxs.unsent.files.failed"))
        // Nothing said so when it was sent, and one runs long and costs more than an answer.
        if (speed.researching() && !own.research) return unsent(language.t("vxs.chatPlace.unsent.research"))
        return handleSubmit(event, options)
      })
    }
    const before = needs || send.blank() ? undefined : props.before?.()
    if (before) {
      event.preventDefault()
      const own = { words: prompt.current(), shown: keepSettings(chips) }
      setWaiting(own)
      return settled(() => props.before?.(), before).then((done) => {
        // The wait ended (below), or another repository is open by now: the message stays in its box.
        if (composerGone.value || waiting() !== own) return
        setWaiting(undefined)
        if (!done) return
        const missing = props.needs
        if (missing) return missing.open(keepSettings(chips))
        return submission.handleSubmit(event, options)
      })
    }
    if (!needs) return submission.handleSubmit(event, options)
    event.preventDefault()
    if (!send.blank()) needs.open(keepSettings(chips))
  }

  createEffect(() => {
    const sessionID = early()?.sessionID
    if (!sessionID) return
    const stop = stopSignal(sessionID)
    const stopped = () => {
      const own = early()
      setEarly(undefined)
      if (own) leftBehind(own)
    }
    stop.addEventListener("abort", stopped)
    onCleanup(() => stop.removeEventListener("abort", stopped))
  })

  createEffect(() => {
    const own = early()
    if (!own) return
    // Not the agent and the model: those are what the chat brings. It can bring Plan mode too, with a plan that waits
    // for its answer, so only a mode that allows more than the one at Send counts.
    const allows = ["plan", "manual", "full"].indexOf(chips.access()) - ["plan", "manual", "full"].indexOf(own.access)
    // By content: the engine's count of a PDF's pages writes the prompt again with the same words and files.
    const kept = own.files
      ? prompt.capture() === own.files && same(unpictured(prompt.current()), unpictured(own.words))
      : same(prompt.current(), own.words)
    if (kept && beside() === own.beside && chips.shell() === own.shell && allows <= 0) return
    setEarly(undefined)
    unsent(language.t(own.files ? "vxs.unsent.files.changed" : "vxs.chatPlace.unsent.changed"))
  })

  // The message goes out as it was, to what the chips showed when Send was pressed. Any change ends the wait and frees
  // Send for what is in the box now.
  createEffect(() => {
    const own = waiting()
    if (!own) return
    const now = keepSettings(chips)
    // The engine's count of a PDF's pages writes the prompt again with the same words and files.
    if (same(prompt.current(), own.words) && sameChoice(own.shown, now)) {
      // The first model shown counts when none was known at Enter.
      if (!own.shown.model && now.model) own.shown = now
      return
    }
    untrack(() => {
      setWaiting(undefined)
      props.onChanged?.()
    })
  })

  createEffect(() => {
    const kept = props.keptSettings
    if (!kept) return
    // At once: a command must not stand there as a message to a model.
    untrack(() => {
      chips.setShell(kept.shell)
      chips.setAccess(kept.access)
    })
    // Nothing more will come: the message stays and Send works again.
    if (props.reading === "failed") return untrack(() => props.onSettingsBack?.(false))
    if (props.reading === "loading") return
    untrack(() => {
      void restoreSettings(chips, kept).then((all) => {
        if (!composerGone.value) props.onSettingsBack?.(all)
      })
    })
  })

  // A prompt another surface handed over to send (a finding to fix, for example)
  // goes through the same submission as pressing Enter, so it gets the user's
  // model, agent and permissions. Without a model, that submission keeps the
  // prompt in the composer and points the user at connecting one.
  createEffect(() => {
    const text = props.autoSubmit
    if (!text || props.keptSettings) return
    // After a failure too: the send reads them again, and says why when the message has to stay.
    const read = props.reading
      ? props.reading !== "loading"
      : sync().data.provider_loaded && !props.controls.model.loading && !props.controls.agents.loading
    if (!read) return
    // Wait for the default model to be chosen, unless there is none to choose.
    const selection = props.controls.model.selection
    if (!selection.current() && selection.list().length > 0) return
    untrack(() => {
      props.onAutoSubmit?.()
      // A composer the user changed since keeps what they wrote, and an empty
      // one is never submitted, since that would stop a running turn.
      if (text === true ? send.blank() : !holdsHandoff(prompt.current(), text)) return
      void sendDraft(new Event("submit"))
    })
  })

  useTypeBehind({
    editor: () => editorRef,
    box: () => prompt.capture(),
    // A message that came with the page goes out first, without these words.
    ready: () => prompt.ready() && !props.autoSubmit && !search.prompt,
  })

  const handleKeyDown = (event: KeyboardEvent) => {
    leavePill(editorRef, !event.metaKey && !event.ctrlKey && (event.key.length === 1 || event.key === "Enter"))
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "u") {
      event.preventDefault()
      if (store.mode !== "normal") return
      pick()
      return
    }

    if (event.key === "Backspace") {
      const selection = window.getSelection()
      if (selection && selection.isCollapsed) {
        const node = selection.anchorNode
        const offset = selection.anchorOffset
        if (node && node.nodeType === Node.TEXT_NODE) {
          const text = node.textContent ?? ""
          if (/^\u200B+$/.test(text) && offset > 0) {
            const range = document.createRange()
            range.setStart(node, 0)
            range.collapse(true)
            selection.removeAllRanges()
            selection.addRange(range)
          }
        }
      }
    }

    if (event.key === "!" && store.mode === "normal" && !planMode.enabled()) {
      const cursorPosition = getCursorPosition(editorRef)
      if (cursorPosition === 0) {
        changeMode("shell")
        setStore("popover", null)
        event.preventDefault()
        return
      }
    }

    if (event.key === "Escape") {
      // The input method takes it, to drop the word being composed.
      if (isImeComposing(event)) return
      if (store.popover) {
        closePopover()
        event.preventDefault()
        event.stopPropagation()
        return
      }

      if (store.mode === "shell") {
        changeMode("normal")
        event.preventDefault()
        event.stopPropagation()
        return
      }

      if (stoppable()) {
        // Held down, it has closed a list or left the terminal already.
        if (!event.repeat) stopHere()
        event.preventDefault()
        event.stopPropagation()
        return
      }

      if (escBlur()) {
        editorRef.blur()
        event.preventDefault()
        event.stopPropagation()
        return
      }
    }

    if (store.mode === "shell") {
      const { collapsed, cursorPosition, textLength } = getCaretState()
      if (event.key === "Backspace" && collapsed && cursorPosition === 0 && textLength === 0) {
        changeMode("normal")
        event.preventDefault()
        return
      }
    }

    // Handle Shift+Enter BEFORE IME check - Shift+Enter is never used for IME input
    // and should always insert a newline regardless of composition state
    if (event.key === "Enter" && event.shiftKey) {
      addPart({ type: "text", content: "\n", start: 0, end: 0 })
      event.preventDefault()
      return
    }

    if (event.key === "Enter" && isImeComposing(event)) {
      return
    }

    const ctrl = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey

    if (store.popover) {
      if (event.key === "Tab") {
        selectPopoverActive()
        event.preventDefault()
        return
      }
      // A list that found nothing has no row for Enter, which then sends the message.
      if (event.key === "Enter" && foundNothing()) closePopover()
      const nav = event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "Enter"
      const ctrlNav = ctrl && (event.key === "n" || event.key === "p")
      if (store.popover && (nav || ctrlNav)) {
        if (store.popover === "at") {
          // The rows of the letters before are not what was typed.
          if (event.key !== "Enter" || listed.typed === listed.shown) atOnKeyDown(event)
          event.preventDefault()
          return
        }
        if (store.popover === "slash") {
          slashOnKeyDown(event)
          if (event.key === "ArrowUp" || event.key === "ArrowDown" || ctrlNav) {
            scrollSlashActiveIntoView()
          }
        }
        event.preventDefault()
        return
      }
    }

    if (ctrl && event.code === "KeyG") {
      if (store.popover) {
        closePopover()
        event.preventDefault()
        return
      }
      if (stoppable()) {
        stopHere()
        event.preventDefault()
      }
      return
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const { collapsed } = getCaretState()
      if (!collapsed) return

      const cursorPosition = getCursorPosition(editorRef)
      const textContent = prompt
        .current()
        .map((part) => ("content" in part ? part.content : ""))
        .join("")
      const direction = event.key === "ArrowUp" ? "up" : "down"
      // Beside a command they stay in the box, and the comments on a plan always do.
      const beside =
        store.mode !== "shell" &&
        (imageAttachments().length > 0 ||
          prompt.context.items().some((item) => !!item.comment?.trim() && item.plan === undefined))
      if (!canNavigateHistoryAtCursor(direction, textContent, cursorPosition, store.historyIndex >= 0, beside)) return
      if (navigateHistory(direction)) {
        event.preventDefault()
      }
      return
    }

    // Note: Shift+Enter is handled earlier, before IME check
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      if (event.repeat) return
      if (send.stopping()) return
      // Alt+Enter (Option+Enter) queues a message that would steer, or steers one that would queue.
      void submitDraft(event, { alternate: event.altKey })
    }
  }

  const agentsLoading = () => props.controls.agents.loading
  const agentsShouldFadeIn = createMemo<boolean>((prev) => prev ?? agentsLoading())
  const providersLoading = () => props.controls.model.loading
  const coming = () => props.chat?.coming() === true
  const providersShouldFadeIn = createMemo<boolean>((prev) => prev ?? providersLoading())

  const [promptReady] = createResource(
    () => prompt.ready.promise,
    (p) => p,
  )

  const designPlaceholder = () => {
    if (store.mode === "shell") return placeholder()
    if (speed.value() === "research") return RESEARCH_PLACEHOLDER
    return "Ask anything, / for commands, @ for context..."
  }

  // The picker's own name for the model, so the copy of a free model on the user's own account keeps its "(free)" here
  // too and never reads as Vector's copy.
  const currentModelName = () => {
    const current = props.controls.model.selection.current()
    return current ? pickerModelName(current) : language.t("dialog.model.select.title")
  }

  // The chip's tooltip repeats the picker's "May train on your prompts" label for the selected model.
  const modelChipTitle = () => {
    const current = props.controls.model.selection.current()
    const training = current ? freeModelTrainingLabel(current) : undefined
    return training ? `${language.t("command.model.choose")} · ${training}` : language.t("command.model.choose")
  }

  // While a free model labelled "May train on your prompts" is selected, that label alone stays under the composer.
  const trainingLabel = createMemo(() => {
    const current = props.controls.model.selection.current()
    return current ? freeModelTrainingLabel(current) : undefined
  })

  // Section 1.4: a draft with a computer pill, on a model that cannot see images, runs Hands in screen-reader mode.
  const readerNote = createMemo(() => {
    if (!computer || store.mode === "shell") return
    if (!prompt.current().some((part) => part.type === "computer")) return
    const current = props.controls.model.selection.current()
    if (!current || supportsImageInput(current)) return
    return language.t("computer.availability.reader", { model: currentModelName(), name: Hands.NAME })
  })

  const modelControlState = createMemo<ComposerModelControlState>(() => ({
    loading: providersLoading(),
    shouldAnimate: providersShouldFadeIn(),
    paid: props.controls.model.paid,
    title: modelChipTitle(),
    keybind: command.keybindParts("model.choose"),
    model: props.controls.model.selection,
    providerID: props.controls.model.selection.current()?.provider?.id,
    modelName: currentModelName(),
    newLayoutDesigns: props.controls.newLayoutDesigns,
    style: control(),
    onClose: restoreFocus,
    onChooseModel: () => {
      command.trigger("model.choose")
    },
  }))

  const newSession = () => props.variant === "new-session"
  const bindEditorRef = (el: HTMLDivElement) => {
    editorRef = el
    restoreEndOnFocus = true
    props.ref?.(el)
  }
  const showAgentControl = createMemo(() => props.controls.agents.visible && props.controls.agents.options.length > 0)
  // The menu reports the agent in use as chosen again whenever its list is built anew, as when the providers are read.
  // That took the focus, which closed an open model picker, and put the agent's own model over the person's.
  const selectAgent = (value: string | undefined) => {
    if (value === props.controls.agents.current) return
    // Nothing is named when the person picks the agent in use again: it stays, with the model they gave it.
    if (value !== undefined || !signature()) props.controls.agents.select(value)
    restoreFocus()
  }
  const agentControlState = createMemo<ComposerAgentControlState>(() => ({
    title: language.t("command.agent.cycle"),
    keybind: command.keybindParts("agent.cycle"),
    options: props.controls.agents.options,
    current: props.controls.agents.current,
    style: control(),
    onSelect: selectAgent,
  }))
  /** The row the arrows are on, for a screen reader: the editor keeps the focus. */
  const activeOption = () => {
    const at = atActive()
    const slash = slashActive()
    if (store.popover === "slash" && slash && slashFlat().some((item) => item.id === slash))
      return slashOptionID(popoverID, slash)
    if (
      store.popover === "at" &&
      at &&
      atFlat()
        .slice(0, AT_ROWS)
        .some((item) => atKey(item) === at)
    )
      return atOptionID(popoverID, at)
  }
  return (
    <div class="relative size-full flex flex-col gap-0" data-vxs-prompt={signature() ? "" : undefined}>
      {(promptReady(), null)}
      <PromptPopover
        id={popoverID}
        popover={store.popover}
        setSlashPopoverRef={(el) => (slashPopoverRef = el)}
        atFlat={atFlat()}
        atActive={atActive() ?? undefined}
        atKey={atKey}
        setAtActive={setAtActive}
        onAtSelect={handleAtSelect}
        slashFlat={slashFlat()}
        slashActive={slashActive() ?? undefined}
        setSlashActive={setSlashActive}
        onSlashSelect={handleSlashSelect}
        commandKeybind={command.keybind}
        commandKeybindParts={command.keybindParts}
        newLayoutDesigns={props.controls.newLayoutDesigns}
        t={(key) => language.t(key as Parameters<typeof language.t>[0], { name: Hands.NAME, mention: Hands.MENTION })}
      />
      <Show when={needsModel() && !props.connect}>
        <FreeModelStart directory={sdk().directory} nudge={modelStartNudge()} />
      </Show>
      <Show when={signature() && showDelegationChip()}>
        <SignatureDelegatePill
          count={delegationIntent()?.missions.length ?? 0}
          onUse={delegateToParallel}
          onDismiss={dismissDelegation}
        />
      </Show>
      <Show when={signature() && showRecommendationChip() && modelRecommendation()}>
        {(rec) => (
          <SignatureModelPill
            category={taskCategory()}
            model={recommendedModel()?.name ?? rec().model}
            training={recommendedTraining()}
            variant={rec().variant}
            evidence={`${rec().evidence[0]} · ${rec().pricedSamples}/${rec().sampleSize} priced`}
            onUse={useRecommendedModel}
            onDismiss={dismissRecommendation}
          />
        )}
      </Show>
      <Show when={!signature() && showDelegationChip()}>
        <div class="mx-1 mb-2 flex items-center gap-2 rounded-full border border-[#9374ec]/30 bg-[#9374ec]/10 px-3 py-1.5 text-[12px] text-[#d8cdfb] animate-in fade-in">
          <span class="shrink-0 text-[#ad95f5]" aria-hidden="true">
            ⑂
          </span>
          <span class="min-w-0 flex-1 truncate">
            Looks like {delegationIntent()?.missions.length} independent tasks — delegate to parallel agents?
          </span>
          <button
            type="button"
            class="shrink-0 rounded-full bg-[#9374ec] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
            onClick={delegateToParallel}
          >
            Delegate
          </button>
          <button
            type="button"
            class="shrink-0 rounded-full px-2 py-1 text-[11px] font-medium text-[#d8cdfb]/60 transition hover:text-[#d8cdfb]"
            onClick={dismissDelegation}
            aria-label="Dismiss delegation suggestion"
          >
            Dismiss
          </button>
        </div>
      </Show>
      <Show when={!signature() && showRecommendationChip()}>
        <div class="mx-1 mb-2 flex items-center gap-2 rounded-full border border-[#9374ec]/30 bg-[#9374ec]/10 px-3 py-1.5 text-[12px] text-[#d8cdfb] animate-in fade-in">
          <span class="shrink-0 text-[#ad95f5]" aria-hidden="true">
            ✦
          </span>
          <span class="min-w-0 flex-1 truncate">
            Suggested for this {taskCategory()}: {modelRecommendation()?.model} · {modelRecommendation()?.variant}{" "}
            effort — {modelRecommendation()?.evidence[0]} · {modelRecommendation()?.pricedSamples}/
            {modelRecommendation()?.sampleSize} priced
          </span>
          <Show when={recommendedTraining()}>
            {(label) => <span class="shrink-0 text-[color:var(--vx-amber)]">{label()}</span>}
          </Show>
          <button
            type="button"
            class="shrink-0 rounded-full bg-[#9374ec] px-2.5 py-1 text-[11px] font-semibold text-white transition hover:brightness-110"
            onClick={useRecommendedModel}
          >
            Use
          </button>
          <button
            type="button"
            class="shrink-0 rounded-full px-2 py-1 text-[11px] font-medium text-[#d8cdfb]/60 transition hover:text-[#d8cdfb]"
            onClick={dismissRecommendation}
            aria-label="Dismiss model recommendation"
          >
            Dismiss
          </button>
        </div>
      </Show>
      <HostedBar computer={cloudComputer} />
      <Switch>
        <Match when={signature()}>
          <SignatureComposerBox
            name={newSession() ? "session-new-composer" : "session-composer"}
            class={props.class}
            dragging={store.draggingType !== null}
            terminal={store.mode === "shell"}
            loneChip={loneChip()}
            onSubmit={submitDraft}
            overlay={
              <SignatureDropOverlay
                type={store.draggingType}
                label={language.t(
                  store.draggingType === "@mention" ? "prompt.dropzone.file.label" : "prompt.dropzone.label",
                )}
              />
            }
            above={
              <>
                <SignatureContextChips
                  items={contextItems()}
                  active={(item) => {
                    const active = comments.active()
                    return !!item.commentID && item.commentID === active?.id && item.path === active?.file
                  }}
                  onOpen={openComment}
                  onRemove={removeItem}
                />
                <SignatureAttachments
                  attachments={imageAttachments().filter((item) => !documentKind(item))}
                  onOpen={(attachment) =>
                    dialog.show(() => <ImagePreview src={attachment.dataUrl} alt={attachment.filename} />)
                  }
                  onRemove={(id) => removing(() => removeAttachment(id))}
                />
                <SignatureDocuments
                  attachments={imageAttachments()}
                  onMode={(id, remember) => updateAttachment(id, { remember })}
                  onRemove={(id) => removing(() => removeAttachment(id))}
                  paste={pasted() ? { ...pasted()!, lines: pasted()!.text.split(/\r?\n/).length } : undefined}
                  onPasteKeep={() => void keepPasted()}
                  onPasteDismiss={() => setPasted(undefined)}
                />
              </>
            }
            input={fileAttachmentInput()}
            attach={{
              label: language.t("prompt.action.attachFile"),
              keys: command.keybind("file.attach"),
              onPick: pick,
            }}
            editor={
              <div
                data-slot="editor"
                onMouseDown={(e) => {
                  const target = e.target
                  if (!(target instanceof HTMLElement)) return
                  if (target.closest('[data-action^="prompt-"]')) return
                  editorRef?.focus()
                }}
              >
                <div data-slot="scroll" ref={(el) => (scrollRef = el)}>
                  <div
                    data-component="prompt-input"
                    ref={bindEditorRef}
                    // With the Hands chip alone in the box the hint stands behind it (Commands board).
                    data-hint={
                      prompt.current().some((part) => part.type === "computer") &&
                      prompt
                        .current()
                        .every((part) => part.type === "computer" || part.type === "image" || !part.content.trim())
                        ? designPlaceholder()
                        : undefined
                    }
                    role="textbox"
                    aria-multiline="true"
                    aria-label={language.t("vxs.composer.editor")}
                    aria-placeholder={designPlaceholder()}
                    aria-autocomplete="list"
                    aria-controls={store.popover ? popoverID : undefined}
                    aria-expanded={store.popover !== null}
                    aria-activedescendant={activeOption()}
                    contenteditable="true"
                    autocapitalize={store.mode === "normal" ? "sentences" : "off"}
                    autocorrect={store.mode === "normal" ? "on" : "off"}
                    spellcheck={store.mode === "normal"}
                    inputMode="text"
                    // @ts-expect-error
                    autocomplete="off"
                    onInput={handleInput}
                    onPaste={paste}
                    onClick={pressPill}
                    onCompositionStart={handleCompositionStart}
                    onCompositionEnd={handleCompositionEnd}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    onKeyDown={handleKeyDown}
                  />
                  {/* Drawn from the attribute, as a field's placeholder is: it is a hint, not text on the page. It goes
                      when something is typed and stays under attached files, as the board draws it. */}
                  <div
                    data-component={newSession() ? "session-new-design-text" : "session-composer-text"}
                    data-slot="placeholder"
                    data-placeholder={designPlaceholder()}
                    aria-hidden="true"
                    hidden={prompt.current().some((part) => part.type !== "image" && part.content !== "")}
                  />
                </div>
                {/* An empty listbox says nothing to a screen reader, and the editor keeps the focus. */}
                <span role="status" class="sr-only">
                  {store.popover === "slash" && slashFlat().length === 0 ? language.t("vxs.commands.none") : ""}
                  {store.popover === "at" && atFlat().length === 0 ? language.t("vxs.composer.popover.noResults") : ""}
                </span>
              </div>
            }
            research={
              // They set up the next question: none while a plan waits for its answer, and in a chat that has researched
              // already, only once something is typed.
              <Show when={speed.researching() && !plan.waiting() && (prompt.dirty() || !plan.researched())}>
                <SignatureResearchChips
                  depth={researchDepth()}
                  scope={researchScope()}
                  cap={researchCap()}
                  onDepth={setResearchDepth}
                  onScope={setResearchScope}
                />
              </Show>
            }
            tools={
              <>
                <Show when={showAgentControl()}>
                  <ComposerAgentControl state={agentControlState()} />
                </Show>
                {props.toolbar}
                {/* Otherwise the place chip under the box says it. */}
                <Show when={props.compact && store.mode !== "shell"}>
                  <LocalStatusPill
                    reader={localMode}
                    sessionID={props.controls.session.id}
                    sessionTitle={sessionTitle}
                  />
                </Show>
              </>
            }
            mic={
              micAvailable() && !listening() && !transcribing()
                ? { onStart: () => void startVoiceInput(), off: micOff() }
                : undefined
            }
            dictation={
              listening() || transcribing()
                ? { transcribing: transcribing(), onStop: () => dictation?.stop() }
                : undefined
            }
            stop={
              send.stopping() && helpers().count > 0
                ? { helpers: helpers().count, onStop: (scope) => void abort(scope) }
                : undefined
            }
            send={{
              kind:
                send.stopping() || stopsWait()
                  ? "stop"
                  : store.mode === "shell"
                    ? "run"
                    : send.queueing()
                      ? "queue"
                      : "send",
              disabled:
                !stopsWait() &&
                ((sending() && !send.stopping()) || (!working() && send.blank()) || (!send.stopping() && !!zdrHeld())),
              busy: sending() && !stopsWait(),
              onStop: stopsWait() ? stopHere : undefined,
              tabIndex: store.mode === "normal" ? undefined : -1,
              tip: props.needs?.tip,
            }}
          />
          <SignatureChipRow
            model={{
              name: props.controls.model.selection.current()
                ? currentModelName()
                : language.t("vxs.composer.model.choose"),
              missing: !props.controls.model.selection.current(),
              onConnect: needsModel() && !modelsKeptOff(sync().data.provider.unavailable) ? props.connect : undefined,
              title: modelChipTitle(),
              note: zdrNote(zdr.status()?.enabled === true, zdrSticky()),
              keys: command.keybind("model.choose"),
              selection: props.controls.model.selection,
              loading: providersLoading() || (coming() && !props.controls.model.selection.picked()),
              onClose: restoreFocus,
            }}
            coming={coming()}
            retention={
              zdr.status()?.enabled || zdrSticky()
                ? {
                    on: zdr.status()?.enabled === true,
                    reader: zdr,
                    sessionID: props.controls.session.id,
                    onSettings: () => void openZdrSettings(),
                  }
                : undefined
            }
            mode={access}
            effort={effort}
            speed={speed}
            terminal={store.mode === "shell"}
            compact={props.compact}
            usage={props.controls.session.id ? <SessionUsage /> : undefined}
            local={{ reader: localMode, sessionID: props.controls.session.id, sessionTitle }}
            where={
              typeof props.where === "function"
                ? props.where(cloudPlace)
                : (props.where ?? <SignatureWhere cloud={cloudPlace} />)
            }
          />
        </Match>
        <Match when={props.controls.newLayoutDesigns}>
          <div class="flex flex-col gap-3">
            <DockShellForm
              data-component={newSession() ? "session-new-composer" : "session-composer"}
              onSubmit={handleSubmit}
              classList={{
                "group/prompt-input flex min-h-[96px] w-full flex-col rounded-[34px]": true,
                "border-icon-info-active border-dashed": store.draggingType !== null,
                [props.class ?? ""]: !!props.class,
              }}
            >
              <PromptDragOverlay
                type={store.draggingType}
                label={language.t(
                  store.draggingType === "@mention" ? "prompt.dropzone.file.label" : "prompt.dropzone.label",
                )}
              />
              <PromptContextItems
                items={contextItems()}
                active={(item) => {
                  const active = comments.active()
                  return !!item.commentID && item.commentID === active?.id && item.path === active?.file
                }}
                openComment={openComment}
                remove={removeItem}
                t={(key) => language.t(key as Parameters<typeof language.t>[0])}
              />
              <PromptImageAttachments
                attachments={imageAttachments()}
                onOpen={(attachment) =>
                  dialog.show(() => <ImagePreview src={attachment.dataUrl} alt={attachment.filename} />)
                }
                onRemove={(id) => removing(() => removeAttachment(id))}
                removeLabel={language.t("prompt.attachment.remove")}
              />
              {rememberChips()}
              <div
                class="relative min-h-[52px]"
                onMouseDown={(e) => {
                  const target = e.target
                  if (!(target instanceof HTMLElement)) return
                  if (target.closest('[data-action^="prompt-"]')) return
                  editorRef?.focus()
                }}
              >
                <div class="relative max-h-[180px] overflow-y-auto no-scrollbar" ref={(el) => (scrollRef = el)}>
                  <div
                    data-component="prompt-input"
                    ref={bindEditorRef}
                    role="textbox"
                    aria-multiline="true"
                    aria-label={designPlaceholder()}
                    contenteditable="true"
                    autocapitalize={store.mode === "normal" ? "sentences" : "off"}
                    autocorrect={store.mode === "normal" ? "on" : "off"}
                    spellcheck={store.mode === "normal"}
                    inputMode="text"
                    // @ts-expect-error
                    autocomplete="off"
                    onInput={handleInput}
                    onPaste={paste}
                    onClick={() => leavePill(editorRef)}
                    onCompositionStart={handleCompositionStart}
                    onCompositionEnd={handleCompositionEnd}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    onKeyDown={handleKeyDown}
                    classList={{
                      "select-text": true,
                      "min-h-[52px] w-full px-4 pt-4 pb-2 focus:outline-none whitespace-pre-wrap leading-5 text-[15px] font-normal text-v2-text-text-base": true,
                      "[&_[data-type=file]]:text-syntax-property": true,
                      "[&_[data-type=agent]]:text-syntax-type": true,
                      "[&_[data-type=computer]]:text-[#a78bfa]": true,
                      "font-mono!": store.mode === "shell",
                    }}
                  />
                  <div
                    data-component={newSession() ? "session-new-design-text" : "session-composer-text"}
                    class="absolute top-0 inset-x-0 px-4 pt-4 pointer-events-none whitespace-nowrap truncate leading-5 text-[15px] font-normal text-v2-text-text-faint"
                    classList={{ "font-mono!": store.mode === "shell", hidden: prompt.dirty() }}
                  >
                    {designPlaceholder()}
                  </div>
                </div>
              </div>
              <Show when={speed.researching()}>
                <ResearchChips
                  depth={researchDepth()}
                  scope={researchScope()}
                  cap={researchCap()}
                  onDepth={setResearchDepth}
                  onScope={setResearchScope}
                />
              </Show>
              {/* pr-2 and pb-2 must match, and the send button is self-end, so its gap to the box's right and bottom edges stays equal even when a neighbour is taller. */}
              <div class="mt-auto flex min-w-0 items-center gap-1 pr-2 pb-2 pl-3">
                <div
                  class="flex min-w-0 items-center gap-1"
                  classList={{
                    "flex-1": !listening() && !transcribing(),
                    "shrink-0": listening() || transcribing(),
                  }}
                >
                  {fileAttachmentInput()}
                  <Show when={showAgentControl()}>
                    <ComposerAgentControl state={agentControlState()} />
                  </Show>
                  {props.toolbar}
                  <ComposerModelControl state={modelControlState()} />
                  <MenuV2
                    open={composerModeMenuOpen()}
                    onOpenChange={setComposerModeMenuOpen}
                    gutter={6}
                    modal={false}
                    placement="top-start"
                  >
                    <MenuV2.Trigger
                      as={ButtonV2}
                      data-action="prompt-mode"
                      variant="ghost-muted"
                      size="normal"
                      class="max-w-[150px] justify-start"
                      title={access.busy()}
                      aria-busy={access.busy() ? "true" : undefined}
                    >
                      <Show
                        when={access.busy()}
                        fallback={
                          <span class="size-1.5 shrink-0 rounded-full" style={{ background: access.meta().dot }} />
                        }
                      >
                        <Spinner class="size-3 shrink-0" />
                      </Show>
                      <span class="truncate">{access.meta().label}</span>
                      <span class="-ml-0.5 -mr-1 flex shrink-0">
                        <Icon name="chevron-down" size="small" />
                      </span>
                    </MenuV2.Trigger>
                    <MenuV2.Portal>
                      <MenuV2.Content>
                        <div class="w-[266px] p-1" role="group" aria-label="Mode">
                          <div class="px-2 pb-1 pt-1 text-[11px] font-medium text-v2-text-text-faint">Mode</div>
                          {access.options().map((mode) => (
                            <button
                              type="button"
                              disabled={mode.disabled}
                              class="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/[0.06] disabled:pointer-events-none disabled:opacity-60"
                              onClick={() => {
                                access.set(mode.id)
                                setComposerModeMenuOpen(false)
                              }}
                            >
                              <span class="mt-1 size-2 shrink-0 rounded-full" style={{ background: mode.dot }} />
                              <span class="min-w-0 flex-1">
                                <span class="block text-[13px] font-medium text-v2-text-text-base">{mode.label}</span>
                                <span class="block text-[11px] leading-4 text-v2-text-text-muted">
                                  {mode.description}
                                </span>
                              </span>
                              <Show when={access.value() === mode.id}>
                                <Icon name="check" size="small" class="mt-0.5 shrink-0 text-v2-text-text-accent" />
                              </Show>
                            </button>
                          ))}
                        </div>
                      </MenuV2.Content>
                    </MenuV2.Portal>
                  </MenuV2>
                  <Show when={!providersLoading() && store.mode !== "shell" && effort.visible()}>
                    <div
                      data-component="prompt-variant-control"
                      class="[&_[data-action=prompt-model-variant]]:![font-weight:440]"
                      classList={{
                        "animate-in fade-in": providersShouldFadeIn(),
                      }}
                    >
                      <TooltipV2
                        placement="top"
                        gutter={4}
                        value={
                          <div class="max-w-64">
                            <div class="font-medium">
                              {modelVariantLabel(props.controls.model.selection.variant.current())}
                            </div>
                            <div class="mt-1 text-v2-text-text-muted">
                              {modelVariantDescription(props.controls.model.selection.variant.current())}
                            </div>
                            <div class="mt-2 flex items-center gap-2">
                              <span>{language.t("command.model.variant.cycle")}</span>
                              <KeybindV2 keys={command.keybindParts("model.variant.cycle")} variant="neutral" />
                            </div>
                          </div>
                        }
                      >
                        <MenuV2
                          gutter={6}
                          modal={false}
                          placement="top-start"
                          onOpenChange={(open) => setStore("variantOpen", open)}
                        >
                          <MenuV2.Trigger
                            as={ButtonV2}
                            data-action="prompt-model-variant"
                            variant="ghost-muted"
                            size="normal"
                            class="max-w-[160px] justify-start capitalize"
                            classList={{
                              "!text-[#c9b2ff] [text-shadow:0_0_14px_rgba(155,108,255,0.7)]": effort.isMax(),
                            }}
                            style={control()}
                          >
                            <span class="truncate">
                              {modelVariantLabel(props.controls.model.selection.variant.current())}
                            </span>
                            <span class="-ml-0.5 -mr-1 flex shrink-0">
                              <Icon name="chevron-down" size="small" />
                            </span>
                          </MenuV2.Trigger>
                          <MenuV2.Portal>
                            <MenuV2.Content>
                              <div class="w-[248px] px-3 py-2.5" role="group" aria-label="Model effort">
                                <div class="flex items-center justify-between pb-2.5">
                                  <span class="text-xs font-medium text-v2-text-text-base">Effort</span>
                                  <span
                                    class="text-xs capitalize text-v2-text-text-muted"
                                    classList={{ "!text-[#c9b2ff]": effort.isMax() }}
                                  >
                                    {modelVariantLabel(props.controls.model.selection.variant.current())}
                                  </span>
                                </div>
                                <div
                                  class="vector-effort-track"
                                  data-max={effort.progress() >= 100 ? "true" : "false"}
                                  style={`--vector-effort-progress: ${effort.progress()}%; --vector-effort-fill: ${effort.fill()}%; --vector-effort-steps: ${Math.max(effort.variants().length, 1)}; --vector-effort-t: ${(effort.progress() / 100).toFixed(3)};`}
                                >
                                  <div class="vector-effort-thumb" aria-hidden="true" />
                                  <input
                                    class="vector-effort-input"
                                    type="range"
                                    min="0"
                                    max={Math.max(effort.variants().length - 1, 0)}
                                    step="1"
                                    value={effort.index()}
                                    aria-label="Model effort"
                                    aria-valuetext={modelVariantLabel(props.controls.model.selection.variant.current())}
                                    title={`${modelVariantLabel(props.controls.model.selection.variant.current())} — ${modelVariantDescription(props.controls.model.selection.variant.current())}`}
                                    onInput={(event) => effort.select(Number(event.currentTarget.value))}
                                  />
                                </div>
                                <div class="flex items-center justify-between pt-2 text-[10px] text-v2-text-text-faint">
                                  <span>{modelVariantLabel(effort.variants()[0])}</span>
                                  <span classList={{ "!text-[#c9b2ff]": effort.isMax() }}>
                                    {modelVariantLabel(effort.variants()[effort.variants().length - 1])}
                                  </span>
                                </div>
                                <div
                                  class="mt-2 rounded-lg border border-[color:var(--vx-line)] bg-black/25 px-2.5 py-2 text-[11px] leading-4 text-v2-text-text-muted"
                                  classList={{ "!border-[#a78bfa]/30 !text-[#d5c8f5]": effort.isMax() }}
                                >
                                  {modelVariantDescription(props.controls.model.selection.variant.current())}
                                </div>
                              </div>
                            </MenuV2.Content>
                          </MenuV2.Portal>
                        </MenuV2>
                      </TooltipV2>
                    </div>
                  </Show>
                  <Show when={store.mode !== "shell"}>
                    <MenuV2
                      open={executionModeMenuOpen()}
                      onOpenChange={setExecutionModeMenuOpen}
                      gutter={6}
                      modal={false}
                      placement="top-start"
                    >
                      <MenuV2.Trigger
                        as={ButtonV2}
                        data-action="prompt-execution-mode"
                        variant="ghost-muted"
                        size="normal"
                        class="justify-start"
                        classList={{
                          "max-w-[116px]": speed.value() !== "research",
                          "max-w-[148px]": speed.value() === "research",
                          "!text-[#c9b2ff] [text-shadow:0_0_14px_rgba(155,108,255,0.45)]": speed.value() === "fast",
                          "!text-[#9ce0cf]": speed.value() === "quick",
                          "!text-[#a9c8ff]": speed.value() === "research",
                        }}
                      >
                        <span class="size-1.5 shrink-0 rounded-full" style={{ background: speed.meta().dot }} />
                        <span class="truncate">{speed.meta().label}</span>
                        <span class="-ml-0.5 -mr-1 flex shrink-0">
                          <Icon name="chevron-down" size="small" />
                        </span>
                      </MenuV2.Trigger>
                      <MenuV2.Portal>
                        <MenuV2.Content>
                          <div class="w-[286px] p-1" role="group" aria-label="Mode" data-component="prompt-mode-menu">
                            <div class="px-2 pb-1 pt-1 text-[11px] font-medium text-v2-text-text-faint">Mode</div>
                            {speed.modes().map((mode) => (
                              <button
                                type="button"
                                class="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/[0.06]"
                                onClick={() => {
                                  speed.set(mode.id)
                                  setExecutionModeMenuOpen(false)
                                }}
                              >
                                <span class="mt-1 size-2 shrink-0 rounded-full" style={{ background: mode.dot }} />
                                <span class="min-w-0 flex-1">
                                  <span class="flex items-center gap-1.5 text-[13px] font-medium text-v2-text-text-base">
                                    {mode.label}
                                    <Show when={mode.preview}>
                                      <span data-component="research-preview-label">{PREVIEW}</span>
                                    </Show>
                                  </span>
                                  <span class="block text-[11px] leading-4 text-v2-text-text-muted">
                                    {mode.description}
                                  </span>
                                </span>
                                <Show when={speed.value() === mode.id}>
                                  <Icon name="check" size="small" class="mt-0.5 shrink-0 text-v2-text-text-accent" />
                                </Show>
                              </button>
                            ))}
                          </div>
                        </MenuV2.Content>
                      </MenuV2.Portal>
                    </MenuV2>
                  </Show>
                  <Show when={store.mode !== "shell"}>
                    <LocalStatusPill
                      reader={localMode}
                      sessionID={props.controls.session.id}
                      sessionTitle={sessionTitle}
                    />
                    <ZdrChip
                      on={zdr.status()?.enabled === true}
                      sticky={zdrSticky()}
                      reader={zdr}
                      sessionID={props.controls.session.id}
                      sessionTitle={sessionTitle}
                      onSettings={() => openZdrSettings()}
                    />
                  </Show>
                </div>
                <Show when={micAvailable() && !listening() && !transcribing()}>
                  <button
                    data-action="prompt-mic"
                    type="button"
                    class="grid size-9 shrink-0 place-items-center rounded-full text-v2-icon-icon-muted transition hover:bg-white/[0.06] hover:text-v2-text-text-base disabled:opacity-40"
                    title={micOff() ?? "Dictate prompt"}
                    aria-label="Dictate prompt"
                    disabled={micOff() !== undefined}
                    onClick={() => void startVoiceInput()}
                  >
                    <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
                      <path
                        d="M8 9.6a2.1 2.1 0 0 0 2.1-2.1V4.1a2.1 2.1 0 1 0-4.2 0v3.4A2.1 2.1 0 0 0 8 9.6Zm4-2.1a4 4 0 0 1-8 0M8 11.5v2M6 13.5h4"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.35"
                        stroke-linecap="round"
                      />
                    </svg>
                  </button>
                </Show>
                <Show when={listening() || transcribing()}>
                  <DictationIndicator
                    state={transcribing() ? "transcribing" : "listening"}
                    level={recordingLevel()}
                    onStop={() => dictation?.stop()}
                  />
                </Show>
                <HostedRunButton
                  computer={cloudComputer}
                  off={cloudOff()}
                  onRun={() => void whenCloudOpen(() => showCloud(delegationPromptText()))}
                />
                <button
                  data-action="prompt-attach"
                  type="button"
                  class="grid size-9 shrink-0 place-items-center rounded-full text-v2-icon-icon-muted transition hover:bg-white/[0.06] hover:text-v2-text-text-base"
                  title={language.t("prompt.action.attachFile")}
                  aria-label={language.t("prompt.action.attachFile")}
                  onClick={() => fileInputRef?.click()}
                >
                  <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
                    <path
                      d="M12.8 7.2 8.3 11.7a2.6 2.6 0 0 1-3.68-3.68l4.6-4.6a1.75 1.75 0 0 1 2.47 2.47l-4.6 4.6a.9.9 0 0 1-1.27-1.27l4.24-4.25"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </button>
                <Show when={send.stopping() && helpers().count > 0}>
                  <StopMenu
                    class="size-9 self-end rounded-[8px] text-v2-icon-icon-muted hover:bg-white/[0.06] hover:text-v2-text-text-base"
                    helpers={helpers().count}
                    onStop={(scope) => void abort(scope)}
                  />
                </Show>
                <TooltipV2 class="self-end" placement="top" inactive={!working() && send.blank()} value={tip()}>
                  <IconButton
                    data-action="prompt-submit"
                    type="submit"
                    disabled={
                      (sending() && !send.stopping()) ||
                      (!working() && send.blank()) ||
                      (!send.stopping() && !!zdrHeld())
                    }
                    aria-busy={sending() || undefined}
                    tabIndex={store.mode === "normal" ? undefined : -1}
                    icon={send.stopping() ? "stop" : store.mode === "shell" ? "arrow-undo-down" : "arrow-up"}
                    variant="primary"
                    class="ml-1 size-9 shrink-0 self-end rounded-[8px] p-[8px] text-v2-icon-icon-muted shadow-[var(--v2-elevation-button-contrast)] disabled:opacity-50"
                    style={{
                      "background-image":
                        "linear-gradient(180deg,var(--v2-alpha-light-20) 0%,var(--v2-alpha-light-0) 100%),linear-gradient(90deg,var(--v2-background-bg-contrast) 0%,var(--v2-background-bg-contrast) 100%)",
                    }}
                    aria-label={
                      send.stopping()
                        ? language.t("prompt.action.stop")
                        : language.t(send.queueing() ? "prompt.action.queue" : "prompt.action.send")
                    }
                  />
                </TooltipV2>
              </div>
            </DockShellForm>
          </div>
        </Match>
        <Match when>
          <DockShellForm
            onSubmit={handleSubmit}
            classList={{
              "group/prompt-input": true,
              "focus-within:shadow-xs-border": true,
              "border-icon-info-active border-dashed": store.draggingType !== null,
              [props.class ?? ""]: !!props.class,
            }}
          >
            <PromptDragOverlay
              type={store.draggingType}
              label={language.t(
                store.draggingType === "@mention" ? "prompt.dropzone.file.label" : "prompt.dropzone.label",
              )}
            />
            <PromptContextItems
              items={contextItems()}
              active={(item) => {
                const active = comments.active()
                return !!item.commentID && item.commentID === active?.id && item.path === active?.file
              }}
              openComment={openComment}
              remove={removeItem}
              t={(key) => language.t(key as Parameters<typeof language.t>[0])}
            />
            <PromptImageAttachments
              attachments={imageAttachments()}
              onOpen={(attachment) =>
                dialog.show(() => <ImagePreview src={attachment.dataUrl} alt={attachment.filename} />)
              }
              onRemove={(id) => removing(() => removeAttachment(id))}
              removeLabel={language.t("prompt.attachment.remove")}
            />
            {rememberChips()}
            <Show when={speed.researching()}>
              <ResearchChips
                depth={researchDepth()}
                scope={researchScope()}
                cap={researchCap()}
                onDepth={setResearchDepth}
                onScope={setResearchScope}
              />
            </Show>
            <div
              class="relative"
              onMouseDown={(e) => {
                const target = e.target
                if (!(target instanceof HTMLElement)) return
                if (
                  target.closest(
                    '[data-action="prompt-attach"], [data-action="prompt-submit"], [data-action="prompt-mic"], [data-action="prompt-hosted"]',
                  )
                ) {
                  return
                }
                editorRef?.focus()
              }}
            >
              <div
                class="relative max-h-[240px] overflow-y-auto no-scrollbar"
                ref={(el) => (scrollRef = el)}
                style={{ "scroll-padding-bottom": space }}
              >
                <div
                  data-component="prompt-input"
                  ref={bindEditorRef}
                  role="textbox"
                  aria-multiline="true"
                  aria-label={placeholder()}
                  contenteditable="true"
                  autocapitalize={store.mode === "normal" ? "sentences" : "off"}
                  autocorrect={store.mode === "normal" ? "on" : "off"}
                  spellcheck={store.mode === "normal"}
                  inputMode="text"
                  // @ts-expect-error
                  autocomplete="off"
                  onInput={handleInput}
                  onPaste={paste}
                  onClick={() => leavePill(editorRef)}
                  onCompositionStart={handleCompositionStart}
                  onCompositionEnd={handleCompositionEnd}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  onKeyDown={handleKeyDown}
                  classList={{
                    "select-text": true,
                    "w-full pl-3 pr-2 pt-2 text-14-regular text-text-strong focus:outline-none whitespace-pre-wrap": true,
                    "[&_[data-type=file]]:text-syntax-property": true,
                    "[&_[data-type=agent]]:text-syntax-type": true,
                    "[&_[data-type=computer]]:text-[#a78bfa]": true,
                    "font-mono!": store.mode === "shell",
                  }}
                  style={{ "padding-bottom": space }}
                />
                <div
                  class="absolute top-0 inset-x-0 pl-3 pr-2 pt-2 text-14-regular text-text-weak pointer-events-none whitespace-nowrap truncate"
                  classList={{ "font-mono!": store.mode === "shell" }}
                  style={{ "padding-bottom": space, display: prompt.dirty() ? "none" : undefined }}
                >
                  {placeholder()}
                </div>
              </div>

              <div
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-0 bottom-0"
                style={{
                  height: space,
                  background:
                    "linear-gradient(to top, var(--surface-raised-stronger-non-alpha) calc(100% - 20px), transparent)",
                }}
              />

              <div class="pointer-events-none absolute bottom-2 left-3 right-4 flex min-w-0 items-center justify-end gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept={ACCEPTED_FILE_TYPES.join(",")}
                  class="hidden"
                  onChange={(e) => {
                    const list = e.currentTarget.files
                    if (list) void addAttachments(Array.from(list))
                    e.currentTarget.value = ""
                  }}
                />

                <div class="pointer-events-auto flex min-w-0 flex-1 items-center justify-end gap-1">
                  <Show when={micAvailable() && !listening() && !transcribing()}>
                    <button
                      data-action="prompt-mic"
                      type="button"
                      class="grid size-9 shrink-0 place-items-center rounded-full text-text-muted transition hover:bg-white/[0.06] hover:text-text-strong disabled:opacity-40"
                      title={micOff() ?? "Dictate prompt"}
                      aria-label="Dictate prompt"
                      disabled={micOff() !== undefined}
                      onClick={() => void startVoiceInput()}
                    >
                      <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
                        <path
                          d="M8 9.6a2.1 2.1 0 0 0 2.1-2.1V4.1a2.1 2.1 0 1 0-4.2 0v3.4A2.1 2.1 0 0 0 8 9.6Zm4-2.1a4 4 0 0 1-8 0M8 11.5v2M6 13.5h4"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.35"
                          stroke-linecap="round"
                        />
                      </svg>
                    </button>
                  </Show>
                  <Show when={listening() || transcribing()}>
                    <DictationIndicator
                      state={transcribing() ? "transcribing" : "listening"}
                      level={recordingLevel()}
                      onStop={() => dictation?.stop()}
                    />
                  </Show>
                  <HostedRunButton
                    computer={cloudComputer}
                    off={cloudOff()}
                    onRun={() => void whenCloudOpen(() => showCloud(delegationPromptText()))}
                  />
                  <button
                    data-action="prompt-attach"
                    type="button"
                    class="grid size-9 shrink-0 place-items-center rounded-full text-text-muted transition hover:bg-white/[0.06] hover:text-text-strong"
                    title={language.t("prompt.action.attachFile")}
                    aria-label={language.t("prompt.action.attachFile")}
                    onClick={() => fileInputRef?.click()}
                  >
                    <svg viewBox="0 0 16 16" class="size-4" aria-hidden="true">
                      <path
                        d="M12.8 7.2 8.3 11.7a2.6 2.6 0 0 1-3.68-3.68l4.6-4.6a1.75 1.75 0 0 1 2.47 2.47l-4.6 4.6a.9.9 0 0 1-1.27-1.27l4.24-4.25"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      />
                    </svg>
                  </button>
                  <Show when={send.stopping() && helpers().count > 0}>
                    <StopMenu
                      class="size-9 rounded-[8px] text-text-muted hover:bg-white/[0.06] hover:text-text-strong"
                      helpers={helpers().count}
                      onStop={(scope) => void abort(scope)}
                    />
                  </Show>
                  <Tooltip placement="top" inactive={!working() && send.blank()} value={tip()}>
                    <IconButton
                      data-action="prompt-submit"
                      type="submit"
                      disabled={
                        (sending() && !send.stopping()) ||
                        (!working() && send.blank()) ||
                        (!send.stopping() && !!zdrHeld())
                      }
                      aria-busy={sending() || undefined}
                      tabIndex={store.mode === "normal" ? undefined : -1}
                      icon={send.stopping() ? "stop" : store.mode === "shell" ? "arrow-undo-down" : "arrow-up"}
                      variant="primary"
                      class="ml-1 mr-1 size-9 shrink-0 rounded-[8px]"
                      aria-label={
                        send.stopping()
                          ? language.t("prompt.action.stop")
                          : language.t(send.queueing() ? "prompt.action.queue" : "prompt.action.send")
                      }
                    />
                  </Tooltip>
                </div>
              </div>
            </div>
          </DockShellForm>
          <Show when={store.mode === "normal" || store.mode === "shell"}>
            <DockTray attach="top">
              <div class="px-1.75 pt-5.5 pb-2 flex items-center gap-2 min-w-0">
                <div class="flex items-center gap-1.5 min-w-0 flex-1 relative">
                  <div
                    class="h-7 flex items-center gap-1.5 min-w-0 absolute inset-0"
                    style={{
                      padding: "0 0px 0 8px",
                      ...shell(),
                    }}
                  >
                    <Icon name="console" />
                    <span class="truncate text-13-medium text-text-base">{language.t("prompt.mode.shell")}</span>
                    <div class="flex-1" />
                    <Button
                      variant="ghost"
                      class="text-text-base"
                      onClick={() => {
                        changeMode("normal")
                      }}
                    >
                      {language.t("common.cancel")}
                    </Button>
                  </div>
                  <div class="flex items-center gap-1.5 min-w-0 flex-1 h-7">
                    <Show when={!agentsLoading()}>
                      <div
                        data-component="prompt-agent-control"
                        classList={{ "animate-in fade-in duration-300": agentsShouldFadeIn() }}
                      >
                        <TooltipKeybind
                          placement="top"
                          gutter={4}
                          title={language.t("command.agent.cycle")}
                          keybind={command.keybind("agent.cycle")}
                        >
                          <Select
                            size="normal"
                            options={props.controls.agents.options}
                            current={props.controls.agents.current}
                            onSelect={selectAgent}
                            class="capitalize max-w-[160px] text-text-base"
                            valueClass="truncate text-13-regular text-text-base"
                            triggerStyle={control()}
                            triggerProps={{ "data-action": "prompt-agent" }}
                            variant="ghost"
                          />
                        </TooltipKeybind>
                      </div>
                    </Show>
                    <Show when={!providersLoading()}>
                      <Show when={store.mode !== "shell"}>
                        <div
                          data-component="prompt-model-control"
                          classList={{ "animate-in fade-in duration-300": providersShouldFadeIn() }}
                        >
                          <TooltipKeybind
                            placement="top"
                            gutter={4}
                            title={modelChipTitle()}
                            keybind={command.keybind("model.choose")}
                          >
                            <Button
                              type="button"
                              data-action="prompt-model"
                              variant="ghost"
                              size="normal"
                              class="min-w-0 max-w-[320px] text-13-regular text-text-base group"
                              style={control()}
                              onClick={() => {
                                modelControlState().onChooseModel()
                                restoreFocus()
                              }}
                            >
                              <Show when={props.controls.model.selection.current()?.provider?.id}>
                                <ProviderIcon
                                  id={props.controls.model.selection.current()?.provider?.id ?? ""}
                                  class="size-4 shrink-0 opacity-40 group-hover:opacity-100 transition-opacity duration-150"
                                  style={{ "will-change": "opacity", transform: "translateZ(0)" }}
                                />
                              </Show>
                              <span class="truncate">{currentModelName()}</span>
                              <Icon name="chevron-down" size="small" class="shrink-0" />
                            </Button>
                          </TooltipKeybind>
                        </div>
                        <Show when={effort.visible()}>
                          <div
                            data-component="prompt-variant-control"
                            classList={{ "animate-in fade-in duration-300": providersShouldFadeIn() }}
                          >
                            <TooltipKeybind
                              placement="top"
                              gutter={4}
                              title={`${modelVariantLabel(props.controls.model.selection.variant.current())}: ${modelVariantDescription(props.controls.model.selection.variant.current())}`}
                              keybind={command.keybind("model.variant.cycle")}
                            >
                              <Select
                                size="normal"
                                options={effort.variants()}
                                current={props.controls.model.selection.variant.current() ?? "default"}
                                label={modelVariantLabel}
                                onSelect={(value) => {
                                  props.controls.model.selection.variant.set(value === "default" ? undefined : value)
                                  restoreFocus()
                                }}
                                class="capitalize max-w-[160px] text-text-base"
                                valueClass="truncate text-13-regular text-text-base"
                                triggerStyle={control()}
                                triggerProps={{ "data-action": "prompt-model-variant" }}
                                variant="ghost"
                              />
                            </TooltipKeybind>
                          </div>
                        </Show>
                        <TooltipV2 placement="top" gutter={4} value={speed.meta().description}>
                          <Select
                            size="normal"
                            options={speed.modes().map((mode) => mode.id)}
                            current={speed.value()}
                            label={(value) => MODES.find((mode) => mode.id === value)?.label ?? "Normal"}
                            onSelect={(value) => {
                              speed.set(value as Mode)
                              restoreFocus()
                            }}
                            class="max-w-[140px] text-text-base"
                            valueClass="truncate text-13-regular text-text-base"
                            triggerStyle={control()}
                            triggerProps={{ "data-action": "prompt-execution-mode" }}
                            variant="ghost"
                          />
                        </TooltipV2>
                        <LocalStatusPill
                          reader={localMode}
                          sessionID={props.controls.session.id}
                          sessionTitle={sessionTitle}
                        />
                        <ZdrChip
                          on={zdr.status()?.enabled === true}
                          sticky={zdrSticky()}
                          reader={zdr}
                          sessionID={props.controls.session.id}
                          sessionTitle={sessionTitle}
                          onSettings={() => openZdrSettings()}
                        />
                      </Show>
                    </Show>
                  </div>
                </div>
              </div>
            </DockTray>
          </Show>
        </Match>
      </Switch>
      <Show when={zdrWaits()}>
        <div data-component="zdr-waiting" class="px-3 pt-2 text-12-regular" role="status">
          {language.t("prompt.zdr.waiting")}
        </div>
      </Show>
      <Show when={zdrHeld()}>
        {(message) => (
          <Show
            when={signature()}
            fallback={
              <ZdrBanner
                message={message()}
                ready={readyNow(zdr.status(), selectedKey())}
                onUse={useZdrModel}
                onSettings={() => openZdrSettings()}
              />
            }
          >
            <SignatureZdrCard
              message={message()}
              ready={readyNow(zdr.status(), selectedKey())}
              onUse={(model) => {
                useZdrModel(model)
                restoreFocus()
              }}
              onSettings={() => openZdrSettings()}
            />
          </Show>
        )}
      </Show>
      <Show when={unsized()}>{(model) => <ContextSizeNote model={model().name} onSet={() => askSize(model())} />}</Show>
      <Show when={store.mode !== "shell" && trainingLabel()}>
        {(label) => (
          <div data-component="free-model-training-notice" class="px-3 pt-2 text-12-regular" role="note">
            {label()}
          </div>
        )}
      </Show>
      <Show when={readerNote()}>
        {(note) => (
          <div data-component="computer-reader-notice" class="px-3 pt-2 text-12-regular" role="note">
            {note()}
          </div>
        )}
      </Show>
    </div>
  )
}

/**
 * The chevron beside Stop while helpers run (5.I.2): stop only the main turn, or the main turn and every helper this
 * conversation started. A type="button" control, so opening it never submits the composer form it sits in.
 */
const StopMenu: Component<{ helpers: number; onStop: (scope: StopScope) => void; class?: string }> = (props) => {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const pick = (scope: StopScope) => {
    setOpen(false)
    props.onStop(scope)
  }
  return (
    <MenuV2 open={open()} onOpenChange={setOpen} gutter={6} modal={false} placement="top-end">
      <MenuV2.Trigger
        as="button"
        type="button"
        data-action="prompt-stop-menu"
        class={`grid shrink-0 place-items-center transition ${props.class ?? ""}`}
        title={language.t("prompt.stop.menu")}
        aria-label={language.t("prompt.stop.menu")}
      >
        <Icon name="chevron-down" size="small" />
      </MenuV2.Trigger>
      <MenuV2.Portal>
        <MenuV2.Content data-component="prompt-stop-menu">
          <MenuV2.Item onSelect={() => pick("turn")}>{language.t("prompt.stop.turn")}</MenuV2.Item>
          <MenuV2.Item onSelect={() => pick("all")}>
            {language.t("prompt.stop.helpers", { count: props.helpers })}
          </MenuV2.Item>
        </MenuV2.Content>
      </MenuV2.Portal>
    </MenuV2>
  )
}

// Deep research's chip row: Depth (Auto, Focused, Deep) and Sources pick what the message asks for, and Cap says what
// stops the run.
function ResearchChips(props: {
  depth: Depth
  scope: Research.Scope
  cap: string
  onDepth: (depth: Depth) => void
  onScope: (scope: Research.Scope) => void
}) {
  return (
    <div data-component="research-chips" role="group" aria-label="Deep research options">
      <ResearchChip
        name="Depth"
        value={props.depth}
        options={DEPTHS}
        current={DEPTHS.find((item) => item.value === props.depth)?.label ?? "Auto"}
        onSelect={props.onDepth}
      />
      <ResearchChip
        name="Sources"
        value={props.scope}
        options={SCOPES.map((item) => ({ ...item, description: undefined }))}
        current={scopeLabel(props.scope)}
        onSelect={props.onScope}
      />
      <TooltipV2
        placement="top"
        gutter={4}
        value="What stops this research: your own run cap when you set one, otherwise Deep research's default for the depth."
      >
        <span data-slot="research-chip" data-static="true">
          {props.cap}
        </span>
      </TooltipV2>
    </div>
  )
}

function ResearchChip<T extends string>(props: {
  name: string
  value: T
  options: readonly { value: T; label: string; description?: string }[]
  current: string
  onSelect: (value: T) => void
}) {
  const [open, setOpen] = createSignal(false)
  return (
    <MenuV2 open={open()} onOpenChange={setOpen} gutter={6} modal={false} placement="top-start">
      <MenuV2.Trigger
        as="button"
        type="button"
        data-slot="research-chip"
        aria-label={`${props.name}: ${props.current}`}
      >
        <span data-slot="research-chip-name">{props.name}</span>
        <span>{props.current}</span>
        <Icon name="chevron-down" size="small" />
      </MenuV2.Trigger>
      <MenuV2.Portal>
        <MenuV2.Content>
          <div class="w-[286px] p-1" role="group" aria-label={props.name}>
            <div class="px-2 pb-1 pt-1 text-[11px] font-medium text-v2-text-text-faint">{props.name}</div>
            {props.options.map((option) => (
              <button
                type="button"
                class="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/[0.06]"
                onClick={() => {
                  props.onSelect(option.value)
                  setOpen(false)
                }}
              >
                <span class="min-w-0 flex-1">
                  <span class="block text-[13px] font-medium text-v2-text-text-base">{option.label}</span>
                  <Show when={option.description}>
                    <span class="block text-[11px] leading-4 text-v2-text-text-muted">{option.description}</span>
                  </Show>
                </span>
                <Show when={props.value === option.value}>
                  <Icon name="check" size="small" class="mt-0.5 shrink-0 text-v2-text-text-accent" />
                </Show>
              </button>
            ))}
          </div>
        </MenuV2.Content>
      </MenuV2.Portal>
    </MenuV2>
  )
}

type ComposerAgentControlState = {
  title: string
  keybind: string[]
  options: string[]
  current: string
  style: JSX.CSSProperties | undefined
  onSelect: (value: string | undefined) => void
}

type ComposerModelControlState = {
  loading: boolean
  shouldAnimate: boolean
  paid: boolean
  title: string
  keybind: string[]
  model: ReturnType<typeof useLocal>["model"]
  providerID?: string
  modelName: string
  newLayoutDesigns: boolean
  style: JSX.CSSProperties | undefined
  onClose: () => void
  onChooseModel: () => void
}

function ComposerAgentControl(props: { state: ComposerAgentControlState }) {
  // The same names are the same list, so an open menu stays open while the page around it loads.
  const options = createMemo(() => props.state.options, [], {
    equals: (a, b) => a.length === b.length && a.every((name, index) => name === b[index]),
  })
  return (
    <div class="relative">
      <div class="pointer-events-none absolute left-2 top-1/2 z-10 flex size-4 -translate-y-1/2 items-center justify-center text-v2-icon-icon-muted">
        <Icon name="sliders" size="small" />
      </div>
      <TooltipV2
        placement="top"
        gutter={4}
        value={
          <>
            {props.state.title}
            <KeybindV2 keys={props.state.keybind} variant="neutral" />
          </>
        }
      >
        <Select
          size="normal"
          options={options()}
          current={props.state.current}
          onSelect={props.state.onSelect}
          class="max-w-[175px] justify-start text-v2-text-text-faint [&_[data-component=icon]]:text-v2-icon-icon-muted"
          valueClass="truncate pl-5 text-[13px] font-[440] leading-5 text-v2-text-text-faint"
          triggerStyle={props.state.style}
          triggerProps={{ "data-action": "prompt-agent" }}
          variant="ghost"
        />
      </TooltipV2>
    </div>
  )
}

function ComposerModelControl(props: { state: ComposerModelControlState }) {
  return (
    <Show when={!props.state.loading}>
      <TooltipV2
        placement="top"
        gutter={4}
        value={
          <>
            {props.state.title}
            <KeybindV2 keys={props.state.keybind} variant="neutral" />
          </>
        }
      >
        <Show
          when={props.state.newLayoutDesigns}
          fallback={
            <Button
              type="button"
              data-action="prompt-model"
              variant="ghost"
              size="normal"
              class="min-w-0 max-w-[220px] justify-start text-[13px] font-[440] leading-5 text-v2-text-text-faint group"
              classList={{ "animate-in fade-in": props.state.shouldAnimate }}
              style={props.state.style}
              onClick={() => {
                props.state.onChooseModel()
                props.state.onClose()
              }}
            >
              <ModelControlContent state={props.state} />
            </Button>
          }
        >
          <ButtonV2
            type="button"
            data-action="prompt-model"
            variant="ghost-muted"
            size="normal"
            class="min-w-0 max-w-[220px] justify-start ![font-weight:440] group"
            classList={{ "animate-in fade-in": props.state.shouldAnimate }}
            style={props.state.style}
            onClick={() => {
              props.state.onChooseModel()
              props.state.onClose()
            }}
          >
            <ModelControlContent state={props.state} v2 />
          </ButtonV2>
        </Show>
      </TooltipV2>
    </Show>
  )
}

function ModelControlContent(props: { state: ComposerModelControlState; v2?: boolean }) {
  return (
    <>
      <Show when={props.state.providerID}>
        {(providerID) => (
          <ProviderIcon
            id={providerID()}
            class="size-4 shrink-0 opacity-40 group-hover:opacity-100 transition-opacity duration-150"
            style={{ "will-change": "opacity", transform: "translateZ(0)" }}
          />
        )}
      </Show>
      <span class="truncate">{props.state.modelName}</span>
      <span class={props.v2 ? "-ml-0.5 -mr-1 flex shrink-0" : "-ml-1 shrink-0 flex size-fit"}>
        <Icon name="chevron-down" size="small" class="text-v2-icon-icon-muted" />
      </span>
    </>
  )
}
import { Billing } from "@vectordevai/schema/billing"
