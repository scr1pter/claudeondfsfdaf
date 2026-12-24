import type { Part, ToolPart } from "@vectordevai/sdk/v2/client"
import type { Research } from "@vectordevai/schema/research"
import { taskBatchEntries } from "@vectordevai/ui/task-batch"
import { scopeLabel, statusLabel } from "./research-model"

// What the Signature shell shows of a research run: its researchers as lanes, its sources as rows and its report's
// head. Everything here is pure and counts only what the data gives, so a judge or a number that is not there is
// never shown.

export const RESEARCHER = "researcher"
export const JUDGE = "research-judge"

/** One subagent a research run started. A `task` call can start several at once. */
export type ResearchTask = {
  /** The `task` part and the place in its batch: the same for the task's whole life. */
  readonly key: string
  readonly kind: "researcher" | "judge"
  readonly session?: string
  readonly subquestion: string
  readonly status: "queued" | "running" | "done" | "stopped" | "failed"
}

/** What the app knows of a researcher's own session. */
export type LaneSession = {
  readonly parts: readonly Part[]
  readonly working: boolean
  /** Its last turn was aborted. */
  readonly aborted: boolean
  /** Its last turn came to its end. */
  readonly finished: boolean
  /** Only its latest messages are here yet, so what it read cannot be counted. */
  readonly partial?: boolean
}

export type Lane = {
  readonly key: string
  readonly session?: string
  /** "Researcher 1" */
  readonly name: string
  readonly state: "queued" | "reading" | "searching" | "done" | "stopped" | "halted" | "failed"
  readonly host?: string
  readonly subquestion: string
  /** 0 also while it is not known. */
  readonly sources: number
}

/** The researchers and judges a tool part started, or none when it is any other tool call. */
export function researchTasks(part: Part | undefined, subquestions: readonly string[] = []): ResearchTask[] {
  if (part?.type !== "tool" || part.tool !== "task") return []
  const metadata = "metadata" in part.state ? part.state.metadata : undefined
  const entries = taskBatchEntries(part.state.input, metadata) ?? [
    { index: 0, input: part.state.input, metadata: metadata ?? {} },
  ]
  return entries.flatMap((entry) => {
    const agent = text(entry.input.subagent_type) ?? text(entry.metadata.subagent_type)
    if (agent !== RESEARCHER && agent !== JUDGE) return []
    const session = text(entry.metadata.sessionId)
    return [
      {
        key: `${part.id}:${entry.index}`,
        kind: agent === JUDGE ? ("judge" as const) : ("researcher" as const),
        ...(session ? { session } : {}),
        subquestion: asked(entry.input, subquestions),
        status: taskStatus(part, entry.metadata),
      },
    ]
  })
}

// The plan's own words when the brief carries them, else the brief's title.
function asked(input: Record<string, unknown>, subquestions: readonly string[]) {
  const brief = text(input.prompt) ?? ""
  return subquestions.find((item) => brief.includes(item)) ?? text(input.description) ?? brief
}

function taskStatus(part: ToolPart, metadata: Record<string, unknown>): ResearchTask["status"] {
  const own = text(metadata.status)
  if (own === "queued" || own === "pending") return "queued"
  if (own === "running") return "running"
  if (own === "completed") return "done"
  if (own === "cancelled") return "stopped"
  if (own === "error") return "failed"
  if (part.state.status === "pending") return "queued"
  // A background task's call is over as soon as the task has started.
  if (part.state.status === "running" || metadata.background === true) return "running"
  if (part.state.status === "error") return "failed"
  return "done"
}

/** How a turn ended early: someone stopped it, or it broke. */
export type Ending = "stopped" | "failed"

export type RunTask = ResearchTask & {
  readonly partID: string
  /** A report was written after it, so the summary line speaks for it. */
  readonly covered: boolean
  /** The turn it was started in ended early. */
  readonly halted: boolean
}

/** One research run as a session's own messages tell it: its approved plan, the subagents after it and its report. */
export type RunGroup = {
  readonly runID: string
  /** The `research_plan` part that started it. */
  readonly planID: string
  readonly plan: Research.Plan | undefined
  readonly tasks: readonly RunTask[]
  /** A report was saved. */
  readonly reported: boolean
  /** The last turn that worked on it ended early, and nothing has gone on since. */
  readonly ending?: Ending
  /** That turn, by the message that began it. */
  readonly turn?: string
  /** The session's last turn is the run's too, so what the session does now it does for the run. */
  readonly current?: boolean
  readonly start?: number
  readonly end?: number
}

