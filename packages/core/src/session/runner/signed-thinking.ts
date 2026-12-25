export * as SignedThinking from "./signed-thinking"

import type { LLMEvent, LLMRequest, Model, ProviderMetadata } from "@vectordevai/llm"
import { Hash } from "../../util/hash"
import { SessionMessage } from "../message"

// The Claude models that refuse a signed thought behind another system prompt, other tools or other messages than it
// was written behind. One that is not named here is only told apart once it refuses.
const CHECKED = /claude-(?:(?:fable|mythos)-5[-.][1-9]|(?:opus|sonnet|haiku)-5[-.][5-9])(?!\d)/

/** A fingerprint of what stands before every message of a request, or undefined for a model that does not check it. */
export function prefix(model: Model, input: Pick<LLMRequest, "system" | "tools">) {
  return CHECKED.test(model.id) ? Hash.fast(JSON.stringify([input.system, input.tools])) : undefined
}

export const isSigned = (metadata: ProviderMetadata | undefined) =>
  metadata?.anthropic !== undefined || metadata?.bedrock !== undefined

/** Keeps with a signed thought what it was written behind. */
export function stamp(event: LLMEvent, prefix: string | undefined): LLMEvent {
  if (prefix === undefined || event.type !== "reasoning-end" || !isSigned(event.providerMetadata)) return event
  return { ...event, providerMetadata: { ...event.providerMetadata, vector: { prefix } } }
}

/**
 * The messages as `model` takes them behind `prefix`: every signed thought up to the last one written behind something
 * else goes without its signature. Those before it may fit again, but a thought holds only behind the same thoughts too,
 * so one that was left out once stays out.
 */
export function fitting(messages: readonly SessionMessage.Message[], model: Model, prefix: string | undefined) {
  if (prefix === undefined) return messages
  const last = messages.findLastIndex(
    (message) =>
      message.type === "assistant" &&
      message.model.id === String(model.id) &&
      message.model.providerID === String(model.provider) &&
      message.content.some(
        (item) =>
          item.type === "reasoning" &&
          item.providerMetadata?.vector?.prefix !== undefined &&
          item.providerMetadata.vector.prefix !== prefix,
      ),
  )
  return messages.map((message, index) =>
    index > last || message.type !== "assistant"
      ? message
      : {
          ...message,
          content: message.content.map((item) =>
            item.type === "reasoning" && isSigned(item.providerMetadata)
              ? { ...item, providerMetadata: undefined }
              : item,
          ),
        },
  )
}
