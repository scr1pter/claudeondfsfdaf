import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { Cause, Effect, Exit, Layer } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Agent } from "@/agent/agent"
import { ComputerSession } from "@/computer/session"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Plugin } from "@/plugin"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { ShellJobs } from "@/task/shells"
import { HOSTED_BOUNDS_REFUSAL, HOSTED_BOUNDS_UNCLOSED, ShellTool } from "@/tool/shell"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { provideInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// The shell tool on a cloud computer (item 23): every command runs inside hostd's tool-call bounds, `POST /v1/tool`
// on hostd's Unix socket. hostd here is a fake listening on a socket in the test's own folder, and the cloud computer's
// environment is set for each case only; nothing leaves this computer. A cloud computer runs Linux, and the bounds name
// the command's POSIX process group, so these cases run on macOS and Linux.

const it = testEffect(
  Layer.mergeAll(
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
  ),
)
const live = process.platform === "win32" ? it.live.skip : it.live

type Bound = { url?: string; phase: "begin" | "end"; id: string; pgid?: number }

const ctx: Tool.Context = {
  sessionID: SessionID.make("ses_test"),
  messageID: MessageID.make("msg_test"),
  callID: "",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

const ENV = ["VECTOR_HOSTED", "VECTOR_HOSTED_SESSION", "VECTOR_HOSTED_RUN_HOST", "VECTOR_COMPUTER_SOCKET"] as const

// The cloud computer's environment as hostd writes it (hostd.ts agentEnv), restored when the case ends.
const hostedEnv = (socket: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = ENV.map((name) => [name, process.env[name]] as const)
      Object.assign(process.env, {
        VECTOR_HOSTED: "1",
        VECTOR_HOSTED_SESSION: `hs_${"a".repeat(26)}`,
        VECTOR_HOSTED_RUN_HOST: "hosted-run.example.com",
        VECTOR_COMPUTER_SOCKET: socket,
      })
      return before
    }),
    (before) =>
      Effect.sync(() => {
        for (const [name, value] of before) {
          if (value === undefined) delete process.env[name]
          else process.env[name] = value
        }
      }),
  )

// A fake hostd: records each bound and answers with the status `answer` gives it.
const fakeHostd = (socket: string, answer: (bound: Bound) => number) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const seen: Bound[] = []
      const server = createServer(async (request, response) => {
        let text = ""
        for await (const chunk of request) text += chunk
        const bound = { url: request.url, ...(JSON.parse(text) as Bound) }
        seen.push(bound)
        const status = answer(bound)
        const answered = bound.phase === "end" ? { ok: true, killed: 0 } : { ok: true }
        const body = JSON.stringify(status === 200 ? answered : { ok: false, message: "No." })
        response
          .writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) })
          .end(body)
      })
      await new Promise<void>((resolve) => server.listen(socket, resolve))
      return { seen, server }
    }),
    ({ server }) => Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
  )

const setup = (options: { answer?: (bound: Bound) => number; hosted?: boolean } = {}) =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const socket = path.join(dir, "hostd.sock")
    const { seen } = yield* fakeHostd(socket, options.answer ?? (() => 200))
    if (options.hosted !== false) yield* hostedEnv(socket)
    return { dir, seen }
  })

const run = (dir: string, params: Tool.InferParameters<typeof ShellTool>, context: Tool.Context = ctx) =>
  Effect.gen(function* () {
    const tool = yield* (yield* ShellTool).init()
    return yield* tool.execute(params, context)
  }).pipe(provideInstance(dir))

const refusalOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.exit,
    Effect.map((exit) => {
      if (Exit.isSuccess(exit)) throw new Error("expected a refusal")
      const error = Cause.squash(exit.cause)
      return error instanceof Error ? error.message : String(error)
    }),
  )

const exists = (file: string) =>
  Effect.promise(() =>
    fs.access(file).then(
      () => true,
      () => false,
    ),
  )

// The call's ends: one for its group and one for the call itself, sent together once the command has ended.
const ends = (seen: Bound[]) =>
  seen
    .filter((bound) => bound.phase === "end")
    .map((bound) => bound.id)
    .toSorted()

