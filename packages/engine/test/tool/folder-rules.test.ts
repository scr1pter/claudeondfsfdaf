import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Cause, Effect, Exit, Layer } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Agent } from "@/agent/agent"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Format } from "@/format"
import { Git } from "@/git"
import { LSP } from "@/lsp/lsp"
import { Instruction } from "@/session/instruction"
import { ApplyPatchTool } from "@/tool/apply_patch"
import { EditTool } from "@/tool/edit"
import { GlobTool } from "@/tool/glob"
import { GrepTool } from "@/tool/grep"
import { ReadTool } from "@/tool/read"
import type * as Tool from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { WriteTool } from "@/tool/write"
import { Permission } from "../../src/permission"
import { MessageID, SessionID } from "../../src/session/schema"
import { TestInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(
    LayerNode.compile(
      LayerNode.group([
        Agent.node,
        CrossSpawnSpawner.node,
        EventV2Bridge.node,
        Format.node,
        FSUtil.node,
        Git.node,
        Instruction.node,
        LSP.node,
        Ripgrep.node,
        Truncate.node,
      ]),
    ),
    testInstanceStoreLayer,
  ),
)

// As a conversation does where the person answers each question with yes: only what a rule denies is refused.
const context = (rules: PermissionV1.Ruleset): Tool.Context => {
  const denied = (permission: string, patterns: readonly string[]) =>
    patterns.filter((pattern) => Permission.evaluate(permission, pattern, rules).action === "deny")
  return {
    sessionID: SessionID.make("ses_test"),
    messageID: MessageID.make("msg_test"),
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    deniedResources: (request) => Effect.succeed(denied(request.permission, request.patterns)),
    denyRules: (permission, pattern) =>
      Effect.succeed(
        rules.filter(
          (rule) => rule.action === "deny" && Permission.evaluate(permission, pattern, [rule]).action === "deny",
        ),
      ),
    ask: (request) => {
      const [pattern] = denied(request.permission, request.patterns)
      if (pattern === undefined) return Effect.void
      return Effect.die(new PermissionV1.DeniedError({ ruleset: rules, permission: request.permission, pattern }))
    },
  }
}

const refused = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    Effect.exit,
    Effect.map((exit) => Exit.isFailure(exit) && Cause.squash(exit.cause) instanceof PermissionV1.DeniedError),
  )

const setup = Effect.fnUntraced(function* () {
  const outside = yield* tmpdirScoped()
  const instance = yield* TestInstance
  yield* Effect.promise(async () => {
    await Bun.write(path.join(outside, "private/a.txt"), "Words.\n")
    await Bun.write(path.join(outside, "private/deep/b.txt"), "Words.\n")
    await Bun.write(path.join(outside, "shared/c.txt"), "Words.\n")
    await fs.symlink(path.join(outside, "private"), path.join(instance.directory, "link"), "junction")
  })
  const held = path.join(outside, "private")
  const rules = (folder: string) =>
    Permission.fromConfig({ external_directory: { "*": "allow", [folder.replaceAll("\\", "/")]: "deny" } })
  return { outside, held, rules, directory: instance.directory }
})

