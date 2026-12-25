import type { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { VectorClient, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { predatesCapabilities, readEngineCapabilities } from "@/features/background-tasks/engine-capabilities"

// Whether zero data retention lets the app itself send a person's words to a service that is no model route: the cloud
// computer, the help assistant. The engine holds its own model calls, so everything else in the app may read "not known"
// as off; here that would send something, so only an answer that says off counts as off.

export type ZdrPolicy = "on" | "off" | "unknown"

/** What an engine is asked with, a whole client or the part of it something holds. */
export type PolicyClient = {
  global: Pick<VectorClient["global"], "health"> & { config: Pick<VectorClient["global"]["config"], "get"> }
  zdr: Pick<VectorClient["zdr"], "get">
  experimental: { capabilities: Pick<VectorClient["experimental"]["capabilities"], "get"> }
}

const READ_MS = 10_000

/**
 * What the engine says now. Off is its own answer, a guest's from the config it reads, or that of an engine older than
 * zero data retention, which reports what it supports without it. An error, a web page or no answer at all is
 * "unknown". `directory` spares the engine from loading another one: the policy is the same in each.
 */
export async function readPolicy(client: PolicyClient | undefined, directory?: string): Promise<ZdrPolicy> {
  if (!client) return "unknown"
  const read = await client.zdr
    .get(directory ? { directory } : undefined, { throwOnError: false, signal: AbortSignal.timeout(READ_MS) })
    .catch(() => undefined)
  if (read?.response?.ok && isStatus(read.data)) return read.data.enabled ? "on" : "off"
  if (isGuest(read?.response?.status)) return guestPolicy(client)
  return withoutRoute(client, READ_MS)
}

/**
 * The policy of an engine that answered GET /zdr with no status: off only when it now reports its flags without zero
 * data retention, or says it is a release from before it could report any. Each question may take `ms`.
 */
export async function withoutRoute(client: PolicyClient, ms: number): Promise<ZdrPolicy> {
  const flags = await readEngineCapabilities(client, undefined, AbortSignal.timeout(ms)).catch(() => undefined)
  if (flags?.answered) return flags.zeroDataRetention ? "unknown" : "off"
  const health = await client.global
    .health({ throwOnError: false, signal: AbortSignal.timeout(ms) })
    .catch(() => undefined)
  return predatesCapabilities(health?.data?.version) ? "off" : "unknown"
}

/** Whether an answer's status is the refusal an invited guest gets from the owner's own routes. */
export function isGuest(status: number | undefined) {
  return status === 401 || status === 403
}

/** What an invited guest is told: the policy in effect, in the config every guest loads the app from. */
export async function guestPolicy(client: Pick<PolicyClient, "global">): Promise<ZdrPolicy> {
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

/**
 * Why words that belong to no one conversation stay here, asked now of every engine they may be about; one that cannot
 * be asked counts as on. All are asked again when another one came on screen meanwhile.
 */
export async function holdAll(engines: () => readonly (PolicyClient | undefined)[]): Promise<ZdrCopy.Hold | undefined> {
  const asked = [...new Set(engines())]
  const policies = await Promise.all(asked.map((engine) => readPolicy(engine)))
  if (policies.includes("on")) return "on"
  if (policies.includes("unknown")) return "unknown"
  return engines().every((engine) => asked.includes(engine)) ? undefined : holdAll(engines)
}

export function isStatus(value: unknown): value is ZdrStatus {
  if (!value || typeof value !== "object") return false
  const status = value as Partial<ZdrStatus>
  return typeof status.enabled === "boolean" && Array.isArray(status.models) && Array.isArray(status.held)
}
