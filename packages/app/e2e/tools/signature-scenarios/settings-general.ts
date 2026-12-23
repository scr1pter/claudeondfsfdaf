// The Settings boards' scenario with an engine global config (U37): the Browser board's three decided sites, served
// for GET and merged on PATCH, as the engine does.
import type { Scenario } from "./base"
import settingsScenario from "./settings"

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
