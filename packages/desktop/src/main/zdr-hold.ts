import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import type { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { ServerReadyData } from "../preload/types"

// Zero data retention for what the main process itself sends to vectordev.ai with a person's words in it: a prompt for
// the cloud computer, a question for the help assistant, the reply of a Vector everywhere job. The app's own engine
// holds the setting, so it is asked each time, over its owner-only routes, and only its plain "off" lets anything go. It
// is asked for that alone (GET /global/zdr): GET /zdr also loads a project and decides every model.

const TIMEOUT_MS = 10_000

/**
 * Why words stay on this computer, or undefined when they may go. With `session`, a conversation that started under
 * zero data retention stays held after it is turned off. One this engine does not have lives on another server, whose
 * settings only the app can read: it asked that server before the request reached the main process.
 */
export async function zdrHold(
  engine: () => Promise<ServerReadyData>,
  session?: string,
  fetcher: typeof fetch = fetch,
): Promise<ZdrCopy.Hold | undefined> {
  const [status, conversation] = await Promise.all([
    read(engine, "/global/zdr", fetcher),
    session === undefined ? undefined : read(engine, `/session/${encodeURIComponent(session)}`, fetcher),
  ])
  if (status?.body?.enabled === true) return "on"
  const metadata = conversation?.body?.metadata
  if (metadata && typeof metadata === "object" && ZDR_STICKY_METADATA in metadata) return "started"
  if (status?.body?.enabled !== false) return "unknown"
  if (session === undefined || conversation?.status === 404 || conversation?.body?.id === session) return undefined
  return "unknown"
}

/** An engine answer: its status, and its body when it succeeded with an object. Undefined when nothing answered. */
async function read(engine: () => Promise<ServerReadyData>, path: string, fetcher: typeof fetch) {
  return engine()
    .then(async (server) => {
      const response = await fetcher(new URL(path, server.url), {
        headers: server.password
          ? {
              authorization: `Basic ${Buffer.from(`${server.username ?? "vector"}:${server.password}`).toString("base64")}`,
            }
          : {},
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const body: unknown = await response.json().catch(() => undefined)
      return {
        status: response.status,
        body: response.ok && body && typeof body === "object" ? (body as Record<string, unknown>) : undefined,
      }
    })
    .catch(() => undefined)
}