describe("a rule that denies a folder outside", () => {
  it.instance("holds for every tool that opens a file, with its star or without, and through a link", () =>
    Effect.gen(function* () {
      const { outside, held, rules, directory } = yield* setup()
      const read = yield* (yield* ReadTool).init()
      const edit = yield* (yield* EditTool).init()
      const write = yield* (yield* WriteTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const grep = yield* (yield* GrepTool).init()
      const glob = yield* (yield* GlobTool).init()
      const calls: Record<string, (folder: string, ctx: Tool.Context) => Effect.Effect<boolean>> = {
        read: (folder, ctx) => refused(read.execute({ filePath: path.join(folder, "a.txt") }, ctx)),
        "read a folder": (folder, ctx) => refused(read.execute({ filePath: folder }, ctx)),
        "read below": (folder, ctx) => refused(read.execute({ filePath: path.join(folder, "deep/b.txt") }, ctx)),
        edit: (folder, ctx) =>
          refused(edit.execute({ filePath: path.join(folder, "a.txt"), oldString: "Words", newString: "New" }, ctx)),
        write: (folder, ctx) => refused(write.execute({ filePath: path.join(folder, "new.txt"), content: "New" }, ctx)),
        apply_patch: (folder, ctx) =>
          refused(
            patch.execute(
              { patchText: `*** Begin Patch\n*** Add File: ${path.join(folder, "new.txt")}\n+New\n*** End Patch` },
              ctx,
            ),
          ),
        grep: (folder, ctx) => refused(grep.execute({ pattern: "Words", path: folder }, ctx)),
        glob: (folder, ctx) => refused(glob.execute({ pattern: "**/*", path: folder }, ctx)),
      }
      for (const rule of [held, `${held}/`, path.join(held, "*")])
        for (const [tool, call] of Object.entries(calls))
          for (const folder of [held, path.join(directory, "link")])
            expect({ rule, tool, folder, refused: yield* call(folder, context(rules(rule))) }).toEqual({
              rule,
              tool,
              folder,
              refused: true,
            })
      expect((yield* Effect.promise(() => fs.readdir(held))).sort()).toEqual(["a.txt", "deep"])
      expect(yield* calls.read(path.join(outside, "shared"), context(rules(held)))).toBe(false)
    }),
  )

  it.instance("leaves its files out of a search from the folder above", () =>
    Effect.gen(function* () {
      const { outside, held, rules } = yield* setup()
      const grep = yield* (yield* GrepTool).init()
      const glob = yield* (yield* GlobTool).init()
      for (const rule of [held, path.join(held, "*")]) {
        const ctx = context(rules(rule))
        for (const { output } of [
          yield* grep.execute({ pattern: "Words", path: outside }, ctx),
          yield* glob.execute({ pattern: "**/*.txt", path: outside }, ctx),
        ]) {
          expect(output).toContain("c.txt")
          expect(output).not.toMatch(/[ab]\.txt/)
        }
      }
    }),
  )

  it.instance("takes no place of a file search from the files that are left", () =>
    Effect.gen(function* () {
      const { outside, held, rules } = yield* setup()
      const files = (folder: string, count: number) =>
        Effect.promise(() =>
          Promise.all(Array.from({ length: count }, (_, i) => Bun.write(path.join(outside, folder, `${i}.txt`), ""))),
        )
      yield* files("private", 150)
      const glob = yield* (yield* GlobTool).init()
      const search = glob.execute({ pattern: "**/*.txt", path: outside }, context(rules(held)))
      const few = yield* search
      expect(few.output).toBe(path.join(outside, "shared/c.txt"))
      expect(few.metadata).toMatchObject({ count: 1, truncated: false })

      yield* files("shared", 150)
      const many = yield* search
      expect(many.output).not.toContain("private")
      expect(many.output).toContain("Results are truncated")
      expect(many.metadata).toMatchObject({ count: 100, truncated: true })
    }),
  )
})

describe("a rule that denies a single file outside", () => {
  it.instance("holds for every tool that opens it, under each of its names, and in a search", () =>
    Effect.gen(function* () {
      const { outside, rules, directory } = yield* setup()
      const read = yield* (yield* ReadTool).init()
      const edit = yield* (yield* EditTool).init()
      const write = yield* (yield* WriteTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const grep = yield* (yield* GrepTool).init()
      const glob = yield* (yield* GlobTool).init()
      const held = path.join(outside, "private/a.txt")
      const ctx = context(rules(held))
      const words = { oldString: "Words", newString: "New" }
      const update = (file: string) => `*** Begin Patch\n*** Update File: ${file}\n@@\n-Words.\n+New.\n*** End Patch`
      for (const file of [held, path.join(directory, "link/a.txt")])
        expect({
          file,
          read: yield* refused(read.execute({ filePath: file }, ctx)),
          grep: yield* refused(grep.execute({ pattern: "Words", path: file }, ctx)),
          edit: yield* refused(edit.execute({ filePath: file, ...words }, ctx)),
          write: yield* refused(write.execute({ filePath: file, content: "New" }, ctx)),
          apply_patch: yield* refused(patch.execute({ patchText: update(file) }, ctx)),
        }).toEqual({ file, read: true, grep: true, edit: true, write: true, apply_patch: true })
      for (const { output } of [
        yield* grep.execute({ pattern: "Words", path: outside }, ctx),
        yield* glob.execute({ pattern: "**/*.txt", path: outside }, ctx),
      ]) {
        expect(output).toContain("b.txt")
        expect(output).not.toContain("a.txt")
      }
      expect(yield* refused(read.execute({ filePath: path.join(outside, "private/deep/b.txt") }, ctx))).toBe(false)
    }),
  )
})

describe("a rule that denies the edits in a folder of the project", () => {
  it.instance(
    "holds through a link in the project and under another name of the project's folder",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const outside = yield* tmpdirScoped()
        yield* Effect.promise(async () => {
          await Bun.write(path.join(directory, "secrets/a.txt"), "Words.\n")
          await fs.symlink(path.join(directory, "secrets"), path.join(directory, "pub"), "junction")
          await fs.symlink(directory, path.join(outside, "project"), "junction")
        })
        const write = yield* (yield* WriteTool).init()
        const patch = yield* (yield* ApplyPatchTool).init()
        const ctx = context(Permission.fromConfig({ external_directory: "allow", edit: { "secrets/*": "deny" } }))
        for (const folder of [
          path.join(directory, "secrets"),
          path.join(directory, "pub"),
          path.join(outside, "project/secrets"),
          path.join(outside, "project/pub"),
        ]) {
          const file = path.join(folder, "new.txt")
          const added = `*** Begin Patch\n*** Add File: ${file}\n+New\n*** End Patch`
          expect({
            folder,
            write: yield* refused(write.execute({ filePath: file, content: "New" }, ctx)),
            apply_patch: yield* refused(patch.execute({ patchText: added }, ctx)),
          }).toEqual({ folder, write: true, apply_patch: true })
        }
        expect(yield* Effect.promise(() => fs.readdir(path.join(directory, "secrets")))).toEqual(["a.txt"])
      }),
    { git: true },
  )

  it.instance(
    "counts outside under the name a rule opens a folder by, and under each it refuses one by",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const outside = yield* tmpdirScoped()
        yield* Effect.promise(async () => {
          await Bun.write(path.join(outside, "plans/a.md"), "Words.\n")
          await fs.symlink(path.join(outside, "plans"), path.join(outside, "link"), "junction")
        })
        const write = yield* (yield* WriteTool).init()
        const rule = path.relative(directory, path.join(outside, "link/*")).replaceAll("\\", "/")
        const ctx = context(
          Permission.fromConfig({ external_directory: "allow", edit: { "*": "deny", [rule]: "allow" } }),
        )
        expect(yield* refused(write.execute({ filePath: path.join(outside, "link/b.md"), content: "New" }, ctx))).toBe(
          false,
        )
        expect(yield* refused(write.execute({ filePath: path.join(outside, "plans/c.md"), content: "New" }, ctx))).toBe(
          true,
        )
        const held = path.relative(directory, path.join(outside, "plans/*")).replaceAll("\\", "/")
        const refusal = context(Permission.fromConfig({ external_directory: "allow", edit: { [held]: "deny" } }))
        for (const folder of ["plans", "link"])
          expect({
            folder,
            refused: yield* refused(
              write.execute({ filePath: path.join(outside, folder, "d.md"), content: "New" }, refusal),
            ),
          }).toEqual({ folder, refused: true })
      }),
    { git: true },
  )
})
