import type { FileSelection } from "@/context/file"

export type PromptComment = {
  path: string
  selection?: FileSelection
  comment: string
  preview?: string
  origin?: "review" | "file"
}

function selection(selection: unknown) {
  if (!selection || typeof selection !== "object") return undefined
  const startLine = Number((selection as FileSelection).startLine)
  const startChar = Number((selection as FileSelection).startChar)
  const endLine = Number((selection as FileSelection).endLine)
  const endChar = Number((selection as FileSelection).endChar)
  if (![startLine, startChar, endLine, endChar].every(Number.isFinite)) return undefined
  return {
    startLine,
    startChar,
    endLine,
    endChar,
  } satisfies FileSelection
}

export function createCommentMetadata(input: PromptComment) {
  return {
    vectorComment: {
      path: input.path,
      selection: input.selection,
      comment: input.comment,
      preview: input.preview,
      origin: input.origin,
    },
  }
}

export function readCommentMetadata(value: unknown) {
  if (!value || typeof value !== "object") return
  const meta = (value as { vectorComment?: unknown }).vectorComment
  if (!meta || typeof meta !== "object") return
  const path = (meta as { path?: unknown }).path
  const comment = (meta as { comment?: unknown }).comment
  if (typeof path !== "string" || typeof comment !== "string") return
  const preview = (meta as { preview?: unknown }).preview
  const origin = (meta as { origin?: unknown }).origin
  return {
    path,
    selection: selection((meta as { selection?: unknown }).selection),
    comment,
    preview: typeof preview === "string" ? preview : undefined,
    origin: origin === "review" || origin === "file" ? origin : undefined,
  } satisfies PromptComment
}

function lineRange(selection: FileSelection | undefined) {
  if (!selection) return "this file"
  const start = Math.min(selection.startLine, selection.endLine)
  const end = Math.max(selection.startLine, selection.endLine)
  return start === end ? `line ${start}` : `lines ${start} through ${end}`
}

export function formatCommentNote(input: { path: string; selection?: FileSelection; comment: string }) {
  return `The user made the following comment regarding ${lineRange(input.selection)} of ${input.path}: ${input.comment}`
}

/** The changed lines the user picked in the Changes view to have written again, for the agent only. */
export function formatRedoNote(input: { path: string; selection?: FileSelection; diff: string }) {
  // Longer than any run of backticks in the diff, so the code cannot end the block.
  const fence = "`".repeat(Math.max(2, ...Array.from(input.diff.matchAll(/`+/g), (match) => match[0].length)) + 1)
  return [
    `The user asks you to redo this part of a change, at ${lineRange(input.selection)} of ${input.path}. Their message says what should be different; if it does not, ask them. Change only this part. This is the change as they saw it, removed lines first:`,
    `${fence}diff`,
    input.diff,
    fence,
  ].join("\n")
}

export function parseCommentNote(text: string) {
  const match = text.match(
    /^The user made the following comment regarding (this file|line (\d+)|lines (\d+) through (\d+)) of (.+?): ([\s\S]+)$/,
  )
  if (!match) return
  const start = match[2] ? Number(match[2]) : match[3] ? Number(match[3]) : undefined
  const end = match[2] ? Number(match[2]) : match[4] ? Number(match[4]) : undefined
  return {
    path: match[5],
    selection:
      start !== undefined && end !== undefined
        ? {
            startLine: start,
            startChar: 0,
            endLine: end,
            endChar: 0,
          }
        : undefined,
    comment: match[6],
  } satisfies PromptComment
}
