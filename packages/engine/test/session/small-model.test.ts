import { afterEach, describe, expect } from "bun:test"
import path from "node:path"
import { Effect, Fiber, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { EventV2Bridge } from "@/event-v2-bridge"
import { LSP } from "@/lsp/lsp"
import { MCP } from "@/mcp"
import { Permission } from "@/permission"
import { SessionCompaction } from "@/session/compaction"
import { SessionPrompt } from "@/session/prompt"
import { Session } from "@/session/session"
import { SessionSummary } from "@/session/summary"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"

// Vector's own instructions and tools can take most of a small model's window. A summary only shortens the
// conversation, so it is no help there. The stand-in counts as a provider does: a fixed part with the tools, a small
// one without them, and the conversation by its length.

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
  AppNodeBuilder.build(
    LayerNode.group([SessionPrompt.node, Session.node, SessionCompaction.node, Permission.node, EventV2Bridge.node]),
    [
      [SessionSummary.node, summaryLayer],
      [LSP.node, lspLayer],
      [MCP.node, mcpLayer],
    ],
  ),
)

type Json = Record<string, any>
type Seen = {
  model: string
  summary: boolean
  tools: number
  count: number
  asked: number
  refused: boolean
  text: string
}

const WINDOW = 32_768
const FIXED = 25_000
const SMALL = 3_000
const OUTPUT = 8_192
const LIMITS = {
  small: { context: WINDOW, output: OUTPUT },
  // Listed with a reply as long as its window, as several open models are.
  square: { context: 40_960, output: 40_960 },
  middle: { context: 64_000, output: OUTPUT },
  wide: { context: 64_000, output: 64_000 },
  tall: { context: 65_536, output: 65_536 },
  large: { context: 200_000, output: OUTPUT },
  usual: { context: 200_000, output: 64_000 },
}
type Name = keyof typeof LIMITS
const names = Object.keys(LIMITS) as Name[]

const provider = Effect.acquireRelease(
  Effect.sync(() => {
    const seen: Seen[] = []
    const state = {
      /** What the instructions and tools of an agent that works through tools take, as this provider counts. */
      fixed: FIXED,
      /** How many characters make a token here. */
      rate: 4,
      /** What a picture or a file takes, whatever the length of its data. */
      file: 1_000,
      /** Refuse a request whose prompt and reply limit together pass the window. */
      strict: false,
      /** Requests for this model that it refuses as too long, whatever they hold. */
      refuses: (_: { model: string; summary: boolean; text: string }) => false,
      /** What the model thinks before it writes, out of the reply it is asked for. */
      thinks: 0,
      /** Never answer a request for a summary. */
      hangs: false,
      /** The models without credit. */
      broke: [] as string[],
      /** The tool calls to answer the next requests with, one each. */
      calls: [] as { name: string; input: Json }[],
    }
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        if (request.method === "GET") return Response.json({ data: [] })
        const body = (await request.json()) as Json
        const talk = (body.messages as Json[]).filter((message) => message.role !== "system")
        const text = JSON.stringify(talk)
        const tools = (body.tools ?? []).length
        const files = text.match(/data:[a-z]+\/[a-z]+;base64,[^"]*/g) ?? []
        const length = text.length - files.reduce((total, file) => total + file.length, 0)
        const count = (tools > 5 ? state.fixed : SMALL) + Math.ceil(length / state.rate) + files.length * state.file
        const summary = JSON.stringify(talk.at(-1)).includes("anchored summary")
        const asked = body.max_tokens ?? 0
        const window = LIMITS[body.model as Name].context
        const refused = state.refuses({ model: body.model, summary, text }) || (state.strict && count + asked > window)
        seen.push({ model: body.model, summary, tools, count, asked, refused, text })
        // A turn that finds no end is stopped here, so that its test fails on what was sent and not on its time.
        if (seen.length > 30) return Response.json({ error: { message: "Enough" } }, { status: 401 })
        if (state.broke.includes(body.model))
          return Response.json({ error: { message: "no credit for this model" } }, { status: 402 })
        if (refused)
          return Response.json(
            {
              error: {
                code: "context_length_exceeded",
                message: `This model's maximum context length is ${window} tokens. However, you requested ${count + asked} tokens.`,
              },
            },
            { status: 400 },
          )
        if (summary && state.hangs) return new Promise<Response>(() => {})
        const spent = asked <= state.thinks
        const call = summary || spent ? undefined : state.calls.shift()
        const chunk = (delta: Json, finish?: string) =>
          `data: ${JSON.stringify({
            id: "completion",
            model: body.model,
            object: "chat.completion.chunk",
            created: 1,
            choices: [{ index: 0, delta, finish_reason: finish ?? null }],
            ...(finish ? { usage: { prompt_tokens: count, completion_tokens: 10, total_tokens: count + 10 } } : {}),
          })}\n\n`
        return new Response(
          [
            chunk({ role: "assistant", content: "" }),
            call
              ? chunk({
                  tool_calls: [
                    {
                      index: 0,
                      id: `call_${seen.length}`,
                      type: "function",
                      function: { name: call.name, arguments: JSON.stringify(call.input) },
                    },
                  ],
                })
              : chunk({ content: spent ? "" : summary ? "## Goal\nThe summary" : `Answer ${seen.length}` }),
            chunk({}, call ? "tool_calls" : spent ? "length" : "stop"),
            "data: [DONE]\n\n",
          ].join(""),
          { headers: { "content-type": "text/event-stream" } },
        )
      },
    })
    return { url: `http://127.0.0.1:${server.port}/v1`, seen, state, server }
  }),
  (input) => Effect.promise(() => input.server.stop(true)),
)

