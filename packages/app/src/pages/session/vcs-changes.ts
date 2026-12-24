import { diffs } from "@/utils/diffs"
import { formatServerError } from "@/utils/server-errors"

type Translate = Parameters<typeof formatServerError>[1]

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
