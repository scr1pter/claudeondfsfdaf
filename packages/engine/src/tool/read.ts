import { createHash } from "node:crypto"
import { Effect, Option, Schema, Scope, Stream } from "effect"
import { NonNegativeInt } from "@vectordevai/core/schema"
import * as path from "path"
import * as Tool from "./tool"
import { FSUtil } from "@vectordevai/core/fs-util"
import { NetworkPath } from "@vectordevai/core/network-path"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { LSP } from "@/lsp/lsp"
import { PlanShell } from "@/session/plan-shell"
import DESCRIPTION from "./read.txt"
import { InstanceState } from "@/effect/instance-state"
import { assertElsewhere, assertExternalDirectoryEffect, filterReadListing, readPatterns } from "./external-directory"
import { Instruction } from "../session/instruction"
import { SessionMemory } from "../session/memory"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { isPdfAttachment, sniffAttachmentMime } from "@/util/media"
import { WebFence } from "@vectordevai/core/research/fence"
import { holdbackLines, holdbackText } from "@vectordevai/core/review/holdback"
import { holdbackSpelling } from "@vectordevai/core/review/permission"
import { FileState } from "./file-state"

const DEFAULT_READ_LIMIT = 2000
const MAX_LINE_LENGTH = 2000
const MAX_LINE_SUFFIX = `... (line truncated to ${MAX_LINE_LENGTH} chars)`
const MAX_BYTES = 50 * 1024
const MAX_BYTES_LABEL = `${MAX_BYTES / 1024} KB`
const SAMPLE_BYTES = 4096
const SUPPORTED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"])
// Under VS-34's holdback "secrets", how many lines before the first one read are redacted with it, so that a private
// key's header still marks the body lines of a read that starts inside the key (a 4096-bit key's body is about 50).
const HOLDBACK_CONTEXT_LINES = 200

class ReadStop extends Schema.TaggedErrorClass<ReadStop>()("ReadStop", {}) {}

// `offset` and `limit` were originally `z.coerce.number()` — the runtime
// coercion was useful when the tool was called from a shell but serves no
// purpose in the LLM tool-call path (the model emits typed JSON). The JSON
// Schema output is identical (`type: "number"`), so the LLM view is
// unchanged; purely CLI-facing uses must now send numbers rather than strings.
export const Parameters = Schema.Struct({
  filePath: Schema.String.annotate({
    description: "The path to the file or directory to read, relative to the workspace or absolute",
  }),
  offset: Schema.optional(NonNegativeInt).annotate({
    description: "The line number to start reading from (1-indexed)",
  }),
  limit: Schema.optional(NonNegativeInt).annotate({
    description: "The maximum number of lines to read (defaults to 2000)",
  }),
})

type Display =
  | {
      type: "directory"
      path: string
      entries: string[]
      offset: number
      totalEntries: number
      truncated: boolean
    }
  | {
      type: "file"
      path: string
      text: string
      lineStart: number
      lineEnd: number
      totalLines: number
      truncated: boolean
    }

type Metadata = {
  preview: string
  truncated: boolean
  loaded: string[]
  display?: Display
  // Identifies the file's state and the lines read, so an identical read later in the conversation can point back.
  fingerprint?: string
  // This result points back to an earlier read instead of holding the content.
  pointer?: boolean
  // Documents linked to the file, which the output names by a placeholder.
  [Instruction.LINKS]?: Instruction.Link[]
  // The file as this read saw it, which lets edit, write and apply_patch change it (read before write).
  fileState?: FileState.Entry
}

export const ReadTool = Tool.define<
  typeof Parameters,
  Metadata,
  FSUtil.Service | Instruction.Service | LSP.Service | Scope.Scope
