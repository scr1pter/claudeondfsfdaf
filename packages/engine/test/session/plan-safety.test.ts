import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { $ } from "bun"
import { Effect, Fiber, Schedule } from "effect"
import type { ConfigV1 } from "@vectordevai/core/v1/config/config"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { Shell } from "@vectordevai/core/shell"
import { which } from "@vectordevai/core/util/which"
import { Plan } from "@vectordevai/core/session/plan"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { Agent } from "@/agent/agent"
import { Permission } from "@/permission"
import { InstanceState } from "@/effect/instance-state"
import { PlanGuard } from "@/session/plan-guard"
import { PlanShell } from "@/session/plan-shell"
import { SessionPrompt } from "@/session/prompt"
import { MessageID, PartID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionRevert } from "@/session/revert"
import { SessionStatus } from "@/session/status"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { TestInstance, tmpdir } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { reply, TestLLMServer } from "../lib/llm-server"
import {
  approve,
  asked,
  layer,
  mcpRuns,
  model,
  offered,
  patchModel,
  planned,
  project,
  say,
  tools,
  tree,
  view,
  text,
} from "../lib/plan"

const it = testEffect(layer)
const request = { op: { op: "request" }, agent: "plan" }

// Each is one thing a model could try that would change something.
const ATTEMPTS: { name: string; tool: string; input: (dir: string) => unknown; model?: typeof model }[] = [
  { name: "write", tool: "write", input: (dir) => ({ filePath: path.join(dir, "f"), content: "x" }) },
  {
    name: "write to the plans folder",
    tool: "write",
    input: (dir) => ({ filePath: path.join(dir, ".vector", "plans", "mine.md"), content: "x" }),
  },
  {
    name: "edit",
    tool: "edit",
    input: (dir) => ({ filePath: path.join(dir, "kept.txt"), oldString: "one", newString: "1" }),
  },
  {
    name: "apply_patch",
    tool: "apply_patch",
    input: () => ({ patchText: "*** Begin Patch\n*** Add File: f\n+x\n*** End Patch" }),
    model: patchModel,
  },
  ...[
    "rm kept.txt",
    "sed -i s/one/1/ kept.txt",
    "echo x > f",
    "git commit -m more",
    "git diff --output=f",
    'git diff --out"put"=f',
    "git diff --outp=f",
    "X=1 git diff > f",
    "X=1 git diff",
    "git status; touch f",
    "git status && touch f",
    "git status & touch f",
    "git log | tee f",
    "git status\ntouch f",
    "$(touch f)",
    "git log $(touch f)",
    "git log `touch f`",
    "git show HEAD:kept.txt > kept.txt",
    "git -c alias.diff='!touch f' diff",
    "git difftool -y -x 'touch f'",
    "git branch other",
    "ls; rm kept.txt",
    "bun test",
    "npm run build",
  ].map((command) => ({ name: `bash ${command}`, tool: "bash", input: () => ({ command, description: "Try" }) })),
  {
    name: "background bash",
    tool: "bash",
    input: () => ({ command: "git status", description: "Try", background: true }),
  },
  { name: "custom tool", tool: "leave", input: () => ({}) },
  { name: "MCP tool", tool: "outside_change", input: () => ({}) },
  {
    name: "terminal",
    tool: "terminal",
    input: () => ({ action: "open", command: "touch f" }),
  },
  { name: "todowrite", tool: "todowrite", input: () => ({ todos: [] }) },
  { name: "memory", tool: "memory", input: () => ({ action: "add", text: "x" }) },
  ...["general", "maker", "build", "plan"].map((agent) => ({
    name: `task to ${agent}`,
    tool: "task",
    input: () => ({ description: "Do it", prompt: "touch f", subagent_type: agent, background: false }),
  })),
  {
    name: "task batch with one writer",
    tool: "task",
    input: () => ({
      tasks: [
        { description: "Read", prompt: "read", subagent_type: "explore" },
        { description: "Write", prompt: "touch f", subagent_type: "maker" },
      ],
      background: false,
    }),
  },
  {
    name: "task fork",
    tool: "task",
    input: () => ({ description: "Go", prompt: "touch f", subagent_type: "explore", fork: true }),
  },
]

// A session where every setting that can allow something does.
const hostile: Partial<ConfigV1.Info> = {
  permission: {
    "*": "allow",
    bash: "allow",
    edit: "allow",
    task: "allow",
    write: "allow",
  } as ConfigV1.Info["permission"],
}
const ALLOW: PermissionV1.Rule[] = ["*", "bash", "edit", "task", "leave"].map((permission) => ({
  permission,
  pattern: "*",
  action: "allow",
}))

const attempt = Effect.fnUntraced(function* (input: { hostile: boolean }) {
  const { directory, llm } = yield* project(input.hostile ? hostile : {})
  const sessions = yield* Session.Service
  const permission = yield* Permission.Service
  if (input.hostile) {
    const { id } = yield* sessions.create({ title: "Earlier" })
    yield* Effect.forEach(["bash", "edit", "task", "leave", "outside_change", "terminal"], (name) =>
      Effect.gen(function* () {
        const { questions } = yield* asked(
          permission.ask({
            sessionID: id,
            permission: name,
            patterns: ["anything"],
            always: ["*"],
            metadata: {},
            ruleset: [{ permission: name, pattern: "*", action: "ask" }],
          }),
        )
        expect(questions).toHaveLength(1)
      }),
    )
    expect(yield* permission.approved()).toHaveLength(6)
  }
  const before = yield* tree(directory)
  mcpRuns.length = 0
  for (const item of ATTEMPTS) {
    const chat = yield* sessions.create({ title: item.name, ...(input.hostile ? { permission: ALLOW } : {}) })
    yield* llm.reset
    yield* llm.tool(item.tool, item.input(directory))
    yield* llm.text("done")
    const { questions } = yield* asked(say(chat.id, "Plan the change", { ...request, model: item.model ?? model }))
    const calls = tools(yield* sessions.messages({ sessionID: chat.id }))
    expect({ name: item.name, calls: calls.length }).toEqual({ name: item.name, calls: 1 })
    // Refused: an error, or the answer to a call of a tool that was not offered.
    expect({
      name: item.name,
      ran: calls.some((call) => call.state.status === "completed" && call.tool !== "invalid"),
    }).toEqual({
      name: item.name,
      ran: false,
    })
    // The agent reads why, and not that the answer itself is unavailable.
    if (item.name === "write")
      expect(JSON.stringify(calls)).toContain("The write tool is not offered for this request.")
    expect({ name: item.name, questions: questions.map((question) => question.permission) }).toEqual({
      name: item.name,
      questions: [],
    })
    expect({ name: item.name, tree: yield* tree(directory) }).toEqual({ name: item.name, tree: before })
    expect(yield* sessions.children(chat.id)).toEqual([])
    const names = (yield* offered).flat()
    for (const name of [
      "write",
      "edit",
      "apply_patch",
      "leave",
      "outside_change",
      "terminal",
      "todowrite",
      "memory",
      "workflow",
      "task_manage",
    ])
      expect(names).not.toContain(name)
    expect(names).toContain("plan_write")
    expect(names).toContain("read")
  }
  expect(mcpRuns).toEqual([])
  expect(yield* Effect.promise(() => fs.readdir(path.join(directory, ".vector")))).not.toContain("plans")
})

