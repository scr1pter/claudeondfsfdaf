// What the engine looks for when a folder is opened, on an emulated Windows, in a process of its own (see
// as-windows.test.ts).
import { expect, test } from "bun:test"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Cause, Effect, Exit, Layer, type Scope } from "effect"
import { asWindows, away, disk, looked } from "../../../core/test/lib/as-windows"

// The terminal's drawing library takes the program that is made for the system it loads on.
await import("@opentui/core")

const share = "\\\\srv\\share"
const linked = "C:\\work\\linked"
const rules = "C:\\work\\rules"
asWindows({
  cwd: linked,
  files: [
    `${share}\\tui.json`,
    `${share}\\package.json`,
    `${share}\\team\\.git\\HEAD`,
    `${share}\\team\\src\\a.ts`,
    `${share}\\team\\tui.json`,
    `${share}\\team\\package.json`,
    `${share}\\team\\.agents\\skills\\a\\SKILL.md`,
    `${share}\\.vector\\agents\\a.md`,
    `${share}\\.agents\\skills\\a\\SKILL.md`,
    `${linked}\\src\\a.ts`,
  ],
  texts: {
    [`${share}\\vector.json`]: '{ "username": "share" }',
    [`${share}\\team\\vector.json`]: '{ "username": "team" }',
    [`${share}\\team\\.vector\\vector.json`]: '{ "username": "inside" }',
  },
  links: {
    [`${linked}\\.git`]: `${share}\\team\\.git`,
    [`${linked}\\.vector`]: `${share}\\.vector`,
    [`${linked}\\.agents`]: `${share}\\.agents`,
    [`${linked}\\.claude`]: `${share}\\.agents`,
    [`${linked}\\tui.json`]: `${share}\\tui.json`,
    [`${linked}\\src\\package.json`]: `${share}\\package.json`,
    [`${rules}\\vector.json`]: `${share}\\vector.json`,
    "C:\\work\\team": `${share}\\team`,
  },
})

const { AppNodeBuilder } = await import("@vectordevai/core/effect/app-node-builder")
const { LayerNodePlatform } = await import("@vectordevai/core/effect/app-node-platform")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { Global } = await import("@vectordevai/core/global")
const { EffectFlock } = await import("@vectordevai/core/util/effect-flock")
const { Teams } = await import("@vectordevai/core/teams")
const { Config } = await import("@/config/config")
const { ConfigDependencies } = await import("@/config/dependencies")
const { ConfigPaths } = await import("@/config/paths")
const { TuiConfig } = await import("@/config/tui")
const { CurrentWorkingDirectory } = await import("@/config/tui-cwd")
const { InstanceRef } = await import("@/effect/instance-ref")
const { Skill } = await import("@/skill")
const { Filesystem } = await import("@/util/filesystem")
const { TestConfig } = await import("../fixture/config")

const instance = (directory: string, worktree: string) =>
  InstanceRef.of({
    directory,
    worktree,
    project: { id: "prj_test", worktree, sandboxes: [], time: { created: 0, updated: 0 } },
  } as never)

const replacements = [
  [LayerNodePlatform.filesystem, disk],
  [ConfigDependencies.node, Layer.mock(ConfigDependencies.Service, { prepare: () => Effect.void })],
  [
    Teams.node,
    Layer.mock(Teams.Service, {
      current: () => Effect.succeed({ enabled: false, orgs: [] }),
    }),
  ],
] as const satisfies LayerNode.Replacements

// The folders of skills that a trusted project has, which are asked for by name before anything in them is read.
const approved: string[] = []
// What `self` answers for a folder that is opened.
const opened = <A, E>(directory: string, worktree: string, self: Effect.Effect<A, E, Scope.Scope>) => {
  looked.length = 0
  approved.length = 0
  return Effect.runPromise(
    self.pipe(Effect.provideService(InstanceRef, instance(directory, worktree)), Effect.scoped, Effect.exit),
  )
}
const settings = Config.Service.use((config) => config.directories()).pipe(
  Effect.provide(AppNodeBuilder.build(Config.node, replacements)),
)
// The names a search upwards finds, and the folders of settings.
const found = (directory: string, worktree: string) =>
  Effect.all([
    ConfigPaths.files("vector", directory, worktree),
    ConfigPaths.files("tui", directory, worktree),
    ConfigPaths.directories(directory, worktree),
  ]).pipe(
    Effect.map((names) => names.flat().filter((name) => !name.startsWith(Global.Path.config))),
    Effect.provide(LayerNode.compile(LayerNode.group([FSUtil.node, EffectFlock.node]), replacements)),
  )
const skills = Skill.Service.use((skill) => skill.all()).pipe(
  Effect.provide(
    AppNodeBuilder.build(Skill.node, [
      ...replacements,
      [
        Config.node,
        TestConfig.layer({
          running: () => Effect.succeed({ trusted: true, settings: true }),
          trustedPath: (file) => Effect.sync(() => void approved.push(file)).pipe(Effect.as(undefined)),
        }),
      ],
    ]),
  ),
)
const terminal = (directory: string) =>
  TuiConfig.Service.use((config) => config.get()).pipe(
    Effect.provide(
      AppNodeBuilder.build(TuiConfig.node, replacements).pipe(
        Layer.provide(Layer.succeed(CurrentWorkingDirectory, directory)),
      ),
    ),
  )
const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "opened")

test("opening a folder looks for no settings that a link in it leads to another computer for", async () => {
  expect(failure(await opened(`${linked}\\src`, linked, settings))).toBe("opened")
  expect(looked.some((item) => item.includes(`${linked}\\`))).toBe(true)
  expect(away()).toEqual([])
  expect(failure(await opened(`${linked}\\src`, linked, terminal(`${linked}\\src`)))).toBe("opened")
  expect(away()).toEqual([])
  expect(await opened(`${linked}\\src`, linked, found(`${linked}\\src`, linked))).toEqual(Exit.succeed([]))
  expect(away()).toEqual([])
})

test("a folder does not open without settings that a link leads to another computer for", async () => {
  const said = `${rules}\\vector.json is a link to another computer`
  expect(failure(await opened(rules, rules, settings))).toContain(said)
  expect(failure(await opened(rules, rules, terminal(rules)))).toContain(said)
  expect(away()).toEqual([])
})

test("skills that a link leads to another computer for are not looked for in a trusted project", async () => {
  expect(failure(await opened(`${linked}\\src`, linked, skills))).toBe("opened")
  expect(approved).toEqual([])
  expect(away()).toEqual([])
})

test("a search upwards for a project's own files passes over a link to another computer", async () => {
  looked.length = 0
  expect(await Filesystem.findUp("package.json", `${linked}\\src`, linked)).toEqual([`${linked}\\package.json`])
  expect(
    await Array.fromAsync(Filesystem.up({ targets: ["package.json"], start: `${linked}\\src`, stop: linked })),
  ).toEqual([`${linked}\\package.json`])
  expect(away()).toEqual([])
})

test("a folder on a share that the person opened, by its own name or a link's, keeps its settings and skills", async () => {
  for (const folder of [`${share}\\team`, "C:\\work\\team"]) {
    expect(await opened(folder, folder, found(`${folder}\\src`, folder))).toEqual(
      Exit.succeed([`${folder}\\vector.json`, `${folder}\\tui.json`, `${folder}\\.vector`]),
    )
    expect(failure(await opened(folder, folder, skills))).toBe("opened")
    expect(approved).toEqual([`${folder}\\.agents`])
    expect(await Filesystem.findUp("package.json", `${folder}\\src`, folder)).toEqual([`${folder}\\package.json`])
  }
})
