import { Effect } from "effect"

export type Recorded = {
  readonly path: string
  readonly query: Record<string, string>
  readonly headers: Record<string, string>
  readonly body: Record<string, unknown>
}

const sse = (events: readonly (readonly [event: string | undefined, data: unknown])[]) =>
  new Response(
    events
      .map(
        ([event, data]) =>
          `${event ? `event: ${event}\n` : ""}data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`,
      )
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  )

const typed = (events: readonly ({ readonly type: string } & Record<string, unknown>)[]) =>
  sse(events.map((event) => [event.type, event] as const))

// "Done." in the words of each API a chat and an agent can both call.
const answers: Record<string, () => Response> = {
  "/v1/chat/completions": () =>
    sse([
      [undefined, { id: "one", object: "chat.completion.chunk", choices: [{ index: 0, delta: { content: "Done." } }] }],
      [
        undefined,
        { id: "one", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      ],
      [undefined, "[DONE]"],
    ]),
  "/v1/messages": () =>
    typed([
      {
        type: "message_start",
        message: {
          id: "one",
          type: "message",
          role: "assistant",
          model: "one",
          content: [],
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ]),
  "/v1/responses": () => {
    const item = { type: "message", id: "msg_one", role: "assistant", status: "completed" }
    const content = [{ type: "output_text", text: "Done.", annotations: [] }]
    return typed([
      { type: "response.created", response: { id: "resp_one", created_at: 1, model: "one" } },
      { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
      { type: "response.output_text.delta", item_id: "msg_one", output_index: 0, content_index: 0, delta: "Done." },
      { type: "response.output_item.done", output_index: 0, item: { ...item, content } },
      {
        type: "response.completed",
        response: {
          id: "resp_one",
          created_at: 1,
          model: "one",
          output: [{ ...item, content }],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      },
    ])
  },
}

/** A model server on this computer that keeps every request and answers in the words of the API it was asked in. */
export const modelRecorder = Effect.gen(function* () {
  const requests: Recorded[] = []
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const url = new URL(request.url)
          const answer = answers[url.pathname]
          if (!answer) return Response.json({ error: { message: "Not found" } }, { status: 404 })
          requests.push({
            path: url.pathname,
            query: Object.fromEntries(url.searchParams),
            headers: Object.fromEntries(request.headers),
            body: await request.json(),
          })
          return answer()
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  return { requests, url: `http://127.0.0.1:${server.port}/v1` }
})
