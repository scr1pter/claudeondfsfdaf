import { unwrapNamedError } from "@/utils/server-errors"

const MAX_DIFF = 16_000

/** What the user is told when the engine changed nothing. Its other reasons say it in the engine's own words. */
const REFUSED = {
  busy: "session.review.block.refused.busy",
  changed: "session.review.block.refused.changed",
  expired: "session.review.block.refused.expired",
} as const

/**
 * The reason in the engine's refusal of an undo, when it is one this app words itself. A turn's changes are drawn as the
 * turn left them, so there a file that changed since has no newer version to look at.
 */
export function blockRefusal(cause: unknown, source?: "git" | "branch" | "turn") {
  const error = unwrapNamedError(cause)
  if (typeof error !== "object" || error === null || !("data" in error)) return
  const data = error.data
  if (typeof data !== "object" || data === null || !("reason" in data)) return
  if (data.reason === "changed" && source === "turn") return "session.review.block.refused.changedTurn" as const
  if (data.reason === "busy" || data.reason === "changed" || data.reason === "expired") return REFUSED[data.reason]
}

/** Whether no answer came at all, so that the file may have been changed or not. */
export const blockUnanswered = (cause: unknown) => cause instanceof TypeError

/** The diff a request to redo carries. The agent can read the rest of a very long one from the file. */
export function blockReferenceDiff(diff: string) {
  if (diff.length <= MAX_DIFF) return diff
  // Up to the end of a line, unless that would leave only the header, as with a minified file.
  const end = diff.lastIndexOf("\n", MAX_DIFF)
  const kept = diff.slice(0, end > MAX_DIFF / 2 ? end : MAX_DIFF)
  const missing = diff.split("\n").length - kept.split("\n").length
  return `${kept}\n[${missing > 0 ? `${missing} more lines` : "cut here"}]`
}

/** A diff's file, which git names from the top of the repository, as seen from the folder the session is open in. */
export function fileFromFolder(file: string, place: { worktree: string; directory: string }) {
  const clean = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "")
  const top = clean(place.worktree)
  const folder = clean(place.directory)
  if (!top || !folder || top === folder) return file
  const full = `${top}/${file}`
  return full.startsWith(`${folder}/`) ? full.slice(folder.length + 1) : full
}