/** A message as `runGroups` reads it: `sent` begins the turn, the others are its steps. */
type RunMessage = {
  readonly parts: readonly Part[]
  readonly turn?: string
  readonly sent?: boolean
  readonly ending?: Ending
}

/**
 * The research runs of a session, oldest first. A task before any plan belongs to none. A turn is several messages
 * (one for each step), and how it ended is on one of them, so it is looked up for all of them.
 */
export function runGroups(
  messages: readonly RunMessage[],
  planOf: (metadata: Record<string, unknown>) => Research.Plan | undefined,
): RunGroup[] {
  const endings = new Map(
    messages.flatMap((message) => (message.turn && message.ending ? [[message.turn, message.ending] as const] : [])),
  )
  const found = messages.reduce<RunGroup[]>((groups, message) => {
    const ending = message.ending ?? endings.get(message.turn ?? "")
    const turn = message.turn
    return message.parts.reduce((all, part) => {
      if (part.type !== "tool") return all
      const metadata = "metadata" in part.state ? (part.state.metadata ?? {}) : {}
      const runID = text(metadata.runID)
      if (part.tool === "research_plan" && part.state.status === "completed" && runID && metadata.approved === true) {
        const known = all.find((group) => group.runID === runID)
        // A call that only moves its parts along changes nothing. The same question planned again goes on in its run.
        if (known && metadata.answer === "status") return all
        const plan = planOf(metadata)
        if (known)
          return [
            ...all.filter((group) => group !== known),
            { ...known, plan: plan ?? known.plan, reported: false, end: undefined, ending, turn },
          ]
        return [
          ...all,
          { runID, planID: part.id, plan, tasks: [], reported: false, ending, turn, start: part.state.time.end },
        ]
      }
      const last = all.at(-1)
      if (!last) return all
      const replace = (change: Partial<RunGroup>) => [...all.slice(0, -1), { ...last, ending, turn, ...change }]
      const tasks = researchTasks(part, last.plan?.subquestions)
      if (tasks.length > 0)
        return replace({
          tasks: [
            ...last.tasks,
            ...tasks.map((task) => ({ ...task, partID: part.id, covered: false, halted: ending !== undefined })),
          ],
        })
      if (runID !== last.runID) return all
      // A report that was refused or had no run to go to is a finished call too, but has no version.
      if (part.tool !== "research_report" || part.state.status !== "completed" || typeof metadata.version !== "number")
        return replace({})
      return replace({
        tasks: last.tasks.map((task) => ({ ...task, covered: true })),
        reported: true,
        end: part.state.time.end,
      })
    }, groups)
  }, [])
  return found.map((group) => ({ ...group, current: goesOn(messages, group) }))
}

/**
 * Whether the last turn before `end` is the run's: it worked on the run, one of the run's researchers came back in it,
 * or it only carries on with such a turn, being the engine's own or written before that turn was over.
 */
function goesOn(messages: readonly RunMessage[], group: RunGroup, end = messages.length): boolean {
  const turn = messages[end - 1]?.turn
  if (turn === group.turn) return true
  const at = messages.findLastIndex((message, index) => index < end && message.sent && message.turn === turn)
  const parts = messages[at]?.parts ?? []
  if (parts.length === 0) return false
  if (parts.some((part) => group.tasks.some((task) => task.session && task.session === returned(part)))) return true
  const step = messages.findLast((message, index) => index < at && !message.sent)
  // The engine takes another step after every one that called a tool.
  const open = !step?.ending && step?.parts.some((part) => part.type === "tool")
  const automatic = parts.every(
    (part) => (part.type === "text" && part.synthetic) || (part.type === "compaction" && part.auto),
  )
  return (open || automatic) && goesOn(messages, group, at)
}

/** The background task whose end the engine's note tells of. */
function returned(part: Part) {
  const note = part.type === "text" ? part.metadata?.taskNotification : undefined
  return note && typeof note === "object" && "taskID" in note ? text(note.taskID) : undefined
}

/** Where a run stands. The store keeps a run as `running` when its turn was stopped, broke or ended with no report. */
export function runStatus(input: {
  readonly saved: Research.RunStatus | undefined
  readonly group: RunGroup | undefined
  /** The lead's session works. */
  readonly working: boolean
  /** Researchers at work. */
  readonly live: number
  /** Nothing has worked on it for a while (`useSettled`), so the lead is not about to go on with what came back. */
  readonly settled: boolean
}): Research.RunStatus | undefined {
  if (input.live > 0 && (input.saved === "running" || input.saved === "done")) return "running"
  if (input.saved !== "running" || input.working || !input.group) return input.saved
  if (input.group.reported) return "done"
  return input.group.ending ?? (input.settled ? "failed" : "running")
}

