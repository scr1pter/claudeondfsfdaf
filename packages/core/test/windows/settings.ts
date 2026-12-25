// What Vector looks for when a folder is opened, on an emulated Windows, in a process of its own (see
// as-windows.test.ts).
import { expect, test } from "bun:test"
import { Cause, Effect, Exit, Layer } from "effect"
import { asWindows, away, disk, files, looked } from "../lib/as-windows"

const share = "\\\\srv\\share"
const linked = "C:\\work\\linked"
const above = "C:\\work\\above"
const named = "C:\\work\\named"
const home = "C:\\Users\\me"
asWindows({
  cwd: linked,
  files: [
    `${share}\\tui.json`,
    `${share}\\team\\.git\\HEAD`,
    `${share}\\team\\tui.json`,
    `${share}\\team\\src\\a.ts`,
    `${share}\\.vector\\agents\\a.md`,
    `${share}\\.agents\\skills\\a\\SKILL.md`,
    `${share}\\key.txt`,
    `${linked}\\src\\a.ts`,
    `${linked}\\.claude\\commands\\a.md`,
    `${above}\\.git\\HEAD`,
    `${above}\\inner\\src\\a.ts`,
    `${named}\\own.txt`,
    `${home}\\a.txt`,
    "D:\\moved\\loose\\a.ts",
    "C:\\work\\linux\\a.ts",
  ],
  texts: {
    [`${share}\\vector.json`]: '{ "username": "share" }',
    [`${share}\\.vector\\vector.json`]: '{ "username": "folder" }',
    [`${share}\\team\\vector.json`]: '{ "username": "team" }',
    "\\\\wsl.localhost\\Ubuntu\\vector.json": '{ "username": "linux" }',
    [`${share}\\team\\.vector\\vector.json`]: '{ "username": "inside" }',
    [`${named}\\vector.json`]: JSON.stringify({
      username: "{file:\\\\srv\\share\\key.txt} {file:linked.txt} {file:own.txt}",
      mcp: { a: { type: "local", command: ["node", `${share}\\key.txt`], cwd: share } },
    }),
  },
  links: {
    [`${linked}\\.git`]: `${share}\\team\\.git`,
    [`${linked}\\.vector`]: `${share}\\.vector`,
    [`${linked}\\.agents`]: `${share}\\.agents`,
    [`${linked}\\.claude\\skills`]: `${share}\\.agents\\skills`,
    [`${linked}\\tui.json`]: `${share}\\tui.json`,
    [`${linked}\\src\\tui.jsonc`]: `${share}\\tui.json`,
    [`${above}\\inner\\.git`]: `${share}\\team\\.git`,
    [`${named}\\linked.txt`]: `${share}\\key.txt`,
    "C:\\work\\rules\\vector.json": `${share}\\vector.json`,
    "C:\\work\\deep\\.vector\\vector.local.jsonc": `${share}\\vector.json`,
    "C:\\work\\team": `${share}\\team`,
    [`${home}\\.vector`]: `${share}\\.vector`,
    "C:\\Users\\moved": "D:\\moved",
    "D:\\moved\\.vector\\vector.json": `${share}\\vector.json`,
    "C:\\work\\linux\\vector.json": "\\\\wsl.localhost\\Ubuntu\\vector.json",
  },
})

const { Config } = await import("@vectordevai/core/config")
const { AppNodeBuilder } = await import("@vectordevai/core/effect/app-node-builder")
const { LayerNodePlatform } = await import("@vectordevai/core/effect/app-node-platform")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { Git } = await import("@vectordevai/core/git")
const { Global } = await import("@vectordevai/core/global")
const { Location } = await import("@vectordevai/core/location")
const { AbsolutePath } = await import("@vectordevai/core/schema")
const { Teams } = await import("@vectordevai/core/teams")
const { WorkspaceTrust } = await import("@vectordevai/core/workspace-trust/workspace-trust")
const { location } = await import("../fixture/location")

