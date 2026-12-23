/**
 * What Rewind code + chat says it undoes. Undo restores files from snapshots, which Vector takes only in a git folder
 * (and they leave out the files the repository ignores), so elsewhere it rolls back messages only. A project that has
 * not loaded yet keeps the usual wording.
 */
export function undoDescriptionKey(project: { vcs?: string } | undefined) {
  if (project && project.vcs !== "git") return "session.undo.messagesOnly" as const
  return "command.session.undo.description" as const
}
