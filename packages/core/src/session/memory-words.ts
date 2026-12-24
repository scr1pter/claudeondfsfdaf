export * as MemoryWords from "./memory-words"

import type { SessionV1 } from "../v1/session"

// Sessions name memory by id and never hold its words, so that what is forgotten, put away or edited does not go on in
// old sessions. An earlier version saved the words of the repository's memory with recall, memory-tool results and files.
// Nothing rewrites those sessions on disk; whatever reads their parts takes the words out here.

/** Metadata key of the synthetic part that carries a request message's recalled memory. */
export const RECALL = "vector.memory.recall"

/**
 * Metadata key of the repository's entries a tool result showed: `{ id, status, detail }[]`. The transcript keeps a
 * placeholder for each, never its words, so that what is forgotten does not stay in the session. Each request fills in
 * what the entry says by then. `status` is what it had when it was shown, `detail` whether its evidence came with it.
 */
export const ENTRIES = "vector.memory.entries"

/** The memory that came with a file is recorded in the read's `loaded` metadata as `memory:<id>,<id>`. */
export const LOADED = "memory:"

/** The placeholder one of the repository's memory entries is saved as. */
export function entry(id: string) {
  return `[${id}] (repository memory)`
}

/** The placeholder a personal entry, or one learned from a private document, is saved as. */
export function personal(id: string) {
  return `[${id}] (personal memory)`
}

/** The kind of each repository entry recalled, which the timeline names: `- [m3k2a7] lesson (src): …` is a lesson. */
export function kinds(shared: string | undefined) {
  const found = [...(shared ?? "").matchAll(/^- \[([a-z0-9]+)\] ([a-z-]+)/gm)]
  return found.length ? { kinds: Object.fromEntries(found.map((match) => [match[1], match[2]])) } : {}
}

/** A saved part as this version saves it: with ids where an earlier one kept the words of the repository's memory. */
export function saved(part: SessionV1.Part): SessionV1.Part {
  if (part.type === "text") return part.synthetic ? savedText(part) : part
  if (part.type !== "tool" || part.state.status !== "completed") return part
  const state = part.state
  if (part.tool === "read") {
    const read = withFile(state.output)
    return read.text === state.output ? part : { ...part, state: { ...state, output: read.text } }
  }
  if (part.tool !== "memory" || !state.metadata || ENTRIES in state.metadata) return part
  const shown = found(state.output, state.metadata) ?? written(state.output)
  if (!shown) return part
  return {
    ...part,
    state: { ...state, output: shown.output, metadata: { ...state.metadata, [ENTRIES]: shown.entries } },
  }
}

/** The entry an agent's own call to the memory tool wrote, and the words it was saved with. */
export function own(part: SessionV1.Part) {
  if (part.type !== "tool" || part.tool !== "memory" || part.state.status !== "completed") return undefined
  const { input, metadata } = part.state
  if (typeof input.text !== "string" || typeof metadata?.id !== "string") return undefined
  if (input.action !== "add" && input.action !== "update") return undefined
  const learned: { scope?: unknown; private?: unknown; text?: unknown } = Object(metadata.learned)
  return {
    id: metadata.id,
    text: typeof learned.text === "string" ? learned.text : input.text.replace(/\s+/g, " ").trim(),
    personal: input.scope === "personal" || learned.scope === "personal" || learned.private === true,
  }
}

/** The agent's own call to the memory tool with `text` in place of what it wrote, and without the quote it gave. */
export function rewritten(part: SessionV1.Part, text: string): SessionV1.Part {
  if (part.type !== "tool" || part.state.status !== "completed") return part
  const { quote: _, ...input } = part.state.input
  return { ...part, state: { ...part.state, input: { ...input, text } } }
}

/**
 * A part as it leaves the session, in a copy, an export, a share or a summary, where nothing takes the words out later:
 * what the agent itself wrote to memory goes as an id too.
 */
