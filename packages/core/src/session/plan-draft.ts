export * as PlanDraft from "./plan-draft"

import { Option, Schema } from "effect"
import { SessionPlan } from "@vectordevai/schema/session-plan"

// A model that never stops writing must not make this read for ever.
const MAX = 100_000

const decode = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)

/**
 * Reads the input of `plan_write` while it is written. Give it each piece as it comes; it answers when a title, a goal
 * or a step was finished in it, with everything finished so far. A half-written string or step is never in an answer.
 * `inside` turns a path into the one the saved plan will have, or drops it.
 */
export function reader(inside: (path: string) => string | undefined) {
  const at = { text: "", open: "", quoted: false, escaped: false, value: false, last: "", full: false }
  return (piece: string): SessionPlan.Draft | undefined => {
    if (at.full) return undefined
    // Past the end it stays stopped: a later, smaller piece would follow a gap.
    if (at.text.length + piece.length > MAX) {
      at.full = true
      return undefined
    }
    const from = at.text.length
    at.text += piece
    // Where the last finished thing in this piece ends, and what closes the JSON there.
    let end: { at: number; close: string } | undefined
    for (let index = from; index < at.text.length; index++) {
      const char = at.text[index]!
      if (at.quoted) {
        const plain = !at.escaped
        at.escaped = plain && char === "\\"
        if (!plain || char !== '"') continue
        at.quoted = false
        at.last = char
        if (at.value && at.open === "{") end = { at: index + 1, close: "}" }
        continue
      }
      if (/\s/.test(char)) continue
      if (char === '"') {
        at.quoted = true
        // A key is no value: only what follows a colon is.
        at.value = at.last === ":"
      }
      if (char === "{" || char === "[") at.open += char
      if (char === "}" || char === "]") {
        at.open = at.open.slice(0, -1)
        if (at.open === "{[") end = { at: index + 1, close: "]}" }
        if (at.open === "{") end = { at: index + 1, close: "}" }
        if (at.open === "") {
          end = { at: index + 1, close: "" }
          break
        }
      }
      at.last = char
    }
    if (!end) return undefined
    const draft = Option.getOrUndefined(
      Option.flatMap(decode(at.text.slice(0, end.at) + end.close), (value) => known(value, inside)),
    )
    // No plan holds more steps, so there is nothing more to show.
    at.full = draft?.steps.length === SessionPlan.LIMITS.steps
    return draft
  }
}

function known(input: unknown, inside: (path: string) => string | undefined): Option.Option<SessionPlan.Draft> {
  if (!record(input)) return Option.none()
  const limits = SessionPlan.LIMITS
  const title = words(input.title, limits.title)
  const goal = words(input.goal, limits.text)
  const steps = list(input.steps)
    .flatMap((step) => {
      const name = words(step.title, limits.title)
      if (!name) return []
      return [
        {
          title: name,
          description: words(step.description, limits.text) ?? "",
          files: list(step.files)
            .flatMap((file) => {
              const path =
                typeof file.path === "string" && file.path.length <= limits.text ? inside(file.path) : undefined
              return path ? [{ path, isNew: file.isNew === true }] : []
            })
            .slice(0, limits.files),
          substeps: list(step.substeps)
            .flatMap((item) => {
              const text = words(item.text, limits.text)
              return text ? [{ text, ...(item.command === true ? { command: true } : {}) }] : []
            })
            .slice(0, limits.substeps),
        },
      ]
    })
    .slice(0, limits.steps)
    // The saved plan gives every step its own id; until then its place is one.
    .map((step, index) => ({ id: `draft_${index + 1}`, ...step }))
  if (!title && !goal && !steps.length) return Option.none()
  return Option.some({ ...(title ? { title } : {}), ...(goal ? { goal } : {}), steps })
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)

const list = (value: unknown) => (Array.isArray(value) ? value.filter(record) : [])

const words = (value: unknown, limit: number) =>
  typeof value === "string" ? value.trim().slice(0, limit) || undefined : undefined
