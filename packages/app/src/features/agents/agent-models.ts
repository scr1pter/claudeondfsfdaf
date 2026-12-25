import { AgentApi } from "@vectordevai/core/agent-api"

// Agents in their own workspace run on Vector's second engine. It uses the keys saved in the app, but it calls fewer
// providers' APIs (core's AgentApi) and takes over no sign-in (the engine's SavedKeys). The launcher offers the models
// it can run and names the rest with why.

type AgentModel = { freeModel?: unknown; api?: { npm: string; url: string } }
type AgentProvider = {
  id: string
  name: string
  source: string
  // Read as the app starts, for every connected server: one that names none must not stop the page.
  options?: Record<string, unknown>
  models: Record<string, AgentModel>
}

/** `api`: the engine has no route for it. `signIn`: it is connected without a key of the person's. */
export type Withheld = "api" | "signIn"

/** These providers with the models an agent can run; one without any is left out. */
export const agentProviders = <T extends AgentProvider>(providers: readonly T[]) =>
  providers.flatMap((provider) => {
    const models = Object.entries(provider.models).filter(([, model]) => !withheld(provider, model))
    return models.length ? [{ ...provider, models: Object.fromEntries(models) }] : []
  })

/** The providers whose models an agent cannot run, and how many of them are left out when it can run others. */
export const withheldProviders = (providers: readonly AgentProvider[]) =>
  providers.flatMap((provider) => {
    const models = Object.values(provider.models)
    const reasons = models.flatMap((model) => withheld(provider, model) ?? [])
    const reason = reasons[0]
    if (!reason) return []
    return [
      {
        id: provider.id,
        name: provider.name,
        reason,
        some: reasons.length < models.length ? reasons.length : undefined,
      },
    ]
  })

function withheld(provider: AgentProvider, model: AgentModel): Withheld | undefined {
  if (AgentApi.OWN.has(provider.id) || model.freeModel) return
  if (model.api) {
    const address = provider.options?.baseURL
    const url = typeof address === "string" ? address : model.api.url
    if (!AgentApi.callable({ package: model.api.npm, url: url || undefined })) return "api"
  }
  // The provider list never holds a credential. A sign-in shows as "custom", or as this placeholder beside settings.
  if (provider.source === "custom" || provider.options?.apiKey === "vector-oauth-dummy-key") return "signIn"
}
