import type { ToolPart } from "@vectordevai/sdk/v2"
import { getDiagnostics, type Diagnostic } from "@vectordevai/session-ui/message-part-diagnostics"

export type EditedFile = {
  /** The path inside the repository, as Changes lists it. */
  file: string
  /** Unknown for a write over an existing file, whose call records no counts. */
  additions?: number
  deletions?: number
  patch?: string
  /** A write's whole text, which its call keeps instead of a diff. */
  content?: string
  /** The errors the language server found in the file after the edit. */
  errors?: Diagnostic[]
}

const record = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
const text = (value: unknown) => (typeof value === "string" ? value : undefined)
const count = (value: unknown) => (typeof value === "number" ? value : undefined)

/** The files one finished edit, write or patch changed, from what its call recorded. */
export function editedFiles(part: ToolPart, path: (file: string) => string): EditedFile[] {
  const input = part.state.input ?? {}
  const metadata = part.state.status === "completed" ? record(part.state.metadata) : {}
  if (part.tool === "apply_patch") {
    if (!Array.isArray(metadata.files)) return []
    return metadata.files.map(record).flatMap((file) => {
      const name = text(file.movePath) ?? text(file.filePath) ?? text(file.relativePath)
      if (!name) return []
      return {
        file: path(name),
        additions: count(file.additions),
        deletions: count(file.deletions),
        patch: text(file.patch),
      }
    })
  }
  const diff = record(metadata.filediff)
  // The call may name the file from the session's folder; what it recorded is the whole path.
  const name = text(diff.file) ?? text(metadata.filepath) ?? text(input.filePath)
  if (!name) return []
  const errors = getDiagnostics(
    metadata.diagnostics as Record<string, Diagnostic[]> | undefined,
    text(metadata.filepath) ?? text(input.filePath),
  )
  if (part.tool === "edit")
    return [
      {
        file: path(name),
        additions: count(diff.additions),
        deletions: count(diff.deletions),
        patch: text(diff.patch),
        errors,
      },
    ]
  const content = text(input.content) ?? ""
  // A new file is all additions, so its lines are its count.
  const added = metadata.exists === false ? content.split("\n").length - (content.endsWith("\n") ? 1 : 0) : undefined
  return [
    {
      file: path(name),
      content,
      errors,
      ...(added === undefined ? {} : { additions: content ? added : 0, deletions: 0 }),
    },
  ]
}

/** One line per file, in the order they were first changed, with the counts of every edit to it added up. */
export function mergeEditedFiles(files: readonly EditedFile[]) {
  return [...new Set(files.map((file) => file.file))].map((name) => {
    const edits = files.filter((file) => file.file === name)
    const total = (key: "additions" | "deletions") =>
      edits.some((edit) => edit[key] === undefined) ? undefined : edits.reduce((sum, edit) => sum + (edit[key] ?? 0), 0)
    return { file: name, additions: total("additions"), deletions: total("deletions"), edits }
  })
}
