import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { $ } from "bun"
import { Effect, Fiber } from "effect"
import type { ConfigV1 } from "@vectordevai/core/v1/config/config"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Agent } from "@/agent/agent"
import { Permission } from "@/permission"
import { InstanceState } from "@/effect/instance-state"
import { PlanGuard } from "@/session/plan-guard"
import { SessionPrompt } from "@/session/prompt"
import { MessageID, PartID } from "@/session/schema"
import { Session } from "@/session/session"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { testEffect } from "../lib/effect"
import { TestLLMServer } from "../lib/llm-server"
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
            hand: { template: "touch f", agent: "maker", subtask: true },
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

        const hand = yield* sessions.create({ title: "hand" })
        yield* llm.text("done")
        yield* asked(send(hand.id, "hand"))
        expect(yield* sessions.children(hand.id)).toEqual([])
        expect(yield* tree(directory)).toBe(before)

        // Without the flag, and with it on another agent, the command is what it always was.
        yield* llm.reset
        yield* llm.text("done")
        yield* asked(send((yield* sessions.create({ title: "plain" })).id, "look", false))
        yield* llm.text("done")
        yield* asked(
          prompt.command({
            sessionID: (yield* sessions.create({ title: "build" })).id,
            command: "look",
            arguments: "",
            agent: "build",
            model: "lmstudio/test-model",
            plan: true,
          }),
        )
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
    }),
  )
})

describe("PlanGuard.shellRefusal", () => {
  const instance = { directory: "/project", worktree: "/project" } as Parameters<typeof PlanGuard.shellRefusal>[1]
  const allowed = (command: string, rest: Record<string, unknown> = {}) =>
    PlanGuard.shellRefusal({ command, ...rest }, instance) === undefined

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
    ])
      expect([command, allowed(command)]).toEqual([command, false])
    expect(allowed("git status", { background: true })).toBe(false)
    expect(allowed("git status", { workdir: "vendor/repo" })).toBe(false)
    expect(allowed("git status", { workdir: "/project" })).toBe(true)
    expect(allowed("ls", { workdir: "src" })).toBe(true)
  })
})
