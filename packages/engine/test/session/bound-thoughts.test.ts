import { afterEach, describe, expect, test } from "bun:test"
import path from "node:path"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { Global } from "@vectordevai/core/global"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { LSP } from "@/lsp/lsp"
import { MCP } from "@/mcp"
import { ProviderTransform } from "@/provider/transform"
import { SessionAdmission } from "@/session/admission"
import { SessionCompaction } from "@/session/compaction"
import { SessionPrompt } from "@/session/prompt"
import { MessageID, type SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionSummary } from "@/session/summary"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// The newer models of Anthropic sign each thought over everything sent before it, and refuse a request that brings one
// back behind anything else. The stand-in here does the same, in Anthropic's own format and in those of OpenRouter,
// GitHub Copilot and Vercel's AI Gateway.
// https://platform.claude.com/docs/en/build-with-claude/preserved-thinking/prefix-checks

afterEach(disposeAllInstances)

const summaryLayer = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: () => Effect.void,
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)

const lspLayer = Layer.succeed(
  LSP.Service,
  LSP.Service.of({
    init: () => Effect.void,
    status: () => Effect.succeed([]),
    hasClients: () => Effect.succeed(false),
    touchFile: () => Effect.void,
    diagnostics: () => Effect.succeed({}),
    hover: () => Effect.succeed([]),
    definition: () => Effect.succeed([]),
    references: () => Effect.succeed([]),
    implementation: () => Effect.succeed([]),
    documentSymbol: () => Effect.succeed([]),
    workspaceSymbol: () => Effect.succeed([]),
    prepareCallHierarchy: () => Effect.succeed([]),
    incomingCalls: () => Effect.succeed([]),
    outgoingCalls: () => Effect.succeed([]),
  }),
)

const mcpLayer = Layer.succeed(
  MCP.Service,
  MCP.Service.of({
    snapshot: () => Effect.succeed({}),
    status: () => Effect.succeed({}),
    clients: () => Effect.succeed({}),
    instructions: () => Effect.succeed([]),
    tools: () => Effect.succeed({}),
    cloudTools: () => Effect.succeed({}),
    prompts: () => Effect.succeed({}),
    resources: () => Effect.succeed({}),
    resourceTemplates: () => Effect.succeed({}),
    add: () => Effect.succeed({ status: { status: "disabled" as const } }),
    remove: () => Effect.void,
    connect: () => Effect.void,
    disconnect: () => Effect.void,
    getPrompt: () => Effect.succeed(undefined),
    readResource: () => Effect.succeed(undefined),
    startAuth: () => Effect.die("unexpected MCP auth"),
    authenticate: () => Effect.die("unexpected MCP auth"),
    finishAuth: () => Effect.die("unexpected MCP auth"),
    removeAuth: () => Effect.void,
    supportsOAuth: () => Effect.succeed(false),
    hasStoredTokens: () => Effect.succeed(false),
    getAuthStatus: () => Effect.succeed("not_authenticated" as const),
  }),
)

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([SessionPrompt.node, Session.node, SessionCompaction.node, EventV2.node]), [
    [SessionSummary.node, summaryLayer],
    [LSP.node, lspLayer],
    [MCP.node, mcpLayer],
  ]),
)

const REFUSAL =
  'messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to "drop_block".'

type Wire = "anthropic" | "openrouter" | "copilot" | "gateway"
type Json = Record<string, any>
type Seen = { thoughts: number; refused: boolean; summary: boolean }

const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(plain)
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => (key.endsWith("cache_control") ? [] : [[key, plain(item)]])),
  )
}

