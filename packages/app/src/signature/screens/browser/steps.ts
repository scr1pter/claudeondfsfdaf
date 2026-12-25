// The steps Vector took in the browser, read from the session's own tool calls: nothing here is recorded a second
// time. One turn is what the drawer shows, from the user's prompt to its last answer; a "Give back" carries the same
// turn on. Pure, so the words and the times are tested without the app.
import type { Message, Part, ToolPart } from "@vectordevai/sdk/v2"
import type { VxsKey } from "../../i18n"

export type BrowserStep = {
  id: string
  verb: VxsKey
  /** What the step acted on, drawn after the verb: an address, a size, or an element's name in quotes. */
  target: string
  running: boolean
  /** Milliseconds from the prompt to the step's end. */
  at: number
  /** The picture the step returned. Only a screenshot returns one; no step gets a picture it did not take. */
  shot?: string
  /** The page the step left the browser on, without its scheme. */
  where: string
}

export type BrowserTurn = {
  user?: Extract<Message, { role: "user" }>
  start: number
  tools: ToolPart[]
}

const PAST: Record<string, VxsKey> = {
  open_url: "vxs.browser.step.open",
  open_tab: "vxs.browser.step.openTab",
  resize: "vxs.browser.step.resize",
  screenshot: "vxs.browser.step.screenshot",
  observe: "vxs.browser.step.read",
  read: "vxs.browser.step.read",
  links: "vxs.browser.step.read",
  find: "vxs.browser.step.read",
  read_html: "vxs.browser.step.read",
  inspect_styles: "vxs.browser.step.read",
  current_url: "vxs.browser.step.read",
  read_console: "vxs.browser.step.console",
  read_network: "vxs.browser.step.network",
  list_tabs: "vxs.browser.step.listTabs",
  switch_tab: "vxs.browser.step.switchTab",
  close_tab: "vxs.browser.step.closeTab",
  click: "vxs.browser.step.click",
  hover: "vxs.browser.step.hover",
  type: "vxs.browser.step.type",
  press: "vxs.browser.step.press",
  select_option: "vxs.browser.step.select",
  scroll: "vxs.browser.step.scroll",
  wait: "vxs.browser.step.wait",
  wait_for_selector: "vxs.browser.step.wait",
  wait_for_text: "vxs.browser.step.wait",
  reload: "vxs.browser.step.reload",
  back: "vxs.browser.step.back",
  forward: "vxs.browser.step.forward",
  handoff: "vxs.browser.step.handoff",
  close: "vxs.browser.step.close",
}

/** The actions whose words change while they run. The others read the same, with the turning mark beside them. */
const PRESENT: Record<string, VxsKey> = {
  open_url: "vxs.browser.step.opening",
  open_tab: "vxs.browser.step.opening",
  resize: "vxs.browser.step.resizing",
  click: "vxs.browser.step.clicking",
  type: "vxs.browser.step.typing",
}

const ON_ELEMENT = ["click", "hover", "type", "select_option"]
const OPENS = ["open_url", "open_tab"]

export const isBrowserTool = (part: ToolPart) => part.tool === "browser"

const field = (input: Record<string, unknown>, key: string) => {
  const value = input[key]
  return typeof value === "string" ? value : ""
}

export const actionOf = (part: ToolPart) => field(part.state.input, "action")

