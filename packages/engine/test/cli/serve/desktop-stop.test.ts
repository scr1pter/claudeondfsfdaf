import { describe, expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { cliIt } from "../../lib/cli-process"

type Message = { readonly role: string; readonly content: readonly Record<string, unknown>[] }

const start = {
  type: "message_start",
  message: {
    ...{ id: "one", type: "message", role: "assistant", model: "one", content: [] },
    usage: { input_tokens: 1, output_tokens: 1 },
  },
}
const thinking = (index: number, signature?: string) => [
  { type: "content_block_start", index, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: "First the login." } },
  ...(signature
    ? [
        { type: "content_block_delta", index, delta: { type: "signature_delta", signature } },
        { type: "content_block_stop", index },
      ]
    : []),
]
const end = (stop_reason: string) => [
  { type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
]

// What the model says to each message. The one to "think" never ends.
const answers: Record<string, readonly ({ readonly type: string } & Record<string, unknown>)[]> = {
  think: [start, ...thinking(0)],
  work: [
    start,
    ...thinking(0, "sig_1"),
    {
      type: "content_block_start",
      index: 1,
      content_block: { type: "tool_use", id: "call_1", name: "bash", input: {} },
    },
    {
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json: '{"command":"sleep 60"}' },
    },
    { type: "content_block_stop", index: 1 },
    ...end("tool_use"),
  ],
  other: [
    start,
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } },
    { type: "content_block_stop", index: 0 },
    ...end("end_turn"),
  ],
}

describe("Stop", () => {
  cliIt.live(
    "leaves an agent on Anthropic's API able to answer the next message",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const workspace = path.join(home, "workspace")
        const requests: (readonly Message[])[] = []
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              idleTimeout: 0,
              fetch: async (request) => {
                const messages: readonly Message[] = (await request.json()).messages
                requests.push(messages)
                const asked = String(messages.at(-1)?.content.at(-1)?.text)
                const events = answers[asked] ?? answers.other
                return new Response(
                  new ReadableStream({
                    start: (controller) => {
                      for (const event of events)
                        controller.enqueue(
                          new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
                        )
                      if (events !== answers.think) controller.close()
                    },
                  }),
                  { headers: { "content-type": "text/event-stream" } },
                )
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        )
        yield* Effect.promise(async () => {
          await mkdir(workspace, { recursive: true })
          await Bun.write(
            path.join(home, ".config", "vector", "vector.json"),
            JSON.stringify({
              permission: { bash: "ask" },
              provider: {
                messages: {
                  npm: "@ai-sdk/anthropic",
                  options: { baseURL: `http://127.0.0.1:${server.port}/v1`, apiKey: "k" },
                  models: { "claude-opus-4-8": { limit: { context: 200_000, output: 64_000 }, reasoning: true } },
                },
              },
            }),
          )
        })
        const app = yield* vector.serve({
          env: { VECTOR_CONFIG_CONTENT: "{}", VECTOR_AUTH_CONTENT: "" },
          readyTimeoutMs: 60_000,
        })
        const call = (method: string, route: string, body?: unknown) =>
          Effect.promise(async () => {
            const response = await fetch(new URL(route, app.url), {
              method,
              headers: { "content-type": "application/json" },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
            const text = await response.text()
            expect(response.ok, `${route}: ${text.slice(0, 500)}`).toBe(true)
            return text ? JSON.parse(text) : undefined
          })

        const sent = yield* Effect.forEach(
          [
            { words: "think", part: "reasoning" },
            { words: "work", part: "tool" },
          ],
          (item) =>
            Effect.gen(function* () {
              const session = `/api/session/${
                (yield* call("POST", "/api/session", {
                  location: { directory: workspace },
                  model: { providerID: "messages", id: "claude-opus-4-8", variant: "high" },
                })).data.id
              }`
              yield* call("POST", `${session}/prompt`, { prompt: { text: item.words } })
              yield* Effect.promise(async () => {
                while (
                  !JSON.stringify(await (await fetch(new URL(`${session}/context`, app.url))).json()).includes(
                    `"type":"${item.part}"`,
                  )
                )
                  await Bun.sleep(50)
              })
              yield* call("POST", `${session}/interrupt`)
              yield* call("POST", `${session}/wait`)
              yield* call("POST", `${session}/prompt`, { prompt: { text: "go on" } })
              yield* call("POST", `${session}/wait`)
              return requests
                .at(-1)!
                .map((message) => [
                  message.role,
                  ...message.content.map(
                    (part) => part.text ?? [part.type, part.signature ?? part.tool_use_id ?? part.id],
                  ),
                ])
            }),
        )

        expect(sent).toEqual([
          [
            ["user", "think"],
            ["user", "go on"],
          ],
          [
            ["user", "work"],
            ["assistant", ["thinking", "sig_1"], ["tool_use", "call_1"]],
            ["user", ["tool_result", "call_1"]],
            ["user", "go on"],
          ],
        ])
      }),
    120_000,
  )
})
