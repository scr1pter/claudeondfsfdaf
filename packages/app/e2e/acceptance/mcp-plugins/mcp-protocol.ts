// The answers of a small MCP server the mcp-plugins specs connect to: one tool (echo), one prompt (summarize) and one
// resource (notes://today). Plain JSON-RPC with no dependency, so the stdio entry (mcp-stdio.ts) runs from a copy in
// the run's temporary folder and the loopback HTTP server (support.ts) answers the same.

export type Rpc = {
  jsonrpc?: string
  id?: number | string
  method?: string
  params?: Record<string, unknown>
}

/** Text each capability answers with, so a spec can find it in what the model received. */
export const MARKER = {
  prompt: "ACCEPTANCE-PROMPT-7f3a",
  resource: "ACCEPTANCE-NOTES-RESOURCE-91c2",
}

/** The reply to one message, or undefined for a notification, which takes none. */
export function answer(message: Rpc, label: string) {
  if (message.id === undefined || message.id === null) return undefined
  const method = message.method ?? ""
  const handler = handlers[method]
  if (!handler)
    return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Method not found: ${method}` } }
  return { jsonrpc: "2.0", id: message.id, result: handler(message.params ?? {}, label) }
}

const handlers: Record<string, (params: Record<string, unknown>, label: string) => Record<string, unknown>> = {
  initialize: (params, label) => ({
    protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
    capabilities: { tools: {}, prompts: {}, resources: {} },
    serverInfo: { name: `acceptance-${label}`, version: "1.0.0" },
  }),
  ping: () => ({}),
  "logging/setLevel": () => ({}),
  "tools/list": () => ({
    tools: [
      {
        name: "echo",
        description: "Echo the text back, so the acceptance suite sees the call arrive.",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string", description: "What to echo" } },
          required: ["text"],
        },
      },
    ],
  }),
  "tools/call": (params, label) => {
    const args = (params.arguments ?? {}) as { text?: unknown }
    return { content: [{ type: "text", text: `${label} echoed: ${String(args.text ?? "")}` }] }
  },
  "prompts/list": () => ({
    prompts: [
      {
        name: "summarize",
        description: "Summarize a topic for the acceptance suite",
        arguments: [{ name: "topic", description: "What to summarize", required: true }],
      },
    ],
  }),
  "prompts/get": (params) => {
    const args = (params.arguments ?? {}) as { topic?: unknown }
    return {
      description: "Summarize a topic",
      messages: [
        {
          role: "user",
          content: { type: "text", text: `${MARKER.prompt} Summarize ${String(args.topic ?? "")} in one line.` },
        },
      ],
    }
  },
  "resources/list": () => ({
    resources: [
      { uri: "notes://today", name: "today-notes", description: "Today's notes", mimeType: "text/plain" },
    ],
  }),
  "resources/templates/list": () => ({ resourceTemplates: [] }),
  "resources/read": (params) => ({
    contents: [{ uri: String(params.uri ?? ""), mimeType: "text/plain", text: `${MARKER.resource}: ship on Friday.` }],
  }),
}
