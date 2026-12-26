import fs from "fs/promises"
import path from "path"
import { beforeAll, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Config } from "@vectordevai/core/config"
import { Location } from "@vectordevai/core/location"
import { PermissionV2 } from "@vectordevai/core/permission"
import { SessionV2 } from "@vectordevai/core/session"
import { ApplyPatchTool } from "@vectordevai/core/tool/apply-patch"
import { BashTool } from "@vectordevai/core/tool/bash"
import { EditTool } from "@vectordevai/core/tool/edit"
import { GlobTool } from "@vectordevai/core/tool/glob"
import { GrepTool } from "@vectordevai/core/tool/grep"
import { ReadTool } from "@vectordevai/core/tool/read"
import { ToolRegistry } from "@vectordevai/core/tool/registry"
import { WriteTool } from "@vectordevai/core/tool/write"
import { ToolOutputStore } from "@vectordevai/core/tool-output-store"
import { tempLocationLayer } from "./fixture/location"
import { prepareRipgrep } from "./fixture/ripgrep"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { executeTool, toolIdentity } from "./lib/tool"

// As a session does whose person answers each question with yes: only what a rule denies is refused.
const rules: PermissionV2.Rule[] = []
const denied = (input: PermissionV2.AssertInput) =>
  input.resources.filter((resource) => PermissionV2.evaluate(input.action, resource, rules).effect === "deny")
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Location.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      ApplyPatchTool.node,
      BashTool.node,
      EditTool.node,
      GlobTool.node,
      GrepTool.node,
      ReadTool.node,
      WriteTool.node,
    ]),
    [
      [Location.node, tempLocationLayer],
      [Config.node, Layer.succeed(Config.Service, Config.Service.of({ entries: () => Effect.succeed([]) }))],
      [
        PermissionV2.node,
        Layer.mock(PermissionV2.Service, {
          deniedResources: (input) => Effect.sync(() => denied(input)),
          allowedResources: () => Effect.succeed([]),
          assert: (input) =>
            Effect.suspend(() =>
              denied(input).length === 0 ? Effect.void : Effect.fail(new PermissionV2.DeniedError({ rules })),
            ),
        }),
      ],
      [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
    ],
  ),
)

const call = Effect.fnUntraced(function* (name: string, input: Record<string, unknown>) {
  const registry = yield* ToolRegistry.Service
  return yield* executeTool(registry, {
    sessionID: SessionV2.ID.make("ses_folder_rules_test"),
    ...toolIdentity,
    call: { type: "tool-call", id: `call-${name}`, name, input },
  })
})

const setup = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.promise(() => tmpdir()),
    (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
  )
  const outside = yield* Effect.promise(() => fs.realpath(dir.path))
  yield* Effect.promise(async () => {
    await Bun.write(path.join(outside, "private/a.txt"), "Words.\n")
    await Bun.write(path.join(outside, "private/deep/b.txt"), "Words.\n")
    await Bun.write(path.join(outside, "shared/a.txt"), "Words.\n")
    await Bun.write(path.join(outside, "shared/deep/b.txt"), "Words.\n")
  })
  return outside
})

const deny = (...folders: string[]) =>
  rules.splice(
    0,
    Infinity,
    { action: "*", resource: "*", effect: "allow" },
    ...folders.map((folder) => ({
      action: "external_directory",
      resource: folder.replaceAll("\\", "/"),
      effect: "deny" as const,
    })),
  )

// Every tool that opens a file, on one folder.
const calls = (folder: string): Record<string, readonly [string, Record<string, unknown>]> => ({
  read: ["read", { path: path.join(folder, "a.txt") }],
  "read a folder": ["read", { path: folder }],
  "read below": ["read", { path: path.join(folder, "deep/b.txt") }],
  grep: ["grep", { pattern: "Words", path: folder }],
  "grep a file": ["grep", { pattern: "Words", path: path.join(folder, "a.txt") }],
  glob: ["glob", { pattern: "**/*", path: folder }],
  bash: ["bash", { command: "pwd", workdir: folder }],
  edit: ["edit", { path: path.join(folder, "a.txt"), oldString: "Words", newString: "New" }],
  write: ["write", { path: path.join(folder, "new.txt"), content: "New" }],
  apply_patch: [
    "apply_patch",
    { patchText: `*** Begin Patch\n*** Add File: ${path.join(folder, "added.txt")}\n+New\n*** End Patch` },
  ],
})

