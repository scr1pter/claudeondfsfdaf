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
  const initial = input.target
  const front = fronts.get(initial) ?? 0
  let target = input.target
  let cleared: Prompt | undefined
  // What the person wrote on behind the message while it was on its way, now without the message.
  let continued: string | undefined
  let refused = false

  return {
    prompt: input.prompt,
    context: input.context,
    target: () => target,
    /**
     * Takes what was sent out of the box it was written in. `left`: what was written there since Enter; it stays, or is
     * dropped with `keep: false`. `used`: the new session's page was open already, with words in its box; they stay.
     */
    clear(options?: { keep?: boolean }): { left?: Prompt; used: boolean } {
      const now = initial.current()
      const beside = around(now, input.prompt, (fronts.get(initial) ?? 0) - front)
      const behind = beside || same(now, input.prompt) ? undefined : without(now, input.prompt)
      const words = same(now, input.prompt) ? undefined : (beside ?? behind ?? now)
      const left = words && !blank(words) ? words : undefined
      const there = target.current()
      const used = initial !== target && !blank(there) && !same(there, input.prompt)
      const stays = options?.keep === false ? undefined : left
      continued = stays && behind ? promptWords(behind) : undefined
      const cursor = initial.cursor() ?? promptWords(now).length
      if (stays) initial.set(stays, behind ? Math.max(0, cursor - promptWords(input.prompt).length) : cursor)
      if (!stays) initial.reset()
      if (initial !== target && !used) target.reset()
      cleared = used || (stays && initial === target) ? undefined : target.current()
      return { left, used }
    },
    /**
     * The box a new session was started from stays on screen until the session's page is drawn. What it holds by then
     * goes into the session's box: behind the first message, if that came back, and in front of anything else, which was
     * typed on there since. False: it held no words.
     */
    carry() {
      if (initial === target) return false
      const sent = new Set(input.context.map((item) => item.key))
      initial.context
        .items()
        .filter((item) => !sent.has(item.key))
        .forEach(target.context.add)
      if (!initial.dirty()) return false
      const words = initial.current()
      const typed = target.dirty() && !refused ? target.current() : undefined
      const behind = target.dirty() ? inFront(target.current(), words) : words
      const next = typed ? inFront(words, typed, "") : behind
      // A message can be on its way from the session's box already.
      if (typed) cameInFront(target, typed, next)
      // The caret stays with what is typed now.
      const after = typed ? promptWords(typed).length - (target.cursor() ?? promptWords(typed).length) : 0
      target.set(next, promptWords(next).length - after)
      initial.reset()
      return true
    },
    retarget(next: PromptTarget) {
      input.context.forEach(next.context.add)
      target = next
    },
    current: (value: PromptTarget) => target === value,
    /** What the box holds after a refusal: the message, in front of anything written since (`joined`). */
    restore(): {
      target: PromptTarget
      prompt: Prompt
      context: (ContextItem & { key: string })[]
      joined?: boolean
    } {
      refused = true
      const now = target.current()
      const own = { target, prompt: input.prompt, context: input.context }
      // A picture that stood beside a command stayed there, and comes back with it.
      const pictures = new Set(input.prompt.flatMap((part) => (part.type === "image" ? [part.id] : [])))
      const newer = now.filter((part) => part.type !== "image" || !pictures.has(part.id))
      if (same(now, input.prompt) || now === cleared || blank(newer)) return own
      if (cleared === undefined && continued === undefined && initial.current() === input.prompt) return own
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

const blank = (prompt: Prompt) => prompt.every((part) => part.type === "text" && !part.content.trim())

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
