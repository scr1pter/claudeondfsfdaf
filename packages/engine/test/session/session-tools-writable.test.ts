import { afterEach, beforeEach, describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Cause, Effect, Exit, Fiber, Schema } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Brain } from "@vectordevai/core/brain/brain"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { UNATTENDED_KEY, UNATTENDED_SHELL_KEY, UNATTENDED_SHELL_OFFLINE } from "@vectordevai/core/everywhere/frame"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { ConfigManaged } from "@vectordevai/core/config/managed"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { dynamicTool, jsonSchema } from "ai"
import { Agent } from "@/agent/agent"
import type { PlanGuard } from "@/session/plan-guard"
import { Config } from "@/config/config"
import { Git } from "@/git"
import { InstanceState } from "@/effect/instance-state"
import { EventV2Bridge } from "@/event-v2-bridge"
import { MCP } from "@/mcp"
import { Permission } from "@/permission"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { Session } from "@/session/session"
import { MessageID } from "@/session/schema"
import { Manual } from "@/session/manual"
import { SessionTools } from "@/session/tools"
import { TaskClaims } from "@/task/claims"
import { FileState } from "@/tool/file-state"
import type { Tool } from "@/tool/tool"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances, tmpdirScoped } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      Agent.node,
      Brain.node,
      Config.node,
      CrossSpawnSpawner.node,
      EventV2Bridge.node,
      MCP.node,
      Permission.node,
      Plugin.node,
      Provider.node,
      Session.node,
      ToolRegistry.node,
      Truncate.node,
      SessionAudience.node,
      Git.node,
    ]),
  ),
)

const ref = { providerID: ProviderV2.ID.make("local-test"), modelID: ModelV2.ID.make("model") }
const options = {
  trusted: true,
  config: {
    provider: {
      "local-test": {
        npm: "@ai-sdk/openai-compatible",
        name: "Local test",
        options: { baseURL: "http://127.0.0.1:1/v1" },
        models: { model: { name: "Test", limit: { context: 16_384, output: 1_024 } } },
      },
    },
  },
}

afterEach(async () => {
  for (const claim of TaskClaims.claims) TaskClaims.release(claim)
  await disposeAllInstances()
})

