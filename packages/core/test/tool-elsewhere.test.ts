import fs from "fs/promises"
import path from "path"
import { beforeAll, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Config } from "@vectordevai/core/config"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Location } from "@vectordevai/core/location"
import type { LocationMutation } from "@vectordevai/core/location-mutation"
import { PermissionV2 } from "@vectordevai/core/permission"
import { SessionV2 } from "@vectordevai/core/session"
import { ApplyPatchTool } from "@vectordevai/core/tool/apply-patch"
import { BashTool } from "@vectordevai/core/tool/bash"
import { EditTool } from "@vectordevai/core/tool/edit"
import { ExternalDirectory } from "@vectordevai/core/tool/external-directory"
import { GlobTool } from "@vectordevai/core/tool/glob"
import { GrepTool } from "@vectordevai/core/tool/grep"
import { ReadTool } from "@vectordevai/core/tool/read"
import { ToolRegistry } from "@vectordevai/core/tool/registry"
import { WriteTool } from "@vectordevai/core/tool/write"
import { ToolOutputStore } from "@vectordevai/core/tool-output-store"
import { tempLocationLayer } from "./fixture/location"
import { prepareRipgrep } from "./fixture/ripgrep"
import { testEffect } from "./lib/effect"
import { filesystem, noted, there } from "./lib/looked-for"
import { executeTool, toolIdentity } from "./lib/tool"

// A session whose person answers each question about a folder with no, unless `rules` say something else.
const rules: PermissionV2.Rule[] = []
const asked: PermissionV2.AssertInput[] = []
const denied = (input: PermissionV2.AssertInput) =>
  input.resources.filter((resource) => PermissionV2.evaluate(input.action, resource, rules).effect === "deny")
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Location.node,
      PermissionV2.node,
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
      [FSUtil.node, filesystem],
      [Location.node, tempLocationLayer],
      [Config.node, Layer.succeed(Config.Service, Config.Service.of({ entries: () => Effect.succeed([]) }))],
      [
        PermissionV2.node,
        Layer.mock(PermissionV2.Service, {
          deniedResources: (input) => Effect.sync(() => denied(input)),
          allowedResources: (input) =>
            Effect.sync(() =>
              input.resources.filter((name) => PermissionV2.evaluate(input.action, name, rules).effect === "allow"),
            ),
          assert: (input) =>
            Effect.suspend(() => {
              asked.push(input)
              return denied(input).length === 0 ? Effect.void : Effect.fail(new PermissionV2.DeniedError({ rules }))
            }),
        }),
      ],
      [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
    ],
  ),
)

const held = (action: string, resource: string) => ({ action, resource, effect: "deny" as const })
const reset = (...next: PermissionV2.Rule[]) => {
  asked.length = 0
  rules.splice(0, Infinity, { action: "*", resource: "*", effect: "allow" }, ...next)
}

// Every tool that opens a file, on one name.
const calls = (file: string) =>
  [
    ["read", { path: file }],
    ["grep", { pattern: "Words", path: file }],
    ["glob", { pattern: "**/*", path: file }],
    ["bash", { command: "pwd", workdir: file }],
    ["edit", { path: file, oldString: "Words", newString: "New" }],
    ["write", { path: file, content: "New" }],
    ["apply_patch", { patchText: `*** Begin Patch\n*** Add File: ${file}\n+New\n*** End Patch` }],
    ["apply_patch", { patchText: `*** Begin Patch\n*** Update File: ${file}\n@@\n-Words\n+New\n*** End Patch` }],
  ] as const

const call = Effect.fnUntraced(function* (name: string, input: Record<string, unknown>) {
  return yield* executeTool(yield* ToolRegistry.Service, {
    sessionID: SessionV2.ID.make("ses_elsewhere_test"),
    ...toolIdentity,
    call: { type: "tool-call", id: `call-${name}`, name, input },
  })
})

