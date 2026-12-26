// The file tools on an emulated Windows, in a process of its own (see as-windows.test.ts).
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { asWindows, away, files, looked } from "../../../core/test/lib/as-windows"

const project = "C:\\work\\proj"
asWindows({
  cwd: project,
  files: [
    `${project}\\CLAUDE.md`,
    `${project}\\src\\a.ts`,
    `${project}\\src\\CLAUDE.md`,
    "D:\\private\\a.txt",
    "D:\\private\\below\\a.txt",
    "\\\\srv\\share\\AGENTS.md",
    "\\\\srv\\share\\RULES.md",
    "\\\\srv\\share\\docs\\a.txt",
    "\\\\srv\\share\\other\\a.txt",
    "\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt",
    "\\\\wsl.localhost\\Ubuntu\\home\\me\\b.txt",
    `${project}\\packages\\b\\docs\\b.md`,
  ],
  links: {
    [`${project}\\notes.txt`]: "D:\\private\\a.txt",
    [`${project}\\packages\\a\\docs`]: "\\\\srv\\share\\docs",
    [`${project}\\data`]: "\\\\srv\\share\\docs",
    [`${project}\\link`]: "D:\\private",
    "Z:\\": "\\\\srv\\share",
    [`${project}\\AGENTS.md`]: "\\\\srv\\share\\AGENTS.md",
    [`${project}\\.vector\\RULES.md`]: "\\\\srv\\share\\RULES.md",
    [`${project}\\src\\AGENTS.md`]: "\\\\srv\\share\\AGENTS.md",
  },
})

const { AppNodeBuilder } = await import("@vectordevai/core/effect/app-node-builder")
const { LayerNode } = await import("@vectordevai/core/effect/layer-node")
const { FSUtil } = await import("@vectordevai/core/fs-util")
const { Global } = await import("@vectordevai/core/global")
const { Config } = await import("@/config/config")
const { InstanceRef } = await import("@/effect/instance-ref")
const { Permission } = await import("../../src/permission")
const { Instruction } = await import("../../src/session/instruction")
const { MessageID, SessionID } = await import("../../src/session/schema")
const { Agent } = await import("../../src/agent/agent")
const { LSP } = await import("@/lsp/lsp")
const { ReadTool } = await import("../../src/tool/read")
const { Truncate } = await import("@/tool/truncate")
const { assertElsewhere, assertExternalDirectoryEffect, filterReadListing, withoutDenied } = await import(
  "../../src/tool/external-directory"
)
const { TestConfig } = await import("../fixture/config")
type Context = Parameters<typeof assertElsewhere>[0]
type Rules = Record<string, "allow" | "ask" | "deny">

const instance = InstanceRef.of({
  directory: project,
  worktree: project,
  project: { id: "prj_test", worktree: project, sandboxes: [], time: { created: 0, updated: 0 } },
} as never)

// A conversation with these rules for folders, where the person says "always" to each question. `asked` are the
// questions, each with what "always" keeps.
const conversation = (settings: Rules) => {
  const rules = Object.entries(settings).map(([pattern, action]) => ({
    permission: "external_directory",
    pattern,
    action,
  }))
  const asked: { patterns: readonly string[]; always: readonly string[] }[] = []
  const only = (action: string) => (input: { permission: string; patterns: readonly string[] }) =>
    Effect.sync(() =>
      input.patterns.filter((pattern) => Permission.evaluate(input.permission, pattern, rules).action === action),
    )
  const ctx: Context = {
    sessionID: SessionID.make("ses_test"),
    messageID: MessageID.make("msg_test"),
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    deniedResources: only("deny"),
    allowedResources: only("allow"),
    heldRules: (permission) => Effect.succeed(Permission.held(rules, permission)),
    ask: (request) =>
      Effect.gen(function* () {
        if ((yield* only("deny")(request)).length) return yield* Effect.die(new Error("refused"))
        if ((yield* only("ask")(request)).length === 0) return
        asked.push({ patterns: request.patterns, always: request.always })
        rules.push(
          ...request.always.map((pattern) => ({ permission: request.permission, pattern, action: "allow" as const })),
        )
      }),
  }
  return { ctx, asked }
}

