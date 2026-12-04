import type { VectorClient } from "@vectordevai/sdk/v2/client"
import type { dict } from "@/i18n/en"

type Translate = (key: keyof typeof dict, params?: Record<string, string>) => string

/**
 * Disconnect for a provider that is not a custom one (a custom provider is turned off in disabled_providers instead).
 * Only a key saved in Vector can be removed. A provider the config file sets up is built from that entry whether or not
 * a key is saved, so removing the key does not take it off the list: its notice says so, rather than that its models are
 * gone. The engine reports such a provider as from the config even when an environment variable holds its key, and the
 * app cannot see which variables are set, so the notice names the provider's variables too rather than promise that
 * removing the entry disconnects it. They are examples: a config entry's own env list replaces the built-in one, which
 * applies again once it is removed. Any other provider is called disconnected only once the engine, reloaded, no longer
 * lists it: one Vector found on this computer (source "custom"), or whose key an environment variable also holds, stays.
 */
export async function disconnectProvider(input: {
  client: VectorClient
  providerID: string
  name: string
  /** Where the engine says the provider comes from: "api" for a saved key, "config", "custom", or unknown. */
  source: string | undefined
  /** The environment variables the engine reads the provider's key from. */
  env: readonly string[]
  t: Translate
}) {
  const provider = input.name
  const saved =
    input.source === "api"
      ? true
      : (await input.client.auth.exists({ providerID: input.providerID }, { throwOnError: true })).data
  if (saved) {
    await input.client.auth.remove({ providerID: input.providerID }, { throwOnError: true })
    await input.client.global.dispose({ throwOnError: true })
  }
  if (input.source !== "config") {
    const listed =
      !saved || (await input.client.provider.list({}, { throwOnError: true })).data.connected.includes(input.providerID)
    if (!listed)
      return {
        variant: "success" as const,
        title: input.t("provider.disconnect.toast.disconnected.title", { provider }),
        description: input.t("provider.disconnect.toast.disconnected.description", { provider }),
      }
    return {
      variant: saved ? ("success" as const) : undefined,
      title: input.t(
        saved ? "provider.disconnect.toast.keyRemoved.title" : "provider.disconnect.toast.computer.title",
        {
          provider,
        },
      ),
      description:
        input.env.length > 0
          ? input.t("provider.disconnect.toast.computer.envDescription", { provider, env: input.env.join(", ") })
          : input.t("provider.disconnect.toast.computer.description", { provider }),
    }
  }
  return {
    variant: saved ? ("success" as const) : undefined,
    title: input.t(
      saved ? "provider.disconnect.toast.keyRemoved.title" : "provider.disconnect.toast.configured.title",
      { provider },
    ),
    description:
      input.env.length > 0
        ? input.t("provider.disconnect.toast.configured.envDescription", {
            provider,
            id: input.providerID,
            env: input.env.join(", "),
          })
        : input.t("provider.disconnect.toast.configured.description", { provider, id: input.providerID }),
  }
}
