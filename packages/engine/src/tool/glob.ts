import path from "path"
import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { assertElsewhere, assertExternalDirectoryEffect, filterReadListing, withoutDenied } from "./external-directory"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { holdbackLines } from "@vectordevai/core/review/holdback"
import DESCRIPTION from "./glob.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  pattern: Schema.String.annotate({ description: "The glob pattern to match files against" }),
  path: Schema.optional(Schema.String).annotate({
    description: `The directory to search in. If not specified, the current working directory will be used. IMPORTANT: Omit this field to use the default directory. DO NOT enter "undefined" or "null" - simply omit it for the default behavior. Must be a valid directory path if provided.`,
  }),
})

export const GlobTool = Tool.define(
  "glob",
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const ripgrep = yield* Ripgrep.Service
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: { pattern: string; path?: string }, ctx: Tool.Context) =>
        Effect.gen(function* () {
          const ins = yield* InstanceState.context
          let search = params.path ?? ins.directory
          search = path.isAbsolute(search) ? search : path.resolve(ins.directory, search)
          ProcessIsolation.assertToolPath(search)
          const asked = yield* assertElsewhere(ctx, search, { kind: "directory" })
          // A guest family may not list a private task folder or a folder holding one, nor learn through a stat or an
          // ask whether one exists.
          if (ctx.assertReadable) yield* ctx.assertReadable({ files: [search], recursive: true })
          yield* ctx.ask({
            permission: "glob",
            patterns: [params.pattern],
            always: ["*"],
            metadata: {
              pattern: params.pattern,
              path: params.path,
            },
          })

          const info = yield* fs.stat(search).pipe(Effect.catch(() => Effect.succeed(undefined)))
          if (info?.type === "File") {
            throw new Error(`glob path must be a directory: ${search}`)
          }
          yield* assertExternalDirectoryEffect(ctx, search, {
            bypass: false,
            kind: "directory",
            asked,
          })

          const limit = 100
          // One over the limit distinguishes "exactly limit files matched" from
          // "more than we are showing"; only the first limit are reported. Hidden folders such as .github are
          // searched, as grep searches them; ripgrep.glob always leaves .git out.
          const find = (limit: number) =>
            ripgrep.glob({ cwd: search, pattern: params.pattern, limit, hidden: true }).pipe(
              Effect.flatMap((files) =>
                withoutDenied(ctx, search, files, (file) => [
                  path.resolve(search, file.path),
                  path.resolve(FSUtil.realpath(search), file.path),
                ]).pipe(
                  // Preserve the existing glob ask; filtering reports hard read denials
                  // without granting an ask or changing ordinary non-review listings.
                  Effect.flatMap((kept) =>
                    filterReadListing(ctx, ins.worktree, kept, (file) => path.resolve(search, file.path), {
                      folder: search,
                    }),
                  ),
                  Effect.map((admitted) => ({ files, admitted })),
                ),
              ),
            )
          const first = yield* find(limit + 1)
          // What a rule denies takes no place from the files behind the limit.
          const admitted =
            first.files.length > limit && first.admitted.length < first.files.length
              ? (yield* find(Number.MAX_SAFE_INTEGER)).admitted
              : first.admitted
          const truncated = admitted.length > limit
          const shown = admitted.slice(0, limit)

          const output = []
          if (shown.length === 0) output.push("No files found")
          if (shown.length > 0) {
            const names = shown.map((file) => {
              const absolute = path.resolve(search, file.path)
              const relative = path.relative(ins.directory, absolute)
              // Relative to the working directory when inside it: a third of the tokens of absolute paths.
              return relative.startsWith("..") || path.isAbsolute(relative) ? absolute : relative
            })
            // VS-34's tool half (SF-14): in a review session under holdback "secrets" a name is redacted as the read
            // tool redacts a directory's entries, so a file named after a token does not spell it out.
            output.push(...(ctx.extra?.holdback === "secrets" ? holdbackLines(names) : names))
            if (truncated) {
              output.push("")
              output.push(
                `(Results are truncated: showing first ${limit} results. Consider using a more specific path or pattern.)`,
              )
            }
          }

          return {
            title: path.relative(ins.worktree, search),
            metadata: {
              count: shown.length,
              truncated,
            },
            output: output.join("\n"),
          }
        }).pipe(Effect.orDie),
    }
  }),
)