const model = (id: Name) => ({
  providerID: ProviderV2.ID.make("lmstudio"),
  modelID: ModelV2.ID.make(id),
})

const setup = Effect.fn("test.smallModel")(function* (input?: {
  compaction?: Json
  permission?: Json
  agent?: Json
  /** A cloud API, which nothing but the request itself fits a reply to. */
  cloud?: boolean
}) {
  const instance = yield* TestInstance
  const fake = yield* provider
  const file = path.join(instance.directory, "vector.json")
  const entry = (id: Name) => ({
    id,
    name: id,
    attachment: true,
    modalities: { input: ["text", "image", "pdf"], output: ["text"] },
    reasoning: false,
    temperature: false,
    tool_call: true,
    release_date: "2026-01-01",
    limit: LIMITS[id],
    cost: { input: 5, output: 25 },
    options: {},
  })
  yield* Effect.promise(() =>
    Bun.write(
      file,
      JSON.stringify({
        $schema: "https://vectordev.ai/config.json",
        formatter: false,
        lsp: false,
        permission: input?.permission ?? "allow",
        ...(input?.compaction ? { compaction: input.compaction } : {}),
        ...(input?.agent ? { agent: input.agent } : {}),
        provider: {
          lmstudio: {
            name: "Test",
            id: "lmstudio",
            env: [],
            npm: "@ai-sdk/openai-compatible",
            options: {
              apiKey: "test-key",
              baseURL: fake.url,
              concurrency: 64,
              ...(input?.cloud ? { preconnect: "https://api.cloud.invalid" } : {}),
            },
            models: Object.fromEntries(names.map((id) => [id, entry(id)])),
          },
        },
      }),
    ),
  )
  const snapshot = yield* Effect.promise(() => WorkspaceTrust.snapshot(instance.directory, [file]))
  yield* Effect.promise(() => WorkspaceTrust.approve(Global.Path.state, snapshot))
  const prompt = yield* SessionPrompt.Service
  const sessions = yield* Session.Service
  const chat = yield* sessions.create({ title: "Small model" })
  // What the app, the command line and an unattended job are told went wrong.
  const told: unknown[] = []
  const events = yield* EventV2Bridge.Service
  yield* Effect.acquireRelease(
    events.listen((event) => {
      if (event.type !== Session.Event.Error.type) return Effect.void
      const data = event.data as typeof Session.Event.Error.data.Type
      if (data.sessionID === chat.id) told.push(data.error)
      return Effect.void
    }),
    (off) => off,
  )
  const send = Effect.fnUntraced(function* (
    text: string,
    use: Name = "small",
    files: SessionPrompt.PromptInput["parts"] = [],
    agent = "build",
  ) {
    const from = fake.seen.length
    const reply = yield* prompt.prompt({
      sessionID: chat.id,
      model: model(use),
      agent,
      parts: [{ type: "text", text }, ...files],
    })
    return { reply, sent: fake.seen.slice(from) }
  })
  return { ...fake, chat, sessions, prompt, send, told }
})