describe("shell tool-call bounds on a cloud computer", () => {
  live(
    "begin comes before the command and carries its process group; end follows the command",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup()
        const result = yield* run(dir, { command: "echo $$" })
        expect(result.metadata.exit).toBe(0)
        const pgid = Number(result.output.trim())
        expect(Number.isSafeInteger(pgid) && pgid > 1).toBe(true)
        expect(seen).toHaveLength(4)
        // The first begin carries no process group: nothing of the command exists yet.
        expect(seen[0]).toEqual({ url: "/v1/tool", phase: "begin", id: expect.any(String) })
        expect("pgid" in seen[0]!).toBe(false)
        const id = seen[0]!.id
        expect(id).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/)
        expect(seen[1]).toEqual({ url: "/v1/tool", phase: "begin", id: `${id}.group`, pgid })
        expect(ends(seen)).toEqual([id, `${id}.group`].toSorted())
        expect(seen.every((bound) => bound.url === "/v1/tool")).toBe(true)
      }),
    15_000,
  )

  live(
    "end is sent after a timeout",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup()
        const result = yield* run(dir, { command: "sleep 30", timeout: 500 })
        expect(result.output).toContain("shell tool terminated command after exceeding timeout")
        const id = seen[0]!.id
        expect(seen.slice(0, 2).map((bound) => bound.phase)).toEqual(["begin", "begin"])
        expect(seen[1]!.pgid).toBeGreaterThan(1)
        expect(ends(seen)).toEqual([id, `${id}.group`].toSorted())
      }),
    15_000,
  )

  live(
    "end is sent after an abort",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup()
        const controller = new AbortController()
        const result = yield* run(
          dir,
          { command: "echo started && sleep 30" },
          {
            ...ctx,
            abort: controller.signal,
            metadata: (input) =>
              Effect.sync(() => {
                const output = (input.metadata as { output?: string } | undefined)?.output
                if (output?.includes("started") && !controller.signal.aborted) controller.abort()
              }),
          },
        )
        expect(result.output).toContain("User aborted the command")
        const id = seen[0]!.id
        expect(seen[1]!.pgid).toBeGreaterThan(1)
        expect(ends(seen)).toEqual([id, `${id}.group`].toSorted())
      }),
    15_000,
  )

  live(
    "a failed begin runs nothing",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup({ answer: (bound) => (bound.phase === "begin" ? 500 : 200) })
        const marker = path.join(dir, "ran.txt")
        expect(yield* refusalOf(run(dir, { command: `echo ran > ran.txt` }))).toBe(HOSTED_BOUNDS_REFUSAL)
        expect(yield* exists(marker)).toBe(false)
        // Only the first begin was sent, and the call's ends still followed it.
        expect(seen.filter((bound) => bound.phase === "begin")).toHaveLength(1)
        expect(seen.some((bound) => bound.pgid !== undefined)).toBe(false)
        const id = seen[0]!.id
        expect(ends(seen)).toEqual([id, `${id}.group`].toSorted())
      }),
    15_000,
  )

  live(
    "a failed group begin stops the command before it does anything",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup({ answer: (bound) => (bound.pgid !== undefined ? 500 : 200) })
        const marker = path.join(dir, "ran.txt")
        expect(yield* refusalOf(run(dir, { command: `sleep 1 && echo ran > ran.txt` }))).toBe(HOSTED_BOUNDS_REFUSAL)
        // Past the moment the command would have written its file.
        yield* Effect.sleep("2 seconds")
        expect(yield* exists(marker)).toBe(false)
        expect(seen[1]!.pgid).toBeGreaterThan(1)
        const id = seen[0]!.id
        expect(ends(seen)).toEqual([id, `${id}.group`].toSorted())
      }),
    15_000,
  )

  live(
    "an end hostd does not confirm reports the call as failed",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup({ answer: (bound) => (bound.phase === "end" ? 500 : 200) })
        expect(yield* refusalOf(run(dir, { command: "echo hi" }))).toBe(HOSTED_BOUNDS_UNCLOSED)
        // The ends were sent once, not again by the call's scope.
        expect(seen.filter((bound) => bound.phase === "end")).toHaveLength(2)
      }),
    15_000,
  )

  live(
    "a background command is refused before anything is asked, and hostd hears nothing",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup()
        const asked: string[] = []
        const refusal = yield* refusalOf(
          run(
            dir,
            { command: "echo hi", background: true },
            { ...ctx, ask: (request) => Effect.sync(() => void asked.push(request.permission)) },
          ),
        )
        expect(refusal).toBe(ShellJobs.CLOUD_COMPUTER_REFUSAL)
        expect(asked).toEqual([])
        expect(seen).toEqual([])
      }),
    15_000,
  )

  live(
    "outside a cloud computer nothing reaches hostd",
    () =>
      Effect.gen(function* () {
        const { dir, seen } = yield* setup({ hosted: false })
        const result = yield* run(dir, { command: "echo hi" })
        expect(result.output).toContain("hi")
        expect(seen).toEqual([])
      }),
    15_000,
  )
})
