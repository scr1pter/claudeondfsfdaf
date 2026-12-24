import type { ZdrReader } from "./use-zdr"
import { readPolicy, type PolicyClient } from "./zdr-hold"

export const ZDR_UNKNOWN =
  "Vector can't tell whether zero data retention is on, so nothing was sent. Try again to check again."

/** How long a press waits for the engine to say it: as long as the engine may take to ask its model servers. */
export const ZDR_CONFIRM_MS = 30_000

/**
 * Sends something that asks a model from a button, once the engine has said what zero data retention allows, as the
 * composer does for a message: the engine can take seconds to say it, and `send` never runs when it could not. Take the
 * conversation and its client before this, since another one may be open by the time it sends.
 */
export async function askModel<T>(zdr: Pick<ZdrReader, "confirm">, send: () => Promise<T>) {
  if (!(await zdr.confirm(ZDR_CONFIRM_MS))) throw new Error(ZDR_UNKNOWN)
  return send()
}

/** The same for what holds no more than the engine's client: a workflow, a race, a word to a subagent. */
export async function askEngine<T>(client: PolicyClient, send: () => Promise<T>) {
  if ((await readPolicy(client)) === "unknown") throw new Error(ZDR_UNKNOWN)
  return send()
}
