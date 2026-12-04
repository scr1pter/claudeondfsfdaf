// A scripted OpenAI-compatible model server for acceptance runs. The engine talks to it as an `lmstudio`-style provider;
// specs program its replies and read back every request under /control. Nothing here reaches a real provider.
//
//   bun e2e/acceptance/model-server.ts [port]    prints {"port":<n>} once it listens on 127.0.0.1 (port 0, the default,
//                                                lets the system pick one)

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
  /**
   * `chat` is a turn of a session: the request offers the agent's tools. `helper` is a request the engine makes on a
   * session's behalf that offers none (memory, skill drafts, compaction), `title` the title helper's. Only chat turns
   * take queued replies; helpers get the helper reply, titles the title text.
   */
  kind: "title" | "helper" | "chat"
  /**
   * Where the answer came from: the queue, the default reply when nothing queued matched, or the helper or title text.
   * `stale` is a turn of a session an earlier test drove (one seen before the last reset), answered with a 400 the
   * engine does not retry, so it never takes a reply queued for the test now running.
   */
  source: "title" | "helper" | "queue" | "default" | "stale"
  /** The session the request is for, from its X-Session-Id header. */
  session?: string
  /** For a subagent's session, the session that started it. */
  parent?: string
  body: Record<string, unknown>
  /** What the model answered. */
  reply: Reply
  at: number
}

const initial = () => ({
  queue: [] as Reply[],
  fallback: { text: "Scripted default reply." } as Reply,
  // Empty: a memory or skill helper finds nothing to keep in it.
  helper: { text: "" } as Reply,
  title: "Acceptance session",
  hits: [] as Hit[],
})

export function startModelServer(port = 0) {
  const state = initial()
  let calls = 0
  // Replies still streaming. Not reset with the rest: a stream outlives the test that started it.
  let open = 0
  // Every session seen before the last reset: an earlier test's. Kept across resets.
  const retired = new Set<string>()

  const complete = (request: Request, body: Record<string, unknown>) => {
    const session = request.headers.get("x-session-id") ?? undefined
    const parent = request.headers.get("x-parent-session-id") ?? undefined
    const answer = pick(body, session)
    const at = Date.now()
    state.hits.push({ kind: answer.kind, source: answer.source, session, parent, body, reply: answer.reply, at })
    // One line per request in model.log, for reading a failed run: what the engine asked and what it got.
    console.log(
      JSON.stringify({
        at: new Date(at).toISOString(),
        kind: answer.kind,
        source: answer.source,
        session,
        parent,
        prompt: lastUserText(body).slice(0, 200),
        reply: answer.reply,
      }),
    )
    if (answer.reply.error)
      return Response.json(answer.reply.error.body ?? { error: { message: "Scripted model error" } }, {
        status: answer.reply.error.status,
      })
    return stream(answer.reply)
  }

  // Only a turn takes a queued reply, so a title or helper request the engine sends once a test is over never takes
  // the next test's; nor does a turn of an earlier test's session, such as the engine's retry of a failed request.
  const pick = (
    body: Record<string, unknown>,
    session: string | undefined,
  ): { kind: Hit["kind"]; source: Hit["source"]; reply: Reply } => {
    if (JSON.stringify(body.messages ?? "").includes("Generate a title for this conversation"))
      return { kind: "title", source: "title", reply: { text: state.title } }
    if (!Array.isArray(body.tools) || body.tools.length === 0)
      return { kind: "helper", source: "helper", reply: state.helper }
    if (session && retired.has(session))
      return {
        kind: "chat",
        source: "stale",
        reply: { error: { status: 400, body: { error: { message: "Scripted model: a session of an earlier test" } } } },
      }
    const prompt = lastUserText(body)
    const index = state.queue.findIndex((reply) => !reply.match || prompt.includes(reply.match))
    if (index === -1) return { kind: "chat", source: "default", reply: state.fallback }
    return { kind: "chat", source: "queue", reply: state.queue.splice(index, 1)[0] }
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
    let live = true
    const finish = () => {
      if (!live) return false
      live = false
      open -= 1
      return true
    }
    open += 1
    return new Response(
      new ReadableStream({
        async start(controller) {
          head.forEach((line) => controller.enqueue(encoder.encode(sse(line))))
          if (reply.hold) await Bun.sleep(reply.hold)
          if (!finish()) return
          controller.enqueue(encoder.encode(sse(tail) + "data: [DONE]\n\n"))
          controller.close()
        },
        cancel() {
          finish()
        },
      }),
      { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } },
    )
  }

  const control = async (request: Request, route: string) => {
    if (request.method === "GET" && route === "hits") return Response.json(state.hits)
    if (request.method === "GET" && route === "state")
      return Response.json({ pending: state.queue.length, hits: state.hits.length, open })
    if (request.method === "POST" && route === "queue") {
      const body = await request.json()
      state.queue.push(...(Array.isArray(body) ? body : [body]))
      return Response.json({ pending: state.queue.length })
    }
    if (request.method === "PUT" && route === "default") {
      state.fallback = await request.json()
      return Response.json({ ok: true })
    }
    if (request.method === "PUT" && route === "helper") {
      state.helper = await request.json()
      return Response.json({ ok: true })
    }
    if (request.method === "PUT" && route === "title") {
      state.title = (await request.json()).text
      return Response.json({ ok: true })
    }
    if (request.method === "POST" && route === "reset") {
      state.hits
        .flatMap((hit) => [hit.session, hit.parent])
        .filter((session) => session !== undefined)
        .forEach((session) => retired.add(session))
      Object.assign(state, initial())
      // Where each test starts in model.log.
      const text = await request.text()
      console.log(JSON.stringify({ at: new Date().toISOString(), reset: text ? JSON.parse(text).test : "" }))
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
      if (request.method === "POST" && url.pathname === "/v1/chat/completions")
        return complete(request, await request.json())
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
