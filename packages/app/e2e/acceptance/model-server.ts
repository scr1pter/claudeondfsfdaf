// A scripted OpenAI-compatible model server for acceptance runs. The engine talks to it as an `lmstudio`-style provider;
// specs program its replies and read back every request under /control. Nothing here reaches a real provider.
//
//   bun e2e/acceptance/model-server.ts [port]    prints {"port":<n>} once it listens on 127.0.0.1

export type ToolCall = { name: string; input: unknown }

export type Reply = {
  text?: string
  reasoning?: string
  /** Tool calls the model makes. The engine runs them and asks again with their results, which takes the next reply. */
  tools?: ToolCall[]
  /** Answer with this HTTP status and body instead of a stream. */
  error?: { status: number; body?: unknown }
  /** Milliseconds the stream stays open after its content, before it finishes: time for a spec to press Stop. */
  hold?: number
  /** Only a request whose last user message contains this text takes the reply; others pass it by. */
  match?: string
}

export type Hit = {
  /** Title requests are answered with the title text and never take a queued reply. */
  kind: "title" | "chat"
  /** Where the answer came from: the queue, or the default reply when nothing queued matched. */
  source: "title" | "queue" | "default"
  body: Record<string, unknown>
  at: number
}

const initial = () => ({
  queue: [] as Reply[],
  fallback: { text: "Scripted default reply." } as Reply,
  title: "Acceptance session",
  hits: [] as Hit[],
})

export function startModelServer(port = 0) {
  const state = initial()
  let calls = 0

  const complete = (body: Record<string, unknown>) => {
    if (JSON.stringify(body.messages ?? "").includes("Generate a title for this conversation")) {
      state.hits.push({ kind: "title", source: "title", body, at: Date.now() })
      return stream({ text: state.title })
    }
    const prompt = lastUserText(body)
    const index = state.queue.findIndex((reply) => !reply.match || prompt.includes(reply.match))
    const reply = index === -1 ? state.fallback : state.queue.splice(index, 1)[0]
    state.hits.push({ kind: "chat", source: index === -1 ? "default" : "queue", body, at: Date.now() })
    if (reply.error)
      return Response.json(reply.error.body ?? { error: { message: "Scripted model error" } }, {
        status: reply.error.status,
      })
    return stream(reply)
  }

  const stream = (reply: Reply) => {
    const tools = reply.tools ?? []
    const head = [
      chunk({ role: "assistant" }),
      ...(reply.reasoning ? [chunk({ reasoning_content: reply.reasoning })] : []),
      ...(reply.text ? [chunk({ content: reply.text })] : []),
      ...tools.flatMap((tool, index) => {
        calls += 1
        return [
          chunk({
            tool_calls: [
              { index, id: `call_${calls}`, type: "function", function: { name: tool.name, arguments: "" } },
            ],
          }),
          chunk({ tool_calls: [{ index, function: { arguments: JSON.stringify(tool.input ?? {}) } }] }),
        ]
      }),
    ]
    const tail = chunk({}, tools.length ? "tool_calls" : "stop")
    const encoder = new TextEncoder()
    // A stopped run aborts the request mid-hold; nothing may be written to the cancelled stream after that.
    let open = true
    return new Response(
      new ReadableStream({
        async start(controller) {
          head.forEach((line) => controller.enqueue(encoder.encode(sse(line))))
          if (reply.hold) await Bun.sleep(reply.hold)
          if (!open) return
          controller.enqueue(encoder.encode(sse(tail) + "data: [DONE]\n\n"))
          controller.close()
        },
        cancel() {
          open = false
        },
      }),
      { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
    )
  }

  const control = async (request: Request, route: string) => {
    if (request.method === "GET" && route === "hits") return Response.json(state.hits)
    if (request.method === "GET" && route === "state")
      return Response.json({ pending: state.queue.length, hits: state.hits.length })
    if (request.method === "POST" && route === "queue") {
      const body = await request.json()
      state.queue.push(...(Array.isArray(body) ? body : [body]))
      return Response.json({ pending: state.queue.length })
    }
    if (request.method === "PUT" && route === "default") {
      state.fallback = await request.json()
      return Response.json({ ok: true })
    }
    if (request.method === "PUT" && route === "title") {
      state.title = (await request.json()).text
      return Response.json({ ok: true })
    }
    if (request.method === "POST" && route === "reset") {
      Object.assign(state, initial())
      return Response.json({ ok: true })
    }
    return new Response("unknown control route", { status: 404 })
  }

  return Bun.serve({
    port,
    hostname: "127.0.0.1",
    // A held reply keeps its stream open longer than Bun's default ten-second idle limit.
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname.startsWith("/control/")) return control(request, url.pathname.slice("/control/".length))
      if (request.method === "GET" && url.pathname === "/v1/models")
        return Response.json({ object: "list", data: [{ id: "test-model", object: "model", owned_by: "acceptance" }] })
      if (request.method === "POST" && url.pathname === "/v1/chat/completions") return complete(await request.json())
      return new Response("not found", { status: 404 })
    },
  })
}

export type Message = { role: string; content: unknown }

/** The messages of a chat request, as the engine sent them. */
export function messagesOf(body: Record<string, unknown>) {
  return Array.isArray(body.messages) ? body.messages.filter(isMessage) : []
}

/** A message's text: its content when that is a string, or its text parts joined. */
export function textOf(message: Message | undefined) {
  if (!message) return ""
  if (typeof message.content === "string") return message.content
  if (!Array.isArray(message.content)) return ""
  return message.content.map((part: { text?: unknown }) => (typeof part?.text === "string" ? part.text : "")).join("\n")
}

/** The text of the last user message in a chat request: the prompt the model is answering. */
export function lastUserText(body: Record<string, unknown>) {
  return textOf(messagesOf(body).findLast((message) => message.role === "user"))
}

function isMessage(value: unknown): value is Message {
  return !!value && typeof value === "object" && "role" in value && typeof value.role === "string"
}

function chunk(delta: Record<string, unknown>, finish?: string) {
  return {
    id: "chatcmpl-acceptance",
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "test-model",
    choices: [{ index: 0, delta, finish_reason: finish ?? null }],
    ...(finish ? { usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } } : {}),
  }
}

function sse(value: unknown) {
  return `data: ${JSON.stringify(value)}\n\n`
}

if (import.meta.main) {
  const server = startModelServer(Number(process.argv[2] ?? 0))
  console.log(JSON.stringify({ port: server.port }))
}
