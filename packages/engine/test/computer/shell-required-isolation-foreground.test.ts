import { expect, test } from "bun:test"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Cause, Effect, Exit, Layer, Result, Sink, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { ProjectV2 } from "@vectordevai/core/project"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { Agent } from "@/agent/agent"
import { ComputerSession } from "@/computer/session"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Permission } from "@/permission"
import { Plugin } from "@/plugin"
import { InstanceBootstrap } from "@/project/bootstrap-service"
import { InstanceStore } from "@/project/instance-store"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { ShellTool } from "@/tool/shell"
import { ShellJobs } from "@/task/shells"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { TestConfig } from "../fixture/config"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// Spawn review S6-5, foreground-shell half: the shell tool's pre-spawn recheck runs before the isolation plan. The
// foreground path is cmd() -> beforeSpawn -> spawner.spawn (tool/shell.ts run), and the isolation plan lives inside
// the spawner (ProcessIsolation.launch in core/cross-spawn-spawner.ts). Admission (ShellPermission.admit) runs the same
// recheck first, so each case changes the computer state only afterwards, in the shell.env hook that runs between
// admission and the spawn, and only the pre-spawn recheck can refuse it.
//
// ProcessIsolation.requireIsolation() is process-global and one-way, so each case runs in a Bun child of its own ("1":
// computer use completes and the after-screen re-ask gets no fresh Allow once; "lease": a computer lease is taken),
// with the same 25 s kill and 30 s budget as the background case in test/task/shell-required-isolation.test.ts.
const FLAG = "VECTOR_TEST_SHELL_FOREGROUND_REQUIRED_ISOLATION"
const EVIDENCE = "FOREGROUND_RECHECK_BEFORE_ISOLATION"
// Written by the foreground command's own redirect, so a started shell always leaves it.
const MARKER = "foreground-marker"
// Once isolation is required, the launch floor refuses a native loader variable on every host, ahead of its platform
// check, and off Linux it refuses every command with ProcessIsolation.REFUSAL. On Linux, where the held floor plans an
// ordinary command plainly, the shell.env hook adds this variable, so there too a spawn could only be refused.
const LOADER: Record<string, string> = process.platform === "linux" ? { LD_PRELOAD: "refused-test-loader" } : {}
// The recheck's own refusals (tool/shell.ts ShellPermission: the after-screen re-ask and checkComputer).
const AFTER_SCREEN_REFUSAL = "This shell command needs a fresh Allow once answer after computer use."
const LEASE_REFUSAL = "Use the computer tool"

type Variant = "after-screen" | "lease"
type Request = Parameters<Tool.Context["ask"]>[0]
const afterScreen = (request: Request) =>
  request.patterns.some((pattern) => pattern.startsWith(PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX))
type State = {
  held: boolean
  completed: boolean
  hooked: number
  spawns: ChildProcess.Command[]
  asks: Request[]
}

const root = SessionID.make("ses_shell_foreground_isolation")
const context: Tool.Context = {
  sessionID: root,
  messageID: MessageID.make("msg_shell_foreground_isolation"),
  callID: "shell_foreground_isolation",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.succeed("once" as const),
}

// Project discovery only. The shell tool gets the real spawner below.
function handle(code = 0) {
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: Stream.empty,
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  })
}

function session(id: SessionID): Session.Info {
  return {
    id,
    slug: "shell-foreground-isolation-test",
    projectID: ProjectV2.ID.make("project_shell_foreground_isolation"),
    directory: "/shell-foreground-isolation-test",
    title: "Shell foreground isolation test",
    version: "test",
    time: { created: 1, updated: 1 },
  }
}

// The real CrossSpawnSpawner, so ProcessIsolation.launch decides any spawn, behind a wrapper that records every command
// it is handed before the real spawner sees it (as S6-2's recording layer in test/task/shells.test.ts).
function recordingSpawner(state: State) {
  return Layer.effect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.gen(function* () {
      const inner = yield* ChildProcessSpawner.ChildProcessSpawner
      return ChildProcessSpawner.make((command) =>
        Effect.suspend(() => {
          state.spawns.push(command)
          return inner.spawn(command)
        }),
      )
    }),
  ).pipe(Layer.provide(LayerNode.compile(CrossSpawnSpawner.node)))
}

function services(state: State, variant: Variant) {
  return Layer.mergeAll(
    TestConfig.layer({ get: () => Effect.succeed({ shell: "/bin/bash" }) }),
    RuntimeFlags.layer({ backgroundSubagents: false }),
    Layer.mock(ShellJobs.Service, {
      full: () => Effect.succeed(false),
      start: () => Effect.die(new Error("Unexpected background start")),
    }),
    Layer.mock(Plugin.Service, {
      trigger: (name, _input, output) =>
        Effect.sync(() => {
          if (name !== "shell.env") return output
          // The environment hook runs after admission and before the spawn: computer activity changes meanwhile.
          state.hooked++
          if (variant === "lease") state.held = true
          else state.completed = true
          Object.assign((output as { env: Record<string, string> }).env, LOADER)
          return output
        }),
    }),
    Layer.mock(Agent.Service, {}),
    Layer.mock(Truncate.Service, { limits: () => Effect.succeed({ maxLines: 100, maxBytes: 4096 }) }),
    Layer.mock(ComputerSession.Service, {
      held: () => Effect.sync(() => state.held),
      completedThisTurn: () => Effect.sync(() => state.completed),
    }),
    Layer.mock(Session.Service, {
      get: (id) =>
        Effect.sync(() => {
          if (id !== root) throw new Error("Unexpected parent session")
          return session(root)
        }),
      messages: () => Effect.succeed([]),
    }),
    recordingSpawner(state),
  )
}

