import { ZdrCopy } from "@vectordevai/core/zdr/copy"

export type HelpTurn = { role: "user" | "assistant"; content: string }
/** `held` says zero data retention kept the question here, so it is not part of what a later question sends. */
type HelpAnswer = { reply?: string; error?: string; held?: boolean }
type HelpApi = {
  askHelpAssistant?: (input: { messages: HelpTurn[]; context: string }) => Promise<HelpAnswer>
}

// The help assistant is a model behind vectordev.ai that no zero data retention agreement covers, so nothing is sent
// until the engine, asked now, says zero data retention is off. Desktop routes through the main process, which asks
// again; the web build is same-origin.
export async function askAssistant(
  messages: HelpTurn[],
  context: string,
  hold: () => Promise<ZdrCopy.Hold | undefined>,
): Promise<HelpAnswer> {
  const held = await hold()
  if (held) return { error: ZdrCopy.outside("help-assistant", held), held: true }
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
