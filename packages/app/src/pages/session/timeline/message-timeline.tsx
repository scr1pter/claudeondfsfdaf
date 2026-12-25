import { FreeModelsLimit } from "@/components/free-models-limit"
import { CodiumError } from "@/components/codium-error"
import { BudgetStop } from "@/components/budget-stop"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
  untrack,
  type Accessor,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import { useNavigate } from "@solidjs/router"
import { createVirtualizer, defaultRangeExtractor, elementScroll, type VirtualItem } from "@tanstack/solid-virtual"
import { Card } from "@vectordevai/ui/card"
import { ComputerRunCard } from "@vectordevai/session-ui/computer-tool"
import { BrowserGroup } from "@/signature/screens/browser/browser-group"
import { browserControl } from "@/signature/screens/browser/control-store"
import {
  ContextToolGroup,
  copyPartID,
  Message,
  MessageDivider,
  Part as MessagePart,
  partDefaultOpen,
  ReplyActions,
  type UserActions,
} from "@vectordevai/session-ui/message-part"
import { FileIcon } from "@vectordevai/ui/file-icon"
import { Icon } from "@vectordevai/ui/icon"
import { IconButton } from "@vectordevai/ui/icon-button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { Icon as IconV2 } from "@vectordevai/ui/v2/icon"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { DropdownMenu } from "@vectordevai/ui/dropdown-menu"
import { MenuV2 } from "@vectordevai/ui/v2/menu-v2"
import { InlineInput } from "@vectordevai/ui/inline-input"
import { SessionRetry } from "@vectordevai/session-ui/session-retry"
import { KnowledgeFooter } from "@vectordevai/session-ui/knowledge-footer"
import { isScrollKeyTarget, scrollKey, scrollKeyMove, scrollKeyOwner, ScrollView } from "@vectordevai/ui/scroll-view"
import { TextReveal } from "@vectordevai/ui/text-reveal"
import { TextShimmer } from "@vectordevai/ui/text-shimmer"
import type {
  AssistantMessage,
  Message as MessageType,
  Part as PartType,
  ToolPart,
  UserMessage,
} from "@vectordevai/sdk/v2"
import { getFilename } from "@vectordevai/core/util/path"
import { shouldMarkBoundaryGesture, normalizeWheelDelta } from "@/pages/session/message-gesture"
import { SessionContextUsage } from "@/components/session-context-usage"
import { SessionCostReadout } from "@/components/session-cost-readout"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLocal } from "@/context/local"
import { useSessionKey } from "@/pages/session/session-layout"
import { useSettings } from "@/context/settings"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { useSDK } from "@/context/sdk"
import { modelWait } from "@/pages/session/model-wait"
import { useSync } from "@/context/sync"
import { sessionTitle } from "@/utils/session-title"
import { scheduleConnectedMeasure } from "./measure"
import { createTimelineProjection } from "./projection"
import { MessageComment, TimelineRow, TimelineRowMap } from "./rows"
import { CodiumTurnError } from "@/signature/screens/codium/turn-error"
import { EditedFilesCard, TimelineDiffSummaryRow } from "./diff-summary-row"
import { editedFiles, mergeEditedFiles } from "./edited-files"
import { TimelineReviewRow } from "./review-row"
import { createSessionFindings } from "@/features/vectorscope/session-findings"
import { createSessionReviews } from "@/features/vectorscope/session-reviews"
import { repositoryPath } from "@/pages/session/helpers"
import { TurnErrorCard } from "./turn-error-card"
import { handsLive } from "@/signature/screens/commands/hands-live"
import { useComputerState } from "@/features/computer/use-computer-state"
import { supportsImageInput } from "@/utils/task-intelligence"
import { SignatureAppearanceProvider, useSignatureAppearance } from "@vectordevai/ui/signature/appearance"
import { refusal } from "@vectordevai/session-ui/signature/refused"
import { Orbit } from "@vectordevai/session-ui/signature/tool-glyph"
import { useSignature } from "@/signature/flag"
import { EditedFileArtifact } from "@/signature/screens/artifacts/from-chat"
import { SignatureRow2, signatureRow2Height } from "@/signature/header/row2"
import { deniedError, DeniedLine, DeniedTurn } from "@/signature/session/denied-turn"
import { PlanMessage, PlanStopped } from "@/signature/screens/plan/plan-rows"
import { useSessionActions } from "@/components/session/session-actions"
import { filterVirtualIndexes } from "./virtual-items"
import { SubagentTaskChip } from "@/features/background-tasks/subagent-task-chip"
import { useBackgroundTasks } from "@/features/background-tasks/use-background-tasks"
import { ResearchRow } from "@/features/research/research-rows"
import { researchSpeaks } from "@/features/research/speaking"
import { shownTitle } from "@/signature/data/session-title"
import { taskBatchEntries } from "@vectordevai/ui/task-batch"

const emptyMessages: MessageType[] = []
const emptyParts: PartType[] = []
const emptyTools: ToolPart[] = []
const emptyAssistantMessages: AssistantMessage[] = []
const idle = { type: "idle" as const }

type FramedTimelineRow = Exclude<TimelineRow.TimelineRow, { _tag: "TurnGap" }>
type TimelineRowByTag<T extends TimelineRow.TimelineRow["_tag"]> = Extract<TimelineRow.TimelineRow, { _tag: T }>

const timelineFallbackItemSize = 60
/** The transcript column (BLEND 4.7). One value: rows, docks and the composer read `--vxs-column`. */
const vxsColumn = "720px"
const clipsWithRoom = CSS.supports("overflow-clip-margin", "28px")
const timelineCache = new Map<string, { measurements: VirtualItem[]; toolOpen: Record<string, boolean | undefined> }>()

const taskDescription = (part: PartType, sessionID: string) => {
  if (part.type !== "tool" || part.tool !== "task") return
  const metadata = "metadata" in part.state ? part.state.metadata : undefined
  const item = taskBatchEntries(part.state.input, metadata)?.find((item) => item.metadata.sessionId === sessionID)
  if (item) {
    const title = item.metadata.title ?? item.input.description
    return typeof title === "string" && title ? title : undefined
  }
  if (metadata?.sessionId !== sessionID) return
  // The engine's lifecycle title, which also covers calls that gave no description.
  if (typeof metadata?.title === "string" && metadata.title) return metadata.title
  const value = part.state.input?.description
  if (typeof value === "string" && value) return value
}

const boundaryTarget = (root: HTMLElement, target: EventTarget | null) => {
  const current = target instanceof Element ? target : undefined
  const nested = current?.closest("[data-scrollable]")
  if (!nested || nested === root) return root
  if (!(nested instanceof HTMLElement)) return root
  return nested
}

const markBoundaryGesture = (input: {
  root: HTMLDivElement
  target: EventTarget | null
  delta: number
  onMarkScrollGesture: (target?: EventTarget | null) => void
}) => {
  const target = boundaryTarget(input.root, input.target)
  if (target === input.root) {
    input.onMarkScrollGesture(input.root)
    return
  }
  if (
    shouldMarkBoundaryGesture({
      delta: input.delta,
      scrollTop: target.scrollTop,
      scrollHeight: target.scrollHeight,
      clientHeight: target.clientHeight,
    })
  ) {
    input.onMarkScrollGesture(input.root)
  }
}

function TimelineThinkingRow(props: {
  reasoningHeading?: string
  showReasoningSummaries: boolean
  waiting?: string
  /** Nothing of the answer is there yet. */
  first?: boolean
}) {
  const language = useLanguage()
  const vxs = useSignatureAppearance()

  return (
    <Show
      when={vxs()}
      fallback={
        <div data-slot="session-turn-thinking">
          <TextShimmer text={props.waiting ?? language.t("ui.sessionTurn.status.thinking")} />
          <Show when={!props.showReasoningSummaries && !props.waiting}>
            <TextReveal
              text={props.reasoningHeading}
              class="session-turn-thinking-heading"
              travel={25}
              duration={700}
            />
          </Show>
        </div>
      }
    >
      {/* FRAME 6.7: an activity row with the running orbit, the verb and the topic. */}
      <div data-slot="session-turn-thinking" data-vxs-row="thinking">
        <span data-slot="vxs-tool-glyph" data-pending="">
          <Orbit />
        </span>
        <span data-slot="vxs-thinking-verb">{props.waiting ?? language.t("ui.sessionTurn.status.thinking")}</span>
        <Show when={!props.showReasoningSummaries && !props.waiting && props.reasoningHeading}>
          <span data-slot="vxs-thinking-topic">{props.reasoningHeading}</span>
        </Show>
        <Show when={props.first && !props.waiting && !props.reasoningHeading}>
          <span data-slot="vxs-thinking-topic">{language.t("vxs.work.first")}</span>
        </Show>
      </div>
    </Show>
  )
}

