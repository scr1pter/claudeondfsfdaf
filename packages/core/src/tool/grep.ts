export * as GrepTool from "./grep"

import { ToolFailure } from "@vectordevai/llm"
import { Effect, Layer, Schema } from "effect"
import path from "path"
import { makeLocationNode } from "../effect/app-node"
import { FileSystem } from "../filesystem"
import { FSUtil } from "../fs-util"
import { Location } from "../location"
import { LocationMutation } from "../location-mutation"
import { PermissionV2 } from "../permission"
import { WebFence } from "../research/fence"
import { Ripgrep } from "../ripgrep"
import { RelativePath } from "../schema"
import { ExternalDirectory } from "./external-directory"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "grep"

export const Input = Schema.Struct({
  pattern: FileSystem.GrepInput.fields.pattern.annotate({
    description: "Regex pattern to search for in file contents",
  }),
  path: Schema.String.pipe(Schema.optional).annotate({
    description:
      "Existing literal file or directory to search. Relative paths use the active Location, which is also the default; outside paths require approval. No glob expansion; use include for file globs.",
  }),
  include: FileSystem.GrepInput.fields.include.annotate({
    description: 'File glob to include in the search (for example, "*.js" or "*.{ts,tsx}")',
  }),
  limit: FileSystem.GrepInput.fields.limit.annotate({
    description: "Maximum matches to return",
  }),
})

export const Output = Schema.Array(FileSystem.Match)
type ModelOutput = typeof Output.Encoded

/**
 * Format raw search matches into the familiar concise model output. Lines from a page a web tool saved whole are web
 * text, so they come back fenced again.
 */
export const toModelOutput = (output: ModelOutput) => {
  const render = (match: { readonly line: number; readonly text: string }) => `  Line ${match.line}: ${match.text}`
  return [
    output.length === 0 ? "No files found" : `Found ${output.length} matches`,
    ...[...Map.groupBy(output, (match) => match.entry.path).entries()].flatMap(([file, matches], index) => [
      ...(index > 0 ? [""] : []),
      `${file}:`,
      ...(WebFence.savedFile(file)
        ? [WebFence.fenceLines({ tool: name, file }, matches, render)]
        : matches.map(render)),
    ]),
  ].join("\n")
}

/** Grep leaf that defaults its filesystem root to the active Location. */
const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const fs = yield* FSUtil.Service
    const ripgrep = yield* Ripgrep.Service
    const location = yield* Location.Service
    const mutation = yield* LocationMutation.Service
    const permission = yield* PermissionV2.Service

    yield* tools
      .register({
        [name]: Tool.make({
          description:
            "Search file contents by regular expression within the active Location or an absolute managed tool-output file. Use an existing literal file or directory path to narrow the search (no shell or glob expansion), include to filter files by glob, and limit to bound the match count. Returns concise file resources, line numbers, and bounded line previews.",
          input: Input,
          output: Output,
          toModelOutput: ({ output }) => [
            {
              type: "text",
              text: toModelOutput(
                output.map((match) => ({
                  ...match,
                  entry: { ...match.entry, path: path.resolve(location.directory, match.entry.path) },
                })),
              ),
            },
          ],
          execute: (input, context) =>
            Effect.gen(function* () {
              const source = {
                type: "tool" as const,
                messageID: context.assistantMessageID,
                callID: context.toolCallID,
              }
              const target = yield* mutation.resolve({ path: input.path ?? "." })
              if (target.externalDirectory)
                yield* permission.assert({
                  ...LocationMutation.externalDirectoryPermission(target.externalDirectory),
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source,
                })
              yield* permission.assert({
                action: name,
                resources: [input.pattern],
                save: ["*"],
                metadata: {
                  root: ".",
                  path: input.path,
                  include: input.include,
                  limit: input.limit,
                },
                sessionID: context.sessionID,
                agent: context.agent,
                source,
              })
              const info = yield* fs.stat(target.canonical).pipe(
                Effect.catchReason(
                  "PlatformError",
                  "NotFound",
                  () =>
                    new ToolFailure({
                      message: `Search path does not exist: ${input.path ?? "."}. 'path' is a literal file or directory; use 'include' for file globs.`,
                    }),
                ),
              )
              if (info.type !== "Directory" && info.type !== "File")
                return yield* new ToolFailure({
                  message: `Search path is not a file or directory: ${input.path ?? "."}`,
                })
              const cwd = info.type === "Directory" ? target.canonical : path.dirname(target.canonical)
              const found =
                info.type === "Directory"
                  ? yield* ripgrep.find({
                      cwd,
                      pattern: input.include ?? "*",
                      hidden: true,
                      limit: Number.MAX_SAFE_INTEGER,
                    })
                  : []
              const listed = target.externalDirectory
                ? yield* ExternalDirectory.withoutDenied(
                    permission,
                    { sessionID: context.sessionID, agent: context.agent, source },
                    [cwd, path.resolve(location.directory, input.path ?? ".")],
                    found,
                  )
                : found
              const candidates =
                info.type === "File"
                  ? [{ file: `./${path.basename(target.canonical)}`, resource: target.resource }]
                  : listed.map((entry) => ({
                      file: `./${entry.path}`,
                      resource: (target.externalDirectory
                        ? path.resolve(cwd, entry.path)
                        : path.relative(location.directory, path.resolve(cwd, entry.path))
                      ).replaceAll("\\", "/"),
                    }))
              const read = {
                action: "read",
                resources: candidates.map((entry) => entry.resource),
                save: ["*"],
                sessionID: context.sessionID,
                agent: context.agent,
                source,
              }
              // Listing filenames reads no file contents. Filter denials before one
              // batched approval, then bind the content search to that admitted set.
              const denied =
                info.type === "Directory" ? new Set(yield* permission.deniedResources(read)) : new Set<string>()
              const admitted = candidates.filter((entry) => !denied.has(entry.resource))
              if (!admitted.length) return []
              yield* permission.assert({ ...read, resources: admitted.map((entry) => entry.resource) })
              return yield* ripgrep
                .grep({
                  cwd,
                  pattern: input.pattern,
                  // A bare "-" means stdin to ripgrep, even after its option delimiter.
                  file: info.type === "File" ? admitted[0].file : undefined,
                  files: info.type === "Directory" ? admitted.map((entry) => entry.file) : undefined,
                  include: input.include,
                  limit: input.limit ?? Number.MAX_SAFE_INTEGER,
                })
                .pipe(
                  Effect.map((result) =>
                    result.map((match) =>
                      FileSystem.Match.make({
                        ...match,
                        entry: FileSystem.Entry.make({
                          ...match.entry,
                          path: RelativePath.make(
                            path.relative(location.directory, path.resolve(cwd, match.entry.path)),
                          ),
                        }),
                      }),
                    ),
                  ),
                )
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure ? error : Tool.failure(`Unable to grep for ${input.pattern}`)(error),
              ),
            ),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/grep",
  layer,
  deps: [ToolRegistry.node, FSUtil.node, Ripgrep.node, Location.node, LocationMutation.node, PermissionV2.node],
})
