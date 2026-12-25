export * as GlobTool from "./glob"

import { Effect, Layer, Schema } from "effect"
import path from "path"
import { makeLocationNode } from "../effect/app-node"
import { FileSystem } from "../filesystem"
import { Location } from "../location"
import { LocationMutation } from "../location-mutation"
import { Ripgrep } from "../ripgrep"
import { RelativePath } from "../schema"
import { PermissionV2 } from "../permission"
import { ExternalDirectory } from "./external-directory"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "glob"

export const Input = Schema.Struct({
  pattern: FileSystem.GlobInput.fields.pattern.annotate({ description: "Glob pattern to match files against" }),
  path: Schema.String.pipe(Schema.optional).annotate({
    description: "Directory to search. Defaults to the active Location; outside directories require approval.",
  }),
  limit: FileSystem.GlobInput.fields.limit.annotate({
    description: "Maximum results to return",
  }),
})

export const Output = Schema.Array(FileSystem.Entry)
type ModelOutput = typeof Output.Encoded

/** Format raw search results into the concise line-oriented output models expect. */
export const toModelOutput = (output: ModelOutput) => {
  const lines = output.length === 0 ? ["No files found"] : output.map((item) => item.path)
  return lines.join("\n")
}

/** Glob leaf that defaults its filesystem root to the active Location. */
const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const ripgrep = yield* Ripgrep.Service
    const location = yield* Location.Service
    const mutation = yield* LocationMutation.Service
    const permission = yield* PermissionV2.Service

    yield* tools
      .register({
        [name]: Tool.make({
          description:
            "Find files by glob pattern within the active Location. Returns concise relative file resources. Use a relative path to narrow the search and limit to bound the result count.",
          input: Input,
          output: Output,
          toModelOutput: ({ output }) => [
            {
              type: "text",
              text: toModelOutput(
                output.map((entry) => ({ ...entry, path: path.resolve(location.directory, entry.path) })),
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
              const target = yield* mutation.resolve({ path: input.path ?? ".", kind: "directory" })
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
                  root: input.path ?? ".",
                  path: input.path,
                  limit: input.limit,
                },
                sessionID: context.sessionID,
                agent: context.agent,
                source,
              })
              const limit = input.limit ?? Number.MAX_SAFE_INTEGER
              // Hidden folders such as .github are searched, as grep searches them; .git is always left out.
              const search = (limit: number) =>
                ripgrep.glob({ cwd: target.canonical, pattern: input.pattern, limit, hidden: true })
              const allowed = (entries: readonly FileSystem.Entry[]) =>
                target.externalDirectory
                  ? ExternalDirectory.withoutDenied(
                      permission,
                      { sessionID: context.sessionID, agent: context.agent, source },
                      [target.canonical, path.resolve(location.directory, input.path ?? ".")],
                      entries,
                    )
                  : Effect.succeed(entries)
              const first = yield* search(limit)
              const shown = yield* allowed(first)
              // What a rule denies takes no place from the files behind the limit.
              const all =
                shown.length < first.length && first.length >= limit
                  ? yield* allowed(yield* search(Number.MAX_SAFE_INTEGER))
                  : shown
              return all.slice(0, limit).map((entry) =>
                FileSystem.Entry.make({
                  ...entry,
                  path: RelativePath.make(
                    path.relative(location.directory, path.resolve(target.canonical, entry.path)),
                  ),
                }),
              )
            }).pipe(Effect.mapError(Tool.failure(`Unable to find files matching ${input.pattern}`))),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/glob",
  layer,
  deps: [ToolRegistry.node, Ripgrep.node, Location.node, LocationMutation.node, PermissionV2.node],
})
