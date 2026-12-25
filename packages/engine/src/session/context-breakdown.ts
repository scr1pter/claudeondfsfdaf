import path from "node:path"
import { asSchema, type Tool } from "ai"
import { and, desc, eq, sql } from "drizzle-orm"
import { Context, Effect, Layer, Option, Scope } from "effect"
import { Billing } from "@vectordevai/schema/billing"
import { SessionContext } from "@vectordevai/schema/session-context"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { MessageTable } from "@vectordevai/core/session/sql"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { McpCatalog } from "@/mcp/catalog"
import { Provider } from "@/provider/provider"
import { Storage } from "@/storage/storage"
import { SessionCompaction } from "./compaction"
import { MessageV2 } from "./message-v2"
import { usable } from "./overflow"
import type { MessageID, SessionID } from "./schema"
import type { Session } from "./session"

// What each main request of a session is made of, for the app's context pop-up. Every size is one estimate, four
// characters to a token (images by their pixels), taken where the request is assembled; a reading then scales the parts
// so that they add up to the input tokens the provider reported. Only names and sizes are kept, never any text.
//
// Covered: every request of the engine's own session loop, which the app, the desktop app and the terminal UI use, and
// which a subagent's own session runs through too. Titles, compaction summaries and other helper requests are not a
// session's context and are left out. A session run only through the V2 API (/api/session/*) records no measurement
// here and reads as empty.

type Fixed = {
  readonly system: number
  readonly rules: readonly { readonly name: string; readonly size: number }[]
  readonly memory: number
  readonly skills: number
  /** Each skill's part of `skills`. Measurements saved before it was kept have none. */
  readonly listed?: readonly { readonly name: string; readonly size: number }[]
  readonly tools: { readonly size: number; readonly count: number }
  readonly mcp: readonly { readonly name: string; readonly size: number; readonly tools: number }[]
}

type Spoken = Record<"summary" | "prompts" | "replies" | "results" | "files" | "notes", number>

/** One request's sizes, in estimated tokens, under the assistant message that answers it. */
type Measurement = { readonly messageID: string; readonly fixed: Fixed; readonly messages: Spoken }

type Stored = { readonly records: readonly Measurement[] }

type Leaf = {
  readonly key: SessionContext.GroupKey
  readonly size: number
  readonly name?: string
  readonly tools?: number
}

export type RecordInput = {
  readonly sessionID: SessionID
  readonly messageID: MessageID
  readonly model: Provider.Model
  /** The system blocks and tool definitions as they are sent. */
  readonly request: { readonly system: readonly string[]; readonly tools: Record<string, Tool> }
  /** The system entries before they were joined into blocks, which name the rules files, servers and skills. */
  readonly entries: readonly string[]
  readonly history: readonly SessionV1.WithParts[]
  readonly dropMedia?: ReadonlySet<string>
}

export interface Interface {
  /** Measures a request as it is sent. Never fails, and saves in the background, so it holds no request up. */
  readonly record: (input: RecordInput) => Effect.Effect<void>
  readonly get: (session: Session.Info) => Effect.Effect<SessionContext.Info>
  /** A forked session starts from its source's measurement: its own first request replaces it. */
  readonly copy: (input: { readonly from: SessionID; readonly to: SessionID }) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vector/SessionContextBreakdown") {}

// A session's newest measurements: a request still being answered does not hide the one on screen, and an undo
// finds the one before.
const RECORDS_KEPT = 4
// Sessions whose measurements stay in memory; the rest are read back from storage.
const SESSIONS_KEPT = 200
// The newest messages a reading looks at first, so it does not load a long session to describe its last request.
const RECENT = 20
const CHARS_PER_TOKEN = 4

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const storage = yield* Storage.Service
    const provider = yield* Provider.Service
    const config = yield* Config.Service
    const flags = yield* RuntimeFlags.Service
    const events = yield* EventV2Bridge.Service
    const database = yield* Database.Service
    const scope = yield* Scope.Scope
    const cache = new Map<string, readonly Measurement[]>()
    const key = (sessionID: string) => ["session_context", sessionID]

    const remember = (sessionID: string, records: readonly Measurement[]) => {
      cache.delete(sessionID)
      cache.set(sessionID, records)
      if (cache.size > SESSIONS_KEPT) cache.delete(cache.keys().next().value!)
    }

