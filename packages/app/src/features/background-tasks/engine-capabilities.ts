import { queryOptions } from "@tanstack/solid-query"
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import type { ServerScope } from "@/utils/server-scope"

/*
 * What the connected engine can do, from `GET /experimental/capabilities` (I30). The desktop uses each feature only
 * behind its flag: a missing flag, a 404, a non-JSON answer or an HTML page (an engine older than the route, or a web
 * server in front of it) means "unsupported", so a new desktop on an older engine hides what that engine lacks. Any
 * other failure says nothing about the engine: what it can do is not known until it answers.
 */

export const FLAGS = [
  "backgroundSubagents",
  "workDelegation",
  "subagentLimits",
  "sessionStop",
  "taskPromote",
  "taskResume",
  "taskAttention",
  "taskIsolation",
  "workflows",
  "backgroundShells",
  "vectorscopeSettings",
  "vectorscopeRuns",
  "vectorscopeReviewMemoryControls",
  "vectorscopeReviewMemoryContext",
  "vectorscopeLocalFixes",
  "codeReviewAfterTask",
  "connections",
  // Settings › Zero data retention and the GET /zdr the composer and the model picker read.
  "zeroDataRetention",
  // GET /session/:id/context, which the context ring, the pop-up it opens and the Context tab read.
  "sessionContext",
  // The engine asks by the message box's mode (Manual, Full access); on for the owner, who alone may set it.
  "permissionMode",
] as const

export type EngineFlag = (typeof FLAGS)[number]
/**
 * The flags, and `answered` when an engine reported them. Without it something else answered (an error status, a web
 * page), so a flag that reads off only means that nothing is known of it. `failed` when that says nothing about the
 * engine either: an error status other than 404, or silence.
 */
export type EngineCapabilities = Readonly<Record<EngineFlag, boolean>> & {
  readonly answered?: true
  readonly failed?: true
}

/** Every flag off: what an engine without the route, or one that answered with something else, reads as. */
export const NO_CAPABILITIES: EngineCapabilities = Object.freeze(
  Object.fromEntries(FLAGS.map((flag) => [flag, false])) as Record<EngineFlag, boolean>,
)

const FAILED: EngineCapabilities = Object.freeze({ ...NO_CAPABILITIES, failed: true })

/** A flag is on only when the engine sent `true` for it; anything else, or an answer that is not an object, is off. */
export function parseCapabilities(data: unknown): EngineCapabilities {
  if (!data || typeof data !== "object" || Array.isArray(data)) return NO_CAPABILITIES
  const record = data as Record<string, unknown>
  return Object.fromEntries(FLAGS.map((flag) => [flag, record[flag] === true])) as Record<EngineFlag, boolean>
}

// The SDK's response interceptor throws this for a text/html answer (packages/sdk/js/src/v2/client.ts).
const HTML_ANSWER = /Server responded with text\/html/

type CapabilitiesClient = {
  experimental: { capabilities: Pick<VectorClient["experimental"]["capabilities"], "get"> }
}

const DEADLINE_MS = 30_000

/**
 * Reads the flags once. Any answer the engine gave (a 404, an error status, HTML, text or JSON that is not an object)
 * is final and reads as every flag off, and so does silence until the deadline: a message waits for the flags. An error
 * status other than 404 and silence are `failed`, so that nobody takes them for an engine without the route. Only a
 * failure with no answer at all (the network) throws, so the query retries it instead of hiding features until the next
 * reconnect.
 */
export async function readEngineCapabilities(
  client: CapabilitiesClient,
  signal?: AbortSignal,
  deadline = AbortSignal.timeout(DEADLINE_MS),
): Promise<EngineCapabilities> {
  const result = await client.experimental.capabilities
    .get(undefined, { throwOnError: false, signal: signal ? AbortSignal.any([signal, deadline]) : deadline })
    .catch((error: unknown) => {
      if (deadline.aborted) return undefined
      if (!(error instanceof Error) || !HTML_ANSWER.test(error.message)) throw error
      // A web server in front of the engine answers with a page too when it cannot reach the engine.
      const status = (error.cause as { status?: number } | undefined)?.status ?? 404
      return { data: undefined, error, response: { ok: status < 300, status } }
    })
  if (!result || (!result.response && deadline.aborted)) return FAILED
  if (!result.response) throw result.error instanceof Error ? result.error : new Error("Cannot reach the engine")
  if (result.response.status === 404) return NO_CAPABILITIES
  if (!result.response.ok) return FAILED
  const flags = parseCapabilities(result.data)
  return reportsCapabilities(result.data) ? { ...flags, answered: true } : flags
}

/** Whether an answer is an engine's own: every engine with the route reports backgroundSubagents. */
export function reportsCapabilities(data: unknown) {
  return typeof (data as { backgroundSubagents?: unknown } | null | undefined)?.backgroundSubagents === "boolean"
}

/**
 * Whether an engine event may change what its flags say (server-sync.tsx reads them again): a reconnect may reach
 * another engine, and a reload of its settings may turn workflows on or off. A global config save emits
 * `global.disposed`; a folder that waited for its running work reloads later, with `server.instance.disposed`.
 */
export function capabilitiesChanged(type: string, reconnect: boolean) {
  return (type === "server.connected" && reconnect) || type === "global.disposed" || type === "server.instance.disposed"
}

/** How long after a failed read, and the query's own tries, the engine is asked again. */
const ASK_AGAIN_MS = 10_000

/** The server-sync query: one copy per server, refetched after a reconnect or a settings reload (server-sync.tsx). */
export const engineCapabilitiesQuery = (scope: ServerScope, client: CapabilitiesClient) =>
  queryOptions<EngineCapabilities>({
    queryKey: [scope, "capabilities"] as const,
    queryFn: ({ signal }) => readEngineCapabilities(client, signal),
    staleTime: Infinity,
    refetchInterval: (query) => (query.state.status === "error" || query.state.data?.failed ? ASK_AGAIN_MS : false),
    // Most engines run on this computer, so the network being down says nothing about reaching one.
    networkMode: "always",
  })

/** The first released engine with the capabilities route. */
const ROUTE_SINCE = "1.99.99"

/** The first engine that joins a message into the running turn (`prompt_async`) instead of refusing it. */
export const STEER_SINCE = "1.99.100"

function versionParts(version: string) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined
}

/** Whether `version` is known to be before `since`; an unknown or unreadable one is not. */
function before(version: string | undefined, since: string) {
  const parts = version ? versionParts(version) : undefined
  if (!parts) return false
  const first = versionParts(since)!
  const index = parts.findIndex((part, position) => part !== first[position])
  return index !== -1 && parts[index]! < first[index]!
}

/**
 * Whether the engine can take a follow-up while it works (5.I.1). Engines before 1.99.100, as `/global/health` reports
 * them, queue instead. An unknown or unreadable version steers: only a known older engine is held back.
 */
export function steerSupported(version: string | undefined) {
  return !before(version, STEER_SINCE)
}

/** Whether `/global/health` names a release from before the route, which so has none of what the route reports. */
export function predatesCapabilities(version: string | undefined) {
  return before(version, ROUTE_SINCE)
}

const steerNoticeShown = new Set<string>()

/** True the first time a server's older engine queues a follow-up in this window, so its notice shows once. */
export function firstSteerNotice(serverKey: string) {
  if (steerNoticeShown.has(serverKey)) return false
  steerNoticeShown.add(serverKey)
  return true
}
