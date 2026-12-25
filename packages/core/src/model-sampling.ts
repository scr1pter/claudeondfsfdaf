export * as ModelSampling from "./model-sampling"

import { ClaudeVersion } from "./claude-version"

/**
 * Whether the model a provider calls `name` takes a temperature, a top_p and a top_k. Claude 4.7 and every later one
 * refuse a request that sets any of them.
 */
export function taken(name: string) {
  return (ClaudeVersion.read(name)?.version ?? 0) < 407
}