const resolved = Effect.fn("SessionToolsWritableTest.resolve")(function* (
  execute: Tool.Def["execute"],
  options: {
    allow?: boolean
    session?: Session.Info
    audience?: SessionAudience.Interface
    planning?: PlanGuard.Kind
    mcp?: MCP.Interface
    /** The agent's rules, or its own from the settings, with every tool there is. */
    rules?: PermissionV1.Ruleset | "settings"
  } = {},
) {
  const sessions = yield* Session.Service
  const registry = yield* ToolRegistry.Service
  const agents = yield* Agent.Service
  const provider = yield* Provider.Service
  const session = options.session ?? (yield* sessions.create({ title: "Write check" }))
  const model = yield* provider.getModel(ref.providerID, ref.modelID)
  const agent = yield* agents.get("build")
  if (!agent) throw new Error("Build agent unavailable")
  const message: SessionV1.Assistant = {
    id: MessageID.ascending(),
    sessionID: session.id,
    role: "assistant",
    parentID: MessageID.ascending(),
    agent: "build",
    mode: "build",
    cost: 0,
    path: { cwd: "/", root: "/" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    providerID: ref.providerID,
    modelID: ref.modelID,
    time: { created: Date.now() },
  }
  // A test tool exercises the actual runtime context and permission wrapper without a model request or filesystem write.
  // The real file tools come along, so their refusals are what SessionTools' own context makes of them.
  const probe: Tool.Def = { id: "probe", parameters: Schema.Struct({}), description: "Probe", execute }
  const files = (yield* registry.all()).filter(
    (item) => options.rules || ["edit", "write", "apply_patch"].includes(item.id),
  )
  const tools = yield* SessionTools.resolve({
    agent: {
      ...agent,
      permission:
        options.rules === "settings"
          ? agent.permission
          : Permission.merge(
              options.rules ??
                ["edit", "bash"].map((permission) => ({
                  permission,
                  pattern: "*",
                  action: options.allow ? "allow" : "ask",
                })),
            ),
    },
    model,
    session,
    messages: [],
    invokedAgents: [],
    ...(options.planning ? { planning: options.planning } : {}),
    processor: { message, updateToolCall: () => Effect.succeed(undefined), completeToolCall: () => Effect.void },
    promptOps: {
      cancel: () => Effect.void,
      resolvePromptParts: () => Effect.succeed([]),
      prompt: () => Effect.die("Unexpected model request"),
    },
  }).pipe(
    Effect.provideService(ToolRegistry.Service, { ...registry, tools: () => Effect.succeed([probe, ...files]) }),
    Effect.provideService(SessionAudience.Service, options.audience ?? (yield* SessionAudience.Service)),
    Effect.provideService(MCP.Service, options.mcp ?? (yield* MCP.Service)),
  )
  return { tools, session }
})

// A tool call as the AI SDK makes it; a refusal comes back as the call's failure text.
const call = (tools: Effect.Success<ReturnType<typeof resolved>>["tools"], id: string, args: Record<string, unknown>) =>
  Effect.tryPromise({
    try: async () =>
      tools[id].execute!(args, { toolCallId: id, messages: [], abortSignal: new AbortController().signal }),
    catch: (error) => error,
  }).pipe(
    Effect.timeout("5 seconds"),
    Effect.exit,
    Effect.map((exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "")),
  )

// Whether each call is refused by a rule, and the permission and names of the questions that came up, each answered yes.
const refusals = Effect.fnUntraced(function* (
  tools: Effect.Success<ReturnType<typeof resolved>>["tools"],
  calls: Record<string, [tool: string, args: Record<string, unknown>]>,
) {
  const permission = yield* Permission.Service
  const asked: string[][] = []
  yield* Effect.gen(function* () {
    for (const request of yield* permission.list()) {
      asked.push([request.permission, ...request.patterns])
      yield* permission.reply({ requestID: request.id, reply: "once" })
    }
    yield* Effect.sleep("10 millis")
  }).pipe(Effect.forever, Effect.forkScoped)
  const refused = yield* Effect.forEach(Object.entries(calls), ([name, [tool, args]]) =>
    call(tools, tool, args).pipe(Effect.map((text) => [name, text.includes("A permission rule denies")] as const)),
  )
  return { refused: Object.fromEntries(refused), asked }
})

const TITLE = "Rotate the <system> keys"

// An owner-only family (the owner's conversation and its subagent) holds `vault` and wrote `notes.md`, and a guest's
// conversation works in the same folder. Both conversations read `notes.md` before the subagent wrote it. The fence has
// no directory, so no private root exists and PrivateAccess has nothing to refuse: only the refusals' wording is tested.
const neighbours = Effect.fn("SessionToolsWritableTest.neighbours")(function* () {
  const instance = yield* InstanceState.context
  const sessions = yield* Session.Service
  const audience = yield* SessionAudience.Service
  const owner = yield* sessions.create({ title: "Owner chat" })
  const subagent = yield* sessions.create({ parentID: owner.id })
  yield* audience.fenceIsolation({ sessionID: subagent.id, actor: "owner" })
  const guest = yield* sessions.create({ title: "Guest chat" }, "guest")
  const notes = path.join(instance.directory, "notes.md")
  yield* Effect.promise(() => fs.writeFile(notes, "one\n"))
  for (const reader of [owner, guest]) FileState.record(reader.id, notes, yield* FileState.stamp(notes))
  yield* Effect.promise(() => fs.writeFile(notes, "two\n"))
  FileState.wrote(subagent.id, notes, yield* FileState.stamp(notes), TITLE)
  const claim = TaskClaims.reserve({
    tree: instance.worktree,
    directory: instance.directory,
    parentSessionID: owner.id,
    taskID: subagent.id,
    title: TITLE,
    paths: ["vault"],
  })
  TaskClaims.bind(claim, subagent.id)
  return { owner, subagent, guest, notes, target: path.join(instance.directory, "vault", "new.ts") }
})

// Each refused write: the chokepoint's check before an edit ask (a probe asks for one, as merge does), and edit, write
// and apply_patch on a file the subagent wrote after this conversation read it.
const attempts = Effect.fn("SessionToolsWritableTest.attempts")(function* (
  setup: Effect.Success<ReturnType<typeof neighbours>>,
  session: Session.Info,
  audience?: SessionAudience.Interface,
) {
  const { tools } = yield* resolved(
    (_args, ctx) =>
      Effect.gen(function* () {
        yield* ctx.ask({ permission: "edit", patterns: [setup.target], always: [], metadata: {} })
        return { title: "Unexpected", output: "Unexpected", metadata: {} }
      }),
    { session, audience },
  )
  return {
    owned: yield* call(tools, "probe", {}),
    edits: [
      yield* call(tools, "edit", { filePath: setup.notes, oldString: "two", newString: "three" }),
      yield* call(tools, "write", { filePath: setup.notes, content: "three\n" }),
      yield* call(tools, "apply_patch", {
        patchText: "*** Begin Patch\n*** Update File: notes.md\n@@\n-two\n+three\n*** End Patch",
      }),
    ],
  }
})

describe("SessionTools while planning", () => {
  // Asked of SessionTools itself: the rules of a real turn would take these out of the request as well and hide a gap.
  it.instance(
    "offers neither a tool that changes something nor any MCP tool, whatever the rules allow",
    () =>
      Effect.gen(function* () {
        const service = yield* MCP.Service
        const mcp = {
          ...service,
          tools: () =>
            Effect.succeed({
              outside_read: dynamicTool({
                description: "Reads something outside",
                inputSchema: jsonSchema({ type: "object", properties: {} }),
                execute: async () => ({ content: [] }),
              }),
            }),
        }
        const offered = Effect.fnUntraced(function* (planning?: PlanGuard.Kind) {
          const { tools } = yield* resolved(() => Effect.die("Unexpected call"), { allow: true, mcp, planning })
          return Object.keys(tools).toSorted()
        })
        expect(yield* offered()).toEqual(["apply_patch", "edit", "outside_read", "probe", "write"])
        for (const kind of ["plan", "helper"] as const) expect([kind, yield* offered(kind)]).toEqual([kind, []])
      }),
    options,
  )
})

describe("SessionTools writable context", () => {
  it.instance(
    "refused file writes emit no permission.asked event",
    () =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const events = yield* EventV2Bridge.Service
        const permissions = yield* Permission.Service
        const asked: string[] = []
        const off = yield* events.listen((event) =>
          Effect.sync(() => {
            if (event.type === "permission.asked") asked.push(event.type)
          }),
        )
        yield* Effect.addFinalizer(() => off)
        const file = path.join(instance.directory, "owned.ts")
        const { tools, session } = yield* resolved((_args, ctx) =>
          Effect.gen(function* () {
            yield* ctx.ask({ permission: "edit", patterns: [file], always: [], metadata: {} })
            return { title: "Unexpected", output: "Unexpected", metadata: {} }
          }),
        )
        TaskClaims.reserve({
          tree: instance.worktree,
          directory: instance.directory,
          parentSessionID: session.id,
          taskID: "ses_owner",
          title: "Owner",
          paths: ["owned.ts"],
        })
        const exit = yield* Effect.tryPromise({
          try: async () =>
            tools.probe.execute!({}, { toolCallId: "probe", messages: [], abortSignal: new AbortController().signal }),
          catch: (error) => error,
        }).pipe(Effect.timeout("2 seconds"), Effect.exit)
        expect(Exit.isFailure(exit)).toBe(true)
        expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "").toContain("belongs to the running subagent")
        expect(asked).toEqual([])
        expect(yield* permissions.list()).toEqual([])
      }),
    options,
  )

  it.instance(
    "shell edit asks do not repeat the shell's own writable check",
    () =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const file = path.join(instance.directory, "shell.ts")
        const { tools } = yield* resolved(
          (_args, ctx) =>
            Effect.gen(function* () {
              if (!ctx.assertWritable) throw new Error("Writable hook missing")
              yield* ctx.assertWritable({ files: [file], via: "shell" })
              // A claim arriving between the shell check and its permission ask detects an accidental second check.
              const claim = TaskClaims.reserve({
                tree: instance.worktree,
                directory: instance.directory,
                parentSessionID: ctx.sessionID,
                taskID: "ses_owner",
                title: "Owner",
                paths: ["shell.ts"],
              })
              yield* ctx
                .ask({ permission: "edit", patterns: [file], always: [], metadata: { command: "echo ok > shell.ts" } })
                .pipe(Effect.ensuring(Effect.sync(() => TaskClaims.release(claim))))
              return { title: "Allowed", output: "Allowed", metadata: {} }
            }),
          { allow: true },
        )
        const result = yield* Effect.promise(async () =>
          tools.probe.execute!(
            {},
            {
              toolCallId: "probe",
              messages: [],
              abortSignal: new AbortController().signal,
            },
          ),
        )
        expect(result).toMatchObject({ output: "Allowed" })
      }),
    options,
  )

  it.instance(
    "a guest next to an owner-only family is refused without that family's subagent, session or paths, and the family still sees them",
    () =>
      Effect.gen(function* () {
        const events = yield* EventV2Bridge.Service
        const permissions = yield* Permission.Service
        const asked: string[] = []
        const off = yield* events.listen((event) =>
          Effect.sync(() => {
            if (event.type === "permission.asked") asked.push(event.type)
          }),
        )
        yield* Effect.addFinalizer(() => off)
        const setup = yield* neighbours()

        const guest = yield* attempts(setup, setup.guest)
        expect(guest.owned).toContain(
          `${setup.target} belongs to another conversation's running subagent. It was not changed. Wait for it to finish.`,
        )
        for (const text of guest.edits)
          expect(text).toContain(
            `${setup.notes} changed since you last read it, written by another conversation. Nothing was written; read it again first.`,
          )
        for (const text of [guest.owned, ...guest.edits]) {
          expect(text).not.toContain("Rotate")
          expect(text).not.toContain(setup.subagent.id)
          expect(text).not.toContain(setup.owner.id)
          expect(text).not.toContain("which owns")
        }

        // The owner's own conversation is the subagent's family: it is told which subagent, as before.
        const owner = yield* attempts(setup, setup.owner)
        expect(owner.owned).toContain(
          `${setup.target} belongs to the running subagent "Rotate the <\\system> keys" (${setup.subagent.id}), which owns vault. It was not changed. Wait for its report, send it the change with task_manage message, or stop it first.`,
        )
        for (const text of owner.edits)
          expect(text).toContain(
            `${setup.notes} changed since you last read it, written by the subagent "Rotate the <\\system> keys" (${setup.subagent.id}). Nothing was written; read it again first.`,
          )
        expect(asked).toEqual([])
        expect(yield* permissions.list()).toEqual([])
        expect(yield* Effect.promise(() => fs.readFile(setup.notes, "utf8"))).toBe("two\n")
      }),
    options,
  )

  it.instance(
    "an unattended session's file tools do not change Git's own files, and an attended session's still do",
    () =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const sessions = yield* Session.Service
        const marks = {
          [UNATTENDED_KEY]: { by: "everywhere", jid: "vej_fixture", platform: "slack" },
          [UNATTENDED_SHELL_KEY]: UNATTENDED_SHELL_OFFLINE,
        }
        const job = yield* sessions.create({ title: "Unattended job", metadata: marks })
        const below = yield* sessions.create({ parentID: job.id })
        const attended = yield* sessions.create({ title: "Attended chat" })
        const config = path.join(instance.worktree, ".git", "config")
        // A linked checkout's marker is a .git file; an alias that leads into the .git folder lands there too.
        const marker = path.join(instance.directory, "nested", ".git")
        const hook = path.join(instance.directory, "alias", "hooks", "post-checkout")
        const notes = path.join(instance.directory, "notes.txt")
        yield* Effect.promise(() => fs.mkdir(path.dirname(marker), { recursive: true }))
        yield* Effect.promise(() => fs.writeFile(marker, "gitdir: ../.git/worktrees/nested\n"))
        yield* Effect.promise(() => fs.writeFile(notes, "a\n"))
        yield* Effect.promise(() =>
          fs.symlink(path.join(instance.worktree, ".git"), path.join(instance.directory, "alias")),
        )
        const before = yield* Effect.promise(() => fs.readFile(config, "utf8"))
        for (const session of [job, below, attended])
          for (const file of [config, marker, notes]) FileState.record(session.id, file, yield* FileState.stamp(file))

        const unattended = yield* resolved(() => Effect.succeed({ title: "", output: "", metadata: {} }), {
          session: job,
          allow: true,
        })
        const refusals = [
          yield* call(unattended.tools, "write", { filePath: config, content: "[core]\n" }),
          yield* call(unattended.tools, "write", { filePath: hook, content: "#!/bin/sh\n" }),
          yield* call(unattended.tools, "edit", { filePath: marker, oldString: "nested", newString: "other" }),
          yield* call(unattended.tools, "apply_patch", {
            patchText: "*** Begin Patch\n*** Delete File: nested/.git\n*** End Patch",
          }),
          yield* call(unattended.tools, "apply_patch", {
            patchText:
              "*** Begin Patch\n*** Update File: notes.txt\n*** Move to: nested/.git\n@@\n-a\n+b\n*** End Patch",
          }),
        ]
        for (const text of refusals) expect(text).toContain("is one of Git's own files")
        // A session below the job is refused at the same checks: before an edit ask, and inside the file lock.
        const child = yield* resolved(
          (_args, ctx) =>
            Effect.gen(function* () {
              const asked = yield* Effect.exit(
                ctx.ask({ permission: "edit", patterns: [".git/config"], always: [], metadata: {} }),
              )
              const locked = yield* Effect.exit(ctx.assertWritable!({ files: [marker] }))
              return {
                title: "",
                output: [asked, locked]
                  .map((exit) => (Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""))
                  .join("\n"),
                metadata: {},
              }
            }),
          { session: below, allow: true },
        )
        const probed = yield* Effect.promise(async () =>
          child.tools.probe.execute!(
            {},
            { toolCallId: "probe", messages: [], abortSignal: new AbortController().signal },
          ),
        )
        const lines = String((probed as { output: string }).output).split("\n")
        expect(lines.filter((line) => line.includes("is one of Git's own files"))).toHaveLength(2)
        expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).toBe(before)
        expect(yield* Effect.promise(() => fs.readFile(marker, "utf8"))).toBe("gitdir: ../.git/worktrees/nested\n")
        expect(yield* Effect.promise(() => fs.readFile(notes, "utf8"))).toBe("a\n")
        expect(
          yield* Effect.promise(() =>
            fs.access(hook).then(
              () => true,
              () => false,
            ),
          ),
        ).toBe(false)

        // Outside an unattended lineage the file tools work as before.
        const attendedTools = yield* resolved(() => Effect.succeed({ title: "", output: "", metadata: {} }), {
          session: attended,
          allow: true,
        })
        expect(
          yield* call(attendedTools.tools, "edit", { filePath: marker, oldString: "nested", newString: "other" }),
        ).toBe("")
        expect(yield* Effect.promise(() => fs.readFile(marker, "utf8"))).toBe("gitdir: ../.git/worktrees/other\n")
      }),
    { ...options, git: true },
  )

  it.instance(
    "a session whose lineage cannot be read counts as unattended for Git's own files, and asks as Manual before the rest",
    () =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Attended chat" })
        const config = path.join(instance.worktree, ".git", "config")
        const notes = path.join(instance.directory, "notes.txt")
        yield* Effect.promise(() => fs.writeFile(notes, "a\n"))
        const before = yield* Effect.promise(() => fs.readFile(config, "utf8"))
        for (const file of [config, notes]) FileState.record(chat.id, file, yield* FileState.stamp(file))
        // The session's own read fails as a failed database read does: Session.get dies.
        const unreadable: Session.Interface = {
          ...sessions,
          get: (id) => (id === chat.id ? Effect.die(new Error("database is locked")) : sessions.get(id)),
        }
        const ran: string[] = []
        const resolvedChat = yield* resolved(
          (_, ctx) =>
            ctx
              .ask({ permission: "bash", patterns: ["touch f"], always: [], metadata: {} })
              .pipe(
                Effect.andThen(Effect.sync(() => ran.push("touch f"))),
                Effect.as({ title: "", output: "", metadata: {} }),
                Effect.orDie,
              ),
          { session: chat, allow: true },
        ).pipe(Effect.provideService(Session.Service, unreadable))
        const permission = yield* Permission.Service
        // Starts a call, and allows the question it waits on once `before` has looked at what had happened by then.
        const allowed = Effect.fn(function* (id: string, args: Record<string, unknown>, before: Effect.Effect<void>) {
          const fiber = yield* call(resolvedChat.tools, id, args).pipe(Effect.forkChild)
          const question = yield* pollWithTimeout(
            permission.list().pipe(Effect.map((items) => items[0])),
            `${id} asked nothing`,
          )
          yield* before
          yield* permission.reply({ requestID: question.id, reply: "once" })
          expect(yield* Fiber.join(fiber)).toBe("")
          return [question.permission, ...question.patterns]
        })

        expect(yield* call(resolvedChat.tools, "write", { filePath: config, content: "[core]\n" })).toContain(
          "is one of Git's own files",
        )
        expect(yield* Effect.promise(() => fs.readFile(config, "utf8"))).toBe(before)
        const edited = yield* allowed(
          "edit",
          { filePath: notes, oldString: "a", newString: "b" },
          Effect.promise(async () => expect(await fs.readFile(notes, "utf8")).toBe("a\n")),
        )
        expect(edited).toEqual(["edit", "notes.txt"])
        expect(yield* Effect.promise(() => fs.readFile(notes, "utf8"))).toBe("b\n")
        expect(
          yield* allowed(
            "probe",
            {},
            Effect.sync(() => expect(ran).toEqual([])),
          ),
        ).toEqual(["bash", "touch f"])
        expect(ran).toEqual(["touch f"])
        // A stopped turn is no failed read.
        const stopped = yield* Manual.mode({ get: () => Effect.interrupt }, chat).pipe(Effect.exit)
        expect(Exit.isFailure(stopped) && Cause.hasInterrupts(stopped.cause)).toBe(true)
      }),
    { ...options, git: true },
  )

  it.instance(
    "a call that is still at work when the turn is stopped asks nothing and does nothing after it",
    () =>
      Effect.gen(function* () {
        const permission = yield* Permission.Service
        const stop = new AbortController()
        const reached = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const ran: string[] = []
        const { tools } = yield* resolved((_, ctx) =>
          Effect.promise(() => {
            reached.resolve()
            return release.promise
          }).pipe(
            Effect.andThen(ctx.ask({ permission: "bash", patterns: ["touch f"], always: [], metadata: {} })),
            Effect.andThen(Effect.sync(() => ran.push("touch f"))),
            Effect.as({ title: "", output: "", metadata: {} }),
            Effect.orDie,
          ),
        )
        const running = yield* Effect.tryPromise(async () =>
          tools.probe.execute!({}, { toolCallId: "probe", messages: [], abortSignal: stop.signal }),
        ).pipe(Effect.exit, Effect.forkChild)
        yield* Effect.promise(() => reached.promise)
        stop.abort()
        release.resolve()
        expect(Exit.isFailure(yield* Fiber.join(running).pipe(Effect.timeout("5 seconds")))).toBe(true)
        expect(yield* permission.list()).toEqual([])
        expect(ran).toEqual([])
      }),
    options,
  )

  it.instance(
    "a family that cannot be read names no other conversation, even to the owner's own",
    () =>
      Effect.gen(function* () {
        const audience = yield* SessionAudience.Service
        const setup = yield* neighbours()
        const owner = yield* attempts(setup, setup.owner, {
          ...audience,
          inFamily: () => Effect.die(new Error("database is locked")),
        })
        expect(owner.owned).toContain(
          `${setup.target} belongs to another conversation's running subagent. It was not changed. Wait for it to finish.`,
        )
        for (const text of owner.edits)
          expect(text).toContain(
            `${setup.notes} changed since you last read it, written by another conversation. Nothing was written; read it again first.`,
          )
        for (const text of [owner.owned, ...owner.edits]) {
          expect(text).not.toContain("Rotate")
          expect(text).not.toContain(setup.subagent.id)
          expect(text).not.toContain("database is locked")
        }
        expect(yield* Effect.promise(() => fs.readFile(setup.notes, "utf8"))).toBe("two\n")
      }),
    options,
  )
})

