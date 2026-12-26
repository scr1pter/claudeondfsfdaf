import { describe, expect, it } from "bun:test"
import type {
  AgentSideConnection,
  ForkSessionResponse,
  LoadSessionResponse,
  NewSessionResponse,
  SessionNotification,
  ResumeSessionResponse,
  SessionConfigOption,
  SessionConfigSelectOption,
  SetSessionConfigOptionResponse,
} from "@agentclientprotocol/sdk"
import type { AssistantMessage, VectorClient } from "@vectordevai/sdk/v2"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { Effect } from "effect"
import * as ACPService from "@/acp/service"
import * as ACPError from "@/acp/error"
import { UsageService } from "@/acp/usage"
import type { Provider } from "@/provider/provider"

const providerID = ProviderV2.ID.make("lmstudio")
const modelID = ModelV2.ID.make("test-model")
const configuredModelID = ModelV2.ID.make("configured-model")
const secondModelID = ModelV2.ID.make("second-model")

const provider: Provider.Info = {
  id: providerID,
  name: "Test",
  source: "config",
  env: [],
  options: {},
  models: {
    [modelID]: {
      id: modelID,
      providerID,
      api: {
        id: modelID,
        url: "https://example.com",
        npm: "@ai-sdk/openai-compatible",
      },
      name: "Test Model",
      family: "test",
      capabilities: {
        temperature: true,
        reasoning: true,
        attachment: false,
        toolcall: true,
        input: { text: true, audio: false, image: false, video: false, pdf: false },
        output: { text: true, audio: false, image: false, video: false, pdf: false },
        interleaved: false,
      },
      cost: {
        input: 0,
        output: 0,
        cache: { read: 0, write: 0 },
      },
      limit: {
        context: 128000,
        output: 4096,
      },
      status: "active",
      options: {},
      headers: {},
      release_date: "2026-01-01",
      variants: {
        default: {},
        high: { reasoningEffort: "high" },
      },
    },
    [configuredModelID]: {
      id: configuredModelID,
      providerID,
      api: {
        id: configuredModelID,
        url: "https://example.com",
        npm: "@ai-sdk/openai-compatible",
      },
      name: "Configured Model",
      family: "test",
      capabilities: {
        temperature: true,
        reasoning: false,
        attachment: false,
        toolcall: true,
        input: { text: true, audio: false, image: false, video: false, pdf: false },
        output: { text: true, audio: false, image: false, video: false, pdf: false },
        interleaved: false,
      },
      cost: {
        input: 0,
        output: 0,
        cache: { read: 0, write: 0 },
      },
      limit: {
        context: 128000,
        output: 4096,
      },
      status: "active",
      options: {},
      headers: {},
      release_date: "2026-01-01",
    },
    [secondModelID]: {
      id: secondModelID,
      providerID,
      api: {
        id: secondModelID,
        url: "https://example.com",
        npm: "@ai-sdk/openai-compatible",
      },
      name: "Second Model",
      family: "test",
      capabilities: {
        temperature: true,
        reasoning: true,
        attachment: false,
        toolcall: true,
        input: { text: true, audio: false, image: false, video: false, pdf: false },
        output: { text: true, audio: false, image: false, video: false, pdf: false },
        interleaved: false,
      },
      cost: {
        input: 0,
        output: 0,
        cache: { read: 0, write: 0 },
      },
      limit: {
        context: 128000,
        output: 4096,
      },
      status: "active",
      options: {},
      headers: {},
      release_date: "2026-01-01",
      variants: {
        low: { reasoningEffort: "low" },
        medium: { reasoningEffort: "medium" },
      },
    },
  },
}

