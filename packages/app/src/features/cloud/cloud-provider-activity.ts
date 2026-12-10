import { createSignal } from "solid-js"
import type { CloudProviderId } from "./cloud-api"

/** What a provider's Connections card waits on: a browser sign-in, one the person cancelled, or a token check or disconnect. */
export type CloudProviderActivity = "signing-in" | "cancelling" | "working"

/**
 * Each provider's activity on Connections, kept apart. The desktop runs one sign-in per provider, so a Vercel sign-in
 * can wait in the browser while Supabase connects, and neither one ending clears, hides or blocks the other.
 */
export function createCloudProviderActivity() {
  const [activity, setActivity] = createSignal<Partial<Record<CloudProviderId, CloudProviderActivity>>>({})
  const set = (provider: CloudProviderId, value?: CloudProviderActivity) =>
    setActivity((current) => ({ ...current, [provider]: value }))
  return {
    of: (provider: CloudProviderId) => activity()[provider],
    /** A browser sign-in waits for this provider, cancelled or not. */
    signingIn: (provider: CloudProviderId) => {
      const value = activity()[provider]
      return value === "signing-in" || value === "cancelling"
    },
    /** Marks the provider busy, or returns false when it already is. */
    start: (provider: CloudProviderId, value: "signing-in" | "working") => {
      if (activity()[provider]) return false
      set(provider, value)
      return true
    },
    /** Marks this provider's waiting sign-in as cancelled, or returns false when none waits. */
    cancel: (provider: CloudProviderId) => {
      if (activity()[provider] !== "signing-in") return false
      set(provider, "cancelling")
      return true
    },
    finish: (provider: CloudProviderId) => set(provider, undefined),
  }
}
