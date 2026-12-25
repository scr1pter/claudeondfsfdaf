import { Schema } from "effect"
import { LLMError, ProviderErrorEvent, type ProviderFailureClassification } from "./schema"

const patterns = [
  /prompt is too long/i,
  /input is too long for requested model/i,
  /exceeds the context window/i,
  /input token count.*exceeds the maximum/i,
  /maximum prompt length is \d+/i,
  /reduce the length of the messages/i,
  /maximum context length is \d+ tokens/i,
  /exceeds the limit of \d+/i,
  /exceeds the available context size/i,
  /greater than the context length/i,
  /context window exceeds limit/i,
  /exceeded model token limit/i,
  /context[_ ]length[_ ]exceeded/i,
  /request entity too large/i,
  /context length is only \d+ tokens/i,
  /input length.*exceeds.*context length/i,
  /prompt too long; exceeded (?:max )?context length/i,
  /too large for model with \d+ maximum context length/i,
  /model_context_window_exceeded/i,
]

export const isContextOverflow = (message: string) =>
  patterns.some((pattern) => pattern.test(message)) || /^4(00|13)\s*(status code)?\s*\(no body\)/i.test(message)

/**
 * What a refused request can be repaired from, read from the provider's words. Claude signs a thought together with the
 * system prompt, tools and messages in front of it, and refuses it behind others. That refusal has no code of its own,
 * and this sentence is the only part of it that is documented to stay.
 */
export const classifyRefusal = (message: string): ProviderFailureClassification | undefined => {
  if (isContextOverflow(message)) return "context-overflow"
  if (message.includes("The block is bound to a different conversation")) return "thinking-mismatch"
  return undefined
}

const failedWith = (failure: unknown, classification: ProviderFailureClassification) =>
  failure instanceof LLMError
    ? failure.reason._tag === "InvalidRequest" && failure.reason.classification === classification
    : Schema.is(ProviderErrorEvent)(failure) && failure.classification === classification

export const isContextOverflowFailure = (failure: unknown) => failedWith(failure, "context-overflow")

export const isThinkingMismatchFailure = (failure: unknown) => failedWith(failure, "thinking-mismatch")