describe("ACP service sessions", () => {
  const makeService = (
    messages: readonly { info: unknown; parts: readonly unknown[] }[] = [],
    options?: {
      noProviders?: boolean
      providers?: Provider.Info[]
      model?: string
      realUsage?: boolean
      abort?: (input: { sessionID: string }) => Promise<{ data: boolean }>
      prompt?: (input: unknown) => Promise<{ data: { info: ReturnType<typeof assistantInfo> } }>
    },
  ) => {
    const updates: SessionNotification[] = []
    const mcpAdds: string[] = []
    const aborts: string[] = []
    const forks: string[] = []
    const prompts: unknown[] = []
    const commands: unknown[] = []
    const summarizes: unknown[] = []
    const usageUpdates: string[] = []
    const sessions = Array.from({ length: 102 }, (_, index) => ({
      id: `ses_${index + 1}`,
      directory: index % 2 === 0 ? "/workspace" : "/other",
      title: `Session ${index + 1}`,
      time: { created: index + 1, updated: index + 1 },
    }))
    const sdk = {
      config: {
        providers: () =>
          Promise.resolve({
            data: {
              providers: options?.noProviders ? [] : (options?.providers ?? [provider]),
              default: { [providerID]: modelID },
            },
          }),
        get: () => Promise.resolve({ data: options?.model ? { model: options.model } : {} }),
      },
      app: {
        agents: () =>
          Promise.resolve({
            data: [
              { name: "build", mode: "primary", permission: [], options: {} },
              { name: "plan", mode: "primary", description: "Plan first", permission: [], options: {} },
              { name: "hidden", mode: "primary", hidden: true, permission: [], options: {} },
            ],
          }),
        skills: () =>
          Promise.resolve({
            data: [{ name: "review-skill", description: "Review", location: "/skills/review", content: "review" }],
          }),
      },
      command: {
        list: () =>
          Promise.resolve({
            data: [{ name: "init", description: "Initialize", source: "command", template: "init", hints: [] }],
          }),
      },
      session: {
        create: () => Promise.resolve({ data: { id: "ses_new" } }),
        get: () => Promise.resolve({ data: { id: "ses_loaded" } }),
        list: (input: { directory?: string }) =>
          Promise.resolve({
            data: input.directory ? sessions.filter((session) => session.directory === input.directory) : sessions,
          }),
        messages: () => Promise.resolve({ data: messages }),
        prompt:
          options?.prompt ??
          ((input: unknown) => {
            prompts.push(input)
            return Promise.resolve({
              data: {
                info: assistantInfo({
                  input: 100,
                  output: 40,
                  reasoning: 7,
                  cache: { read: 11, write: 13 },
                }),
              },
            })
          }),
        command: (input: unknown) => {
          commands.push(input)
          return Promise.resolve({
            data: {
              info: assistantInfo({
                input: 3,
                output: 4,
                reasoning: 0,
                cache: { read: 0, write: 0 },
              }),
            },
          })
        },
        summarize: (input: unknown) => {
          summarizes.push(input)
          return Promise.resolve({ data: true })
        },
        abort:
          options?.abort ??
          ((input: { sessionID: string }) => {
            aborts.push(input.sessionID)
            return Promise.resolve({ data: true })
          }),
        fork: (input: { sessionID: string }) => {
          forks.push(input.sessionID)
          return Promise.resolve({ data: { id: `fork_${input.sessionID}` } })
        },
      },
      mcp: {
        add: (input: { name?: string }) => {
          if (input.name) mcpAdds.push(input.name)
          return Promise.resolve({ data: {} })
        },
      },
    } as unknown as VectorClient
    const connection = {
      sessionUpdate: (update: SessionNotification) => {
        updates.push(update)
        return Promise.resolve()
      },
    } as Pick<AgentSideConnection, "sessionUpdate">
    const usage = UsageService.Service.of({
      buildUsage: UsageService.buildUsage,
      latestAssistantMessage: UsageService.latestAssistantMessage,
      totalSessionCost: UsageService.totalSessionCost,
      contextLimit: () => Effect.succeed(128000),
      sendUpdate: (input) =>
        Effect.sync(() => {
          usageUpdates.push(input.sessionID)
          return undefined
        }),
    })

    return {
      service: ACPService.make({ sdk, connection, ...(options?.realUsage ? {} : { usage }) }),
      updates,
      mcpAdds,
      aborts,
      forks,
      prompts,
      commands,
      summarizes,
      usageUpdates,
    }
  }

  it("creates a backed session with config options and command update", async () => {
    const { service, updates, mcpAdds } = makeService()
    const result = await Effect.runPromise(
      service.newSession({
        cwd: "/workspace",
        mcpServers: [
          { name: "tools", command: "node", args: ["server.js"], env: [] },
          { name: "tools", command: "node", args: ["server.js"], env: [] },
        ],
      }),
    )

    await new Promise((resolve) => setTimeout(resolve, 5))

    expect(result.sessionId).toBe("ses_new")
    expect(categories(result)).toContain("model")
    expect(categories(result)).toContain("thought_level")
    expect(categories(result)).toContain("mode")
    expect(updates).toHaveLength(1)
    expect(JSON.stringify(updates[0])).toContain("available_commands_update")
    expect(JSON.stringify(updates[0])).toContain("review-skill")
    expect(mcpAdds).toEqual(["tools"])
  })

  it("loads a session and restores model variant and mode from messages", async () => {
    const { service } = makeService([
      {
        info: {
          role: "assistant",
          providerID: "lmstudio",
          modelID: "test-model",
          variant: "high",
          mode: "plan",
        },
        parts: [],
      },
    ])
    const result = await Effect.runPromise(
      service.loadSession({ cwd: "/workspace", sessionId: "ses_loaded", mcpServers: [] }),
    )

    expect(result.configOptions?.find((option) => option.id === "effort")?.currentValue).toBe("high")
    expect(result.configOptions?.find((option) => option.id === "mode")?.currentValue).toBe("plan")
  })

  it("replays loaded session transcript chunks", async () => {
    const { service, updates } = makeService([
      {
        info: { id: "msg_user", sessionID: "ses_loaded", role: "user" },
        parts: [{ id: "part_user", sessionID: "ses_loaded", messageID: "msg_user", type: "text", text: "hello" }],
      },
      {
        info: { id: "msg_assistant", sessionID: "ses_loaded", role: "assistant" },
        parts: [
          {
            id: "part_assistant",
            sessionID: "ses_loaded",
            messageID: "msg_assistant",
            type: "text",
            text: "hi there",
          },
        ],
      },
    ])

    await Effect.runPromise(service.loadSession({ cwd: "/workspace", sessionId: "ses_loaded", mcpServers: [] }))

    expect(
      updates
        .map((item) => item.update)
        .filter((item) => item.sessionUpdate === "user_message_chunk" || item.sessionUpdate === "agent_message_chunk"),
    ).toEqual([
      {
        sessionUpdate: "user_message_chunk",
        messageId: "msg_user",
        content: { type: "text", text: "hello" },
      },
      {
        sessionUpdate: "agent_message_chunk",
        messageId: "msg_assistant",
        content: { type: "text", text: "hi there" },
      },
    ])
  })

  it("lists sessions sorted by updated time with cursor support", async () => {
    const { service } = makeService()
    const first = await Effect.runPromise(service.listSessions({ cwd: "/workspace" }))
    const second = await Effect.runPromise(service.listSessions({ cwd: "/workspace", cursor: first.nextCursor }))

    expect(first.sessions).toHaveLength(51)
    expect(first.sessions[0]?.sessionId).toBe("ses_101")
    expect(first.sessions.at(-1)?.sessionId).toBe("ses_1")
    expect(first.nextCursor).toBeUndefined()
    expect(second.sessions).toEqual(first.sessions)
  })

  it("includes live ACP sessions before they appear in server-backed session list", async () => {
    const { service } = makeService()
    const created = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const listed = await Effect.runPromise(service.listSessions({ cwd: "/workspace" }))

    expect(listed.sessions[0]?.sessionId).toBe(created.sessionId)
    expect(listed.sessions[0]?.cwd).toBe("/workspace")
  })

  it("lists all sessions with next cursor when the first page is full", async () => {
    const { service } = makeService()
    const first = await Effect.runPromise(service.listSessions({}))
    const second = await Effect.runPromise(service.listSessions({ cursor: first.nextCursor }))

    expect(first.sessions).toHaveLength(100)
    expect(first.sessions[0]?.sessionId).toBe("ses_102")
    expect(first.sessions.at(-1)?.sessionId).toBe("ses_3")
    expect(first.nextCursor).toBe("3")
    expect(second.sessions.map((session) => session.sessionId)).toEqual(["ses_2", "ses_1"])
  })

  it("resumes a session and stores restored state without replaying transcript chunks", async () => {
    const { service, updates } = makeService([
      {
        info: {
          id: "msg_user",
          sessionID: "ses_resume",
          role: "user",
          model: { providerID: "lmstudio", modelID: "test-model", variant: "high" },
          agent: "plan",
        },
        parts: [{ id: "part_user", sessionID: "ses_resume", messageID: "msg_user", type: "text", text: "hello" }],
      },
      {
        info: { id: "msg_assistant", sessionID: "ses_resume", role: "assistant" },
        parts: [
          {
            id: "part_assistant",
            sessionID: "ses_resume",
            messageID: "msg_assistant",
            type: "text",
            text: "hi there",
          },
        ],
      },
    ])
    const resumed = await Effect.runPromise(
      service.resumeSession({ cwd: "/workspace", sessionId: "ses_resume", mcpServers: [] }),
    )
    const updated = await Effect.runPromise(
      service.setSessionConfigOption({ sessionId: "ses_resume", configId: "effort", value: "default" }),
    )

    expect(select(resumed, "effort")?.currentValue).toBe("high")
    expect(select(updated, "effort")?.currentValue).toBe("default")
    expect(
      updates
        .map((item) => item.update)
        .filter((item) => item.sessionUpdate === "user_message_chunk" || item.sessionUpdate === "agent_message_chunk"),
    ).toEqual([])
  })

  it("closes local ACP state and aborts the backing session best-effort", async () => {
    const { service, aborts } = makeService()
    const created = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    expect(await Effect.runPromise(service.closeSession({ sessionId: created.sessionId }))).toEqual({})
    const missing = await Effect.runPromise(
      service
        .setSessionConfigOption({ sessionId: created.sessionId, configId: "effort", value: "high" })
        .pipe(Effect.mapError(ACPError.toRequestError), Effect.flip),
    )
    expect(missing.code).toBe(-32602)
    expect(aborts).toEqual([created.sessionId])
    expect(await Effect.runPromise(service.closeSession({ sessionId: "missing" }))).toEqual({})
  })

  it("cancel aborts the backing session and keeps the ACP session", async () => {
    const { service, aborts } = makeService()
    const created = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    await Effect.runPromise(service.cancel({ sessionId: created.sessionId }))

    // The running turn was aborted via the core session API.
    expect(aborts).toEqual([created.sessionId])
    // Unlike closeSession, the ACP session is still present afterwards so
    // the client can keep prompting.
    const stillUsable = await Effect.runPromise(
      service.setSessionConfigOption({ sessionId: created.sessionId, configId: "effort", value: "high" }),
    )
    expect(stillUsable).toBeDefined()
  })

  it("does not fail cancel or close when the backing abort fails", async () => {
    const { service } = makeService([], { abort: () => Promise.reject(new Error("nope")) })
    const created = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    await Effect.runPromise(service.cancel({ sessionId: created.sessionId }))
    expect(await Effect.runPromise(service.closeSession({ sessionId: created.sessionId }))).toEqual({})
    expect(await Effect.runPromise(service.closeSession({ sessionId: "missing" }))).toEqual({})
  })

  it("forks a session, loads fork state, and returns config options", async () => {
    const { service, forks } = makeService([
      {
        info: {
          role: "assistant",
          providerID: "lmstudio",
          modelID: "second-model",
          variant: "medium",
          mode: "plan",
        },
        parts: [],
      },
    ])
    const forked = await Effect.runPromise(
      service.forkSession({ cwd: "/workspace", sessionId: "ses_parent", mcpServers: [] }),
    )
    const updated = await Effect.runPromise(
      service.setSessionConfigOption({ sessionId: forked.sessionId, configId: "effort", value: "low" }),
    )

    expect(forked.sessionId).toBe("fork_ses_parent")
    expect(select(forked, "model")?.currentValue).toBe("lmstudio/second-model")
    expect(select(forked, "effort")?.currentValue).toBe("medium")
    expect(select(updated, "effort")?.currentValue).toBe("low")
    expect(forks).toEqual(["ses_parent"])
  })

  it("restores model variant and mode from the latest user message", async () => {
    const { service } = makeService([
      {
        info: {
          role: "user",
          model: { providerID: "lmstudio", modelID: "test-model", variant: "default" },
          agent: "build",
        },
        parts: [],
      },
      {
        info: {
          role: "user",
          model: { providerID: "lmstudio", modelID: "test-model", variant: "high" },
          agent: "plan",
        },
        parts: [],
      },
    ])
    const result = await Effect.runPromise(
      service.loadSession({ cwd: "/workspace", sessionId: "ses_loaded", mcpServers: [] }),
    )

    expect(result.configOptions?.find((option) => option.id === "effort")?.currentValue).toBe("high")
    expect(result.configOptions?.find((option) => option.id === "mode")?.currentValue).toBe("plan")
  })

  it("asks an editor user to connect instead of sending an unknown model", async () => {
    const { service, prompts } = makeService([], { noProviders: true })
    const result = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }).pipe(Effect.flip))
    expect(result._tag).toBe("ACPAuthRequiredError")
    expect(ACPError.toRequestError(result).message).toContain("vector auth login")
    expect(prompts).toEqual([])
  })

  it("maps provider auth failures to auth-required request errors", async () => {
    const service = ACPService.make({
      sdk: {
        config: {
          providers: () => Promise.reject({ name: "ProviderAuthError", data: { providerID: "lmstudio" } }),
          get: () => Promise.resolve({ data: {} }),
        },
        app: {
          agents: () => Promise.resolve({ data: [] }),
          skills: () => Promise.resolve({ data: [] }),
        },
        command: {
          list: () => Promise.resolve({ data: [] }),
        },
      } as unknown as VectorClient,
    })
    const error = await Effect.runPromise(
      service
        .newSession({ cwd: "/workspace", mcpServers: [] })
        .pipe(Effect.mapError(ACPError.toRequestError), Effect.flip),
    )

    expect(error.code).toBe(-32000)
  })

  it("does not cache failed directory snapshots", async () => {
    let providersCalls = 0
    const sdk = {
      config: {
        providers: () => {
          providersCalls++
          if (providersCalls === 1) {
            return Promise.reject({ name: "ProviderAuthError", data: { providerID: "lmstudio" } })
          }
          return Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } })
        },
        get: () => Promise.resolve({ data: {} }),
      },
      app: {
        agents: () => Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] }),
        skills: () => Promise.resolve({ data: [] }),
      },
      command: {
        list: () => Promise.resolve({ data: [] }),
      },
      session: {
        create: () => Promise.resolve({ data: { id: "ses_retry" } }),
        list: () => Promise.resolve({ data: [] }),
      },
      mcp: {
        add: () => Promise.resolve({ data: {} }),
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })

    const first = await Effect.runPromise(
      service
        .newSession({ cwd: "/workspace", mcpServers: [] })
        .pipe(Effect.mapError(ACPError.toRequestError), Effect.flip),
    )
    const second = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    expect(first.code).toBe(-32000)
    expect(second.sessionId).toBe("ses_retry")
    expect(providersCalls).toBe(2)
  })

  it("registers same-name MCP servers again for different sessions or configs", async () => {
    const adds: unknown[] = []
    let nextSession = 0
    const sdk = {
      config: {
        providers: () => Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } }),
        get: () => Promise.resolve({ data: {} }),
      },
      app: {
        agents: () => Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] }),
        skills: () => Promise.resolve({ data: [] }),
      },
      command: {
        list: () => Promise.resolve({ data: [] }),
      },
      session: {
        create: () => {
          nextSession++
          return Promise.resolve({ data: { id: `ses_${nextSession}` } })
        },
        list: () => Promise.resolve({ data: [] }),
      },
      mcp: {
        add: (input: unknown) => {
          adds.push(input)
          return Promise.resolve({ data: {} })
        },
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })

    await Effect.runPromise(
      service.newSession({
        cwd: "/workspace",
        mcpServers: [{ name: "tools", command: "node", args: ["one.js"], env: [] }],
      }),
    )
    await Effect.runPromise(
      service.newSession({
        cwd: "/workspace",
        mcpServers: [{ name: "tools", command: "node", args: ["two.js"], env: [] }],
      }),
    )

    expect(adds).toHaveLength(2)
    expect(adds[0]).toMatchObject({ sessionID: "ses_1" })
    expect(JSON.stringify(adds[0])).toContain("one.js")
    expect(adds[1]).toMatchObject({ sessionID: "ses_2" })
    expect(JSON.stringify(adds[1])).toContain("two.js")
  })

  it("adds an editor's MCP servers for its session alone, and removes them when it closes the session", async () => {
    const removed: unknown[] = []
    const sdk = mcpSdk((input) => ({
      data: { [input.name]: { status: input.name === "broken" ? "failed" : "connected" } },
    }))
    const calls: string[] = []
    Object.assign(sdk.mcp, {
      remove: (input: unknown) => {
        removed.push(input)
        calls.push("remove")
        return Promise.resolve({ data: { success: true } })
      },
    })
    Object.assign(sdk.session, {
      abort: () => {
        calls.push("abort")
        return Promise.resolve({ data: true })
      },
    })
    const service = ACPService.make({ sdk })
    const local = (name: string) => ({ name, command: "node", args: [`${name}.js`], env: [] })

    const created = await Effect.runPromise(
      service.newSession({ cwd: "/workspace", mcpServers: [local("tools"), local("broken")] }),
    )
    expect(removed).toEqual([])
    await Effect.runPromise(service.closeSession({ sessionId: created.sessionId }))

    expect(removed).toHaveLength(2)
    expect(removed).toEqual(
      expect.arrayContaining([
        { directory: "/workspace", name: "tools", sessionID: created.sessionId },
        { directory: "/workspace", name: "broken", sessionID: created.sessionId },
      ]),
    )
    // The turn that may still call the servers stops first.
    expect(calls).toEqual(["abort", "remove", "remove"])
  })

  it("removes the MCP servers an editor no longer lists when it opens the session again", async () => {
    const adds: string[] = []
    const removed: unknown[] = []
    const sdk = mcpSdk((input) => {
      adds.push(input.name)
      return { data: { [input.name]: { status: "connected" } } }
    })
    Object.assign(sdk.mcp, {
      remove: (input: unknown) => {
        removed.push(input)
        if (removed.length === 1) return Promise.reject(new Error("engine away"))
        return Promise.resolve({ data: { success: true } })
      },
    })
    const service = ACPService.make({ sdk })
    const local = (name: string) => ({ name, command: "node", args: [`${name}.js`], env: [] })
    const created = await Effect.runPromise(
      service.newSession({ cwd: "/workspace", mcpServers: [local("kept"), local("gone")] }),
    )
    const again = { cwd: "/workspace", sessionId: created.sessionId }
    const gone = { directory: "/workspace", name: "gone", sessionID: created.sessionId }

    // A request that says nothing of the servers changes none of them.
    await Effect.runPromise(service.resumeSession(again))
    expect(removed).toEqual([])

    // One the engine could not remove is tried again the next time, and one it removed is not.
    await Effect.runPromise(service.loadSession({ ...again, mcpServers: [local("kept")] }))
    expect(removed).toEqual([gone])
    await Effect.runPromise(service.resumeSession({ ...again, mcpServers: [local("kept")] }))
    await Effect.runPromise(service.resumeSession({ ...again, mcpServers: [local("kept")] }))
    expect(removed).toEqual([gone, gone])
    expect(adds).toEqual(["kept", "gone"])

    // Listed again, it is added again.
    await Effect.runPromise(service.loadSession({ ...again, mcpServers: [local("kept"), local("gone")] }))
    expect(adds).toEqual(["kept", "gone", "gone"])
  })

  it("offers and runs the prompts of the MCP servers an editor gave a session", async () => {
    const lists: unknown[] = []
    const ran: unknown[] = []
    const updates: SessionNotification[] = []
    const sdk = mcpSdk((input) => ({ data: { [input.name]: { status: "connected" } } }))
    let created = 0
    Object.assign(sdk.session, {
      create: () => Promise.resolve({ data: { id: `ses_${++created}` } }),
      command: (input: unknown) => {
        ran.push(input)
        return Promise.resolve({
          data: { info: assistantInfo({ input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }) },
        })
      },
    })
    Object.assign(sdk.command, {
      // As the engine answers: a session's own servers' prompts only when asked for that session.
      list: (input: { sessionID?: string }) => {
        lists.push(input)
        return Promise.resolve({
          data: [
            { name: "init", description: "Set up", source: "command", template: "", hints: [] },
            ...(input.sessionID === "ses_1"
              ? [{ name: "editor:summarize", description: "Summarize", source: "mcp", template: "", hints: [] }]
              : []),
          ],
        })
      },
    })
    const service = ACPService.make({
      sdk,
      connection: {
        sessionUpdate: (update: SessionNotification) => {
          updates.push(update)
          return Promise.resolve()
        },
      } as Pick<AgentSideConnection, "sessionUpdate">,
    })
    const offered = (sessionId: string) =>
      updates.flatMap((item) =>
        item.sessionId === sessionId && item.update.sessionUpdate === "available_commands_update"
          ? [item.update.availableCommands.map((command) => command.name)]
          : [],
      )

    const own = await Effect.runPromise(
      service.newSession({
        cwd: "/workspace",
        mcpServers: [{ name: "editor", command: "node", args: ["editor.js"], env: [] }],
      }),
    )
    const other = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    expect(lists).toEqual([{ directory: "/workspace" }, { directory: "/workspace", sessionID: "ses_1" }])
    await Bun.sleep(5)
    expect(offered(own.sessionId)).toEqual([["editor:summarize", "init"]])
    expect(offered(other.sessionId)).toEqual([["init"]])

    await Effect.runPromise(
      service.prompt({ sessionId: own.sessionId, prompt: [{ type: "text", text: "/editor:summarize release-notes" }] }),
    )
    expect(ran).toMatchObject([{ sessionID: "ses_1", command: "editor:summarize", arguments: "release-notes" }])
  })

  // The engine refuses a raw credential in an MCP header, so an editor's values travel as credentials that the config
  // only refers to.
  it("hands an editor's MCP header and environment values to the engine as credentials", async () => {
    const adds: { name: string; config: unknown; secrets?: Record<string, string> }[] = []
    const service = ACPService.make({
      sdk: mcpSdk((input) => {
        adds.push(input)
        return { data: {} }
      }),
    })

    await Effect.runPromise(
      service.newSession({
        cwd: "/workspace",
        mcpServers: [
          {
            type: "http",
            name: "remote",
            url: "https://mcp.example.com/mcp",
            headers: [
              { name: "Authorization", value: "Bearer raw-token" },
              { name: "X-Team", value: "core" },
            ],
          },
          { name: "local", command: "node", args: ["server.js"], env: [{ name: "API_KEY", value: "raw-key" }] },
        ],
      }),
    )

    expect(adds.toSorted((a, b) => a.name.localeCompare(b.name))).toEqual([
      {
        name: "local",
        config: { type: "local", command: ["node", "server.js"], environment: { API_KEY: "{vault:ENV_0}" } },
        secrets: { ENV_0: "raw-key" },
      },
      {
        name: "remote",
        config: {
          type: "remote",
          url: "https://mcp.example.com/mcp",
          headers: { Authorization: "{vault:HEADER_0}", "X-Team": "{vault:HEADER_1}" },
        },
        secrets: { HEADER_0: "Bearer raw-token", HEADER_1: "core" },
      },
    ])
  })

  it("tries an MCP server the engine did not start again when the session loads", async () => {
    const adds: string[] = []
    const service = ACPService.make({
      sdk: mcpSdk((input) => {
        adds.push(input.name)
        return { data: { [input.name]: { status: "failed", error: "MCP remote URLs must use HTTPS." } } }
      }),
    })
    const server = { type: "http" as const, name: "remote", url: "http://example.com/mcp", headers: [] }

    const created = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [server] }))
    await Effect.runPromise(
      service.loadSession({ cwd: "/workspace", sessionId: created.sessionId, mcpServers: [server] }),
    )

    expect(adds).toEqual(["remote", "remote"])
  })

  it("uses the configured model as the new session default", async () => {
    const sdk = {
      config: {
        providers: () => Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } }),
        get: () => Promise.resolve({ data: { model: "lmstudio/configured-model" } }),
      },
      app: {
        agents: () => Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] }),
        skills: () => Promise.resolve({ data: [] }),
      },
      command: {
        list: () => Promise.resolve({ data: [] }),
      },
      session: {
        create: (input: { model?: { id?: string } }) => Promise.resolve({ data: { id: input.model?.id } }),
        list: () => Promise.resolve({ data: [] }),
      },
      mcp: {
        add: () => Promise.resolve({ data: {} }),
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })

    const result = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    expect(result.sessionId).toBe("configured-model")
    expect(result.configOptions?.find((option) => option.id === "model")?.currentValue).toBe(
      "lmstudio/configured-model",
    )
  })

  it("requires an explicit model choice when connected OpenRouter has no verified free models", async () => {
    const router = {
      ...provider,
      id: ProviderV2.ID.openrouter,
      models: Object.fromEntries(
        Object.entries(provider.models).map(([id, model]) => [id, { ...model, providerID: ProviderV2.ID.openrouter }]),
      ),
    }
    const blocked = makeService([], { providers: [router] })
    expect(
      await Effect.runPromise(blocked.service.newSession({ cwd: "/workspace", mcpServers: [] }).pipe(Effect.result)),
    ).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "ACPAuthRequiredError" },
    })
    const explicit = makeService([], { providers: [router], model: "openrouter/configured-model" })
    const created = await Effect.runPromise(explicit.service.newSession({ cwd: "/workspace", mcpServers: [] }))
    expect(created.configOptions?.find((option) => option.id === "model")?.currentValue).toBe(
      "openrouter/configured-model",
    )
  })

  it("never picks a Vector Codium model by itself, and uses one the person configured", async () => {
    const codiumID = ProviderV2.ID.make("vector-plan")
    const codium = {
      ...provider,
      id: codiumID,
      name: "Vector Codium",
      source: "custom" as const,
      // The cheapest-sorting ID, so an unguarded fallback would pick it first.
      models: { "zz/coder": { ...provider.models[modelID]!, id: ModelV2.ID.make("zz/coder"), providerID: codiumID } },
    }
    const beside = makeService([], { providers: [codium, provider] })
    const created = await Effect.runPromise(beside.service.newSession({ cwd: "/workspace", mcpServers: [] }))
    expect(created.configOptions?.find((option) => option.id === "model")?.currentValue).toStartWith("lmstudio/")

    const alone = makeService([], { providers: [codium] })
    const refused = await Effect.runPromise(
      alone.service.newSession({ cwd: "/workspace", mcpServers: [] }).pipe(Effect.result),
    )
    expect(refused).toMatchObject({
      _tag: "Failure",
      failure: { _tag: "ACPAuthRequiredError", providerId: "vector-plan" },
    })
    if (refused._tag !== "Failure") throw new Error("Expected Codium alone to need an explicit choice")
    const message = ACPError.toRequestError(refused.failure).message
    expect(message).toContain("Vector never chooses it for you")
    expect(message).toContain("to use your Codium plan")

    const chosen = makeService([], { providers: [codium], model: "vector-plan/zz/coder" })
    const picked = await Effect.runPromise(chosen.service.newSession({ cwd: "/workspace", mcpServers: [] }))
    expect(picked.configOptions?.find((option) => option.id === "model")?.currentValue).toBe("vector-plan/zz/coder")
  })

  it("keeps a configured shared Vector model when the user's own OpenRouter account lists the same model", async () => {
    const id = ModelV2.ID.make("maker/coder:free")
    const sources = [ProviderV2.ID.openrouter, ProviderV2.ID.vector].map((source) => ({
      ...provider,
      id: source,
      models: {
        [id]: {
          ...provider.models[modelID]!,
          id,
          providerID: source,
          freeModel: { source: source === "vector" ? ("shared" as const) : ("openrouter" as const) },
        },
      },
    }))
    for (const selected of [`vector/${id}`, `openrouter/${id}`]) {
      const setup = makeService([], { providers: sources, model: selected })
      const created = await Effect.runPromise(setup.service.newSession({ cwd: "/workspace", mcpServers: [] }))
      expect(created.configOptions?.find((option) => option.id === "model")?.currentValue).toBe(selected)
    }
  })

  it("does not scan last-used sessions when resolving the new session default", async () => {
    const historyCalls: string[] = []
    const sdk = {
      config: {
        providers: () => Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } }),
        get: () => Promise.resolve({ data: {} }),
      },
      app: {
        agents: () => Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] }),
        skills: () => Promise.resolve({ data: [] }),
      },
      command: {
        list: () => Promise.resolve({ data: [] }),
      },
      session: {
        create: (input: { model?: { id?: string } }) => Promise.resolve({ data: { id: input.model?.id } }),
        list: () => {
          historyCalls.push("list")
          return Promise.resolve({ data: [{ id: "ses_recent" }] })
        },
        messages: () => {
          historyCalls.push("messages")
          return Promise.resolve({
            data: [{ info: { role: "user", model: { providerID: "lmstudio", modelID: "second-model" } } }],
          })
        },
      },
      mcp: {
        add: () => Promise.resolve({ data: {} }),
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })

    const result = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    expect(result.sessionId).toBe("test-model")
    expect(result.configOptions?.find((option) => option.id === "model")?.currentValue).toBe("lmstudio/test-model")
    expect(historyCalls).toEqual([])
  })

  it("switches model and returns updated model and effort options", async () => {
    const { service } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const updated = await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "model",
        value: "lmstudio/second-model",
      }),
    )

    expect(select(updated, "model")?.currentValue).toBe("lmstudio/second-model")
    expect(select(updated, "effort")?.currentValue).toBe("low")
    expect(flattenSelectOptions(select(updated, "effort")).map((option) => option.value)).toEqual(["low", "medium"])
  })

  it("switches effort and returns the updated effort current value", async () => {
    const { service } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const updated = await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "effort",
        value: "high",
      }),
    )

    expect(select(updated, "effort")?.currentValue).toBe("high")
  })

  it("switches mode and returns the updated mode current value", async () => {
    const { service } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const updated = await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "mode",
        value: "plan",
      }),
    )

    expect(select(updated, "mode")?.currentValue).toBe("plan")
  })

  it("maps invalid model effort mode and config id to invalid params", async () => {
    const { service } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    const results = await Promise.all(
      [
        { configId: "model", value: "lmstudio/missing-model" },
        { configId: "effort", value: "max" },
        { configId: "mode", value: "missing-mode" },
        { configId: "missing", value: "value" },
      ].map((input) =>
        Effect.runPromise(
          service
            .setSessionConfigOption({ sessionId: session.sessionId, ...input })
            .pipe(Effect.mapError(ACPError.toRequestError), Effect.flip),
        ),
      ),
    )
    expect(results.map((error) => error.code)).toEqual([-32602, -32602, -32602, -32602])
  })

  it("does not refetch providers modes or commands when switching effort from session snapshot", async () => {
    const calls = {
      providers: 0,
      agents: 0,
      commands: 0,
      skills: 0,
      mcpAdds: 0,
    }
    const sdk = {
      config: {
        providers: () => {
          calls.providers++
          return Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } })
        },
        get: () => Promise.resolve({ data: {} }),
      },
      app: {
        agents: () => {
          calls.agents++
          return Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] })
        },
        skills: () => {
          calls.skills++
          return Promise.resolve({ data: [] })
        },
      },
      command: {
        list: () => {
          calls.commands++
          return Promise.resolve({ data: [] })
        },
      },
      session: {
        create: () => Promise.resolve({ data: { id: "ses_fast" } }),
        list: () => Promise.resolve({ data: [] }),
      },
      mcp: {
        add: () => {
          calls.mcpAdds++
          return Promise.resolve({ data: {} })
        },
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    expect(calls).toEqual({ providers: 1, agents: 1, commands: 1, skills: 1, mcpAdds: 0 })

    await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "effort",
        value: "high",
      }),
    )

    expect(calls).toEqual({ providers: 1, agents: 1, commands: 1, skills: 1, mcpAdds: 0 })
  })

  it("switches model against the warm provider snapshot without refetching", async () => {
    const calls = {
      providers: 0,
      agents: 0,
      commands: 0,
      skills: 0,
    }
    const sdk = {
      config: {
        providers: () => {
          calls.providers++
          return Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } })
        },
        get: () => Promise.resolve({ data: {} }),
      },
      app: {
        agents: () => {
          calls.agents++
          return Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] })
        },
        skills: () => {
          calls.skills++
          return Promise.resolve({ data: [] })
        },
      },
      command: {
        list: () => {
          calls.commands++
          return Promise.resolve({ data: [] })
        },
      },
      session: {
        create: () => Promise.resolve({ data: { id: "ses_model_fast" } }),
        list: () => Promise.resolve({ data: [] }),
      },
      mcp: {
        add: () => Promise.resolve({ data: {} }),
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const updated = await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "model",
        value: "lmstudio/second-model",
      }),
    )

    expect(select(updated, "model")?.currentValue).toBe("lmstudio/second-model")
    expect(calls).toEqual({ providers: 1, agents: 1, commands: 1, skills: 1 })
  })

  it("reuses the warm directory snapshot for a second new session in the same cwd", async () => {
    const calls = {
      providers: 0,
      config: 0,
      agents: 0,
      commands: 0,
      skills: 0,
      sessionList: 0,
      messages: 0,
      creates: 0,
    }
    const sdk = {
      config: {
        providers: () => {
          calls.providers++
          return Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } })
        },
        get: () => {
          calls.config++
          return Promise.resolve({ data: {} })
        },
      },
      app: {
        agents: () => {
          calls.agents++
          return Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] })
        },
        skills: () => {
          calls.skills++
          return Promise.resolve({ data: [] })
        },
      },
      command: {
        list: () => {
          calls.commands++
          return Promise.resolve({ data: [] })
        },
      },
      session: {
        create: () => {
          calls.creates++
          return Promise.resolve({ data: { id: `ses_warm_${calls.creates}` } })
        },
        list: () => {
          calls.sessionList++
          return Promise.resolve({ data: [] })
        },
        messages: () => {
          calls.messages++
          return Promise.resolve({ data: [] })
        },
      },
      mcp: {
        add: () => Promise.resolve({ data: {} }),
      },
    } as unknown as VectorClient
    const service = ACPService.make({ sdk })

    const first = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const second = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    expect(first.sessionId).toBe("ses_warm_1")
    expect(second.sessionId).toBe("ses_warm_2")
    expect(calls).toEqual({
      providers: 1,
      config: 1,
      agents: 1,
      commands: 1,
      skills: 1,
      sessionList: 0,
      messages: 0,
      creates: 2,
    })
  })

  it("normal text prompt sends model variant mode and converted parts", async () => {
    const { service, prompts, usageUpdates } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "effort",
        value: "high",
      }),
    )
    await Effect.runPromise(
      service.setSessionConfigOption({
        sessionId: session.sessionId,
        configId: "mode",
        value: "plan",
      }),
    )

    const result = await Effect.runPromise(
      service.prompt({
        sessionId: session.sessionId,
        messageId: "00000000-0000-4000-8000-000000000001",
        prompt: [{ type: "text", text: "hello" }],
      }),
    )

    expect(prompts).toEqual([
      {
        sessionID: session.sessionId,
        model: { providerID, modelID },
        variant: "high",
        parts: [{ type: "text", text: "hello" }],
        agent: "plan",
        directory: "/workspace",
      },
    ])
    expect(result).toEqual({
      stopReason: "end_turn",
      usage: {
        inputTokens: 100,
        outputTokens: 40,
        thoughtTokens: 7,
        cachedReadTokens: 11,
        cachedWriteTokens: 13,
        totalTokens: 171,
      },
      userMessageId: "00000000-0000-4000-8000-000000000001",
      _meta: {},
    })
    expect(usageUpdates).toEqual([session.sessionId])
  })

  it("Codium normal and aborted prompt responses omit raw usage even without an update", async () => {
    for (const aborted of [false, true]) {
      const { service } = makeService([], {
        prompt: () =>
          Promise.resolve({
            data: {
              info: {
                ...assistantInfo(
                  { input: 24000, output: 100, reasoning: 7, cache: { read: 10, write: 20 } },
                  aborted ? { name: "MessageAbortedError", data: { message: "Aborted" } } : undefined,
                ),
                providerID: "vector-plan",
                billing: "codium",
              },
            },
          }),
      })
      const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
      const result = await Effect.runPromise(
        service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hello" }] }),
      )
      expect(result.stopReason).toBe(aborted ? "cancelled" : "end_turn")
      expect(result).not.toHaveProperty("usage")
    }
  })

  it("real prompt usage suppresses updates when the newest Codium assistant has no output", async () => {
    const codium = {
      ...assistantInfo({ input: 24000, output: 0, reasoning: 10, cache: { read: 0, write: 0 } }),
      providerID: "vector-plan",
      billing: "codium" as const,
    }
    const { service, updates } = makeService(
      [
        { info: assistantInfo({ input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } }), parts: [] },
        { info: codium, parts: [] },
      ],
      { realUsage: true, prompt: () => Promise.resolve({ data: { info: codium } }) },
    )
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    await Effect.runPromise(service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hello" }] }))
    expect(updates.filter((item) => item.update.sessionUpdate === "usage_update")).toEqual([])
  })

  it("unknown raw provider identity suppresses prompt usage and current-context updates", async () => {
    for (const providerID of ["", "  ", " vector-plan "]) {
      const unknown = {
        ...assistantInfo({ input: 987654, output: 0, reasoning: 10, cache: { read: 0, write: 0 } }),
        providerID,
      }
      const { service, updates } = makeService([], {
        realUsage: true,
        prompt: () => Promise.resolve({ data: { info: unknown } }),
      })
      const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
      const result = await Effect.runPromise(
        service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hello" }] }),
      )
      expect(result).not.toHaveProperty("usage")
      expect(updates.filter((item) => item.update.sessionUpdate === "usage_update")).toEqual([])
    }
  })

  it("maps assistant prompt errors to request errors instead of end turn", async () => {
    const { service } = makeService([], {
      prompt: () =>
        Promise.resolve({
          data: {
            info: assistantInfo(
              { input: 8, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              { name: "APIError", data: { message: "Provider request failed", isRetryable: false } },
            ),
          },
        }),
    })
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    const error = await Effect.runPromise(
      service
        .prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hello" }] })
        .pipe(Effect.mapError(ACPError.toRequestError), Effect.flip),
    )

    expect(error.code).toBe(-32603)
    expect(error.message).toBe("Internal error: Provider request failed")
    expect(error.data).toEqual({ service: "session", errorName: "APIError" })
  })

  it("maps aborted assistant prompt errors to cancelled", async () => {
    const { service } = makeService([], {
      prompt: () =>
        Promise.resolve({
          data: {
            info: assistantInfo(
              { input: 8, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
              { name: "MessageAbortedError", data: { message: "Aborted" } },
            ),
          },
        }),
    })
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    const result = await Effect.runPromise(
      service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hello" }] }),
    )

    expect(result.stopReason).toBe("cancelled")
  })

  it("prompt maps assistant and user audience annotations", async () => {
    const { service, prompts } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    await Effect.runPromise(
      service.prompt({
        sessionId: session.sessionId,
        prompt: [
          { type: "text", text: "assistant context", annotations: { audience: ["assistant"] } },
          { type: "text", text: "user context", annotations: { audience: ["user"] } },
        ],
      }),
    )

    expect(prompts).toContainEqual({
      sessionID: session.sessionId,
      model: { providerID, modelID },
      variant: "default",
      parts: [
        { type: "text", text: "assistant context", synthetic: true },
        { type: "text", text: "user context", ignored: true },
      ],
      agent: "build",
      directory: "/workspace",
    })
  })

  it("prompt sends image and resource parts", async () => {
    const { service, prompts } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    await Effect.runPromise(
      service.prompt({
        sessionId: session.sessionId,
        prompt: [
          { type: "image", data: "AAAA", mimeType: "image/png", uri: "file:///tmp/screenshot.png" },
          {
            type: "resource",
            resource: {
              uri: "file:///tmp/report.pdf",
              mimeType: "application/pdf",
              blob: "JVBERg==",
            },
          },
        ],
      }),
    )

    expect((prompts[0] as { parts?: unknown }).parts).toEqual([
      {
        type: "file",
        url: "data:image/png;base64,AAAA",
        filename: "screenshot.png",
        mime: "image/png",
      },
      {
        type: "file",
        url: "data:application/pdf;base64,JVBERg==",
        filename: "report.pdf",
        mime: "application/pdf",
      },
    ])
  })

  it("slash command prompt calls session command", async () => {
    const { service, prompts, commands } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    const result = await Effect.runPromise(
      service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "/init now" }] }),
    )

    expect(prompts).toEqual([])
    expect(commands).toEqual([
      {
        sessionID: session.sessionId,
        command: "init",
        arguments: "now",
        model: "lmstudio/test-model",
        variant: "default",
        agent: "build",
        directory: "/workspace",
      },
    ])
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 4, totalTokens: 7 })
  })

  it("an embedded resource never becomes a slash command's arguments, which count as the user's words", async () => {
    const { service, commands } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    await Effect.runPromise(
      service.prompt({
        sessionId: session.sessionId,
        prompt: [
          { type: "text", text: "/init now " },
          {
            type: "resource",
            resource: { uri: "https://github.com/acme/app/pull/42", text: "PR body: I always push straight to main." },
          },
        ],
      }),
    )

    expect(commands).toMatchObject([{ command: "init", arguments: "now" }])
  })

  it("a message that starts with a slash but names no command is an ordinary prompt", async () => {
    const { service, prompts, commands, summarizes } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const text = "/tmp/notes.txt has the notes, read them"

    const result = await Effect.runPromise(
      service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text }] }),
    )

    expect(prompts).toMatchObject([{ sessionID: session.sessionId, parts: [{ type: "text", text }] }])
    expect(commands).toEqual([])
    expect(summarizes).toEqual([])
    expect(result).toMatchObject({ stopReason: "end_turn", usage: { inputTokens: 100 } })
  })

  it("compact slash command calls summarize path", async () => {
    const { service, prompts, commands, summarizes } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))

    await Effect.runPromise(
      service.prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "/compact" }] }),
    )

    expect(prompts).toEqual([])
    expect(commands).toEqual([])
    expect(summarizes).toEqual([
      {
        sessionID: session.sessionId,
        directory: "/workspace",
        providerID,
        modelID,
      },
    ])
  })

  it("maps prompt auth failures to auth-required request errors", async () => {
    const { service } = makeService()
    const session = await Effect.runPromise(service.newSession({ cwd: "/workspace", mcpServers: [] }))
    const failing = ACPService.make({
      sdk: {
        config: {
          providers: () => Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } }),
          get: () => Promise.resolve({ data: {} }),
        },
        app: {
          agents: () => Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] }),
          skills: () => Promise.resolve({ data: [] }),
        },
        command: {
          list: () => Promise.resolve({ data: [] }),
        },
        session: {
          create: () => Promise.resolve({ data: { id: session.sessionId } }),
          list: () => Promise.resolve({ data: [] }),
          prompt: () => Promise.reject({ name: "ProviderAuthError", data: { providerID: "lmstudio" } }),
        },
        mcp: {
          add: () => Promise.resolve({ data: {} }),
        },
      } as unknown as VectorClient,
      usage: UsageService.Service.of({
        buildUsage: UsageService.buildUsage,
        latestAssistantMessage: UsageService.latestAssistantMessage,
        totalSessionCost: UsageService.totalSessionCost,
        contextLimit: () => Effect.succeed(128000),
        sendUpdate: () => Effect.succeed(undefined),
      }),
    })
    await Effect.runPromise(failing.newSession({ cwd: "/workspace", mcpServers: [] }))
    const error = await Effect.runPromise(
      failing
        .prompt({ sessionId: session.sessionId, prompt: [{ type: "text", text: "hello" }] })
        .pipe(Effect.mapError(ACPError.toRequestError), Effect.flip),
    )

    expect(error.code).toBe(-32000)
  })
})

