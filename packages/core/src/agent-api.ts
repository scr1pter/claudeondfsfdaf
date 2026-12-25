export * as AgentApi from "./agent-api"

import { Billing } from "@vectordevai/schema/billing"

// Which model APIs the second engine, which agents in their own workspace run on, can call. The app imports this module
// in the browser to offer no model such an agent would refuse, so nothing here may need Node.

/** Values of a person's own account that the catalog leaves open in some addresses, and where a saved key keeps them. */
export const ACCOUNT_VALUES: Readonly<Record<string, string>> = {
  AZURE_RESOURCE_NAME: "resourceName",
  CLOUDFLARE_ACCOUNT_ID: "accountId",
}

/** Vector's own services, which have routes and an account of their own there. */
export const OWN: ReadonlySet<string> = new Set(["vector", Billing.CODIUM_PROVIDER_ID])

/** Whether a route exists for a provider's package at its address, given the account values an address asks for. */
export function callable(api: { package: string; url?: string }) {
  if (
    Object.keys(ACCOUNT_VALUES)
      .reduce((url, name) => url.replaceAll(`\${${name}}`, ""), api.url ?? "")
      .includes("${")
  )
    return false
  if (api.package === "@ai-sdk/openai-compatible") return api.url !== undefined
  return api.package === "@ai-sdk/openai" || api.package === "@ai-sdk/anthropic"
}
