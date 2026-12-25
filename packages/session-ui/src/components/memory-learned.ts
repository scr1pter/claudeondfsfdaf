/**
 * What a memory tool call put in use on its own, for the session's "Learned: … · Undo" line, or nothing for a search,
 * a write held for review, a refusal or words memory already had. A personal entry's words stay out of the transcript,
 * and so do those of one learned from a private document (`private`), so either comes without text. `document`: the
 * agent kept a file as a document, which Undo forgets. `repository`: an entry of the repository in a copy of the
 * conversation, which has no words of memory.
 */
export function memoryLearned(metadata: Record<string, unknown> | undefined) {
  const learned = metadata?.learned
  if (typeof metadata?.id !== "string" || !learned || typeof learned !== "object") return undefined
  const text = "text" in learned && typeof learned.text === "string" ? learned.text : undefined
  const kind = {
    ...("private" in learned && learned.private === true ? { private: true } : {}),
    ...("document" in learned && learned.document === true ? { document: true } : {}),
  }
  const repository = "scope" in learned && learned.scope === "repository"
  const copied = text === undefined && !kind.private && !kind.document && repository
  return { id: metadata.id, text, ...kind, ...(copied ? { repository } : {}) }
}