const config = `${home}\\.config\\vector`
// The person's own folder, which is read wherever it leads.
const own = `${home}\\.vector`
const others = () => away().filter((item) => !item.includes(own))
// The settings that are read when `directory` is opened.
const open = (directory: string, worktree = directory, person = home) => {
  looked.length = 0
  return Effect.runPromise(
    Effect.gen(function* () {
      const service = yield* Config.Service
      return (yield* service.entries()).flatMap((entry) => (entry.type === "document" ? [entry.path] : []))
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(Config.node, [
          [LayerNodePlatform.filesystem, disk],
          [Global.node, Global.layerWith({ config, home: person, state: `${home}\\state` })],
          [
            Teams.node,
            Layer.mock(Teams.Service, {
              current: () => Effect.succeed({ enabled: false, orgs: [] }),
            }),
          ],
          [
            Location.node,
            Layer.succeed(
              Location.Service,
              Location.Service.of(
                location(
                  { directory: AbsolutePath.make(directory) },
                  { projectDirectory: AbsolutePath.make(worktree) },
                ),
              ),
            ),
          ],
        ]),
      ),
      Effect.exit,
    ),
  )
}
const marker = (folder: string) => {
  looked.length = 0
  return Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      return yield* Git.marker(fs, folder)
    }).pipe(Effect.provide(files)),
  )
}
const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "opened")

test("opening a folder looks for nothing that a link in it leads to another computer for", async () => {
  expect(await open(`${linked}\\src`, linked)).toEqual(Exit.succeed([`${own}\\vector.json`]))
  expect(looked.some((item) => item.includes(`${linked}\\`))).toBe(true)
  expect(others()).toEqual([])
})

test("settings a link leads to another computer for are not looked for, and the folder does not open without them", async () => {
  expect(failure(await open("C:\\work\\rules\\src", "C:\\work\\rules"))).toContain(
    "C:\\work\\rules\\vector.json is a link to another computer",
  )
  expect(others()).toEqual([])
  expect(failure(await open("C:\\work\\deep"))).toContain(
    "C:\\work\\deep\\.vector\\vector.local.jsonc is a link to another computer",
  )
  expect(others()).toEqual([])
})

test("the person's own settings are read wherever they lead, also where the home folder is a link", async () => {
  const settings = await open("D:\\moved\\loose", "D:\\", "C:\\Users\\moved")
  expect(failure(settings)).toBe("opened")
  expect(Exit.isSuccess(settings) && settings.value).toContain("C:\\Users\\moved\\.vector\\vector.json")
})

test("settings that a link leads to Linux on this computer for are read", async () => {
  expect(await open("C:\\work\\linux")).toEqual(Exit.succeed([`${own}\\vector.json`, "C:\\work\\linux\\vector.json"]))
})

test("a repository's marker that a link leads to another computer for is not looked for, nor taken from further up", async () => {
  expect(await marker(`${linked}\\src`)).toBeUndefined()
  expect(others()).toEqual([])
  expect(await marker(`${above}\\inner\\src`)).toBeUndefined()
  expect(others()).toEqual([])
  expect(await marker(above)).toBe(`${above}\\.git`)
})

test("what settings name on another computer is not captured for trust", async () => {
  looked.length = 0
  const snapshot = await WorkspaceTrust.snapshot(named, [`${named}\\vector.json`])
  expect(others()).toEqual([])
  expect(WorkspaceTrust.readFileString(snapshot, `${named}\\own.txt`)).toBe(`${named}\\own.txt`.toLowerCase())
  expect(WorkspaceTrust.readFileString(snapshot, `${named}\\linked.txt`)).toBeUndefined()
  expect(WorkspaceTrust.readFileString(snapshot, `${share}\\key.txt`)).toBeUndefined()
})

test("a folder on a share that the person opened, by its own name or a link's, keeps its settings and repository", async () => {
  for (const folder of [`${share}\\team`, "C:\\work\\team"]) {
    expect(await open(`${folder}\\src`, folder)).toEqual(
      Exit.succeed([`${own}\\vector.json`, `${folder}\\vector.json`, `${folder}\\.vector\\vector.json`]),
    )
    expect(await marker(`${folder}\\src`)).toBe(`${folder}\\.git`)
    const snapshot = await WorkspaceTrust.snapshot(folder, [`${folder}\\vector.json`, `${folder}\\tui.json`])
    expect(WorkspaceTrust.readFileString(snapshot, `${folder}\\tui.json`)).toBeDefined()
  }
})
