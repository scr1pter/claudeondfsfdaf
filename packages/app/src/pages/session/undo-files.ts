import type { SessionRevertChanged, VectorClient } from "@vectordevai/sdk/v2/client"

/**
 * What an undo or a restore sends along about files that changed since the pending undo. The engine keeps them all
 * unless they are listed, so the person is asked first. Nothing to send when no file changed, or when the engine cannot
 * tell; undefined when the person cancels.
 */
export async function undoFiles(input: {
  client: VectorClient
  sessionID: string
  /** The message an undo goes to. Without it everything is restored. */
  messageID?: string
  /** An undo is pending. Before the first one there is nothing to ask. */
  pending: boolean
  ask: (changed: SessionRevertChanged) => Promise<string[] | undefined>
}): Promise<{ overwrite?: string[] } | undefined> {
  if (!input.pending) return {}
  const changed = await input.client.session
    .revertChanged({ sessionID: input.sessionID, messageID: input.messageID })
    .then(
      (result) => result.data,
      () => undefined,
    )
  // An older engine has no such address, and may answer it with a page.
  if (!Array.isArray(changed?.files) || !changed.files.length) return {}
  const overwrite = await input.ask(changed)
  return overwrite && (overwrite.length ? { overwrite } : {})
}