export function MessageTimeline(props: {
  actions?: UserActions
  onReviewChanges?: (file?: string) => void
  scroll: { overflow: boolean; bottom: boolean; jump: boolean }
  onResumeScroll: () => void
  setScrollRef: (el: HTMLDivElement | undefined) => void
  onScheduleScrollState: (el: HTMLDivElement) => void
  onAutoScrollHandleScroll: () => void
  onMarkScrollGesture: (target?: EventTarget | null) => void
  hasScrollGesture: () => boolean
  onUserScroll: () => void
  onHistoryScroll: () => void
  onAutoScrollInteraction: (event: MouseEvent) => void
  shouldAnchorBottom: () => boolean
  centered: boolean
  setContentRef: (el: HTMLDivElement) => void
  /** The session has messages before the ones that are loaded. */
  older: boolean
  userMessages: UserMessage[]
  anchor: (id: string) => string
  setRevealMessage?: (fn: (id: string) => void) => void
  setScrollToEnd?: (fn: () => void) => void
  setHistoryAnchor?: (handlers: { capture: () => void; restore: (done: boolean) => void }) => void
}) {
  let touchGesture: number | undefined

  // Signature: the flag decides the transcript's appearance (CSS keys on html[data-shell]; markup keys on this).
  const vxs = useSignature()
  const navigate = useNavigate()
  const sdk = useSDK()
  const sync = useSync()
  const settings = useSettings()
  const language = useLanguage()
  const backgroundTasks = useBackgroundTasks()
  const computerState = useComputerState()
  const command = useCommand()
  const local = useLocal()
  // Desktop main draws the glow and the banner and does not know which shell is on, so the app tells it.
  const shell = useSignature()
  createEffect(
    () => void computerState?.desktop?.appearance?.(shell() ? "signature" : "classic").catch(() => undefined),
  )
  // Task parts render as Background tasks chips: one per phase, drawn at its
  // first task part, so the phase's other task parts render nothing. Running,
  // completed and errored calls alike; parts outside the model fall back.
  const taskChip = (part: PartType | undefined) => {
    if (!backgroundTasks || part?.type !== "tool" || part.tool !== "task") return
    if (refusedLaunch(part)) return
    return backgroundTasks.locate(part.id)
  }
  // Signature: a launch that was refused says so in a row of its own, as every refused step does, unless its phase has
  // agents that did start.
  const refusedLaunch = (part: PartType | undefined) => {
    if (!vxs() || part?.type !== "tool" || part.tool !== "task" || !refusal(part.state)) return false
    const agents = backgroundTasks?.locate(part.id)?.phase.agents ?? []
    return getMsgParts(part.messageID)
      .filter((item) => agents.some((agent) => agent.partID === item.id))
      .every((item) => item.type === "tool" && refusal(item.state))
  }
  const { params, sessionKey } = useSessionKey()
  const ownerSessionKey = sessionKey()
  const cached = timelineCache.get(ownerSessionKey)
  const initialMeasurements = cached?.measurements
  const coldBottomMount = !initialMeasurements?.length && props.shouldAnchorBottom()

  const [listRoot, setListRoot] = createSignal<HTMLDivElement>()
  const sessionID = createMemo(() => params.id)
  const sessionStatus = createMemo(() => {
    const id = sessionID()
    if (!id) return idle
    return sync().data.session_status[id] ?? idle
  })
  const sessionMessages = createMemo(() => (sessionID() ? (sync().data.message[sessionID()!] ?? []) : []))
  const info = createMemo(() => {
    const id = sessionID()
    if (!id) return
    return sync().session.get(id)
  })
  const titleValue = createMemo(() => info()?.title)
  const titleLabel = createMemo(() => sessionTitle(titleValue()))
  const parentID = createMemo(() => info()?.parentID)
  const parent = createMemo(() => {
    const id = parentID()
    if (!id) return
    return sync().session.get(id)
  })
  const parentMessages = createMemo(() => {
    const id = parentID()
    if (!id) return emptyMessages
    return sync().data.message[id] ?? emptyMessages
  })
  const parentTitle = createMemo(() => {
    const title = sessionTitle(parent()?.title) ?? language.t("command.session.new")
    return vxs() ? shownTitle(title, language.t("vxs.frame.newSession")) : title
  })
  const getMsgParts = (msgId: string) => sync().data.part[msgId] ?? emptyParts
  const getMsgPart = (messageID: string, partID: string) => getMsgParts(messageID).find((part) => part.id === partID)
  /** Signature: a subagent's session begins with who started it, once its beginning is loaded. */
  const startedBy = createMemo(() =>
    vxs() && !props.older && parent() ? language.t("vxs.child.startedBy", { title: parentTitle() }) : undefined,
  )
  const childTaskDescription = createMemo(() => {
    const id = sessionID()
    if (!id) return
    return parentMessages()
      .flatMap((message) => getMsgParts(message.id))
      .map((part) => taskDescription(part, id))
      .findLast((value): value is string => !!value)
  })
  const childTitle = createMemo(() => {
    if (!parentID()) return titleLabel() ?? ""
    if (childTaskDescription()) return childTaskDescription()
    const value = titleLabel()?.replace(/\s+\(@[^)]+ subagent\)$/, "")
    if (value) return value
    return language.t("command.session.new")
  })
  const showHeader = createMemo(() =>
    settings.general.newLayoutDesigns() ? !!sessionID() : !!(titleValue() || parentID()),
  )
  // The sticky title row's height plus the gap under it; the virtual rows start below it. Signature has a row only in a
  // subagent's session, and its list starts 8 px higher (signature.css), so the row, the scroll margin and the sticky
  // stop change together.
  const headerOffset = () => {
    if (!showHeader()) return 0
    return vxs() ? Math.max(0, signatureRow2Height(parentID()) - 8) : 64
  }
  // The room under the last row: 28 px on the boards.
  const endSpace = () => (vxs() ? 28 : 64)
  // The session opened with older messages still to load. It stays true once they are there, or could not be read, so a
  // short conversation never moves (signature.css, data-vxs-older).
  const startedShort = createMemo<boolean>((before) => before || props.older, false)
  const reviews = createSessionReviews({
    sessionID,
    enabled: vxs,
    changed: createMemo(() => `${sessionStatus().type}:${props.userMessages.length}`),
  })
  // Changes lists its files from the repository's root, which is above the session's folder when that is a part of it.
  const repositoryRoot = () => {
    const root = sync().data.path.worktree
    return root && root !== "/" ? root : undefined
  }
  const pathOf = (file: string) => {
    const root = repositoryRoot()
    const inside = root ? repositoryPath(root, file) : file
    return inside === file ? repositoryPath(sdk().directory, file) : inside
  }
  // The timeline is drawn anew for another session.
  const session = untrack(sessionID)
  const findings = createMemo(
    on(vxs, (signature) =>
      signature && session
        ? createSessionFindings({ sessionID: session, root: () => repositoryRoot() ?? sdk().directory, reviews })
        : undefined,
    ),
  )
  const projection = createTimelineProjection({
    messages: sessionMessages,
    userMessages: () => props.userMessages,
    parts: getMsgParts,
    status: sessionStatus,
    showReasoningSummaries: settings.general.showReasoningSummaries,
    signature: () => (vxs() ? { reviews: reviews(), path: pathOf } : undefined),
  })
  const activeMessageID = projection.activeMessageID
  const assistantMessagesByParent = projection.assistantMessagesByParent
  const lastAssistantGroupKey = projection.lastAssistantGroupKey
  const runParts = projection.runParts
  const messageByID = projection.messageByID
  const messageLastRowIndex = projection.messageLastRowIndex
  const messageRowIndex = projection.messageRowIndex
  const timelineRowByKey = projection.rowByKey
  const timelineRows = projection.rows
  const rowIndexByKey = createMemo(
    () => new Map(timelineRows().map((row, index) => [TimelineRow.key(row), index] as const)),
  )
  // Signature rhythm (BLEND 4.7): blocks sit 16 apart and consecutive activity rows 4 apart.
  const isActivityRow = (row: TimelineRow.TimelineRow | undefined) => {
    if (!row) return false
    if (row._tag === "Thinking") return true
    if (row._tag !== "AssistantPart") return false
    if (row.group.type === "context") return true
    if (row.group.type !== "part") return false
    return getMsgPart(row.group.ref.messageID, row.group.ref.partID)?.type === "tool"
  }

  let prependAnchor: { key: string; offset: number } | undefined
  let prependAnchorFrame: number | undefined
  let prependLoading = false
  const clearPrependAnchor = () => {
    prependLoading = false
    prependAnchor = undefined
    if (prependAnchorFrame === undefined) return
    cancelAnimationFrame(prependAnchorFrame)
    prependAnchorFrame = undefined
  }
  const capturePrependAnchor = () => {
    prependLoading = true
    updatePrependAnchor()
  }
  const updatePrependAnchor = () => {
    const root = listRoot()
    if (!root) return
    const view = root.getBoundingClientRect()
    const anchor = [...root.querySelectorAll<HTMLElement>("[data-timeline-key]")]
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter((item) => item.rect.bottom > view.top && item.rect.top < view.bottom)
      .sort((a, b) => a.rect.top - b.rect.top)[0]
    if (!anchor) return
    if (!anchor.element.dataset.timelineKey) return
    prependAnchor = { key: anchor.element.dataset.timelineKey, offset: anchor.rect.top - view.top }
  }
  const restorePrependAnchor = (done: boolean) => {
    if (done) prependLoading = false
    applyPrependAnchor()
  }
  const applyPrependAnchor = () => {
    const root = listRoot()
    if (!root || !prependAnchor) return
    if (prependAnchorFrame !== undefined) cancelAnimationFrame(prependAnchorFrame)
    let frames = 0
    let stable = 0
    const apply = () => {
      prependAnchorFrame = undefined
      const anchor = prependAnchor
      if (!anchor) return
      const element = root.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(anchor.key)}"]`)
      const delta = element
        ? element.getBoundingClientRect().top - root.getBoundingClientRect().top - anchor.offset
        : undefined
      if (delta !== undefined && Math.abs(delta) > 0.5) {
        root.scrollTop += delta
        stable = 0
      } else {
        stable += 1
      }
      frames += 1
      if (stable >= 30 || frames >= 180) {
        if (!prependLoading) prependAnchor = undefined
        return
      }
      prependAnchorFrame = requestAnimationFrame(apply)
    }
    prependAnchorFrame = requestAnimationFrame(apply)
  }

  const [toolOpen, setToolOpen] = createStore<Record<string, boolean | undefined>>(cached?.toolOpen ?? {})
  const [renderOverscan, setRenderOverscan] = createSignal(initialMeasurements?.length || coldBottomMount ? 6 : 20)
  let resizePinnedIndexes: number[] = []
  let resizePinFrame: number | undefined
  let virtualContent: HTMLDivElement | undefined
  // A key moves the chat with a smooth scroll of the browser's, and any other write of the position ends that. Rows that
  // come into view above are measured, and the position is corrected by what they grew: the rest of the way is asked for
  // again then. `glide` is where that way ends.
  let glide: { top: number; home: boolean } | undefined
  let glideTimer: ReturnType<typeof setTimeout> | undefined
  const endGlide = () => {
    glide = undefined
    if (glideTimer) clearTimeout(glideTimer)
    glideTimer = undefined
  }
  const keepGlide = (root: HTMLElement) => {
    if (glideTimer) clearTimeout(glideTimer)
    glideTimer = setTimeout(endGlide, 1_000)
    if (glide && Math.abs(root.scrollTop - glide.top) < 1) endGlide()
  }
  const startGlide = (root: HTMLElement, key: NonNullable<ReturnType<typeof scrollKey>>, event: KeyboardEvent) => {
    endGlide()
    if (key !== "page-up" && key !== "up" && key !== "home") return
    const move = scrollKeyMove(event)
    if (!move) return
    const top = Math.max(0, move.top)
    if (move.from - top < 1) return
    // Opening the chat can still be on its way to the end, and would go back there with the next row that is measured.
    // The list has no public way to give that up, and a new goal of its own would stop the browser's scroll.
    virtualizer["scrollState"] = null
    glide = { top, home: key === "home" }
    // Without animations it is there already, which ends with the scroll that is still to be reported.
    glideTimer = setTimeout(endGlide, 1_000)
    root.scrollTo({ top, behavior: "smooth" })
  }
  const anchorsBottom = () => !glide && props.shouldAnchorBottom()
  onCleanup(endGlide)
  const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
    get count() {
      return timelineRows().length
    },
    getScrollElement: () => listRoot() ?? null,
    initialOffset: () => (props.shouldAnchorBottom() ? Number.MAX_SAFE_INTEGER : 0),
    initialMeasurementsCache: initialMeasurements,
    estimateSize: () => timelineFallbackItemSize,
    scrollToFn: (offset, options, instance) => {
      // Expose the computed range before core writes an anchor correction so the browser does not clamp it to the old height.
      if (virtualContent) virtualContent.style.height = `${instance.getTotalSize()}px`
      const root = instance.scrollElement
      if (!glide || !root) return elementScroll(offset, options, instance)
      const before = root.scrollTop
      elementScroll(offset, options, instance)
      if (options.adjustments === undefined) return endGlide()
      glide.top = glide.home ? 0 : Math.max(0, glide.top + root.scrollTop - before)
      root.scrollTo({ top: glide.top, behavior: "smooth" })
    },
    get getItemKey() {
      const rows = timelineRows()
      return (index: number) => {
        const row = rows[index]
        // ResizeObserver can report a removed element after its row has left the projection.
        if (!row) return `removed:${index}`
        return TimelineRow.key(row)
      }
    },
    anchorTo: "end",
    followOnAppend: true,
    scrollEndThreshold: 80,
    get scrollMargin() {
      return headerOffset()
    },
    overscan: 50,
    get paddingEnd() {
      return endSpace()
    },
    rangeExtractor: (range) => {
      const id = activeMessageID()
      const active = id ? (messageLastRowIndex().get(id) ?? -1) : -1
      const indexes = defaultRangeExtractor({ ...range, overscan: renderOverscan() })
      return filterVirtualIndexes(
        [...new Set([...resizePinnedIndexes, ...indexes, ...(active < 0 ? [] : [active])])].sort((a, b) => a - b),
        range.count,
      )
    },
  })
  const resizeItem = virtualizer.resizeItem
  let resizeAnchorScheduled = false
  const anchorResizedBottom = () => {
    if (resizeAnchorScheduled || props.hasScrollGesture()) return
    resizeAnchorScheduled = true
    queueMicrotask(() => {
      resizeAnchorScheduled = false
      if (!anchorsBottom() || props.hasScrollGesture()) return
      virtualizer.scrollToEnd()
    })
  }
  virtualizer.resizeItem = (index, size) => {
    const item = virtualizer.measurementsCache[index]
    const previous = item ? (virtualizer.itemSizeCache.get(item.key) ?? item.size) : undefined
    const root = listRoot()
    if (root && previous !== undefined && Math.abs(size - previous) > root.clientHeight) {
      const view = root.getBoundingClientRect()
      resizePinnedIndexes = [...root.querySelectorAll<HTMLElement>("[data-index]")]
        .filter((element) => {
          const rect = element.getBoundingClientRect()
          return rect.bottom > view.top && rect.top < view.bottom
        })
        .map((element) => Number(element.dataset.index))
      if (resizePinFrame !== undefined) cancelAnimationFrame(resizePinFrame)
      resizePinFrame = requestAnimationFrame(() => {
        resizePinFrame = requestAnimationFrame(() => {
          resizePinFrame = undefined
          resizePinnedIndexes = []
        })
      })
    }
    resizeItem(index, size)
    if (root && anchorsBottom()) anchorResizedBottom()
  }
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item) => {
    if (anchorsBottom()) return false
    const first = virtualizer.range?.startIndex
    return first !== undefined && item.index < first
  }
  const virtualItemByKey = createMemo(
    () => new Map(virtualizer.getVirtualItems().map((item) => [item.key, item] as const)),
  )
  const virtualRowKeys = createMemo(() => virtualizer.getVirtualItems().map((item) => item.key as string))
  createEffect(() => {
    props.setRevealMessage?.((id) => {
      const index = messageRowIndex().get(id)
      if (index === undefined) return
      virtualizer.scrollToIndex(index, { align: "center" })
    })
    props.setScrollToEnd?.(() => virtualizer.scrollToEnd())
    props.setHistoryAnchor?.({ capture: capturePrependAnchor, restore: restorePrependAnchor })
  })

  let overscanFrame: number | undefined
  onMount(() => {
    overscanFrame = requestAnimationFrame(() => {
      if (anchorsBottom()) virtualizer.scrollToEnd()
      overscanFrame = requestAnimationFrame(() => {
        overscanFrame = undefined
        if (renderOverscan() < 20) setRenderOverscan(20)
        if (anchorsBottom()) virtualizer.scrollToEnd()
      })
    })
  })

  const maybeAnchorBottom = () => {
    if (timelineRows().length === 0) return
    if (!anchorsBottom() || props.hasScrollGesture()) return
    if (resizePinFrame !== undefined) cancelAnimationFrame(resizePinFrame)
    clearPrependAnchor()
    if (prependAnchorFrame !== undefined) cancelAnimationFrame(prependAnchorFrame)
    virtualizer.scrollToEnd()
  }

  let measuredSessionKey = sessionKey()
  createEffect(() => {
    const key = sessionKey()
    timelineRows().length
    if (measuredSessionKey !== key) {
      measuredSessionKey = key
      virtualizer.measure()
    }
    maybeAnchorBottom()
  })

  onCleanup(() => {
    clearPrependAnchor()
    timelineCache.delete(ownerSessionKey)
    timelineCache.set(ownerSessionKey, { measurements: virtualizer.takeSnapshot(), toolOpen: { ...toolOpen } })
    while (timelineCache.size > 16) timelineCache.delete(timelineCache.keys().next().value!)
    if (resizePinFrame !== undefined) cancelAnimationFrame(resizePinFrame)
    if (overscanFrame !== undefined) cancelAnimationFrame(overscanFrame)
    props.setRevealMessage?.(() => {})
    props.setScrollToEnd?.(() => {})
    props.setHistoryAnchor?.({ capture: () => {}, restore: () => {} })
  })

  const [title, setTitle] = createStore({
    draft: "",
    editing: false,
    menuOpen: false,
  })
  let titleRef: HTMLInputElement | undefined
  // Share, rename, delete and the title mutation live in components/session/session-actions.ts.
  const actions = useSessionActions({ onTitleSaved: () => setTitle("editing", false) })
  const titleMutation = actions.title

  const bindListRoot = (root: HTMLDivElement) => {
    if (root === listRoot()) return
    setListRoot(root)
    props.setScrollRef(root)
  }

  const handleListWheel = (event: WheelEvent & { currentTarget: HTMLDivElement }) => {
    endGlide()
    if (!prependLoading) clearPrependAnchor()
    const root = event.currentTarget
    const delta = normalizeWheelDelta({
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      rootHeight: root.clientHeight,
    })
    if (!delta) return
    markBoundaryGesture({ root, target: event.target, delta, onMarkScrollGesture: props.onMarkScrollGesture })
  }

  const handleListTouchStart = (event: TouchEvent) => {
    endGlide()
    if (!prependLoading) clearPrependAnchor()
    touchGesture = event.touches[0]?.clientY
  }

  const handleListTouchMove = (event: TouchEvent & { currentTarget: HTMLDivElement }) => {
    const next = event.touches[0]?.clientY
    const prev = touchGesture
    touchGesture = next
    if (next === undefined || prev === undefined) return

    const delta = prev - next
    if (!delta) return

    markBoundaryGesture({
      root: event.currentTarget,
      target: event.target,
      delta,
      onMarkScrollGesture: props.onMarkScrollGesture,
    })
  }

  const handleListTouchEnd = () => {
    touchGesture = undefined
  }

  const handleListPointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    endGlide()
    if (!prependLoading) clearPrependAnchor()
    if (event.target !== event.currentTarget) return
    props.onMarkScrollGesture(event.currentTarget)
  }

  const handleListKeyDown = (event: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    const key = scrollKey(event)
    if (!key) return
    if (!isScrollKeyTarget(event.target, key)) return
    if (scrollKeyOwner(event.currentTarget, event.target, key) !== event.currentTarget) return
    if (!prependLoading) clearPrependAnchor()
    props.onMarkScrollGesture(event.currentTarget)
    if (vxs()) startGlide(event.currentTarget, key, event)
  }

  const handleListScroll = (event: Event & { currentTarget: HTMLDivElement }) => {
    // On a busy machine the first of these comes after the time a key counts as the person's own.
    const gliding = !!glide
    if (glide) keepGlide(event.currentTarget)
    if (prependLoading) updatePrependAnchor()
    props.onScheduleScrollState(event.currentTarget)
    props.onHistoryScroll()
    if (!gliding && !props.hasScrollGesture()) return
    props.onUserScroll()
    props.onAutoScrollHandleScroll()
    props.onMarkScrollGesture(event.currentTarget)
  }

  onCleanup(() => {
    props.setScrollRef(undefined)
  })

  createEffect(
    on(
      sessionKey,
      () =>
        setTitle({
          draft: "",
          editing: false,
          menuOpen: false,
        }),
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => [parentID(), childTaskDescription()] as const,
      ([id, description]) => {
        if (!id || description) return
        if (sync().data.message[id] !== undefined) return
        void sync().session.sync(id)
      },
      { defer: true },
    ),
  )

  const openTitleEditor = () => {
    if (!sessionID() || parentID()) return
    setTitle({ editing: true, draft: titleLabel() ?? "" })
    requestAnimationFrame(() => {
      if (!titleRef) return
      titleRef.focus()
      titleRef.select()
    })
  }

  const closeTitleEditor = () => {
    if (titleMutation.isPending) return
    setTitle("editing", false)
  }

  const saveTitleEditor = () => {
    const id = sessionID()
    if (!id) return
    if (titleMutation.isPending) return

    const next = title.draft.trim()
    if (!next || next === (titleLabel() ?? "")) {
      setTitle("editing", false)
      return
    }

    titleMutation.mutate({ id, title: next })
  }

  const navigateParent = () => {
    const id = parentID()
    if (!id) return
    navigate(
      params.serverKey ? sessionHref(requireServerKey(params.serverKey), id) : legacySessionHref(sdk().directory, id),
    )
  }

  /** The chosen model cannot see pictures, which computer use needs for some steps. */
  const blind = createMemo(() => {
    const model = vxs() ? local.model.current() : undefined
    return !!model && !supportsImageInput(model)
  })
  const workingTurn = (userMessageID: string) => sessionStatus().type !== "idle" && activeMessageID() === userMessageID

  const turnDurationMs = (userMessageID: string) => {
    const message = messageByID().get(userMessageID)
    if (!message || message.role !== "user") return
    const end = (assistantMessagesByParent().get(userMessageID) ?? emptyAssistantMessages).reduce<number | undefined>(
      (max, item) => {
        const completed = item.time.completed
        if (typeof completed !== "number") return max
        if (max === undefined) return completed
        return Math.max(max, completed)
      },
      undefined,
    )
    if (typeof end !== "number") return
    if (end < message.time.created) return
    return end - message.time.created
  }

  /** Whether this row holds the last group of a turn that is over. */
  const endsTurn = (row: TimelineRowMap["AssistantPart"]) =>
    !workingTurn(row.userMessageID) && lastAssistantGroupKey().get(row.userMessageID) === row.group.key

  // The last text with a row of its own, or, when every text is a note inside Hands run cards, the last note, whose
  // card then carries the turn's footer (see copyPartID).
  const assistantCopyPartID = (userMessageID: string) => {
    if (workingTurn(userMessageID)) return null
    const messages = assistantMessagesByParent().get(userMessageID) ?? emptyAssistantMessages
    return copyPartID(
      messages.map((message) => getMsgParts(message.id)),
      runParts(),
    )
  }

  // Signature draws what the turn used from memory under its reply (screens/brain/in-session.tsx), so the turn's own row
  // is for a turn with no finished reply to draw it under.
  const memoryUnderReply = (userMessageID: string) => {
    if (!vxs()) return false
    const id = assistantCopyPartID(userMessageID)
    const reply = (assistantMessagesByParent().get(userMessageID) ?? emptyAssistantMessages).find((message) =>
      getMsgParts(message.id).some((part) => part.id === id),
    )
    return typeof reply?.time.completed === "number"
  }
  const undoTurn = (userMessageID: string) => {
    if (!props.actions?.revert) return
    return () => {
      const id = sessionID()
      if (!id) return
      return props.actions?.revert?.({ sessionID: id, messageID: userMessageID })
    }
  }
  /** Which files of an edited-files card show their change, kept with the other tool rows' open state. */
  const fileOpen = (key: string, open: boolean) => ({
    open: (file: string) => toolOpen[`${key}:${file}`] ?? open,
    onOpenChange: (file: string, value: boolean) => setToolOpen(`${key}:${file}`, value),
  })

  const renderAssistantPartGroup = (row: Accessor<TimelineRowMap["AssistantPart"]>, onSizeChange?: () => void) => {
    // This runs inside the insert effect of the row's JSX, so a tracked read of the row would remount the whole group
    // (a run card losing its DOM as its run grows) whenever the row object changes. The row key carries the group
    // type, so a mounted row never changes type, and only the memos below follow the row.
    const type = untrack(() => row().group.type)
    if (type === "context") {
      const parts = createMemo(() => {
        const group = row().group
        if (group.type !== "context") return emptyTools
        return group.refs
          .map((ref) => getMsgPart(ref.messageID, ref.partID))
          .filter((part): part is ToolPart => part?.type === "tool")
      })
      const contextOpenKey = () => `context:${row().group.key}`
      const open = createMemo(() => {
        return toolOpen[contextOpenKey()] === true
      })

      return (
        <ContextToolGroup
          parts={parts()}
          open={open()}
          onOpenChange={(value) => setToolOpen(contextOpenKey(), value)}
          busy={
            workingTurn(row().userMessageID) && lastAssistantGroupKey().get(row().userMessageID) === row().group.key
          }
          onSizeChange={onSizeChange}
        />
      )
    }

    if (type === "computer") {
      // Tool calls and the agent's notes between them, in order; the open state lives with the other tool rows so
      // it survives virtualization and the session cache.
      const parts = createMemo(() => {
        const group = row().group
        if (group.type !== "computer") return emptyParts
        // A long run holds hundreds of refs, so each message's parts are indexed once instead of searched per ref.
        const byMessage = new Map<string, Map<string, PartType>>()
        return group.refs.flatMap((ref) => {
          const index =
            byMessage.get(ref.messageID) ?? new Map(getMsgParts(ref.messageID).map((part) => [part.id, part] as const))
          byMessage.set(ref.messageID, index)
          return index.get(ref.partID) ?? []
        })
      })
      const openKey = () => `computer:${row().group.key}`
      // When every text of the turn is a note in a run card, the card holding the last one carries the turn's footer.
      const footer = createMemo(() => {
        const id = assistantCopyPartID(row().userMessageID)
        const item = parts().find((part) => part.id === id)
        const message = item && messageByID().get(item.messageID)
        return item?.type === "text" && message ? { item, message } : undefined
      })
      const busy = () =>
        workingTurn(row().userMessageID) && lastAssistantGroupKey().get(row().userMessageID) === row().group.key
      return (
        <ComputerRunCard
          parts={parts()}
          open={toolOpen[openKey()] === true}
          onOpenChange={(value) => setToolOpen(openKey(), value)}
          busy={busy()}
          live={vxs() && busy() ? handsLive(computerState?.state(), sessionID(), language.t) : undefined}
          onChooseModel={
            row().userMessageID === props.userMessages.at(-1)?.id && blind()
              ? () => command.trigger("model.choose")
              : undefined
          }
          onSizeChange={onSizeChange}
          footer={
            <Show when={footer()}>
              {(value) => (
                <ReplyActions
                  message={value().message}
                  part={value().item}
                  turnDurationMs={turnDurationMs(row().userMessageID)}
                  useV2Actions={settings.general.newLayoutDesigns()}
                />
              )}
            </Show>
          }
        />
      )
    }

    // Signature: finished edits in a row, as one card of files where they happened.
    if (type === "edits") {
      const parts = createMemo(() => {
        const group = row().group
        if (group.type !== "edits") return emptyTools
        return group.refs
          .map((ref) => getMsgPart(ref.messageID, ref.partID))
          .filter((part): part is ToolPart => part?.type === "tool")
      })
      const files = createMemo(() => mergeEditedFiles(parts().flatMap((part) => editedFiles(part, pathOf))))
      return (
        <EditedFilesCard
          files={files()}
          partIDs={parts().map((part) => part.id)}
          extra={(file) => <EditedFileArtifact parts={parts()} file={file} path={pathOf} />}
          onUndo={undoTurn(row().userMessageID)}
          working={workingTurn(row().userMessageID)}
          onReview={props.onReviewChanges}
          onSizeChange={onSizeChange}
          {...fileOpen(row().group.key, settings.general.editToolPartsExpanded())}
        />
      )
    }

    // Signature: the browser's calls in a row, as one row with its pictures.
    if (type === "browser") {
      const parts = createMemo(
        () => {
          const group = row().group
          if (group.type !== "browser") return emptyTools
          return group.refs
            .map((ref) => getMsgPart(ref.messageID, ref.partID))
            .filter((part): part is ToolPart => part?.type === "tool")
        },
        emptyTools,
        { equals: (a, b) => a.length === b.length && a.every((part, index) => part === b[index]) },
      )
      return (
        <BrowserGroup
          parts={parts()}
          userMessageID={row().userMessageID}
          busy={
            workingTurn(row().userMessageID) && lastAssistantGroupKey().get(row().userMessageID) === row().group.key
          }
          open={toolOpen[row().group.key] === true}
          onOpenChange={(value) => setToolOpen(row().group.key, value)}
          callOpen={(id) => toolOpen[id] === true}
          onCallOpenChange={setToolOpen}
          onSizeChange={onSizeChange}
          call={(part) => (
            <Show when={messageByID().get(part.messageID)}>
              {(message) => (
                <MessagePart
                  part={part}
                  message={message()}
                  toolOpen={toolOpen[part.id]}
                  onToolOpenChange={(open) => setToolOpen(part.id, open)}
                  deferToolContent
                  onContentRendered={onSizeChange}
                />
              )}
            </Show>
          )}
        />
      )
    }

    const message = createMemo(() => {
      const group = row().group
      if (group.type !== "part") return
      return messageByID().get(group.ref.messageID)
    })
    const part = createMemo(() => {
      const group = row().group
      if (group.type !== "part") return
      return getMsgPart(group.ref.messageID, group.ref.partID)
    })
    const defaultOpen = createMemo(() => {
      const item = part()
      if (!item) return
      return partDefaultOpen(item, settings.general.shellToolPartsExpanded(), settings.general.editToolPartsExpanded())
    })
    const chip = createMemo(() => taskChip(part()))

    return (
      <Show when={message()}>
        {(message) => (
          <Show when={part()}>
            {(part) => (
              // Signature: a research run has rows of its own (features/research).
              <ResearchRow part={part()}>
                <Show
                  when={chip()}
                  fallback={
                    <MessagePart
                      part={part()}
                      message={message()}
                      showAssistantCopyPartID={assistantCopyPartID(row().userMessageID)}
                      turnDurationMs={turnDurationMs(row().userMessageID)}
                      useV2Actions={settings.general.newLayoutDesigns()}
                      defaultOpen={defaultOpen()}
                      toolOpen={toolOpen[part().id] ?? defaultOpen()}
                      onToolOpenChange={(open) => setToolOpen(part().id, open)}
                      deferToolContent
                      virtualizeDiff={false}
                      onContentRendered={onSizeChange}
                    />
                  }
                >
                  {(location) => (
                    <Show when={location().first}>
                      <SubagentTaskChip location={location} onSizeChange={onSizeChange} />
                    </Show>
                  )}
                </Show>
              </ResearchRow>
            )}
          </Show>
        )}
      </Show>
    )
  }

  function TimelineRowFrame(input: { row: Accessor<FramedTimelineRow>; children: JSX.Element }) {
    const anchor = () => {
      const row = input.row()
      return row._tag === "CommentStrip" || (row._tag === "UserMessage" && row.anchor)
    }
    const previousAssistantPart = () => {
      const row = input.row()
      return row._tag === "AssistantPart" && row.previousAssistantPart
    }
    // A task part folded into its phase's chip renders nothing, so it must not add a gap either.
    const absorbedTask = () => {
      const row = input.row()
      if (row._tag !== "AssistantPart" || row.group.type !== "part") return false
      const location = backgroundTasks?.locate(row.group.ref.partID)
      return !!location && !location.first && !refusedLaunch(getMsgPart(row.group.ref.messageID, row.group.ref.partID))
    }
    const tight = () => {
      if (!vxs()) return false
      const row = input.row()
      if (!isActivityRow(row)) return false
      const index = rowIndexByKey().get(TimelineRow.key(row))
      return index !== undefined && index > 0 && isActivityRow(timelineRows()[index - 1])
    }
    // The hover row of the message above would lie over this card.
    const underMessage = () => {
      const row = input.row()
      if (!vxs() || row._tag !== "Error") return false
      return timelineRows()[(rowIndexByKey().get(TimelineRow.key(row)) ?? 0) - 1]?._tag === "UserMessage"
    }
    return (
      <div
        id={anchor() ? props.anchor(input.row().userMessageID) : undefined}
        data-message-id={input.row().userMessageID}
        data-timeline-row={input.row()._tag}
        data-vxs-tight={tight() ? "" : undefined}
        data-vxs-under-message={underMessage() ? "" : undefined}
        data-vxs-spoken-for={vxs() && input.row()._tag === "Thinking" && researchSpeaks() ? "" : undefined}
        classList={{
          "min-w-0 w-full max-w-full": true,
          "md:max-w-200 2xl:max-w-[1000px]": props.centered,
          "md:mx-auto": props.centered,
          "pt-3": previousAssistantPart() && !absorbedTask(),
        }}
      >
        <div data-component="session-turn" class="min-w-0 w-full relative" style={{ height: "auto" }}>
          {input.children}
        </div>
      </div>
    )
  }

  const renderTimelineRow = (row: Accessor<TimelineRow.TimelineRow>, onSizeChange?: () => void) => {
    switch (row()._tag) {
      case "TurnGap":
        return <div data-timeline-row="TurnGap" aria-hidden="true" class="h-6" />
      case "CommentStrip": {
        const commentStripRow = row as Accessor<TimelineRowByTag<"CommentStrip">>
        const comments = createMemo(() =>
          getMsgParts(commentStripRow().userMessageID).flatMap((part) => MessageComment.fromPart(part) ?? []),
        )
        return (
          <TimelineRowFrame row={commentStripRow}>
            <div class="w-full px-4 md:px-5 pb-2">
              <div class="ml-auto max-w-[82%] overflow-x-auto no-scrollbar">
                <div class="flex w-max min-w-full justify-end gap-2">
                  <Index each={comments()}>
                    {(comment) => (
                      <div
                        classList={{
                          "shrink-0 max-w-[260px] rounded-[6px] border-border-weak-base bg-background-stronger px-2.5 py-2": true,
                          "border-[0.5px]": settings.general.newLayoutDesigns(),
                          border: !settings.general.newLayoutDesigns(),
                        }}
                      >
                        <div class="flex items-center gap-1.5 min-w-0 text-11-medium text-text-strong">
                          <Show
                            when={comment().plan}
                            fallback={
                              <FileIcon node={{ path: comment().path, type: "file" }} class="size-3.5 shrink-0" />
                            }
                          >
                            <VxsIcon name="checklist" size={14} />
                          </Show>
                          <span class="truncate">{getFilename(comment().path)}</span>
                          <Show when={comment().selection}>
                            {(selection) => (
                              <span class="shrink-0 text-text-weak">
                                {selection().startLine === selection().endLine
                                  ? `:${selection().startLine}`
                                  : `:${selection().startLine}-${selection().endLine}`}
                              </span>
                            )}
                          </Show>
                        </div>
                        <div class="pt-1 text-12-regular text-text-strong whitespace-pre-wrap break-words">
                          {comment().comment}
                        </div>
                      </div>
                    )}
                  </Index>
                </div>
              </div>
            </div>
          </TimelineRowFrame>
        )
      }
      case "UserMessage": {
        const userMessageRow = row as Accessor<TimelineRowByTag<"UserMessage">>
        const message = createMemo(() => {
          const m = messageByID().get(userMessageRow().userMessageID)
          if (m?.role === "user") return m
        })
        return (
          <TimelineRowFrame row={userMessageRow}>
            <Show when={message()}>
              {(message) => (
                <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
                  <div data-slot="session-turn-message-content" aria-live="off">
                    <PlanMessage sessionID={message().sessionID} parts={getMsgParts(userMessageRow().userMessageID)}>
                      <Message
                        message={message()}
                        parts={getMsgParts(userMessageRow().userMessageID)}
                        actions={props.actions}
                        useV2Actions={settings.general.newLayoutDesigns()}
                      />
                    </PlanMessage>
                  </div>
                </div>
              )}
            </Show>
          </TimelineRowFrame>
        )
      }
      case "TurnDivider": {
        const turnDividerRow = row as Accessor<TimelineRowByTag<"TurnDivider">>
        return (
          <TimelineRowFrame row={turnDividerRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <div data-slot="session-turn-compaction">
                <PlanStopped
                  sessionID={turnDividerRow().label === "interrupted" ? sessionID() : undefined}
                  messageID={turnDividerRow().userMessageID}
                >
                  <MessageDivider
                    label={language.t(
                      turnDividerRow().label === "interrupted"
                        ? vxs()
                          ? "vxs.chat.stopped"
                          : "ui.message.interrupted"
                        : vxs()
                          ? "vxs.chat.compacted"
                          : "ui.messagePart.compaction",
                    )}
                  />
                </PlanStopped>
              </div>
            </div>
          </TimelineRowFrame>
        )
      }
      case "AssistantPart": {
        const assistantPartRow = row as Accessor<TimelineRowByTag<"AssistantPart">>
        const lastReply = () => assistantMessagesByParent().get(assistantPartRow().userMessageID)?.at(-1)
        return (
          <TimelineRowFrame row={assistantPartRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              {/* Never aria-hidden while the turn runs: its rows hold controls, such as a subagent's Move to background. */}
              <div data-slot="session-turn-assistant-content">
                {renderAssistantPartGroup(assistantPartRow, onSizeChange)}
              </div>
              <Show when={vxs() && endsTurn(assistantPartRow())}>
                <DeniedTurn
                  message={lastReply()}
                  parts={getMsgParts(lastReply()?.id ?? "")}
                  next={getMsgParts(props.userMessages.find((item) => item.id > row().userMessageID)?.id ?? "")}
                />
              </Show>
            </div>
          </TimelineRowFrame>
        )
      }
      case "Thinking": {
        const thinkingRow = row as Accessor<TimelineRowByTag<"Thinking">>
        return (
          <TimelineRowFrame row={thinkingRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              {/* Signature: while the computer's own row at the turn's end says what is happening, this one says nothing. */}
              <Show
                when={
                  !vxs() ||
                  // The person has the browser's page: the row of its steps says so, and nothing is being thought.
                  (browserControl(sessionKey()).takenOver !== thinkingRow().userMessageID &&
                    (!lastAssistantGroupKey().get(thinkingRow().userMessageID)?.startsWith("computer:") ||
                      !handsLive(computerState?.state(), sessionID(), language.t)))
                }
              >
                <TimelineThinkingRow
                  reasoningHeading={thinkingRow().reasoningHeading}
                  showReasoningSummaries={settings.general.showReasoningSummaries()}
                  waiting={modelWait(sync().data.session_status[sessionID() ?? ""], language.t)}
                  first={!lastAssistantGroupKey().has(thinkingRow().userMessageID)}
                />
              </Show>
            </div>
          </TimelineRowFrame>
        )
      }
      case "Retry": {
        const retryRow = row as Accessor<TimelineRowByTag<"Retry">>
        return (
          <TimelineRowFrame row={retryRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <SessionRetry status={sessionStatus()} show={activeMessageID() === retryRow().userMessageID} />
            </div>
          </TimelineRowFrame>
        )
      }
      case "DiffSummary": {
        const diffSummaryRow = row as Accessor<TimelineRowByTag<"DiffSummary">>
        return (
          <TimelineRowFrame row={diffSummaryRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <TimelineDiffSummaryRow
                diffs={diffSummaryRow().diffs}
                onUndo={undoTurn(diffSummaryRow().userMessageID)}
                onReview={props.onReviewChanges}
                onSizeChange={onSizeChange}
                {...fileOpen(TimelineRow.key(diffSummaryRow()), false)}
              />
            </div>
          </TimelineRowFrame>
        )
      }
      case "Review": {
        const reviewRow = row as Accessor<TimelineRowByTag<"Review">>
        return (
          <TimelineRowFrame row={reviewRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <TimelineReviewRow review={reviewRow()} findings={findings()} onOpenFile={props.onReviewChanges} />
            </div>
          </TimelineRowFrame>
        )
      }
      case "MemoryUsed": {
        const memoryUsedRow = row as Accessor<TimelineRowByTag<"MemoryUsed">>
        return (
          <TimelineRowFrame row={memoryUsedRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <Show when={!memoryUnderReply(memoryUsedRow().userMessageID)}>
                <KnowledgeFooter parts={getMsgParts(memoryUsedRow().userMessageID)} />
              </Show>
            </div>
          </TimelineRowFrame>
        )
      }
      case "Error": {
        const errorRow = row as Accessor<TimelineRowByTag<"Error">>
        return (
          <TimelineRowFrame row={errorRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <Switch
                fallback={
                  <Show
                    when={errorRow().codium}
                    fallback={
                      <Show
                        when={vxs()}
                        fallback={
                          <Card variant="error" class="error-card">
                            {errorRow().text}
                          </Card>
                        }
                      >
                        <Show
                          when={deniedError(errorRow().text)}
                          fallback={<TurnErrorCard text={errorRow().text} label="Error" />}
                        >
                          <DeniedLine text={language.t("vxs.composer.denied.step")} />
                        </Show>
                      </Show>
                    }
                  >
                    {(action) => (
                      <Show when={vxs()} fallback={<CodiumError text={errorRow().text} action={action()} />}>
                        <CodiumTurnError text={errorRow().text} action={action()} subagent={!!parentID()} />
                      </Show>
                    )}
                  </Show>
                }
              >
                <Match when={errorRow().freeLimit && sessionID()}>
                  <FreeModelsLimit sessionID={sessionID()!} limit={errorRow().freeLimit!} />
                </Match>
                <Match when={errorRow().budgetStop && sessionID()}>
                  <BudgetStop
                    sessionID={sessionID()!}
                    stop={errorRow().budgetStop!}
                    followed={row().userMessageID !== props.userMessages.at(-1)?.id}
                    openParent={parentID() ? navigateParent : undefined}
                  />
                </Match>
              </Switch>
            </div>
          </TimelineRowFrame>
        )
      }
    }
  }

  function TimelineRowView(props: { row: TimelineRow.TimelineRow; onSizeChange?: () => void }) {
    return renderTimelineRow(() => props.row, props.onSizeChange)
  }

  function VirtualTimelineRow(props: { rowKey: string }) {
    let element: HTMLDivElement
    const initialItem = virtualItemByKey().get(props.rowKey)!
    const initialRow = timelineRowByKey().get(props.rowKey)!
    const item = createMemo(() => virtualItemByKey().get(props.rowKey) ?? initialItem)
    const row = createMemo(() => timelineRowByKey().get(props.rowKey) ?? initialRow)
    const asyncFile = () => {
      const value = row()
      if (value._tag !== "AssistantPart") return false
      if (value.group.type === "edits") return true
      if (value.group.type !== "part") return false
      const part = getMsgPart(value.group.ref.messageID, value.group.ref.partID)
      return part?.type === "tool" && ["edit", "write", "apply_patch"].includes(part.tool)
    }
    // How far a row draws below itself in the new design; undefined where nothing does. What grew since the row was
    // measured is cut off there, or a command's new lines would cover the row below until the next measure.
    const hangs = () => {
      const value = row()
      if (!vxs() || !clipsWithRoom) return
      // The time and Copy of a message and of an answer hang in the gap below it.
      if (value._tag === "UserMessage") return 28
      if (value._tag !== "AssistantPart") return
      if (value.group.type !== "part") return 4
      return getMsgPart(value.group.ref.messageID, value.group.ref.partID)?.type === "text" ? 28 : 4
    }
    const [ready, setReady] = createSignal(initialItem.size <= timelineFallbackItemSize || !asyncFile())
    let contentMeasureFrame: number | undefined

    onMount(() => virtualizer.measureElement(element))

    createEffect(
      on(
        () => item().index,
        () => {
          virtualizer.measureElement(element)
        },
        { defer: true },
      ),
    )

    onCleanup(() => {
      if (contentMeasureFrame !== undefined) cancelAnimationFrame(contentMeasureFrame)
    })

    return (
      <div
        data-timeline-key={props.rowKey}
        style={{
          position: "absolute",
          top: `${item().start - headerOffset()}px`,
          left: "0",
          width: "100%",
          height: `${item().size}px`,
          // A browser that cannot clip with room for what hangs below does not clip these rows at all.
          overflow:
            vxs() && !clipsWithRoom && (row()._tag === "UserMessage" || row()._tag === "AssistantPart")
              ? "visible"
              : "clip",
          "overflow-clip-margin": hangs() === undefined ? undefined : `${hangs()}px`,
        }}
      >
        <div
          ref={(value) => {
            element = value
          }}
          data-index={item().index}
          style={{ "min-height": ready() ? undefined : `${initialItem.size}px` }}
        >
          {/* Part of the first row, so the list measures it. */}
          <Show when={item().index === 0 && startedBy()}>
            <div data-vxs-started-by>
              <div role="note" data-component="vxs-note">
                <span>{startedBy()}</span>
              </div>
            </div>
          </Show>
          <TimelineRowView
            row={row()}
            onSizeChange={() => {
              setReady(true)
              if (contentMeasureFrame !== undefined) cancelAnimationFrame(contentMeasureFrame)
              contentMeasureFrame = scheduleConnectedMeasure(element, virtualizer.measureElement)
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <SignatureAppearanceProvider value={vxs}>
      <div
        class="relative w-full h-full min-w-0"
        data-vxs-transcript={vxs() ? "" : undefined}
        data-vxs-older={vxs() && startedShort() ? "" : undefined}
        style={vxs() ? { "--vxs-column": vxsColumn, "--vector-chat-width-px": vxsColumn } : undefined}
      >
        <div
          class="absolute left-1/2 -translate-x-1/2 z-[60] pointer-events-none transition-all duration-200 ease-out"
          classList={{
            "bottom-8": settings.general.newLayoutDesigns(),
            "bottom-6": !settings.general.newLayoutDesigns(),
            "opacity-100 translate-y-0 scale-100": props.scroll.overflow && props.scroll.jump,
            "opacity-0 translate-y-2 pointer-events-none": !props.scroll.overflow || !props.scroll.jump,
            "scale-[0.8]": (!props.scroll.overflow || !props.scroll.jump) && settings.general.newLayoutDesigns(),
            "scale-95": (!props.scroll.overflow || !props.scroll.jump) && !settings.general.newLayoutDesigns(),
          }}
        >
          <Show
            when={settings.general.newLayoutDesigns()}
            fallback={
              <button
                type="button"
                aria-label={language.t("session.messages.jumpToLatest")}
                class="pointer-events-auto flex items-center justify-center w-10 h-8 bg-transparent border-none cursor-pointer p-0 group"
                onClick={props.onResumeScroll}
              >
                <div
                  class="flex items-center justify-center w-8 h-6 rounded-[6px] border border-border-weaker-base bg-[color-mix(in_srgb,var(--surface-raised-stronger-non-alpha)_80%,transparent)] backdrop-blur-[0.75px] transition-colors group-hover:border-[var(--border-weak-base)] group-hover:[--icon-base:var(--icon-hover)]"
                  style={{
                    "box-shadow":
                      "0 51px 60px 0 rgba(0,0,0,0.10), 0 15px 18px 0 rgba(0,0,0,0.12), 0 6.386px 7.513px 0 rgba(0,0,0,0.12), 0 2.31px 2.717px 0 rgba(0,0,0,0.20)",
                  }}
                >
                  <Icon name="arrow-down-to-line" size="small" />
                </div>
              </button>
            }
          >
            <button
              type="button"
              aria-label={language.t("session.messages.jumpToLatest")}
              class="pointer-events-auto flex items-center justify-center w-8 h-7 px-2 py-1.5 rounded-lg border-none cursor-pointer text-v2-text-text-base backdrop-blur-[2px]"
              style={{
                background: "color-mix(in srgb, var(--v2-background-bg-base) 92%, transparent)",
                "box-shadow": "var(--v2-elevation-raised), 0px 2px 8px var(--v2-background-bg-base)",
              }}
              onClick={props.onResumeScroll}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M12.3333 8.66665L8 13L3.66667 8.66665M8 12.6667V2.83332"
                  stroke="currentColor"
                  stroke-linecap="square"
                />
              </svg>
            </button>
          </Show>
        </div>
        <ScrollView
          viewportRef={bindListRoot}
          onWheel={handleListWheel}
          onTouchStart={handleListTouchStart}
          onTouchMove={handleListTouchMove}
          onTouchEnd={handleListTouchEnd}
          onTouchCancel={handleListTouchEnd}
          onPointerDown={handleListPointerDown}
          onKeyDown={handleListKeyDown}
          onScroll={handleListScroll}
          onClick={props.onAutoScrollInteraction}
          class="relative min-w-0 w-full h-full"
          style={{
            "--sticky-accordion-top": showHeader() ? (vxs() ? `${signatureRow2Height(parentID())}px` : "48px") : "0px",
          }}
        >
          <Show when={settings.general.newLayoutDesigns() && timelineRows().length === 0}>
            <div
              data-vector-session-empty
              class="pointer-events-none absolute inset-0 z-10 grid place-items-center px-6 pb-36"
            >
              <div class="flex flex-col items-center text-center">
                <img
                  src="/vector-logo.png"
                  alt="Vector"
                  class="size-14 rounded-2xl object-cover shadow-[0_22px_60px_rgba(155,108,255,0.2)]"
                  draggable={false}
                />
                <h1 class="mt-5 text-[30px] font-medium leading-tight tracking-normal text-text-strong">
                  What can I do for you?
                </h1>
              </div>
            </div>
          </Show>
          <Show when={showHeader() && vxs()}>
            <SignatureRow2
              sessionID={sessionID()}
              parentID={parentID()}
              parentTitle={parentTitle()}
              childTitle={childTitle()}
              actions={actions}
              onParent={navigateParent}
            />
          </Show>
          <Show when={showHeader() && !vxs()}>
            <div
              data-session-title
              classList={{
                "sticky top-0 z-30": true,
                "bg-[linear-gradient(to_bottom,var(--v2-background-bg-base)_48px,transparent)]":
                  settings.general.newLayoutDesigns(),
                "bg-[linear-gradient(to_bottom,var(--background-stronger)_48px,transparent)]":
                  !settings.general.newLayoutDesigns(),
                "w-full": true,
                "pb-4": true,
                "pr-3": true,
                "pl-2": settings.general.newLayoutDesigns(),
                "pl-2 md:pl-4": !settings.general.newLayoutDesigns(),
                "md:max-w-200 md:mx-auto 2xl:max-w-[1000px]": props.centered && !settings.general.newLayoutDesigns(),
              }}
            >
              <div class="h-12 w-full flex items-center justify-between gap-2">
                <div
                  classList={{
                    "flex items-center gap-1 min-w-0 flex-1": true,
                    "pr-3": !settings.general.newLayoutDesigns(),
                  }}
                >
                  <div class="flex items-center min-w-0 flex-1 w-full">
                    <Show when={parentID()}>
                      <button
                        type="button"
                        data-slot="session-title-parent"
                        class="min-w-0 max-w-[40%] truncate px-2 text-[13px] font-[530] leading-4 tracking-[-0.04px] text-v2-text-text-faint transition-colors hover:text-v2-text-text-muted"
                        onClick={navigateParent}
                      >
                        {parentTitle()}
                      </button>
                      <span
                        data-slot="session-title-separator"
                        class="-translate-y-[0.5px] px-1 text-[11px] font-medium text-v2-text-text-faint"
                        aria-hidden="true"
                      >
                        /
                      </span>
                    </Show>
                    <Show when={childTitle() || title.editing}>
                      <Show
                        when={title.editing}
                        fallback={
                          <h1
                            data-slot="session-title-child"
                            classList={{
                              "truncate text-[13px] font-[530] leading-4 tracking-[-0.04px] text-v2-text-text-base": true,
                              "w-fit rounded-[6px] px-2 py-1 hover:bg-v2-overlay-simple-overlay-hover":
                                settings.general.newLayoutDesigns(),
                              "grow-1 min-w-0": !settings.general.newLayoutDesigns(),
                            }}
                            onClick={openTitleEditor}
                          >
                            {childTitle()}
                          </h1>
                        }
                      >
                        <InlineInput
                          ref={(el) => {
                            titleRef = el
                          }}
                          data-slot="session-title-child"
                          value={title.draft}
                          disabled={titleMutation.isPending}
                          classList={{
                            "block text-[13px] font-[530] leading-4 tracking-[-0.04px] text-v2-text-text-base": true,
                            "w-full flex-1 grow-1 min-w-0 pl-1 -ml-1 rounded-[6px]":
                              !settings.general.newLayoutDesigns(),
                            "field-sizing-content self-start rounded-[6px] px-2 py-1 ":
                              settings.general.newLayoutDesigns(),
                          }}
                          style={{
                            "--inline-input-shadow": settings.general.newLayoutDesigns()
                              ? "none"
                              : "var(--shadow-xs-border-select)",
                          }}
                          onInput={(event) => setTitle("draft", event.currentTarget.value)}
                          onKeyDown={(event) => {
                            event.stopPropagation()
                            if (event.key === "Enter") {
                              event.preventDefault()
                              void saveTitleEditor()
                              return
                            }
                            if (event.key === "Escape") {
                              event.preventDefault()
                              closeTitleEditor()
                            }
                          }}
                          onBlur={() => void saveTitleEditor()}
                        />
                      </Show>
                    </Show>
                  </div>
                </div>
                <Show when={sessionID()} keyed>
                  {(id) => (
                    <div
                      classList={{
                        "shrink-0 flex items-center": true,
                        "gap-2": settings.general.newLayoutDesigns(),
                        "gap-3": !settings.general.newLayoutDesigns(),
                      }}
                    >
                      <SessionCostReadout />
                      <SessionContextUsage
                        placement="bottom"
                        buttonAppearance={settings.general.newLayoutDesigns() ? "v2" : "default"}
                      />
                      <Show when={!parentID()}>
                        <Show
                          when={settings.general.newLayoutDesigns()}
                          fallback={
                            <DropdownMenu
                              gutter={4}
                              placement="bottom-end"
                              open={title.menuOpen}
                              onOpenChange={(open) => {
                                setTitle("menuOpen", open)
                                if (open) return
                              }}
                            >
                              <DropdownMenu.Trigger
                                as={IconButton}
                                icon="dot-grid"
                                variant="ghost"
                                class="size-6 rounded-md data-[expanded]:bg-surface-base-active"
                                aria-label={language.t("common.moreOptions")}
                                aria-expanded={title.menuOpen}
                              />
                              <DropdownMenu.Portal>
                                <DropdownMenu.Content style={{ "min-width": "104px" }}>
                                  <DropdownMenu.Item onSelect={() => void actions.share(id)}>
                                    <DropdownMenu.ItemLabel>Share publicly…</DropdownMenu.ItemLabel>
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item onSelect={() => actions.rename(id)}>
                                    <DropdownMenu.ItemLabel>{language.t("common.rename")}</DropdownMenu.ItemLabel>
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item onSelect={() => void actions.archive(id)}>
                                    <DropdownMenu.ItemLabel>{language.t("common.archive")}</DropdownMenu.ItemLabel>
                                  </DropdownMenu.Item>
                                  <DropdownMenu.Item onSelect={() => actions.remove(id)}>
                                    <DropdownMenu.ItemLabel>{language.t("common.delete")}</DropdownMenu.ItemLabel>
                                  </DropdownMenu.Item>
                                </DropdownMenu.Content>
                              </DropdownMenu.Portal>
                            </DropdownMenu>
                          }
                        >
                          <MenuV2
                            gutter={6}
                            placement="bottom-end"
                            open={title.menuOpen}
                            onOpenChange={(open) => {
                              setTitle("menuOpen", open)
                              if (open) return
                            }}
                          >
                            <MenuV2.Trigger
                              as={IconButtonV2}
                              icon={<IconV2 name="outline-dots" />}
                              variant="ghost-muted"
                              size="large"
                              aria-label={language.t("common.moreOptions")}
                              aria-expanded={title.menuOpen}
                            />
                            <MenuV2.Portal>
                              <MenuV2.Content style={{ width: "200px", "min-width": "200px" }}>
                                <MenuV2.Item onSelect={() => void actions.share(id)}>Share publicly…</MenuV2.Item>
                                <Show when={actions.canPush()}>
                                  <MenuV2.Item onSelect={() => void actions.pushToGitHub()}>
                                    {language.t("vxs.dialogs.push.menu")}
                                  </MenuV2.Item>
                                  <MenuV2.Item onSelect={() => void actions.pushToGitLab()}>
                                    {language.t("vxs.dialogs.push.menuGitlab")}
                                  </MenuV2.Item>
                                </Show>
                                <MenuV2.Item onSelect={() => actions.rename(id)}>
                                  {language.t("common.rename")}
                                </MenuV2.Item>
                                <MenuV2.Item onSelect={() => void actions.archive(id)}>
                                  {language.t("common.archive")}
                                </MenuV2.Item>
                                <MenuV2.Item onSelect={() => actions.remove(id)}>
                                  {language.t("common.delete")}...
                                </MenuV2.Item>
                              </MenuV2.Content>
                            </MenuV2.Portal>
                          </MenuV2>
                        </Show>
                      </Show>
                    </div>
                  )}
                </Show>
              </div>
            </div>
          </Show>
          <div
            data-timeline-virtual-content
            ref={(element) => {
              virtualContent = element
              props.setContentRef(element)
            }}
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              position: "relative",
              width: "100%",
            }}
          >
            <For each={virtualRowKeys()}>{(rowKey) => <VirtualTimelineRow rowKey={rowKey} />}</For>
            <Show when={timelineRows().length > 0}>
              <div
                data-timeline-row="bottom-spacer"
                aria-hidden="true"
                class="absolute top-0 left-0 w-full"
                style={{
                  height: `${endSpace()}px`,
                  transform: `translateY(${virtualizer.getTotalSize() - endSpace()}px)`,
                }}
              />
            </Show>
          </div>
        </ScrollView>
      </div>
    </SignatureAppearanceProvider>
  )
}
