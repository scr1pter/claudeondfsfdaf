// The file tools on an emulated Windows, in a process of its own (see as-windows.test.ts).
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { asWindows, away, files, looked } from "../lib/as-windows"

const project = "C:\\work\\proj"
asWindows({
  cwd: project,
  files: [
    `${project}\\notes.txt`,
    `${project}\\src\\AGENTS.md`,
    "D:\\private\\a.txt",
    "\\\\srv\\share\\AGENTS.md",
    "\\\\srv\\share\\docs\\a.txt",
    "\\\\srv\\share\\other\\a.txt",
  ],
  links: {
    [`${project}\\data`]: "\\\\srv\\share\\docs",
    [`${project}\\link`]: "D:\\private",
    [`${project}\\AGENTS.md`]: "\\\\srv\\share\\AGENTS.md",
  },
})

const { AppNodeBuilder } = await import("@vectordevai/core/effect/app-node-builder")
const { LayerNode } = await import("@vectordevai/core/effect/layer-node")
const { Config } = await import("@vectordevai/core/config")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { Global } = await import("@vectordevai/core/global")
const { InstructionContext } = await import("@vectordevai/core/instruction-context")
const { Location } = await import("@vectordevai/core/location")
const { LocationMutation } = await import("@vectordevai/core/location-mutation")
const { PermissionV2 } = await import("@vectordevai/core/permission")
const { AbsolutePath } = await import("@vectordevai/core/schema")
const { SessionV2 } = await import("@vectordevai/core/session")
const { SystemContext } = await import("@vectordevai/core/system-context")
const { SystemContextRegistry } = await import("@vectordevai/core/system-context/registry")
const { ExternalDirectory } = await import("@vectordevai/core/tool/external-directory")
const { ReadToolFileSystem } = await import("@vectordevai/core/tool/read-filesystem")
const { location } = await import("../fixture/location")
type Rules = Record<string, "allow" | "ask" | "deny">
type Input = Parameters<(typeof PermissionV2.Service.Service)["deniedResources"]>[0]

const at = (directory: string) =>
  Layer.succeed(
    Location.Service,
    Location.Service.of(
      location({ directory: AbsolutePath.make(directory) }, { projectDirectory: AbsolutePath.make(project) }),
    ),
  )

// A session with these rules for folders, where the person says "always" to each question. `asked` are the questions,
// each with what "always" keeps.
const session = (settings: Rules) => {
  const rules = Object.entries(settings).map(([resource, effect]) => ({
    action: "external_directory",
    resource,
    effect,
  }))
  const asked: (readonly string[])[] = []
  const only = (effect: string) => (input: Input) =>
    Effect.sync(() =>
      input.resources.filter((resource) => PermissionV2.evaluate(input.action, resource, rules).effect === effect),
    )
  const permission = Layer.mock(PermissionV2.Service, {
    deniedResources: only("deny"),
    allowedResources: only("allow"),
    assert: (input) =>
      Effect.gen(function* () {
        if ((yield* only("deny")(input)).length) return yield* new PermissionV2.DeniedError({ rules })
        if ((yield* only("ask")(input)).length === 0) return
        asked.push(input.save ?? [])
        rules.push(
          ...(input.save ?? []).map((resource) => ({ action: input.action, resource, effect: "allow" as const })),
        )
      }),
  })
  const open = (path: string, kind?: "file" | "directory") =>
    Effect.gen(function* () {
      const target = yield* (yield* LocationMutation.Service).resolve({ path, kind })
      const before = away()
      yield* ExternalDirectory.assert(yield* PermissionV2.Service, { sessionID: SessionV2.ID.make("ses_files_test") }, [
        target,
      ])
      expect(before).toEqual([])
      return "opened"
    }).pipe(
      Effect.catch(() => Effect.succeed("refused")),
      Effect.provide(
        Layer.merge(
          LayerNode.compile(LocationMutation.node, [
            [Location.node, at(project)],
            [FSUtil.node, files],
          ]),
          permission,
        ),
      ),
      (effect) => Effect.suspend(() => ((looked.length = 0), effect)),
      Effect.runPromise,
    )
  return { open, asked }
}

