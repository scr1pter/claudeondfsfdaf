// BT07A-14 (deviations BT07a item 14): a desktop Brain run gives its model the Brain context its owner approved, and a
// reply can quote it. The run's own posting check (SessionPosting.headless) screens against the runner's Brain, which
// never holds that context, so this screen drops what repeats it, the way the posting check drops repeated memory: the
// whole sentence goes. It reads only the exact approved bytes the run opened (the run bundle file the block is built
// from), and it is pure: no core Brain module graph and no session posting module.

/** An approved sentence this long or longer matches wherever a sentence holds it; a shorter one must equal it. */
export const MATCH_CHARS = 24

/**
 * A screen over the approved bundle's bytes: each text it is given comes back without the sentences that repeat the
 * approved memory entries' and skills' prose (an entry's text, a skill's text, description and procedure). A skill's
 * name, checks and commands and the insight rows are left out of the match: they are identifiers, command lines and
 * figures that a run's own evidence repeats legitimately. Bytes that do not decode as a run bundle fail closed: every
 * text comes back empty.
 */
export function approvedScreen(approved: Uint8Array): (text: string) => string {
  const sentences = approvedSentences(approved)
  if (!sentences) return () => ""
  return (text) =>
    spans(text)
      .filter((span) => !repeats(normalize(span), sentences))
      .join("")
}

/** The approved screen over a run's title, body and comment: an absent part stays absent, every other is screened. */
export function screenApproved(parts: readonly (string | undefined)[], approved: Uint8Array): (string | undefined)[] {
  const screen = approvedScreen(approved)
  return parts.map((part) => (part === undefined ? undefined : screen(part)))
}

type Sentences = { long: readonly string[]; short: ReadonlySet<string> }

function approvedSentences(bytes: Uint8Array): Sentences | undefined {
  const value = decode(bytes)
  const memory = record(value) ? value.memory : undefined
  if (!record(memory) || !Array.isArray(memory.entries)) return undefined
  const skills = memory.skills === undefined ? [] : memory.skills
  if (!Array.isArray(skills)) return undefined
  const texts: string[] = []
  for (const item of [...memory.entries, ...skills]) {
    if (!record(item)) return undefined
    if (typeof item.text === "string") texts.push(item.text)
    const skill = item.skill
    if (record(skill))
      for (const field of [skill.description, skill.procedure]) if (typeof field === "string") texts.push(field)
  }
  const found = texts.flatMap((text) => spans(text).map(normalize)).filter((sentence) => sentence.length > 0)
  return {
    long: [...new Set(found.filter((sentence) => sentence.length >= MATCH_CHARS))],
    short: new Set(found.filter((sentence) => sentence.length < MATCH_CHARS)),
  }
}

function decode(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  } catch {
    return undefined
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function repeats(sentence: string, approved: Sentences) {
  if (!sentence) return false
  return approved.short.has(sentence) || approved.long.some((entry) => sentence.includes(entry))
}

/**
 * The spans of a text, which together are the whole text, so the kept ones join back with its layout. A sentence ends
 * at a line break (kept as a span of its own), or after `.`, `!` or `?` before whitespace, which stays with it.
 */
export function spans(text: string): string[] {
  const out: string[] = []
  let start = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (char === "\n") {
      if (index > start) out.push(text.slice(start, index))
      out.push("\n")
      start = index + 1
      continue
    }
    if ((char === "." || char === "!" || char === "?") && /[^\S\n]/.test(text[index + 1] ?? "")) {
      let end = index + 1
      while (end < text.length && /[^\S\n]/.test(text[end]!)) end++
      out.push(text.slice(start, end))
      start = end
      index = end - 1
    }
  }
  if (start < text.length) out.push(text.slice(start))
  return out
}

// What two sentences are compared as: whitespace runs as one space, no list or quote marker in front, no closing
// punctuation, and lower case.
function normalize(span: string) {
  return span
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[>*+-]+\s*/, "")
    .replace(/[.!?]+$/, "")
    .trim()
    .toLowerCase()
}

export * as GithubBrainScreen from "./github.brain-screen"
