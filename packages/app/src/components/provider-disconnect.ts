import type { VectorClient } from "@vectordevai/sdk/v2/client"
import type { dict } from "@/i18n/en"

type Translate = (key: keyof typeof dict, params?: Record<string, string>) => string

/**
 * Disconnect for a provider that is not a custom one (a custom provider is turned off in disabled_providers instead).
 * A provider the config file sets up is built from that entry whether or not a key is saved, so removing the key does
 * not take it off the list: its notice says so, rather than that its models are gone.
 */
export async function disconnectProvider(input: {
  client: VectorClient
  providerID: string
  name: string
  /** The provider comes from the config file (source "config"). */
  configured: boolean
  t: Translate
}) {
  const provider = input.name
  const saved = input.configured
    ? (await input.client.auth.exists({ providerID: input.providerID }, { throwOnError: true })).data
    : true
  if (saved) {
    await input.client.auth.remove({ providerID: input.providerID }, { throwOnError: true })
    await input.client.global.dispose({ throwOnError: true })
  }
  if (!input.configured)
    return {
      variant: "success" as const,
      title: input.t("provider.disconnect.toast.disconnected.title", { provider }),
      description: input.t("provider.disconnect.toast.disconnected.description", { provider }),
    }
  return {
    variant: saved ? ("success" as const) : undefined,
    title: input.t(
      saved ? "provider.disconnect.toast.keyRemoved.title" : "provider.disconnect.toast.configured.title",
      { provider },
    ),
    description: input.t("provider.disconnect.toast.configured.description", { provider, id: input.providerID }),
  }
}