const provider = (wire: Wire) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const signed = new Map<string, string>()
      const seen: Seen[] = []
      const state = { steps: 0, refuse: undefined as string | undefined, inStream: false }
      const refusal = (message: string) =>
        Response.json(
          wire === "anthropic" || wire === "gateway"
            ? { type: "error", error: { type: "invalid_request_error", message } }
            : {
                error: {
                  code: 400,
                  message: "Provider returned error",
                  metadata: { raw: JSON.stringify({ message }) },
                },
              },
          { status: 400 },
        )
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        async fetch(request) {
          // What it serves, which nobody told it.
          if (request.method === "GET") return Response.json({ data: [] })
          const body = (await request.json()) as Json
          const messages = (body.messages ?? body.prompt) as Json[]
          const before = (count: number) =>
            JSON.stringify(plain([body.system ?? null, body.tools ?? null, messages.slice(0, count)]))
          const thoughts = messages.flatMap((message, index) =>
            signatures(wire, message).map((signature) => ({ signature, index })),
          )
          const moved = thoughts.some((thought) => signed.get(thought.signature) !== before(thought.index))
          const summary = JSON.stringify(messages.at(-1)).includes("anchored summary")
          const refused = state.refuse ?? (moved ? REFUSAL : undefined)
          seen.push({ thoughts: thoughts.length, refused: refused !== undefined, summary })
          if (refused && state.inStream)
            return new Response(
              wire === "anthropic"
                ? `event: error\ndata: ${JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: refused } })}\n\n`
                : `data: ${JSON.stringify({ error: { code: 400, message: refused } })}\n\n`,
              { headers: { "content-type": "text/event-stream" } },
            )
          if (refused) return refusal(refused)
          const signature = `signature-${seen.length}`
          signed.set(signature, before(messages.length))
          const tool = state.steps > 0 ? { command: `echo ${state.steps--}`, description: "Say a number" } : undefined
          const text = summary ? "## Goal\nThe summary" : `Answer ${seen.length}`
          return new Response(writes[wire]({ signature, tool, text, id: `call_${seen.length}` }), {
            headers: { "content-type": "text/event-stream" },
          })
        },
      })
      return { url: `http://127.0.0.1:${server.port}/v1`, seen, state, server }
    }),
    (input) => Effect.promise(() => input.server.stop(true)),
  )

function signatures(wire: Wire, message: Json): string[] {
  if (wire === "openrouter") return ((message.reasoning_details ?? []) as Json[]).map((part) => part.signature)
  if (wire === "copilot") return message.reasoning_opaque ? [message.reasoning_opaque] : []
  const content = Array.isArray(message.content) ? (message.content as Json[]) : []
  if (wire === "anthropic") return content.flatMap((part) => (part.type === "thinking" ? [part.signature] : []))
  return content.flatMap((part) => part.providerOptions?.anthropic?.signature ?? [])
}

type Answer = { signature: string; tool?: Json; text: string; id: string }

