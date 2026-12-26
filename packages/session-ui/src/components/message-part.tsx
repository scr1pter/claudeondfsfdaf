import { freeModelName } from "@vectordevai/core/free-model-choice"
import {
  Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Match,
  onMount,
  Show,
  Switch,
  onCleanup,
  Index,
  type JSX,
  type ComponentProps,
} from "solid-js"
import { SubagentAvatar, subagentIdentity } from "./subagent-identity"
import { createStore } from "solid-js/store"
import stripAnsi from "strip-ansi"
import { Dynamic } from "solid-js/web"
import {
  AgentPart,
  AssistantMessage,
  FilePart,
  Message as MessageType,
  Part as PartType,
  ReasoningPart,
  Session,
  TextPart,
  ToolPart,
  UserMessage,
  Todo,
  QuestionAnswer,
  QuestionInfo,
} from "@vectordevai/sdk/v2"
import { useData } from "../context"
import { useFileComponent } from "@vectordevai/ui/context/file"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { type UiI18n, useI18n } from "@vectordevai/ui/context/i18n"
import { BasicTool, GenericTool } from "./basic-tool"
import { AgentBrief } from "@vectordevai/core/agent-brief"
import { useSignatureAppearance } from "@vectordevai/ui/signature/appearance"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { getDiagnostics, type Diagnostic } from "./message-part-diagnostics"
import { vxsCopy, vxsDuration, vxsErrorResult, vxsShellResult } from "../signature/copy"
import { refusal, refusedTitle } from "../signature/refused"
import { Orbit, ToolGlyph } from "../signature/tool-glyph"
import { Accordion } from "@vectordevai/ui/accordion"
import { StickyAccordionHeader } from "@vectordevai/ui/sticky-accordion-header"
import { Collapsible } from "@vectordevai/ui/collapsible"
import { FileIcon } from "@vectordevai/ui/file-icon"
import { Icon } from "@vectordevai/ui/icon"
import { ToolErrorCard } from "./tool-error-card"
import { taskBatchEntries, taskItemState, taskItemLabel } from "@vectordevai/ui/task-batch"
import { Checkbox } from "@vectordevai/ui/checkbox"
import { DiffChanges } from "@vectordevai/ui/diff-changes"
import { Markdown } from "./markdown"
import { ImagePreview } from "@vectordevai/ui/image-preview"
import { getDirectory as _getDirectory, getFilename } from "@vectordevai/core/util/path"
import { checksum } from "@vectordevai/core/util/encode"
import { Tooltip } from "@vectordevai/ui/tooltip"
import { IconButton } from "@vectordevai/ui/icon-button"
import { Icon as IconV2 } from "@vectordevai/ui/v2/icon"
import { IconButtonV2 } from "@vectordevai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"
import { Spinner } from "@vectordevai/ui/spinner"
import { TextShimmer } from "@vectordevai/ui/text-shimmer"
import { AnimatedCountList } from "./tool-count-summary"
import { ToolStatusTitle } from "./tool-status-title"
import { patchFiles } from "./apply-patch-file"
import { animate } from "motion"
import { useLocation } from "@solidjs/router"
import { attached, inline, kind } from "./message-file"
import { readPartText } from "./message-part-text"
import {
  copyPartID,
  groupParts,
  isContextGroupTool,
  isPendingQuestion,
  runOpen,
  runPartIDs,
  sameGroups,
  type PartGroup,
} from "./message-part-group"
import { memoryLearned } from "./memory-learned"
import { hostedJobNote } from "./hosted-job-note"
import { ReplyFooter } from "./reply-footer"
import { chipTitle, cites, decorateCitations, delivered, segments, type KnowledgeCard } from "./knowledge-citations"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { Hands } from "@vectordevai/core/computer/hands"
import { computerLabel } from "./computer-labels"
import { computerMentions, mentionRanges } from "./computer-mentions"
import { ComputerRunCard } from "./computer-tool"
import { WorkflowPart, worktreeChip } from "./workflow-part"

async function writeClipboard(text: string): Promise<boolean> {
  const body = typeof document === "undefined" ? undefined : document.body
  if (body) {
    // The text field takes the focus and the selection, so both go back to where they were: the button that was
    // pressed, or the caret in the message box.
    const focused = document.activeElement
    const selection = document.getSelection()
    const ranges = Array.from({ length: selection?.rangeCount ?? 0 }, (_, index) => selection!.getRangeAt(index))
    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    textarea.style.pointerEvents = "none"
    body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand("copy")
    body.removeChild(textarea)
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
    // A text field keeps its own caret, and a selection of the page would take it away.
    if (!(focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)) {
      selection?.removeAllRanges()
      ranges.forEach((range) => selection?.addRange(range))
    }
    if (copied) return true
  }

  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
  if (!clipboard?.writeText) return false
  return clipboard.writeText(text).then(
    () => true,
    () => false,
  )
}

function cleanVisibleUserText(text: string): string {
  const marker = "User request:"
  if (!text.startsWith("PLAN MODE is ON.")) return text
  const markerIndex = text.indexOf(marker)
  if (markerIndex === -1) return text
  return text.slice(markerIndex + marker.length).trim()
}

function ShellSubmessage(props: { text: string; animate?: boolean }) {
  let widthRef: HTMLSpanElement | undefined
  let valueRef: HTMLSpanElement | undefined

  onMount(() => {
    if (!props.animate) return
    requestAnimationFrame(() => {
      if (widthRef) {
        animate(widthRef, { width: "auto" }, { type: "spring", visualDuration: 0.25, bounce: 0 })
      }
      if (valueRef) {
        animate(valueRef, { opacity: 1, filter: "blur(0px)" }, { duration: 0.32, ease: [0.16, 1, 0.3, 1] })
      }
    })
  })

  return (
    <span data-component="shell-submessage">
      <span ref={widthRef} data-slot="shell-submessage-width" style={{ width: props.animate ? "0px" : undefined }}>
        <span data-slot="basic-tool-tool-subtitle">
          <span
            ref={valueRef}
            data-slot="shell-submessage-value"
            style={props.animate ? { opacity: 0, filter: "blur(2px)" } : undefined}
          >
            {props.text}
          </span>
        </span>
      </span>
    </span>
  )
}

export function DiagnosticsDisplay(props: { diagnostics: Diagnostic[] }): JSX.Element {
  const i18n = useI18n()
  return (
    <Show when={props.diagnostics.length > 0}>
      <div data-component="diagnostics">
        <For each={props.diagnostics}>
          {(diagnostic) => (
            <div data-slot="diagnostic">
              <span data-slot="diagnostic-label">{i18n.t("ui.messagePart.diagnostic.error")}</span>
              <span data-slot="diagnostic-location">
                [{diagnostic.range.start.line + 1}:{diagnostic.range.start.character + 1}]
              </span>
              <span data-slot="diagnostic-message">{diagnostic.message}</span>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

export interface MessageProps {
  message: MessageType
  parts: PartType[]
  actions?: UserActions
  showAssistantCopyPartID?: string | null
  showReasoningSummaries?: boolean
  useV2Actions?: boolean
}

export type SessionAction = (input: { sessionID: string; messageID: string }) => Promise<void> | void

export type UserActions = {
  fork?: SessionAction
  revert?: SessionAction
}

export interface MessagePartProps {
  part: PartType
  message: MessageType
  hideDetails?: boolean
  defaultOpen?: boolean
  toolOpen?: boolean
  onToolOpenChange?: (open: boolean) => void
  deferToolContent?: boolean
  virtualizeDiff?: boolean
  onContentRendered?: () => void
  showAssistantCopyPartID?: string | null
  turnDurationMs?: number
  useV2Actions?: boolean
}

function MessageActionButton(
  props: Pick<ComponentProps<"button">, "disabled" | "onMouseDown" | "onClick" | "aria-label"> & {
    icon: "check" | "copy" | "reset"
    label: JSX.Element
    useV2?: boolean
  },
) {
  const icon = () => (props.icon === "copy" ? "outline-copy" : props.icon)
  return (
    <Show
      when={props.useV2}
      fallback={
        <Tooltip value={props.label} placement="top" gutter={4}>
          <IconButton
            icon={props.icon}
            size="normal"
            variant="ghost"
            disabled={props.disabled}
            onMouseDown={props.onMouseDown}
            onClick={props.onClick}
            aria-label={props["aria-label"]}
          />
        </Tooltip>
      }
    >
      <TooltipV2 value={props.label} placement="top" gutter={4}>
        <IconButtonV2
          icon={<IconV2 name={icon()} size="small" />}
          size="normal"
          variant="ghost-muted"
          disabled={props.disabled}
          onMouseDown={props.onMouseDown}
          onClick={props.onClick}
          aria-label={props["aria-label"]}
        />
      </TooltipV2>
    </Show>
  )
}

export type PartComponent = Component<MessagePartProps>

export const PART_MAPPING: Record<string, PartComponent | undefined> = {}

const TEXT_RENDER_PACE_MS = 24
const TEXT_RENDER_IMMEDIATE = 512
const TEXT_RENDER_SNAP = /[\s.,!?;:)\]]/

function step(size: number) {
  if (size <= 12) return 2
  if (size <= 48) return 4
  if (size <= 96) return 8
  return Math.min(256, Math.ceil(size / 4))
}

function next(text: string, start: number) {
  const end = Math.min(text.length, start + step(text.length - start))
  const max = Math.min(text.length, end + 8)
  for (let i = end; i < max; i++) {
    if (TEXT_RENDER_SNAP.test(text[i] ?? "")) return i + 1
  }
  return end
}

function createPacedValue(getValue: () => string, live?: () => boolean) {
  const [value, setValue] = createSignal(getValue())
  let shown = getValue()
  let timeout: ReturnType<typeof setTimeout> | undefined

  const clear = () => {
    if (!timeout) return
    clearTimeout(timeout)
    timeout = undefined
  }

  const sync = (text: string) => {
    shown = text
    setValue(text)
  }

  const run = () => {
    timeout = undefined
    const text = getValue()
    if (!live?.()) {
      sync(text)
      return
    }
    if (!text.startsWith(shown) || text.length <= shown.length) {
      sync(text)
      return
    }
    if (text.length - shown.length <= TEXT_RENDER_IMMEDIATE) {
      sync(text)
      return
    }
    const end = next(text, shown.length)
    sync(text.slice(0, end))
    if (end < text.length) timeout = setTimeout(run, TEXT_RENDER_PACE_MS)
  }

  createEffect(() => {
    const text = getValue()
    if (!live?.()) {
      clear()
      sync(text)
      return
    }
    if (!text.startsWith(shown) || text.length < shown.length) {
      clear()
      sync(text)
      return
    }
    if (text.length - shown.length <= TEXT_RENDER_IMMEDIATE) {
      clear()
      sync(text)
      return
    }
    if (text.length === shown.length || timeout) return
    timeout = setTimeout(run, TEXT_RENDER_PACE_MS)
  })

  onCleanup(() => {
    clear()
  })

  return value
}

function PacedMarkdown(props: { text: string; cacheKey: string; streaming: boolean }) {
  const value = createPacedValue(
    () => props.text,
    () => props.streaming,
  )

  return (
    <Show when={value()}>
      <Markdown text={value()} cacheKey={props.cacheKey} streaming={props.streaming} />
    </Show>
  )
}

function relativizeProjectPath(path: string, directory?: string) {
  if (!path) return ""
  if (!directory) return path
  if (directory === "/") return path
  if (directory === "\\") return path
  if (path === directory) return ""

  const separator = directory.includes("\\") ? "\\" : "/"
  const prefix = directory.endsWith(separator) ? directory : directory + separator
  if (!path.startsWith(prefix)) return path
  return path.slice(directory.length)
}

function getDirectory(path: string | undefined) {
  const data = useData()
  return relativizeProjectPath(_getDirectory(path), data.directory)
}

import type { IconProps } from "@vectordevai/ui/icon"
import { normalize, resolveFileDiff } from "./session-diff"

export type ToolInfo = {
  icon: IconProps["name"]
  title: string
  subtitle?: string
}

function agentTitle(i18n: UiI18n, type?: string) {
  if (!type) return i18n.t("ui.tool.agent.default")
  return i18n.t("ui.tool.agent", { type })
}

const agentTones: Record<string, string> = {
  ask: "var(--icon-agent-ask-base)",
  build: "var(--icon-agent-build-base)",
  docs: "var(--icon-agent-docs-base)",
  plan: "var(--icon-agent-plan-base)",
}

const agentPalette = [
  "var(--icon-agent-ask-base)",
  "var(--icon-agent-build-base)",
  "var(--icon-agent-docs-base)",
  "var(--icon-agent-plan-base)",
  "var(--syntax-info)",
  "var(--syntax-success)",
  "var(--syntax-warning)",
  "var(--syntax-property)",
  "var(--syntax-constant)",
  "var(--text-diff-add-base)",
  "var(--text-diff-delete-base)",
  "var(--icon-warning-base)",
]

function tone(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return agentPalette[hash % agentPalette.length]
}

function taskAgent(
  raw: unknown,
  list?: readonly { name: string; color?: string }[],
): { name?: string; color?: string } {
  if (typeof raw !== "string" || !raw) return {}
  const key = raw.toLowerCase()
  const item = list?.find((entry) => entry.name === raw || entry.name.toLowerCase() === key)
  return {
    name: item?.name ?? `${raw[0]!.toUpperCase()}${raw.slice(1)}`,
    color: item?.color ?? agentTones[key] ?? tone(key),
  }
}

// What a terminal call does, as its card's subtitle: the text it types (⏎ for the Enter it presses) or the keys it
// presses, then the terminal's title, its command, its id or the action.
function terminalSubtitle(input: any): string | undefined {
  if (input.action === "type" && typeof input.text === "string" && (input.text || input.enter))
    return (input.text.replace(/\r?\n/g, " ⏎ ") + (input.enter ? " ⏎" : "")).trim()
  if (input.action === "keys" && Array.isArray(input.keys) && input.keys.length > 0) return input.keys.join(" ")
  return input.title ?? input.command ?? input.id ?? input.action
}

export function getToolInfo(tool: string, input: any = {}, metadata?: Record<string, unknown>): ToolInfo {
  const i18n = useI18n()
  switch (tool) {
    case Hands.ID:
      return {
        icon: "hands",
        title: Hands.NAME,
        subtitle: computerLabel(metadata, (key, params) => i18n.t(key, { name: Hands.NAME, ...params }), input),
      }
    case "read":
      return {
        icon: "glasses",
        title: i18n.t("ui.tool.read"),
        subtitle: input.filePath ? getFilename(input.filePath) : undefined,
      }
    case "list":
      return {
        icon: "bullet-list",
        title: i18n.t("ui.tool.list"),
        subtitle: input.path ? getFilename(input.path) : undefined,
      }
    case "glob":
      return {
        icon: "magnifying-glass-menu",
        title: i18n.t("ui.tool.glob"),
        subtitle: input.pattern,
      }
    case "grep":
      return {
        icon: "magnifying-glass-menu",
        title: i18n.t("ui.tool.grep"),
        subtitle: input.pattern,
      }
    case "webfetch":
      return {
        icon: "window-cursor",
        title: i18n.t("ui.tool.webfetch"),
        subtitle: input.url,
      }
    // Sessions from earlier versions may hold web search calls; the tool itself is gone.
    case "websearch":
      return {
        icon: "window-cursor",
        title: i18n.t("ui.tool.websearch"),
        subtitle: input.query,
      }
    case "research_plan":
      return { icon: "checklist", title: "Research plan", subtitle: input.question }
    case "research_search":
      return { icon: "magnifying-glass", title: "Search", subtitle: input.query }
    case "research_read":
      return { icon: "glasses", title: "Read", subtitle: input.url ?? input.source }
    case "research_note":
      return { icon: "comment", title: "Note", subtitle: input.claim }
    case "research_report":
      return { icon: "bullet-list", title: "Research report", subtitle: input.title }
    case "research_browser":
      return { icon: "window-cursor", title: "Research browser", subtitle: input.url ?? input.action }
    case "task": {
      const type =
        typeof input.subagent_type === "string" && input.subagent_type
          ? input.subagent_type[0]!.toUpperCase() + input.subagent_type.slice(1)
          : undefined
      return {
        icon: "task",
        title: agentTitle(i18n, type),
        subtitle: input.description,
      }
    }
    case "workflow":
      return {
        icon: "task",
        title: "Workflow",
        subtitle:
          typeof input.title === "string" ? input.title : typeof input.name === "string" ? input.name : undefined,
      }
    case "bash":
      return {
        icon: "console",
        title: i18n.t("ui.tool.shell"),
        subtitle: input.command,
      }
    case "terminal":
      return { icon: "console", title: "Terminal", subtitle: terminalSubtitle(input) }
    case "edit":
      return {
        icon: "code-lines",
        title: i18n.t("ui.messagePart.title.edit"),
        subtitle: input.filePath ? getFilename(input.filePath) : undefined,
      }
    case "write":
      return {
        icon: "code-lines",
        title: i18n.t("ui.messagePart.title.write"),
        subtitle: input.filePath ? getFilename(input.filePath) : undefined,
      }
    case "apply_patch":
      return {
        icon: "code-lines",
        title: i18n.t("ui.tool.patch"),
        subtitle: input.files?.length
          ? `${input.files.length} ${i18n.t(input.files.length > 1 ? "ui.common.file.other" : "ui.common.file.one")}`
          : undefined,
      }
    case "todowrite":
      return {
        icon: "checklist",
        title: i18n.t("ui.tool.todos"),
      }
    case "question":
      return {
        icon: "bubble-5",
        title: i18n.t("ui.tool.questions"),
      }
    case "skill":
      return {
        icon: "brain",
        title: input.name || i18n.t("ui.tool.skill"),
      }
    default:
      return {
        icon: "mcp",
        title: tool,
      }
  }
}

function urls(text: string | undefined) {
  if (!text) return []
  const seen = new Set<string>()
  return [...text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)]
    .map((item) => item[0].replace(/[),.;:!?]+$/g, ""))
    .filter((item) => {
      if (seen.has(item)) return false
      seen.add(item)
      return true
    })
}