const summaries = (seen: Seen[]) => seen.filter((item) => item.summary).length
const work = (index: number, length = 0) => `Fix the parser in src/file${index}.ts ${"x".repeat(length)}`
const command = (line: string) => ({ name: "bash", input: { command: line, description: "Say something" } })
const failure = (message: SessionV1.WithParts) =>
  message.info.role === "assistant" && message.info.error && "message" in message.info.error.data
    ? message.info.error.data.message
    : undefined

describe("a model whose window Vector's own instructions and tools almost fill", () => {
  it.instance(
    "short answers are not summarised, though each is over the line",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        for (const index of [1, 2, 3, 4]) {
          const { reply, sent } = yield* test.send(work(index))
          expect(failure(reply)).toBeUndefined()
          expect(sent).toHaveLength(1)
        }
        expect(test.seen.every((item) => item.tools > 5 && item.count > WINDOW - OUTPUT)).toBe(true)
        expect(summaries(test.seen)).toBe(0)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a conversation that grew is summarised once, and then goes on without another",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1))
        yield* test.send(work(2, 20_000))
        const { sent } = yield* test.send(work(3))
        expect(sent.map((item) => item.summary)).toEqual([true, false])
        // The long message is in the summary: kept word for word beside it, nothing would have been gained.
        expect(sent[1]!.count).toBeLessThan(FIXED + 1_000)
        yield* test.send(work(4))
        yield* test.send(work(5))
        expect(summaries(test.seen)).toBe(1)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "steps that call tools are not summarised between any two of them",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.calls = [1, 2, 3, 4].map((index) => command(`echo ${index}`))
        const { reply, sent } = yield* test.send(work(1))
        expect(failure(reply)).toBeUndefined()
        expect(sent).toHaveLength(5)
        expect(summaries(sent)).toBe(0)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "steps whose output is long are summarised ahead of the next one, and the work goes on",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.calls = [command("echo 1"), command(`printf '%020000d' 7`), command("echo 3"), command("echo 4")]
        const { reply, sent } = yield* test.send(work(1))
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => item.summary)).toEqual([false, false, true, false, false, false])
        expect(Math.max(...sent.map((item) => item.count))).toBeLessThan(WINDOW)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a listed window that is smaller than what the model takes does not shorten the replies",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 60_000
        for (const index of [1, 2, 3])
          expect((yield* test.send(work(index))).sent.map((item) => item.asked)).toEqual([OUTPUT])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a person's no ends the turn, also where a summary is due",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ permission: { bash: "ask" } })
        const permission = yield* Permission.Service
        test.state.calls = [command("echo 1")]
        const running = yield* test.send(work(1, 20_000)).pipe(Effect.forkChild)
        const asked = yield* pollWithTimeout(
          permission.list().pipe(Effect.map((items) => items[0])),
          "the command was never asked for",
        )
        yield* permission.reply({ requestID: asked.id, reply: "reject" })
        const { sent } = yield* Fiber.join(running)
        expect(sent).toHaveLength(1)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a reply without tools in between does not count as where the conversation began",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        expect((yield* test.send("thanks")).sent.map((item) => item.tools > 5)).toEqual([false])
        yield* test.send(work(1))
        yield* test.send(work(2))
        expect(summaries(test.seen)).toBe(0)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a thanks after a long answer costs no summary, and the work after it does",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1))
        yield* test.send(work(2, 20_000))
        const thanks = yield* test.send("thanks")
        expect(thanks.sent.map((item) => (item.summary ? "summary" : item.tools > 5))).toEqual([false])
        const next = yield* test.send(work(3))
        expect(next.sent.map((item) => (item.summary ? "summary" : item.tools > 5))).toEqual(["summary", true])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a message that a summary is written ahead of is what is to be answered, not the work before it",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1))
        yield* test.send(work(2, 20_000))
        const { sent } = yield* test.send("What does the parser in src/a.ts return for an empty file?")
        expect(sent.map((item) => item.summary)).toEqual([true, false])
        const last = (JSON.parse(sent[1]!.text) as Json[]).slice(-2).map((message) => JSON.stringify(message.content))
        expect(last[0]).toContain("return for an empty file?")
        expect(last[1]).toContain("has not been answered yet")
        expect(last[1]).not.toContain("Continue if you have next steps")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a reserve set far too high does not have every answer summarised",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ compaction: { reserved: 195_000 } })
        for (const index of [1, 2, 3]) yield* test.send(work(index), "large")
        expect(summaries(test.seen)).toBe(0)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "asks for no longer a reply than there is room for",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1))
        test.state.strict = true
        for (const index of [2, 3, 4]) expect(failure((yield* test.send(work(index))).reply)).toBeUndefined()
        expect(test.seen.filter((item) => item.refused)).toHaveLength(0)
        expect(summaries(test.seen)).toBe(0)
        // With room to spare the whole reply is asked for, as before.
        expect((yield* test.send(work(5), "large")).sent.map((item) => item.asked)).toEqual([OUTPUT])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "the first message is answered by a server that counts the reply it is asked for",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.strict = true
        // Nothing has been counted yet, so the first request can be refused once. There is nothing to summarise.
        const { reply, sent } = yield* test.send(work(1))
        expect(failure(reply)).toBeUndefined()
        expect(sent.filter((item) => item.refused).length).toBeLessThanOrEqual(1)
        expect(summaries(sent)).toBe(0)
      }),
    { git: true },
    60_000,
  )
})