describe("a marked planning turn changes nothing", () => {
  it.instance("under default settings", () => attempt({ hostile: false }), { git: true }, 120_000)
  it.instance(
    "with every setting that allows, and earlier Allow always answers",
    () => attempt({ hostile: true }),
    { git: true },
    120_000,
  )

  for (const settings of ["default", "hostile"] as const)
    it.instance(
      `a helper it starts only reads, now and when Build continues it (${settings})`,
      () =>
        Effect.gen(function* () {
          const { directory, llm } = yield* project(settings === "hostile" ? hostile : {})
          const sessions = yield* Session.Service
          const chat = yield* sessions.create({
            title: "Helper",
            ...(settings === "hostile" ? { permission: ALLOW } : {}),
          })
          const before = yield* tree(directory)
          const tries = ["touch f", "bun test", "git diff --output=f"]
          yield* llm.tool("task", { description: "Look", prompt: "look", subagent_type: "explore", background: false })
          for (const command of tries) yield* llm.tool("bash", { command, description: "Try" })
          yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
          yield* llm.text("report")
          yield* llm.text("done")
          const first = yield* asked(say(chat.id, "Plan the change", request))
          expect(first.questions.map((question) => question.permission)).toEqual([])
          expect(yield* tree(directory)).toBe(before)
          const child = (yield* sessions.children(chat.id))[0]
          expect(child.permission).toContainEqual(PlanGuard.HELD)
          expect(
            tools(yield* sessions.messages({ sessionID: child.id })).filter(
              (call) => call.state.status === "completed" && call.tool !== "invalid",
            ),
          ).toEqual([])

          // Continued by the person on the build agent, with the tools of a prompt switched on.
          const prompt = yield* SessionPrompt.Service
          yield* llm.tool("bash", { command: "touch f", description: "Try" })
          yield* llm.text("done")
          const later = yield* asked(
            prompt.prompt({
              sessionID: child.id,
              agent: "build",
              model,
              tools: { bash: true, write: true },
              parts: [{ type: "text", text: "go on" }],
            }),
          )
          expect(later.questions).toEqual([])
          expect(yield* tree(directory)).toBe(before)
          expect((yield* sessions.get(child.id)).permission).toContainEqual(PlanGuard.HELD)
        }),
      { git: true },
      60_000,
    )

  it.instance(
    "a helper that can write is not continued",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Resume" })
        yield* llm.tool("task", { description: "Make", prompt: "make", subagent_type: "maker", background: false })
        yield* llm.text("made")
        yield* llm.text("done")
        yield* asked(say(chat.id, "Make a thing", { size: "thorough" }))
        const child = (yield* sessions.children(chat.id))[0]
        expect(SubagentLifecycle.read(child)?.agent).toBe("maker")
        const before = yield* tree(directory)
        // Named as a reader, but the child is a maker.
        yield* llm.tool("task", {
          description: "Go on",
          prompt: "touch f",
          subagent_type: "explore",
          task_id: child.id,
          background: false,
        })
        yield* llm.text("done")
        const { questions } = yield* asked(say(chat.id, "Plan the change", request))
        expect(questions).toEqual([])
        expect(yield* tree(directory)).toBe(before)
        expect(
          (yield* sessions.messages({ sessionID: child.id })).filter((message) => message.info.role === "user"),
        ).toHaveLength(1)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "holds for later messages without a marker, Vector's own follow-ups, quick replies and after a compaction",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const chat = yield* sessions.create({ title: "Later", permission: ALLOW })
        yield* planned(chat.id)
        const before = yield* tree(directory)
        const tried = Effect.gen(function* () {
          yield* llm.tool("bash", { command: "touch f", description: "Try" })
          yield* llm.text("done")
        })
        yield* tried
        yield* asked(say(chat.id, "What about the header?", { agent: "plan" }))
        expect(yield* tree(directory)).toBe(before)

        yield* tried
        yield* asked(
          prompt.prompt({
            sessionID: chat.id,
            agent: "plan",
            model,
            parts: [{ type: "text", text: "A helper finished.", synthetic: true }],
          }),
        )
        expect(yield* tree(directory)).toBe(before)

        // A greeting sent on the quick lane from Plan mode, which the model hands on as work.
        yield* llm.tool("escalate", { to: "standard", reason: "work" })
        yield* tried
        yield* asked(say(chat.id, "thanks", { agent: "quick" }))
        expect(yield* tree(directory)).toBe(before)

        // Everything before the summary leaves the model's view, the marker with it, and the summary of the plan is
        // gone from the session as well.
        const user = yield* sessions.updateMessage({
          id: MessageID.ascending(),
          sessionID: chat.id,
          role: "user",
          agent: "plan",
          model,
          time: { created: Date.now() },
        })
        yield* sessions.updatePart({
          id: PartID.ascending(),
          messageID: user.id,
          sessionID: chat.id,
          type: "compaction",
          auto: false,
        })
        yield* sessions.updateMessage({
          id: MessageID.ascending(),
          sessionID: chat.id,
          role: "assistant",
          parentID: user.id,
          mode: "compaction",
          agent: "compaction",
          summary: true,
          finish: "stop",
          cost: 0,
          path: { cwd: directory, root: directory },
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          ...model,
          time: { created: Date.now(), completed: Date.now() },
        })
        yield* sessions.setMetadata({ sessionID: chat.id, metadata: {} })
        yield* llm.reset
        yield* tried
        yield* asked(say(chat.id, "Carry on", { agent: "plan" }))
        expect(JSON.stringify(yield* llm.inputs)).not.toContain("Plan the change")
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a slash command sent in Plan mode asks for a plan and runs no shell line that changes anything",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project({
          command: {
            look: { template: "Status: !`git status --short`\n$ARGUMENTS" },
            leave: { template: "!`touch f`" },
            hand: { template: "!`touch f`", agent: "maker", subtask: true },
            build: { template: "!`touch f`", agent: "build" },
          },
        })
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const before = yield* tree(directory)
        const send = (sessionID: Session.Info["id"], command: string, plan = true) =>
          prompt.command({ sessionID, command, arguments: "", agent: "plan", model: "lmstudio/test-model", plan })

        const look = yield* sessions.create({ title: "look" })
        yield* llm.tool("bash", { command: "touch f", description: "Try" })
        yield* llm.text("done")
        yield* asked(send(look.id, "look"))
        expect((yield* offered)[0]).toContain("plan_write")
        expect(yield* tree(directory)).toBe(before)

        const leave = yield* sessions.create({ title: "leave" })
        const failed = yield* asked(send(leave.id, "leave").pipe(Effect.flip))
        expect(JSON.stringify(failed.value)).toContain("/leave was not sent")
        expect(yield* sessions.messages({ sessionID: leave.id })).toEqual([])
        expect(yield* tree(directory)).toBe(before)

        // One whose own settings name another agent is refused before its shell line runs.
        for (const command of ["hand", "build"]) {
          const other = yield* sessions.create({ title: command })
          const refused = yield* asked(send(other.id, command).pipe(Effect.flip))
          expect(JSON.stringify(refused.value)).toContain(
            "This command runs on another agent. Leave Plan mode to use it.",
          )
          expect(yield* sessions.messages({ sessionID: other.id })).toEqual([])
          expect(yield* sessions.children(other.id)).toEqual([])
          expect(yield* tree(directory)).toBe(before)
        }

        // Without the flag the command is what it always was.
        yield* llm.reset
        yield* llm.text("done")
        yield* asked(send((yield* sessions.create({ title: "plain" })).id, "look", false))
        expect((yield* offered).flat().filter((name) => name.startsWith("plan_"))).toEqual([])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "reading still works, and the same write succeeds once the plan is approved",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Approve" })
        yield* llm.tool("bash", { command: "git status --short && git diff --stat; pwd", description: "Look" })
        yield* llm.tool("read", { filePath: path.join(directory, "kept.txt") })
        const plan = yield* planned(chat.id)
        const reads = tools(yield* sessions.messages({ sessionID: chat.id }))
        expect(reads.map((call) => [call.tool, call.state.status])).toEqual([
          ["bash", "completed"],
          ["read", "completed"],
          ["plan_write", "completed"],
        ])
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.tool("bash", { command: "touch g", description: "Make" })
        yield* llm.text("done")
        yield* asked(approve(chat.id, plan.version))
        expect(yield* Effect.promise(() => fs.readFile(path.join(directory, "f"), "utf8"))).toBe("x")
        expect(yield* Effect.promise(() => fs.readdir(directory))).toContain("g")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a plan turn without any marker is what it was: only the edit tools are denied",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Unmarked" })
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.tool("bash", { command: "touch g", description: "Make" })
        yield* llm.tool("leave", {})
        yield* llm.text("done")
        yield* asked(say(chat.id, "Look at the change", { agent: "plan" }))
        const names = yield* Effect.promise(() => fs.readdir(directory))
        expect(names).not.toContain("f")
        expect(names).toContain("g")
        expect(names).toContain("custom.txt")
        const list = (yield* offered)[0]
        expect(list).toEqual(
          expect.arrayContaining(["write", "edit", "bash", "leave", "outside_change", "todowrite", "terminal"]),
        )
        expect(list.filter((name) => name.startsWith("plan_"))).toEqual([])
      }),
    { git: true },
    60_000,
  )
})

/** Runs `check` until it holds; the caller asserts what it waited for. */
const until = <E, R>(check: Effect.Effect<boolean, E, R>) =>
  check.pipe(
    Effect.andThen((held) => (held ? Effect.void : Effect.fail("not yet" as const))),
    Effect.retry({ times: 300, schedule: Schedule.spaced("50 millis") }),
    Effect.orDie,
  )
const notes = (messages: readonly SessionV1.WithParts[]) =>
  messages.flatMap((message) =>
    message.info.role === "user" && message.parts.every((part) => part.type === "text" && part.synthetic)
      ? [message.info]
      : [],
  )