function anthropic(input: Answer) {
  const event = (type: string, rest: Json) => `event: ${type}\ndata: ${JSON.stringify({ type, ...rest })}\n\n`
  const block = (index: number, start: Json, deltas: Json[]) =>
    [
      event("content_block_start", { index, content_block: start }),
      ...deltas.map((delta) => event("content_block_delta", { index, delta })),
      event("content_block_stop", { index }),
    ].join("")
  return [
    event("message_start", {
      message: {
        id: "message",
        type: "message",
        role: "assistant",
        model: "claude",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    }),
    block(0, { type: "thinking", thinking: "", signature: "" }, [
      { type: "thinking_delta", thinking: `Thought ${input.signature}` },
      { type: "signature_delta", signature: input.signature },
    ]),
    input.tool
      ? block(1, { type: "tool_use", id: input.id, name: "bash", input: {} }, [
          { type: "input_json_delta", partial_json: JSON.stringify(input.tool) },
        ])
      : block(1, { type: "text", text: "" }, [{ type: "text_delta", text: input.text }]),
    event("message_delta", {
      delta: { stop_reason: input.tool ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 5 },
    }),
    event("message_stop", {}),
  ].join("")
}

function openrouter(input: Answer) {
  const chunk = (delta: Json, finish?: string) =>
    `data: ${JSON.stringify({
      id: "completion",
      model: "claude",
      object: "chat.completion.chunk",
      created: 1,
      choices: [{ index: 0, delta, finish_reason: finish ?? null }],
      ...(finish ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } : {}),
    })}\n\n`
  const thought = `Thought ${input.signature}`
  return [
    chunk({
      role: "assistant",
      content: "",
      reasoning: thought,
      reasoning_details: [
        { type: "reasoning.text", text: thought, signature: input.signature, format: "anthropic-claude-v1", index: 0 },
      ],
    }),
    input.tool
      ? chunk({
          tool_calls: [
            {
              index: 0,
              id: input.id,
              type: "function",
              function: { name: "bash", arguments: JSON.stringify(input.tool) },
            },
          ],
        })
      : chunk({ content: input.text }),
    chunk({}, input.tool ? "tool_calls" : "stop"),
    "data: [DONE]\n\n",
  ].join("")
}

function copilot(input: Answer) {
  const chunk = (delta: Json, finish?: string) =>
    `data: ${JSON.stringify({
      id: "completion",
      model: "claude",
      object: "chat.completion.chunk",
      created: 1,
      choices: [{ index: 0, delta, finish_reason: finish ?? null }],
      ...(finish ? { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } } : {}),
    })}\n\n`
  const call = { index: 0, id: input.id, type: "function" }
  return [
    chunk({ role: "assistant", reasoning_text: `Thought ${input.signature}` }),
    chunk({ reasoning_opaque: input.signature }),
    input.tool
      ? chunk({ tool_calls: [{ ...call, function: { name: "bash", arguments: JSON.stringify(input.tool) } }] })
      : chunk({ content: input.text }),
    chunk({}, input.tool ? "tool_calls" : "stop"),
    "data: [DONE]\n\n",
  ].join("")
}

function gateway(input: Answer) {
  const signed = { anthropic: { signature: input.signature } }
  return [
    { type: "stream-start", warnings: [] },
    { type: "reasoning-start", id: "0" },
    { type: "reasoning-delta", id: "0", delta: `Thought ${input.signature}` },
    { type: "reasoning-delta", id: "0", delta: "", providerMetadata: signed },
    { type: "reasoning-end", id: "0" },
    ...(input.tool
      ? [{ type: "tool-call", toolCallId: input.id, toolName: "bash", input: JSON.stringify(input.tool) }]
      : [
          { type: "text-start", id: "1" },
          { type: "text-delta", id: "1", delta: input.text },
          { type: "text-end", id: "1" },
        ]),
    {
      type: "finish",
      finishReason: { unified: input.tool ? "tool-calls" : "stop", raw: "end" },
      usage: { inputTokens: { total: 10 }, outputTokens: { total: 5 } },
    },
  ]
    .map((part) => `data: ${JSON.stringify(part)}\n\n`)
    .join("")
}

const writes = { anthropic, openrouter, copilot, gateway }
const packages = {
  anthropic: "@ai-sdk/anthropic",
  openrouter: "@openrouter/ai-sdk-provider",
  copilot: "@ai-sdk/github-copilot",
  gateway: "@ai-sdk/gateway",
}

const model = { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("claude") }

const setup = Effect.fn("test.boundThoughts")(function* (wire: Wire, id?: string) {
  const instance = yield* TestInstance
  const fake = yield* provider(wire)
  const file = path.join(instance.directory, "vector.json")
  yield* Effect.promise(() =>
    Bun.write(
      file,
      JSON.stringify({
        $schema: "https://vectordev.ai/config.json",
        formatter: false,
        lsp: false,
        permission: "allow",
        provider: {
          lmstudio: {
            name: "Test",
            id: "lmstudio",
            env: [],
            npm: packages[wire],
            options: { apiKey: "test-key", baseURL: fake.url, concurrency: 64 },
            models: {
              claude: {
                id: id ?? (wire === "anthropic" ? "claude-opus-5-5" : "anthropic/claude-opus-5.5"),
                name: "Claude",
                attachment: false,
                reasoning: true,
                temperature: false,
                tool_call: true,
                release_date: "2026-01-01",
                limit: { context: 100_000, output: 10_000 },
                // OpenRouter's free models are offered another way.
                cost: { input: 5, output: 25 },
                options: {},
              },
            },
          },
        },
      }),
    ),
  )
  const snapshot = yield* Effect.promise(() => WorkspaceTrust.snapshot(instance.directory, [file]))
  yield* Effect.promise(() => WorkspaceTrust.approve(Global.Path.state, snapshot))
  const prompt = yield* SessionPrompt.Service
  const sessions = yield* Session.Service
  const chat = yield* sessions.create({ title: "Signed thoughts" })
  const send = Effect.fnUntraced(function* (text: string, input?: { agent?: string; steps?: number }) {
    fake.state.steps = input?.steps ?? 0
    return yield* prompt.prompt({
      sessionID: chat.id,
      model,
      agent: input?.agent ?? "build",
      parts: [{ type: "text", text }],
    })
  })
  return { ...fake, chat, send }
})

const thoughts = (sessionID: SessionID) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    return (yield* sessions.messages({ sessionID })).flatMap((message) =>
      message.parts.filter((part): part is SessionV1.ReasoningPart => part.type === "reasoning"),
    )
  })