function refusedBeforeSpawn(variant: Variant) {
  return Effect.gen(function* () {
    expect(ProcessIsolation.required()).toBe(true)
    const instance = yield* TestInstance
    const marker = path.join(instance.directory, MARKER)
    const command = variant === "lease" ? `xdotool mousemove 1 1 > ${MARKER}` : `echo native > ${MARKER}`
    // The launch floor's own decision for this command and environment in this process: it must refuse, so a spawn
    // that reached it could not hide behind a plainly planned command.
    const floor = Result.try({
      try: () =>
        ProcessIsolation.launch(command, [], {
          cwd: instance.directory,
          env: untrustedChildEnvironment(process.env, LOADER),
        }),
      catch: (error) => (error instanceof Error ? error.message : String(error)),
    })
    if (Result.isSuccess(floor)) throw new Error("The launch floor must refuse this foreground command.")
    const state: State = { held: false, completed: false, hooked: 0, spawns: [], asks: [] }
    const exit = yield* Effect.gen(function* () {
      const info = yield* ShellTool
      const tool = yield* info.init()
      return yield* tool.execute(
        { command, timeout: 1000 },
        {
          ...context,
          ask: (request) =>
            Effect.sync(() => {
              state.asks.push(request)
              // An Always answer cannot stand in for the fresh Allow once that an after-screen re-ask needs.
              return afterScreen(request) ? ("always" as const) : ("once" as const)
            }),
        },
      )
    }).pipe(Effect.provide(services(state, variant)), Effect.exit)
    if (Exit.isSuccess(exit)) throw new Error("The foreground command must be refused by its pre-spawn recheck.")
    const message = String(Cause.squash(exit.cause))
    // Admission passed: the environment hook runs only after it, once.
    expect(state.hooked).toBe(1)
    expect(message).toContain(variant === "lease" ? LEASE_REFUSAL : AFTER_SCREEN_REFUSAL)
    for (const text of [ProcessIsolation.REFUSAL, ProcessIsolation.BINARY, "--die-with-parent", floor.failure])
      expect(message).not.toContain(text)
    expect(state.spawns).toEqual([])
    expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)
    // The ordinary shell ask came first, before admission; the after-screen re-ask only at the pre-spawn recheck.
    expect(state.asks.filter((request) => request.permission === "bash").map(afterScreen)).toEqual(
      variant === "lease" ? [false] : [false, true],
    )
    console.log(`${EVIDENCE}=${variant}`)
  })
}

const mode = process.env[FLAG]
const variant: Variant | undefined = mode === "1" ? "after-screen" : mode === "lease" ? "lease" : undefined

if (variant) {
  ProcessIsolation.requireIsolation()
  // Every process but the shell tool's is a fake, including project discovery, as in shell-after-screen.test.ts.
  const it = testEffect(
    LayerNode.compile(
      LayerNode.group([CrossSpawnSpawner.node, FSUtil.node, RuntimeFlags.node, Permission.node, InstanceStore.node]),
      [
        [
          CrossSpawnSpawner.node,
          Layer.succeed(
            ChildProcessSpawner.ChildProcessSpawner,
            ChildProcessSpawner.make(() => Effect.succeed(handle(1))),
          ),
        ],
        [InstanceStore.bootstrapNode, Layer.mock(InstanceBootstrap.Service, { run: Effect.void })],
      ],
    ),
  )
  it.instance(`S6-5 child: the foreground ${variant} recheck refuses before the isolation plan`, () =>
    refusedBeforeSpawn(variant),
  )
} else {
  for (const [value, name] of [
    ["1", "after-screen"],
    ["lease", "lease"],
  ] as const)
    test(
      `S6-5: a foreground shell's ${name} recheck refuses before the isolation plan and starts nothing`,
      async () => {
        const child = Bun.spawn([process.execPath, "test", "--timeout", "30000", fileURLToPath(import.meta.url)], {
          // The package directory, so the child gets the same bunfig preloads.
          cwd: path.join(import.meta.dir, "..", ".."),
          env: { ...process.env, [FLAG]: value },
          stdout: "pipe",
          stderr: "pipe",
        })
        const timer = setTimeout(() => child.kill(), 25_000)
        try {
          const [code, stdout, stderr] = await Promise.all([
            child.exited,
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
          ])
          expect({ code, stderr }).toMatchObject({ code: 0 })
          expect(stderr).toMatch(/\b1 pass\b/)
          expect(stderr).toContain(" 0 fail")
          expect(stdout).toContain(`${EVIDENCE}=${name}`)
        } finally {
          clearTimeout(timer)
          if (child.exitCode === null) child.kill()
        }
      },
      30_000,
    )
}
