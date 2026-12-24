import { getFilename } from "@vectordevai/core/util/path"
import { type AgentPartInput, type FilePartInput, type Part, type TextPartInput } from "@vectordevai/sdk/v2/client"
import type { FileSelection } from "@/context/file"
import { encodeFilePath } from "@/context/file/path"
import type { AgentPart, FileAttachmentPart, ImageAttachmentPart, PlanStepRef, Prompt } from "@/context/prompt"
import { ComputerMention } from "@/features/computer/mention"
import { Identifier } from "@/utils/id"
import { createCommentMetadata, formatCommentNote, formatPlanNote, formatRedoNote } from "@/utils/comment-note"
import { marker, modeFor } from "./remember"

type PromptRequestPart = (TextPartInput | FilePartInput | AgentPartInput) & { id: string }

type ContextFile = {
  key: string
  type: "file"
  path: string
  selection?: FileSelection
  comment?: string
  commentID?: string
  commentOrigin?: "review" | "file"
  preview?: string
  diff?: string
  plan?: PlanStepRef
}

type BuildRequestPartsInput = {
  prompt: Prompt
  context: ContextFile[]
  images: ImageAttachmentPart[]
  text: string
  messageID: string
  sessionID: string
  sessionDirectory: string
  /**
   * The message goes to the engine on this computer, which is told where an attached file lies. Any other server gets the
   * file's name only: the path says nothing there, and shows the names of this computer's user and folders.
   */
  paths?: boolean
  /** How many ids to hold right after the typed text for hidden instructions added later by `withSyntheticText`. */
  syntheticSlots?: number
}

const absolute = (directory: string, path: string) => {
  if (path.startsWith("/")) return path
  if (/^[A-Za-z]:[\\/]/.test(path) || /^[A-Za-z]:$/.test(path)) return path
  if (path.startsWith("\\\\") || path.startsWith("//")) return path
  return `${directory.replace(/[\\/]+$/, "")}/${path}`
}

const fileQuery = (selection: FileSelection | undefined) =>
  selection ? `?start=${selection.startLine}&end=${selection.endLine}` : ""

