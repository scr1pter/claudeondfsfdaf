import type { SessionV1 } from "@vectordevai/core/v1/session"
import { WebFence } from "@vectordevai/core/research/fence"
import { ComputerScreenshots } from "@vectordevai/core/util/computer-screenshots"
import type { Provider } from "@/provider/provider"
import { ComputerAvailability } from "./availability"
import type { ComputerScale } from "./scale"

/**
 * A frame is for the chosen model, never a helper. A model whose training policy permits using it gets one only where
 * the person said so (ComputerAvailability.training).
 */
export function replay(
  messages: readonly SessionV1.WithParts[],
  model: Pick<Provider.Model, "freeModel">,
  options?: { helper?: boolean; training?: boolean },
): SessionV1.WithParts[] {
  return options?.helper || (ComputerAvailability.mayTrain(model) && options?.training !== true)
    ? ComputerScreenshots.stripHistory(messages)
    : [...messages]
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