describe("a file on another computer", () => {
  beforeAll(prepareRipgrep, 65_000)

  it.live("is looked for by no tool before it is allowed", () =>
    Effect.gen(function* () {
      const location = yield* Location.Service
      yield* Effect.promise(() => Bun.write(path.join(location.directory, "noted.txt"), "Words.\n"))
      // What is looked for on this computer is noted.
      for (const [name, input] of calls("noted.txt")) {
        const names: string[] = []
        reset(held("*", "*"))
        yield* noted(names, call(name, input))
        expect({ name, noted: names.some((item) => item.includes("noted.txt")) }).toEqual({ name, noted: true })
      }
      if (process.platform !== "win32") return
      yield* Effect.promise(() =>
        fs.symlink("\\\\made-up-host\\share\\folder", path.join(location.directory, "link"), "dir"),
      )
      for (const file of [
        "//made-up-host/share/folder/a.txt",
        "\\\\made-up-host\\share\\folder\\a.txt",
        "\\\\?\\UNC\\made-up-host\\share\\folder\\a.txt",
      ])
        for (const [name, input] of calls(file)) {
          const names: string[] = []
          reset(held("external_directory", "*"))
          const result = yield* noted(names, call(name, input))
          expect({ name, file, type: result.type, names: there(names) }).toEqual({
            name,
            file,
            type: "error",
            names: [],
          })
          const folder = "//made-up-host/share/folder/*"
          const itself = "//made-up-host/share/folder/a.txt/*"
          expect({ name, file, asked: asked.map((item) => [item.action, item.resources]) }).toEqual({
            name,
            file,
            asked: [
              [
                "external_directory",
                ["glob", "bash"].includes(name)
                  ? [itself]
                  : ["read", "grep"].includes(name)
                    ? [folder, itself]
                    : // The rule for the folder refuses the file in it by its own name as well.
                      [folder, "//made-up-host/share/folder/a.txt"],
              ],
            ],
          })
        }
      // A link in the project leads out of it, which no tool here follows.
      for (const [name, input] of calls("link/a.txt")) {
        const names: string[] = []
        reset()
        const result = yield* noted(names, call(name, input))
        expect({ name, type: result.type, names: there(names) }).toEqual({ name, type: "error", names: [] })
      }
    }),
  )

  it.live("is held to the rules again by where it really is", () =>
    Effect.gen(function* () {
      const target = (folder: string, settle?: LocationMutation.Target["settle"]): LocationMutation.Target => ({
        canonical: `${folder}/a.txt`,
        resource: `${folder}/a.txt`,
        externalDirectory: {
          action: "external_directory",
          directory: folder,
          resource: `${folder}/*`,
          requested: "//server/share/open/*",
          files: ["//server/share/open/a.txt", `${folder}/a.txt`],
          save: `${folder}/*`,
        },
        ...(settle ? { settle } : {}),
      })
      const assert = Effect.fnUntraced(function* (real: string, ...next: PermissionV2.Rule[]) {
        reset(...next)
        const exit = yield* ExternalDirectory.assert(
          yield* PermissionV2.Service,
          { sessionID: SessionV2.ID.make("ses_elsewhere_test") },
          [
            target(
              "//server/share/open",
              Effect.sync(() => target(real)),
            ),
          ],
        ).pipe(Effect.option)
        return { asked: asked.map((item) => item.resources), exit }
      })
      const same = yield* assert("//server/share/open")
      expect(same.asked).toEqual([["//server/share/open/*"]])
      const led = yield* assert("//server/share/private")
      expect(led.asked).toEqual([["//server/share/open/*"], ["//server/share/private/*"]])
      expect(led.exit).toMatchObject({ value: [{ canonical: "//server/share/private/a.txt" }] })
      const refused = yield* assert("//server/share/private", held("external_directory", "//server/share/private/*"))
      expect(refused.exit._tag).toBe("None")
      // One word for the file by its name is enough, unless a rule denies the folder it really lies in.
      const file = target("//server/share/open")
      const named = {
        ...file,
        externalDirectory: { ...file.externalDirectory!, itself: "//server/share/open/a.txt/*" },
        settle: Effect.succeed(file),
      }
      const byName = Effect.fnUntraced(function* (...next: PermissionV2.Rule[]) {
        reset(held("external_directory", "*"), ...next)
        const permission = yield* PermissionV2.Service
        const exit = yield* ExternalDirectory.assert(
          permission,
          { sessionID: SessionV2.ID.make("ses_elsewhere_test") },
          [named],
        ).pipe(Effect.option)
        return { asked: asked.map((item) => item.resources), exit: exit._tag }
      })
      const allowed = (resource: string) => ({ action: "external_directory", resource, effect: "allow" as const })
      expect(yield* byName(allowed("//server/share/open/*"))).toEqual({
        asked: [["//server/share/open/a.txt/*"]],
        exit: "Some",
      })
      expect(yield* byName(allowed("//server/share/open/a.txt/*"))).toMatchObject({ exit: "None" })
      const before = yield* assert("//server/share/private", held("external_directory", "//server/share/open/*"))
      // A rule for the folder refuses the file in it by its own name as well.
      expect(before).toMatchObject({
        asked: [["//server/share/open/*", "//server/share/open/a.txt"]],
        exit: { _tag: "None" },
      })
    }),
  )
})
