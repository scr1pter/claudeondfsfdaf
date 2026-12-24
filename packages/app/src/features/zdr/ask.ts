import type { ZdrReader } from "./use-zdr"

export const ZDR_UNKNOWN =
  "Vector can't tell whether zero data retention is on, so nothing was sent. Try again to check again."

/**
 * Sends something that asks a model from a button, once the engine has said what zero data retention allows, as the
 * composer does for a message: the engine can take seconds to say it, and `send` never runs when it could not. Take the
 * conversation and its client before this, since another one may be open by the time it sends.
 */
export async function askModel<T>(zdr: Pick<ZdrReader, "known">, send: () => Promise<T>) {
  if (!(await zdr.known())) throw new Error(ZDR_UNKNOWN)
  return send()
}