const DOCS = "\\\\srv\\share\\docs"
const ONLY_DOCS: Rules = { "*": "deny", "//srv/share/docs/*": "allow" }

test("a folder on another computer that a rule allows opens by itself, and the one it lies in stays shut", async () => {
  for (const rest of ["deny", "ask"] as const)
    for (const target of [DOCS, "//srv/share/docs", `${DOCS}\\a.txt`]) {
      const { open, asked } = session({ ...ONLY_DOCS, "*": rest })
      expect({ rest, target, is: await open(target), asked }).toEqual({ rest, target, is: "opened", asked: [] })
    }
  for (const target of ["\\\\srv\\share", "\\\\srv\\share\\other", "\\\\srv\\share\\other\\a.txt"])
    expect({ target, is: await session(ONLY_DOCS).open(target) }).toEqual({ target, is: "refused" })
})

test("a folder that a rule asks about is asked about by itself where the one it lies in is denied", async () => {
  const rules: Rules = { "*": "deny", "//srv/share/docs/*": "ask" }
  const { open, asked } = session(rules)
  expect(await open(DOCS)).toBe("opened")
  expect(asked).toEqual([["//srv/share/docs/*"]])
  expect(await session(rules).open("\\\\srv\\share\\other")).toBe("refused")
  // It turns out to be a file, in the folder that is denied.
  const file = session({ "*": "deny", "//srv/share/other/a.txt/*": "ask" })
  expect(await file.open("\\\\srv\\share\\other\\a.txt")).toBe("refused")
})

test('"always" for a folder on another computer is for that folder, and is asked for once', async () => {
  for (const target of [DOCS, `${DOCS}\\a.txt`]) {
    const { open, asked } = session({ "*": "ask" })
    expect(await open(target)).toBe("opened")
    expect(asked).toEqual([[`${target.replaceAll("\\", "/")}/*`]])
    expect(await open(target)).toBe("opened")
    expect(asked).toHaveLength(1)
    expect(await open("\\\\srv\\share\\other")).toBe("opened")
    expect(asked).toHaveLength(2)
  }
  // A rule that denies the folder holds for a file in it, whatever is said of the file.
  const denied = session({ "//srv/share/docs/*": "deny", "//srv/share/docs/a.txt/*": "allow" })
  expect(await denied.open(`${DOCS}\\a.txt`)).toBe("refused")
})

test("a listing leaves out a link to another computer and looks for nothing behind it", async () => {
  looked.length = 0
  const listed = await ReadToolFileSystem.Service.use((reader) => reader.list(AbsolutePath.make(project))).pipe(
    Effect.provide(LayerNode.compile(ReadToolFileSystem.node, [[FSUtil.node, files]])),
    Effect.runPromise,
  )
  expect(listed.entries.map((entry) => String(entry.path))).toEqual(["src\\", "notes.txt", "package.json"])
  expect(looked.length).toBeGreaterThan(0)
  expect(away()).toEqual([])
})

test("an instruction file behind a link to another computer is not looked for", async () => {
  looked.length = 0
  const layer = AppNodeBuilder.build(LayerNode.group([SystemContextRegistry.node, InstructionContext.node]), [
    [FSUtil.node, files],
    [Location.node, at(`${project}\\src`)],
    [Global.node, Global.layerWith({ home: "C:\\Users\\me", config: "C:\\Users\\me\\.config" })],
    [Config.node, Layer.succeed(Config.Service, Config.Service.of({ entries: () => Effect.succeed([]) }))],
  ])
  const baseline = await SystemContextRegistry.Service.use((registry) => registry.load()).pipe(
    Effect.flatMap(SystemContext.initialize),
    Effect.map((context) => context.baseline),
    Effect.provide(layer),
    Effect.runPromise,
  )
  // Each file says its own name.
  expect(baseline).toContain(`${project}\\src\\AGENTS.md`)
  expect(baseline).not.toContain("share")
  expect(baseline).not.toContain(`${project}\\AGENTS.md`)
  expect(away()).toEqual([])
})
