import type { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"

// Whether zero data retention lets the app itself send a person's words to a service that is no model route: the cloud
// computer, the help assistant. The engine holds its own model calls, so everything else in the app may read "not known"
// as off; here that would send something, so only an answer that says off counts as off.

export type ZdrPolicy = "on" | "off" | "unknown"

type Client = {
  global: { config: Pick<VectorClient["global"]["config"], "get"> }
  zdr: Pick<VectorClient["zdr"], "get">
  experimental: { capabilities: Pick<VectorClient["experimental"]["capabilities"], "get"> }
}

const READ_MS = 10_000

/**
 * What the engine says now. Off is its own answer, a guest's from the config it reads, or that of an engine older than
 * zero data retention, which reports what it supports without it. An error, a web page or no answer at all is
 * "unknown".
 */
export async function readPolicy(client: Client | undefined): Promise<ZdrPolicy> {
  if (!client) return "unknown"
  const read = await client.zdr
    .get(undefined, { throwOnError: false, signal: AbortSignal.timeout(READ_MS) })
    .catch(() => undefined)
  if (read?.response?.ok && isStatus(read.data)) return read.data.enabled ? "on" : "off"
  if (isGuest(read?.response?.status)) return guestPolicy(client)
  const capabilities = await client.experimental.capabilities
    .get(undefined, { throwOnError: false, signal: AbortSignal.timeout(READ_MS) })
    .catch(() => undefined)
  // Every engine with the route reports backgroundSubagents, so its absence means something else answered.
  if (!capabilities?.response?.ok || typeof capabilities.data?.backgroundSubagents !== "boolean") return "unknown"
  return capabilities.data.zeroDataRetention === undefined ? "off" : "unknown"
}

/** Whether an answer's status is the refusal an invited guest gets from the owner's own routes. */
export function isGuest(status: number | undefined) {
  return status === 401 || status === 403
}

/** What an invited guest is told: the policy in effect, in the config every guest loads the app from. */
export async function guestPolicy(client: Pick<Client, "global">): Promise<ZdrPolicy> {
  const config = await client.global.config
    .get({ throwOnError: false, signal: AbortSignal.timeout(READ_MS) })
    .catch(() => undefined)
  const enabled = config?.response?.ok ? config.data?.zdr?.enabled : undefined
  if (typeof enabled !== "boolean") return "unknown"
  return enabled ? "on" : "off"
}

/** Why words stay here, or undefined when they may go. `started` is undefined while the conversation is not loaded. */
export function holdOf(policy: ZdrPolicy, started: boolean | undefined): ZdrCopy.Hold | undefined {
  if (policy === "on") return "on"
  if (started) return "started"
  return policy === "unknown" || started === undefined ? "unknown" : undefined
}

export function isStatus(value: unknown): value is ZdrStatus {
  if (!value || typeof value !== "object") return false
  const status = value as Partial<ZdrStatus>
  return typeof status.enabled === "boolean" && Array.isArray(status.models) && Array.isArray(status.held)
}
