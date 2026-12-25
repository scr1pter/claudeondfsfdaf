export * as DesktopServe from "./desktop-serve"

import { mkdir } from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect, Schedule } from "effect"
import type { VectorCli } from "./cli-process"

/** A profile's folders, as packages/desktop/src/main/sidecar.ts names them for the engine it starts. */
export const folders = (profile: string) => ({
  VECTOR_AGENT_CONFIG_DIR: path.join(profile, "config", "vector"),
  XDG_DATA_HOME: path.join(profile, "xdg-data"),
  XDG_CONFIG_HOME: path.join(profile, "xdg-config"),
  XDG_CACHE_HOME: path.join(profile, "xdg-cache"),
  XDG_STATE_HOME: path.join(profile, "xdg-state"),
})

export type Request = {
  /** What authorizes the request, however its API sends a key. */
  readonly key: string | null
  readonly headers: Headers
  readonly body: Record<string, unknown>
  /** The last message, as JSON. */
  readonly last: string
}

/** A model server that notes what each request carried. `answer` may name a tool call instead of text. */
export const modelServer = Effect.fnUntraced(function* (
  answer: (request: Request) => Promise<{ text: string } | { tool: string; input: unknown }>,
) {
  const requests: Request[] = []
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => {
          const body: Record<string, unknown> = await request.json().catch(() => ({}))
          const seen = {
            key: request.headers.get("authorization") ?? request.headers.get("x-api-key"),
            headers: request.headers,
            body,
            last: JSON.stringify((Array.isArray(body.messages) ? body.messages.at(-1) : undefined) ?? ""),
          }
          requests.push(seen)
          if (!seen.key) return Response.json({ error: { message: "No key" } }, { status: 401 })
          const reply = await answer(seen)
          if (new URL(request.url).pathname.endsWith("/messages") && "text" in reply) return anthropic(reply.text)
          const delta =
            "text" in reply
              ? { role: "assistant", content: reply.text }
              : {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_1",
                      type: "function",
                      function: { name: reply.tool, arguments: JSON.stringify(reply.input) },
                    },
                  ],
                }
          return new Response(
            [
              { choices: [{ index: 0, delta }] },
              { choices: [{ index: 0, delta: {}, finish_reason: "text" in reply ? "stop" : "tool_calls" }] },
            ]
              .map((chunk) => `data: ${JSON.stringify({ id: "one", object: "chat.completion.chunk", ...chunk })}\n\n`)
              .join("") + "data: [DONE]\n\n",
            { headers: { "content-type": "text/event-stream" } },
          )
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  return { requests, url: `http://127.0.0.1:${server.port}/v1` }
})

// The same answer to a request in Anthropic's format.
function anthropic(text: string) {
  const usage = { input_tokens: 1, output_tokens: 1 }
  return new Response(
    [
      {
        type: "message_start",
        message: { id: "one", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, usage },
      },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage },
      { type: "message_stop" },
    ]
      .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  )
}

/** Starts the engine as the desktop does, with its folders and its encrypted key store. The key is made up. */
export const start = Effect.fnUntraced(function* (
  vector: VectorCli,
  input: { profile: string; env?: Record<string, string> },
) {
  const env = folders(input.profile)
  yield* Effect.promise(() => Promise.all(Object.values(env).map((folder) => mkdir(folder, { recursive: true }))))
  const server = yield* vector.serve({
    env: {
      ...env,
      VECTOR_CONFIG_CONTENT: "{}",
      VECTOR_DISABLE_PROJECT_CONFIG: "0",
      VECTOR_AUTH_CONTENT: "",
      VECTOR_CREDENTIAL_KEY: Buffer.alloc(32, 7).toString("base64"),
      ...input.env,
    },
    readyTimeoutMs: 60_000,
  })
  /** Every answer the engine gave, as text. */
  const answers: string[] = []
  const reply = async (method: string, route: string, body?: unknown) => {
    const response = await fetch(new URL(route, server.url), {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    answers.push(text)
    return { ok: response.ok, text }
  }
  const call = async (method: string, route: string, body?: unknown) => {
    const { ok, text } = await reply(method, route, body)
    expect({ route, ok, body: ok ? "" : text }).toEqual({ route, ok: true, body: "" })
    return text ? JSON.parse(text) : undefined
  }
  const send = (method: string, route: string, body?: unknown) => Effect.promise(() => call(method, route, body))
  const at = (route: string, key: "directory" | "location[directory]", directory: string) =>
    `${route}?${new URLSearchParams({ [key]: directory }).toString()}`
  const models = (directory: string) =>
    send("GET", at("/api/model", "location[directory]", directory)).pipe(
      Effect.map((body: { data: { providerID: string; id: string }[] }) => body.data),
    )
  return {
    answers,
    reply,
    call,
    send,
    at,
    models,
    /** The models an agent there is offered, once they are what `check` waits for: the catalog fills as a folder opens. */
    until: (directory: string, check: (providers: string[]) => boolean) =>
      models(directory).pipe(
        Effect.map((found) => [...new Set(found.map((model) => model.providerID))]),
        Effect.filterOrFail(check),
        Effect.retry(Schedule.spaced("200 millis").pipe(Schedule.both(Schedule.recurs(100)))),
      ),
  }
})