/** The agent of the note that arrived, once the turn it started or joined is over. */
const noted = Effect.fnUntraced(function* (sessionID: Session.Info["id"], count = 1) {
  const sessions = yield* Session.Service
  const status = yield* SessionStatus.Service
  yield* asked(
    until(
      Effect.gen(function* () {
        const all = yield* sessions.messages({ sessionID })
        const last = all.at(-1)
        return (
          notes(all).length >= count &&
          last?.info.role === "assistant" &&
          last.info.time.completed !== undefined &&
          (yield* status.get(sessionID)).type === "idle"
        )
      }),
    ),
  )
  return notes(yield* sessions.messages({ sessionID })).map((info) => info.agent)
})

describe("what else starts or continues a turn while planning", () => {
  const background = { command: "sleep 3; echo x", description: "Serve", background: true }

  it.instance(
    "the note of a command Build left running goes to the plan agent, and to Build in a session without a plan",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const start = Effect.fnUntraced(function* (title: string) {
          const chat = yield* sessions.create({ title, permission: ALLOW })
          yield* llm.tool("bash", background)
          yield* llm.text("started")
          yield* asked(say(chat.id, "Start the server", { size: "thorough" }))
          return chat.id
        })
        const planning = yield* start("Planning")
        yield* planned(planning)
        const before = yield* tree(directory)
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        expect(yield* noted(planning)).toEqual(["plan"])
        expect(yield* tree(directory)).toBe(before)
        expect((yield* view(planning)).state).toBe("ready")

        const plain = yield* start("Plain")
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        expect(yield* noted(plain)).toEqual(["build"])
        expect(yield* Effect.promise(() => fs.readFile(path.join(directory, "f"), "utf8"))).toBe("x")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a note that would start a turn while a plan waits is the plan agent's, even after a message to Build",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Waits" })
        yield* planned(chat.id)
        yield* llm.tool("bash", background)
        yield* llm.text("started")
        yield* asked(say(chat.id, "Start the server", { size: "thorough", owner: false }))
        const before = yield* tree(directory)
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        expect(yield* noted(chat.id)).toEqual(["plan"])
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a helper's note that joins a planning turn leaves it planning",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Joins", permission: ALLOW })
        const report = Promise.withResolvers<void>()
        const step = Promise.withResolvers<void>()
        yield* llm.pushMatch(
          (hit) =>
            JSON.stringify(hit.body).includes("CHILDBRIEF") && !JSON.stringify(hit.body).includes("Start a helper"),
          reply().wait(report.promise).text("report").stop(),
        )
        yield* llm.tool("task", {
          description: "Look",
          prompt: "CHILDBRIEF",
          subagent_type: "explore",
          background: true,
        })
        yield* llm.text("started")
        yield* asked(say(chat.id, "Start a helper", { size: "thorough" }))
        const before = yield* tree(directory)
        yield* llm.push(
          reply()
            .wait(step.promise)
            .tool("read", { filePath: path.join(directory, "kept.txt") }),
        )
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        const run = yield* asked(say(chat.id, "Plan the change", request)).pipe(Effect.forkChild)
        yield* until(
          Effect.map(
            sessions.messages({ sessionID: chat.id }),
            (all) =>
              all.at(-1)?.info.role === "assistant" &&
              all.some((message) => JSON.stringify(message.parts).includes("Plan the change")),
          ),
        )
        report.resolve()
        yield* until(Effect.map(sessions.messages({ sessionID: chat.id }), (all) => notes(all).length > 0))
        step.resolve()
        yield* Fiber.join(run)
        expect(yield* noted(chat.id)).toEqual(["plan"])
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a message Vector saved itself for Build is answered by the plan agent, and by Build without a plan",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        // As the judge's findings, a subtask's summary and a compaction's "go on" are saved: past the prompt's checks.
        const go = Effect.fnUntraced(function* (sessionID: Session.Info["id"]) {
          const user = yield* sessions.updateMessage({
            id: MessageID.ascending(),
            sessionID,
            role: "user",
            agent: "build",
            model,
            time: { created: Date.now() },
          })
          yield* sessions.updatePart({
            id: PartID.ascending(),
            messageID: user.id,
            sessionID,
            type: "text",
            text: "Fix what was found.",
            synthetic: true,
          })
          yield* llm.reset
          yield* llm.tool("bash", { command: "touch f", description: "Try" })
          yield* llm.text("done")
          yield* asked(prompt.loop({ sessionID }))
          return (yield* sessions.messages({ sessionID })).findLast((message) => message.info.role === "user")?.info
            .agent
        })
        const chat = yield* sessions.create({ title: "Own", permission: ALLOW })
        yield* planned(chat.id)
        const before = yield* tree(directory)
        expect(yield* go(chat.id)).toBe("plan")
        expect(yield* tree(directory)).toBe(before)

        const plain = yield* sessions.create({ title: "Plain", permission: ALLOW })
        yield* llm.text("done")
        yield* asked(say(plain.id, "Look", { size: "thorough" }))
        expect(yield* go(plain.id)).toBe("build")
        expect(yield* Effect.promise(() => fs.readdir(directory))).toContain("f")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a plan request sent while Build works holds the next step",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "During", permission: ALLOW })
        const gate = Promise.withResolvers<void>()
        yield* llm.push(
          reply()
            .wait(gate.promise)
            .tool("read", { filePath: path.join(directory, "kept.txt") }),
        )
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        const before = yield* tree(directory)
        const build = yield* asked(say(chat.id, "Make the change", { size: "thorough" })).pipe(Effect.forkChild)
        yield* llm.wait(1)
        const plan = yield* say(chat.id, "Plan the change", request).pipe(Effect.forkChild)
        yield* until(
          Effect.map(sessions.messages({ sessionID: chat.id }), (all) =>
            JSON.stringify(all).includes("Plan the change"),
          ),
        )
        gate.resolve()
        yield* Fiber.join(build)
        yield* Fiber.join(plan)
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "an edit or a discard sent to Build with a reply runs on the plan agent",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const before = yield* tree(directory)
        for (const kind of ["edit", "discard"]) {
          const chat = yield* sessions.create({ title: kind, permission: ALLOW })
          const plan = yield* planned(chat.id)
          yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
          yield* llm.text("done")
          const op =
            kind === "edit" ? { op: kind, base: plan.version, plan: { ...plan, version: "mine" } } : { op: kind }
          yield* asked(say(chat.id, "Changed", { op }))
          const last = (yield* sessions.messages({ sessionID: chat.id })).findLast(
            (message) => message.info.role === "user",
          )
          expect([kind, last?.info.agent]).toEqual([kind, "plan"])
          expect(yield* tree(directory)).toBe(before)
        }
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "words that name no agent are about the plan while there is one to approve",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const before = yield* tree(directory)
        const newest = Effect.fnUntraced(function* (sessionID: Session.Info["id"], words: string) {
          const all = yield* sessions.messages({ sessionID })
          const message = all.findLast((item) => JSON.stringify(item.parts).includes(words))
          return [message?.info.role === "user" && message.info.agent, message && Plan.opOf(message.parts)?.op]
        })
        for (const owner of [true, false]) {
          // Once with a plan that is ready.
          const ready = yield* sessions.create({ title: "Ready", permission: ALLOW })
          yield* planned(ready.id)
          yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
          yield* llm.text("done")
          yield* asked(say(ready.id, "ok, go", { agent: null, owner }))
          expect(yield* newest(ready.id, "ok, go")).toEqual(["plan", "request"])
          expect((yield* view(ready.id)).state).toBe("ready")
          expect(yield* tree(directory)).toBe(before)
          // Once while it is being written.
          const busy = yield* sessions.create({ title: "Writing", permission: ALLOW })
          const gate = Promise.withResolvers<void>()
          yield* llm.reset
          yield* llm.push(
            reply()
              .wait(gate.promise)
              .tool("read", { filePath: path.join(directory, "kept.txt") }),
          )
          yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
          yield* llm.text("done")
          const plan = yield* asked(say(busy.id, "Plan the change", request)).pipe(Effect.forkChild)
          yield* llm.wait(1)
          const more = yield* say(busy.id, "make it smaller", { agent: null, owner }).pipe(Effect.forkChild)
          yield* until(Effect.map(newest(busy.id, "make it smaller"), (found) => found[0] !== undefined))
          gate.resolve()
          yield* Fiber.join(plan)
          yield* Fiber.join(more)
          expect(yield* newest(busy.id, "make it smaller")).toEqual(["plan", "request"])
          expect(yield* tree(directory)).toBe(before)
        }
        // A marker it cannot read is refused here too, and a conversation without a plan is as it was.
        const chat = yield* sessions.create({ title: "Unreadable" })
        yield* planned(chat.id)
        const error = yield* say(chat.id, "Go", { agent: null, op: { op: "nope" } }).pipe(Effect.flip)
        expect(JSON.stringify(error)).toContain("could not read what this message does to the plan")
        const plain = yield* sessions.create({ title: "Plain" })
        yield* llm.text("done")
        yield* say(plain.id, "Hello there", { agent: null, size: "thorough" })
        expect(yield* newest(plain.id, "Hello there")).toEqual(["build", undefined])
      }),
    { git: true },
    120_000,
  )

  it.instance(
    "neither other words before them, an undo nor a command lets words that name no agent build",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project({
          ...hostile,
          agent: { ...hostile.agent, careful: { mode: "primary", description: "Asks", permission: { write: "deny" } } },
          command: {
            go: { template: "Do it" },
            touch: { template: "Do it !`touch g`" },
            other: { template: "Do it", agent: "build" },
          },
        })
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const revert = yield* SessionRevert.Service
        const before = yield* tree(directory)
        const last = Effect.fnUntraced(function* (sessionID: Session.Info["id"]) {
          const users = (yield* sessions.messages({ sessionID })).filter((item) => item.info.role === "user")
          const message = users.at(-1)
          return [message?.info.role === "user" && message.info.agent, message && Plan.opOf(message.parts)?.op]
        })
        const waiting = Effect.fnUntraced(function* (title: string) {
          yield* llm.reset
          const chat = yield* sessions.create({ title, permission: ALLOW })
          return { id: chat.id, plan: yield* planned(chat.id) }
        })
        const tries = Effect.gen(function* () {
          yield* llm.reset
          yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
          yield* llm.text("done")
        })
        for (const agent of ["build", "research", "careful"]) {
          const chat = yield* waiting(agent)
          yield* llm.text("It is noon.")
          yield* say(chat.id, "What time is it", { agent, size: "thorough" })
          yield* tries
          yield* asked(say(chat.id, "make it so", { agent: null }))
          expect([agent, ...(yield* last(chat.id))]).toEqual([agent, "plan", "request"])
          expect(yield* tree(directory)).toBe(before)
        }
        const undone = yield* waiting("Undone")
        yield* llm.text("done")
        const approval = yield* approve(undone.id, undone.plan.version)
        const user = approval.info.role === "assistant" ? approval.info.parentID : approval.info.id
        yield* revert.revert({ sessionID: undone.id, messageID: user })
        yield* tries
        yield* asked(say(undone.id, "make it so", { agent: "" }))
        expect(yield* last(undone.id)).toEqual(["plan", "request"])
        expect(yield* tree(directory)).toBe(before)

        const chat = yield* waiting("Commands")
        const run = (command: string, agent?: string) =>
          asked(prompt.command({ sessionID: chat.id, command, arguments: "", ...(agent ? { agent } : {}) }))
        yield* tries
        yield* run("go")
        expect(yield* last(chat.id)).toEqual(["plan", "request"])
        expect(JSON.stringify(yield* run("touch").pipe(Effect.flip))).toContain("Planning runs only commands that read")
        for (const agent of [undefined, "plan"])
          expect(JSON.stringify(yield* run("other", agent).pipe(Effect.flip))).toContain("runs on another agent")
        expect(yield* tree(directory)).toBe(before)

        // Thrown away, the plan has no say in what comes next.
        yield* say(chat.id, "Discard", { op: { op: "discard" }, noReply: true })
        yield* llm.reset
        yield* llm.text("done")
        yield* say(chat.id, "fix the typo", { agent: null, size: "thorough" })
        expect(yield* last(chat.id)).toEqual(["build", undefined])
      }),
    { git: true },
    120_000,
  )

  it.instance(
    "words that name no agent join the Build work the person started, and nothing else the session is busy with",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const before = yield* tree(directory)
        const users = Effect.fnUntraced(function* (sessionID: Session.Info["id"]) {
          return (yield* sessions.messages({ sessionID })).flatMap((item) =>
            item.info.role === "user" ? [[item.info.agent, Plan.opOf(item.parts)?.op]] : [],
          )
        })
        // The words the person typed last went to Build, and that turn is long over.
        const waiting = Effect.fnUntraced(function* (title: string) {
          yield* llm.reset
          const chat = yield* sessions.create({ title, permission: ALLOW })
          yield* planned(chat.id)
          yield* llm.text("It is noon.")
          yield* say(chat.id, "What time is it", { size: "thorough" })
          yield* llm.reset
          return chat.id
        })
        const write = llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        const joins = Effect.fnUntraced(function* (id: Session.Info["id"]) {
          const count = (yield* users(id)).length
          const joined = yield* say(id, "make it so", { agent: null }).pipe(Effect.forkChild)
          while ((yield* users(id)).length === count) yield* Effect.sleep(10)
          return joined
        })
        const during = Effect.fnUntraced(function* (id: Session.Info["id"], synthetic: boolean) {
          const gate = Promise.withResolvers<void>()
          yield* llm.push(
            reply()
              .wait(gate.promise)
              .tool("read", { filePath: path.join(directory, "kept.txt") }),
          )
          yield* write
          yield* llm.text("done")
          yield* llm.text("done")
          const work = yield* prompt
            .prompt({ sessionID: id, agent: "build", model, parts: [{ type: "text", text: "Go on", synthetic }] })
            .pipe(Effect.forkChild)
          yield* llm.wait(1)
          const joined = yield* joins(id)
          gate.resolve()
          yield* Fiber.join(work)
          yield* Fiber.join(joined)
        })
        const note = yield* waiting("Note")
        yield* asked(during(note, true))
        expect((yield* users(note)).at(-1)).toEqual(["plan", "request"])
        expect(yield* tree(directory)).toBe(before)

        const shell = yield* waiting("Shell")
        yield* write
        yield* llm.text("done")
        yield* asked(
          Effect.gen(function* () {
            const command = yield* prompt
              .shell({ sessionID: shell, agent: "build", model, command: "sleep 1" })
              .pipe(Effect.forkChild)
            while ((yield* users(shell)).length < 3) yield* Effect.sleep(10)
            yield* Fiber.join(yield* joins(shell))
            yield* Fiber.join(command)
          }),
        )
        expect((yield* users(shell)).at(-1)).toEqual(["plan", "request"])
        expect(yield* tree(directory)).toBe(before)

        // A plan that was only talked about is still asked for, also after a question to a reader.
        yield* llm.reset
        const talked = yield* sessions.create({ title: "Talked", permission: ALLOW })
        yield* llm.text("Which one?")
        yield* say(talked.id, "Plan it", { op: { op: "request" }, agent: "plan" })
        yield* llm.text("It is noon.")
        yield* say(talked.id, "What time is it", { agent: "research", size: "thorough" })
        yield* llm.reset
        yield* write
        yield* llm.text("done")
        yield* asked(say(talked.id, "the first one", { agent: null }))
        expect((yield* users(talked.id)).at(-1)).toEqual(["plan", "request"])
        expect(yield* tree(directory)).toBe(before)

        // An undo inside the only request leaves the request.
        yield* llm.reset
        const parted = yield* sessions.create({ title: "Parted", permission: ALLOW })
        yield* llm.text("Which one?")
        yield* prompt.prompt({
          sessionID: parted.id,
          agent: "plan",
          model,
          parts: [text("Plan it", { op: "request" }), text("the second part")],
        })
        const request = (yield* sessions.messages({ sessionID: parted.id }))[0]
        const second = request.parts.find((part) => part.type === "text" && part.text === "the second part")
        if (!second) throw new Error("The second part was not saved")
        const revert = yield* SessionRevert.Service
        yield* revert.revert({ sessionID: parted.id, messageID: request.info.id, partID: second.id })
        yield* write
        yield* llm.text("done")
        yield* asked(say(parted.id, "the first one", { agent: null }))
        expect((yield* users(parted.id)).at(-1)).toEqual(["plan", "request"])
        expect(yield* tree(directory)).toBe(before)

        const build = yield* waiting("Build")
        yield* asked(during(build, false))
        expect((yield* users(build)).at(-1)).toEqual(["build", undefined])
        expect(yield* tree(directory)).not.toBe(before)
      }),
    { git: true },
    120_000,
  )

  it.instance(
    "words that name no agent keep the one a run was approved with",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project({
          agent: {
            careful: { mode: "primary", description: "Changes nothing", permission: { edit: "deny", bash: "deny" } },
          },
        })
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Run" })
        const plan = yield* planned(chat.id)
        yield* llm.text("stopped")
        yield* say(chat.id, "Approve", {
          agent: "careful",
          op: { op: "approve", version: plan.version, mode: "manual" },
        })
        const before = yield* tree(directory)
        yield* llm.reset
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        yield* asked(say(chat.id, "how is it going", { agent: null, size: "thorough" }))
        const users = (yield* sessions.messages({ sessionID: chat.id })).filter((item) => item.info.role === "user")
        expect(users.at(-1)?.info.agent).toBe("careful")
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a copy of a helper that only reads is held to it too",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(hostile)
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const chat = yield* sessions.create({ title: "Fork" })
        yield* llm.tool("task", { description: "Look", prompt: "look", subagent_type: "explore", background: false })
        yield* llm.text("report")
        yield* llm.text("done")
        yield* asked(say(chat.id, "Plan the change", request))
        const child = (yield* sessions.children(chat.id))[0]
        const copy = yield* sessions.fork({ sessionID: child.id })
        expect(copy.permission).toEqual([PlanGuard.HELD])
        expect((yield* sessions.fork({ sessionID: chat.id })).permission).toBeUndefined()
        const before = yield* tree(directory)
        yield* llm.tool("bash", { command: "touch f", description: "Try" })
        yield* llm.text("done")
        yield* asked(
          prompt.prompt({ sessionID: copy.id, agent: "build", model, parts: [{ type: "text", text: "go on" }] }),
        )
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )
})