    const load = Effect.fnUntraced(function* (sessionID: string) {
      const known = cache.get(sessionID)
      if (known) return known
      const stored = yield* storage
        .read<Stored>(key(sessionID))
        .pipe(Effect.catch(() => Effect.succeed({ records: [] as readonly Measurement[] })))
      const records = Array.isArray(stored?.records) ? stored.records : []
      remember(sessionID, records)
      return records
    })

    const save = (sessionID: string, records: readonly Measurement[]) => {
      remember(sessionID, records)
      return storage.write<Stored>(key(sessionID), { records }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("could not save the context measurement", { cause })),
        Effect.forkIn(scope),
        Effect.asVoid,
      )
    }

    const unsubscribe = yield* events.listen((event) => {
      if (event.type !== SessionV1.Event.Deleted.type) return Effect.void
      const data = event.data
      if (typeof data !== "object" || data === null || !("sessionID" in data) || typeof data.sessionID !== "string")
        return Effect.void
      cache.delete(data.sessionID)
      return storage.remove(key(data.sessionID)).pipe(Effect.ignore)
    })
    yield* Effect.addFinalizer(() => unsubscribe)

    const record = Effect.fn("SessionContextBreakdown.record")(
      function* (input: RecordInput) {
        const place = yield* InstanceState.context
        const known = yield* load(input.sessionID)
        yield* save(input.sessionID, [
          {
            messageID: input.messageID,
            fixed: measureFixed({ ...input.request, entries: input.entries, place }),
            messages: measureMessages(input.history, input.model, input.dropMedia),
          },
          ...known.filter((item) => item.messageID !== input.messageID).slice(0, RECORDS_KEPT - 1),
        ])
      },
      Effect.catchCause((cause) => Effect.logWarning("could not measure the context", { cause })),
    )

    const copy = Effect.fn("SessionContextBreakdown.copy")(function* (input: { from: SessionID; to: SessionID }) {
      const records = yield* load(input.from)
      if (records.length > 0) yield* save(input.to, records)
    })

    // Asks for the summaries alone, so a long session is not loaded to say when it was last compacted. A summary that
    // failed or was stopped replaced nothing.
    const compactedAt = Effect.fnUntraced(function* (sessionID: SessionID, kept: View) {
      const rows = yield* database.db
        .select({
          id: MessageTable.id,
          created: MessageTable.time_created,
          time: sql<number>`coalesce(json_extract(${MessageTable.data}, '$.time.completed'), json_extract(${MessageTable.data}, '$.time.created'))`,
        })
        .from(MessageTable)
        .where(
          and(
            eq(MessageTable.session_id, sessionID),
            sql`json_extract(${MessageTable.data}, '$.summary') = 1`,
            sql`json_extract(${MessageTable.data}, '$.finish') IS NOT NULL`,
            sql`json_extract(${MessageTable.data}, '$.error') IS NULL`,
          ),
        )
        .orderBy(desc(MessageTable.time_created), desc(MessageTable.id))
        .all()
        .pipe(Effect.orDie)
      return rows.find((row) => kept({ id: row.id, time: { created: row.created } }))?.time
    })

    const get = Effect.fn("SessionContextBreakdown.get")(
      function* (session: Session.Info) {
        const sessionID = session.id
        const kept = yield* view(session)
        const visible = (messages: readonly SessionV1.WithParts[]) => messages.filter((message) => kept(message.info))
        const recent = yield* MessageV2.page({ sessionID, limit: RECENT })
        const near = latest(visible(recent.items))
        const records = yield* load(sessionID)
        const direct = near && !near.compacted && records.some((item) => item.messageID === near.answer.id)
        // Newest first, as filterCompacted reads them.
        const all = direct || (!near && !recent.more) ? [] : visible(yield* MessageV2.stream(sessionID))
        const found = direct ? near : latest(all.toReversed())
        const cfg = yield* config.get()
        const auto = cfg.compaction?.auto !== false
        const limit = cfg.compaction?.max_context
        if (!found)
          return {
            state: "empty" as const,
            tokens: 0,
            input: 0,
            compact: { auto, reserved: 0, ...(limit === undefined ? {} : { limit }) },
            groups: [],
            codium: false,
          }

        const answer = found.answer
        const model = yield* provider
          .getModel(answer.providerID, answer.modelID)
          .pipe(Effect.catch(() => Effect.succeed(undefined)))
        const matched = records.find((item) => item.messageID === answer.id)
        const spoken =
          matched?.messages ??
          measureMessages(
            MessageV2.filterCompacted(all.filter((message) => MessageOrder.compare(message.info, answer) < 0)),
            model,
          )
        const input = answer.tokens.input + answer.tokens.cache.read + answer.tokens.cache.write
        const sent = leaves({ fixed: matched?.fixed ?? records[0]?.fixed, messages: spoken, input })
        const estimated = found.compacted || input === 0
        const parts = found.compacted
          ? leaves({
              fixed: matched?.fixed ?? records[0]?.fixed,
              messages: measureMessages(MessageV2.filterCompacted(all), model),
              unmeasured: sent.find((leaf) => leaf.key === "unmeasured")?.size,
            })
          : sent
        // What a token of the estimate was worth in the last request the provider counted.
        const scale = input > 0 ? input / Math.max(1, sum(sent)) : 1
        const total = estimated ? Math.round(sum(parts) * scale) : input
        // The context gauge counts the reply too: the next request sends it back.
        const used = estimated ? total : Math.max(answer.tokens.total ?? 0, input + answer.tokens.output)
        const window = model?.limit.context || undefined
        const at = auto && window && model ? usable({ cfg, model, outputTokenMax: flags.outputTokenMax }) : undefined
        const space = window === undefined ? undefined : room({ window, at, used })
        const last = found.compacted || spoken.summary > 0 ? yield* compactedAt(sessionID, kept) : undefined
        return {
          state: estimated ? ("estimated" as const) : ("measured" as const),
          tokens: used,
          input: total,
          ...(window === undefined ? {} : { window }),
          ...(space === undefined ? {} : { free: space.free }),
          compact: {
            auto,
            ...(at === undefined ? {} : { at }),
            reserved: space?.reserved ?? 0,
            ...(limit === undefined ? {} : { limit }),
            ...(last === undefined ? {} : { last }),
          },
          groups: grouped([...apportion(parts, total), { key: "reply" as const, size: used - total }]),
          last: {
            messageID: answer.id,
            providerID: answer.providerID,
            modelID: answer.modelID,
            agent: answer.agent,
            time: answer.time.created,
          },
          codium: Boolean(Billing.of(answer)),
        }
      },
      // The session was read by the caller; one deleted since has nothing left to describe.
      Effect.orDie,
      Effect.provideService(Database.Service, database),
    )

    return Service.of({ record, get, copy })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Storage.node, Provider.node, Config.node, RuntimeFlags.node, EventV2Bridge.node, Database.node],
})

