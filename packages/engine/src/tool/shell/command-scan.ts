import { Effect, Layer } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { makeGlobalNode } from "@vectordevai/core/effect/app-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { CommandScan } from "@vectordevai/core/tool/command-scan"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { TreeSitter } from "@/util/tree-sitter"
import { dropsMarker, ShellScan } from "../shell"

export const UNREAD =
  "Vector could not tell for certain what this command does, and your settings have rules about commands, files or folders. It was not run. Try simpler commands, one at a time."

export const STOPPED =
  "Vector can no longer check commands against your settings. Restart Vector. This command was not run."

/**
 * The shell tool's scan for core's bash tool, which scheduled and parallel agents use, so that a line is held to the
 * same rules there.
 */
export const node = makeGlobalNode({
  service: CommandScan.Service,
  layer: Layer.effect(
    CommandScan.Service,
    Effect.gen(function* () {
      const read = yield* ShellScan
      return CommandScan.Service.of({
        read: (input) =>
          read({
            command: input.command,
            cwd: input.cwd,
            shell: input.shell,
            instance: {
              directory: input.directory,
              worktree: input.worktree,
              project: { vcs: input.git ? "git" : undefined },
              files: input.files,
            },
          }).pipe(
            Effect.flatMap((scan) =>
              (input.names ? scan.names : Effect.succeed({ names: [], unknown: false })).pipe(
                Effect.map(({ names, unknown }) => ({
                  ...(scan.unread || unknown
                    ? CommandScan.whole(input.command, UNREAD)
                    : { commands: [...scan.patterns] }),
                  ...found(scan),
                  names,
                })),
              ),
            ),
            // No grammar answers in this process any more (TreeSitter.poison).
            Effect.catchDefect(() =>
              Effect.succeed(CommandScan.whole(input.command, TreeSitter.poisoned() ? STOPPED : UNREAD)),
            ),
            // Commands that are the person's alone refuse the agent marker, so what drops it asks every time.
            Effect.map((line) =>
              dropsMarker(input.command)
                ? { ...line, asks: [...line.asks, { action: PermissionPolicy.AGENT_MARKER, resource: input.command }] }
                : line,
            ),
          ),
      })
    }),
  ),
  deps: [CrossSpawnSpawner.node, FSUtil.node],
})

const found = (
  scan: Pick<
    Effect.Success<ReturnType<Effect.Success<typeof ShellScan>>>,
    "dirs" | "spread" | "writes" | "reads" | "cloud"
  >,
) => ({
  directories: [...new Set([...scan.dirs, ...scan.spread])],
  writes: [...scan.writes],
  reads: [...scan.reads],
  asks: [...scan.cloud].map(([resource, item]) => ({ action: item.permission, resource })),
})

export * as EngineCommandScan from "./command-scan"