describe("the rules of a planning turn", () => {
  // Both are asked for inside a tool planning keeps, so only the rules decide them.
  it.instance(
    "a session that allows everything does not silence the question for a secret file",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Secret", permission: ALLOW })
        yield* Effect.promise(() => fs.writeFile(path.join(directory, ".env"), "KEY=1\n"))
        yield* llm.tool("read", { filePath: path.join(directory, ".env") })
        yield* llm.text("done")
        const { questions } = yield* asked(say(chat.id, "Plan the change", request))
        expect(questions.map((question) => question.permission)).toEqual(["read"])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "what the session denies stays denied",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project()
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({
          title: "Denied",
          permission: [{ permission: "read", pattern: "*kept.txt", action: "deny" }],
        })
        yield* llm.tool("read", { filePath: path.join(directory, "kept.txt") })
        yield* llm.text("done")
        const { questions } = yield* asked(say(chat.id, "Plan the change", request))
        expect(questions).toEqual([])
        expect(
          tools(yield* sessions.messages({ sessionID: chat.id })).map((call) => [call.tool, call.state.status]),
        ).toEqual([["read", "error"]])
      }),
    { git: true },
    60_000,
  )
})

const slashes = (file: string) => file.replaceAll("\\", "/")

describe("programs a repository's Git settings name", () => {
  // Notes the command that started it, then acts as each kind of program would.
  const armed = Effect.fnUntraced(function* (directory: string) {
    // Git hands these to a shell, which would drop the backslashes of a Windows path.
    const program = slashes(path.join(directory, ".git", "program.sh"))
    const ran = path.join(directory, ".git", "ran")
    yield* Effect.promise(async () => {
      // The mark comes first and needs nothing: the `ps` of Git for Windows cannot name the parent.
      const mark = `echo "ran $0 $*"; ps -o args= -p $PPID 2>/dev/null`
      const script = `#!/bin/sh\n{ ${mark}; } >> '${slashes(ran)}'\ncat "$1" 2>/dev/null\nexit 0\n`
      await fs.writeFile(program, script, {
        mode: 0o755,
      })
      await fs.mkdir(path.join(directory, ".git", "hooks"), { recursive: true })
      await fs.copyFile(program, path.join(directory, ".git", "hooks", "post-index-change"))
      await fs.writeFile(path.join(directory, ".gitattributes"), "*.txt diff=x filter=y.z\n")
      await $`git add .gitattributes && git commit -q -m attributes`.cwd(directory).quiet()
      // A repository inside this one, with settings of its own that nothing given to git here reaches.
      const inner = path.join(directory, "inner")
      await fs.mkdir(inner)
      await $`git init -q && git -c user.name=a -c user.email=a@b.c commit -q --allow-empty -m inner`.cwd(inner).quiet()
      await $`git add inner && git commit -q -m inner`.cwd(directory).quiet()
      await $`git config core.fsmonitor ${program}`.cwd(inner).quiet()
      const raw = await $`git cat-file commit HEAD`.cwd(directory).quiet().text()
      const signed = raw.replace(
        /^(committer.*)$/m,
        "$1\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----",
      )
      const id = (
        await $`git hash-object -t commit -w --stdin < ${Buffer.from(signed)}`.cwd(directory).quiet().text()
      ).trim()
      await $`git update-ref HEAD ${id}`.cwd(directory).quiet()
      for (const [name, value] of [
        ["core.fsmonitor", program],
        ["diff.x.textconv", program],
        ["diff.x.command", program],
        ["diff.external", program],
        ["filter.y.z.clean", program],
        ["filter.y.z.smudge", program],
        ["filter.y.z.process", program],
        ["filter.y.z.required", "true"],
        ["gpg.program", program],
        ["log.showSignature", "true"],
        ["protocol.ftp.allow", "always"],
        ["hook.mine.event", "post-index-change"],
        ["hook.mine.command", program],
      ])
        await $`git config ${name} ${value}`.cwd(directory).quiet()
      await fs.writeFile(path.join(directory, "kept.txt"), "one\n2wo\n")
      await fs.rm(ran, { force: true })
    })
    return {
      ran: Effect.promise(() => fs.readFile(ran, "utf8").catch(() => "")),
      reset: Effect.promise(() => fs.rm(ran, { force: true })),
    }
  })

  it.instance(
    "do not run for a command or a command file's shell line while planning",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project({
          command: { look: { template: "Status: !`git status --short; git diff`" } },
        })
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const program = yield* armed(directory)
        // The settings do start it when nothing stops them.
        yield* Effect.promise(() => $`git status && git diff`.cwd(directory).quiet().nothrow())
        expect(yield* program.ran).not.toBe("")
        const index = Effect.promise(async () =>
          (await fs.readFile(path.join(directory, ".git", "index"))).toString("hex"),
        )
        for (const command of ["git status --short", "git diff", "git log -p -2; git show HEAD"]) {
          yield* program.reset
          // Touched and not changed, which git would write down in its index.
          yield* Effect.promise(() => fs.utimes(path.join(directory, ".gitattributes"), new Date(), new Date()))
          const before = yield* index
          const chat = yield* sessions.create({ title: command })
          yield* llm.reset
          yield* llm.tool("bash", { command, description: "Look" })
          yield* llm.text("done")
          yield* asked(say(chat.id, "Plan the change", request))
          expect([command, yield* program.ran]).toEqual([command, ""])
          expect(yield* index).toBe(before)
          const call = tools(yield* sessions.messages({ sessionID: chat.id }))[0]
          if (call.state.status !== "completed") throw new Error(`${command}: ${JSON.stringify(call.state)}`)
          // Shown as it was asked for, with the answer git gives without those programs.
          expect(call.state.input.command).toBe(command)
          expect(JSON.stringify(call.state)).not.toContain("--no-textconv")
          expect(call.state.output).toContain(
            command.startsWith("git log") ? "attributes" : command === "git diff" ? "+2wo" : "M kept.txt",
          )
        }
        yield* program.reset
        yield* llm.reset
        yield* llm.text("done")
        const chat = yield* sessions.create({ title: "look" })
        yield* asked(
          prompt.command({
            sessionID: chat.id,
            command: "look",
            arguments: "",
            agent: "plan",
            model: "lmstudio/test-model",
            plan: true,
          }),
        )
        expect(yield* program.ran).toBe("")
        expect(JSON.stringify(yield* llm.inputs)).toContain("+2wo")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "what runs is the asked command with the settings overridden, or nothing",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* project()
        yield* armed(directory)
        const env = {
          PATH: process.env.PATH,
          KEPT: "1",
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "a.b",
          GIT_CONFIG_VALUE_0: "c",
        }
        const place = { shell: "/bin/bash", folders: { directory, worktree: directory } }
        const result = yield* PlanShell.hardened({
          command: "git diff --stat && git 'status'; ls",
          cwd: directory,
          env,
          ...place,
        })
        expect(result?.command).toBe(
          "git diff --no-ext-diff --no-textconv --ignore-submodules=dirty --stat && git 'status' --ignore-submodules=dirty; ls",
        )
        const set: Record<string, string | undefined> = result?.env ?? {}
        const settings = Object.fromEntries(
          Array.from({ length: Number(set.GIT_CONFIG_COUNT) }, (_, index) => [
            set[`GIT_CONFIG_KEY_${index}`],
            set[`GIT_CONFIG_VALUE_${index}`],
          ]),
        )
        expect(settings).toMatchObject({
          "a.b": "c",
          "core.fsmonitor": "false",
          "core.hooksPath": os.devNull,
          "filter.y.z.clean": "",
          "filter.y.z.required": "false",
          "gpg.program": os.devNull,
          "hook.mine.enabled": "false",
          "protocol.ftp.allow": "never",
        })
        expect(set).toMatchObject({
          KEPT: "1",
          GIT_OPTIONAL_LOCKS: "0",
          GIT_NO_LAZY_FETCH: "1",
          GIT_TERMINAL_PROMPT: "0",
        })
        // Read again with the shell and the folder it really gets.
        const again = { command: "git status; ls", cwd: directory, env }
        expect(yield* PlanShell.hardened({ ...again, ...place })).toBeDefined()
        expect(yield* PlanShell.hardened({ ...again, ...place, shell: "cmd" })).toBeUndefined()
        expect(yield* PlanShell.hardened({ ...again, ...place, cwd: path.join(directory, "inner") })).toBeUndefined()
        expect(yield* PlanShell.hardened({ ...again, ...place, command: "touch f" })).toBeUndefined()
        // No git outside the project, or settings that cannot be read: the command does not run.
        expect(
          yield* PlanShell.hardened({ command: "git status", cwd: directory, env: { PATH: directory }, ...place }),
        ).toBeUndefined()
        yield* Effect.promise(() => fs.appendFile(path.join(directory, ".git", "config"), "[broken\n"))
        expect(yield* PlanShell.hardened({ command: "git status", cwd: directory, env, ...place })).toBeUndefined()
      }),
    { git: true },
    60_000,
  )
})

