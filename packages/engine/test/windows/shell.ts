// The shell and terminal tools on an emulated Windows, in a process of its own (see as-windows.test.ts), with the rules
// a conversation has before its person sets any.
import { expect, test } from "bun:test"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { Effect, Layer } from "effect"
import { asWindows, away, files, looked, programs } from "../../../core/test/lib/as-windows"

const project = "C:\\work\\project"
const SHELLS = {
  bash: "C:\\Program Files\\Git\\bin\\bash.exe",
  pwsh: "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
  cmd: "C:\\Windows\\System32\\cmd.exe",
}
type Kind = keyof typeof SHELLS
asWindows({
  cwd: project,
  files: [
    ...Object.values(SHELLS),
    `${project}\\src\\a.ts`,
    "C:\\work\\other\\b.txt",
    "\\\\srv\\share\\a.txt",
    "\\\\srv\\share\\sub\\a.txt",
  ],
  links: { [`${project}\\far`]: "\\\\srv\\share", "C:\\links\\way": "\\\\srv\\share" },
})

const { FreeModelGuests } = await import("@vectordevai/core/free-model-guests")
const { LocationServiceMap } = await import("@vectordevai/core/location-services")
const { Pty } = await import("@vectordevai/core/pty")
const { Agent } = await import("../../src/agent/agent")
const { ComputerSession } = await import("@/computer/session")
const { Config } = await import("@/config/config")
const { InstanceRef } = await import("@/effect/instance-ref")
const { RuntimeFlags } = await import("@/effect/runtime-flags")
const { Session } = await import("@/session/session")
const { Truncate } = await import("@/tool/truncate")
const { Permission } = await import("../../src/permission")
const { Plugin } = await import("../../src/plugin")
const { MessageID, SessionID } = await import("../../src/session/schema")
const { ShellTool } = await import("../../src/tool/shell")
const { TerminalTool } = await import("../../src/tool/terminal")
const { TestConfig } = await import("../fixture/config")
type Context = Parameters<Effect.Success<ReturnType<Effect.Success<typeof ShellTool>["init"]>>["execute"]>[1]

const instance = InstanceRef.of({
  directory: project,
  worktree: project,
  project: { id: "prj_test", worktree: project, vcs: "git", sandboxes: [], time: { created: 0, updated: 0 } },
} as never)

type Call = { kind: Kind; command?: string; at?: string; terminal?: boolean }

// The folders a call asks about, or that a rule refuses, and what was looked for on the other computer until then. The
// person says no to each question, and nothing is started.
const folders = async (call: Call, settings: Record<string, "allow" | "ask" | "deny"> = { "*": "ask" }) => {
  const rules = Object.entries(settings).map(([pattern, action]) => ({
    permission: "external_directory",
    pattern,
    action,
  }))
  const asked: { patterns: readonly string[]; refused: boolean }[] = []
  const actions = (patterns: readonly string[]) =>
    patterns.map((pattern) => Permission.evaluate("external_directory", pattern, rules).action)
  const ctx: Context = {
    sessionID: SessionID.make("ses_test"),
    messageID: MessageID.make("msg_test"),
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    heldRules: (permission) => Effect.succeed(Permission.held(rules, permission)),
    ask: (request) =>
      Effect.suspend(() => {
        if (request.permission !== "external_directory") return Effect.void
        const found = actions(request.patterns)
        if (found.every((action) => action === "allow")) return Effect.void
        asked.push({ patterns: request.patterns, refused: found.includes("deny") })
        return Effect.die(new Error("no"))
      }),
  }
  const stopped = () => Effect.die(new Error("started"))
  const pty = Layer.mock(Pty.Service, { list: () => Effect.succeed([]), create: stopped })
  const layer = Layer.mergeAll(
    files,
    Layer.effect(
      ChildProcessSpawner,
      ChildProcessSpawner.use((own) => Effect.succeed(ChildProcessSpawner.of({ ...own, spawn: stopped }))),
    ).pipe(Layer.provide(programs)),
    Layer.succeed(Config.Service, TestConfig.make({ get: () => Effect.succeed({ shell: SHELLS[call.kind] }) })),
    Layer.mock(Agent.Service, { get: () => Effect.succeed({ name: "build" } as never) }),
    Layer.mock(Plugin.Service, { trigger: (_name, _input, output) => Effect.succeed(output) }),
    Layer.mock(Session.Service, { get: () => Effect.succeed({} as never), messages: () => Effect.succeed([]) }),
    Layer.mock(ComputerSession.Service, {
      held: () => Effect.succeed(false),
      completedThisTurn: () => Effect.succeed(false),
    }),
    Layer.mock(Truncate.Service, { limits: () => Effect.succeed({ maxLines: 1, maxBytes: 1 }) }),
    Layer.mock(FreeModelGuests.Service, {}),
    Layer.succeed(LocationServiceMap.Service, { get: () => pty } as never),
    Layer.succeed(RuntimeFlags.Service, {} as never),
  )
  await Effect.gen(function* () {
    const shell = yield* (yield* ShellTool).init()
    const terminal = yield* (yield* TerminalTool).init()
    looked.length = 0
    if (call.terminal) return yield* terminal.execute({ action: "open", cwd: call.at }, ctx)
    return yield* shell.execute({ command: call.command ?? "echo ok", workdir: call.at }, ctx)
  }).pipe(Effect.provide(layer), Effect.provideService(InstanceRef, instance), Effect.exit, Effect.runPromise)
  return { asked: asked.flatMap((item) => item.patterns), refused: asked.some((item) => item.refused), away: away() }
}

