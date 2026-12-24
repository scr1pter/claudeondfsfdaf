import type { SessionStatus } from "@vectordevai/sdk/v2/client"

/**
 * That a turn waits for a model server that answers other requests first, in words for the row that says "Thinking"
 * otherwise. The other request may be this session's own, such as its title, so the sentence names no session.
 */
export function modelWait(
  status: SessionStatus | undefined,
  t: (key: "vxs.work.waiting" | "vxs.work.waiting.host", values: Record<string, string>) => string,
) {
  if (status?.type !== "busy" || !status.waiting) return
  // The template reads "$" in a value as a replacement pattern.
  const model = status.waiting.model.replaceAll("$", "$$$$")
  if (!status.waiting.host) return t("vxs.work.waiting", { model })
  return t("vxs.work.waiting.host", { model, host: status.waiting.host })
}