function sessionLink(id: string | undefined, path: string, href?: (id: string) => string | undefined) {
  if (!id) return

  const direct = href?.(id)
  if (direct) return direct

  const idx = path.indexOf("/session")
  if (idx === -1) return
  return `${path.slice(0, idx)}/session/${id}`
}

function currentSession(path: string) {
  return path.match(/\/session\/([^/?#]+)/)?.[1]
}

function taskSession(
  input: Record<string, any>,
  path: string,
  sessions: Session[] | undefined,
  agents?: readonly { name: string; color?: string }[],
) {
  const parentID = currentSession(path)
  if (!parentID) return
  const description = typeof input.description === "string" ? input.description : ""
  const agent = taskAgent(input.subagent_type, agents).name
  return (sessions ?? [])
    .filter((session) => session.parentID === parentID && !session.time?.archived)
    .filter((session) => (description ? session.title.startsWith(description) : true))
    .filter((session) => (agent ? session.title.includes(`@${agent}`) : true))
    .sort((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0))[0]?.id
}

// A plan's progress shows in the Plan pane, as the todo list shows in its dock.
const HIDDEN_TOOLS = new Set(["todowrite", "plan_step"])

function list<T>(value: T[] | undefined | null, fallback: T[]) {
  if (Array.isArray(value)) return value
  return fallback
}

function same<T>(a: readonly T[] | undefined, b: readonly T[] | undefined) {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  return a.every((x, i) => x === b[i])
}

export {
  copyPartID,
  groupParts,
  runOpen,
  runPartIDs,
  sameGroups,
  type PartGroup,
  type PartRef,
} from "./message-part-group"

function index<T extends { id: string }>(items: readonly T[]) {
  return new Map(items.map((item) => [item.id, item] as const))
}

export function renderable(part: PartType, showReasoningSummaries = true) {
  if (part.type === "tool") {
    if (HIDDEN_TOOLS.has(part.tool)) return false
    if (part.tool === "question") return !isPendingQuestion(part)
    return true
  }
  if (part.type === "text") return !!part.text?.trim()
  if (part.type === "reasoning") return showReasoningSummaries && !!part.text?.trim()
  return !!PART_MAPPING[part.type]
}

function toolDefaultOpen(tool: string, shell = false, edit = false) {
  if (tool === "bash") return shell
  if (tool === "edit" || tool === "write" || tool === "apply_patch") return edit
}

export function partDefaultOpen(part: PartType, shell = false, edit = false) {
  if (part.type !== "tool") return
  return toolDefaultOpen(part.tool, shell, edit)
}

export function AssistantParts(props: {
  messages: AssistantMessage[]
  showAssistantCopyPartID?: string | null
  turnDurationMs?: number
  useV2Actions?: boolean
  working?: boolean
  showReasoningSummaries?: boolean
  shellToolDefaultOpen?: boolean
  editToolDefaultOpen?: boolean
}) {
  const data = useData()
  const emptyParts: PartType[] = []
  const emptyTools: ToolPart[] = []
  const msgs = createMemo(() => index(props.messages))
  const part = createMemo(
    () =>
      new Map(
        props.messages.map((message) => [message.id, index(list(data.store.part?.[message.id], emptyParts))] as const),
      ),
  )

  const grouped = createMemo(
    () =>
      groupParts(
        props.messages.flatMap((message) =>
          list(data.store.part?.[message.id], emptyParts)
            .filter((part) => renderable(part, props.showReasoningSummaries ?? true))
            .map((part) => ({
              messageID: message.id,
              part,
            })),
        ),
        runOpen(
          props.working,
          props.messages.map((message) => list(data.store.part?.[message.id], emptyParts)),
        ),
      ),
    [] as PartGroup[],
    { equals: sameGroups },
  )

  const last = createMemo(() => grouped().at(-1)?.key)
  // A note inside a run card has no row of its own, so the copy target moves to the turn's last text that has one, or,
  // when none has, stays with the run card holding the last note (see copyPartID).
  const copyID = createMemo(() => {
    const id = props.showAssistantCopyPartID
    const held = runPartIDs(grouped())
    if (typeof id !== "string" || !held.has(id)) return id
    return (
      copyPartID(
        props.messages.map((message) => list(data.store.part?.[message.id], emptyParts)),
        held,
      ) ?? null
    )
  })

  return (
    <Index each={grouped()}>
      {(entryAccessor) => {
        const entryType = createMemo(() => entryAccessor().type)

        return (
          <Switch>
            <Match when={entryType() === "context"}>
              {(() => {
                const parts = createMemo(
                  () => {
                    const entry = entryAccessor()
                    if (entry.type !== "context") return emptyTools
                    return entry.refs
                      .map((ref) => part().get(ref.messageID)?.get(ref.partID))
                      .filter((part): part is ToolPart => !!part && isContextGroupTool(part))
                  },
                  emptyTools,
                  { equals: same },
                )
                const busy = createMemo(() => props.working && last() === entryAccessor().key)

                return (
                  <Show when={parts().length > 0}>
                    <ContextToolGroup parts={parts()} busy={busy()} />
                  </Show>
                )
              })()}
            </Match>
            <Match when={entryType() === "computer"}>
              {(() => {
                const parts = createMemo(
                  () => {
                    const entry = entryAccessor()
                    if (entry.type !== "computer") return emptyParts
                    return entry.refs
                      .map((ref) => part().get(ref.messageID)?.get(ref.partID))
                      .filter((part): part is PartType => !!part)
                  },
                  emptyParts,
                  { equals: same },
                )
                const busy = createMemo(() => props.working && last() === entryAccessor().key)
                const footer = createMemo(() => {
                  const id = copyID()
                  const item = parts().find((part) => part.id === id)
                  const message = item && msgs().get(item.messageID)
                  return item?.type === "text" && message ? { item, message } : undefined
                })

                return (
                  <Show when={parts().length > 0}>
                    <ComputerRunCard
                      parts={parts()}
                      busy={busy()}
                      footer={
                        <Show when={footer()}>
                          {(value) => (
                            <ReplyActions
                              message={value().message}
                              part={value().item}
                              turnDurationMs={props.turnDurationMs}
                              useV2Actions={props.useV2Actions}
                            />
                          )}
                        </Show>
                      }
                    />
                  </Show>
                )
              })()}
            </Match>
            <Match when={entryType() === "part"}>
              {(() => {
                const message = createMemo(() => {
                  const entry = entryAccessor()
                  if (entry.type !== "part") return
                  return msgs().get(entry.ref.messageID)
                })
                const item = createMemo(() => {
                  const entry = entryAccessor()
                  if (entry.type !== "part") return
                  return part().get(entry.ref.messageID)?.get(entry.ref.partID)
                })

                return (
                  <Show when={message()}>
                    <Show when={item()}>
                      <Part
                        part={item()!}
                        message={message()!}
                        showAssistantCopyPartID={copyID()}
                        turnDurationMs={props.turnDurationMs}
                        useV2Actions={props.useV2Actions}
                        defaultOpen={partDefaultOpen(item()!, props.shellToolDefaultOpen, props.editToolDefaultOpen)}
                      />
                    </Show>
                  </Show>
                )
              })()}
            </Match>
          </Switch>
        )
      }}
    </Index>
  )
}

function contextToolDetail(part: ToolPart): string | undefined {
  const info = getToolInfo(part.tool, part.state.input ?? {})
  if (info.subtitle) return info.subtitle
  if (part.state.status === "error") return part.state.error
  if ((part.state.status === "running" || part.state.status === "completed") && part.state.title)
    return part.state.title
  const description = part.state.input?.description
  if (typeof description === "string") return description
  return undefined
}

type ContextTrigger = {
  title: string
  subtitle?: string
  args?: string[]
  /** Signature: the folder a search looked in ("Searched modelEvidence in packages/app/src"). */
  place?: string
}

function searchedTrigger(part: ToolPart, folder: string): ContextTrigger {
  const include = part.state.input.include
  return {
    title: vxsCopy.searched,
    subtitle: String(part.state.input.pattern),
    place: [folder.replace(/^[/\\]+/, ""), typeof include === "string" ? include : ""].filter(Boolean).join("/"),
  }
}

function contextToolTrigger(part: ToolPart, i18n: ReturnType<typeof useI18n>): ContextTrigger {
  const input = (part.state.input ?? {}) as Record<string, unknown>
  const path = typeof input.path === "string" ? input.path : "/"
  const filePath = typeof input.filePath === "string" ? input.filePath : undefined
  const pattern = typeof input.pattern === "string" ? input.pattern : undefined
  const include = typeof input.include === "string" ? input.include : undefined
  const offset = typeof input.offset === "number" ? input.offset : undefined
  const limit = typeof input.limit === "number" ? input.limit : undefined

  switch (part.tool) {
    case "read": {
      const args: string[] = []
      if (offset !== undefined) args.push("offset=" + offset)
      if (limit !== undefined) args.push("limit=" + limit)
      return {
        title: i18n.t("ui.tool.read"),
        subtitle: filePath ? getFilename(filePath) : "",
        args,
      }
    }
    case "list":
      return {
        title: i18n.t("ui.tool.list"),
        subtitle: getDirectory(path),
      }
    case "glob":
      return {
        title: i18n.t("ui.tool.glob"),
        subtitle: getDirectory(path),
        args: pattern ? ["pattern=" + pattern] : [],
      }
    case "grep": {
      const args: string[] = []
      if (pattern) args.push("pattern=" + pattern)
      if (include) args.push("include=" + include)
      return {
        title: i18n.t("ui.tool.grep"),
        subtitle: getDirectory(path),
        args,
      }
    }
    default: {
      const info = getToolInfo(part.tool, input)
      return {
        title: info.title,
        subtitle: info.subtitle || contextToolDetail(part),
        args: [],
      }
    }
  }
}

function contextToolSummary(parts: ToolPart[]) {
  const read = parts.filter((part) => part.tool === "read").length
  const search = parts.filter((part) => part.tool === "glob" || part.tool === "grep").length
  const list = parts.filter((part) => part.tool === "list").length
  return { read, search, list }
}

function WebResults(props: { output?: string }) {
  const links = createMemo(() => urls(props.output))

  return (
    <Show when={links().length > 0}>
      <div data-component="web-results">
        <div data-slot="web-results-links">
          <For each={links()}>
            {(url) => (
              <a
                data-slot="web-results-link"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
              >
                {url}
              </a>
            )}
          </For>
        </div>
      </div>
    </Show>
  )
}

export function registerPartComponent(type: string, component: PartComponent) {
  PART_MAPPING[type] = component
}

export function Message(props: MessageProps) {
  return (
    <Switch>
      <Match when={props.message.role === "user" && props.message}>
        {(userMessage) => (
          <UserMessageDisplay
            message={userMessage() as UserMessage}
            parts={props.parts}
            actions={props.actions}
            useV2Actions={props.useV2Actions}
          />
        )}
      </Match>
      <Match when={props.message.role === "assistant" && props.message}>
        {(assistantMessage) => (
          <AssistantMessageDisplay
            message={assistantMessage() as AssistantMessage}
            parts={props.parts}
            showAssistantCopyPartID={props.showAssistantCopyPartID}
            showReasoningSummaries={props.showReasoningSummaries}
            useV2Actions={props.useV2Actions}
          />
        )}
      </Match>
    </Switch>
  )
}

export function AssistantMessageDisplay(props: {
  message: AssistantMessage
  parts: PartType[]
  showAssistantCopyPartID?: string | null
  showReasoningSummaries?: boolean
  useV2Actions?: boolean
}) {
  const emptyTools: ToolPart[] = []
  const emptyParts: PartType[] = []
  const part = createMemo(() => index(props.parts))
  const grouped = createMemo(
    () =>
      groupParts(
        props.parts
          .filter((part) => renderable(part, props.showReasoningSummaries ?? true))
          .map((part) => ({
            messageID: props.message.id,
            part,
          })),
      ),
    [] as PartGroup[],
    { equals: sameGroups },
  )

  return (
    <Index each={grouped()}>
      {(entryAccessor) => {
        const entryType = createMemo(() => entryAccessor().type)

        return (
          <Switch>
            <Match when={entryType() === "context"}>
              {(() => {
                const parts = createMemo(
                  () => {
                    const entry = entryAccessor()
                    if (entry.type !== "context") return emptyTools
                    return entry.refs
                      .map((ref) => part().get(ref.partID))
                      .filter((part): part is ToolPart => !!part && isContextGroupTool(part))
                  },
                  emptyTools,
                  { equals: same },
                )

                return (
                  <Show when={parts().length > 0}>
                    <ContextToolGroup parts={parts()} />
                  </Show>
                )
              })()}
            </Match>
            <Match when={entryType() === "computer"}>
              {(() => {
                const parts = createMemo(
                  () => {
                    const entry = entryAccessor()
                    if (entry.type !== "computer") return emptyParts
                    return entry.refs.map((ref) => part().get(ref.partID)).filter((part): part is PartType => !!part)
                  },
                  emptyParts,
                  { equals: same },
                )

                return (
                  <Show when={parts().length > 0}>
                    <ComputerRunCard parts={parts()} />
                  </Show>
                )
              })()}
            </Match>
            <Match when={entryType() === "part"}>
              {(() => {
                const item = createMemo(() => {
                  const entry = entryAccessor()
                  if (entry.type !== "part") return
                  return part().get(entry.ref.partID)
                })

                return (
                  <Show when={item()}>
                    <Part
                      part={item()!}
                      message={props.message}
                      showAssistantCopyPartID={props.showAssistantCopyPartID}
                      useV2Actions={props.useV2Actions}
                    />
                  </Show>
                )
              })()}
            </Match>
          </Switch>
        )
      }}
    </Index>
  )
}

export function ContextToolGroup(props: {
  parts: ToolPart[]
  busy?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onSizeChange?: () => void
}) {
  const i18n = useI18n()
  const vxs = useSignatureAppearance()
  const data = useData()
  const [localOpen, setLocalOpen] = createSignal(false)
  const open = () => props.open ?? localOpen()
  const pending = createMemo(
    () =>
      !!props.busy || props.parts.some((part) => part.state.status === "pending" || part.state.status === "running"),
  )
  const counts = createMemo(() => {
    const summary = contextToolSummary(props.parts)
    const item = (key: "read" | "search" | "list") => ({
      key,
      count: summary[key],
      one: i18n.t(`ui.messagePart.context.${key}.one`),
      other: i18n.t(`ui.messagePart.context.${key}.other`),
    })
    // The boards count searches first: "1 search, 2 reads".
    return vxs() ? [item("search"), item("read"), item("list")] : [item("read"), item("search"), item("list")]
  })
  const handleOpenChange = (value: boolean) => {
    if (props.open === undefined) setLocalOpen(value)
    props.onOpenChange?.(value)
    props.onSizeChange?.()
  }

  return (
    <Collapsible
      open={open()}
      onOpenChange={handleOpenChange}
      variant="ghost"
      class="tool-collapsible"
      data-timeline-part-ids={props.parts.map((part) => part.id).join(",")}
    >
      <Collapsible.Trigger>
        <div data-component="context-tool-group-trigger">
          <Show when={vxs()}>
            <span data-slot="vxs-tool-glyph" data-pending={pending() ? "" : undefined}>
              <Show when={pending()} fallback={<ToolGlyph name="search" />}>
                <Orbit />
              </Show>
            </span>
          </Show>
          <span
            data-slot="context-tool-group-title"
            class="min-w-0 flex items-center gap-2 text-14-medium text-text-strong"
          >
            <span data-slot="context-tool-group-label" class="shrink-0">
              <ToolStatusTitle
                active={pending()}
                activeText={i18n.t("ui.sessionTurn.status.gatheringContext")}
                doneText={i18n.t("ui.sessionTurn.status.gatheredContext")}
                split={false}
              />
            </span>
            <span
              data-slot="context-tool-group-summary"
              class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-normal text-text-base"
            >
              {/* Signature writes the counts as words on the page, not as rolling digits. */}
              <Show when={vxs()} fallback={<AnimatedCountList items={counts()} fallback="" />}>
                {counts()
                  .filter((item) => item.count > 0)
                  .map((item) => (item.count === 1 ? item.one : item.other).replace("{{count}}", String(item.count)))
                  .join(", ")}
              </Show>
            </span>
          </span>
          <Collapsible.Arrow />
        </div>
      </Collapsible.Trigger>
      <Collapsible.Content>
        <div data-component="context-tool-group-list">
          <Index each={props.parts}>
            {(partAccessor) => {
              const trigger = createMemo(() => {
                const part = partAccessor()
                if (vxs() && (part.tool === "grep" || part.tool === "glob") && part.state.input?.pattern)
                  return searchedTrigger(
                    part,
                    relativizeProjectPath(String(part.state.input.path ?? ""), data.directory),
                  )
                return contextToolTrigger(part, i18n)
              })
              const results = createMemo(() => searchResults(partAccessor()))
              const running = createMemo(
                () => partAccessor().state.status === "pending" || partAccessor().state.status === "running",
              )
              return (
                <div data-slot="context-tool-group-item">
                  <div data-component="tool-trigger" data-vxs-icon={vxs() ? "context" : undefined}>
                    <div data-slot="basic-tool-tool-trigger-content">
                      <Show when={vxs()}>
                        <span data-slot="vxs-tool-glyph" data-pending={running() ? "" : undefined}>
                          <Show
                            when={running()}
                            fallback={<ToolGlyph name={partAccessor().tool === "read" ? "file" : "search"} />}
                          >
                            <Orbit />
                          </Show>
                        </span>
                      </Show>
                      <div data-slot="basic-tool-tool-info">
                        <div data-slot="basic-tool-tool-info-structured">
                          <div data-slot="basic-tool-tool-info-main">
                            <span data-slot="basic-tool-tool-title">
                              <TextShimmer text={trigger().title} active={running() && !vxs()} />
                            </span>
                            <Show when={(!running() || vxs()) && trigger().subtitle}>
                              <span data-slot="basic-tool-tool-subtitle">{trigger().subtitle}</span>
                            </Show>
                            <Show when={trigger().place}>
                              {(place) => (
                                <>
                                  <span data-slot="vxs-tool-word">{vxsCopy.searchedIn}</span>
                                  <span data-slot="basic-tool-tool-arg">{place()}</span>
                                </>
                              )}
                            </Show>
                            <Show when={!running() && trigger().args?.length}>
                              <For each={trigger().args}>
                                {(arg) => <span data-slot="basic-tool-tool-arg">{arg}</span>}
                              </For>
                            </Show>
                          </div>
                        </div>
                      </div>
                    </div>
                    <Show when={vxs() && results()}>
                      {(count) => <span data-slot="vxs-tool-result">{vxsCopy.results(count().total)}</span>}
                    </Show>
                  </div>
                </div>
              )
            }}
          </Index>
        </div>
      </Collapsible.Content>
    </Collapsible>
  )
}

/** The whole number of hits a finished search recorded; one that was cut short does not know it. */
function searchResults(part: ToolPart) {
  if (part.state.status !== "completed" || part.state.metadata.truncated === true) return
  if (part.tool === "grep" && typeof part.state.metadata.matches === "number")
    return { total: part.state.metadata.matches }
  if (part.tool === "glob" && typeof part.state.metadata.count === "number") return { total: part.state.metadata.count }
}

export function UserMessageDisplay(props: {
  message: UserMessage
  parts: PartType[]
  actions?: UserActions
  useV2Actions?: boolean
}) {
  const data = useData()
  const dialog = useDialog()
  const i18n = useI18n()
  const vxs = useSignatureAppearance()
  const [state, setState] = createStore({
    copied: false,
    busy: false,
  })
  const copied = () => state.copied
  const busy = () => state.busy

  const textPart = createMemo(
    () =>
      props.parts?.find((p) => p.type === "text" && (!(p as TextPart).synthetic || hostedJobNote(p))) as
        | TextPart
        | undefined,
  )
  const hosted = createMemo(() => hostedJobNote(textPart()))

  // Signature: the first message of an agent in a workspace of its own shows what the person asked. What Vector wrote
  // around it stays in a closed row.
  const brief = createMemo(() => {
    const read = vxs() ? AgentBrief.read(textPart()?.text ?? "") : undefined
    return read?.task ? read : undefined
  })
  const text = createMemo(() => cleanVisibleUserText(brief()?.task ?? textPart()?.text ?? ""))

  const files = createMemo(() => (props.parts?.filter((p) => p.type === "file") as FilePart[]) ?? [])

  const attachments = createMemo(() => files().filter(attached))

  const inlineFiles = createMemo(() => files().filter(inline))

  const agents = createMemo(() => (props.parts?.filter((p) => p.type === "agent") as AgentPart[]) ?? [])

  const model = createMemo(() => {
    const providerID = props.message.model?.providerID
    const modelID = props.message.model?.modelID
    if (!providerID || !modelID) return ""
    const match = data.store.provider?.all?.get(providerID)
    return freeModelName({ name: match?.models?.[modelID]?.name ?? modelID })
  })
  const timefmt = createMemo(() => new Intl.DateTimeFormat(i18n.locale(), { timeStyle: "short" }))

  const stamp = createMemo(() => {
    const created = props.message.time?.created
    if (typeof created !== "number") return ""
    return timefmt().format(created)
  })

  const metaHead = createMemo(() => {
    if (hosted()) return "Cloud computer report"
    // Signature: the hover row is the time and Copy only (FRAME 6.1); the agent and model stay in the reply's footer.
    if (vxs()) return ""
    const agent = props.message.agent
    const items = [agent ? agent[0]?.toUpperCase() + agent.slice(1) : "", model()]
    return items.filter((x) => !!x).join("\u00A0\u00B7\u00A0")
  })

  const metaTail = stamp

  const openImagePreview = (url: string, alt?: string) => {
    dialog.show(() => <ImagePreview src={url} alt={alt} />)
  }

  const handleCopy = async () => {
    const content = text()
    if (!content) return
    if (await writeClipboard(content)) {
      setState("copied", true)
      setTimeout(() => setState("copied", false), 2000)
    }
  }

  const revert = () => {
    const act = props.actions?.revert
    if (!act || busy()) return
    // Before the button turns off: off, it loses the keyboard at once, and a question that is cancelled gives it back to
    // what had it when it was asked.
    void new Promise((resolve) =>
      resolve(
        act({
          sessionID: props.message.sessionID,
          messageID: props.message.id,
        }),
      ),
    ).finally(() => setState("busy", false))
    setState("busy", true)
  }

  return (
    <div
      data-component="user-message"
      data-kind={hosted() ? "hosted" : undefined}
      data-timeline-part-id={textPart()?.id}
    >
      <Show when={attachments().length > 0}>
        <div data-slot="user-message-attachments">
          <For each={attachments()}>
            {(file) => {
              const type = kind(file)
              const name = file.filename ?? i18n.t("ui.message.attachment.alt")

              return (
                <div
                  data-slot="user-message-attachment"
                  data-type={type}
                  data-clickable={type === "image" ? "true" : undefined}
                  title={type === "file" ? name : undefined}
                  onClick={() => {
                    if (type === "image") openImagePreview(file.url, name)
                  }}
                  role={vxs() && type === "image" ? "button" : undefined}
                  tabIndex={vxs() && type === "image" ? 0 : undefined}
                  aria-label={vxs() && type === "image" ? name : undefined}
                  onKeyDown={(event) => {
                    if (!vxs() || type !== "image" || (event.key !== "Enter" && event.key !== " ")) return
                    event.preventDefault()
                    openImagePreview(file.url, name)
                  }}
                >
                  <Show
                    when={type === "image"}
                    fallback={
                      <div data-slot="user-message-attachment-file">
                        <FileIcon node={{ path: name, type: "file" }} />
                        <span data-slot="user-message-attachment-name">{name}</span>
                      </div>
                    }
                  >
                    <img data-slot="user-message-attachment-image" src={file.url} alt={name} />
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
      <Show when={text()}>
        <>
          <div data-slot="user-message-body">
            <div data-slot="user-message-text">
              <HighlightedText
                text={text()}
                references={inlineFiles()}
                agents={agents()}
                mentions={vxs() ? computerMentions(props.parts) : undefined}
              />
            </div>
          </div>
          <Show when={brief()}>
            {(brief) => (
              <details data-slot="user-message-brief">
                <summary>{i18n.t("ui.message.brief")}</summary>
                <div data-slot="user-message-brief-text">{brief().instructions}</div>
              </details>
            )}
          </Show>
          <div data-slot="user-message-copy-wrapper">
            <Show when={metaHead() || metaTail()}>
              <span data-slot="user-message-meta-wrap">
                <Show when={metaHead()}>
                  <span data-slot="user-message-meta" class="text-12-regular text-text-weak cursor-default">
                    {metaHead()}
                  </span>
                </Show>
                <Show when={metaHead() && metaTail()}>
                  <span data-slot="user-message-meta-sep" class="text-12-regular text-text-weak cursor-default">
                    {"\u00A0\u00B7\u00A0"}
                  </span>
                </Show>
                <Show when={metaTail()}>
                  <span data-slot="user-message-meta-tail" class="text-12-regular text-text-weak cursor-default">
                    {metaTail()}
                  </span>
                </Show>
              </span>
            </Show>
            <Show when={props.actions?.revert && !hosted()}>
              <MessageActionButton
                icon="reset"
                label={i18n.t("ui.message.revertMessage")}
                useV2={props.useV2Actions}
                // Off, it would lose the keyboard before the message box can take it. A second press does nothing anyway.
                disabled={!!busy() && !vxs()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation()
                  revert()
                }}
                aria-label={i18n.t("ui.message.revertMessage")}
              />
            </Show>
            <MessageActionButton
              icon={copied() ? "check" : "copy"}
              label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyMessage")}
              useV2={props.useV2Actions}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation()
                void handleCopy()
              }}
              aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyMessage")}
            />
          </div>
        </>
      </Show>
    </div>
  )
}

type HighlightSegment = { text: string; type?: "file" | "agent" | "computer" }

function HighlightedText(props: {
  text: string
  references: FilePart[]
  agents: AgentPart[]
  /** Signature: the visible text of each computer pill, in order, drawn as a pill where it stands. */
  mentions?: string[]
}) {
  const segments = createMemo(() => {
    const text = props.text

    const placed: { start: number; end: number; type: NonNullable<HighlightSegment["type"]> }[] = [
      ...props.references
        .filter((r) => r.source?.text?.start !== undefined && r.source?.text?.end !== undefined)
        .map((r) => ({ start: r.source!.text!.start, end: r.source!.text!.end, type: "file" as const })),
      ...props.agents
        .filter((a) => a.source?.start !== undefined && a.source?.end !== undefined)
        .map((a) => ({ start: a.source!.start, end: a.source!.end, type: "agent" as const })),
    ]
    const allRefs = [
      ...placed,
      ...mentionRanges(text, props.mentions ?? [], placed).map((range) => ({ ...range, type: "computer" as const })),
    ].sort((a, b) => a.start - b.start)

    const result: HighlightSegment[] = []
    let lastIndex = 0

    for (const ref of allRefs) {
      if (ref.start < lastIndex) continue

      if (ref.start > lastIndex) {
        result.push({ text: text.slice(lastIndex, ref.start) })
      }

      result.push({ text: text.slice(ref.start, ref.end), type: ref.type })
      lastIndex = ref.end
    }

    if (lastIndex < text.length) {
      result.push({ text: text.slice(lastIndex) })
    }

    return result
  })

  return (
    <For each={segments()}>
      {(segment) => (
        <Show when={segment.type === "computer"} fallback={<span data-highlight={segment.type}>{segment.text}</span>}>
          <span data-highlight="computer">
            <VxsIcon name="hands" size={12} />
            <span>{segment.text.slice(1)}</span>
          </span>
        </Show>
      )}
    </For>
  )
}

export function Part(props: MessagePartProps) {
  const component = createMemo(() => PART_MAPPING[props.part.type])
  return (
    <Show when={component()}>
      <Dynamic
        component={component()}
        part={props.part}
        message={props.message}
        hideDetails={props.hideDetails}
        defaultOpen={props.defaultOpen}
        toolOpen={props.toolOpen}
        onToolOpenChange={props.onToolOpenChange}
        deferToolContent={props.deferToolContent}
        virtualizeDiff={props.virtualizeDiff}
        onContentRendered={props.onContentRendered}
        showAssistantCopyPartID={props.showAssistantCopyPartID}
        turnDurationMs={props.turnDurationMs}
        useV2Actions={props.useV2Actions}
      />
    </Show>
  )
}

export interface ToolProps {
  input: Record<string, any>
  metadata: Record<string, any>
  /** The completed call's files, such as a screenshot. */
  attachments?: FilePart[]
  tool: string
  sessionID?: string
  output?: string
  status?: string
  hideDetails?: boolean
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  deferContent?: boolean
  virtualizeDiff?: boolean
  onContentRendered?: () => void
  forceOpen?: boolean
  locked?: boolean
  /** The call's start and end, for the Signature row's result and elapsed time. */
  time?: { start?: number; end?: number }
}

export type ToolComponent = Component<ToolProps>

const state: Record<
  string,
  {
    name: string
    render?: ToolComponent
  }
> = {}

export function registerTool(input: { name: string; render?: ToolComponent }) {
  state[input.name] = input
  return input
}

export function getTool(name: string) {
  return state[name]?.render
}

export const ToolRegistry = {
  register: registerTool,
  render: getTool,
}

// What the app draws under a finished reply: every registered component, in registration order (reply-footer.ts).
export { ReplyFooter } from "./reply-footer"
export type { ReplyFooterComponent } from "./reply-footer"

function ToolFileAccordion(props: { path: string; actions?: JSX.Element; children: JSX.Element }) {
  const value = createMemo(() => props.path || "tool-file")

  return (
    <Accordion
      multiple
      data-scope="apply-patch"
      style={{ "--sticky-accordion-offset": "calc(32px + var(--tool-content-gap))" }}
      defaultValue={[value()]}
    >
      <Accordion.Item value={value()}>
        <StickyAccordionHeader>
          <Accordion.Trigger>
            <div data-slot="apply-patch-trigger-content">
              <div data-slot="apply-patch-file-info">
                <FileIcon node={{ path: props.path, type: "file" }} />
                <div data-slot="apply-patch-file-name-container">
                  <Show when={props.path.includes("/")}>
                    <span data-slot="apply-patch-directory">{`\u202A${getDirectory(props.path)}\u202C`}</span>
                  </Show>
                  <span data-slot="apply-patch-filename">{getFilename(props.path)}</span>
                </div>
              </div>
              <div data-slot="apply-patch-trigger-actions">
                {props.actions}
                <Icon name="chevron-grabber-vertical" size="small" />
              </div>
            </div>
          </Accordion.Trigger>
        </StickyAccordionHeader>
        <Accordion.Content>{props.children}</Accordion.Content>
      </Accordion.Item>
    </Accordion>
  )
}

PART_MAPPING["tool"] = function ToolPartDisplay(props) {
  const data = useData()
  const i18n = useI18n()
  const vxs = useSignatureAppearance()
  const part = () => props.part as ToolPart
  if (HIDDEN_TOOLS.has(part().tool)) return null

  const hideQuestion = createMemo(
    () => part().tool === "question" && (part().state.status === "pending" || part().state.status === "running"),
  )

  const emptyInput: Record<string, any> = {}
  const emptyMetadata: Record<string, any> = {}

  const input = () => part().state?.input ?? emptyInput
  // @ts-expect-error
  const partMetadata = () => part().state?.metadata ?? emptyMetadata
  const attachments = () => {
    const state = part().state
    return state.status === "completed" ? state.attachments : undefined
  }
  const taskBatch = createMemo(() => part().tool === "task" && taskBatchEntries(input(), partMetadata()))
  // Signature: a refused step says so, and which one it was.
  const refused = () => {
    const by = vxs() && refusal(part().state)
    if (!by) return
    const info = getToolInfo(part().tool, input())
    const batch = taskBatch() || []
    return {
      title: refusedTitle(part().tool, by),
      subtitle:
        batch
          .map((item) => item.input.description)
          .filter(Boolean)
          .join(", ") ||
        info.subtitle ||
        // The root folder has no name of its own.
        input().filePath ||
        info.title,
    }
  }
  const taskBatchError = createMemo(() => {
    const state = part().state
    return taskBatch() && state.status === "error" ? state.error : undefined
  })
  const taskId = createMemo(() => {
    if (taskBatch()) return
    if (part().tool !== "task") return
    const value = partMetadata().sessionId
    if (typeof value === "string" && value) return value
  })
  const taskHref = createMemo(() => {
    if (part().tool !== "task") return
    return sessionLink(taskId(), useLocation().pathname, data.sessionHref)
  })
  const taskSubtitle = createMemo(() => {
    if (part().tool !== "task") return undefined
    const value = input().description
    if (typeof value === "string" && value) return value
    return taskId()
  })

  // The engine marks a call cut off with its turn; only a turn the user stopped carries the abort error.
  const stoppedByUser = () =>
    part().state.status === "error" &&
    partMetadata().interrupted === true &&
    props.message.role === "assistant" &&
    props.message.error?.name === "MessageAbortedError"
  // The word on a failed call's row: colour and an icon alone tell a screen reader nothing.
  const errorResult = (error: string) => (vxs() ? vxsErrorResult({ error, metadata: partMetadata() }) : undefined)
  const stoppedInfo = () => getToolInfo(part().tool, input(), partMetadata())
  const render = createMemo(() => ToolRegistry.render(part().tool) ?? GenericTool)
  const controlledOpen = () => (props.onToolOpenChange ? (props.toolOpen ?? props.defaultOpen) : undefined)
  const handleToolOpenChange = (open: boolean) => props.onToolOpenChange?.(open)

  return (
    <Show when={!hideQuestion()}>
      <div data-component="tool-part-wrapper" data-timeline-part-id={part().id}>
        <Switch>
          <Match when={vxs() && part().tool !== Hands.ID && stoppedByUser()}>
            <BasicTool
              icon={stoppedInfo().icon}
              trigger={{ title: stoppedInfo().title, subtitle: stoppedInfo().subtitle }}
              result={vxsCopy.stoppedByYou}
              stopped
              hideDetails
            />
          </Match>
          {/* A computer call's raw error is never shown; its renderer labels the step instead (INV-T5). */}
          <Match
            when={
              (!taskBatch() || refused()) &&
              part().tool !== Hands.ID &&
              part().state.status === "error" &&
              (part().state as any).error
            }
          >
            {(error) => {
              const cleaned = error().replace("Error: ", "")
              if (part().tool === "question" && cleaned.includes("dismissed this question")) {
                return (
                  <div style="width: 100%; display: flex; justify-content: flex-end;">
                    <span data-slot="questions-dismissed" class="text-13-regular text-text-weak cursor-default">
                      {i18n.t("ui.messagePart.questions.dismissed")}
                    </span>
                  </div>
                )
              }
              return (
                <ToolErrorCard
                  tool={part().tool}
                  title={
                    refused()?.title ??
                    (vxs() && (part().tool === "edit" || part().tool === "write")
                      ? i18n.t(`ui.messagePart.title.${part().tool as "edit" | "write"}`)
                      : undefined)
                  }
                  error={error()}
                  defaultOpen={props.defaultOpen}
                  open={controlledOpen()}
                  onOpenChange={props.onToolOpenChange ? handleToolOpenChange : undefined}
                  // Signature shows the whole message after the tool name (FRAME 6.3).
                  subtitle={
                    taskSubtitle() ??
                    refused()?.subtitle ??
                    (vxs()
                      ? error()
                          .replace(/^Error:\s*/, "")
                          .trim()
                      : undefined)
                  }
                  href={taskHref()}
                  // A refused step says it in its title.
                  result={refused() ? undefined : errorResult(error())}
                />
              )
            }}
          </Match>
          <Match when={true}>
            <Dynamic
              component={render()}
              input={input()}
              tool={part().tool}
              sessionID={part().sessionID}
              metadata={partMetadata()}
              attachments={attachments()}
              // @ts-expect-error
              output={part().state.output}
              status={part().state.status}
              time={(part().state as { time?: { start?: number; end?: number } }).time}
              hideDetails={props.hideDetails}
              defaultOpen={props.defaultOpen}
              open={controlledOpen()}
              onOpenChange={props.onToolOpenChange ? handleToolOpenChange : undefined}
              deferContent={props.deferToolContent}
              virtualizeDiff={props.virtualizeDiff}
              onContentRendered={props.onContentRendered}
            />
            <Show when={taskBatchError()}>
              {(error) => (
                <ToolErrorCard
                  tool="task"
                  error={error()}
                  defaultOpen={props.defaultOpen}
                  open={controlledOpen()}
                  onOpenChange={props.onToolOpenChange ? handleToolOpenChange : undefined}
                  subtitle={
                    vxs()
                      ? error()
                          .replace(/^Error:\s*/, "")
                          .trim()
                      : undefined
                  }
                  result={errorResult(error())}
                />
              )}
            </Show>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}

export function MessageDivider(props: { label: string }) {
  return (
    <div data-component="compaction-part">
      <div data-slot="compaction-part-divider">
        <span data-slot="compaction-part-line" />
        <span data-slot="compaction-part-label" class="text-12-regular text-text-weak">
          {props.label}
        </span>
        <span data-slot="compaction-part-line" />
      </div>
    </div>
  )
}

PART_MAPPING["compaction"] = function CompactionPartDisplay() {
  const i18n = useI18n()
  const vxs = useSignatureAppearance()
  return <MessageDivider label={vxs() ? vxsCopy.compacted : i18n.t("ui.messagePart.compaction")} />
}

/**
 * The turn's copy button, details line and reply footer, drawn under its copy target. A Hands run card draws them
 * when every text of the turn is a note inside run cards (see `copyPartID`).
 */
export function ReplyActions(props: {
  message: MessageType
  part: TextPart
  turnDurationMs?: number
  useV2Actions?: boolean
}) {
  const data = useData()
  const i18n = useI18n()
  const vxs = useSignatureAppearance()
  const numfmt = createMemo(() => new Intl.NumberFormat(i18n.locale()))
  const interrupted = createMemo(
    () =>
      props.message.role === "assistant" && (props.message as AssistantMessage).error?.name === "MessageAbortedError",
  )

  const model = createMemo(() => {
    if (props.message.role !== "assistant") return ""
    const message = props.message as AssistantMessage
    const match = data.store.provider?.all?.get(message.providerID)
    return match?.models?.[message.modelID]?.name ?? message.modelID
  })

  const duration = createMemo(() => {
    if (props.message.role !== "assistant") return ""
    const message = props.message as AssistantMessage
    const completed = message.time.completed
    const ms =
      typeof props.turnDurationMs === "number"
        ? props.turnDurationMs
        : typeof completed === "number"
          ? completed - message.time.created
          : -1
    if (!(ms >= 0)) return ""
    const total = Math.round(ms / 1000)
    if (total < 60) return i18n.t("ui.message.duration.seconds", { count: numfmt().format(total) })
    const minutes = Math.floor(total / 60)
    const seconds = total % 60
    return i18n.t("ui.message.duration.minutesSeconds", {
      minutes: numfmt().format(minutes),
      seconds: numfmt().format(seconds),
    })
  })

  const meta = createMemo(() => {
    if (props.message.role !== "assistant") return ""
    const agent = (props.message as AssistantMessage).agent
    // The size Vector gave the request says why a run did or did not bring in subagents or the judge. A greeting's
    // reply already reads as the quick lane, so it carries no size.
    const size = (props.message as AssistantMessage).size
    const items = [
      agent ? agent[0]?.toUpperCase() + agent.slice(1) : "",
      size && size !== "chat" ? i18n.t(`ui.message.size.${size}`) : "",
      model(),
      duration(),
      interrupted() ? i18n.t("ui.message.interrupted") : "",
    ]
    return items.filter((x) => !!x).join(" \u00B7 ")
  })
  const brief = () =>
    [duration(), interrupted() ? i18n.t("ui.message.interrupted") : ""].filter((x) => !!x).join(" \u00B7 ")

  const streaming = createMemo(
    () => props.message.role === "assistant" && typeof (props.message as AssistantMessage).time.completed !== "number",
  )
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    const content = readPartText(data.store.part_text_accum_delta, props.part)
    if (!content) return
    if (await writeClipboard(content)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <>
      <div data-slot="text-part-copy-wrapper" data-interrupted={interrupted() ? "" : undefined}>
        <MessageActionButton
          icon={copied() ? "check" : "copy"}
          label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyResponse")}
          useV2={props.useV2Actions}
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleCopy}
          aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyResponse")}
        />
        {/* Signature: how long it took and whether it was stopped. Who answered, and with what, is in its tooltip. */}
        <Show when={vxs() ? brief() : meta()}>
          <span
            data-slot="text-part-meta"
            class="text-12-regular text-text-weak cursor-default"
            title={vxs() ? meta() : undefined}
          >
            {vxs() ? brief() : meta()}
          </span>
        </Show>
      </div>
      <Show when={props.message.role === "assistant" && !streaming()}>
        <For each={ReplyFooter.list()}>
          {(footer) => <Dynamic component={footer} message={props.message as AssistantMessage} />}
        </For>
      </Show>
    </>
  )
}

PART_MAPPING["text"] = function TextPartDisplay(props) {
  const data = useData()
  const part = () => props.part as TextPart
  const streaming = createMemo(
    () => props.message.role === "assistant" && typeof (props.message as AssistantMessage).time.completed !== "number",
  )
  const text = () => readPartText(data.store.part_text_accum_delta, part())
  // Citations of memory and document cards: solid chips for ids the model was given in this session up to this
  // answer, plain text marked unverified for any other. Most answers cite nothing and skip all of it.
  const citing = createMemo(() => props.message.role === "assistant" && !streaming() && cites(text()))
  const given = createMemo(() => {
    if (!citing()) return new Set<string>()
    // The session up to this answer, and always the request it answers.
    const messages = data.store.message?.[props.message.sessionID] ?? []
    const at = messages.findIndex((message) => message.id === props.message.id)
    const parent = (props.message as AssistantMessage).parentID
    return delivered(
      [
        ...(at === -1 ? messages : messages.slice(0, at + 1)),
        ...messages.filter((message) => message.id === parent),
      ].flatMap((message) => data.store.part?.[message.id] ?? []),
    )
  })
  const [cards] = createResource(
    () => {
      if (!citing() || !data.knowledge) return false
      const ids = [
        ...new Set(
          segments(text(), given()).flatMap((segment) =>
            segment.type === "citation" && segment.verified ? [segment.id] : [],
          ),
        ),
      ]
      return ids.length > 0 ? ids.join(",") : false
    },
    (ids) =>
      data.knowledge!(ids.split(","))
        .then((found) => new Map(found.map((card) => [card.id, card] as const)))
        .catch(() => new Map<string, KnowledgeCard>()),
  )
  const decorate = (root: HTMLDivElement) => {
    if (!citing()) return
    const resolved = cards.latest
    decorateCitations(root, given(), (id) => chipTitle(id, resolved?.get(id)))
  }
  const isLastTextPart = createMemo(() => {
    const last = (data.store.part?.[props.message.id] ?? [])
      .filter((item): item is TextPart => item?.type === "text" && !!item.text?.trim())
      .at(-1)
    return last?.id === part().id
  })
  const showCopy = createMemo(() => {
    if (props.message.role !== "assistant") return isLastTextPart()
    if (props.showAssistantCopyPartID === null) return false
    if (typeof props.showAssistantCopyPartID === "string") return props.showAssistantCopyPartID === part().id
    return isLastTextPart()
  })

  return (
    <Show when={text()}>
      <div data-component="text-part" data-timeline-part-id={part().id}>
        <div data-slot="text-part-body">
          <Show
            when={streaming()}
            fallback={<Markdown text={text()} cacheKey={part().id} streaming={false} decorate={decorate} />}
          >
            <PacedMarkdown text={text()} cacheKey={part().id} streaming={streaming()} />
          </Show>
        </div>
        <Show when={showCopy()}>
          <ReplyActions
            message={props.message}
            part={part()}
            turnDurationMs={props.turnDurationMs}
            useV2Actions={props.useV2Actions}
          />
        </Show>
      </div>
    </Show>
  )
}

PART_MAPPING["reasoning"] = function ReasoningPartDisplay(props) {
  const data = useData()
  const part = () => props.part as ReasoningPart
  const streaming = createMemo(
    () => props.message.role === "assistant" && typeof (props.message as AssistantMessage).time.completed !== "number",
  )
  const text = () => readPartText(data.store.part_text_accum_delta, part())

  return (
    <Show when={text()}>
      <div data-component="reasoning-part" data-timeline-part-id={part().id}>
        <Show when={streaming()} fallback={<Markdown text={text()} cacheKey={part().id} streaming={false} />}>
          <PacedMarkdown text={text()} cacheKey={part().id} streaming={streaming()} />
        </Show>
      </div>
    </Show>
  )
}

// Surfaces that render a lone computer call (not through a run group) show its Vector-built label.
ToolRegistry.register({
  name: Hands.ID,
  render(props) {
    const info = createMemo(() => getToolInfo(Hands.ID, props.input, props.metadata))
    return (
      <BasicTool
        icon="hands"
        status={props.status}
        trigger={{ title: info().title, subtitle: info().subtitle }}
        hideDetails
      />
    )
  },
})

ToolRegistry.register({
  name: "read",
  render(props) {
    const data = useData()
    const i18n = useI18n()
    const args: string[] = []
    if (props.input.offset) args.push("offset=" + props.input.offset)
    if (props.input.limit) args.push("limit=" + props.input.limit)
    const loaded = createMemo(() => {
      if (props.status !== "completed") return []
      const value = props.metadata.loaded
      if (!value || !Array.isArray(value)) return []
      return value.filter((p): p is string => typeof p === "string")
    })
    return (
      <>
        <BasicTool
          {...props}
          icon="glasses"
          trigger={{
            title: i18n.t("ui.tool.read"),
            subtitle: props.input.filePath ? getFilename(props.input.filePath) : "",
            args,
          }}
        />
        <For each={loaded()}>
          {(filepath) => (
            <div data-component="tool-loaded-file">
              <Icon name="enter" size="small" />
              <span>
                {i18n.t("ui.tool.loaded")} {relativizeProjectPath(filepath, data.directory)}
              </span>
            </div>
          )}
        </For>
      </>
    )
  },
})

ToolRegistry.register({
  name: "list",
  render(props) {
    const i18n = useI18n()
    return (
      <BasicTool
        {...props}
        still={!props.output}
        icon="bullet-list"
        trigger={{ title: i18n.t("ui.tool.list"), subtitle: getDirectory(props.input.path || "/") }}
      >
        <Show when={props.output}>
          <div
            data-component="tool-output"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <Markdown text={props.output!} />
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "glob",
  render(props) {
    const i18n = useI18n()
    return (
      <BasicTool
        {...props}
        still={!props.output}
        icon="magnifying-glass-menu"
        trigger={{
          title: i18n.t("ui.tool.glob"),
          subtitle: getDirectory(props.input.path || "/"),
          args: props.input.pattern ? ["pattern=" + props.input.pattern] : [],
        }}
      >
        <Show when={props.output}>
          <div
            data-component="tool-output"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <Markdown text={props.output!} />
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "grep",
  render(props) {
    const i18n = useI18n()
    const args: string[] = []
    if (props.input.pattern) args.push("pattern=" + props.input.pattern)
    if (props.input.include) args.push("include=" + props.input.include)
    return (
      <BasicTool
        {...props}
        still={!props.output}
        icon="magnifying-glass-menu"
        trigger={{
          title: i18n.t("ui.tool.grep"),
          subtitle: getDirectory(props.input.path || "/"),
          args,
        }}
      >
        <Show when={props.output}>
          <div
            data-component="tool-output"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <Markdown text={props.output!} />
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "webfetch",
  render(props) {
    const i18n = useI18n()
    const pending = createMemo(() => props.status === "pending" || props.status === "running")
    const url = createMemo(() => {
      const value = props.input.url
      if (typeof value !== "string") return ""
      return value
    })
    return (
      <BasicTool
        {...props}
        hideDetails
        icon="window-cursor"
        trigger={
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <span data-slot="basic-tool-tool-title">
                <TextShimmer text={i18n.t("ui.tool.webfetch")} active={pending()} />
              </span>
              <Show when={!pending() && url()}>
                <a
                  data-slot="basic-tool-tool-subtitle"
                  class="clickable subagent-link"
                  href={url()}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                >
                  {url()}
                </a>
              </Show>
            </div>
            <Show when={!pending() && url()}>
              <div data-component="tool-action">
                <Icon name="square-arrow-top-right" size="small" />
              </div>
            </Show>
          </div>
        }
      />
    )
  },
})

// Sessions from earlier versions may hold web search calls; the tool itself is gone.
ToolRegistry.register({
  name: "websearch",
  render(props) {
    const i18n = useI18n()
    const query = createMemo(() => {
      const value = props.input.query
      if (typeof value !== "string") return ""
      return value
    })

    return (
      <BasicTool
        {...props}
        still={!props.output}
        icon="window-cursor"
        trigger={{
          title: i18n.t("ui.tool.websearch"),
          subtitle: query(),
          subtitleClass: "web-results-query",
        }}
      >
        <WebResults output={props.output} />
      </BasicTool>
    )
  },
})

// Deep research's tools (section 5.4 of the build plan), each a one-line row beside webfetch: what the call did, and
// on opening it, what it found. The app's plan card, Sources tab and report card show the rest. What pages wrote
// reaches these rows only as titles, addresses and snippets, and is shown as plain text, never as Markdown.

// The results page a search read, by its engine.
const RESEARCH_SEARCH: Record<string, string> = {
  google: "Google",
  duckduckgo: "DuckDuckGo",
}

const RESEARCH_REFUSED: Record<string, string> = {
  outbound: "refused: it would send private text",
  provenance: "refused: address not from a search, a page link or your message",
  budget: "budget used",
  scope: "outside this research's scope",
  none: "no web search for this run",
  desktop: "needs the desktop app's browser",
  local: "Vector Local's Web access",
  offline: "Web access is None",
}

// What became of a research_plan call, in a few words.
function researchPlanState(status: string | undefined, metadata: Record<string, any>) {
  if (status === "running" || status === "pending") return "waiting for you"
  const depth = metadata.plan?.depth === "deep" ? "deep" : "focused"
  if (metadata.answer === "start" || metadata.answer === "start-deep") return `approved, ${depth}`
  if (metadata.answer === "automatic") return `approved within the request, ${depth}`
  if (metadata.answer === "status") return "progress noted"
  if (metadata.answer === "cancel") return "cancelled"
  if (metadata.answer === "steer") return "not started: you replied"
  return undefined
}

function webAddress(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined
  const url = new URL(value)
  return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined
}

function hostOf(value: unknown) {
  const url = webAddress(value)
  return url ? new URL(url).host : undefined
}

ToolRegistry.register({
  name: "research_plan",
  render(props) {
    const plan = createMemo(
      () =>
        (props.metadata.plan ?? props.input) as {
          question?: string
          subquestions?: string[]
          scope?: string
          depth?: string
        },
    )
    const state = createMemo(() => researchPlanState(props.status, props.metadata))
    return (
      <BasicTool
        {...props}
        still={!plan().subquestions?.length}
        icon="checklist"
        trigger={{
          title: "Research plan",
          subtitle: typeof plan().question === "string" ? plan().question : "",
          args: state() ? [state()!] : [],
        }}
      >
        <Show when={Array.isArray(plan().subquestions) && plan().subquestions!.length > 0}>
          <div data-component="tool-output" data-scrollable tabIndex={0} role="region" aria-label="Research plan">
            <ol>
              <For each={plan().subquestions}>{(item) => <li>{String(item)}</li>}</For>
            </ol>
            <Show when={typeof props.metadata.estimate === "string"}>
              <p>{props.metadata.estimate}</p>
            </Show>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "research_search",
  render(props) {
    const results = createMemo(() =>
      (Array.isArray(props.metadata.results) ? props.metadata.results : []).flatMap((item: any) => {
        const url = webAddress(item?.url)
        return url ? [{ url, title: typeof item.title === "string" && item.title ? item.title : url }] : []
      }),
    )
    const state = createMemo(() => {
      if (props.status !== "completed") return undefined
      if (typeof props.metadata.refused === "string") return RESEARCH_REFUSED[props.metadata.refused] ?? "refused"
      if (props.metadata.unavailable === true) return "search unavailable right now"
      return `${results().length} result${results().length === 1 ? "" : "s"}`
    })
    return (
      <BasicTool
        {...props}
        still={results().length === 0}
        icon="magnifying-glass"
        trigger={{
          title: `Search${RESEARCH_SEARCH[props.metadata.engine] ? ` · ${RESEARCH_SEARCH[props.metadata.engine]}` : ""}`,
          subtitle: typeof props.input.query === "string" ? props.input.query : "",
          args: state() ? [state()!] : [],
        }}
      >
        <Show when={results().length > 0}>
          <div data-component="web-results">
            <div data-slot="web-results-links">
              <For each={results()}>
                {(item) => (
                  <a
                    data-slot="web-results-link"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={item.url}
                    onClick={(event) => event.stopPropagation()}
                  >
                    {item.title}
                  </a>
                )}
              </For>
            </div>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "research_read",
  render(props) {
    const address = createMemo(() => webAddress(props.metadata.url ?? props.input.url))
    const state = createMemo(() => {
      if (props.status === "running" || props.status === "pending") return "reading"
      if (typeof props.metadata.refused === "string") return RESEARCH_REFUSED[props.metadata.refused] ?? "refused"
      if (props.metadata.status === "robots") return "blocked by robots.txt"
      if (props.metadata.status === "needs-render") return "needs the desktop browser"
      if (props.metadata.status === "paywalled") return "paywalled (excerpt only)"
      return typeof props.metadata.status === "string" ? props.metadata.status : undefined
    })
    return (
      <BasicTool
        {...props}
        hideDetails
        icon="glasses"
        trigger={{
          title: `Read${typeof props.metadata.source === "string" ? ` ${props.metadata.source}` : ""}`,
          subtitle:
            hostOf(address()) ?? (typeof props.input.source === "string" ? props.input.source : (address() ?? "")),
          args: state() ? [state()!] : [],
        }}
      />
    )
  },
})

ToolRegistry.register({
  name: "research_note",
  render(props) {
    const state = createMemo(() => {
      if (props.status !== "completed") return undefined
      if (props.metadata.refused) return "not saved"
      return props.metadata.support === false ? "paraphrase" : undefined
    })
    return (
      <BasicTool
        {...props}
        hideDetails
        icon="comment"
        trigger={{
          title: `Note${typeof props.metadata.note === "string" ? ` ${props.metadata.note}` : ""}`,
          subtitle: typeof props.input.claim === "string" ? props.input.claim : "",
          args: [
            ...(typeof props.input.source === "string" ? [String(props.input.source).toUpperCase()] : []),
            ...(state() ? [state()!] : []),
          ],
        }}
      />
    )
  },
})

ToolRegistry.register({
  name: "research_report",
  render(props) {
    const state = createMemo(() => {
      if (props.status !== "completed") return undefined
      if (props.metadata.refused) return "not saved"
      return typeof props.metadata.version === "number" ? `version ${props.metadata.version}` : undefined
    })
    return (
      <BasicTool
        {...props}
        still={!props.output}
        icon="bullet-list"
        trigger={{
          title: "Research report",
          subtitle: typeof props.input.title === "string" ? props.input.title : "",
          args: state() ? [state()!] : [],
        }}
      >
        <Show when={props.output}>
          <div data-component="tool-output" data-scrollable tabIndex={0} role="region" aria-label="Research report">
            <p style={{ "white-space": "pre-wrap" }}>{props.output}</p>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "research_browser",
  render(props) {
    const address = createMemo(() => webAddress(props.metadata.url ?? props.input.url))
    return (
      <BasicTool
        {...props}
        hideDetails
        icon="window-cursor"
        trigger={{
          title: `Research browser${typeof props.input.action === "string" ? ` · ${props.input.action}` : ""}`,
          subtitle: hostOf(address()) ?? "",
          args: [
            ...(typeof props.metadata.source === "string" ? [props.metadata.source] : []),
            ...(typeof props.metadata.refused === "string"
              ? [RESEARCH_REFUSED[props.metadata.refused] ?? "refused"]
              : []),
          ],
        }}
      />
    )
  },
})

ToolRegistry.register({
  name: "task",
  render(props) {
    const entries = createMemo(() => taskBatchEntries(props.input, props.metadata))
    return (
      <Show when={entries()} fallback={<TaskItem {...props} />}>
        {(items) => (
          <div data-component="task-batch">
            <For each={items().map((item) => item.index)}>
              {(index) => {
                const item = createMemo(() => items().find((item) => item.index === index))
                return (
                  <TaskItem
                    {...props}
                    indexed
                    input={item()?.input ?? {}}
                    metadata={item()?.metadata ?? {}}
                    status={taskItemState(item()?.metadata.status, props.status)}
                  />
                )
              }}
            </For>
          </div>
        )}
      </Show>
    )
  },
})

function TaskItem(props: ToolProps & { indexed?: boolean }) {
  const data = useData()
  const i18n = useI18n()
  const location = useLocation()
  const childSessionId = createMemo(() => {
    const value = props.metadata.sessionId
    if (typeof value === "string" && value) return value
    if (props.indexed) return
    return taskSession(props.input, location.pathname, data.store.session, data.store.agent)
  })
  const agent = createMemo(() => taskAgent(props.input.subagent_type, data.store.agent))
  // A built-in subagent shows its own name and a short summary of what it
  // does. A user-defined agent has no identity and renders exactly as before.
  const identity = createMemo(() =>
    typeof props.input.subagent_type === "string" ? subagentIdentity(props.input.subagent_type) : undefined,
  )
  const title = createMemo(() => agent().name ?? i18n.t("ui.tool.agent.default"))
  const tone = createMemo(() => agent().color)
  const subtitle = createMemo(() => {
    const value =
      typeof props.input.description === "string" && props.input.description
        ? props.input.description
        : props.indexed && typeof props.metadata.title === "string"
          ? props.metadata.title
          : childSessionId()
    if (!value) return value
    if (props.metadata.background === true) return `${value} (background)`
    return value
  })
  const running = createMemo(() =>
    props.indexed ? props.status === "running" : props.status === "pending" || props.status === "running",
  )
  const stateLabel = createMemo(() => (props.indexed ? taskItemLabel(props.metadata.status, props.status) : undefined))
  // An isolated child's worktree (5.I.4): "3 files changed · branch" while its changes wait for review, or its state.
  const worktree = createMemo(() => worktreeChip(props.metadata.isolation))

  const href = createMemo(() => sessionLink(childSessionId(), location.pathname, data.sessionHref))
  const clickable = createMemo(() => !!(childSessionId() && (data.navigateToSession || href())))

  const open = () => {
    const id = childSessionId()
    if (!id) return
    if (data.navigateToSession) {
      data.navigateToSession(id)
      return
    }
    const value = href()
    if (value) window.location.assign(value)
  }

  const navigate = (event: MouseEvent) => {
    if (!data.navigateToSession) return
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    open()
  }
  const navigateKey = (event: KeyboardEvent) => {
    if (!clickable() || href()) return
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    open()
  }

  const trigger = () => (
    <div data-component="task-tool-card">
      <div data-slot="basic-tool-tool-info-structured">
        <div data-slot="basic-tool-tool-info-main">
          <Show when={running()}>
            <span data-component="task-tool-spinner" style={{ color: tone() ?? "var(--icon-interactive-base)" }}>
              <Spinner />
            </span>
          </Show>
          <Show when={identity()}>
            <SubagentAvatar id={identity()!.id} size={15} />
          </Show>
          <span data-component="task-tool-title" style={{ color: tone() ?? "var(--text-strong)" }}>
            {identity()?.name ?? title()}
          </span>
          <Show when={identity()}>
            <span data-component="task-tool-agent">{identity()!.summary}</span>
          </Show>
          <Show when={subtitle()}>
            <span data-slot="basic-tool-tool-subtitle">{subtitle()}</span>
          </Show>
          <Show when={stateLabel()}>
            <span data-slot="task-tool-state">{stateLabel()}</span>
          </Show>
          <Show when={worktree()}>
            {(label) => (
              <span data-slot="basic-tool-tool-arg" data-component="task-tool-worktree">
                {label()}
              </span>
            )}
          </Show>
          <Show when={props.indexed && typeof props.metadata.error === "string" && props.metadata.error}>
            {(error) => <span data-slot="task-tool-error">{error()}</span>}
          </Show>
        </div>
      </div>
      <Show when={clickable()}>
        <div data-component="task-tool-action">
          <Icon name="square-arrow-top-right" size="small" />
        </div>
      </Show>
    </div>
  )

  return (
    <BasicTool
      icon="task"
      status={props.status}
      trigger={trigger()}
      hideDetails
      triggerAsLink
      triggerHref={href()}
      clickable={clickable()}
      onTriggerClick={navigate}
      onTriggerKeyDown={navigateKey}
    />
  )
}

ToolRegistry.register({
  name: "workflow",
  render: WorkflowPart,
})

ToolRegistry.register({
  name: "bash",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const sawPending = pending()
    const vxs = useSignatureAppearance()
    const [now, setNow] = createSignal(Date.now())
    createEffect(() => {
      if (!vxs() || !pending()) return
      const timer = setInterval(() => setNow(Date.now()), 1000)
      onCleanup(() => clearInterval(timer))
    })
    const result = createMemo(() => {
      if (!vxs()) return undefined
      const start = props.time?.start
      if (pending()) return typeof start === "number" ? vxsDuration(now() - start) : undefined
      const end = props.time?.end
      return vxsShellResult({
        metadata: props.metadata,
        status: props.status,
        ms: typeof start === "number" && typeof end === "number" ? end - start : undefined,
      })
    })
    const written = createMemo(() => stripAnsi(props.output || props.metadata.output || "").replace(/\r\n?/g, "\n"))
    const command = () => `$ ${props.input.command ?? props.metadata.command ?? ""}`
    const text = createMemo(() => `${command()}${written() ? "\n\n" + written() : ""}`)
    const [copied, setCopied] = createSignal(false)

    const handleCopy = async () => {
      const content = text()
      if (!content) return
      if (await writeClipboard(content)) {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    }

    return (
      <BasicTool
        {...props}
        icon="console"
        live
        still={pending() && !written()}
        result={result()}
        trigger={(open) => (
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <span data-slot="basic-tool-tool-title">
                <TextShimmer text={i18n.t("ui.tool.shell")} active={pending() && !vxs()} />
              </span>
              <Show when={(vxs() || (!pending() && !open())) && props.input.command}>
                <ShellSubmessage text={props.input.command} animate={sawPending && !vxs()} />
              </Show>
            </div>
          </div>
        )}
      >
        <div data-component="bash-output">
          <div data-slot="bash-copy">
            <TooltipV2 value={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copy")} placement="top">
              <IconButtonV2
                icon={<IconV2 name={copied() ? "check" : "outline-copy"} size="small" />}
                size="normal"
                variant="ghost-muted"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleCopy}
                aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copy")}
              />
            </TooltipV2>
          </div>
          <div
            data-slot="bash-scroll"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <pre data-slot="bash-pre">
              <code>
                <Show when={vxs()} fallback={text()}>
                  <span data-slot="bash-command">{command()}</span>
                  {written() ? `\n${written()}` : ""}
                </Show>
              </code>
            </pre>
          </div>
        </div>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "edit",
  render(props) {
    const i18n = useI18n()
    const vxs = useSignatureAppearance()
    const fileComponent = useFileComponent()
    const diagnostics = createMemo(() => getDiagnostics(props.metadata.diagnostics, props.input.filePath))
    const path = createMemo(() => props.metadata?.filediff?.file || props.input.filePath || "")
    const filename = () => getFilename(props.input.filePath ?? "")
    const pending = () => props.status === "pending" || props.status === "running"
    const diffSource = createMemo(
      () => {
        const filediff = props.metadata?.filediff
        if (!filediff) return
        return {
          file: filediff.file || props.input.filePath || "",
          patch: typeof filediff.patch === "string" ? filediff.patch : undefined,
          before: typeof filediff.before === "string" ? filediff.before : undefined,
          after: typeof filediff.after === "string" ? filediff.after : undefined,
        }
      },
      undefined,
      {
        equals: (a, b) =>
          a?.file === b?.file && a?.patch === b?.patch && a?.before === b?.before && a?.after === b?.after,
      },
    )

    const fileCompProps = createMemo(() => {
      try {
        const source = diffSource()
        if (source) {
          const fileDiff = resolveFileDiff(source)
          if (fileDiff) return { fileDiff, hunkSeparators: fileDiff.isPartial ? "simple" : "line-info-basic" }
        }
      } catch {}

      return {
        before: {
          name: props.metadata?.filediff?.file || props.input.filePath,
          contents: props.metadata?.filediff?.before || props.input.oldString || "",
        },
        after: {
          name: props.metadata?.filediff?.file || props.input.filePath,
          contents: props.metadata?.filediff?.after || props.input.newString || "",
        },
      }
    })

    return (
      <div data-component="edit-tool">
        <BasicTool
          {...props}
          result={vxs() && pending() ? vxsCopy.editing : undefined}
          icon="code-lines"
          defer={props.deferContent !== false}
          trigger={
            vxs() ? (
              { title: i18n.t("ui.messagePart.title.edit"), subtitle: filename() }
            ) : (
              <div data-component="edit-trigger">
                <div data-slot="message-part-title-area">
                  <div data-slot="message-part-title">
                    <span data-slot="message-part-title-text">
                      <TextShimmer text={i18n.t("ui.messagePart.title.edit")} active={pending()} />
                    </span>
                    <Show when={!pending()}>
                      <span data-slot="message-part-title-filename">{filename()}</span>
                    </Show>
                  </div>
                  <Show when={!pending() && props.input.filePath?.includes("/")}>
                    <div data-slot="message-part-path">
                      <span data-slot="message-part-directory">{getDirectory(props.input.filePath!)}</span>
                    </div>
                  </Show>
                </div>
                <div data-slot="message-part-actions">
                  <Show when={!pending() && props.metadata.filediff}>
                    <DiffChanges changes={props.metadata.filediff} />
                  </Show>
                </div>
              </div>
            )
          }
        >
          <Show when={path()}>
            <ToolFileAccordion
              path={path()}
              actions={
                <Show when={!pending() && props.metadata.filediff}>
                  <DiffChanges changes={props.metadata.filediff!} />
                </Show>
              }
            >
              <div data-component="edit-content">
                <Dynamic
                  component={fileComponent}
                  mode="diff"
                  virtualize={props.virtualizeDiff}
                  onRendered={props.onContentRendered}
                  {...fileCompProps()}
                />
              </div>
            </ToolFileAccordion>
          </Show>
          <DiagnosticsDisplay diagnostics={diagnostics()} />
        </BasicTool>
      </div>
    )
  },
})

ToolRegistry.register({
  name: "write",
  render(props) {
    const i18n = useI18n()
    const vxs = useSignatureAppearance()
    const fileComponent = useFileComponent()
    const diagnostics = createMemo(() => getDiagnostics(props.metadata.diagnostics, props.input.filePath))
    const path = createMemo(() => props.input.filePath || "")
    const filename = () => getFilename(props.input.filePath ?? "")
    const pending = () => props.status === "pending" || props.status === "running"
    return (
      <div data-component="write-tool">
        <BasicTool
          {...props}
          result={vxs() && pending() ? vxsCopy.writing : undefined}
          icon="code-lines"
          defer={props.deferContent !== false}
          trigger={
            vxs() ? (
              { title: i18n.t("ui.messagePart.title.write"), subtitle: filename() }
            ) : (
              <div data-component="write-trigger">
                <div data-slot="message-part-title-area">
                  <div data-slot="message-part-title">
                    <span data-slot="message-part-title-text">
                      <TextShimmer text={i18n.t("ui.messagePart.title.write")} active={pending()} />
                    </span>
                    <Show when={!pending()}>
                      <span data-slot="message-part-title-filename">{filename()}</span>
                    </Show>
                  </div>
                  <Show when={!pending() && props.input.filePath?.includes("/")}>
                    <div data-slot="message-part-path">
                      <span data-slot="message-part-directory">{getDirectory(props.input.filePath!)}</span>
                    </div>
                  </Show>
                </div>
                <div data-slot="message-part-actions">{/* <DiffChanges diff={diff} /> */}</div>
              </div>
            )
          }
        >
          <Show when={props.input.content && path()}>
            <ToolFileAccordion path={path()}>
              <div data-component="write-content">
                <Dynamic
                  component={fileComponent}
                  mode="text"
                  file={{
                    name: props.input.filePath,
                    contents: props.input.content,
                    cacheKey: checksum(props.input.content),
                  }}
                  overflow="scroll"
                  onRendered={props.onContentRendered}
                />
              </div>
            </ToolFileAccordion>
          </Show>
          <DiagnosticsDisplay diagnostics={diagnostics()} />
        </BasicTool>
      </div>
    )
  },
})

ToolRegistry.register({
  name: "apply_patch",
  render(props) {
    const i18n = useI18n()
    const vxs = useSignatureAppearance()
    const fileComponent = useFileComponent()
    const files = createMemo(() => patchFiles(props.metadata.files))
    const pending = createMemo(() => props.status === "pending" || props.status === "running")
    const single = createMemo(() => {
      const list = files()
      if (list.length !== 1) return
      return list[0]
    })
    const [expanded, setExpanded] = createSignal<string[]>([])
    let seeded = false

    createEffect(() => {
      const list = files()
      if (list.length === 0) return
      if (seeded) return
      seeded = true
      setExpanded(list.filter((f) => f.type !== "delete").map((f) => f.filePath))
    })

    const subtitle = createMemo(() => {
      const count = files().length
      if (count === 0) return ""
      return `${count} ${i18n.t(count > 1 ? "ui.common.file.other" : "ui.common.file.one")}`
    })

    return (
      <Show
        when={single()}
        fallback={
          <div data-component="apply-patch-tool">
            <BasicTool
              {...props}
              icon="code-lines"
              result={vxs() && pending() ? vxsCopy.editing : undefined}
              defer={props.deferContent !== false}
              trigger={{
                title: i18n.t("ui.tool.patch"),
                subtitle: subtitle(),
              }}
            >
              <Show when={files().length > 0}>
                <Accordion
                  multiple
                  data-scope="apply-patch"
                  style={{ "--sticky-accordion-offset": "calc(32px + var(--tool-content-gap))" }}
                  value={expanded()}
                  onChange={(value) => setExpanded(Array.isArray(value) ? value : value ? [value] : [])}
                >
                  <For each={files()}>
                    {(file) => {
                      const active = createMemo(() => expanded().includes(file.filePath))
                      const [visible, setVisible] = createSignal(false)

                      createEffect(() => {
                        if (!active()) {
                          setVisible(false)
                          return
                        }

                        requestAnimationFrame(() => {
                          if (!active()) return
                          setVisible(true)
                        })
                      })

                      return (
                        <Accordion.Item value={file.filePath} data-type={file.type}>
                          <StickyAccordionHeader>
                            <Accordion.Trigger>
                              <div data-slot="apply-patch-trigger-content">
                                <div data-slot="apply-patch-file-info">
                                  <FileIcon node={{ path: file.relativePath, type: "file" }} />
                                  <div data-slot="apply-patch-file-name-container">
                                    <Show when={file.relativePath.includes("/")}>
                                      <span data-slot="apply-patch-directory">{`\u202A${getDirectory(file.relativePath)}\u202C`}</span>
                                    </Show>
                                    <span data-slot="apply-patch-filename">{getFilename(file.relativePath)}</span>
                                  </div>
                                </div>
                                <div data-slot="apply-patch-trigger-actions">
                                  <Switch>
                                    <Match when={file.type === "add"}>
                                      <span data-slot="apply-patch-change" data-type="added">
                                        {i18n.t("ui.patch.action.created")}
                                      </span>
                                    </Match>
                                    <Match when={file.type === "delete"}>
                                      <span data-slot="apply-patch-change" data-type="removed">
                                        {i18n.t("ui.patch.action.deleted")}
                                      </span>
                                    </Match>
                                    <Match when={file.type === "move"}>
                                      <span data-slot="apply-patch-change" data-type="modified">
                                        {i18n.t("ui.patch.action.moved")}
                                      </span>
                                    </Match>
                                    <Match when={true}>
                                      <DiffChanges changes={{ additions: file.additions, deletions: file.deletions }} />
                                    </Match>
                                  </Switch>
                                  <Icon name="chevron-grabber-vertical" size="small" />
                                </div>
                              </div>
                            </Accordion.Trigger>
                          </StickyAccordionHeader>
                          <Accordion.Content>
                            <Show when={props.deferContent === false || visible()}>
                              <div data-component="apply-patch-file-diff">
                                <Dynamic
                                  component={fileComponent}
                                  mode="diff"
                                  virtualize={props.virtualizeDiff}
                                  fileDiff={file.view.fileDiff}
                                  hunkSeparators={file.view.fileDiff.isPartial ? "simple" : "line-info-basic"}
                                  onRendered={props.onContentRendered}
                                />
                              </div>
                            </Show>
                          </Accordion.Content>
                        </Accordion.Item>
                      )
                    }}
                  </For>
                </Accordion>
              </Show>
            </BasicTool>
          </div>
        }
      >
        <div data-component="apply-patch-tool">
          <BasicTool
            {...props}
            icon="code-lines"
            defer={props.deferContent !== false}
            trigger={
              <div data-component="edit-trigger">
                <div data-slot="message-part-title-area">
                  <div data-slot="message-part-title">
                    <span data-slot="message-part-title-text">
                      <TextShimmer text={i18n.t("ui.tool.patch")} active={pending()} />
                    </span>
                    <Show when={!pending()}>
                      <span data-slot="message-part-title-filename">{getFilename(single()!.relativePath)}</span>
                    </Show>
                  </div>
                  <Show when={!pending() && single()!.relativePath.includes("/")}>
                    <div data-slot="message-part-path">
                      <span data-slot="message-part-directory">{getDirectory(single()!.relativePath)}</span>
                    </div>
                  </Show>
                </div>
                <div data-slot="message-part-actions">
                  <Show when={!pending()}>
                    <DiffChanges changes={{ additions: single()!.additions, deletions: single()!.deletions }} />
                  </Show>
                </div>
              </div>
            }
          >
            <ToolFileAccordion
              path={single()!.relativePath}
              actions={
                <Switch>
                  <Match when={single()!.type === "add"}>
                    <span data-slot="apply-patch-change" data-type="added">
                      {i18n.t("ui.patch.action.created")}
                    </span>
                  </Match>
                  <Match when={single()!.type === "delete"}>
                    <span data-slot="apply-patch-change" data-type="removed">
                      {i18n.t("ui.patch.action.deleted")}
                    </span>
                  </Match>
                  <Match when={single()!.type === "move"}>
                    <span data-slot="apply-patch-change" data-type="modified">
                      {i18n.t("ui.patch.action.moved")}
                    </span>
                  </Match>
                  <Match when={true}>
                    <DiffChanges changes={{ additions: single()!.additions, deletions: single()!.deletions }} />
                  </Match>
                </Switch>
              }
            >
              <div data-component="apply-patch-file-diff">
                <Dynamic
                  component={fileComponent}
                  mode="diff"
                  virtualize={props.virtualizeDiff}
                  fileDiff={single()!.view.fileDiff}
                  onRendered={props.onContentRendered}
                />
              </div>
            </ToolFileAccordion>
          </BasicTool>
        </div>
      </Show>
    )
  },
})

ToolRegistry.register({
  name: "todowrite",
  render(props) {
    const i18n = useI18n()
    const todos = createMemo(() => {
      const meta = props.metadata?.todos
      if (Array.isArray(meta)) return meta

      const input = props.input.todos
      if (Array.isArray(input)) return input

      return []
    })

    const subtitle = createMemo(() => {
      const list = todos()
      if (list.length === 0) return ""
      return `${list.filter((t: Todo) => t.status === "completed").length}/${list.length}`
    })

    return (
      <BasicTool
        {...props}
        still={todos().length === 0}
        defaultOpen
        icon="checklist"
        trigger={{
          title: i18n.t("ui.tool.todos"),
          subtitle: subtitle(),
        }}
      >
        <Show when={todos().length}>
          <div data-component="todos">
            <For each={todos()}>
              {(todo: Todo) => (
                <Checkbox readOnly checked={todo.status === "completed"}>
                  <span
                    data-slot="message-part-todo-content"
                    data-completed={todo.status === "completed" ? "completed" : undefined}
                  >
                    {todo.content}
                  </span>
                </Checkbox>
              )}
            </For>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "question",
  render(props) {
    const i18n = useI18n()
    const questions = createMemo(() => (props.input.questions ?? []) as QuestionInfo[])
    const answers = createMemo(() => (props.metadata.answers ?? []) as QuestionAnswer[])
    const completed = createMemo(() => answers().length > 0)
    const vxs = useSignatureAppearance()

    const subtitle = createMemo(() => {
      const count = questions().length
      if (count === 0) return ""
      if (completed()) return i18n.t("ui.question.subtitle.answered", { count })
      return `${count} ${i18n.t(count > 1 ? "ui.common.question.other" : "ui.common.question.one")}`
    })

    return (
      <BasicTool
        {...props}
        still={!completed()}
        // The board shows one line; the answers are behind it.
        defaultOpen={completed() && !vxs()}
        answered={completed()}
        icon="bubble-5"
        trigger={{
          title: i18n.t("ui.tool.questions"),
          subtitle: subtitle(),
        }}
      >
        <Show when={completed()}>
          <div data-component="question-answers">
            <For each={questions()}>
              {(q, i) => {
                const answer = () => answers()[i()] ?? []
                return (
                  <div data-slot="question-answer-item">
                    <div data-slot="question-text">{q.question}</div>
                    <div data-slot="answer-text">{answer().join(", ") || i18n.t("ui.question.answer.none")}</div>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "skill",
  render(props) {
    const i18n = useI18n()
    const title = createMemo(() => props.input.name || i18n.t("ui.tool.skill"))
    const running = createMemo(() => props.status === "pending" || props.status === "running")

    const titleContent = () => <TextShimmer text={title()} active={running()} />

    const trigger = () => (
      <div data-slot="basic-tool-tool-info-structured">
        <div data-slot="basic-tool-tool-info-main">
          <span data-slot="basic-tool-tool-title" class="capitalize agent-title">
            {titleContent()}
          </span>
        </div>
      </div>
    )

    return <BasicTool icon="brain" status={props.status} trigger={trigger()} hideDetails />
  },
})

// What the agent learned on its own shows as one line with Undo, so the user sees it go into use and can take it back
// where they are. Every other memory call (a search, a write held for review) shows as any tool call does.
ToolRegistry.register({
  name: "memory",
  render(props) {
    const learned = createMemo(() => (props.status === "completed" ? memoryLearned(props.metadata) : undefined))
    return (
      <Show when={learned()} fallback={<GenericTool {...props} />}>
        {(item) => (
          <MemoryLearned
            id={item().id}
            text={item().text}
            private={item().private}
            document={item().document}
            repository={item().repository}
          />
        )}
      </Show>
    )
  },
})

function MemoryLearned(props: {
  id: string
  text?: string
  private?: boolean
  document?: boolean
  repository?: boolean
}) {
  const data = useData()
  const i18n = useI18n()
  const [state, setState] = createSignal<"learned" | "undoing" | "undone" | "failed">("learned")
  const undo = async () => {
    if (!data.undoMemory || state() === "undoing" || state() === "undone") return
    setState("undoing")
    setState((await data.undoMemory(props.id)) ? "undone" : "failed")
  }
  return (
    <div data-component="tool-trigger" data-memory-learned={state()}>
      <div data-slot="basic-tool-tool-trigger-content">
        <div data-slot="basic-tool-tool-info">
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <span data-slot="basic-tool-tool-title">
                {i18n.t(
                  state() === "undone"
                    ? "ui.tool.memory.undone"
                    : props.document
                      ? "ui.tool.memory.kept"
                      : "ui.tool.memory.learned",
                )}
              </span>
              <span data-slot="basic-tool-tool-subtitle">
                {props.text ??
                  i18n.t(
                    props.document
                      ? "ui.tool.memory.document"
                      : props.private
                        ? "ui.tool.memory.private"
                        : props.repository
                          ? "ui.tool.memory.repository"
                          : "ui.tool.memory.personal",
                  )}
              </span>
            </div>
            <Show when={data.undoMemory && state() !== "undone"}>
              <span data-slot="basic-tool-tool-action">
                <ButtonV2 size="small" variant="ghost" disabled={state() === "undoing"} onClick={undo}>
                  {i18n.t(state() === "failed" ? "ui.tool.memory.retry" : "ui.tool.memory.undo")}
                </ButtonV2>
              </span>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )
}