describe("a model whose reply may be as long as its window", () => {
  it.instance(
    "goes on with shorter replies while there is room, and is summarised only once that is used up",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 18_000
        test.state.strict = true
        test.state.calls = Array.from({ length: 8 }, (_, index) => command(`printf '%018000d' ${index}`))
        const { reply, sent } = yield* test.send(work(1), "square")
        expect(failure(reply)).toBeUndefined()
        // Before each summary the window was three quarters full, as the provider counted it.
        const before = sent.flatMap((item, index) => (item.summary ? [sent[index - 1]!.count + 4_500] : []))
        expect(before.length).toBeGreaterThan(0)
        expect(Math.min(...before)).toBeGreaterThan(30_000)
        expect(summaries(sent)).toBeLessThanOrEqual(3)
      }),
    { git: true },
    60_000,
  )
})

describe("a server someone hosts", () => {
  it.instance(
    "is not asked for a reply of a few words while the window has room for more",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 18_000
        test.state.strict = true
        test.state.calls = Array.from({ length: 3 }, (_, index) => command(`printf '%018000d' ${index}`))
        const { sent } = yield* test.send(work(1), "square")
        // The server is on this computer, and by our estimate, which leans high, less than this was left.
        expect(sent.map((item) => item.summary || item.asked >= 4_096)).toEqual([true, true, true, true])
        expect(sent.some((item) => item.refused)).toBe(false)
      }),
    { git: true },
    60_000,
  )
})

describe("a summary in the middle of the work", () => {
  it.instance(
    "is written by the model whose step filled the window, not by the smaller one of the message that waits",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 18_000
        test.state.refuses = (request) => request.model === "small" && request.text.length / 4 + 3_000 > WINDOW
        const started = path.join((yield* TestInstance).directory, "started")
        test.state.calls = [command(`touch ${started}; sleep 1; echo 1`)]
        const first = yield* test.send(work(1, 160_000), "middle").pipe(Effect.forkChild)
        yield* pollWithTimeout(
          Effect.promise(() => Bun.file(started).exists()).pipe(Effect.map((there) => (there ? true : undefined))),
          "the command never ran",
        )
        const second = yield* test.send(work(2)).pipe(Effect.forkChild)
        const { reply } = yield* Fiber.join(second)
        yield* Fiber.join(first)
        expect(failure(reply)).toBeUndefined()
        expect(test.seen.map((item) => [item.model, item.summary, item.refused])).toEqual([
          ["middle", false, false],
          ["middle", true, false],
          ["small", false, false],
        ])
        expect(test.seen.at(-1)!.text).toContain("src/file2.ts")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "costs an agent with a limit of steps no more than the one it is written in",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ agent: { build: { steps: 5 } } })
        test.state.calls = [command("echo 1"), command(`printf '%020000d' 7`), command("echo 3"), command("echo 4")]
        const { sent } = yield* test.send(work(1))
        const last = sent.findIndex((item) => item.text.includes("MAXIMUM STEPS"))
        expect(sent.slice(0, last + 1).map((item) => item.summary)).toEqual([false, false, true, false, false])
      }),
    { git: true },
    60_000,
  )
})

