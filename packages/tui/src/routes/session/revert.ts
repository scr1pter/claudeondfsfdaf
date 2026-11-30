import type { VectorClient } from "@vectordevai/sdk/v2"
import { errorMessage } from "../../util/error"

/**
 * Reverts the session to a message, or undoes its revert when no message is given. The server refuses a workflow run,
 * an isolated task, a busy session and a snapshot that is gone, each with a reason meant for the user, and the TUI's
 * client resolves such a refusal instead of throwing, so the request asks for it to throw. A session that is still
 * running is stopped first, since a busy one is refused. Resolves to the server's reason, or undefined once it is done.
 */
export async function revertSession(
  client: VectorClient,
  input: { sessionID: string; messageID?: string; busy: boolean },
) {
  if (input.busy) await client.session.abort({ sessionID: input.sessionID }).catch(() => undefined)
  const request = input.messageID
    ? client.session.revert({ sessionID: input.sessionID, messageID: input.messageID }, { throwOnError: true })
    : client.session.unrevert({ sessionID: input.sessionID }, { throwOnError: true })
  return request.then(
    () => undefined,
    (error: unknown) => errorMessage(error),
  )
}