// What the file tools do with a path before they open it. A tool that takes files and folders gives no kind at first.
const open = (ctx: Context, target: string, kind: "file" | "directory", tool: "both" | "one" = "both") =>
  Effect.gen(function* () {
    const asked = yield* assertElsewhere(ctx, target, tool === "one" ? { kind } : {})
    yield* assertExternalDirectoryEffect(ctx, target, { asked, kind })
    return "opened"
  }).pipe(
    Effect.catchCause(() => Effect.succeed("refused")),
    Effect.provideService(InstanceRef, instance),
    Effect.runPromise,
  )

const DOCS = "\\\\srv\\share\\docs"
const ONLY_DOCS: Rules = { "*": "deny", "//srv/share/docs/*": "allow" }

test("a folder on another computer that a rule allows opens by itself, and the one it lies in stays shut", async () => {
  for (const spelled of [DOCS, "//srv/share/docs", `${DOCS}\\`, `${project}\\data`]) {
    for (const rest of ["deny", "ask"] as const) {
      const { ctx, asked } = conversation({ ...ONLY_DOCS, "*": rest })
      expect({ spelled, rest, is: await open(ctx, spelled, "directory"), asked }).toEqual({
        spelled,
        rest,
        is: "opened",
        asked: [],
      })
    }
  }
  expect(await open(conversation(ONLY_DOCS).ctx, `${DOCS}\\a.txt`, "file")).toBe("opened")
  for (const target of ["\\\\srv\\share", "\\\\srv\\share\\other", "\\\\srv\\share\\docs-old"])
    expect({ target, is: await open(conversation(ONLY_DOCS).ctx, target, "directory") }).toEqual({
      target,
      is: "refused",
    })
  expect(await open(conversation(ONLY_DOCS).ctx, "\\\\srv\\share\\other\\a.txt", "file")).toBe("refused")
})

test('"always" for a folder on another computer is for that folder, and is asked for once', async () => {
  for (const [target, kind] of [
    [DOCS, "directory"],
    [`${DOCS}\\a.txt`, "file"],
  ] as const) {
    const { ctx, asked } = conversation({})
    expect(await open(ctx, target, kind)).toBe("opened")
    expect(asked.map((item) => item.always)).toEqual([[`${target}\\*`]])
    expect(await open(ctx, target, kind)).toBe("opened")
    expect(asked).toHaveLength(1)
    expect(await open(ctx, "\\\\srv\\share\\other", "directory")).toBe("opened")
    expect(asked).toHaveLength(2)
  }
  // A rule that denies the folder holds for a file in it, whatever is said of the file.
  const denied = conversation({ "//srv/share/docs/*": "deny", "//srv/share/docs/a.txt/*": "allow" })
  expect(await open(denied.ctx, `${DOCS}\\a.txt`, "file")).toBe("refused")
})

test("a link in the project to an allowed folder opens, unless a rule names the link", async () => {
  const data = `${project}\\data`
  for (const [target, kind] of [
    [data, "directory"],
    [`${data}\\a.txt`, "file"],
  ] as const)
    for (const tool of ["both", "one"] as const) {
      const open_ = (rules: Rules) => open(conversation(rules).ctx, target, kind, tool)
      expect({ target, tool, is: await open_(ONLY_DOCS) }).toEqual({ target, tool, is: "opened" })
      for (const named of ["C:/work/proj/data/*", "C:/work/proj/data", "C:\\work\\proj\\data\\*", "*/data/*"])
        expect({ target, tool, named, is: await open_({ ...ONLY_DOCS, [named]: "deny" }) }).toEqual({
          target,
          tool,
          named,
          is: "refused",
        })
      const { ctx, asked } = conversation({ ...ONLY_DOCS, "C:/work/proj/data/*": "ask" })
      expect(await open(ctx, target, kind, tool)).toBe("opened")
      expect(asked).toHaveLength(1)
      expect(await open(ctx, target, kind, tool)).toBe("opened")
      expect(asked).toHaveLength(1)
    }
})

test("a rule for a link's own name holds on this computer too", async () => {
  const file = `${project}\\link\\a.txt`
  for (const [rules, is] of [
    [{ "*": "allow", "C:/work/proj/link/*": "deny" }, "refused"],
    [{ "*": "allow", "C:/work/proj/link": "deny" }, "refused"],
    [{ "*": "allow", "D:/private/*": "deny" }, "refused"],
    [{ "*": "deny", "D:/private/*": "allow" }, "opened"],
    [{ "*": "allow" }, "opened"],
  ] as [Rules, string][])
    for (const [target, kind] of [
      [file, "file"],
      [`${project}\\link`, "directory"],
    ] as const)
      expect({ rules, target, is: await open(conversation(rules).ctx, target, kind) }).toEqual({ rules, target, is })
  const { ctx, asked } = conversation({ "*": "allow", "C:/work/proj/link/*": "ask" })
  expect(await open(ctx, file, "file")).toBe("opened")
  expect(asked).toHaveLength(1)
  expect(await open(ctx, file, "file")).toBe("opened")
  expect(asked).toHaveLength(1)
})

