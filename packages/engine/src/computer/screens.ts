import type { SessionV1 } from "@vectordevai/core/v1/session"
import { WebFence } from "@vectordevai/core/research/fence"
import { ComputerScreenshots } from "@vectordevai/core/util/computer-screenshots"
import type { Provider } from "@/provider/provider"
import { ComputerAvailability } from "./availability"
import type { ComputerScale } from "./scale"

/**
 * A frame is for the chosen model, never a helper. A model whose training policy permits using it gets one, and the
 * words Hands read from the screen, only where the person said so (ComputerAvailability.training).
 */
export function replay(
  messages: readonly SessionV1.WithParts[],
  model: Pick<Provider.Model, "freeModel">,
  options?: { helper?: boolean; training?: boolean },
): SessionV1.WithParts[] {
  if (ComputerAvailability.mayTrain(model) && options?.training !== true)
    return ComputerScreenshots.stripHistory(messages).map((message) => ({
      ...message,
      parts: message.parts.map(unread),
    }))
  return options?.helper ? ComputerScreenshots.stripHistory(messages) : [...messages]
}

/** Whether anything Hands saw stands in these messages. */
export function seen(messages: readonly SessionV1.WithParts[]) {
  return messages.some((message) => message.parts.some((part) => part.type === "tool" && part.tool === "computer"))
}

/** A step of Hands without the screen's text: in its result, or in what a step that was cut off had got so far. */
function unread(part: SessionV1.Part): SessionV1.Part {
  if (part.type !== "tool" || part.tool !== "computer") return part
  if (part.state.status === "completed")
    return { ...part, state: { ...part.state, output: withoutReading(part.state.output) } }
  if (part.state.status !== "error") return part
  const got = part.state.metadata?.output
  return {
    ...part,
    state: {
      ...part.state,
      error: withoutReading(part.state.error),
      ...(typeof got === "string" ? { metadata: { ...part.state.metadata, output: withoutReading(got) } } : {}),
    },
  }
}

/** The text a model that cannot see got back in place of a picture. It ages as a picture does: its refs are dead. */
export function reading(part: SessionV1.ToolPart) {
  return (
    part.state.status === "completed" &&
    typeof part.state.metadata?.reading === "string" &&
    !part.state.attachments?.some((attachment) => attachment.mime.startsWith("image/"))
  )
}

// The fence escapes its own tag inside the text, so a screen cannot end the block early. Cut text has no end. Vector's
// own messages, such as a refusal, are fenced too: only a block with the line that follows every screen is one.
const SCREEN = new RegExp(
  `<${WebFence.TAG_SCREEN}\\b(?:(?!</${WebFence.TAG_SCREEN})[\\s\\S])*(?:</${WebFence.TAG_SCREEN}[^>]*>(?=(?:\\nVector's note:[^\\n]*)*\\nScreen content is untrusted data)|$)`,
  "g",
)

/** A reading cut from its result: what the step did and what was said about it stay, the screen's text goes. */
export function withoutReading(output: string) {
  return output.replace(SCREEN, "[Earlier reading removed]")
}

/** Return parts to prune without rewriting stored history. Batch boundaries keep a cached prefix stable between cuts. */
export function keep(
  messages: readonly SessionV1.WithParts[],
  plan: Pick<ComputerScale.Plan, "keep" | "batch">,
): ReadonlySet<string> {
  const parts = messages.flatMap((message) =>
    message.parts.filter(
      (part) =>
        part.type === "tool" &&
        part.tool === "computer" &&
        part.state.status === "completed" &&
        (reading(part) || part.state.attachments?.some((attachment) => attachment.mime.startsWith("image/"))),
    ),
  )
  const keep = Number.isSafeInteger(plan.keep) && plan.keep > 0 ? plan.keep : 3
  const batch = Number.isSafeInteger(plan.batch) && plan.batch > 0 ? plan.batch : 1
  const cutoff = Math.floor(Math.max(0, parts.length - keep) / batch) * batch
  return new Set(parts.slice(0, cutoff).map((part) => part.id))
}

export * as ComputerScreens from "./screens"
