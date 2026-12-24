import type { VectorClient } from "@vectordevai/sdk/v2"
import type { ToastContext } from "../../ui/toast"
import { errorMessage } from "../../util/error"

/**
 * What a revert undoes. Undo restores files from snapshots, which Vector takes only in a git folder (and they leave out
 * the files the repository ignores), so elsewhere a revert rolls back messages only.
 */
export const MESSAGES_ONLY = "Undo restores messages only: file undo needs a git folder"

export function revertDescription(vcs: "git" | "none" | undefined) {
  if (vcs === "none") return MESSAGES_ONLY
  return "undo messages and file changes"
}

/**
 * Reverts the session to a message, or undoes its revert when no message is given, then runs `done`. The server
 * refuses a workflow run, an isolated task, a busy session and a snapshot that is gone, each with a reason meant for the
 * user, and the TUI's client resolves such a refusal instead of throwing, so the request asks for it to throw. A refusal
 * is shown as an error toast and `done` never runs: the composer is refilled only once the undo happened, so a refused
 * one is not sent again by mistake. A session that is still running is stopped first, since a busy one is refused.
 * With an undo pending, the engine keeps the files that changed since it, and a toast names them.
 */
export async function revertSession(
  client: VectorClient,
  input: {
    sessionID: string
    messageID?: string
    busy: boolean
    /** An undo is pending already. */
    pending?: boolean
    toast: Pick<ToastContext, "show">
    done?: () => void
  },
) {
  if (input.busy) await client.session.abort({ sessionID: input.sessionID }).catch(() => undefined)
  // Asked first: once the request is done, the undo it compares with is gone.
  const changed = input.pending
    ? await client.session.revertChanged({ sessionID: input.sessionID, messageID: input.messageID }).then(
        (result) => result.data?.files,
        () => undefined,
      )
    : undefined
  const request = input.messageID
    ? client.session.revert({ sessionID: input.sessionID, messageID: input.messageID }, { throwOnError: true })
    : client.session.unrevert({ sessionID: input.sessionID }, { throwOnError: true })
  const refused = await request.then(
    () => undefined,
    (error: unknown) => errorMessage(error),
  )
  if (refused) return input.toast.show({ variant: "error", message: refused, duration: 5000 })
  input.done?.()
  // An older engine may answer with a page instead of a list.
  if (!Array.isArray(changed) || !changed.length) return
  const names = changed.slice(0, 5).map((item) => item.file)
  const more = changed.length > names.length ? ` and ${changed.length - names.length} more` : ""
  input.toast.show({
    variant: "warning",
    message: `Changed since the undo, so kept as is: ${names.join(", ")}${more}`,
    duration: 10000,
  })
}