type View = (info: Pick<SessionV1.Info, "id" | "time">) => boolean

/**
 * The messages an undo leaves in view. One that an undo cuts inside of stays, as its first parts do. The message it
 * starts at is read by itself, since a page of the newest messages may not hold it.
 */
const view = Effect.fnUntraced(function* (session: Session.Info) {
  const revert = session.revert
  if (!revert) return (() => true) satisfies View
  const start = yield* MessageV2.getInfo({ sessionID: session.id, messageID: revert.messageID }).pipe(Effect.option)
  const order = MessageOrder.to(Option.toArray(Option.map(start, (info) => ({ info }))), revert.messageID)
  return ((info) => order({ info }) < 0 || (revert.partID !== undefined && info.id === revert.messageID)) satisfies View
})

/** The last request the provider answered with its usage, and whether the history was compacted after it. */
function latest(messages: readonly SessionV1.WithParts[]) {
  const answers = messages.flatMap((message) => (message.info.role === "assistant" ? [message.info] : []))
  const answer = answers.findLast((info) => {
    if (info.summary) return false
    const tokens = info.tokens
    return Math.max(tokens.total ?? 0, tokens.input + tokens.output + tokens.cache.read + tokens.cache.write) > 0
  })
  if (!answer) return
  return {
    answer,
    compacted: answers.some(
      (info) => info.summary && info.finish && !info.error && MessageOrder.compare(info, answer) > 0,
    ),
  }
}

const sum = (parts: readonly { readonly size: number }[]) => parts.reduce((total, part) => total + part.size, 0)