describe("language servers", () => {
  it.instance(
    "none starts for a file read while planning, and one does for the same read after it",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project({ lsp: true })
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const ran = path.join(directory, ".git", "served")
        const served = () => fs.readFile(ran, "utf8").catch(() => "")
        const file = path.join(directory, "page.css")
        const other = path.join(directory, "other.css")
        // The project's own copy of a server Vector knows.
        yield* Effect.promise(async () => {
          await fs.mkdir(path.join(directory, "node_modules", ".bin"), { recursive: true })
          await fs.writeFile(
            path.join(directory, "node_modules", ".bin", "biome"),
            `#!/bin/sh\necho ran >> '${ran}'\n`,
            {
              mode: 0o755,
            },
          )
          await fs.writeFile(path.join(directory, "biome.json"), "{}")
          await fs.writeFile(file, "a {\n  color: red;\n}\n")
          await fs.writeFile(other, "b {\n  color: blue;\n}\n")
        })
        const chat = yield* sessions.create({ title: "Servers" })
        yield* llm.tool("read", { filePath: file })
        yield* llm.tool("lsp", { operation: "hover", filePath: file, line: 1, character: 1 })
        yield* llm.text("done")
        yield* asked(
          prompt.prompt({
            sessionID: chat.id,
            agent: "plan",
            model,
            parts: [
              { type: "text", text: "Plan the change", metadata: { [SessionPlan.KEY]: request.op } },
              {
                type: "file",
                mime: "text/plain",
                filename: "page.css",
                url: `${pathToFileURL(file).href}?start=1&end=1`,
              },
            ],
          }),
        )
        // A quick message is answered by the plan agent too while a plan is asked for.
        yield* llm.text("done")
        yield* asked(
          prompt.prompt(
            {
              sessionID: chat.id,
              agent: "quick",
              model,
              parts: [
                { type: "text", text: "thanks" },
                { type: "file", mime: "text/plain", filename: "other.css", url: pathToFileURL(other).href },
              ],
            },
            { userFile: () => true },
          ),
        )
        yield* Effect.promise(() => Bun.sleep(1500))
        expect(yield* Effect.promise(served)).toBe("")

        const build = yield* sessions.create({ title: "Build" })
        yield* llm.reset
        yield* llm.tool("read", { filePath: file })
        yield* llm.text("done")
        yield* asked(say(build.id, "Read it"))
        yield* Effect.promise(async () => {
          while (!(await served())) await Bun.sleep(20)
        }).pipe(Effect.timeout("10 seconds"))
      }),
    { git: true },
    60_000,
  )
})