/** One lane for each researcher, numbered in the order they were started. */
export function researcherLanes(
  tasks: readonly (ResearchTask & { readonly halted?: boolean })[],
  sessionOf: (session: string) => LaneSession | undefined,
): Lane[] {
  return tasks
    .filter((task) => task.kind === "researcher")
    .map((task, index) => {
      const own = task.session ? sessionOf(task.session) : undefined
      const state = laneState(task, own)
      const host = state === "reading" ? readingHost(own?.parts ?? []) : undefined
      return {
        key: task.key,
        ...(task.session ? { session: task.session } : {}),
        name: `Researcher ${index + 1}`,
        state,
        ...(host ? { host } : {}),
        subquestion: task.subquestion,
        sources: own?.partial ? 0 : sourcesRead(own?.parts ?? []),
      }
    })
}

function laneState(
  task: ResearchTask & { readonly halted?: boolean },
  own: LaneSession | undefined,
): Lane["state"] {
  // Its own session knows best: a task started in a turn that was stopped can be taken up again.
  if (own?.working) return readingHost(own.parts) ? "reading" : "searching"
  if (task.halted && (own?.aborted || task.status !== "done")) return "halted"
  if (own?.aborted) return "stopped"
  if (task.status !== "running") return task.status
  // A background task's call is long over, and says nothing of the end of its work.
  if (own?.finished) return "done"
  return readingHost(own?.parts ?? []) ? "reading" : "searching"
}

// The site of the page being read, or of the last one read when no search came after it.
function readingHost(parts: readonly Part[]) {
  const last = parts.findLast(
    (part): part is ToolPart =>
      part.type === "tool" &&
      (part.tool === "research_read" || part.tool === "research_browser" || part.tool === "research_search"),
  )
  if (!last || last.tool === "research_search") return undefined
  const metadata = "metadata" in last.state ? last.state.metadata : undefined
  return hostOf(text(metadata?.url) ?? text(last.state.input.url))
}

function sourcesRead(parts: readonly Part[]) {
  return new Set(
    parts.flatMap((part) => {
      if (part.type !== "tool" || part.state.status !== "completed") return []
      if (part.tool !== "research_read" && part.tool !== "research_browser") return []
      const source = text(part.state.metadata.source)
      return source ? [source] : []
    }),
  ).size
}

/** An address's site as a person reads it, or nothing for text that is no web address. */
export function hostOf(url: string | undefined) {
  if (!url || !URL.canParse(url)) return undefined
  const parsed = new URL(url)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined
  return parsed.hostname.replace(/^www\./, "")
}

export type SourceRow = {
  readonly id: string
  /** The source's number in the report. A page still being read has none yet. */
  readonly number?: number
  readonly title: string
  readonly domain: string
  /** "read · 3 notes", "reading", "stopped", or why it was not read. */
  readonly meta: string
  readonly reading: boolean
  readonly notes: readonly Research.Note[]
}

/** A run's sources in the order they were read, then the pages being read now. */
export function sourceRows(input: {
  readonly sources: readonly Research.Source[]
  readonly notes: readonly Research.Note[]
  readonly pending: readonly string[]
  readonly stopped: boolean
  /** Titles search results gave for addresses not read yet. */
  readonly titles?: ReadonlyMap<string, string>
}): SourceRow[] {
  const saved = input.sources.map((source) => {
    const notes = input.notes.filter((note) => note.source === source.id)
    const number = sourceNumber(source.id)
    return {
      id: source.id,
      ...(number === undefined ? {} : { number }),
      title: source.title || source.site || source.url,
      domain: source.site,
      meta: notes.length > 0 ? `${statusLabel(source)} · ${count(notes.length, "note")}` : statusLabel(source),
      reading: false,
      notes,
    }
  })
  const pending = input.pending.map((url) => {
    const domain = hostOf(url) ?? url
    return {
      id: url,
      title: input.titles?.get(url) || domain,
      domain,
      meta: input.stopped ? "stopped" : "reading",
      reading: !input.stopped,
      notes: [],
    }
  })
  return [...saved, ...pending]
}

/** The titles this session's searches gave for the pages they found. */
export function searchTitles(parts: readonly Part[]) {
  return new Map(
    parts.flatMap((part) => {
      if (part.type !== "tool" || part.tool !== "research_search" || part.state.status !== "completed") return []
      const results: unknown = part.state.metadata.results
      if (!Array.isArray(results)) return []
      return results.flatMap((item: unknown) => {
        if (!item || typeof item !== "object" || !("url" in item) || !("title" in item)) return []
        return typeof item.url === "string" && typeof item.title === "string" && item.title
          ? [[item.url, item.title] as const]
          : []
      })
    }),
  )
}

