import { createMemo, onCleanup, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { LocalPolicy, LocalStatus, LocalUpdate, ZdrModel, ZdrStatus } from "@vectordevai/sdk/v2"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { createSimpleContext } from "./helper"
import { useSDK } from "./sdk"
import { useEvent } from "./event"
import { useToast } from "../ui/toast"

// Vector Local as this terminal UI shows it: the policy of the server it talks to (GET /local), read again whenever
// the server says it changed, and a toast for a block worth telling the user about. Only the server's owner reads
// it; an invited guest gets no Local routes, so the guest's terminal shows no badge. Zero data retention is read beside
// it (GET /zdr), again whenever the server reloads its instances, which a change to it does. Its badge and the model
// picker's "Not zero data retention" group only show what the server decided: the server refuses every model call
// zero data retention does not allow, whatever the terminal UI shows.

export const { use: useVectorLocal, provider: VectorLocalProvider } = createSimpleContext({
  name: "VectorLocal",
  init: () => {
    const sdk = useSDK()
    const event = useEvent()
    const toast = useToast()
    const [store, setStore] = createStore<{ status?: LocalStatus; denied: boolean; zdr?: ZdrStatus }>({
      denied: false,
    })

    const refresh = async () => {
      const result = await sdk.client.local.get().catch(() => undefined)
      // An invited guest is refused every Local route.
      setStore("denied", result?.response?.status === 403)
      if (result?.data) setStore("status", reconcile(result.data))
      return result?.data
    }

    // A server that answers with something other than a status (a guest's 403, an engine without the routes) shows
    // no zero data retention; one that does not answer keeps what it said last.
    const refreshZdr = async () => {
      const result = await sdk.client.zdr.get().catch(() => undefined)
      if (result?.data) setStore("zdr", reconcile(result.data))
      if (result?.response && !result.data) setStore("zdr", undefined)
      return result?.data
    }

    onMount(() => {
      void refresh()
      void refreshZdr()
    })
    onCleanup(event.on("local.updated", () => void refresh()))
    onCleanup(event.on("server.instance.disposed", () => void refreshZdr()))
    onCleanup(
      event.on("local.blocked", (blocked) =>
        toast.show({
          variant: "warning",
          message: `Vector Local blocked ${blocked.properties.source} from reaching ${blocked.properties.origin}.`,
        }),
      ),
    )

    return {
      status: () => store.status,
      denied: () => store.denied,
      refresh,
      badge: createMemo(() => badge(store.status?.policy, remoteHost(sdk.url))),
      /** Zero data retention as the server holds it, or undefined while unread or not offered to this terminal. */
      zdr: () => store.zdr,
      refreshZdr,
      zdrBadge: createMemo(() => zdrBadge(store.zdr, remoteHost(sdk.url))),
      /** Sends a change. A change that loosens Vector Local comes back as `confirm`, with what it loosens. */
      update: async (change: LocalUpdate) => {
        const result = await sdk.client.local.update({ localUpdate: change })
        if (result.data) {
          setStore("status", reconcile(result.data))
          return { type: "applied" as const, status: result.data }
        }
        const error = result.error
        if (error && "name" in error && error.name === "LocalConfirmError")
          return { type: "confirm" as const, changes: error.data.changes }
        return { type: "refused" as const, message: refusal(error) }
      },
    }
  },
})

/**
 * The badge beside the prompt: "Local", "Local · your network" or "Local · no web", who set it, and the server's name
 * when the terminal UI is attached to another computer ("Local on build-box"), whose policy it is.
 */
export function badge(policy: Pick<LocalPolicy, "enabled" | "web" | "lock"> | undefined, host?: string) {
  if (!policy?.enabled) return undefined
  return [
    host ? `Local on ${host}` : "Local",
    ...(policy.web === "none" ? ["no web"] : policy.web === "network" ? ["your network"] : []),
    ...(policy.lock ? ["set by your company"] : []),
  ].join(" · ")
}

/**
 * The badge beside the prompt while zero data retention is on: "ZDR", "web on" when the agent may use the web, who set
 * it, a change in the config file that waits for the owner, and the server's name when the terminal UI is attached to
 * another computer ("ZDR on build-box"), whose setting it is.
 */
export function zdrBadge(status: Pick<ZdrStatus, "enabled" | "web" | "locked" | "held"> | undefined, host?: string) {
  if (!status?.enabled) return undefined
  return [
    host ? `ZDR on ${host}` : "ZDR",
    ...(status.web ? ["web on"] : []),
    ...(status.locked ? ["set by your organization"] : []),
    ...(status.held.length > 0 ? ["change waiting: vector zdr confirm"] : []),
  ].join(" · ")
}

/** The model picker's "Not zero data retention (n)" rows while it is on: every model the server does not allow. */
export function notZdrModels(status: Pick<ZdrStatus, "enabled" | "models"> | undefined) {
  if (!status?.enabled) return []
  return status.models.filter((model) => model.status !== "ready")
}

export function notZdrTitle(count: number) {
  return `Not zero data retention (${count})`
}

/**
 * What choosing a model zero data retention does not allow says, in the server's words: "Not sent: zero data retention
 * is on, and {why} Nothing left this computer. {fix}".
 */
export function zdrRefusal(model: Pick<ZdrModel, "refusal" | "why" | "fix">) {
  if (model.why && model.fix)
    return `Not sent: zero data retention is on, and ${model.why} Nothing left this computer. ${model.fix}`
  // A newer engine may name a refusal this app has no words for; it still counts as refused.
  if (model.refusal && Object.hasOwn(ZdrCopy.COPY, model.refusal)) return ZdrCopy.message(model.refusal)
  return "Not sent: zero data retention is on, and Vector can't confirm this model keeps nothing. Nothing left this computer. Pick a model marked Ready."
}

/**
 * Whether the engine refused a prompt or command under zero data retention (400 with kind "ZeroDataRetention"), as
 * the SDK threw it: the SDK keeps the body under `cause` (packages/sdk/js/src/error-interceptor.ts).
 */
export function isZdrRefusal(error: unknown) {
  if (!(error instanceof Error) || typeof error.cause !== "object" || error.cause === null) return false
  const body: unknown = "body" in error.cause ? error.cause.body : undefined
  return typeof body === "object" && body !== null && "kind" in body && body.kind === "ZeroDataRetention"
}

// The server's host name when it runs on another computer; the terminal UI's own engine answers on this one.
export function remoteHost(url: string) {
  if (!URL.canParse(url)) return undefined
  const host = new URL(url).hostname
  return ["localhost", "127.0.0.1", "[::1]", "vector.internal"].includes(host) ? undefined : host
}

/** What a refused request says, in the server's words when it gave them. */
export function refusal(error: unknown) {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data: unknown = error.data
    if (typeof data === "object" && data !== null && "message" in data && typeof data.message === "string")
      return data.message
  }
  return "Vector Local could not be changed."
}
