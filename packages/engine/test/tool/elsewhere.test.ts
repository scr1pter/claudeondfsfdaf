import { existsSync } from "fs"
import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { Agent } from "../../src/agent/agent"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Format } from "@/format"
import { Git } from "@/git"
import { LSP } from "@/lsp/lsp"
import { Permission } from "../../src/permission"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { MessageID, SessionID } from "../../src/session/schema"
import { Instruction } from "../../src/session/instruction"
import { ApplyPatchTool } from "../../src/tool/apply_patch"
import { EditTool } from "../../src/tool/edit"
import { assertExternalDirectoryEffect } from "../../src/tool/external-directory"
import { GlobTool } from "../../src/tool/glob"
import { GrepTool } from "../../src/tool/grep"
import { LspTool } from "../../src/tool/lsp"
import { ReadTool } from "../../src/tool/read"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { WriteTool } from "../../src/tool/write"
import { filesystem, noted, there } from "../../../core/test/lib/looked-for"
import { TestInstance, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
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
    [[FSUtil.node, filesystem]],
  ),
)

type Request = Omit<PermissionV1.Request, "id" | "sessionID" | "tool">

// As a conversation does where the person answers each question with no: what `rules` allow asks nothing. The checks of a
// guest's conversation look for each file, as they do there.
const context = (requests: Request[], rules: PermissionV1.Ruleset): Tool.Context => {
  const look = (files: readonly string[]) => Effect.sync(() => files.forEach((file) => FSUtil.realpath(file)))
  const action = (permission: string, pattern: string) => Permission.evaluate(permission, pattern, rules).action
  return {
    sessionID: SessionID.make("ses_test"),
    messageID: MessageID.make("msg_test"),
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    assertReadable: (input) => look(input.files),
    assertWritable: (input) => look(input.files),
    deniedResources: (input) =>
      Effect.succeed(input.patterns.filter((pattern) => action(input.permission, pattern) === "deny")),
    allowedResources: (input) =>
      Effect.succeed(input.patterns.filter((pattern) => action(input.permission, pattern) === "allow")),
    heldRules: (permission) => Effect.succeed(Permission.held(rules, permission)),
    ask: (request) => {
      requests.push(request)
      return request.patterns.every((pattern) => action(request.permission, pattern) === "allow")
        ? Effect.void
        : Effect.die(new Error("Answered no."))
    },
  }
}

const allow = { permission: "*", pattern: "*", action: "allow" as const }
const rule = (action: "ask" | "deny", pattern: string) => ({ permission: "external_directory", pattern, action })

// Every tool that opens a file, on one name. Returns what it says.
const TOOLS = ["read", "write", "edit", "create", "patch", "move", "grep", "glob", "lsp"] as const
const run = Effect.fnUntraced(function* (tool: (typeof TOOLS)[number], file: string, ctx: Tool.Context) {
  if (tool === "read") return (yield* (yield* (yield* ReadTool).init()).execute({ filePath: file }, ctx)).output
  if (tool === "write")
    return (yield* (yield* (yield* WriteTool).init()).execute({ filePath: file, content: "New" }, ctx)).output
  if (tool === "edit" || tool === "create") {
    const args = { filePath: file, oldString: tool === "edit" ? "Words" : "", newString: "New" }
    return (yield* (yield* (yield* EditTool).init()).execute(args, ctx)).output
  }
  if (tool === "patch" || tool === "move") {
    const head = tool === "patch" ? `*** Update File: ${file}` : `*** Update File: noted.txt\n*** Move to: ${file}`
    const patchText = `*** Begin Patch\n${head}\n@@\n-Words\n+New\n*** End Patch`
    return (yield* (yield* (yield* ApplyPatchTool).init()).execute({ patchText }, ctx)).output
  }
  if (tool === "grep")
    return (yield* (yield* (yield* GrepTool).init()).execute({ pattern: "Words", path: file }, ctx)).output
  if (tool === "glob")
    return (yield* (yield* (yield* GlobTool).init()).execute({ pattern: "*", path: file }, ctx)).output
  const args = { operation: "hover" as const, filePath: file, line: 1, character: 1 }
  return (yield* (yield* (yield* LspTool).init()).execute(args, ctx)).output
}, Effect.exit)