function leaves(input: {
  fixed: Fixed | undefined
  messages: Spoken
  /** What the provider counted for a request whose prompt and tools were never measured: they are the rest of it. */
  input?: number
  unmeasured?: number
}): Leaf[] {
  const messages: Leaf[] = (["summary", "prompts", "replies", "results", "files", "notes"] as const).map((key) => ({
    key,
    size: input.messages[key],
  }))
  if (!input.fixed)
    return [
      { key: "unmeasured", size: input.unmeasured ?? Math.max(0, (input.input ?? 0) - sum(messages)) },
      ...messages,
    ]
  return [
    { key: "system", size: input.fixed.system },
    ...input.fixed.rules.map((rule) => ({ key: "rules" as const, name: rule.name, size: rule.size })),
    { key: "memory", size: input.fixed.memory },
    // What is around the list belongs to no skill.
    { key: "skills", size: Math.max(0, input.fixed.skills - sum(input.fixed.listed ?? [])) },
    ...(input.fixed.listed ?? []).map((skill) => ({ key: "skills" as const, name: skill.name, size: skill.size })),
    { key: "tools", size: input.fixed.tools.size, tools: input.fixed.tools.count },
    ...input.fixed.mcp.map((server) => ({
      key: "mcp" as const,
      name: server.name,
      size: server.size,
      tools: server.tools,
    })),
    ...messages,
  ]
}

/**
 * What is left of the window: free until auto-compact runs, then what it keeps for itself. With the used tokens the two
 * add up to the window, unless more is in use than it holds.
 */
export function room(input: { window: number; at: number | undefined; used: number }) {
  const at = Math.min(input.window, input.at ?? input.window)
  return { free: Math.max(0, at - input.used), reserved: Math.max(0, input.window - Math.max(at, input.used)) }
}

/** Whole tokens for every part that add up to `total` exactly: the largest remainders take what rounding leaves. */
export function apportion<T extends { readonly size: number }>(parts: readonly T[], total: number): T[] {
  const all = sum(parts)
  if (all <= 0) return parts.map((part) => ({ ...part, size: 0 }))
  const shares = parts.map((part) => (part.size / all) * total)
  const rest = total - shares.reduce((done, share) => done + Math.floor(share), 0)
  const raised = new Set(
    shares
      .map((share, index) => ({ index, over: share - Math.floor(share) }))
      .toSorted((a, b) => b.over - a.over)
      .slice(0, rest)
      .map((item) => item.index),
  )
  return parts.map((part, index) => ({ ...part, size: Math.floor(shares[index]) + (raised.has(index) ? 1 : 0) }))
}