/** "S12" as 12: the number a citation shows. */
export function sourceNumber(id: string) {
  const found = /^S(\d+)$/.exec(id)
  return found ? Number(found[1]) : undefined
}

/** Sources whose text was read, wholly or in part. */
export function readCount(sources: readonly Research.Source[]) {
  return sources.filter((source) => source.status === "read" || source.status === "paywalled").length
}

/** A judge answered for at least one note, so the notes were checked. */
export function judged(notes: readonly Research.Note[]) {
  return notes.some((note) => note.verdict !== undefined && note.verdict !== "not-judged")
}

/** "3 researchers read 12 sources · a judge checked the notes" */
export function reportSummary(input: {
  readonly lanes: number
  readonly sources: readonly Research.Source[]
  readonly notes: readonly Research.Note[]
}) {
  const sources = count(readCount(input.sources), "source")
  return [
    input.lanes > 0 ? `${count(input.lanes, "researcher")} read ${sources}` : `Read ${sources}`,
    ...(judged(input.notes) ? ["a judge checked the notes"] : []),
  ].join(" · ")
}

/** "Deep · Web and brain · done · 3 researchers and a judge", under the question once a run has ended. */
export function runMeta(input: {
  readonly run: Pick<Research.Run, "depth" | "scope" | "status">
  readonly lanes: number
  readonly judge: boolean
}) {
  const people = [...(input.lanes > 0 ? [count(input.lanes, "researcher")] : []), ...(input.judge ? ["a judge"] : [])]
  return [
    input.run.depth === "deep" ? "Deep" : "Focused",
    scopeLabel(input.run.scope),
    input.run.status,
    ...(people.length > 0 ? [people.join(" and ")] : []),
  ].join(" · ")
}

/** The pane's title for a run. `live` counts the researchers still at work, `lanes` all that were started. */
export function runTitle(input: {
  readonly status: Research.RunStatus | undefined
  readonly live: number
  readonly lanes: number
}) {
  if (input.status === "done") return "Research run · done"
  if (input.status === "stopped" || input.status === "failed") return "Research run · stopped"
  if (input.live > 0) return `Research run · ${count(input.live, "researcher")}`
  if (input.lanes > 0) return "Research run · the lead goes on alone"
  return "Research run"
}

/** What the person wrote back to a plan. The engine keeps it only in what it tells the model (research-plan.ts). */
export function planNote(output: string) {
  return output.match(/^The user replied to the plan instead of starting it: "([\s\S]*)"\. Nothing was searched/)?.[1]
}

/** A report's title and its answer, the paragraph under it. */
export function reportHead(markdown: string) {
  const blocks = markdown
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
  const titled = blocks[0]?.startsWith("# ") === true
  const first = blocks[titled ? 1 : 0]
  return {
    title: titled ? plain(blocks[0]!.slice(2)) : "",
    summary: first && !first.startsWith("#") ? plain(first) : "",
  }
}

/**
 * A report's Markdown in the pieces the Signature article draws: what comes before the store's own table of sources and
 * what comes after it. The title goes, because the article has a head of its own, and so does the table.
 */
export function reportBody(markdown: string) {
  const text = markdown.trim().replace(/^# .*\n*/, "")
  const at = `\n${text}`.lastIndexOf("\n## Sources\n")
  if (at < 0) return { before: text, after: "" }
  const rest = text.slice(at + "## Sources\n".length)
  const next = `\n${rest}`.indexOf("\n## ")
  return { before: text.slice(0, at).trim(), after: next < 0 ? "" : rest.slice(next).trim() }
}

/** "42s", "9m", "1h 04m": how long something took, in the words of the chat's rows. */
export function elapsed(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}

/** A report's text without its citations, for a line that is not the report itself. */
export function uncited(answer: string) {
  return plain(answer.replace(/\s*\[N\d+(?:\s*,\s*N\d+)*\]/g, ""))
}

// The store writes a citation as `\[S3 p.12\][^N3]` and escapes what Markdown would read as its own.
function plain(markdown: string) {
  return markdown
    .replace(/\s*\\\[S\d+(?: p\.\d+)?\\\]\[\^N\d+\]/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~&])/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

export function count(value: number, noun: string) {
  return `${value} ${noun}${value === 1 ? "" : "s"}`
}

function text(value: unknown) {
  return typeof value === "string" && value ? value : undefined
}