/** An address as the panel writes it: no scheme, no trailing slash, no query (it can carry a sign-in's code). */
export function shortAddress(url: string) {
  if (!URL.canParse(url)) return url
  const parsed = new URL(url)
  return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`
}

/**
 * Whether this message starts a turn of its own. A "Give back" does not, nor does one sent while Vector was still at
 * work: the run takes it in and goes on.
 */
function startsTurn(
  messages: readonly Message[],
  index: number,
  partsOf: (messageID: string) => readonly Part[],
  carriesOn: (text: string) => boolean,
) {
  const message = messages[index]
  if (message?.role !== "user") return false
  if (partsOf(message.id).some((part) => part.type === "text" && carriesOn(part.text))) return false
  const before = messages.slice(0, index).findLast((item) => item.role === "assistant")
  if (before?.role !== "assistant") return true
  if (before.time.completed) return before.time.completed <= message.time.created
  // An answer that never ended and has another after it was cut off, not at work.
  return messages.slice(index).some((item) => item.role === "assistant")
}

/** The turn on screen: from the prompt that started it to the end of the session. */
export function currentTurn(
  messages: readonly Message[],
  partsOf: (messageID: string) => readonly Part[],
  carriesOn: (text: string) => boolean,
): BrowserTurn {
  const from = messages.findLastIndex((_, index) => startsTurn(messages, index, partsOf, carriesOn))
  return {
    user: messages.findLast((message) => message.role === "user"),
    start: messages[from]?.time.created ?? 0,
    tools: messages
      .slice(Math.max(0, from))
      .flatMap((message) => partsOf(message.id))
      .filter((part): part is ToolPart => part.type === "tool"),
  }
}

/** The names an `observe` gave its handles: `ref_4 button "Max"`. */
function refNames(output: string) {
  return new Map(
    [...output.matchAll(/^(ref_\d+) [^"\n]*"([^"\n]*)"/gm)].map((match) => [match[1] ?? "", match[2] ?? ""] as const),
  )
}

/** The element a call names, in the words the page used for it when Vector last looked. */
function elementName(part: ToolPart, before: readonly ToolPart[]) {
  const ref = field(part.state.input, "ref")
  const looked = before.findLast(
    (item) => actionOf(item) === "observe" && item.state.status === "completed" && refNames(item.state.output).has(ref),
  )
  if (looked?.state.status === "completed") return refNames(looked.state.output).get(ref) ?? ""
  return field(part.state.input, "selector")
}

/** The chat and the work line write an element's name plain; only the list of steps has it in quotes. */
export const plain = (target: string) => target.replace(/^“(.*)”$/s, "$1")

const clip = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text)

function targetOf(part: ToolPart, before: readonly ToolPart[]) {
  const action = actionOf(part)
  const input = part.state.input
  if (OPENS.includes(action)) return shortAddress(field(input, "url"))
  if (action === "resize") return `${input.width} × ${input.height}`
  if (action === "press") return field(input, "key")
  if (!ON_ELEMENT.includes(action)) return ""
  const name = elementName(part, before)
  return name ? `“${clip(name)}”` : ""
}

/** A call that ended without doing what it was asked: refused, failed, or stopped with the run. */
function undone(part: ToolPart) {
  if (part.state.status === "error" || part.state.status === "pending") return true
  return part.state.status === "completed" && /^(Not |No screenshot)/.test(part.state.title)
}

function whereOf(part: ToolPart) {
  if (part.state.status === "completed" && typeof part.state.metadata.url === "string")
    return shortAddress(part.state.metadata.url)
  return shortAddress(field(part.state.input, "url"))
}

const shotOf = (part: ToolPart) =>
  part.state.status === "completed"
    ? part.state.attachments?.find((file) => file.mime.startsWith("image/") && file.url.startsWith("data:"))?.url
    : undefined

/** One call by itself, for its row in the chat. `before` are the browser calls ahead of it, which name its elements. */
export function browserCall(part: ToolPart, before: readonly ToolPart[]) {
  const target = targetOf(part, before)
  const where = whereOf(part)
  return {
    verb: undone(part)
      ? undefined
      : ((part.state.status === "running" ? PRESENT[actionOf(part)] : undefined) ?? PAST[actionOf(part)]),
    target,
    where: where === target ? "" : where,
    shot: shotOf(part),
    output: part.state.status === "completed" ? part.state.output : "",
  }
}

/**
 * The call a row in the chat was handed the input of, looked for from the newest back: a long session has many of these
 * rows, and the ones on screen are mostly its last.
 */
export function rowCall(
  messages: readonly Pick<Message, "id">[],
  partsOf: (messageID: string) => readonly Part[],
  input: unknown,
) {
  const calls = (message: Pick<Message, "id">) =>
    partsOf(message.id).filter((part): part is ToolPart => part.type === "tool" && isBrowserTool(part))
  const at = messages.findLastIndex((message) => calls(message).some((part) => part.state.input === input))
  const message = messages[at]
  if (!message) return
  const own = calls(message)
  const index = own.findLastIndex((part) => part.state.input === input)
  const part = own[index]
  if (!part) return
  // Only an element Vector knows by a handle has its name in an earlier call.
  if (!field(part.state.input, "ref")) return browserCall(part, [])
  return browserCall(part, [...messages.slice(0, at).flatMap(calls), ...own.slice(0, index)])
}

/** The drawer's rows. `asking` is the call that waits for the user's answer: it has not happened. */
export function browserSteps(turn: BrowserTurn, asking?: string): BrowserStep[] {
  return turn.tools
    .filter(isBrowserTool)
    .filter((part) => !undone(part) && part.callID !== asking)
    .flatMap((part, index, all): BrowserStep[] => {
      const action = actionOf(part)
      const running = part.state.status === "running"
      const verb = (running ? PRESENT[action] : undefined) ?? PAST[action]
      if (!verb) return []
      const end = part.state.status === "completed" ? part.state.time.end : 0
      return [
        {
          id: part.id,
          verb,
          target: targetOf(part, all.slice(0, index)),
          running,
          at: Math.max(0, end - turn.start),
          shot: shotOf(part),
          where: whereOf(part) || all.slice(0, index).map(whereOf).findLast(Boolean) || "",
        },
      ]
    })
}

/** The steps of the whole turn one message belongs to, so a row in the chat numbers and times them as the browser does. */
export function stepsAround(
  messages: readonly Message[],
  messageID: string,
  partsOf: (messageID: string) => readonly Part[],
  carriesOn: (text: string) => boolean,
) {
  const at = messages.findIndex((message) => message.id === messageID)
  const next = messages.findIndex((_, index) => index > at && startsTurn(messages, index, partsOf, carriesOn))
  return browserSteps(currentTurn(next < 0 ? messages : messages.slice(0, next), partsOf, carriesOn))
}

/** A picture the browser gave the message, by the names it gives them (controller `attach`). */
export const isBrowserShot = (part: { type: string; filename?: string }) =>
  part.type === "image" && /^(screenshot|step-\d+)\.\w+$/.test(part.filename ?? "")

/** What Vector is typing and where, for the sentence that says who is using the page. */
export function typingNow(turn: BrowserTurn) {
  const calls = turn.tools.filter(isBrowserTool)
  const last = calls.at(-1)
  if (!last || last.state.status !== "running" || actionOf(last) !== "type") return
  const name = elementName(last, calls.slice(0, -1))
  const text = field(last.state.input, "text")
  return name && text ? { text: clip(text), name: clip(name) } : undefined
}

/** `0:02`, `1:14`. */
export function stepTime(at: number) {
  const seconds = Math.floor(at / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