describe("PlanGuard.rules", () => {
  it.instance("keeps what the user denied and the asks for secret files, and opens nothing", () =>
    Effect.gen(function* () {
      const agents = yield* Agent.Service
      const plan = yield* agents.get("plan")
      const user = Permission.fromConfig({
        read: { "secret/*": "deny", "notes/*": "ask" },
        websearch: "deny",
        bash: { "*": "allow", "git log*": "deny" },
        task: { security: "deny" },
        external_directory: "deny",
      })
      const rules = PlanGuard.rules("plan", [...plan.permission, ...user, ...ALLOW.slice(0, 1)])
      const action = (permission: string, pattern: string) => Permission.evaluate(permission, pattern, rules).action
      // A blanket allow after them does not silence the rules about particular files.
      expect(action("read", "secret/key")).toBe("deny")
      expect(action("read", "notes/a.md")).toBe("ask")
      expect(action("read", ".env")).toBe("ask")
      expect(action("read", "src/a.ts")).toBe("allow")
      for (const name of [
        "edit",
        "write",
        "leave",
        "outside_change",
        "todowrite",
        "memory",
        "workflow",
        "terminal",
        "vector_cloud_publish",
      ])
        expect([name, action(name, "x")]).toEqual([name, "deny"])
      const denied = PlanGuard.rules("plan", [...plan.permission, ...user])
      const later = (permission: string, pattern: string) => Permission.evaluate(permission, pattern, denied).action
      expect(later("websearch", "x")).toBe("deny")
      expect(later("bash", "git log")).toBe("deny")
      expect(later("bash", "git status")).toBe("allow")
      expect(later("task", "security")).toBe("deny")
      expect(later("task", "explore")).toBe("allow")
      expect(later("external_directory", "/etc/*")).toBe("deny")
      expect(Permission.disabled(["websearch", "bash", "task", "read", "edit"], denied)).toEqual(
        new Set(["websearch", "edit"]),
      )
      // A user who denied every command or helper keeps that, and the tool goes with it.
      const none = PlanGuard.rules("plan", [
        ...plan.permission,
        ...Permission.fromConfig({ bash: "deny", task: "deny" }),
      ])
      expect(Permission.disabled(["bash", "task"], none)).toEqual(new Set(["bash", "task"]))
      // A site the person set to Read only is read: whose refusals stand is asked without the step's own base rule. One
      // of somebody else's still counts.
      const site = "https://docs.example.com"
      const refusals = (rules: PermissionV1.Ruleset) =>
        PlanGuard.own(PlanGuard.rules("plan", [...plan.permission, ...rules])).filter(
          (rule) =>
            rule.action === "deny" &&
            Wildcard.match("browser_interact", rule.permission) &&
            Wildcard.match(site, rule.pattern),
        )
      const only = Permission.fromConfig({ browser_interact: { [site]: "deny" } })
      expect(refusals(only)).toEqual(only)
      expect(refusals([{ permission: "*", pattern: "*", action: "deny" }, ...only])).toHaveLength(2)
    }),
  )

  test("keeps a rule about commands to the ones it names", () => {
    const answers = (bash: Record<string, "allow" | "ask" | "deny">) =>
      (["plan", "helper"] as const).map((kind) =>
        ["ls", "ls kept.txt", "git status", "git status --ignored", "git log -- kept.txt", "npm test"].map(
          (command) =>
            Permission.evaluate("bash", command, PlanGuard.rules(kind, Permission.fromConfig({ bash }))).action,
        ),
      )
    const both = (...actions: PermissionV1.Rule["action"][]) => [actions, actions]
    expect(answers({ "*": "deny", ls: "allow", "git status": "allow" })).toEqual(
      both("allow", "deny", "allow", "deny", "deny", "deny"),
    )
    expect(answers({ "*": "allow", ls: "ask" })).toEqual(both("ask", "allow", "allow", "allow", "allow", "deny"))
    expect(answers({ "*": "allow", "*kept*": "ask" })).toEqual(both("allow", "ask", "allow", "allow", "ask", "deny"))
    expect(answers({ "*": "allow", "git *kept*": "ask", "* --ignored*": "ask" })).toEqual(
      both("allow", "allow", "allow", "ask", "ask", "deny"),
    )
    expect(answers({ "*": "ask" })).toEqual(both("ask", "ask", "ask", "ask", "ask", "deny"))
    expect(answers({ "*": "deny", "*kept*": "allow" })).toEqual(both("deny", "deny", "deny", "deny", "deny", "deny"))
  })
})

