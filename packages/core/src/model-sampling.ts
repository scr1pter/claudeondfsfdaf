export * as ModelSampling from "./model-sampling"

// Providers write a Claude's version behind its family or in front of it, with a dot, a dash or nothing between the
// digits. A longer number behind it is a date.
const CLAUDE =
  /(?:claude|duo-chat)-(?:(?:opus|sonnet|haiku|fable|mythos)-?(?:(latest|preview)|(\d)(?:[.-]?(\d{1,2}))?(?!\d))|(\d)(?:[.-]?(\d{1,2}))?-(?:opus|sonnet|haiku|fable|mythos))/i

/**
 * Whether the model a provider calls `name` takes a temperature, a top_p and a top_k. Claude 4.7 and every later one
 * refuse a request that sets any of them.
 */
export function taken(name: string) {
  const claude = CLAUDE.exec(name)
  if (!claude) return true
  if (claude[1]) return false
  return Number(claude[2] ?? claude[4]) * 100 + Number(claude[3] ?? claude[5] ?? 0) < 407
}
