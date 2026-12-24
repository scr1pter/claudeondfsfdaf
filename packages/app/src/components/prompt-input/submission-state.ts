import type { ContentPart, ContextItem, Prompt, usePrompt } from "@/context/prompt"
import { isPromptEqual, promptLength } from "./history"

type PromptTarget = ReturnType<ReturnType<typeof usePrompt>["capture"]>

export function createPromptSubmissionState(input: {
  target: PromptTarget
  prompt: Prompt
  context: (ContextItem & { key: string })[]
}) {
  const initial = input.target
  let target = input.target
  let cleared: Prompt | undefined
  let prompt = input.prompt

  return {
    prompt: input.prompt,
    context: input.context,
    target: () => target,
    /** Empties the box of what was sent. What was typed behind it while it was on its way stays there, and is returned. */
    clear() {
      const now = initial.current()
      const next = typedBehind(input.prompt, now)
      if (initial !== target) initial.reset()
      target.reset()
      if (next) initial.set(next, promptLength(next))
      if (next && initial === target) prompt = now
      cleared = target.current()
      return next
    },
    retarget(next: PromptTarget) {
      input.context.forEach(next.context.add)
      target = next
    },
    current: (value: PromptTarget) => target === value,
    /**
     * The box a new session was started from stays on screen until the session's page is drawn. What was written there
     * after its message went out goes into the session's box, behind anything that is in it. False: nothing was.
     */
    carry() {
      if (initial === target || !initial.dirty()) return false
      const words = initial.current()
      const behind = (first: Prompt): Prompt => {
        const at = promptLength(first)
        const line = { type: "text" as const, content: "\n", start: at, end: at + 1 }
        return [...first, line, ...words.map((part) => moved(part, at + 1))]
      }
      const waiting = target.current() === cleared
      const next = target.dirty() ? behind(target.current()) : words
      target.set(next, promptLength(next))
      initial.reset()
      // The message may still fail, and then comes back in front of these words.
      if (waiting) prompt = behind(input.prompt)
      if (waiting) cleared = target.current()
      return true
    },
    restore() {
      if (cleared !== undefined && target.current() !== cleared) return
      return { target, prompt, context: input.context }
    },
  }
}

/** What `now` holds behind `sent`; nothing when what was sent was changed itself. */
function typedBehind(sent: Prompt, now: Prompt): Prompt | undefined {
  const written = (parts: Prompt) => parts.filter((part) => part.type !== "image")
  const before = written(sent)
  const after = written(now)
  const last = before.at(-1)
  const grown = after[before.length - 1]
  const same = last?.type === "text" ? before.length - 1 : before.length
  if (!isPromptEqual(before.slice(0, same), after.slice(0, same))) return
  if (last?.type === "text" && !(grown?.type === "text" && grown.content.startsWith(last.content))) return
  const words = last?.type === "text" && grown?.type === "text" ? grown.content.slice(last.content.length) : ""
  const rest: ContentPart[] = [
    ...(words ? [{ type: "text" as const, content: words, start: 0, end: words.length }] : []),
    ...after.slice(before.length).map((part) => moved(part, -promptLength(before))),
    ...now.filter(
      (part) => part.type === "image" && !sent.some((item) => item.type === "image" && item.id === part.id),
    ),
  ]
  if (rest.every((part) => part.type === "text" && !part.content.trim())) return
  return rest
}

const moved = (part: ContentPart, by: number): ContentPart =>
  part.type === "image" ? part : { ...part, start: part.start + by, end: part.end + by }