const reword = (sessionID: SessionID, text = "Say 3 numbers") =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const part = (yield* sessions.messages({ sessionID }))[0]?.parts.find((item) => item.type === "text")
    if (!part) throw new Error("the first message has no text")
    yield* sessions.updatePart({ ...part, text })
  })

const said = (message: SessionV1.WithParts) => message.parts.find((part) => part.type === "text")?.text

test("which models bind a thought to what stands before it", () => {
  const binds = (id: string) => ProviderTransform.bindsThoughts({ api: { id } })
  expect(
    [
      "claude-opus-5-5",
      "claude-sonnet-5-5@20260901",
      "anthropic.claude-haiku-5-5-20260901-v1:0",
      "anthropic/claude-opus-5.6",
      "claude-5.5-opus",
      "claude-fable-5-1",
      "claude-opus-6",
    ].filter((id) => !binds(id)),
  ).toEqual([])
  expect(
    [
      "claude-opus-5",
      "claude-opus-5-20260301",
      "claude-opus-4-20250514",
      "claude-opus-4-8",
      "claude-haiku-4-5-20251001",
      "claude-3-5-sonnet-20241022",
      "claude-3-opus-latest",
      "claude-fable-5",
      "gpt-5.5",
    ].filter(binds),
  ).toEqual([])
})