function grouped(parts: readonly Leaf[]): SessionContext.Group[] {
  return [...new Set(parts.map((part) => part.key))].flatMap((key) => {
    const own = parts.filter((part) => part.key === key)
    const tokens = sum(own)
    if (tokens === 0) return []
    const tools = own.reduce((total, part) => total + (part.tools ?? 0), 0)
    const items = own
      .flatMap((part) =>
        part.name === undefined
          ? []
          : [{ name: part.name, tokens: part.size, ...(part.tools === undefined ? {} : { tools: part.tools }) }],
      )
      .toSorted((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
    return [{ key, tokens, ...(tools > 0 ? { tools } : {}), ...(items.length > 0 ? { items } : {}) }]
  })
}

/**
 * What a guest the session is open to sees of it. How much Vector remembers of the owner counts with the system prompt,
 * and the owner's rules files outside the project, whose paths lie in their home, go unnamed, as do the rules in their
 * Vector settings and every skill: a measurement does not tell the ones Vector learned from the owner's work apart.
 */
export function forGuest(info: SessionContext.Info): SessionContext.Info {
  const own = info.groups.filter((group) => group.key === "system" || group.key === "memory")
  const system = own.reduce((total, group) => total + group.tokens, 0)
  return {
    ...info,
    groups: [
      ...(system > 0 ? [{ key: "system" as const, tokens: system }] : []),
      ...info.groups
        .filter((group) => !own.includes(group))
        .map((group) => {
          if (group.key === "skills") return { key: group.key, tokens: group.tokens }
          if (group.key !== "rules" || !group.items) return group
          return {
            ...group,
            items: group.items.filter(
              (item) => item.name !== OWN_RULES && !item.name.startsWith("~/") && !path.isAbsolute(item.name),
            ),
          }
        }),
    ],
  }
}

const RULES = "Instructions from: "
const MEMORY = "<vector_memory>\n"
/** The rules in the user's own Vector settings. A repository's go by their path in it, .vector/RULES.md. */
const OWN_RULES = "RULES.md"
const SERVERS = "<mcp_instructions>\n"
const SKILLS = "Skills provide specialized instructions and workflows for specific tasks."

/** The part of a request every step sends again: the system prompt, what it carries, and the tool definitions. */
export function measureFixed(input: {
  system: readonly string[]
  tools: Record<string, Tool>
  entries: readonly string[]
  place: { directory: string; worktree: string }
}): Fixed {
  const tokens = (length: number) => length / CHARS_PER_TOKEN
  const files = input.entries.flatMap((entry) => {
    if (!entry.startsWith(RULES)) return []
    const end = entry.indexOf("\n")
    return [
      { name: ruleName(entry.slice(RULES.length, end < 0 ? undefined : end), input.place), size: tokens(entry.length) },
    ]
  })
  const digest = input.entries.filter((entry) => entry.startsWith(MEMORY)).flatMap(digestSections)
  const rules = [
    ...files,
    ...digest.flatMap((part) => (part.rule ? [{ name: part.rule, size: tokens(part.length) }] : [])),
  ]
  const memory = tokens(digest.reduce((total, part) => total + (part.rule ? 0 : part.length), 0))
  const guides = input.entries.filter((entry) => entry.startsWith(SKILLS))
  const skills = tokens(guides.reduce((total, entry) => total + entry.length, 0))
  const instructions = input.entries.filter((entry) => entry.startsWith(SERVERS)).flatMap(serverSections)
  // "invalid" answers a malformed call and is never sent.
  const tools = Object.entries(input.tools)
    .filter(([name]) => name !== "invalid")
    .map(([name, tool]) => ({ server: McpCatalog.serverOf(tool), size: tokens(toolLength(name, tool)) }))
  const own = tools.filter((tool) => tool.server === undefined)
  const servers = new Set([...tools.flatMap((tool) => tool.server ?? []), ...instructions.map((part) => part.server)])
  const mcp = [...servers].map((name) => {
    const offered = tools.filter((tool) => tool.server === name)
    const guidance = instructions.reduce((total, part) => total + (part.server === name ? part.length : 0), 0)
    return { name, size: sum(offered) + tokens(guidance), tools: offered.length }
  })
  const named = sum(rules) + memory + skills + tokens(instructions.reduce((total, part) => total + part.length, 0))
  return {
    system: Math.max(0, tokens(input.system.reduce((total, block) => total + block.length, 0)) - named),
    rules,
    memory,
    skills,
    listed: guides.flatMap(skillSections).map((skill) => ({ name: skill.name, size: tokens(skill.length) })),
    tools: { size: sum(own), count: own.length },
    mcp,
  }
}

function toolLength(name: string, tool: Tool) {
  const description = "description" in tool && typeof tool.description === "string" ? tool.description.length : 0
  // A tool the provider defines has no schema of its own, only its name and settings.
  const schema = tool.inputSchema ? asSchema(tool.inputSchema).jsonSchema : undefined
  return name.length + description + (schema ? JSON.stringify(schema).length : 0)
}

/** A rules file by its path from the project, or from the home folder when it is outside the project. */
function ruleName(source: string, place: { directory: string; worktree: string }) {
  // An address may carry a key in its query, so only where it points to is kept.
  if (URL.canParse(source) && /^https?:/i.test(source)) {
    const url = new URL(source)
    return `${url.host}${url.pathname}`
  }
  const inside = (root: string) => {
    const relative = path.relative(root, source)
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative)
      ? relative.replaceAll("\\", "/")
      : undefined
  }
  const home = inside(Global.Path.home)
  // A folder outside git reports the file system's root as its worktree.
  return (
    (place.worktree === path.parse(place.worktree).root ? undefined : inside(place.worktree)) ??
    inside(place.directory) ??
    (home ? `~/${home}` : source)
  )
}

/** The digest's sections (Brain.digest): the rules files it quotes, by name, and the memory around them. */
function digestSections(entry: string) {
  return entry.split("\n").reduce<{ rule?: string; length: number }[]>((sections, line) => {
    const length = line.length + 1
    const repository = /^Repository rules \((.+)\):$/.exec(line)?.[1]
    if (repository) return [...sections, { rule: repository, length }]
    if (/^Your rules \(RULES\.md/.test(line)) return [...sections, { rule: OWN_RULES, length }]
    if (
      /^(What the user told you about themselves \(MEMORY\.md\)|Pinned memory):$/.test(line) ||
      /^Vector also remembers \d/.test(line)
    )
      return [...sections, { length }]
    const last = sections.at(-1)
    if (!last) return [{ length }]
    return [...sections.slice(0, -1), { ...last, length: last.length + length }]
  }, [])
}

/** Each skill in the list the system prompt carries (Skill.fmt). Its description is escaped, so it closes no tag. */
function skillSections(entry: string) {
  return [...entry.matchAll(/^ {2}<skill>\n {4}<name>(.*)<\/name>\n[\s\S]*?^ {2}<\/skill>\n/gm)].map((match) => ({
    name: match[1],
    length: match[0].length,
  }))
}

/** What each connected server adds to the system prompt (SystemPrompt.mcp). */
function serverSections(entry: string) {
  return [...entry.matchAll(/^ {2}<server name="([^"]*)">\n[\s\S]*?^ {2}<\/server>/gm)].map((match) => ({
    server: match[1],
    length: match[0].length,
  }))
}