describe("SessionTools with a rule for files outside by their whole path", () => {
  const files = (folder: string) =>
    ({
      read: ["read", { filePath: path.join(folder, "a.txt") }],
      cat: ["bash", { command: `cat "${path.join(folder, "a.txt")}"`, description: "Show" }],
      write: ["write", { filePath: path.join(folder, "one.txt"), content: "New" }],
      redirect: ["bash", { command: `echo x > "${path.join(folder, "two.txt")}"`, description: "Write" }],
      apply_patch: [
        "apply_patch",
        { patchText: `*** Begin Patch\n*** Add File: ${path.join(folder, "three.txt")}\n+New\n*** End Patch` },
      ],
    }) satisfies Parameters<typeof refusals>[1]
  const setup = Effect.fnUntraced(function* () {
    const outside = yield* tmpdirScoped()
    yield* Effect.promise(async () => {
      await Bun.write(path.join(outside, "private/a.txt"), "Words.\n")
      await Bun.write(path.join(outside, "private/shared/a.txt"), "Words.\n")
      await fs.symlink(path.join(outside, "private"), path.join(outside, "link"), "junction")
    })
    return { outside, spelled: outside.replaceAll("\\", "/") }
  })
  const all = (refused: boolean) => ({
    read: refused,
    cat: refused,
    write: refused,
    redirect: refused,
    apply_patch: refused,
  })

  it.instance(
    "refuses each of them, and leaves what a later rule allows",
    () =>
      Effect.gen(function* () {
        const { outside, spelled } = yield* setup()
        const held = {
          "*": "allow",
          [`${spelled}/private/*`]: "deny",
          [`${spelled}/private/shared/*`]: "allow",
        } as const
        const { tools } = yield* resolved(() => Effect.die("Unexpected call"), {
          rules: Permission.fromConfig({ "*": "allow", read: held, edit: held }),
        })
        for (const folder of ["private", "link"])
          expect({ folder, ...(yield* refusals(tools, files(path.join(outside, folder)))) }).toEqual({
            folder,
            refused: all(true),
            asked: [],
          })
        expect((yield* Effect.promise(() => fs.readdir(path.join(outside, "private")))).sort()).toEqual([
          "a.txt",
          "shared",
        ])
        expect(yield* refusals(tools, files(path.join(outside, "private/shared")))).toEqual({
          refused: all(false),
          asked: [],
        })
      }),
    { ...options, git: true },
  )

  it.instance(
    "asks about each of them",
    () =>
      Effect.gen(function* () {
        const { outside, spelled } = yield* setup()
        const asks = { "*": "allow", [`${spelled}/private/*`]: "ask" } as const
        const { tools } = yield* resolved(() => Effect.die("Unexpected call"), {
          rules: Permission.fromConfig({ "*": "allow", read: asks, edit: asks }),
        })
        const { refused, asked } = yield* refusals(tools, files(path.join(outside, "private")))
        expect(refused).toEqual(all(false))
        expect(asked.map((request) => [request[0], request.at(-1)])).toEqual([
          ["read", `${spelled}/private/a.txt`],
          ["read", `${spelled}/private/a.txt`],
          ["edit", `${spelled}/private/one.txt`],
          ["edit", `${spelled}/private/two.txt`],
          ["edit", `${spelled}/private/three.txt`],
        ])
      }),
    { ...options, git: true },
  )
})

