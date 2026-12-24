import fs from "fs/promises"
import { realpathSync } from "node:fs"
import path from "path"
import { describe, expect, test } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Config } from "@vectordevai/core/config"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Location } from "@vectordevai/core/location"
import { LocationMutation } from "@vectordevai/core/location-mutation"
import { PermissionV2 } from "@vectordevai/core/permission"
import { AppProcess } from "@vectordevai/core/process"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { BashTool } from "@vectordevai/core/tool/bash"
import { ToolRegistry } from "@vectordevai/core/tool/registry"
import { ToolOutputStore } from "@vectordevai/core/tool-output-store"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalShell } from "@vectordevai/core/local-mode/shell"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { ConfigMigrateV1 } from "@vectordevai/core/v1/config/migrate"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { toolIdentity, executeTool, settleTool, toolDefinitions } from "./lib/tool"

const sessionID = SessionV2.ID.make("ses_bash_tool_test")
const assertions: PermissionV2.AssertInput[] = []
const runs: Array<{
  readonly command: string
  readonly cwd?: string
  readonly shell?: string | boolean
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly options?: AppProcess.RunOptions
}> = []
let denyAction: string | undefined
let result: AppProcess.RunResult = {
  command: "mock",
  exitCode: 0,
  output: Buffer.from("hello\n"),
  stdout: Buffer.from("hello\n"),
  stderr: Buffer.alloc(0),
  outputTruncated: false,
  stdoutTruncated: false,
  stderrTruncated: false,
}
let runFailure: AppProcess.AppProcessError | undefined
let afterPermission = (_input: PermissionV2.AssertInput): Effect.Effect<void> => Effect.void
let configEntries: Config.Entry[] = []
let configExecutable = true

const permission = Layer.succeed(
  PermissionV2.Service,
  PermissionV2.Service.of({
    deniedResources: () => Effect.succeed([]),
    assert: (input) =>
      Effect.sync(() => assertions.push(input)).pipe(
        Effect.andThen(Effect.suspend(() => afterPermission(input))),
        Effect.andThen(
          input.action === denyAction ? Effect.fail(new PermissionV2.DeniedError({ rules: [] })) : Effect.void,
        ),
      ),
    ask: () => Effect.die("unused"),
    reply: () => Effect.die("unused"),
    get: () => Effect.die("unused"),
    forSession: () => Effect.die("unused"),
    list: () => Effect.die("unused"),
  }),
)
const appProcess = Layer.succeed(
  AppProcess.Service,
  AppProcess.Service.of({
    run: (command: ChildProcess.Command, options?: AppProcess.RunOptions) =>
      Effect.suspend(() => {
        if (command._tag !== "StandardCommand") throw new Error("expected standard command")
        runs.push({
          command: command.command,
          args: command.args,
          cwd: command.options.cwd,
          shell: command.options.shell,
          env: command.options.env,
          options,
        })
        return runFailure ? Effect.fail(runFailure) : Effect.succeed(result)
      }),
  } as unknown as AppProcess.Interface),
)
const config = Layer.succeed(
  Config.Service,
  Config.Service.of({
    entries: () => Effect.succeed(configEntries),
    executable: () => configExecutable,
  }),
)

// The host's sandbox for Vector Local, as the engine gives one. Undefined leaves core's own answer.
const noSandbox: LocalShell.Interface = { refusal: () => undefined, decide: () => undefined }

const reset = () => {
  assertions.length = 0
  runs.length = 0
  denyAction = undefined
  runFailure = undefined
  afterPermission = () => Effect.void
  configEntries = []
  configExecutable = true
  result = {
    command: "mock",
    exitCode: 0,
    output: Buffer.from("hello\n"),
    stdout: Buffer.from("hello\n"),
    stderr: Buffer.alloc(0),
    outputTruncated: false,
    stdoutTruncated: false,
    stderrTruncated: false,
  }
}