test("a link to a file is asked about as the folder it leads to, and a rule for the folder it is in holds", async () => {
  const layer = AppNodeBuilder.build(
    LayerNode.group([Agent.node, FSUtil.node, Instruction.node, LSP.node, Truncate.node]),
    [
      [FSUtil.node, files],
      [Config.node, Layer.succeed(Config.Service, TestConfig.make())],
    ],
  )
  // This disk opens no file, so the tool ends once it was let through.
  const read = (rules: Rules) => {
    const { ctx, asked } = conversation(rules)
    return Effect.gen(function* () {
      const tool = yield* (yield* ReadTool).init()
      return yield* tool.execute(
        { filePath: "notes.txt" },
        { ...ctx, ask: (request) => (request.permission === "read" ? Effect.void : ctx.ask(request)) },
      )
    }).pipe(
      Effect.catchCause((cause) => Effect.succeed(String(cause).includes("refused") ? "refused" : "opened")),
      Effect.map((is) => ({ is, always: asked.map((item) => item.always) })),
      Effect.provide(layer),
      Effect.provideService(InstanceRef, instance),
      Effect.scoped,
      Effect.runPromise,
    )
  }
  const asks = { is: "opened", always: [["D:\\private\\*"]] }
  expect(await read({})).toEqual(asks)
  expect(await read({ "*": "allow", "D:/private/*": "ask" })).toEqual(asks)
  expect(await read({ "*": "deny", "D:/private/*": "allow" })).toEqual({ is: "opened", always: [] })
  expect(await read({ "*": "allow", "C:/work/proj/*": "deny" })).toEqual({ is: "refused", always: [] })
  for (const named of ["C:/work/proj/notes.txt", "D:/private/a.txt"])
    expect({ named, ...(await read({ "*": "allow", [named]: "deny" })) }).toEqual({ named, is: "refused", always: [] })
})

test("a rule for a single file holds on another computer, where its folder is allowed", async () => {
  const rules: Rules = { "//srv/share/docs/*": "allow", "//srv/share/docs/a.txt": "deny" }
  for (const target of [`${DOCS}\\a.txt`, `${project}\\data\\a.txt`, "Z:\\docs\\a.txt"])
    for (const tool of ["both", "one"] as const)
      expect({ target, tool, is: await open(conversation(rules).ctx, target, "file", tool) }).toEqual({
        target,
        tool,
        is: "refused",
      })
  expect(await open(conversation({ ...rules, "//srv/share/docs/a.txt": "allow" }).ctx, `${DOCS}\\a.txt`, "file")).toBe(
    "opened",
  )
})

test("a folder that a rule asks about is asked about by itself where the one it lies in is denied", async () => {
  const rules: Rules = { "*": "deny", "//srv/share/docs/*": "ask" }
  for (const target of [DOCS, `${project}\\data`]) {
    const { ctx, asked } = conversation(rules)
    expect({ target, is: await open(ctx, target, "directory") }).toEqual({ target, is: "opened" })
    expect(asked.map((item) => item.always)).toEqual([[`${DOCS}\\*`]])
  }
  expect(await open(conversation(rules).ctx, "\\\\srv\\share\\other", "directory")).toBe("refused")
  // It turns out to be a file, in the folder that is denied.
  const file = conversation({ "*": "deny", "//srv/share/other/a.txt/*": "ask" })
  expect(await open(file.ctx, "\\\\srv\\share\\other\\a.txt", "file")).toBe("refused")
})

test("Linux on this computer is no other one: one answer is for the folder", async () => {
  const { ctx, asked } = conversation({})
  for (const name of ["a.txt", "b.txt"])
    expect(await open(ctx, `\\\\wsl.localhost\\Ubuntu\\home\\me\\${name}`, "file")).toBe("opened")
  expect(asked.map((item) => item.always)).toEqual([["\\\\wsl.localhost\\Ubuntu\\home\\me\\*"]])
})

