import { afterEach, expect, test } from "bun:test"
import { Cause, Effect, Exit } from "effect"
import { fileURLToPath } from "node:url"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { BackgroundJobStore } from "@vectordevai/core/background-job-store"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Database } from "@vectordevai/core/database/database"
import { FSUtil } from "@vectordevai/core/fs-util"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { Agent } from "@/agent/agent"
import { BackgroundJob } from "@/background/job"
import { Config } from "@/config/config"
import { ComputerSession } from "@/computer/session"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Plugin } from "@/plugin"
import { MessageID } from "@/session/schema"
import { Session } from "@/session/session"
import { TaskNotify } from "@/task/notify"
import { ShellJobs } from "@/task/shells"
import { ShellTool } from "@/tool/shell"
import type { TaskPromptOps } from "@/tool/task"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(disposeAllInstances)

// A hosted GitHub agent run (ProcessIsolation.required()) refuses a background shell command at the shell tool, on
// every platform, before any ask, row or slot (spawn review section 6 Q3, lead ruling 2026-11-21). requireIsolation is
// irreversible, so the case runs in a child of its own, as test/task/shell-required-isolation.test.ts does.
const mode = process.env.VECTOR_TEST_SHELL_HOSTED_BACKGROUND
if (mode === "1") {
  ProcessIsolation.requireIsolation()
  const fx = testEffect(
    LayerNode.compile(
      LayerNode.group([
        ShellJobs.node,
        Session.node,
        Database.node,
        BackgroundJob.node,
        BackgroundJobStore.node,
        TaskNotify.node,
        CrossSpawnSpawner.node,
        FSUtil.node,
        Plugin.node,
        Truncate.node,
        Config.node,
        ComputerSession.node,
        Agent.node,
        RuntimeFlags.node,
      ]),
      // Background commands on, so nothing but the hosted refusal can stop this one.
      [[RuntimeFlags.node, RuntimeFlags.layer({ backgroundSubagents: true })]],
    ),
  )
  const ops: TaskPromptOps = {
    cancel: () => Effect.void,
    resolvePromptParts: (text) => Effect.succeed([{ type: "text", text }]),
    prompt: () => Effect.die(new Error("A refused command must never notify a model.")),
  }
  fx.instance("a hosted GitHub run refuses a background command before it asks anything or starts a job", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const shells = yield* ShellJobs.Service
      const root = yield* sessions.create({ title: "Synthetic hosted background refusal" })
      const tool = yield* (yield* ShellTool).init()
      const asked: string[] = []
      const context: Tool.Context = {
        sessionID: root.id,
        messageID: MessageID.ascending(),
        callID: "call_background",
        agent: "build",
        abort: new AbortController().signal,
        messages: [],
        extra: { promptOps: ops },
        metadata: () => Effect.void,
        ask: (request) => Effect.sync(() => void asked.push(request.permission)),
      }
      const result = yield* tool.execute({ command: "echo hi", background: true }, context).pipe(Effect.exit)
      if (Exit.isSuccess(result)) throw new Error("The background command started in a hosted GitHub run.")
      const error = Cause.squash(result.cause)
      expect(error instanceof Error ? error.message : String(error)).toBe(ShellJobs.HOSTED_REFUSAL)
      expect(asked).toEqual([])
      expect(yield* shells.list(root.id)).toEqual([])
      expect(yield* shells.full(root.id)).toBe(false)
      console.log("HOSTED_BACKGROUND_REFUSED_BEFORE_ASK")
    }),
  )
} else {
  // Not platform-skipped: the refusal comes before anything that depends on the platform.
  test("a hosted GitHub run refuses a background shell command at the shell tool", async () => {
    const child = Bun.spawn([process.execPath, "test", fileURLToPath(import.meta.url)], {
      env: { ...process.env, VECTOR_TEST_SHELL_HOSTED_BACKGROUND: "1" },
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
      expect(stdout).toContain("HOSTED_BACKGROUND_REFUSED_BEFORE_ASK")
    } finally {
      clearTimeout(timer)
      if (child.exitCode === null) child.kill()
    }
  }, 30_000)
}