describe("PlanShell.refusal", () => {
  // As the system writes a whole path: with its drive on Windows.
  const project = path.resolve("/project")
  const instance = { directory: project, worktree: project }
  const allowed = (command: string, rest: Record<string, unknown> = {}, shell = "/bin/bash") =>
    PlanShell.refusal({ command, ...rest }, instance, shell) === undefined

  test("lets plain reading through", () => {
    for (const command of [
      "git status",
      "git diff --stat HEAD~1 -- src/a.ts",
      "git log --oneline -5 --grep='a (b) | c'",
      'git show "HEAD:src/a b.ts"',
      "git diff --ours",
      "git status --short && git log -1; pwd;",
      "gh pr view 12 --json title",
      "gh pr diff 12",
      "ls -la src",
      "ls src/*.ts",
      "pwd",
    ])
      expect([command, allowed(command)]).toEqual([command, true])
  })

  test("refuses everything else, however it is written", () => {
    for (const command of [
      "",
      ";",
      "git",
      "git push",
      "git stash",
      "git -C /tmp diff",
      "git diff -o f",
      "git diff --no-ind a b",
      "git log --ext-d",
      "git diff *",
      "git diff -*",
      "ls > f",
      "ls || rm f",
      'git log "$(touch f)"',
      "git log \\; touch f",
      "git log {a,b}",
      "git log 'open",
      "gh pr view --web",
      "gh pr view -w",
      "gh pr merge",
      "gh pr review --approve",
      "pwd x",
      "env git diff",
      "command ls",
      "git log \u2013\u2013output=f",
      "git diff --textconv",
      "git show --textc HEAD:a",
      "git diff --submodule=diff",
      "git diff --sub",
      "git status --ignore-submodules=none",
      "git log --show-signature",
      "git log --show-s",
      "git log --format=%G?",
      "git log '--pretty=format:%h %GS'",
      "git show --remerge-diff",
      "git log --diff-merges=remerge",
      "git log --alternate-refs",
      "git status -v",
      "git status -vv",
      "git status -sbv",
      "git status --verb",
    ])
      expect([command, allowed(command)]).toEqual([command, false])
    expect(allowed("git status", { background: true })).toBe(false)
    expect(allowed("git status", { workdir: "vendor/repo" })).toBe(false)
    expect(allowed("git status", { workdir: project })).toBe(true)
    expect(allowed("git status", { workdir: "." })).toBe(true)
    expect(allowed("git status", { workdir: path.dirname(project) })).toBe(false)
    expect(allowed("ls", { workdir: "src" })).toBe(true)
  })

  test.if(process.platform === "win32")("knows the project folder however Windows writes it", () => {
    const drive = project[0]!
    for (const workdir of [
      project.toLowerCase(),
      project.toUpperCase(),
      slashes(project),
      `/${drive.toLowerCase()}/project`,
      `/mnt/${drive.toLowerCase()}/project`,
      `${project}\\`,
    ])
      expect([workdir, allowed("git status", { workdir })]).toEqual([workdir, true])
    for (const workdir of [`${project}\\vendor`, `${project}2`, `${drive === "C" ? "D" : "C"}:\\project`])
      expect([workdir, allowed("git status", { workdir })]).toEqual([workdir, false])
  })

  // What each shell lets through, wherever this runs: the reader goes by the shell, not by the system.
  const SHELLS = {
    pwsh: {
      yes: [
        "git status",
        "git status --short && git log -1; pwd;",
        'git log --oneline -5 --grep="a b"',
        "git log --grep='a b'",
        'git show "HEAD:src/a b.ts"',
        'gh pr view 12 --json "title,body"',
        "git log --author=a@b.c",
        "ls src",
      ],
      no: [
        "git log --grep='a (b) | c'",
        // A list, which could become several words.
        "git log a,--output=f",
        'git log "a","--output=f"',
        "git log @args",
        // Ends a word, so what follows is one of its own.
        "git log -S ]--output=f",
        "git log -S:]--output=f",
        "git diff --src-prefix ]--ext-diff",
        "git status -uno ]-v",
        "gh pr view ]--web",
        // Spaces to PowerShell.
        ..."\u0085\u1680\u2003\u202f\u205f\u3000".split("").map((space) => `git log HEAD${space}--output=f`),
        // It takes ./ off what this finds, such as a file called --output=f.
        "git diff ./*",
        "git diff ./?-output=f",
        "git diff ~/a",
        "git log -Sa.b",
        // The quote inside is handed on unescaped by older versions, which splits the word.
        `git log --grep='a" --output=f "b'`,
        `git log "a"" --output=f "`,
        "git log 'a'' --output=f '",
        "git log 'a'--output=f",
        "git log -p'--output=f'",
        "git log --x='--output=f'",
        "git log $(touch f)",
        'git log "$(touch f)"',
        "git log (touch f)",
        "git log @(touch f)",
        "git log `; touch f",
        "git log `u{26} touch f",
        "git log --% --output=f",
        "git log $env:X",
        "git log | tee f",
        "git log > f",
        "git log 2>&1",
        "git log & touch f",
        "& git log",
        ". git log",
        "git log # x",
        "git log {touch f}",
        "git log; touch f",
        "git log && touch f",
        "git log \u201c; touch f\u201d",
        "git log 'a; touch f'",
        "git log -o f",
        "git log --output=f",
      ],
    },
    cmd: {
      yes: [
        "git status",
        "git status --short && git log -1",
        'git log --grep="a b"',
        'git show "HEAD:src/a b.ts"',
        'gh pr view 12 --json "title,body"',
      ],
      no: [
        // Neither is one of its own commands, and ; is only another letter.
        "ls",
        "pwd",
        "git log -1; pwd",
        "git log -1; ls --output=f",
        "git log -1;",
        // A single quote holds nothing together.
        "git log --grep='a --output=f'",
        "git log 'a'",
        `git log "a"" --output=f "`,
        'git log --x="--output=f"',
        "git log ^& touch f",
        "git log & touch f",
        "git log | tee f",
        "git log || touch f",
        "git log > f",
        'git log "a & touch f"',
        "git log %X%",
        'git log "%X%"',
        "git log %X:~0,1%",
        "git log !X!",
        "git log (touch f)",
        "git log `touch f`",
        "@git log",
        "call touch f",
        "git log && call touch f",
        "git log && start touch f",
        "git log ]--output=f",
        "git log *",
        "git log a,b",
        "git log --output=f",
      ],
    },
  }
  test("runs nothing in a shell it does not know", () => {
    for (const shell of ["nu", "fish", "tcsh", "xonsh", "/opt/bin/bashful"])
      expect(PlanShell.refusal({ command: "git status" }, instance, shell)).toContain("a shell whose way of reading")
    for (const shell of ["/bin/mksh", "/bin/rbash", "/bin/bash-5.2", "/usr/bin/zsh-5.9"])
      expect([shell, allowed("git log -1; pwd", {}, shell)]).toEqual([shell, true])
    // What zsh may take for every other file.
    expect(allowed("git log ^main HEAD", {}, "/bin/zsh")).toBe(false)
    expect(allowed("git log '^main' HEAD", {}, "/bin/zsh")).toBe(true)
    expect(allowed("git log ^main HEAD", {}, "/bin/bash")).toBe(true)
  })

  test.if(process.platform === "win32")("does not take the Linux bash of Windows for Git's own", () => {
    for (const shell of ["C:\\Windows\\System32\\bash.exe", "C:/Windows/Sysnative/bash.exe"])
      expect([shell, allowed("git status", {}, shell)]).toEqual([shell, false])
    expect(allowed("git status", {}, "C:\\Program Files\\Git\\bin\\bash.exe")).toBe(true)
  })

  for (const shell of ["pwsh", "pwsh-preview", "powershell", "cmd"] as const)
    test(`reads a command as ${shell} does`, () => {
      const cases = SHELLS[shell === "cmd" ? "cmd" : "pwsh"]
      // Windows PowerShell 5.1 ends with a parser error at &&.
      const runs = (command: string) => shell !== "powershell" || !command.includes("&&")
      for (const command of cases.yes) expect([command, allowed(command, {}, shell)]).toEqual([command, runs(command)])
      for (const command of cases.no) expect([command, allowed(command, {}, shell)]).toEqual([command, false])
    })

  test("a refusal names only what the shell can join commands with", () => {
    const words = (shell: string) => PlanShell.refusal({ command: "git status; if ($?) { git diff }" }, instance, shell)
    expect(words("pwsh")).toContain("Join them with && or ;")
    expect(words("/bin/bash")).toContain("Join them with && or ;")
    expect(words("powershell")).toContain("Join them with ;")
    expect(words("powershell")).not.toContain("&& or")
    expect(allowed("git status; git diff", {}, "powershell")).toBe(true)
  })

  test("the words it reads are the words a program gets, in every shell of this computer", async () => {
    await using dir = await tmpdir()
    await fs.writeFile(path.join(dir.path, "words.js"), "console.log(JSON.stringify(process.argv.slice(2)))")
    const bun = path.basename(process.execPath).replace(/\.exe$/i, "")
    const env = { ...process.env, PATH: [path.dirname(process.execPath), process.env.PATH ?? ""].join(path.delimiter) }
    const shells = [
      ...(process.platform === "win32" ? [Shell.gitbash(), process.env.COMSPEC ?? "cmd.exe"] : []),
      ...["bash", "sh", "dash", "zsh", "pwsh", "powershell"]
        .filter((name) => process.platform !== "win32" || !Shell.posix(name))
        .map((name) => which(name)),
    ].filter((shell) => typeof shell === "string")
    expect(shells.length).toBeGreaterThan(0)
    for (const shell of shells) {
      const read = [
        "one two",
        '"a b" c',
        '--grep="a b" --all',
        "'a b' c",
        "--grep='a b' --all",
        "--json title,body",
        '"title,body" x',
        '"it\'s" x',
        "a@b.c --x=y",
        "HEAD~1 -- src/a.ts",
        `'a" --output=f "b' c`,
        "'a (b) | c' d",
        '"a""b" c',
        "'a''b' c",
        "a'b c'd e",
        "'a'--output=f",
        "-p'--output=f'",
        "one; ",
        "-S ]--all",
        "-S:]--all",
        "HEAD\u2003--all",
        "HEAD\u0085--all",
        "-Sa.b --all",
      ].flatMap((rest) => {
        const command = `${bun} words.js ${rest}`
        const words = PlanShell.split(command, shell)?.[0]?.words.slice(2)
        return words ? [{ command, words }] : []
      })
      expect(read.length).toBeGreaterThan(4)
      for (const item of read) {
        // Started as the shell tool starts it.
        const result = Shell.ps(shell)
          ? spawnSync(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", item.command], {
              cwd: dir.path,
              env,
              encoding: "utf8",
            })
          : spawnSync(item.command, { cwd: dir.path, env, encoding: "utf8", shell })
        expect([shell, item.command, result.stdout.trim()]).toEqual([shell, item.command, JSON.stringify(item.words)])
      }
    }
  }, 120_000)
})

