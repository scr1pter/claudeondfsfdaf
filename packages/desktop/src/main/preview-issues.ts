import { WebFence } from "@vectordevai/core/research/fence"
import { PreviewReport } from "@vectordevai/core/preview-report"
import { redactPicked } from "./security-redaction"

// The errors a tab's page has shown since it loaded, for Preview's toolbar: what it logged as an error, what it threw,
// and its requests that failed or got no answer. It is the user's list, apart from the logs the agent's own reports
// read and clear. Everything in it is the page's word: cut, with secrets masked, and never more than KEPT entries.

const KEPT = 100
const MESSAGE = 2_000
/** The least that is read of a text to mask the part of it that is kept. */
const RAW = 8_000
// A page that logs in a loop tells the panel at this pace, not once a line.
const TELL_MS = 250
// How long a page's errors may be masked in one second as they come. After that they wait until the panel is told.
const READ_MS = 100

type Logged = { message: string; source?: string; line?: number }

export type IssueLog = {
  issues: PreviewReport.Issue[]
  /** The number the next issue takes, so an id is never used twice in a tab. */
  next: number
  timer?: ReturnType<typeof setTimeout>
  /** The main document's own failed request, which belongs to the page it loads and not to the one it leaves. */
  document?: { request: number; issue: PreviewReport.Issue }
  /** The main document's latest request. */
  request?: number
  /** The page's errors by what it logged, so that one it repeats is masked once. */
  known: Map<string, New | undefined>
  /** The newest of the errors that came too fast to be masked at once. */
  waiting: Logged[]
  /** The second that began at `since`, and how much of it was spent on masking. */
  spent: { since: number; ms: number }
  /** How long the panel is left alone after errors that took long. */
  pause: number
}

export function issueLog(): IssueLog {
  return { issues: [], next: 1, known: new Map(), waiting: [], spent: { since: 0, ms: 0 }, pause: 0 }
}

type New = {
  [Kind in PreviewReport.Issue["kind"]]: Omit<Extract<PreviewReport.Issue, { kind: Kind }>, "id" | "at" | "count">
}[PreviewReport.Issue["kind"]]

/** Adds an issue as the newest one. One that repeats is one row, counted. */
export function addIssue(log: IssueLog, found: New, at = Date.now()) {
  const same = log.issues.find((issue) => key(issue) === key(found))
  const issue: PreviewReport.Issue = same
    ? { ...same, ...found, at, count: same.count + 1 }
    : { ...found, id: `issue_${log.next++}`, at, count: 1 }
  log.issues = [issue, ...log.issues.filter((item) => item !== same)].slice(0, KEPT)
  return issue
}

function key(issue: New) {
  if (issue.kind === "console") return `console\n${issue.message}\n${issue.location ?? ""}`
  return `request\n${issue.method}\n${issue.url}\n${issue.status ?? issue.error ?? ""}`
}

/** Adds an error the page logged, as fast as it may log them. */
export function addLogged(log: IssueLog, input: Logged) {
  const now = performance.now()
  if (now - log.spent.since > 1_000) log.spent = { since: now, ms: 0 }
  const logged = { ...input, message: beginning(input.message), source: beginning(input.source ?? "") }
  if (log.spent.ms > READ_MS && !log.known.has(knownBy(logged))) {
    log.waiting = [...log.waiting, logged].slice(-KEPT)
    return
  }
  readLogged(log, logged)
  log.spent.ms += performance.now() - now
}

function readLogged(log: IssueLog, logged: Logged) {
  const name = knownBy(logged)
  const issue = log.known.has(name) ? log.known.get(name) : consoleIssue(logged)
  if (log.known.size >= KEPT) log.known.clear()
  log.known.set(name, issue)
  if (issue) addIssue(log, issue)
}

const knownBy = (logged: Logged) => `${logged.line ?? ""}\n${logged.source ?? ""}\n${logged.message}`
/** What is read of a text, and one more to tell that it goes on. A copy, since a part of a long text holds all of it. */
const beginning = (text: string) => (text.length > RAW ? Buffer.from(text.slice(0, RAW + 1)).toString() : text)