const SHARE = "\\\\srv\\share\\*"

test("a link that leads to another computer asks for the folder there, also one in the project", async () => {
  for (const [kind, command] of [
    ["bash", "cat far/a.txt"],
    ["bash", "echo x > far/a.txt"],
    ["bash", "rm -rf far/sub"],
    ["bash", "cp src/a.ts far"],
    ["bash", "cat C:/links/way/a.txt"],
    ["pwsh", "Get-Content far\\a.txt"],
    ["pwsh", "Remove-Item -Recurse far\\sub"],
    ["cmd", "type far\\a.txt"],
    ["cmd", "del far\\a.txt"],
    ["cmd", "type C:\\links\\way\\a.txt"],
  ] as const) {
    expect({ command, ...(await folders({ kind, command })) }).toEqual({
      command,
      asked: [SHARE],
      refused: false,
      away: [],
    })
    expect({ command, ...(await folders({ kind, command }, { "*": "deny" })) }).toMatchObject({
      command,
      refused: true,
      away: [],
    })
  }
  expect(await folders({ kind: "bash", command: "cat src/a.ts" })).toEqual({ asked: [], refused: false, away: [] })
})

test("a folder on another computer that a call starts in asks by its usual name", async () => {
  for (const kind of ["bash", "pwsh", "cmd"] as const)
    for (const at of ["far", "C:/links/way", "//srv/share", "\\\\?\\UNC\\srv\\share", "//?/UNC/srv/share"])
      for (const terminal of [false, true]) {
        const { asked } = await folders({ kind, at, terminal })
        expect({ kind, at, terminal, asked }).toEqual({ kind, at, terminal, asked: [SHARE] })
        for (const rest of ["ask", "allow"] as const) {
          const { refused } = await folders({ kind, at, terminal }, { "*": rest, "//srv/share/*": "deny" })
          expect({ kind, at, terminal, rest, refused }).toEqual({ kind, at, terminal, rest, refused: true })
        }
      }
})

test("a rule that denies every folder outside holds a link there that leads to another computer", async () => {
  for (const [kind, command] of [
    ["bash", "ls C:/links/way"],
    ["cmd", "node C:\\links\\way\\a.js"],
    ["pwsh", "node C:\\links\\way\\a.js"],
    ["cmd", "xcopy src C:\\links\\way /E"],
  ] as const) {
    const { refused } = await folders({ kind, command }, { "*": "deny" })
    expect({ command, refused }).toEqual({ command, refused: true })
  }
})