for (const wire of ["anthropic", "openrouter", "copilot", "gateway"] as const)
  describe(`signed thoughts (${wire})`, () => {
    it.instance(
      "a step whose signed thoughts are refused is sent once more without them, and no later step is refused",
      () =>
        Effect.gen(function* () {
          const { seen, chat, send } = yield* setup(wire)
          yield* send("Say three numbers", { steps: 3 })
          expect(seen.map((item) => item.thoughts)).toEqual([0, 1, 2, 3])
          expect(seen.some((item) => item.refused)).toBe(false)

          // Anything that changes in front of the thoughts will do: here the message they were written for.
          yield* reword(chat.id)
          const next = yield* send("Say the next number", { steps: 2 })
          expect(next.info.role === "assistant" && next.info.error).toBeFalsy()
          expect(said(next)).toStartWith("Answer")
          // Refused once with the four thoughts, then sent without. The steps after it bring back the new ones.
          expect(seen.slice(4).map((item) => [item.thoughts, item.refused])).toEqual([
            [4, true],
            [0, false],
            [1, false],
            [2, false],
          ])
          yield* send("And the one after")
          expect(seen.slice(8)).toEqual([{ thoughts: 3, refused: false, summary: false }])

          // The person still reads every thought.
          expect((yield* thoughts(chat.id)).map((part) => part.text)).toEqual(
            [1, 2, 3, 4, 6, 7, 8, 9].map((index) => `Thought signature-${index}`),
          )
        }),
      { git: true },
      60_000,
    )
    if (wire === "copilot" || wire === "gateway") return

    it.instance(
      "a refusal that comes inside the stream is handled the same way",
      () =>
        Effect.gen(function* () {
          const { seen, state, chat, send } = yield* setup(wire)
          yield* send("Say two numbers", { steps: 2 })
          yield* reword(chat.id)
          state.inStream = true
          expect(said(yield* send("Say the next number"))).toStartWith("Answer")
          expect(seen.slice(3).map((item) => [item.thoughts, item.refused])).toEqual([
            [3, true],
            [0, false],
          ])
        }),
      { git: true },
      60_000,
    )

    it.instance(
      "a summary and the steps after it are never refused",
      () =>
        Effect.gen(function* () {
          const { seen, chat, send } = yield* setup(wire)
          yield* send("Say three numbers", { steps: 3 })
          yield* send("Say another", { steps: 1 })
          const compaction = yield* SessionCompaction.Service
          const prompt = yield* SessionPrompt.Service
          yield* compaction.create({ sessionID: chat.id, agent: "build", model, auto: false })
          yield* prompt.loop({ sessionID: chat.id })
          const summary = (yield* (yield* Session.Service).messages({ sessionID: chat.id })).find(
            (message) => message.info.role === "assistant" && message.info.summary === true,
          )
          expect(summary && said(summary)).toContain("The summary")
          expect(seen.at(-1)).toEqual({ thoughts: 0, refused: false, summary: true })

          // The newest steps are kept word for word behind the summary, their thoughts and the summary's own without a
          // signature. What is written from here on is brought back as before.
          const answer = yield* send("Go on", { steps: 2 })
          expect(said(answer)).toStartWith("Answer")
          expect(seen.slice(-3)).toEqual([0, 1, 2].map((thoughts) => ({ thoughts, refused: false, summary: false })))
          expect(seen.some((item) => item.refused)).toBe(false)
          // Nothing stored was changed for it.
          expect((yield* thoughts(chat.id)).filter((part) => part.metadata).length).toBe(10)
        }),
      { git: true },
      60_000,
    )

    it.instance(
      "agents that take turns get their own thoughts back and are not refused",
      () =>
        Effect.gen(function* () {
          const { seen, send } = yield* setup(wire)
          yield* send("Say two numbers", { steps: 2 })
          yield* send("Plan the next one", { agent: "plan", steps: 1 })
          yield* send("Say it", { steps: 1 })
          yield* send("Plan another", { agent: "plan" })
          expect(seen.map((item) => item.refused)).toEqual(seen.map(() => false))
          expect(seen.map((item) => item.thoughts)).toEqual([0, 1, 2, 0, 1, 3, 4, 2])
        }),
      { git: true },
      60_000,
    )

    it.instance(
      "a step behind an output that was cleared is not refused",
      () =>
        Effect.gen(function* () {
          const { seen, chat, send } = yield* setup(wire)
          yield* send("Say three numbers", { steps: 3 })
          const sessions = yield* Session.Service
          const second = (yield* sessions.messages({ sessionID: chat.id }))
            .flatMap((message) => message.parts)
            .filter((part): part is SessionV1.ToolPart => part.type === "tool")[1]
          if (second?.state.status !== "completed") throw new Error("the second step ran no command")
          yield* sessions.updatePart({
            ...second,
            state: { ...second.state, time: { ...second.state.time, compacted: Date.now() } },
          })
          // The two thoughts in front of the cleared output stay signed.
          yield* send("Say another", { steps: 1 })
          expect(seen.slice(4)).toEqual([2, 3].map((thoughts) => ({ thoughts, refused: false, summary: false })))
        }),
      { git: true },
      60_000,
    )

    it.instance(
      "a step that is refused again without its thoughts ends with the reason",
      () =>
        Effect.gen(function* () {
          const { seen, state, send } = yield* setup(wire)
          yield* send("Say a number", { steps: 1 })
          state.refuse = REFUSAL
          const refused = yield* send("Say another")
          expect(seen.slice(2)).toHaveLength(2)
          expect(refused.info.role === "assistant" && JSON.stringify(refused.info.error)).toContain(
            "bound to a different conversation",
          )
        }),
      { git: true },
      60_000,
    )

    it.instance(
      "another refusal is not sent again and leaves the thoughts signed",
      () =>
        Effect.gen(function* () {
          const { seen, state, chat, send } = yield* setup(wire)
          yield* send("Say a number", { steps: 1 })
          state.refuse = "max_tokens: 10000 is too large"
          yield* send("Say another")
          expect(seen.slice(2)).toEqual([{ thoughts: 2, refused: true, summary: false }])
          state.refuse = undefined
          yield* send("Once more")
          expect(seen.slice(3)).toEqual([{ thoughts: 2, refused: false, summary: false }])
          expect(yield* thoughts(chat.id)).toHaveLength(3)
        }),
      { git: true },
      60_000,
    )
  })

