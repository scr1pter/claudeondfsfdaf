import { diffs } from "@/utils/diffs"
import { formatServerError } from "@/utils/server-errors"

type Translate = Parameters<typeof formatServerError>[1]

/** All that is read of a checkout's changes starts with this, so that one call marks the list and its count as old. */
export function vcsKey(directory: string, vcs: { branch?: string; default_branch?: string } | undefined) {
  return ["session-vcs", directory, vcs?.branch ?? "", vcs?.default_branch ?? ""] as const
}

/**
 * The checkout's changes as the engine reads them, or why it did not (`problem`): a repository that Vector's git may
 * not read would otherwise look like one without changes.
 */
export function readVcsChanges(read: () => Promise<{ data?: unknown }>, translate?: Translate) {
  return read().then(
    (result) => ({ files: diffs(result.data), problem: undefined }),
    (error: unknown) => ({ files: [], problem: formatServerError(error, translate) }),
  )
}
