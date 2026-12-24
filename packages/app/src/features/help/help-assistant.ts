import type { ZdrStatus } from "@vectordevai/sdk/v2/client"

export type HelpTurn = { role: "user" | "assistant"; content: string }
type HelpApi = {
  askHelpAssistant?: (input: { messages: HelpTurn[]; context: string }) => Promise<{ reply?: string; error?: string }>
}

export const ZDR_REFUSAL =
  "The help assistant is off while zero data retention is on, because it sends your question to vectordev.ai. The Vector docs answer most questions without it."

export const ZDR_UNREAD =
  "Your question was not sent. Vector could not check whether zero data retention is on, and the help assistant is off while it is."

// The help assistant is a model behind vectordev.ai that no zero data retention agreement covers, so nothing is sent
// while the engine reports zero data retention on. Desktop routes through the main process; the web build is
// same-origin.
export async function askAssistant(messages: HelpTurn[], context: string, zdr: ZdrStatus | undefined) {
  if (zdr?.enabled) return { error: ZDR_REFUSAL }
  const api = (globalThis.window as unknown as { api?: HelpApi } | undefined)?.api
  if (api?.askHelpAssistant) return api.askHelpAssistant({ messages, context })

  const response = await fetch("/api/help/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages, context }),
  }).catch(() => undefined)
  if (!response) return { error: "Vector could not reach the help assistant." }
  const body = (await response.json().catch(() => undefined)) as
    | { reply?: string; error?: { message?: string } }
    | undefined
  if (!response.ok) return { error: body?.error?.message ?? "The help assistant is unavailable right now." }
  return { reply: body?.reply }
}
