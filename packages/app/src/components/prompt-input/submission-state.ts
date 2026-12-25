import { type ContextItem, type Prompt, type usePrompt } from "@/context/prompt"

type PromptTarget = ReturnType<ReturnType<typeof usePrompt>["capture"]>

// How many characters refused messages have put in front of each box so far. A message on its way counts from its start.
const fronts = new WeakMap<object, number>()

/** Says that a refused message came back in front of what the box held: `now` is what it holds with it. */
export const cameInFront = (box: object, held: Prompt, now: Prompt) =>
  void fronts.set(box, (fronts.get(box) ?? 0) + promptWords(now).length - promptWords(held).length)

export function createPromptSubmissionState(input: {
  target: PromptTarget
  prompt: Prompt
  context: (ContextItem & { key: string })[]
}) {
  // Where the message stands until it leaves: the box it was written in, then that of the session made for it.
  let box = input.target
  let front = fronts.get(box) ?? 0
  let target = input.target
  // The session's box holds the words of the first one from the start, or only what is written in that one is in it.
  let copied: Prompt | undefined
  let out = false
  let cleared: Prompt | undefined
  // What the person wrote on behind the message while it was on its way, now without the message.
  let continued: string | undefined
  /** What somebody wrote in the session's box itself, without the copy of the words that still stand in the first one. */
  const own = () => {
    const now = target.current()
    if (blank(now) || same(now, copied ?? input.prompt)) return undefined
    return copied ? (without(now, copied) ?? now) : now
  }

  return {
    prompt: input.prompt,
    context: input.context,
    target: () => target,
    /** The box the words stand in. */
    box: () => box,
    /**
     * Takes what was sent out of the box it stands in. `left`: what was written there since Enter; it stays, or is
     * dropped with `keep: false`. `used`: the new session's page was open already, with words in its box; they stay.
     * `caret`: where the person writes now, when it is not where they last did.
     */
    clear(options?: { keep?: boolean; caret?: number }): { left?: Prompt; used: boolean } {
      const now = box.current()
      const refused = around(now, input.prompt, (fronts.get(box) ?? 0) - front)
      const behind = refused || same(now, input.prompt) ? undefined : without(now, input.prompt)
      const words = same(now, input.prompt) ? undefined : (refused ?? behind ?? now)
      const rest = words && !blank(words) ? words : undefined
      const there = box === target ? undefined : own()
      const stays = options?.keep === false ? undefined : rest
      continued = stays && behind ? promptWords(behind) : undefined
      const cursor = options?.caret ?? box.cursor() ?? promptWords(now).length
      if (stays) box.set(stays, behind ? Math.max(0, cursor - promptWords(input.prompt).length) : cursor)
      if (!stays) box.reset()
      if (there && copied) target.set(there, promptWords(there).length)
      if (box !== target && !there) target.reset()
      cleared = there || (stays && box === target) ? undefined : target.current()
      out = true
      return { left: rest, used: !!there }
    },
    /**
     * The box a new session was started from stays on screen until the session's page is drawn. What it holds by then
     * goes into the session's box, with the caret (`caret`, or where the person last wrote). A message that still waits
     * goes along, and leaves from there. False: the person had written nothing there since.
     */
    carry(caret?: number) {
      if (box === target) return false
      const sent = new Set(input.context.map((item) => item.key))
      box.context
        .items()
        .filter((item) => !sent.has(item.key))
        .forEach(target.context.add)
      const now = box.current()
      const cursor = caret ?? box.cursor() ?? promptWords(now).length
      if (!out) {
        const written = own()
        const more = !blank(now) && !same(now, input.prompt)
        // What is in the session's box itself came later, but for a message, which came back there.
        target.set(written ? inFront(now, written, blank(now) ? "" : "\n") : now, cursor)
        box.reset()
        box = target
        front = fronts.get(target) ?? 0
        return more
      }
      if (!box.dirty()) return false
      const first = target.dirty() ? target.current() : undefined
      target.set(first ? inFront(first, now) : now, first ? promptWords(first).length + 1 + cursor : cursor)
      box.reset()
      return true
    },
    /**
     * The session is made: `next` is its box. `copy`: it holds the words from now on too, as those of the first box are
     * no longer kept once its session is there, and the app can end before the message has left.
     */
    retarget(next: PromptTarget, copy = false) {
      input.context.forEach(next.context.add)
      target = next
      if (!copy || next === box) return
      next.set(box.current(), box.cursor())
      copied = next.current()
    },
    /** Whether the session's box holds words of its own beside the first one's. */
    shared: () => box !== target && !!own(),
    current: (value: PromptTarget) => target === value,
    /** What the box holds after a refusal: the message, in front of anything written since (`joined`). */
    restore(): {
      target: PromptTarget
      prompt: Prompt
      context: (ContextItem & { key: string })[]
      joined?: boolean
    } {
      const now = target.current()
      const own = { target, prompt: input.prompt, context: input.context }
      // A picture that stood beside a command stayed there, and comes back with it.
      const pictures = new Set(input.prompt.flatMap((part) => (part.type === "image" ? [part.id] : [])))
      const newer = now.filter((part) => part.type !== "image" || !pictures.has(part.id))
      if (same(now, input.prompt) || now === cleared || blank(newer)) return own
      if (cleared === undefined && continued === undefined && box.current() === input.prompt) return own
      const on = continued && promptWords(now).startsWith(continued)
      return { ...own, prompt: inFront(input.prompt, now, on ? "" : "\n"), joined: true }
    },
  }
}