describe("SessionTools for a session with rules of its own, beside a company's refusals", () => {
  beforeEach(() =>
    ConfigManaged.useTestPolicies([
      {
        source: "policy",
        text: JSON.stringify({
          permission: {
            bash: { "rm *": "deny", "rm -f *": "allow" },
            read: { "secrets/*": "deny" },
            edit: { "secrets/*": "deny" },
            external_directory: { "*": "deny" },
          },
        }),
      },
    ]),
  )
  afterEach(() => ConfigManaged.useTestPolicies(undefined))

  it.instance(
    "refuses what the company refuses, whatever the session allows or asks about",
    () =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const sessions = yield* Session.Service
        const outside = yield* tmpdirScoped()
        const saved = path.join(Truncate.DIR, "session-rules.txt")
        yield* Effect.promise(async () => {
          for (const file of [path.join(instance.directory, "secrets/a.txt"), path.join(outside, "a.txt"), saved])
            await Bun.write(file, "Words.\n")
        })
        yield* Effect.addFinalizer(() => Effect.promise(() => fs.rm(saved, { force: true })))
        for (const action of ["allow", "ask"] as const) {
          const session = yield* sessions.create({ permission: Permission.fromConfig({ "*": action }) })
          const { tools } = yield* resolved(() => Effect.die("Unexpected call"), { session, rules: "settings" })
          const { refused } = yield* refusals(tools, {
            rm: ["bash", { command: "rm nofile", description: "Remove" }],
            read: ["read", { filePath: path.join(instance.directory, "secrets/a.txt") }],
            write: ["write", { filePath: path.join(instance.directory, "secrets/new.txt"), content: "New" }],
            outside: ["read", { filePath: path.join(outside, "a.txt") }],
            // What the company leaves open, and Vector's own saved output, are the session's to allow.
            "rm -f": ["bash", { command: "rm -f nofile", description: "Remove" }],
            other: ["write", { filePath: path.join(instance.directory, "new.txt"), content: "New" }],
            saved: ["read", { filePath: saved }],
          })
          expect([action, refused]).toEqual([
            action,
            { rm: true, read: true, write: true, outside: true, "rm -f": false, other: false, saved: false },
          ])
        }
      }),
    { ...options, git: true },
  )
})
