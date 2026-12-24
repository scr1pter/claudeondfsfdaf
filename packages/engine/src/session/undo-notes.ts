export * as UndoNotes from "./undo-notes"

import { TaskSize } from "@vectordevai/core/task-size"

/**
 * What the user undid in the Changes view, for the sessions that know the file. Each is told with the user's next
 * message, before its model could act on a file it remembers differently. Process-global, like FileState: after a
 * restart a note is gone, and the model learns of the change when its edit is refused until it reads the file again.
 */
export type Note = {
  /** The undo's id, so taking it back before the session heard of it leaves nothing to say. */
  readonly id: string
  readonly file: string
  readonly target: string
  /** Every file whose text the diff may hold, `target` among them; none when that is not known. */
  readonly names?: readonly string[]
  readonly action: "undid" | "put back"
  /** What was in the file and what is there now, as diff lines. */
  readonly diff: string
}

const MAX_NOTES = 20
const MAX_DIFF = 4_000
const MAX_SESSIONS = 200

const pending = new Map<string, readonly Note[]>()

export function add(sessions: readonly string[], note: Note) {
  sessions.forEach((sessionID) => {
    const notes = [...(pending.get(sessionID) ?? []), note].slice(-MAX_NOTES)
    pending.delete(sessionID)
    pending.set(sessionID, notes)
  })
  ;[...pending.keys()].slice(0, Math.max(0, pending.size - MAX_SESSIONS)).forEach((key) => pending.delete(key))
}

/** Withdraws a note, and returns the sessions that had already been told. */
export function cancel(sessions: readonly string[], id: string) {
  return sessions.filter((sessionID) => {
    const notes = pending.get(sessionID)
    if (!notes?.some((note) => note.id === id)) return true
    pending.set(
      sessionID,
      notes.filter((note) => note.id !== id),
    )
    return false
  })
}

/** The session's notes, which it is then taken to know. */
export function take(sessionID: string) {
  const notes = pending.get(sessionID) ?? []
  pending.delete(sessionID)
  return notes
}

// A file's name comes from the repository, so it may hold a line break or a tag like any other text in it.
const named = (file: string) => TaskSize.neutralizeTags(file.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " "))

/** `shown` says whether the session's model may see the diff of a note. Without it a note only names the file. */
export function render(notes: readonly Note[], shown: (note: Note) => boolean) {
  return [
    "<system-reminder>",
    "Since your last reply the user changed files themselves, in the Changes view:",
    ...notes.flatMap((note) => {
      if (!shown(note))
        return [
          "",
          note.action === "undid"
            ? `They undid a change in ${named(note.file)}.`
            : `They put back a change they had undone in ${named(note.file)}.`,
        ]
      return [
        "",
        note.action === "undid"
          ? `They undid this change in ${named(note.file)}. The diff shows what the undo did:`
          : `They put back the change they had undone in ${named(note.file)}. The diff shows what that did:`,
        "```diff",
        TaskSize.neutralizeTags(
          note.diff.length > MAX_DIFF ? note.diff.slice(0, MAX_DIFF) + "\n(cut off here)" : note.diff,
        ),
        "```",
      ]
    }),
    "",
    "Leave these places as they are now unless the user asks for something else. The files are no longer as they were, so read them again before you edit them.",
    "</system-reminder>",
  ].join("\n")
}