/** Forgets the page's errors, also those that were not read yet. */
export function clearIssues(log: IssueLog) {
  log.issues = []
  log.waiting = []
  log.known.clear()
}

/** An error in the page's console, or undefined for one the list has as a failed request. */
export function consoleIssue(input: Logged): New | undefined {
  if (input.message.startsWith("Failed to load resource:")) return undefined
  const message = clean(input.message, MESSAGE).trim()
  return {
    kind: "console",
    message: message || "An error with no message",
    ...(input.source ? { location: `${address(input.source)}${input.line ? `:${input.line}` : ""}` } : {}),
  }
}

/** A request that failed, or undefined for one that was answered, or that the page gave up itself. */
export function requestIssue(input: {
  method: string
  url: string
  status?: number
  error?: string
  durationMs?: number
}): New | undefined {
  const failed = input.error ? input.error !== "net::ERR_ABORTED" : (input.status ?? 0) >= 400
  if (!failed) return undefined
  return {
    kind: "request",
    method: input.method.slice(0, 20),
    url: address(input.url),
    ...(input.error ? { error: input.error.slice(0, 100) } : { status: input.status }),
    ...(input.durationMs === undefined ? {} : { durationMs: Math.round(input.durationMs) }),
  }
}

/** An address as it is shown and sent: no sign-in, query or fragment, and no data a data: address carries. */
export function address(raw: string) {
  if (/^(?:data|blob):/i.test(raw)) return `${raw.slice(0, raw.search(/[,;]|$/)).slice(0, 60)}…`
  return clean(withoutQuery(raw), 500)
}

/** A page's text with secrets masked, then cut: cut first, a token across the cut would keep its start, unmasked. */
export function clean(value: string, most: number) {
  // Of a text of any length, enough to mask the part that is kept.
  const read = Math.max(RAW, most * 4)
  return redactPicked(value.slice(0, read).replace(ADDRESS, bare), most, value.length > read)
}

// An address in a text, up to where the text goes on. A signed link's parameters have names of every kind, so masking
// by name misses some; the place in a script that ends one in a stack stays. The counts are kept small, since a page can
// write a text that would take a search without them very long.
const ADDRESS = /[a-z][a-z0-9+.-]{0,20}:\/\/[^\s"'<>]+/gi
function bare(found: string) {
  const place = /[?#].*?((?::\d{1,7}:\d{1,7})?\){0,3}[,.]?)$/s.exec(found)?.[1] ?? ""
  return `${withoutQuery(found)}${place}`
}
function withoutQuery(raw: string) {
  return raw.replace(/[?#].*$/s, "").replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1")
}

/** A new document: only its own failed load, seen before the page changed, stays. */
export function newDocument(log: IssueLog, url: string) {
  const own = log.document?.request === log.request ? log.document?.issue : undefined
  log.document = undefined
  clearIssues(log)
  log.issues = own && own.kind === "request" && own.url === address(url) ? [own] : []
}

/** Tells the panel soon, once for everything that happens until then. */
export function tellIssues(log: IssueLog, tell: () => void) {
  if (log.timer) return
  log.timer = setTimeout(
    () => {
      log.timer = undefined
      const started = performance.now()
      const waiting = log.waiting
      log.waiting = []
      waiting.forEach((logged) => readLogged(log, logged))
      log.pause = (performance.now() - started) * 4
      tell()
    },
    Math.max(TELL_MS, log.pause),
  )
  log.timer.unref?.()
}

/** The issues as the text that goes to the agent, fenced as every page's text is. */
export function errorReport(page: string, issues: readonly PreviewReport.Issue[]) {
  const url = address(page)
  return PreviewReport.text(
    "errors",
    WebFence.fenceWebPage({ url, tool: "preview" }, PreviewReport.errors(url, issues)),
  )
}