describe("signed thoughts that were refused", () => {
  it.instance(
    "are taken off under the admission the request already has",
    () =>
      Effect.gen(function* () {
        const { seen, chat, send } = yield* setup("openrouter")
        yield* send("Say a number", { steps: 1 })
        yield* reword(chat.id)
        // As the closing request of a review that was stopped early, which is admitted once.
        const admitted: string[] = []
        const answer = yield* send("Say the next number").pipe(
          Effect.provideService(SessionAdmission.Current, {
            sessionID: chat.id,
            admit: ({ messageID }) => {
              if (admitted.length > 0) return
              admitted.push(messageID)
              return { settle: () => {} }
            },
          }),
        )
        expect(seen.slice(2).map((item) => item.refused)).toEqual([true, false])
        expect(said(answer)).toStartWith("Answer")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "leave a stop to take effect, and what an agent wrote meanwhile in place",
    () =>
      Effect.gen(function* () {
        const { chat, send } = yield* setup("openrouter")
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        // What happens once the first thought is off, while the others still wait.
        let act: Effect.Effect<unknown> = Effect.void
        yield* (yield* EventV2.Service).listen((event) => {
          const part = (event.data as { part?: SessionV1.Part }).part
          if (event.type !== "message.part.updated" || part?.type !== "reasoning" || !part.time.end) return Effect.void
          if (part.metadata) return Effect.void
          const next = act
          act = Effect.void
          return next.pipe(Effect.asVoid)
        })

        yield* send("Say three numbers", { steps: 3 })
        yield* reword(chat.id)
        const last = (yield* sessions.messages({ sessionID: chat.id }))
          .flatMap((message) => message.parts)
          .findLast((part): part is SessionV1.ToolPart => part.type === "tool")
        if (last?.state.status !== "completed") throw new Error("the last step ran no command")
        act = sessions.updatePart({ ...last, state: { ...last.state, title: "Written meanwhile" } })
        expect(said(yield* send("Say the next number"))).toStartWith("Answer")
        const written = yield* sessions.getPart({ sessionID: chat.id, messageID: last.messageID, partID: last.id })
        expect(written).toMatchObject({ state: { title: "Written meanwhile" } })
        expect(JSON.stringify(written)).not.toContain("signature-")

        yield* send("Say three more", { steps: 3 })
        yield* reword(chat.id, "Say 4 numbers")
        const reached = yield* Deferred.make<void>()
        act = Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.sleep("500 millis")))
        const running = yield* send("Say the next number").pipe(Effect.forkChild)
        yield* Deferred.await(reached)
        yield* prompt.cancel(chat.id)
        yield* Fiber.await(running)
        expect((yield* thoughts(chat.id)).filter((part) => part.metadata).length).toBeGreaterThan(0)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "do not come back to a fork from the conversation it started from",
    () =>
      Effect.gen(function* () {
        // This model says nothing about it by its name, so it is known only once it has refused.
        const { seen, state, chat, send } = yield* setup("anthropic", "claude-opus-5")
        yield* send("Say two numbers", { steps: 2 })
        const sessions = yield* Session.Service
        const point = (yield* sessions.messages({ sessionID: chat.id })).findLast(
          (message) => message.info.role === "assistant" && message.info.finish === "tool-calls",
        )!.info.id
        const from = MessageID.ascending()
        const child = yield* sessions.create({
          parentID: chat.id,
          title: "Fork",
          metadata: {
            subagent: {
              kind: "subagent",
              agent: "plan",
              custom: false,
              title: "Fork",
              parentSessionID: chat.id,
              parentMessageID: point,
              model,
              background: false,
              status: "running",
              startedAt: Date.now(),
              fork: { point, from },
            },
          },
        })
        state.steps = 2
        yield* (yield* SessionPrompt.Service).prompt({
          sessionID: child.id,
          messageID: from,
          model,
          agent: "plan",
          parts: [{ type: "text", text: "Say another" }],
        })
        // Its instructions are its own, so the two inherited thoughts are refused, once. It keeps its own.
        expect(seen.slice(3).map((item) => [item.thoughts, item.refused])).toEqual([
          [2, true],
          [0, false],
          [1, false],
          [2, false],
        ])
      }),
    { git: true },
    60_000,
  )
})
