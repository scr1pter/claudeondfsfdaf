// The Settings boards' scenario with an engine global config (U37): the Browser board's three decided sites, served
// for GET and merged on PATCH, as the engine does.
import type { Scenario } from "./base"
import settingsScenario from "./settings"

const models = (id: string) => ({
  [id]: { id, name: id, limit: { context: 1, output: 1 }, cost: { input: 0, output: 0 }, capabilities: {} },
})
const provider = (id: string, name: string, source: string) => ({
  id,
  name,
  source,
  env: [],
  options: {},
  // A provider of one's own: the app lists one it does not know only when it names its package.
  npm: "@ai-sdk/openai-compatible",
  models: models(`${id}-1`),
})
// The Providers board's three connected providers, and the three popular ones its skeleton rows stand for.
const providers = {
  all: [
    { ...provider("vector-plan", "Vector Codium", "custom"), models: models("vector/codium-auto") },
    provider("your-api-key", "Your API key", "api"),
    provider("local-server", "Local model server", "env"),
    provider("anthropic", "Anthropic", "custom"),
    provider("openai", "OpenAI", "custom"),
    provider("google", "Google", "custom"),
  ],
  connected: ["vector-plan", "your-api-key", "local-server"],
  default: {},
}

const sites = { "https://vectordev.ai": "allow", "http://localhost": "allow", "https://docs.example.com": "allow" }

export default function scenario(options: Parameters<typeof settingsScenario>[0] = {}): Scenario {
  const inner = settingsScenario(options)
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      const config = {
        permission: {
          browser_external: { "*": "ask", ...sites },
          browser_interact: { "*": "ask", ...sites, "https://docs.example.com": "deny" },
        },
      }
      await page.route(/\/provider(?:\?|$)/, (route) => {
        if (route.request().method() === "OPTIONS") return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(providers),
        })
      })
      await page.route(/\/global\/config(?:\?|$)/, (route) => {
        if (route.request().method() === "OPTIONS") return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(config),
        })
      })
    },
  }
}