describe("a rule that denies a folder outside", () => {
  beforeAll(prepareRipgrep, 65_000)

  it.live("holds for every tool that opens a file, with its star or without", () =>
    Effect.gen(function* () {
      const outside = yield* setup
      const held = path.join(outside, "private")
      for (const rule of [held, `${held}/`, path.join(held, "*")]) {
        deny(rule)
        for (const [tool, [name, input]] of Object.entries(calls(held)))
          expect({ rule, tool, type: (yield* call(name, input)).type }).toEqual({ rule, tool, type: "error" })
      }
      expect((yield* Effect.promise(() => fs.readdir(held))).sort()).toEqual(["a.txt", "deep"])
      for (const [tool, [name, input]] of Object.entries(calls(path.join(outside, "shared"))))
        expect({ tool, type: (yield* call(name, input)).type }).not.toEqual({ tool, type: "error" })
    }),
  )

  it.live("holds under a link's name, wherever the link leads, and before the folder exists", () =>
    Effect.gen(function* () {
      const outside = yield* setup
      const link = path.join(yield* setup, "link")
      yield* Effect.promise(() => fs.symlink(outside, link, "junction"))
      const refused = Effect.fnUntraced(function* (folder: string) {
        for (const [tool, [name, input]] of Object.entries(calls(folder)))
          expect({ folder, tool, type: (yield* call(name, input)).type }).toEqual({ folder, tool, type: "error" })
      })
      deny(path.join(link, "private"))
      yield* refused(path.join(link, "private"))
      // The rule names the link: the same folder under its own name is another rule's matter.
      expect((yield* call("read", { path: path.join(outside, "private/a.txt") })).type).not.toBe("error")

      deny(path.join(outside, "private"))
      yield* refused(path.join(link, "private"))

      deny(path.join(outside, "later"))
      expect((yield* call("write", { path: path.join(outside, "later/new.txt"), content: "New" })).type).toBe("error")
      expect((yield* Effect.promise(() => fs.readdir(outside))).sort()).toEqual(["private", "shared"])

      // Only the folder's own name is allowed, so a search under the link's name is refused, not empty.
      deny("*")
      rules.push({
        action: "external_directory",
        resource: path.join(outside, "*").replaceAll("\\", "/"),
        effect: "allow",
      })
      expect((yield* call("grep", { pattern: "Words", path: outside })).value).toContain("a.txt")
      expect((yield* call("grep", { pattern: "Words", path: link })).type).toBe("error")
    }),
  )

  it.live("leaves its files out of a search from the folder above", () =>
    Effect.gen(function* () {
      const outside = yield* setup
      const held = path.join(outside, "private")
      for (const rule of [held, path.join(held, "*")]) {
        deny(rule)
        for (const [name, input] of [
          ["grep", { pattern: "Words", path: outside }],
          ["glob", { pattern: "**/*.txt", path: outside }],
        ] as const) {
          const result = yield* call(name, input)
          expect(result.value).toContain(path.join(outside, "shared/deep/b.txt"))
          expect(result.value).not.toContain("private")
        }
      }
    }),
  )

  it.live("counts under the name of a link to the searched folder too, and a folder below it can be allowed", () =>
    Effect.gen(function* () {
      const outside = yield* setup
      const links = yield* setup
      const link = path.join(links, "link")
      yield* Effect.promise(() => fs.symlink(outside, link, "junction"))
      deny(path.join(link, "private"))
      rules.push({
        action: "external_directory",
        resource: path.join(link, "private/deep/*").replaceAll("\\", "/"),
        effect: "allow",
      })
      for (const [name, input] of [
        ["grep", { pattern: "Words", path: link }],
        ["glob", { pattern: "**/*.txt", path: link }],
      ] as const) {
        const result = yield* call(name, input)
        expect(result.value).toContain(path.join(outside, "private/deep/b.txt"))
        expect(result.value).not.toContain(path.join(outside, "private/a.txt"))
      }
    }),
  )

  it.live("holds for a single file under each of its names, and in a search", () =>
    Effect.gen(function* () {
      const outside = yield* setup
      const link = path.join(yield* setup, "link")
      yield* Effect.promise(() => fs.symlink(outside, link, "junction"))
      const update = (file: string) => `*** Begin Patch\n*** Update File: ${file}\n@@\n-Words.\n+New.\n*** End Patch`
      const held = path.join(outside, "private/a.txt")
      deny(held)
      for (const file of [held, path.join(link, "private/a.txt")])
        for (const [name, input] of [
          ["read", { path: file }],
          ["grep", { pattern: "Words", path: file }],
          ["edit", { path: file, oldString: "Words", newString: "New" }],
          ["write", { path: file, content: "New" }],
          ["apply_patch", { patchText: update(file) }],
        ] as const)
          expect({ file, name, type: (yield* call(name, input)).type }).toEqual({ file, name, type: "error" })
      for (const [name, input] of [
        ["grep", { pattern: "Words", path: outside }],
        ["glob", { pattern: "**/*.txt", path: outside }],
      ] as const) {
        const result = yield* call(name, input)
        expect(result.value).toContain(path.join(outside, "private/deep/b.txt"))
        expect(result.value).not.toContain(held)
      }
    }),
  )

  it.live("takes no place of a limited search from the files that are left", () =>
    Effect.gen(function* () {
      const outside = yield* setup
      yield* Effect.promise(() =>
        Promise.all(
          Array.from({ length: 200 }, (_, i) => Bun.write(path.join(outside, `private/${i}.txt`), "Words.\n")),
        ),
      )
      deny(path.join(outside, "private"))
      for (const [name, input] of [
        ["grep", { pattern: "Words", path: outside, limit: 2 }],
        ["glob", { pattern: "**/*.txt", path: outside, limit: 2 }],
      ] as const) {
        const result = yield* call(name, input)
        expect(result.value).toContain(path.join(outside, "shared/a.txt"))
        expect(result.value).toContain(path.join(outside, "shared/deep/b.txt"))
      }
    }),
  )
})