/** The editor writes an equal prompt again now and then (a caret move, a redraw): that is nothing new. */
export const same = (a: Prompt, b: Prompt) =>
  a === b ||
  (a.length === b.length &&
    a.every((part, index) => {
      const other = b[index]!
      if (part.type === "image" || other.type === "image")
        return part.type === "image" && other.type === "image" && part.id === other.id
      return part.type === other.type && part.content === other.content
    }))

export const blank = (prompt: Prompt) => prompt.every((part) => part.type === "text" && !part.content.trim())

export const promptWords = (prompt: Prompt) => prompt.map((part) => ("content" in part ? part.content : "")).join("")

/** What the person wrote into the box, without the message an undo put there before (one of `held`). Undefined: nothing. */
export function ownWords(now: Prompt, held: readonly Prompt[]): Prompt | undefined {
  const words = promptWords(now)
  const shown = held
    .filter((message) => !blank(message))
    .flatMap((message) => {
      const text = promptWords(message).trimEnd()
      // Written on in its own last line, it is the person's by now.
      const gap = words.startsWith(text) ? words.slice(text.length).match(/^\s*(\n|$)/) : null
      return gap ? [{ message, text, from: text.length + gap[0].length }] : []
    })
    .toSorted((a, b) => b.text.length - a.text.length)[0]
  const own = shown ? cut(now, shown.message, shown.from) : now
  return blank(own) ? undefined : own
}

/** What stands behind the sent message. Undefined when the box does not start with it any more. */
function without(newer: Prompt, sent: Prompt): Prompt | undefined {
  if (!promptWords(newer).startsWith(promptWords(sent))) return undefined
  return cut(newer, sent, promptWords(sent).length)
}

/** What stands around it, where a message refused meanwhile came back in front of it: `front` characters. */
function around(newer: Prompt, sent: Prompt, front: number): Prompt | undefined {
  const words = promptWords(newer)
  if (front <= 0 || !words.startsWith(promptWords(sent), front)) return undefined
  return cut(newer, sent, front + promptWords(sent).length, words[front - 1] === "\n" ? front - 1 : front)
}

/** The words before `to` and from `from` on, and the images that were not sent. */
function cut(newer: Prompt, sent: Prompt, from: number, to = 0): Prompt {
  const images = new Set(sent.flatMap((part) => (part.type === "image" ? [part.id] : [])))
  let at = 0
  const rest = newer.flatMap((part): Prompt => {
    if (part.type === "image") return images.has(part.id) ? [] : [part]
    const start = at
    at += part.content.length
    const content = part.content.slice(0, Math.max(0, to - start)) + part.content.slice(Math.max(0, from - start))
    if (!content) return []
    // A pill is whole or not there; only text can have been written on.
    if (part.type !== "text" && content !== part.content) return [{ type: "text", content, start: 0, end: 0 }]
    return [{ ...part, content }]
  })
  return placed(
    rest.some((part) => part.type !== "image") ? rest : [{ type: "text", content: "", start: 0, end: 0 }, ...rest],
  )
}

/** Two prompts in one box, by default on lines of their own. */
export function inFront(first: Prompt, second: Prompt, between = "\n"): Prompt {
  return placed([
    ...first,
    ...(between ? [{ type: "text" as const, content: between, start: 0, end: 0 }] : []),
    ...second,
  ])
}

/** Every part at its place in the words, and images last, as everywhere in a prompt. */
function placed(parts: Prompt): Prompt {
  let at = 0
  const inline = parts.flatMap((part): Prompt => {
    if (part.type === "image") return []
    const start = at
    at += part.content.length
    return [{ ...part, start, end: at }]
  })
  return [...inline, ...parts.filter((part) => part.type === "image")]
}