export function leaving(part: SessionV1.Part): SessionV1.Part {
  const wrote = own(part)
  if (!wrote) return saved(part)
  const placeholder = wrote.personal ? personal(wrote.id) : entry(wrote.id)
  const next = saved(rewritten(part, placeholder))
  if (next.type !== "tool" || next.state.status !== "completed") return next
  const learned: unknown = next.state.metadata?.learned
  if (!learned || typeof learned !== "object" || !("text" in learned)) return next
  // The line that says what was learned has words of its own for an entry without any.
  const { text: _, ...rest } = learned
  return { ...next, state: { ...next.state, metadata: { ...next.state.metadata, learned: rest } } }
}

function savedText(part: SessionV1.TextPart): SessionV1.Part {
  const recall: unknown = part.metadata?.[RECALL]
  if (recall && typeof recall === "object")
    return part.text === ""
      ? part
      : { ...part, text: "", metadata: { ...part.metadata, [RECALL]: { ...kinds(part.text), ...recall } } }
  const read = withFile(part.text)
  if (read.text === part.text) return part
  return {
    ...part,
    text: read.text,
    metadata: {
      ...part.metadata,
      read: { ...Object(part.metadata?.read), loaded: [`${LOADED}${read.ids.join(",")}`] },
    },
  }
}

// The memory that came with a file: a heading and a line for each entry, up to the next note or the end of the notes.
// A file's own lines are numbered, so none of them starts as the heading does.
const WITH_FILE =
  /^(Vector's memory for .+ \(rules bind; the rest is advisory\):)\n([\s\S]*?)(?=\n\n|\n<\/system-reminder>|(?![\s\S]))/gm

function withFile(text: string) {
  if (!text.includes("Vector's memory for ")) return { text, ids: [] }
  const ids: string[] = []
  return {
    text: text.replace(WITH_FILE, (whole, heading: string, lines: string) => {
      const named = [...lines.matchAll(/^- \[([a-z0-9]+)\] /gm)].flatMap((match) => match[1] ?? [])
      if (named.length === 0) return whole
      ids.push(...named)
      return [heading, ...named.map((id) => `- ${entry(id)}`)].join("\n")
    }),
    ids,
  }
}

// What a search or a get found: `[m3k2a7] lesson: …` for each entry of the repository. A search has a line for each,
// beside the placeholders of personal memory and documents; a get has one entry and its evidence.
function found(output: string, metadata: Record<string, unknown>) {
  if (metadata.action !== "search" && metadata.action !== "get") return undefined
  const lines = output.split("\n").flatMap((line) => {
    const id = /^\[([mf][a-z0-9]+)\] /.exec(line)?.[1] ?? /^\[([a-z0-9]+)\] \(document\)$/.exec(line)?.[1]
    if (!id) return []
    return [{ id, line, words: !/^\[[a-z0-9]+\] \((personal memory|document)\)$/.test(line) }]
  })
  const detail = metadata.action === "get"
  const shown = lines.filter((item) => item.words && (!detail || item.id === metadata.id))
  if (shown.length === 0) return undefined
  return {
    output: (detail ? shown : lines).map((item) => (item.words ? entry(item.id) : item.line)).join("\n"),
    entries: shown.map((item) => ({ id: item.id, status: "active", ...(detail ? { detail } : {}) })),
  }
}

// What a write said of an entry memory already had, in quotes: `Already known as m3k2a7: "…"`.
const QUOTED = /\b(Related|replacing|as) ([a-z0-9]+)(, put away|, waiting for the user's review)?: "[\s\S]*"/

function written(output: string) {
  const match = QUOTED.exec(output)
  if (!match?.[2]) return undefined
  const status =
    match[1] === "replacing" ? "superseded" : !match[3] ? "active" : match[3] === ", put away" ? "archived" : "proposed"
  return {
    output: output.replace(match[0], () => `${match[1]} ${match[2]}${match[3] ?? ""}: ${entry(match[2]!)}`),
    entries: [{ id: match[2], status }],
  }
}