describe("a file on another computer", () => {
  it.instance("is looked for by no tool before it is allowed", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      yield* Effect.promise(() => Bun.write(path.join(directory, "noted.txt"), "Words\n"))
      // What is looked for on this computer is noted.
      for (const tool of TOOLS) {
        const looked: string[] = []
        yield* noted(looked, run(tool, "noted.txt", context([], [])))
        expect({ tool, noted: looked.some((name) => name.includes("noted.txt")) }).toEqual({ tool, noted: true })
      }
      if (process.platform !== "win32") return
      yield* Effect.promise(() => fs.symlink("\\\\made-up-host\\share\\folder", path.join(directory, "link"), "dir"))
      // A patch moves only a file that was read.
      expect((yield* run("read", "noted.txt", context([], [allow])))._tag).toBe("Success")
      const folder = "\\\\made-up-host\\share\\folder\\*"
      const itself = "\\\\made-up-host\\share\\folder\\a.txt\\*"
      for (const file of [
        "//made-up-host/share/folder/a.txt",
        "\\\\made-up-host\\share\\folder\\a.txt",
        "\\\\?\\UNC\\made-up-host\\share\\folder\\a.txt",
        "link/a.txt",
        "link\\a.txt",
        path.join(directory, "link", "a.txt"),
      ])
        for (const tool of TOOLS) {
          const looked: string[] = []
          const requests: Request[] = []
          yield* noted(looked, run(tool, file, context(requests, [allow, rule("ask", "*")])))
          const asked = requests.filter((request) => request.permission === "external_directory")
          expect({ tool, file, looked: there(looked), asked: asked.map((request) => request.patterns) }).toEqual({
            tool,
            file,
            looked: [],
            asked: [tool === "glob" ? [itself] : ["read", "grep"].includes(tool) ? [folder, itself] : [folder]],
          })
          expect(asked[0]?.metadata.filepath).toBe("\\\\made-up-host\\share\\folder\\a.txt")
        }
      // A rule on the folder holds under each of its names, and one on the link holds as well.
      for (const pattern of ["//made-up-host/share/folder/*", `${directory}\\link\\*`])
        for (const tool of TOOLS) {
          const looked: string[] = []
          const requests: Request[] = []
          const exit = yield* noted(looked, run(tool, "link/a.txt", context(requests, [allow, rule("deny", pattern)])))
          expect({ pattern, tool, looked: there(looked), exit: exit._tag }).toEqual({
            pattern,
            tool,
            looked: [],
            exit: "Failure",
          })
        }
      // Without a name of a share it is all that the computer shares.
      const requests: Request[] = []
      const looked: string[] = []
      yield* noted(looked, run("read", "//made-up-host", context(requests, [])))
      expect({ looked: there(looked), asked: requests[0]?.patterns }).toEqual({
        looked: [],
        asked: ["\\\\made-up-host\\*"],
      })
    }),
  )

  it.instance("is held to the rules again by where it really is", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const folder = yield* tmpdirScoped()
      const outside = yield* Effect.promise(() => fs.realpath(folder))
      yield* Effect.promise(async () => {
        await Bun.write(path.join(outside, "private/a.txt"), "Words\n")
        await fs.symlink(path.join(outside, "private"), path.join(directory, "link"), "junction")
      })
      const target = path.join(directory, "link/a.txt")
      const again = Effect.fnUntraced(function* (asked: string, rules: PermissionV1.Ruleset) {
        const requests: Request[] = []
        const exit = yield* assertExternalDirectoryEffect(context(requests, rules), target, { asked: [asked] }).pipe(
          Effect.exit,
        )
        return { asked: requests.length, exit: exit._tag }
      })
      const real = path.join(outside, "private/*").replaceAll("\\", "/")
      // The person allowed the name, and it is that folder.
      expect(yield* again(real, [])).toEqual({ asked: 0, exit: "Success" })
      // It is another one, and that is asked about, or refused where a rule says so.
      expect(yield* again("//server/share/*", [])).toEqual({ asked: 1, exit: "Failure" })
      expect(yield* again("//server/share/*", [allow])).toEqual({ asked: 1, exit: "Success" })
      expect(yield* again("//server/share/*", [allow, rule("deny", real)])).toEqual({ asked: 1, exit: "Failure" })
    }),
  )

  it.instance("is not looked for when the project's folder is listed or its instructions are read", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const links = process.platform === "win32" ? ["link", "AGENTS.md", "src/AGENTS.md", ".vector/RULES.md"] : []
      yield* Effect.promise(async () => {
        await Bun.write(path.join(directory, "src/a.txt"), "Words\n")
        await Bun.write(path.join(directory, "src/CLAUDE.md"), "Rules of the folder\n")
        await Bun.write(path.join(directory, "CLAUDE.md"), "Rules of the project\n")
        await fs.mkdir(path.join(directory, ".vector"), { recursive: true })
        for (const link of links) await fs.symlink("\\\\made-up-host\\share\\folder", path.join(directory, link), "dir")
      })
      const looked: string[] = []
      const instruction = yield* Instruction.Service
      const [listed, read, paths, place] = yield* noted(
        looked,
        Effect.all([
          run("read", directory, context([], [allow])),
          run("read", "src/a.txt", context([], [allow])),
          instruction.systemPaths(),
          instruction.place(),
        ]),
      )
      const output = (exit: typeof listed) => (exit._tag === "Success" ? exit.value : "")
      expect(output(listed)).toContain("src/")
      expect(output(read)).toContain("Words")
      expect([...paths]).toContain(path.join(directory, "CLAUDE.md"))
      expect(place.sources).toEqual([])
      // A link to another computer is listed by its name, and not as a folder.
      for (const link of links.filter((item) => !item.includes("/")))
        expect(output(listed).split(/\r?\n/)).toContain(link)
      // To ask what a link is does not follow it.
      const names = links.map((link) => path.join(directory, link).toLowerCase())
      const followed = looked.filter(
        (item) =>
          !/^(?:lstat|readlink)/.test(item) &&
          names.includes(path.normalize(item.slice(item.indexOf(" ") + 1)).toLowerCase()),
      )
      if (process.platform === "win32") expect([...followed, ...there(looked)]).toEqual([])
    }),
  )

  it.instance("is held to a rule for the link's own name, wherever the link leads", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await Bun.write(path.join(outside, "private/a.txt"), "Words\n")
        await fs.symlink(path.join(outside, "private"), path.join(directory, "link"), "junction")
      })
      for (const [tool, file] of [
        ["read", "link/a.txt"],
        ["read", "link"],
        ["grep", "link/a.txt"],
        ["grep", "link"],
        ["glob", "link"],
        ["edit", "link/a.txt"],
        ["write", "link/a.txt"],
      ] as const)
        for (const pattern of [path.join(directory, "link", "*"), path.join(directory, "link")]) {
          const exit = yield* run(tool, file, context([], [allow, rule("deny", pattern)]))
          expect({ tool, file, pattern, exit: exit._tag }).toEqual({ tool, file, pattern, exit: "Failure" })
        }
      expect((yield* run("read", "link/a.txt", context([], [allow])))._tag).toBe("Success")
    }),
  )

  it.instance("is held to a rule for a drive that stands for a folder, and to one for the folder", () =>
    Effect.gen(function* () {
      if (process.platform !== "win32") return
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(outside, "docs/a.txt"), "Words\n"))
      const drive = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const free = [..."QRSTUVW"].map((letter) => `${letter}:`).find((name) => !existsSync(`${name}\\`))
          expect(Bun.spawnSync(["subst", free!, outside]).exitCode).toBe(0)
          return free!
        }),
        (name) => Effect.sync(() => Bun.spawnSync(["subst", name, "/D"])),
      )
      for (const tool of ["read", "grep"] as const)
        for (const file of [`${drive}\\docs\\a.txt`, `${drive}\\docs`]) {
          for (const pattern of [`${drive}/*`, `${drive}\\docs\\*`, `${outside}\\docs\\*`]) {
            const exit = yield* run(tool, file, context([], [allow, rule("deny", pattern)]))
            expect({ tool, file, pattern, exit: exit._tag }).toEqual({ tool, file, pattern, exit: "Failure" })
          }
          const only = [allow, rule("deny", "*"), { ...rule("deny", `${outside}\\docs\\*`), action: "allow" as const }]
          expect({ tool, file, exit: (yield* run(tool, file, context([], only)))._tag }).toEqual({
            tool,
            file,
            exit: "Success",
          })
        }
    }),
  )

  it.instance("opens where a rule allows its folder alone, by its own name and through a link", () =>
    Effect.gen(function* () {
      if (process.platform !== "win32") return
      const { directory } = yield* TestInstance
      const outside = yield* tmpdirScoped()
      // This computer, as others in its network name it.
      const share = `\\\\localhost\\${outside[0]}$${outside.slice(2)}`
      yield* Effect.promise(async () => {
        await Bun.write(path.join(outside, "docs/a.txt"), "Words\n")
        await Bun.write(path.join(outside, "other/a.txt"), "Words\n")
        await fs.symlink(`${share}\\docs`, path.join(directory, "data"), "dir")
        await fs.symlink(`${share}\\other`, path.join(directory, "other"), "dir")
      })
      const only = [allow, rule("deny", "*"), { ...rule("deny", `${share}\\docs\\*`), action: "allow" as const }]
      const named = [...only, rule("deny", path.join(directory, "data", "*"))]
      for (const [tool, file] of [
        ["read", ""],
        ["read", "\\a.txt"],
        ["grep", ""],
        ["grep", "\\a.txt"],
        ["glob", ""],
      ] as const) {
        for (const folder of [`${share}\\docs`, "data"]) {
          const exit = yield* run(tool, folder + file, context([], only))
          expect({ tool, folder, file, exit: exit._tag }).toEqual({ tool, folder, file, exit: "Success" })
        }
        for (const folder of [`${share}\\other`, "other", share]) {
          const exit = yield* run(tool, folder + file, context([], only))
          expect({ tool, folder, file, exit: exit._tag }).toEqual({ tool, folder, file, exit: "Failure" })
        }
        const exit = yield* run(tool, `data${file}`, context([], named))
        expect({ tool, file, exit: exit._tag }).toEqual({ tool, file, exit: "Failure" })
      }
      expect((yield* run("edit", "data\\a.txt", context([], named)))._tag).toBe("Failure")
      expect((yield* run("edit", "data\\a.txt", context([], only)))._tag).toBe("Success")
    }),
  )

  it.instance("is asked about first behind a link, and one refused by name is refused under each name", () =>
    Effect.gen(function* () {
      if (process.platform !== "win32") return
      const { directory } = yield* TestInstance
      const folder = yield* tmpdirScoped()
      const outside = yield* Effect.promise(() => fs.realpath(folder))
      // This computer, as others in its network name it.
      const share = `\\\\localhost\\${outside[0]}$${outside.slice(2)}`
      yield* Effect.promise(async () => {
        await Bun.write(path.join(outside, "docs/a.txt"), "Words\n")
        await Bun.write(path.join(outside, "docs/b.txt"), "Words\n")
        await fs.symlink(`${share}\\docs`, path.join(directory, "far"), "dir")
        await fs.symlink(path.join(outside, "docs"), path.join(directory, "near"), "junction")
      })
      for (const tool of ["read", "grep", "glob", "edit", "write"] as const)
        for (const [link, place] of [
          ["far", share],
          ["near", outside],
        ] as const) {
          const looked: string[] = []
          const requests: Request[] = []
          // This tool takes a folder only.
          const target = tool === "glob" ? link : `${link}\\b.txt`
          const exit = yield* noted(looked, run(tool, target, context(requests, [allow, rule("ask", "*")])))
          const asked = requests.filter((request) => request.permission === "external_directory")
          expect({
            tool,
            link,
            exit: exit._tag,
            named: asked[0]?.patterns.some((item) =>
              item.replaceAll("\\", "/").toLowerCase().startsWith(`${place}\\docs`.replaceAll("\\", "/").toLowerCase()),
            ),
            looked: looked.filter((item) => item.toLowerCase().includes("localhost")),
          }).toEqual({ tool, link, exit: "Failure", named: true, looked: [] })
        }
      for (const [link, place] of [
        ["far", share],
        ["near", outside],
      ] as const)
        for (const tool of ["read", "grep"] as const) {
          const rules = [allow, rule("deny", `${place}\\docs\\a.txt`)]
          for (const file of [`${place}\\docs\\a.txt`, `${link}\\a.txt`]) {
            const exit = yield* run(tool, file, context([], rules))
            expect({ tool, file, exit: exit._tag }).toEqual({ tool, file, exit: "Failure" })
          }
          const exit = yield* run(tool, `${link}\\b.txt`, context([], rules))
          expect({ tool, link, exit: exit._tag }).toEqual({ tool, link, exit: "Success" })
        }
    }),
  )

  it.instance("is opened once it is allowed, and not through a link into a folder a rule denies", () =>
    Effect.gen(function* () {
      if (process.platform !== "win32") return
      const outside = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await Bun.write(path.join(outside, "shared/a.txt"), "Words of all\n")
        await Bun.write(path.join(outside, "private/a.txt"), "Words of one\n")
        await fs.symlink("..\\private", path.join(outside, "shared/relative"), "dir")
        await fs.symlink(path.join(outside, "private"), path.join(outside, "shared/junction"), "junction")
      })
      // This computer, as others in its network name it.
      const share = `\\\\localhost\\${outside[0]}$${outside.slice(2)}`
      const read = Effect.fnUntraced(function* (file: string) {
        const requests: Request[] = []
        const rules = [allow, rule("deny", `${share}\\private\\*`), rule("deny", `${outside}\\private\\*`)]
        const exit = yield* run("read", `${share}\\${file}`, context(requests, rules))
        const asked = requests.filter((request) => request.permission === "external_directory")
        return { file, output: exit._tag === "Success" ? exit.value : "", asked: asked.length }
      })
      const shared = yield* read("shared\\a.txt")
      expect(shared.output).toContain("Words of all")
      expect(shared.asked).toBe(1)
      for (const file of ["private\\a.txt", "shared\\relative\\a.txt", "shared\\junction\\a.txt"])
        expect((yield* read(file)).output).not.toContain("Words of one")
    }),
  )
})