>(
  "read",
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const instruction = yield* Instruction.Service
    const lsp = yield* LSP.Service
    const scope = yield* Scope.Scope

    const miss = Effect.fn("ReadTool.miss")(function* (filepath: string, ctx: Tool.Context) {
      const dir = path.dirname(filepath)
      yield* ctx.assertReadable?.({ files: [dir], recursive: true }) ?? Effect.void
      const base = path.basename(filepath)
      const items = yield* fs.readDirectory(dir).pipe(
        Effect.map((items) =>
          items
            .filter(
              (item) =>
                item.toLowerCase().includes(base.toLowerCase()) || base.toLowerCase().includes(item.toLowerCase()),
            )
            .map((item) => path.join(dir, item))
            .slice(0, 3),
        ),
        Effect.catch(() => Effect.succeed([] as string[])),
      )

      const admitted = yield* filterReadListing(ctx, (yield* InstanceState.context).worktree, items, (file) => file, {
        folder: dir,
      })
      if (admitted.length > 0) {
        return yield* Effect.fail(
          new Error(`File not found: ${filepath}\n\nDid you mean one of these?\n${admitted.join("\n")}`),
        )
      }

      return yield* Effect.fail(new Error(`File not found: ${filepath}`))
    })

    const list = Effect.fn("ReadTool.list")(function* (filepath: string) {
      const items = yield* fs.readDirectoryEntries(filepath)
      const ins = yield* InstanceState.context
      const away = NetworkPath.each([ins.directory, ins.worktree, filepath])
      return yield* Effect.forEach(
        items,
        Effect.fnUntraced(function* (item) {
          if (item.type === "directory") return item.name + "/"
          if (item.type !== "symlink") return item.name
          // What a link leads to on another computer nobody allowed yet, so nothing looks whether it is a folder.
          const link = path.join(filepath, item.name)
          if (away(link) !== undefined) return item.name

          const target = yield* fs.stat(link).pipe(Effect.catch(() => Effect.void))
          if (target?.type === "Directory") return item.name + "/"
          return item.name
        }),
        { concurrency: "unbounded" },
      ).pipe(Effect.map((items: string[]) => items.sort((a, b) => a.localeCompare(b))))
    })

    const warm = Effect.fn("ReadTool.warm")(function* (filepath: string) {
      // LSP warm-up is optional; do not let a background defect fail an otherwise successful read.
      yield* lsp.touchFile(filepath).pipe(Effect.ignoreCause, Effect.forkIn(scope))
    })

    const readSample = Effect.fn("ReadTool.readSample")(function* (
      filepath: string,
      fileSize: number,
      sampleSize: number,
    ) {
      if (fileSize === 0) return new Uint8Array()

      return yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* fs.open(filepath, { flag: "r" })
          return Option.getOrElse(yield* file.readAlloc(Math.min(sampleSize, fileSize)), () => new Uint8Array())
        }),
      )
    })

    const lines = Effect.fn("ReadTool.lines")(function* (
      filepath: string,
      opts: { limit: number; offset: number; holdback: boolean },
    ) {
      const start = opts.offset - 1
      const raw: string[] = []
      // Under holdback, the lines just before the first one read, cut but not redacted: they are never returned.
      const before: string[] = []
      const flags = { bytes: 0, count: 0, cut: false, more: false, done: false }

      // Note: prefer manual TextDecoder over Stream.decodeText — when the source stream
      // ends without flushing, decodeText drops the final unterminated line. We also
      // avoid Stream.runForEachWhile (it currently swallows the final unterminated
      // line of the upstream splitLines pipeline) and use a tagged error to stop the
      // upstream file stream as soon as the byte cap is reached.
      const decoder = new TextDecoder("utf-8")
      yield* fs.stream(filepath).pipe(
        Stream.map((bytes) => decoder.decode(bytes, { stream: true })),
        Stream.splitLines,
        Stream.runForEach((text) =>
          Effect.gen(function* () {
            if (flags.done) return yield* new ReadStop()
            flags.count += 1
            if (flags.count <= start) {
              if (!opts.holdback) return
              before.push(text.substring(0, MAX_LINE_LENGTH))
              // Trimmed in batches, so a read far into a long file does not move the list at every line.
              if (before.length > 2 * HOLDBACK_CONTEXT_LINES) before.splice(0, before.length - HOLDBACK_CONTEXT_LINES)
              return
            }

            if (raw.length >= opts.limit) {
              flags.more = true
              return
            }

            // Under holdback a line is redacted whole before it is cut, so the cut never leaves part of a value whose
            // shape no longer reads as one (a token across character 2000 of a minified line, a key on one line).
            const whole = opts.holdback ? holdbackText(text) : text
            const line = whole.length > MAX_LINE_LENGTH ? whole.substring(0, MAX_LINE_LENGTH) + MAX_LINE_SUFFIX : whole
            const size = Buffer.byteLength(line, "utf-8") + (raw.length > 0 ? 1 : 0)
            if (flags.bytes + size <= MAX_BYTES) {
              raw.push(line)
              flags.bytes += size
              return
            }

            flags.cut = true
            flags.more = true
            flags.done = true
            return yield* new ReadStop()
          }),
        ),
        Effect.catchTag("ReadStop", () => Effect.void),
      )

      return {
        raw,
        before: before.slice(-HOLDBACK_CONTEXT_LINES),
        count: flags.count,
        cut: flags.cut,
        more: flags.more,
        offset: opts.offset,
      }
    })

    const isBinaryFile = (filepath: string, bytes: Uint8Array) => {
      const ext = path.extname(filepath).toLowerCase()
      switch (ext) {
        case ".zip":
        case ".tar":
        case ".gz":
        case ".exe":
        case ".dll":
        case ".so":
        case ".class":
        case ".jar":
        case ".war":
        case ".7z":
        case ".doc":
        case ".docx":
        case ".xls":
        case ".xlsx":
        case ".ppt":
        case ".pptx":
        case ".odt":
        case ".ods":
        case ".odp":
        case ".bin":
        case ".dat":
        case ".obj":
        case ".o":
        case ".a":
        case ".lib":
        case ".wasm":
        case ".pyc":
        case ".pyo":
          return true
      }

      if (bytes.length === 0) return false

      let nonPrintableCount = 0
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 0) return true
        if (bytes[i] < 9 || (bytes[i] > 13 && bytes[i] < 32)) {
          nonPrintableCount++
        }
      }

      return nonPrintableCount / bytes.length > 0.3
    }

    const run = Effect.fn("ReadTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context<Metadata>,
    ) {
      const instance = yield* InstanceState.context
      // VS-34's tool half (SF-14), set by the session runtime for a review session under holdback "secrets".
      const holdback = ctx.extra?.holdback === "secrets"
      let filepath = params.filePath
      if (!path.isAbsolute(filepath)) {
        filepath = path.resolve(instance.directory, filepath)
      }
      // The name the caller used. Windows resolves links (junctions too) below, and a read denial can name a link: it
      // must keep refusing that name after the link moves, as it does where the name is never resolved.
      const spelled = process.platform === "win32" ? path.resolve(FSUtil.windowsPath(filepath)) : filepath
      const bypass = Boolean(ctx.extra?.["bypassCwdCheck"])
      const asked = yield* assertElsewhere(ctx, filepath, { bypass })
      if (process.platform === "win32") {
        filepath = FSUtil.normalizePath(filepath)
      }
      const title = path.relative(instance.worktree, filepath)
      ProcessIsolation.assertToolPath(filepath)
      // A guest family may not probe a private task folder, even for whether a file exists. The runtime checks the
      // read targets again before the output reaches history or the model.
      yield* ctx.assertReadable?.({ files: [filepath] }) ?? Effect.void

      const stat = yield* fs.stat(filepath).pipe(
        Effect.catchIf(
          (err) => "reason" in err && err.reason._tag === "NotFound",
          () => Effect.succeed(undefined),
        ),
      )

      if (stat?.type === "Directory") yield* ctx.assertReadable?.({ files: [filepath], recursive: true }) ?? Effect.void

      yield* assertExternalDirectoryEffect(ctx, filepath, {
        bypass,
        asked,
        named: spelled,
        kind: stat?.type === "Directory" ? "directory" : "file",
      })

      const patterns = [...new Set([spelled, filepath].flatMap((file) => readPatterns(instance.worktree, file)))]
      yield* ctx.ask({ permission: "read", patterns, always: ["*"], metadata: {} })
      // Under holdback the session's read rules are read again with every spelling folded (NFC, lowercased) as the
      // credential lists and the held paths' folded forms are written, so a case or a Unicode normal form the
      // platform's rules let through (`config/.ENVRC` on Linux, a case-insensitive or NFD volume on macOS) is refused
      // too. With no way to read the rules nothing is read.
      if (holdback) {
        const folded = patterns.map(holdbackSpelling)
        const refused = ctx.deniedResources
          ? yield* ctx.deniedResources({ permission: "read", patterns: folded })
          : folded
        if (refused.length)
          return yield* Effect.fail(
            new Error(
              `${title} may hold credentials, so this review does not read it (holdback "secrets"); nothing was read.`,
            ),
          )
      }
      if (!stat) return yield* miss(filepath, ctx)

      if (stat.type === "Directory") {
        const items = yield* list(filepath).pipe(
          Effect.flatMap((entries) =>
            filterReadListing(
              ctx,
              instance.worktree,
              entries,
              (entry) => [path.resolve(spelled, entry), path.resolve(filepath, entry)],
              { folder: filepath },
            ),
          ),
        )
        const limit = params.limit ?? DEFAULT_READ_LIMIT
        const offset = params.offset || 1
        const start = offset - 1
        const listed = items.slice(start, start + limit)
        const sliced = holdback ? holdbackLines(listed) : listed
        const truncated = start + sliced.length < items.length

        return {
          title,
          output: [
            `<path>${filepath}</path>`,
            `<type>directory</type>`,
            `<entries>`,
            sliced.join("\n"),
            truncated
              ? `\n(Showing ${sliced.length} of ${items.length} entries. Use 'offset' parameter to read beyond entry ${offset + sliced.length})`
              : `\n(${items.length} entries)`,
            `</entries>`,
          ].join("\n"),
          metadata: {
            preview: sliced.slice(0, 20).join("\n"),
            truncated,
            loaded: [] as string[],
            display: {
              type: "directory" as const,
              path: filepath,
              entries: sliced,
              offset,
              totalEntries: items.length,
              truncated,
            },
          },
        }
      }

      // Taken before the content is read: a change in between then reads as a change since this read.
      const seen = yield* FileState.stamp(filepath).pipe(Effect.orElseSucceed(() => undefined))
      const fileState = () => {
        const entry = FileState.record(ctx.sessionID, filepath, seen)
        return entry ? { fileState: entry } : {}
      }
      // Bound reviewers already carry the admitted base instructions. Nearby
      // AGENTS and repository memory are mutable ambient authority, not part of
      // that context. The requested file itself remains ordinary tool data.
      // A role whose output leaves the machine gets no memory with the file (section 6.4a).
      const loaded =
        ctx.extra?.pinnedReviewInstructions === true
          ? []
          : yield* instruction.resolve(ctx.messages, filepath, ctx.messageID, {
              ...SessionMemory.linking(ctx),
              outward: ctx.extra?.outward === true,
            })
      // Lines naming what is linked to the file are saved as placeholders, rendered for each request.
      const links = loaded.flatMap((item) => (item.link ? [item.link] : []))
      const sample = yield* readSample(filepath, Number(stat.size), SAMPLE_BYTES)

      const mime = sniffAttachmentMime(sample, FSUtil.mimeType(filepath))
      const isImage = SUPPORTED_IMAGE_MIMES.has(mime)

      if (isImage || isPdfAttachment(mime)) {
        // An attachment cannot be redacted, so under holdback none is sent (I-4).
        if (holdback)
          return yield* Effect.fail(
            new Error(
              `${title} is an image or a PDF, which cannot be redacted, so this review does not read it (holdback "secrets"); nothing was read.`,
            ),
          )
        const bytes = yield* fs.readFile(filepath)
        const msg = isPdfAttachment(mime) ? "PDF read successfully" : "Image read successfully"
        return {
          title,
          output: msg,
          metadata: {
            preview: msg,
            truncated: false,
            loaded: loaded.map((item) => item.filepath),
            ...(links.length ? { [Instruction.LINKS]: links } : {}),
            ...fileState(),
          },
          attachments: [
            {
              type: "file" as const,
              mime,
              url: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`,
            },
          ],
        }
      }

      if (isBinaryFile(filepath, sample)) {
        return yield* Effect.fail(new Error(`Cannot read binary file: ${filepath}`))
      }

      const fingerprint = [
        filepath,
        params.offset || 1,
        params.limit ?? DEFAULT_READ_LIMIT,
        Option.getOrUndefined(stat.mtime)?.getTime(),
        Number(stat.size),
        createHash("sha256").update(sample).digest("hex"),
      ].join("|")
      // The same lines of an unchanged file are already in the conversation, so point back to them rather than send
      // the file again. Only a visible result counts: ctx.messages starts after the last compaction summary, and a
      // pruned result no longer holds the content.
      // An errored reply is dropped from the request, as toModelMessages drops it, unless it was aborted with content,
      // and an earlier pointer holds no content of its own.
      const earlier = ctx.messages
        .filter(
          (message) =>
            message.info.role !== "assistant" ||
            !message.info.error ||
            (SessionV1.AbortedError.isInstance(message.info.error) &&
              message.parts.some((part) => part.type !== "step-start" && part.type !== "reasoning")),
        )
        .flatMap((message) => message.parts)
        .flatMap((part) => {
          if (
            part.type === "tool" &&
            part.tool === "read" &&
            part.state.status === "completed" &&
            !part.state.time.compacted &&
            part.state.metadata?.pointer !== true &&
            part.state.metadata?.fingerprint === fingerprint
          )
            return [{ display: part.state.metadata?.display, preview: part.state.metadata?.preview }]
          // A file attached with @path was read into the message when it was sent, which counts as an earlier read.
          const attached = part.type === "text" && part.synthetic ? part.metadata?.read : undefined
          if (attached?.fingerprint === fingerprint) return [{ display: attached.display, preview: undefined }]
          return []
        })
        .at(-1)
      if (earlier && loaded.length === 0) {
        const display = earlier.display as Display | undefined
        const range = display?.type === "file" ? ` (lines ${display.lineStart}-${display.lineEnd})` : ""
        return {
          title,
          output: `File unchanged since your earlier read of ${filepath}${range} in this conversation; that result is still current, so refer to it instead of reading again. Read with a different offset or limit for other lines.`,
          metadata: {
            preview: String(earlier.preview ?? ""),
            truncated: false,
            loaded: [],
            display,
            fingerprint,
            pointer: true,
            ...fileState(),
          },
        }
      }

      const file = yield* lines(filepath, {
        limit: params.limit ?? DEFAULT_READ_LIMIT,
        offset: params.offset || 1,
        holdback,
      })
      if (file.count < file.offset && !(file.count === 0 && file.offset === 1)) {
        return yield* Effect.fail(
          new Error(`Offset ${file.offset} is out of range for this file (${file.count} lines)`),
        )
      }
      // Each line was redacted whole; under holdback the lines read are then redacted as one text, with the lines just
      // before them, so that a private key's header still marks its body. Every line stays where it was.
      const raw = holdback ? holdbackLines([...file.before, ...file.raw]).slice(file.before.length) : file.raw

      let output = [`<path>${filepath}</path>`, `<type>file</type>`, "<content>\n"].join("\n")
      // A page a web tool saved whole is web text, so whichever of its lines are read come back fenced again.
      output += WebFence.savedFile(filepath)
        ? WebFence.fenceLines(
            { tool: "read", file: filepath },
            raw.map((text, i) => ({ line: i + file.offset, text })),
            (line) => `${line.line}: ${line.text}`,
          )
        : raw.map((line, i) => `${i + file.offset}: ${line}`).join("\n")

      const last = file.offset + file.raw.length - 1
      const next = last + 1
      const truncated = file.more || file.cut
      if (file.cut) {
        output += `\n\n(Output capped at ${MAX_BYTES_LABEL}. Showing lines ${file.offset}-${last}. Use offset=${next} to continue.)`
      } else if (file.more) {
        output += `\n\n(Showing lines ${file.offset}-${last} of ${file.count}. Use offset=${next} to continue.)`
      } else {
        output += `\n\n(End of file - total ${file.count} lines)`
      }
      output += "\n</content>"

      // A language server runs the project's own programs, and some build into it. Planning starts none.
      if (!ctx.extra?.[PlanShell.EXTRA]) yield* warm(filepath)

      if (loaded.length > 0) {
        output += `\n\n<system-reminder>\n${loaded.map((item) => (holdback ? holdbackText(item.content) : item.content)).join("\n\n")}\n</system-reminder>`
      }

      return {
        title,
        output,
        metadata: {
          preview: raw.slice(0, 20).join("\n"),
          truncated,
          loaded: loaded.map((item) => item.filepath),
          ...(links.length ? { [Instruction.LINKS]: links } : {}),
          display: {
            type: "file" as const,
            path: filepath,
            text: raw.join("\n"),
            lineStart: file.offset,
            lineEnd: last,
            totalLines: file.count,
            truncated,
          },
          fingerprint,
          ...fileState(),
        },
      }
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        run(params, ctx).pipe(Effect.orDie),
    }
  }),
)