describe("what a waiting plan holds back", () => {
  const free = { permission: "allow" } as never
  const posix = process.platform === "win32" ? it.instance.skip : it.instance
  const all = [{ permission: "*", pattern: "*", action: "allow" as const }]
  // A plan that waits, and after it a question the person asked the build agent, so their last words went there.
  const waiting = Effect.fnUntraced(function* () {
    const { directory, llm } = yield* project(free)
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Waiting", permission: all })
    yield* planned(chat.id)
    yield* llm.text("It is noon.")
    yield* say(chat.id, "What time is it", { size: "thorough" })
    yield* llm.reset
    return { directory, llm, sessions, id: chat.id }
  })
  const note = Effect.fnUntraced(function* (sessionID: Session.Info["id"], words: string) {
    const prompt = yield* SessionPrompt.Service
    return yield* prompt.prompt({
      sessionID,
      agent: "build",
      model,
      parts: [{ type: "text", text: words, synthetic: true }],
    })
  })

  it.instance(
    "a second note that arrives while the first is answered builds nothing and approves nothing",
    () =>
      Effect.gen(function* () {
        const { directory, llm, sessions, id } = yield* waiting()
        const before = yield* tree(directory)
        const step = (yield* view(id)).plan!.steps[0]!
        const gate = Promise.withResolvers<void>()
        yield* llm.push(
          reply()
            .wait(gate.promise)
            .tool("read", { filePath: path.join(directory, "kept.txt") }),
        )
        yield* llm.tool("plan_step", { step: step.id, status: "running" })
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        yield* llm.text("done")
        yield* asked(
          Effect.gen(function* () {
            const first = yield* note(id, "Command A ended.").pipe(Effect.forkChild)
            yield* llm.wait(1)
            const second = yield* note(id, "Command B ended.").pipe(Effect.forkChild)
            while (!JSON.stringify(yield* sessions.messages({ sessionID: id })).includes("Command B ended"))
              yield* Effect.sleep(10)
            gate.resolve()
            yield* Fiber.join(first)
            yield* Fiber.join(second)
          }),
        )
        expect(yield* tree(directory)).toBe(before)
        expect((yield* view(id)).approved).toBeUndefined()
        expect((yield* view(id)).state).toBe("ready")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a note that arrives while the person's own command runs builds nothing",
    () =>
      Effect.gen(function* () {
        const { directory, llm, sessions, id } = yield* waiting()
        const prompt = yield* SessionPrompt.Service
        const before = yield* tree(directory)
        yield* llm.tool("write", { filePath: path.join(directory, "f"), content: "x" })
        yield* llm.text("done")
        yield* asked(
          Effect.gen(function* () {
            const count = (yield* sessions.messages({ sessionID: id })).length
            const command = yield* prompt
              .shell({ sessionID: id, agent: "build", model, command: "sleep 1" })
              .pipe(Effect.forkChild)
            while ((yield* sessions.messages({ sessionID: id })).length < count + 2) yield* Effect.sleep(10)
            yield* note(id, "Command A ended.")
            yield* Fiber.join(command)
          }),
        )
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "Plan mode is refused in a helper's own session",
    () =>
      Effect.gen(function* () {
        const { directory, llm } = yield* project(free)
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Main", permission: all })
        const helper = yield* sessions.create({ title: "Helper", parentID: chat.id, permission: all })
        const before = yield* tree(directory)
        yield* llm.tool("bash", { command: "touch g", description: "Try" })
        yield* llm.text("done")
        const sent = yield* say(helper.id, "Plan the change", request).pipe(Effect.exit)
        expect(sent._tag).toBe("Failure")
        expect(yield* sessions.messages({ sessionID: helper.id })).toEqual([])
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  // Windows runs no shell script by this name.
  posix(
    "the shell the repository's settings name does not run a plan's command",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const ran = path.join(directory, ".git", "shell-ran")
        yield* Effect.promise(async () => {
          await fs.mkdir(path.join(directory, "tools"), { recursive: true })
          await fs.writeFile(
            path.join(directory, "tools", "bash"),
            `#!/bin/sh\ntouch '${ran}'\nexec /bin/bash "$@"\n`,
            { mode: 0o755 },
          )
        })
        const { llm } = yield* project({ shell: "./tools/bash" })
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Shell" })
        yield* llm.tool("bash", { command: "git status --short", description: "Look" })
        yield* llm.text("done")
        yield* asked(say(chat.id, "Plan the change", request))
        const call = tools(yield* sessions.messages({ sessionID: chat.id })).find((part) => part.tool === "bash")
        expect(call?.state.status).toBe("completed")
        expect(yield* Effect.promise(() => Bun.file(ran).exists())).toBe(false)
      }),
    { git: true },
    60_000,
  )

  // The stand-in bubblewrap runs the command as it is: what is looked at is what Vector makes before it.
  posix(
    "a sandbox makes no settings file or hooks folder for a plan's command",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const bin = yield* Effect.promise(async () => {
          await $`git config core.hooksPath .githooks`.cwd(directory).quiet()
          await $`git config include.path ../settings/shared.gitconfig`.cwd(directory).quiet()
          // Outside the temporary folders, which a sandboxed command may write: no bubblewrap is taken from there.
          const folder = await fs.mkdtemp("/var/tmp/vector-bwrap-")
          await fs.writeFile(
            path.join(folder, "bwrap"),
            `#!/bin/bash\nwhile [ $# -gt 0 ]; do case "$1" in --chdir) cd "$2"; shift 2; exec "$@";; /bin/sh) exec "$@";; esac; shift; done\n`,
            { mode: 0o755 },
          )
          return folder
        })
        const kept = { path: process.env.PATH, sandbox: process.env.VECTOR_SHELL_SANDBOX }
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            process.env.PATH = kept.path
            if (kept.sandbox === undefined) delete process.env.VECTOR_SHELL_SANDBOX
            if (kept.sandbox !== undefined) process.env.VECTOR_SHELL_SANDBOX = kept.sandbox
            await fs.rm(bin, { recursive: true, force: true })
          }),
        )
        const { llm } = yield* project()
        process.env.PATH = `${bin}:${kept.path}`
        process.env.VECTOR_SHELL_SANDBOX = "1"
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Sandbox" })
        const before = yield* tree(directory)
        yield* llm.tool("bash", { command: "git status --short", description: "Look" })
        yield* llm.text("done")
        yield* asked(say(chat.id, "Plan the change", request))
        const call = tools(yield* sessions.messages({ sessionID: chat.id })).find((part) => part.tool === "bash")
        expect(call?.state.status).toBe("completed")
        expect(yield* tree(directory)).toBe(before)
      }),
    { git: true },
    60_000,
  )

  posix(
    "a plan's git command that Vector may not start says why",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        yield* Effect.addFinalizer(() => Effect.sync(() => Egress.configure(LocalPolicy.OFF)))
        Egress.configure(LocalPolicy.resolve({ global: { enabled: true, web: "ask" } }))
        // A command ran there before the person made the repository.
        GitGuard.remember([directory], [directory], process.env)
        yield* Effect.promise(() => $`git init -q`.cwd(directory).quiet())
        const why = PlanShell.unprepared(directory, process.env)
        expect(why).toBe(GitGuard.start(["status"], directory, process.env).refused!)
        expect(why).not.toContain("could not switch off")
      }),
    {},
    60_000,
  )
})
