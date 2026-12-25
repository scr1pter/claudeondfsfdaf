import { InstallationVersion } from "../installation/version"
import { MAX_STEPS_PROMPT } from "../session/runner/max-steps"

type Part = string | { type?: string; text?: string }

// What Vector itself puts behind an agent's last step, which nobody wrote.
const limit = (part: Part) => (typeof part === "string" ? part : part.text) === MAX_STEPS_PROMPT

/** Attribute actual tool continuations; background session labels do not override the request role. */
export function copilotHeaders(body: unknown) {
  const value = typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : undefined
  const messages = Array.isArray(value?.input) ? value.input : Array.isArray(value?.messages) ? value.messages : []
  const parts = (message: { content?: Part | Part[] }) => [message.content ?? ""].flat()
  const last = messages.findLast((message) => message?.role !== "user" || !parts(message).every(limit))
  const user =
    last?.role === "user" &&
    parts(last).some((part) => (typeof part === "string" || part.type !== "tool_result") && !limit(part))
  return {
    "x-initiator": user ? "user" : "agent",
    ...(JSON.stringify(messages).match(/"type":"(?:image_url|input_image|image)"/)
      ? { "Copilot-Vision-Request": "true" }
      : {}),
  }
}

export function copilotFetch(access: () => Promise<string>, fetcher: typeof fetch = fetch): typeof fetch {
  return Object.assign(
    async (request: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(request instanceof Request ? request.url : String(request))
      if (url.origin !== "https://api.githubcopilot.com" || url.username || url.password)
        throw new Error("Copilot OAuth cannot use another API origin.")
      const headers = new Headers(request instanceof Request ? request.headers : undefined)
      new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
      headers.delete("x-api-key")
      headers.delete("x-initiator")
      headers.set("authorization", `Bearer ${await access()}`)
      headers.set("user-agent", `vector/${InstallationVersion}`)
      headers.set("openai-intent", "conversation-edits")
      for (const [key, value] of Object.entries(copilotHeaders(init?.body))) headers.set(key, value)
      return fetcher(request, { ...init, headers, redirect: "error" })
    },
    { preconnect: fetcher.preconnect },
  )
}