const READING = ["Called the Read tool with the following input: ", "Reading MCP resource: "]
const UNREAD = ["Read tool failed to read ", "Failed to read MCP resource ", "[Binary MCP resource "]

/** The conversation as MessageV2.toModelMessagesEffect sends it, by who or what put it there. */
export function measureMessages(
  history: readonly SessionV1.WithParts[],
  model: Provider.Model | undefined,
  dropMedia?: ReadonlySet<string>,
): Spoken {
  const sizes = history.flatMap((message) =>
    message.info.role === "user"
      ? userSizes(message.parts, model)
      : MessageV2.withheld(message.info, message.parts)
        ? []
        : assistantSizes(message.parts, message.info.summary === true, model, dropMedia),
  )
  const total = (key: keyof Spoken) => sum(sizes.filter((item) => item.key === key))
  return {
    summary: total("summary"),
    prompts: total("prompts"),
    replies: total("replies"),
    results: total("results"),
    files: total("files"),
    notes: total("notes"),
  }
}

type Size = { readonly key: keyof Spoken; readonly size: number }

function userSizes(parts: readonly SessionV1.Part[], model: Provider.Model | undefined): Size[] {
  const reading = (part: SessionV1.Part | undefined) =>
    part?.type === "text" && part.synthetic === true && READING.some((prefix) => part.text.startsWith(prefix))
  return parts.flatMap((part, index): Size[] => {
    if (part.type === "text") {
      if (part.ignored) return []
      const size = part.text.length / CHARS_PER_TOKEN
      if (!part.synthetic) return [{ key: "prompts", size }]
      // An attached text file is sent as the call that read it, then its content.
      const attached =
        reading(part) || reading(parts[index - 1]) || UNREAD.some((prefix) => part.text.startsWith(prefix))
      return [{ key: attached ? "files" : "notes", size }]
    }
    if (part.type === "file" && part.mime !== "text/plain" && part.mime !== "application/x-directory")
      return [{ key: "files", size: mediaTokens(part, model) }]
    return []
  })
}

function assistantSizes(
  parts: readonly SessionV1.Part[],
  summary: boolean,
  model: Provider.Model | undefined,
  dropMedia: ReadonlySet<string> | undefined,
): Size[] {
  return parts.flatMap((part): Size[] => {
    if (part.type === "text" || part.type === "reasoning")
      return [{ key: summary ? "summary" : "replies", size: part.text.length / CHARS_PER_TOKEN }]
    if (part.type !== "tool") return []
    const call = part.tool.length + JSON.stringify(part.state.input ?? {}).length
    if (part.state.status === "error")
      return [{ key: "results", size: (call + part.state.error.length) / CHARS_PER_TOKEN }]
    if (part.state.status !== "completed") return [{ key: "results", size: call / CHARS_PER_TOKEN }]
    if (part.state.time.compacted)
      return [{ key: "results", size: (call + "[Old tool result content cleared]".length) / CHARS_PER_TOKEN }]
    const media = dropMedia?.has(part.id) ? [] : (part.state.attachments ?? [])
    return [
      {
        key: "results",
        size:
          (call + part.state.output.length) / CHARS_PER_TOKEN +
          media.reduce((total, attachment) => total + mediaTokens(attachment, model), 0),
      },
    ]
  })
}

// Roughly what a page of a PDF costs a model against what it takes on disk. The scale to the provider's count corrects
// the rest.
const BYTES_PER_DOCUMENT_TOKEN = 50
const MAX_DOCUMENT_TOKENS = 100_000

function mediaTokens(part: { mime: string; url: string }, model: Provider.Model | undefined) {
  if (part.mime.startsWith("image/"))
    return model ? SessionCompaction.imageTokens(model, SessionCompaction.imageSize(part.url)) : 1_500
  return Math.min(MAX_DOCUMENT_TOKENS, (part.url.length * 0.75) / BYTES_PER_DOCUMENT_TOKEN)
}

export * as SessionContextBreakdown from "./context-breakdown"