const mention = /(^|[\s([{"'])@(\S+)/g

/**
 * The "@" that opens the list, with what stands between it and the caret: `before` is the text up to there. One inside
 * a word belongs to it (git@github.com, react@18.2.0, a page's address). Chinese and Japanese put no space before it.
 */
export function typedMention(before: string) {
  const query = before.match(/(?:^|[^\w./%+\u00c0-\u024f-])@(\S*)$/)?.[1]
  return query === undefined ? undefined : { query, start: before.length - query.length - 1 }
}

const parseCommentMentions = (comment: string) => {
  return Array.from(comment.matchAll(mention)).flatMap((match) => {
    const path = (match[2] ?? "").replace(/[.,!?;:)}\]"']+$/, "")
    if (!path) return []
    return [path]
  })
}

const isFileAttachment = (part: Prompt[number]): part is FileAttachmentPart => part.type === "file"
const isAgentAttachment = (part: Prompt[number]): part is AgentPart => part.type === "agent"

const toOptimisticPart = (part: PromptRequestPart, sessionID: string, messageID: string): Part => {
  if (part.type === "text") {
    return {
      id: part.id,
      type: "text",
      text: part.text,
      synthetic: part.synthetic,
      ignored: part.ignored,
      time: part.time,
      metadata: part.metadata,
      sessionID,
      messageID,
    }
  }
  if (part.type === "file") {
    return {
      id: part.id,
      type: "file",
      mime: part.mime,
      filename: part.filename,
      url: part.url,
      source: part.source,
      sessionID,
      messageID,
    }
  }
  return {
    id: part.id,
    type: "agent",
    name: part.name,
    source: part.source,
    sessionID,
    messageID,
  }
}

export function buildRequestParts(input: BuildRequestPartsInput) {
  const requestParts: PromptRequestPart[] = [
    {
      id: Identifier.ascending("part"),
      type: "text",
      text: input.text,
    },
  ]
  // Minted now, so later instructions sort between the typed text and the markers or attachments.
  const syntheticIDs = Array.from({ length: input.syntheticSlots ?? 0 }, () => Identifier.ascending("part"))

  const computer = input.prompt.flatMap((pill) =>
    pill.type === "computer"
      ? [
          {
            id: Identifier.ascending("part"),
            type: "text",
            text: "",
            synthetic: true,
            metadata: ComputerMention.marker(pill),
          } satisfies PromptRequestPart,
        ]
      : [],
  )

  const files = input.prompt.filter(isFileAttachment).map((attachment) => {
    const path = absolute(input.sessionDirectory, attachment.path)
    const source = attachment.source
      ? {
          ...attachment.source,
          text: {
            value: attachment.content,
            start: attachment.start,
            end: attachment.end,
          },
        }
      : {
          type: "file" as const,
          text: {
            value: attachment.content,
            start: attachment.start,
            end: attachment.end,
          },
          path,
        }
    return {
      id: Identifier.ascending("part"),
      type: "file",
      mime: attachment.mime ?? "text/plain",
      url: attachment.url ?? `file://${encodeFilePath(path)}${fileQuery(attachment.selection)}`,
      filename: attachment.filename ?? getFilename(attachment.path),
      source,
    } satisfies PromptRequestPart
  })

  const agents = input.prompt.filter(isAgentAttachment).map((attachment) => {
    return {
      id: Identifier.ascending("part"),
      type: "agent",
      name: attachment.name,
      source: {
        value: attachment.content,
        start: attachment.start,
        end: attachment.end,
      },
    } satisfies PromptRequestPart
  })

  const used = new Set(files.map((part) => part.url))
  const context = input.context.flatMap((item) => {
    // A comment on a step of the plan names no file.
    if (item.plan) {
      const comment = item.comment?.trim()
      if (!comment) return []
      return [
        {
          id: Identifier.ascending("part"),
          type: "text",
          text: formatPlanNote({ plan: item.plan, comment }),
          synthetic: true,
          metadata: createCommentMetadata({ path: item.path, comment, plan: item.plan }),
        } satisfies PromptRequestPart,
      ]
    }
    const path = absolute(input.sessionDirectory, item.path)
    const url = `file://${encodeFilePath(path)}${fileQuery(item.selection)}`
    const comment = item.comment?.trim()
    if (!comment && used.has(url)) return []
    used.add(url)

    const filePart = {
      id: Identifier.ascending("part"),
      type: "file",
      mime: "text/plain",
      url,
      filename: getFilename(item.path),
    } satisfies PromptRequestPart

    if (!comment) return [filePart]

    const mentions = parseCommentMentions(comment).flatMap((path) => {
      const url = `file://${encodeFilePath(absolute(input.sessionDirectory, path))}`
      if (used.has(url)) return []
      used.add(url)
      return [
        {
          id: Identifier.ascending("part"),
          type: "file",
          mime: "text/plain",
          url,
          filename: getFilename(path),
        } satisfies PromptRequestPart,
      ]
    })

    return [
      {
        id: Identifier.ascending("part"),
        type: "text",
        text: item.diff
          ? formatRedoNote({ path: item.path, selection: item.selection, diff: item.diff })
          : formatCommentNote({ path: item.path, selection: item.selection, comment }),
        synthetic: true,
        metadata: createCommentMetadata({
          path: item.path,
          selection: item.selection,
          comment,
          preview: item.preview,
          origin: item.commentOrigin,
        }),
      } satisfies PromptRequestPart,
      filePart,
      ...mentions,
    ]
  })

  // A document the user chose to remember is followed by an empty marker the engine reads, naming its file part.
  const images = input.images.flatMap((attachment) => {
    const file = {
      id: Identifier.ascending("part"),
      type: "file",
      mime: attachment.mime,
      url: attachment.dataUrl,
      // A message taken back holds the whole path as its file's name.
      filename: input.paths ? (attachment.sourcePath ?? attachment.filename) : getFilename(attachment.filename),
    } satisfies PromptRequestPart
    const mode = modeFor(attachment)
    return mode ? [file, marker(Identifier.ascending("part"), file.id, mode) satisfies PromptRequestPart] : [file]
  })

  requestParts.push(...computer, ...files, ...context, ...agents, ...images)

  return {
    requestParts,
    optimisticParts: requestParts.map((part) => toOptimisticPart(part, input.sessionID, input.messageID)),
    syntheticIDs,
  }
}

/**
 * Adds hidden instructions right after the typed text of a request that may already be on screen.
 * Every other part keeps its id: the engine stores parts under the ids the request carries, and the
 * timeline drops its optimistic copy of a part only when a stored part with the same id arrives, so
 * a new id would leave a pasted image showing twice.
 */
export function withSyntheticText(
  built: { requestParts: PromptRequestPart[]; syntheticIDs: string[] },
  syntheticText: string[],
): PromptRequestPart[] {
  const added = syntheticText
    .filter((text) => text.trim())
    .map(
      (text, index) =>
        ({
          // Past the held ids an instruction is still sent; it only sorts after the attachments.
          id: built.syntheticIDs[index] ?? Identifier.ascending("part"),
          type: "text",
          text,
          synthetic: true,
        }) satisfies PromptRequestPart,
    )
  if (added.length === 0) return built.requestParts
  const [typed, ...rest] = built.requestParts
  return [typed, ...added, ...rest]
}
