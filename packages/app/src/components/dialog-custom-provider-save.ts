import type { Config, VectorClient } from "@vectordevai/sdk/v2/client"
import type { LocalProbe } from "@vectordevai/core/local-mode/probe"
import { providerAllowed } from "@vectordevai/schema/provider-policy"
import type { validateCustomProvider } from "./dialog-custom-provider-form"

export async function saveCustomProvider(input: {
  client: VectorClient
  result: NonNullable<ReturnType<typeof validateCustomProvider>["result"]>
  directory?: string
  conflictMessage: string
  updateConfig: (config: Config) => Promise<unknown>
  /** Takes the key back when the provider it was saved for could not be, so that its ID does not read as taken. */
  takeBack?: boolean
  /**
   * Puts the server Vector read on the model server list through the Local API, which asks the owner first when that
   * loosens Vector Local; false when the owner said no. The list is never written with the provider.
   */
  list: (server: { readonly origin: string; readonly pin: LocalProbe.Pin }) => Promise<boolean>
}) {
  const providerID = input.result.providerID
  const [providers, config, credential] = await Promise.all([
    input.client.provider.list({ directory: input.directory }, { throwOnError: true }),
    input.client.config.get({ directory: input.directory }, { throwOnError: true }),
    input.client.auth.exists({ providerID }, { throwOnError: true }),
  ])
  if (
    providerAllowed(providerID) ||
    providers.data.all.some((provider) => provider.id === providerID) ||
    providers.data.connected.includes(providerID) ||
    Object.hasOwn(config.data.provider ?? {}, providerID) ||
    config.data.disabled_providers?.includes(providerID) ||
    credential.data
  ) {
    throw new Error(input.conflictMessage)
  }

  if (input.result.key) {
    // The server checks again while holding the credential-store filesystem lock.
    const saved = await input.client.auth.set(
      { providerID, ifAbsent: "true", auth: { type: "api", key: input.result.key } },
      { throwOnError: false },
    )
    if (saved.response.status === 409) throw new Error(input.conflictMessage)
    if (saved.error) throw new Error("message" in saved.error ? saved.error.message : String(saved.error))
  }

  await input.updateConfig({ provider: { [providerID]: input.result.config } }).catch(async (error) => {
    if (input.takeBack && input.result.key) await input.client.auth.remove({ providerID }).catch(() => undefined)
    throw error
  })
  // The server goes on the list after the provider is saved, and only once the owner agrees.
  return { listed: input.result.local ? await input.list(input.result.local) : false }
}