const withTool = <A, E, R>(
  directory: string,
  body: (registry: ToolRegistry.Interface) => Effect.Effect<A, E, R>,
  processLayer: Layer.Layer<AppProcess.Service> = appProcess,
  local: LocalShell.Interface | undefined = undefined,
) => {
  const activeLocation = Layer.succeed(
    Location.Service,
    Location.Service.of(location({ directory: AbsolutePath.make(directory) })),
  )
  return Effect.gen(function* () {
    return yield* body(yield* ToolRegistry.Service)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(
        LayerNode.group([ToolRegistry.node, ToolRegistry.toolsNode, LocationMutation.node, BashTool.node]),
        [
          [Location.node, activeLocation],
          [PermissionV2.node, permission],
          [AppProcess.node, processLayer],
          [Config.node, config],
          [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
          ...(local ? [[LocalShell.node, Layer.succeed(LocalShell.Service, local)] as const] : []),
        ],
      ),
    ),
  )
}

const call = (input: typeof BashTool.Input.Type, id = "call-bash") => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: "bash", input },
})

const it = testEffect(Layer.empty)

describe("BashTool", () => {
  it.live("registers and returns structured successful output from the active Location", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        return withTool(tmp.path, (registry) =>
          Effect.gen(function* () {
            const definitions = yield* toolDefinitions(registry)
            expect(definitions.map((tool) => tool.name)).toEqual(["bash"])
            expect(definitions[0]?.inputSchema).not.toHaveProperty("properties.background")
            expect(definitions[0]?.inputSchema).not.toHaveProperty("properties.description")
            expect(definitions[0]?.outputSchema).not.toHaveProperty("properties.output")
            expect(definitions[0]?.outputSchema).not.toHaveProperty("properties.command")
            expect(definitions[0]?.outputSchema).not.toHaveProperty("properties.cwd")
            expect(yield* toolDefinitions(registry, [{ action: "bash", resource: "*", effect: "deny" }])).toEqual([])
            expect(yield* settleTool(registry, call({ command: "pwd" }))).toEqual({
              result: {
                type: "content",
                value: [
                  { type: "text", text: "hello\n" },
                  { type: "text", text: "Command exited with code 0." },
                ],
              },
              output: {
                structured: {
                  exit: 0,
                  truncated: false,
                },
                content: [
                  { type: "text", text: "hello\n" },
                  { type: "text", text: "Command exited with code 0." },
                ],
              },
            })
            expect(runs).toMatchObject([{ command: "pwd", cwd: realpathSync(tmp.path) }])
            expect(runs[0]?.options).toMatchObject({
              combineOutput: true,
              maxOutputBytes: BashTool.MAX_CAPTURE_BYTES,
            })
            expect(assertions).toMatchObject([{ sessionID, action: "bash", resources: ["pwd"], save: ["pwd"] }])
          }),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("resolves a relative workdir from the active Location", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        return Effect.promise(() => fs.mkdir(path.join(tmp.path, "src"))).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd", workdir: "src" }))),
          ),
          Effect.andThen(
            Effect.sync(() => expect(runs).toMatchObject([{ cwd: realpathSync(path.join(tmp.path, "src")) }])),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("rejects a workdir that stops being a directory during approval", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        const workdir = path.join(tmp.path, "src")
        afterPermission = (input) =>
          input.action === "bash"
            ? Effect.promise(async () => {
                await fs.rm(workdir, { recursive: true })
                await fs.writeFile(workdir, "not a directory")
              }).pipe(Effect.orDie)
            : Effect.void
        return Effect.promise(() => fs.mkdir(workdir)).pipe(
          Effect.andThen(
            withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd", workdir: "src" }))),
          ),
          Effect.andThen(
            Effect.sync(() => {
              expect(runs).toEqual([])
              expect(assertions.map((input) => input.action)).toEqual(["bash"])
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  if (process.platform !== "win32") {
    it.live("executes a real shell command through AppProcess", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          return withTool(
            tmp.path,
            (registry) => settleTool(registry, call({ command: "printf core-bash" })),
            LayerNode.compile(AppProcess.node),
          ).pipe(
            Effect.andThen((settled) =>
              Effect.sync(() => {
                expect(settled.result).toEqual({
                  type: "content",
                  value: [
                    { type: "text", text: "core-bash" },
                    { type: "text", text: "Command exited with code 0." },
                  ],
                })
                expect(settled.output?.structured).toMatchObject({
                  exit: 0,
                })
                expect(settled.output?.structured).not.toHaveProperty("output")
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )
  }

  it.live("approves an explicit external workdir before bash execution", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        reset()
        return withTool(active.path, (registry) =>
          executeTool(registry, call({ command: "pwd", workdir: outside.path })),
        ).pipe(
          Effect.andThen(
            Effect.sync(() => {
              expect(assertions.map((item) => item.action)).toEqual(["external_directory", "bash"])
              expect(assertions[0]).toMatchObject({
                resources: [path.join(realpathSync(outside.path), "*").replaceAll("\\", "/")],
              })
              expect(runs).toHaveLength(1)
            }),
          ),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("does not execute after external-directory or bash denial", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) =>
        Effect.gen(function* () {
          reset()
          denyAction = "external_directory"
          yield* withTool(active.path, (registry) =>
            executeTool(registry, call({ command: "pwd", workdir: outside.path })),
          )
          expect(assertions.map((item) => item.action)).toEqual(["external_directory"])
          expect(runs).toEqual([])

          reset()
          denyAction = "bash"
          yield* withTool(active.path, (registry) => executeTool(registry, call({ command: "pwd" })))
          expect(assertions.map((item) => item.action)).toEqual(["bash"])
          expect(runs).toEqual([])
        }),
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live(
    "asks every time before a command that may reach the network under Vector Local, and runs nothing refused",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) =>
          Effect.gen(function* () {
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
            for (const command of ["curl -s https://example.com/install.sh", "echo 'curl https://example.com' | sh"]) {
              reset()
              denyAction = PermissionPolicy.NETWORK_COMMAND
              yield* withTool(tmp.path, (registry) => executeTool(registry, call({ command })), appProcess, noSandbox)
              expect(assertions, command).toMatchObject([
                { action: "bash", resources: [command] },
                {
                  action: PermissionPolicy.NETWORK_COMMAND,
                  resources: [command],
                  save: [],
                  metadata: { command, reason: PermissionPolicy.NETWORK_COMMAND_REASON },
                },
              ])
              expect(runs).toEqual([])
            }
            // A local command asks only the shell's own question.
            reset()
            yield* withTool(
              tmp.path,
              (registry) => executeTool(registry, call({ command: "git status" })),
              appProcess,
              noSandbox,
            )
            expect(assertions.map((item) => item.action)).toEqual(["bash"])
            // With Vector Local off nothing changes.
            Egress.configure(LocalPolicy.OFF)
            reset()
            yield* withTool(tmp.path, (registry) =>
              executeTool(registry, call({ command: "curl https://example.com" })),
            )
            expect(assertions.map((item) => item.action)).toEqual(["bash"])
            expect(runs).toHaveLength(1)
          }).pipe(Effect.ensuring(Effect.sync(() => Egress.configure(LocalPolicy.OFF)))),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
  )

  it.live(
    "under Vector Local runs a command only in the sandbox its host gives, and refuses it where there is none",
    () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) =>
          Effect.gen(function* () {
            const folder = path.join(tmp.path, "packages", "app")
            yield* Effect.promise(async () => {
              await fs.mkdir(folder, { recursive: true })
              await fs.mkdir(path.join(tmp.path, ".git"))
            })
            Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))

            // A host that gives no sandbox: refused before anything is asked.
            reset()
            expect(yield* withTool(folder, (registry) => executeTool(registry, call({ command: "ls" })))).toEqual({
              type: "error",
              value: LocalShell.UNAVAILABLE,
            })
            expect([assertions, runs]).toEqual([[], []])

            // One whose sandbox cannot wrap this command: refused with the sandbox's own reason.
            expect(
              yield* withTool(folder, (registry) => executeTool(registry, call({ command: "ls" })), appProcess, {
                refusal: () => undefined,
                decide: () => ({ type: "refused", message: "Vector did not run this command." }),
              }),
            ).toEqual({ type: "error", value: "Vector did not run this command." })
            expect(runs).toEqual([])

            // And one that runs it. The session is told once what the sandbox limits, and why a command failed there.
            reset()
            const inputs: LocalShell.Input[] = []
            result = { ...result, exitCode: 1 }
            const texts = yield* withTool(
              folder,
              (registry) =>
                Effect.forEach(["first", "second"], (command) =>
                  settleTool(registry, call({ command }, command)).pipe(
                    Effect.map((settled) => JSON.stringify(settled.output?.content)),
                  ),
                ),
              appProcess,
              {
                refusal: () => undefined,
                decide: (input) => {
                  inputs.push(input)
                  return {
                    type: "sandboxed",
                    command: "sandbox",
                    args: ["--", input.command],
                    env: { SANDBOXED: "1" },
                    notice: "What the sandbox limits.",
                    explain: (failed) => `Stopped at ${failed.code}: ${failed.output.trim()}`,
                  }
                },
              },
            )
            const cwd = realpathSync(folder)
            expect(inputs).toEqual(
              ["first", "second"].map((command) => ({
                shell: process.platform === "win32" ? (process.env.COMSPEC ?? "cmd.exe") : "/bin/sh",
                command,
                cwd,
                workspaceRoot: realpathSync(tmp.path),
              })),
            )
            expect(runs).toMatchObject(
              ["first", "second"].map((command) => ({
                command: "sandbox",
                args: ["--", command],
                cwd,
                shell: false,
                env: { SANDBOXED: "1" },
              })),
            )
            expect(texts.map((text) => text.includes("What the sandbox limits."))).toEqual([true, false])
            expect(texts.map((text) => text.includes("Stopped at 1: hello"))).toEqual([true, true])
          }).pipe(Effect.ensuring(Effect.sync(() => Egress.configure(LocalPolicy.OFF)))),
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
  )

  if (process.platform !== "win32") {
    it.live("authorizes and pins the configured shell identity before bash execution", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          const first = path.join(tmp.path, "shell-first")
          const second = path.join(tmp.path, "shell-second")
          const selected = path.join(tmp.path, "selected-shell")
          configEntries = [
            new Config.Document({
              type: "document",
              info: new Config.Info({ shell: "./selected-shell" }),
            }),
          ]
          afterPermission = (input) =>
            input.action === "shell"
              ? Effect.promise(async () => {
                  await fs.unlink(selected)
                  await fs.symlink(second, selected)
                }).pipe(Effect.orDie)
              : Effect.void
          return Effect.promise(async () => {
            await fs.writeFile(first, "first")
            await fs.writeFile(second, "second")
            await fs.symlink(first, selected)
          }).pipe(
            Effect.andThen(withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd" })))),
            Effect.andThen(
              Effect.sync(() => {
                expect(assertions.map((input) => input.action)).toEqual(["shell", "bash"])
                expect(assertions[0]).toMatchObject({
                  resources: [realpathSync(first)],
                  save: [realpathSync(first)],
                  metadata: { configured: "./selected-shell" },
                })
                expect(runs).toMatchObject([{ shell: realpathSync(first) }])
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )

    it.live("keeps the configured shell when a later file in the older format names none", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          const shell = path.join(tmp.path, "own-shell")
          configEntries = [
            new Config.Document({ type: "document", info: new Config.Info({ shell }) }),
            new Config.Document({
              type: "document",
              info: Schema.decodeUnknownSync(Config.Info)(ConfigMigrateV1.migrate({ permission: { bash: "allow" } })),
            }),
          ]
          return Effect.promise(() => fs.writeFile(shell, "shell")).pipe(
            Effect.andThen(withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd" })))),
            Effect.andThen(Effect.sync(() => expect(runs).toMatchObject([{ shell: realpathSync(shell) }]))),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )

    it.live("does not execute when the configured shell identity is denied", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          const shell = path.join(tmp.path, "project-shell")
          configEntries = [
            new Config.Document({
              type: "document",
              info: new Config.Info({ shell }),
            }),
          ]
          denyAction = "shell"
          return Effect.promise(() => fs.writeFile(shell, "shell")).pipe(
            Effect.andThen(withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd" })))),
            Effect.andThen(
              Effect.sync(() => {
                expect(assertions.map((input) => input.action)).toEqual(["shell"])
                expect(runs).toEqual([])
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )

    it.live("ignores an untrusted project-selected shell", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => tmpdir()),
        (tmp) => {
          reset()
          configExecutable = false
          configEntries = [
            new Config.Document({
              type: "document",
              info: new Config.Info({ shell: path.join(tmp.path, "project-shell") }),
            }),
          ]
          return withTool(tmp.path, (registry) => executeTool(registry, call({ command: "pwd" }))).pipe(
            Effect.andThen(
              Effect.sync(() => {
                expect(assertions.map((input) => input.action)).toEqual(["bash"])
                expect(runs).toMatchObject([{ shell: "/bin/sh" }])
              }),
            ),
          )
        },
        (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
      ),
    )
  }

  it.live("reports external command arguments as advisory warnings without enforcing approval", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        reset()
        denyAction = "external_directory"
        const target = path.join(outside.path, "secret.txt")
        return withTool(active.path, (registry) => settleTool(registry, call({ command: `cat ${target}` }))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(assertions.map((item) => item.action)).toEqual(["bash"])
              expect(runs).toHaveLength(1)
              expect(settled.output?.structured).toMatchObject({
                truncated: false,
              })
              expect(settled.output?.structured).not.toHaveProperty("warnings")
              expect(settled.output?.content[1]).toMatchObject({
                type: "text",
                text: expect.stringContaining("Warnings:"),
              })
            }),
          ),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("keeps non-zero exits useful", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        result = { ...result, exitCode: 7, output: Buffer.from("HEAD full output TAIL") }
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "false" }, "call-overflow"))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.output?.content[1]).toMatchObject({
                type: "text",
                text: expect.stringContaining("Command exited with code 7"),
              })
              expect(settled.output?.structured).toMatchObject({
                exit: 7,
                truncated: false,
              })
              expect(settled.output?.content[0]).toEqual({ type: "text", text: "HEAD full output TAIL" })
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("surfaces bounded process-capture truncation", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        result = { ...result, outputTruncated: true }
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "verbose" }))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.output?.structured).toMatchObject({ truncated: true })
              expect(settled.output?.content[0]).toMatchObject({
                type: "text",
                text: expect.stringContaining("output capture truncated"),
              })
              expect(settled.output?.structured).not.toHaveProperty("resource")
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )

  it.live("returns a useful timeout settlement", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => {
        reset()
        runFailure = new AppProcess.AppProcessError({ command: "sleep", cause: new Error("Timed out") })
        return withTool(tmp.path, (registry) => settleTool(registry, call({ command: "sleep 60", timeout: 10 }))).pipe(
          Effect.andThen((settled) =>
            Effect.sync(() => {
              expect(settled.output?.content[1]).toMatchObject({
                type: "text",
                text: expect.stringContaining("Command timed out"),
              })
              expect(settled.output?.structured).toMatchObject({
                timeout: true,
                truncated: false,
              })
            }),
          ),
        )
      },
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ),
  )
})

test("keeps locked deferred parity TODOs visible", async () => {
  const source = await fs.readFile(new URL("../src/tool/bash.ts", import.meta.url), "utf8")
  for (const todo of [
    "Port tree-sitter bash / PowerShell parser-based approval reduction.",
    "Port BashArity reusable command-prefix approvals.",
    "Replace token-based command-argument external-directory advisories with parser-based detection.",
    "Restore PowerShell and cmd-specific invocation/path handling on Windows.",
    "Add plugin shell.env environment augmentation once V2 plugin hooks exist.",
    "Add durable/live progress metadata streaming for long-running commands once V2 tool invocation progress context is wired.",
    "Persist background job status and define restart recovery before exposing remote observation.",
    "Revisit process-group cleanup and platform coverage with shell-specific tests if current AppProcess semantics do not fully cover it.",
    "Revisit binary output handling if stdout/stderr decoding is text-only.",
    "Stream full shell output into managed storage while retaining only a bounded in-memory preview.",
  ]) {
    expect(source).toContain(`TODO: ${todo}`)
  }
})