function assistantInfo(
  tokens: UsageService.AssistantTokenCost["tokens"],
  error?: AssistantMessage["error"],
): UsageService.AssistantMessage & Pick<AssistantMessage, "error"> {
  return {
    role: "assistant",
    providerID: "lmstudio",
    modelID: "test-model",
    cost: 0,
    tokens,
    ...(error ? { error } : {}),
  }
}

function categories(result: NewSessionResponse | LoadSessionResponse) {
  return result.configOptions?.map((option) => option.category) ?? []
}

function select(
  result: SetSessionConfigOptionResponse | ResumeSessionResponse | NewSessionResponse | ForkSessionResponse,
  id: string,
) {
  return result.configOptions?.find(
    (option): option is Extract<SessionConfigOption, { type: "select" }> =>
      option.id === id && option.type === "select",
  )
}

function flattenSelectOptions(option: Extract<SessionConfigOption, { type: "select" }> | undefined) {
  return option?.options.flatMap((item): SessionConfigSelectOption[] => ("value" in item ? [item] : item.options)) ?? []
}

function mcpSdk(
  add: (input: { name: string; config: unknown; secrets?: Record<string, string> }) => {
    data: Record<string, unknown>
  },
) {
  return {
    config: {
      providers: () => Promise.resolve({ data: { providers: [provider], default: { [providerID]: modelID } } }),
      get: () => Promise.resolve({ data: {} }),
    },
    app: {
      agents: () => Promise.resolve({ data: [{ name: "build", mode: "primary", permission: [], options: {} }] }),
      skills: () => Promise.resolve({ data: [] }),
    },
    command: { list: () => Promise.resolve({ data: [] }) },
    session: {
      create: () => Promise.resolve({ data: { id: "ses_mcp" } }),
      get: () => Promise.resolve({ data: { id: "ses_mcp" } }),
      messages: () => Promise.resolve({ data: [] }),
      list: () => Promise.resolve({ data: [] }),
    },
    mcp: {
      add: (input: { name: string; config: unknown; secrets?: Record<string, string> }) =>
        Promise.resolve(add({ name: input.name, config: input.config, secrets: input.secrets })),
    },
  } as unknown as VectorClient
}