test("a rule for a mapped drive holds, and one for the folder it stands for", async () => {
  for (const [rules, is] of [
    [{ "*": "allow", "Z:/docs/*": "deny" }, "refused"],
    [{ "*": "allow", "Z:/*": "deny" }, "refused"],
    [{ "*": "allow", "//srv/share/docs/*": "deny" }, "refused"],
    [{ "*": "deny", "//srv/share/docs/*": "allow" }, "opened"],
    [{ "*": "allow" }, "opened"],
  ] as [Rules, string][])
    for (const [target, kind] of [
      ["Z:\\docs\\a.txt", "file"],
      ["Z:\\docs", "directory"],
    ] as const)
      expect({ rules, target, is: await open(conversation(rules).ctx, target, kind) }).toEqual({ rules, target, is })
})

test("a search through a link leaves out a folder that a rule denies by either name", async () => {
  const found = ["a.txt", "below\\a.txt"]
  const search = (rules: Rules) =>
    withoutDenied(conversation(rules).ctx, `${project}\\link`, found, (file) => [
      `${project}\\link\\${file}`,
      `D:\\private\\${file}`,
    ]).pipe(Effect.provideService(InstanceRef, instance), Effect.runPromise)
  expect(await search({ "*": "deny", "D:/private/*": "allow" })).toEqual(found)
  for (const named of ["C:/work/proj/link/below/*", "C:/work/proj/link/below", "D:/private/below/*"])
    expect({ named, found: await search({ "*": "allow", [named]: "deny" }) }).toEqual({ named, found: ["a.txt"] })
  for (const named of ["C:/work/proj/link/a.txt", "D:/private/a.txt"])
    expect({ named, found: await search({ "*": "allow", [named]: "deny" }) }).toEqual({ named, found: ["below\\a.txt"] })
})

test("a listing says a link's name and looks for nothing behind one to another computer", async () => {
  looked.length = 0
  const { ctx } = conversation({})
  const kept = await filterReadListing(
    { ...ctx, extra: { restrictedReadListing: true } },
    project,
    ["data", "link", "src"],
    (name) => `${project}\\${name}`,
    { folder: project },
  ).pipe(Effect.runPromise)
  expect(kept).toEqual(["data", "link", "src"])
  expect(looked.length).toBeGreaterThan(0)
  expect(away()).toEqual([])
})

test("an instruction file behind a link to another computer is not looked for", async () => {
  looked.length = 0
  const layer = AppNodeBuilder.build(Instruction.node, [
    [FSUtil.node, files],
    [Config.node, Layer.succeed(Config.Service, TestConfig.make())],
    [Global.node, Global.layerWith({ home: "C:\\Users\\me", config: "C:\\Users\\me\\.config" })],
  ])
  const [paths, place, near] = await Effect.gen(function* () {
    const instruction = yield* Instruction.Service
    return [
      [...(yield* instruction.systemPaths())],
      yield* instruction.place(),
      yield* instruction.find(`${project}\\src`),
    ] as const
  }).pipe(Effect.provide(layer), Effect.provideService(InstanceRef, instance), Effect.runPromise)
  // The next name in the same folder stands in for it.
  expect(paths).toEqual([`${project}\\CLAUDE.md`])
  expect(near).toBe(`${project}\\src\\CLAUDE.md`)
  expect(place.sources).toEqual([])
  expect(looked.length).toBeGreaterThan(0)
  expect(away()).toEqual([])
})

test("a pattern for instructions lists no folder behind a link to another computer", async () => {
  const own = `${project}\\packages\\b\\docs\\b.md`
  for (const [pattern, found] of [
    ["packages/*/docs/*.md", [own]],
    ["{packages,x}/a/docs/*.md", []],
    ["data/*.md", []],
    ["packages/**/*.md", [own]],
  ] as const) {
    looked.length = 0
    const layer = AppNodeBuilder.build(Instruction.node, [
      [FSUtil.node, files],
      [
        Config.node,
        Layer.succeed(Config.Service, TestConfig.make({ get: () => Effect.succeed({ instructions: [pattern] }) })),
      ],
      [Global.node, Global.layerWith({ home: "C:\\Users\\me", config: "C:\\Users\\me\\.config" })],
    ])
    const paths = await Instruction.Service.use((instruction) => instruction.systemPaths()).pipe(
      Effect.provide(layer),
      Effect.provideService(InstanceRef, instance),
      Effect.runPromise,
    )
    expect({ pattern, found: [...paths].filter((item) => item.includes("packages")), away: away() }).toEqual({
      pattern,
      found: [...found],
      away: [],
    })
  }
})