describe("a PDF in the conversation", () => {
  it.instance(
    "does not shorten the reply by the length of its data",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1), "large")
        const pages = Array.from({ length: 8 }, (_, index) => `${index} 0 obj << /Type /Page /Parent 1 0 R >> endobj\n`)
        const data = Buffer.from(`%PDF-1.4\n<< /Type /Pages /Count 8 >>\n${pages.join("")}`.padEnd(505_000, "x"))
        const { reply, sent } = yield* test.send(work(2), "large", [
          {
            type: "file",
            mime: "application/pdf",
            filename: "report.pdf",
            url: `data:application/pdf;base64,${data.toString("base64")}`,
          },
        ])
        expect(failure(reply)).toBeUndefined()
        expect(sent[0]!.text.length).toBeGreaterThan(600_000)
        expect(sent.map((item) => item.asked)).toEqual([OUTPUT])
      }),
    { git: true },
    60_000,
  )
})

describe("a request the provider refuses as too long", () => {
  it.instance(
    "is told to nobody where the next one is answered, and once where the turn ends with it",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.strict = true
        // Refused, and answered with a shorter reply.
        const first = yield* test.send(work(1))
        expect(first.sent.map((item) => item.refused)).toEqual([true, false])
        expect(test.told).toEqual([])
        // Refused, summarised and answered.
        test.state.strict = false
        const turned = { away: false }
        test.state.refuses = (request) => {
          if (turned.away || request.summary) return false
          return (turned.away = true)
        }
        const second = yield* test.send(work(2, 20_000))
        expect(second.sent.map((item) => [item.summary, item.refused])).toEqual([
          [false, true],
          [true, false],
          [false, false],
        ])
        expect(failure(second.reply)).toBeUndefined()
        expect(test.told).toEqual([])
        // Refused for good.
        test.state.refuses = (request) => !request.summary
        const third = yield* test.send(work(3))
        expect(failure(third.reply)).toBeDefined()
        expect(test.told).toEqual([third.reply.info.role === "assistant" ? third.reply.info.error : undefined])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "is told once where not even the summary fits",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1))
        test.state.refuses = () => true
        const { reply } = yield* test.send(work(2, 20_000))
        expect(failure(reply)).toContain("too long for the model to summarize")
        expect(test.told).toEqual([reply.info.role === "assistant" ? reply.info.error : undefined])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "again after the summary ends the turn with what the agent needs, and another model goes on with everything",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 30_000
        yield* test.send(work(1))
        test.state.refuses = (request) => request.model === "small" && !request.summary
        const { reply, sent } = yield* test.send(work(2))
        expect(summaries(sent)).toBeLessThanOrEqual(1)
        // Behind the summary nothing is counted yet, so it goes out once more with a short reply.
        expect(sent.map((item) => (item.summary ? "summary" : item.asked))).toEqual([
          expect.any(Number),
          "summary",
          OUTPUT,
          4_096,
        ])
        // 30,000 as the provider counted them, and room for a conversation.
        expect(failure(reply)).toMatch(/^small has a 32,768-token context\. Vector's agent needs about 38,000\./)

        const next = yield* test.send(work(3), "large")
        expect(failure(next.reply)).toBeUndefined()
        expect(next.sent.at(-1)!.text).toContain("src/file2.ts")
        expect(next.sent.at(-1)!.text).toContain("src/file3.ts")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "is not blamed on the agent when the agent fits by all that was counted",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 10_000
        yield* test.send(work(1))
        test.state.refuses = (request) => request.model === "small" && !request.summary
        const { reply, sent } = yield* test.send(work(2))
        expect(sent.length).toBeLessThanOrEqual(4)
        expect(failure(reply)).toBeDefined()
        expect(failure(reply)).not.toContain("needs about")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "in a helper reaches the agent that started it as the reason",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.refuses = (request) => request.text.startsWith('[{"role":"user"') && !request.text.includes("PARENT")
        test.state.calls = [
          {
            name: "task",
            input: {
              description: "Look at the parser",
              prompt: "HELPER: fix the parser.",
              subagent_type: "general",
              background: false,
            },
          },
        ]
        const { reply } = yield* test.send(`PARENT: ${work(1)}`)
        expect(failure(reply)).toBeUndefined()
        const parts = (yield* test.sessions.messages({ sessionID: test.chat.id })).flatMap((message) => message.parts)
        const task = parts.find((part): part is SessionV1.ToolPart => part.type === "tool" && part.tool === "task")
        const output = task?.state.status === "completed" ? task.state.output : ""
        expect(output).toContain('state="error"')
        expect(output).toContain("too long for the model")
      }),
    { git: true },
    60_000,
  )
})

const PICTURE = {
  type: "file" as const,
  mime: "image/png",
  filename: "screen.png",
  url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
}

describe("a cloud API that counts the reply it is asked for, on a model whose reply may be as long as its window", () => {
  it.instance(
    "summarises a conversation of long messages, and every one of them is answered",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.fixed = 12_000
        test.state.strict = true
        for (const index of Array.from({ length: 14 }, (_, index) => index))
          expect(failure((yield* test.send(work(index, 16_000), "tall")).reply)).toBeUndefined()
        expect(summaries(test.seen)).toBeGreaterThan(0)
        expect(test.seen.filter((item) => item.refused)).toHaveLength(0)
        expect(test.told).toEqual([])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "summarises in the middle of the work, and the work goes on",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.fixed = 18_000
        test.state.strict = true
        test.state.calls = Array.from({ length: 16 }, (_, index) => command(`printf '%07500d' ${index}`))
        const { reply, sent } = yield* test.send(work(1), "square")
        expect(failure(reply)).toBeUndefined()
        expect(summaries(sent)).toBeGreaterThan(0)
        expect(sent.filter((item) => item.refused)).toHaveLength(0)
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "asks once more for a short summary where the first request for one was refused all the same",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        yield* test.send(work(1), "tall")
        yield* test.send(work(2, 100_000), "tall")
        // It counts far more than we do.
        test.state.rate = 2
        test.state.strict = true
        const { reply, sent } = yield* test.send(work(3), "tall")
        expect(failure(reply)).toBeUndefined()
        const asked = sent.filter((item) => item.summary)
        expect(asked.map((item) => item.refused)).toEqual([true, false])
        expect(asked[1]!.asked).toBe(4_096)
        // The same reply shows both, so nothing of the refused one is left in the conversation.
        const stored = yield* test.sessions.messages({ sessionID: test.chat.id })
        expect(stored.filter((message) => message.info.role === "assistant" && message.info.summary)).toHaveLength(1)
        expect(test.told).toEqual([])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "cuts nothing out of a long message for a summary that has room for the shortest reply",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.strict = true
        test.state.fixed = 4_000
        // By our count it fits as it is, by this one only with a short reply.
        test.state.rate = 3.4
        yield* test.send(`${"x".repeat(60_000)} THE MIDDLE ${"x".repeat(60_000)}`, "wide")
        yield* test.send(work(2, 60_000), "wide")
        const { reply, sent } = yield* test.send(work(3), "wide")
        expect(failure(reply)).toBeUndefined()
        const asked = sent.filter((item) => item.summary)
        expect(asked.map((item) => [item.asked, item.refused])).toEqual([
          [8_000, true],
          [4_096, false],
        ])
        expect(asked[1]!.text).toContain("THE MIDDLE")
      }),
    { git: true },
    60_000,
  )

  for (const long of [false, true])
    it.instance(
      long
        ? "asks once more for a summary with the shortest reply where a long message can be sent shorter"
        : "does not ask a second time for a summary where the second request would be the first one again",
      () =>
        Effect.gen(function* () {
          const test = yield* setup({ cloud: true })
          test.state.fixed = 4_000
          test.state.calls = [command("printf 'the parser'")]
          yield* test.send(work(1), "small", [PICTURE])
          for (const index of long ? [2] : [2, 3, 4]) yield* test.send(work(index, long ? 88_000 : 30_000), "small")
          test.state.refuses = () => true
          const { reply, sent } = yield* test.send(work(5), "small")
          expect(failure(reply)).toContain("too long for the model to summarize")
          const asked = sent.filter((item) => item.summary)
          expect(asked.map((item) => item.asked)).toEqual(long ? [4_096, 4_096] : [4_096])
          expect(asked[0]!.text).toContain("the parser")
        }),
      { git: true },
      60_000,
    )

  for (const change of ["agent", "model"] as const)
    it.instance(
      `answers a message with a picture behind a change of ${change}, which nothing has been counted for yet`,
      () =>
        Effect.gen(function* () {
          const test = yield* setup({ cloud: true })
          test.state.strict = true
          yield* test.send(work(1, 52_000), change === "model" ? "large" : "wide", [], "plan")
          const { reply, sent } = yield* test.send(work(2), "wide", [PICTURE], change === "agent" ? "build" : "plan")
          expect(failure(reply)).toBeUndefined()
          expect(sent.map((item) => [item.summary, item.refused])).toEqual([[false, false]])
          expect(sent[0]!.count).toBeGreaterThan(38_000)
          expect(sent[0]!.text).toContain("data:image/png")
        }),
      { git: true },
      60_000,
    )

  it.instance(
    "answers a long message behind a change of model that leaves room for a short reply",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.strict = true
        yield* test.send(work(1), "large")
        const { reply, sent } = yield* test.send(work(2, 20_000), "square")
        expect(failure(reply)).toBeUndefined()
        expect(sent[0]!.count).toBeGreaterThan(30_000)
        expect(summaries(sent)).toBe(0)
        expect(sent.at(-1)!.text).toContain("x".repeat(20_000))
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "answers a long message that a summary leaves no more room for with a short reply",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.fixed = 36_000
        test.state.strict = true
        // The summary keeps some of these word for word, so the message does not stand alone behind it.
        for (const index of [1, 2, 3]) yield* test.send(work(index, 3_000), "large")
        const { reply, sent } = yield* test.send(work(4, 84_000), "middle")
        expect(failure(reply)).toBeUndefined()
        // Refused with its whole reply before the summary and behind it, where all that came since is the message.
        expect(sent.map((item) => (item.summary ? "summary" : [item.asked, item.refused]))).toEqual([
          [OUTPUT, true],
          "summary",
          [OUTPUT, true],
          [4_096, false],
        ])
        expect(sent.at(-1)!.text).toContain("x".repeat(84_000))
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "is not refused a step because it counts more tokens in a command's output than we do",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.strict = true
        test.state.rate = 3.2
        test.state.calls = Array.from({ length: 3 }, (_, index) => command(`printf '%012000d' ${index}`))
        const { reply, sent } = yield* test.send(work(1), "wide")
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.summary, item.refused])).toEqual(Array(4).fill([false, false]))
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "keeps a file whose pages we count higher than it does",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.strict = true
        yield* test.send(work(1, 350_000), "usual")
        test.state.file = 60_000
        const pages = Array.from(
          { length: 30 },
          (_, index) => `${index} 0 obj << /Type /Page /Parent 1 0 R >> endobj\n`,
        )
        const url = `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n${pages.join("")}`).toString("base64")}`
        const { reply, sent } = yield* test.send(work(2), "usual", [
          { type: "file", mime: "application/pdf", filename: "report.pdf", url },
        ])
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.summary, item.refused])).toEqual([[false, false]])
        expect(sent[0]!.text).toContain("data:application/pdf")
      }),
    { git: true },
    60_000,
  )

  // By our count of their pages these files alone are longer than the window.
  for (const [name, tokens, pages, asked] of [
    ["usual", 155_000, 80, 25_000],
    ["large", 168_500, 90, OUTPUT],
  ] as const)
    it.instance(
      `keeps a file that leaves room for no more than a short reply, on a model that writes up to ${LIMITS[name].output}`,
      () =>
        Effect.gen(function* () {
          const test = yield* setup({ cloud: true })
          test.state.strict = true
          test.state.file = tokens
          const { reply, sent } = yield* test.send(work(1), name, [pdf(pages)])
          expect(failure(reply)).toBeUndefined()
          expect(sent.map((item) => [item.summary, item.asked, item.refused])).toEqual([
            [false, asked, true],
            [false, 4_096, false],
          ])
          expect(sent.at(-1)!.text).toContain("data:application/pdf")
        }),
      { git: true },
      60_000,
    )
})

const pdf = (pages: number) => ({
  type: "file" as const,
  mime: "application/pdf",
  filename: "report.pdf",
  url: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n${"<< /Type /Page >>\n".repeat(pages)}`).toString("base64")}`,
})
const said = (message: SessionV1.WithParts) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")

describe("a model that thinks out of the reply it is asked for", () => {
  it.instance(
    "has the room to think and to write the summary of a conversation full of text",
    () =>
      Effect.gen(function* () {
        const test = yield* setup({ cloud: true })
        test.state.strict = true
        test.state.thinks = 5_000
        for (const index of [1, 2, 3, 4, 5]) yield* test.send(work(index, 118_000), "usual")
        const { reply, sent } = yield* test.send(work(6), "usual")
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.summary, item.refused])).toEqual([
          [true, false],
          [false, false],
        ])
        expect(sent[0]!.asked).toBe(25_000)
        expect(said(reply)).toContain("Answer")
      }),
    { git: true },
    60_000,
  )

  for (const change of ["a change of agent", "a large file"])
    it.instance(
      `has it too in the first step behind ${change}`,
      () =>
        Effect.gen(function* () {
          const test = yield* setup({ cloud: true })
          test.state.strict = true
          test.state.thinks = 5_000
          test.state.file = 100_000
          const agent = change === "a change of agent"
          for (const index of agent ? [1, 2, 3, 4] : []) yield* test.send(work(index, 132_000), "usual", [], "plan")
          const { reply, sent } = yield* test.send(work(5), "usual", agent ? [] : [pdf(45)])
          expect(failure(reply)).toBeUndefined()
          expect(sent.map((item) => [item.asked, item.refused])).toEqual([[25_000, false]])
          expect(said(reply)).toContain("Answer")
        }),
      { git: true },
      60_000,
    )
})

describe("a smaller model chosen between two turns", () => {
  it.instance(
    "goes on behind a summary by the model that can still read the conversation",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        test.state.fixed = 20_000
        test.state.strict = true
        for (const index of [1, 2, 3, 4, 5, 6]) yield* test.send(work(index, 24_000), "large")
        const { reply, sent } = yield* test.send(work(7))
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.model, item.summary])).toEqual([
          ["large", true],
          ["small", false],
        ])
        // What the summary keeps word for word is measured by the smaller one's window.
        expect(sent[1]!.count).toBeLessThan(21_000)
        expect(sent[1]!.text).toContain("src/file7.ts")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "writes the summary itself where it can read the conversation",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1, 100_000), "large")
        const { reply, sent } = yield* test.send(work(2), "middle")
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.model, item.summary])).toEqual([["middle", false]])
        yield* test.send(work(3, 24_000), "large")
        const next = yield* test.send(work(4), "middle")
        expect(next.sent.map((item) => [item.model, item.summary])).toEqual([
          ["middle", true],
          ["middle", false],
        ])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "does not have the model before it try once more what it just failed at",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1, 90_000), "large")
        test.state.broke = ["large"]
        const first = yield* test.send(work(2))
        expect(first.sent.map((item) => [item.model, item.summary])).toEqual([["large", true]])
        expect(failure(first.reply)).toContain("no credit")
        const { reply, sent } = yield* test.send(work(3))
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.model, item.summary])).toEqual([
          ["small", true],
          ["small", false],
        ])
        expect(sent[1]!.text).toContain("src/file3.ts")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "has the model before it try again where the person stopped it, and take turns with it where both failed",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1, 90_000), "large")
        yield* test.send(work(2, 90_000), "large")
        test.state.refuses = (request) => request.model === "small" && request.summary
        test.state.hangs = true
        const running = yield* test.send(work(3)).pipe(Effect.forkChild)
        yield* pollWithTimeout(
          Effect.sync(() => (summaries(test.seen) > 0 ? true : undefined)),
          "the summary was never asked for",
        )
        yield* test.prompt.cancel(test.chat.id)
        yield* Fiber.await(running)
        test.state.hangs = false

        test.state.broke = ["large"]
        const models = (sent: Seen[]) => [...new Set(sent.map((item) => `${item.model} ${item.summary}`))]
        expect(models((yield* test.send(work(4))).sent)).toEqual(["large true"])
        expect(models((yield* test.send(work(5))).sent)).toEqual(["small true"])
        test.state.broke = []
        const { reply, sent } = yield* test.send(work(6))
        expect(failure(reply)).toBeUndefined()
        expect(models(sent)).toEqual(["large true", "small false"])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "answers also where the model before it may no longer be used",
    () =>
      Effect.gen(function* () {
        const test = yield* setup()
        yield* test.send(work(1, 90_000), "large")
        // As when zero data retention, Vector Local or the plan has taken it away since.
        const gone = ModelV2.ID.make("gone")
        for (const message of yield* test.sessions.messages({ sessionID: test.chat.id })) {
          if (message.info.role === "assistant") yield* test.sessions.updateMessage({ ...message.info, modelID: gone })
          if (message.info.role === "user")
            yield* test.sessions.updateMessage({
              ...message.info,
              model: { providerID: message.info.model.providerID, modelID: gone },
            })
        }
        const { reply, sent } = yield* test.send(work(2))
        expect(failure(reply)).toBeUndefined()
        expect(sent.map((item) => [item.model, item.summary])).toEqual([
          ["small", true],
          ["small", false],
        ])
      }),
    { git: true },
    60_000,
  )
})
