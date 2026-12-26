// The Settings boards' scenario with an engine global config (U37): the Browser board's three decided sites, served
// for GET and merged on PATCH, as the engine does, and its one dev server, which answers.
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
  // A provider whose saved key is removed goes off the list, and the engine says that it was reloaded.
  const gone = new Set<string>()
  const events: unknown[] = []
  return {
    ...inner,
    mock: { ...inner.mock, events: () => events.splice(0) },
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
          body: JSON.stringify({ ...providers, connected: providers.connected.filter((id) => !gone.has(id)) }),
        })
      })
      await page.route(/\/auth\/[^/?]+(?:\?|$)/, (route) => {
        if (route.request().method() !== "DELETE") return route.fallback()
        gone.add(new URL(route.request().url()).pathname.split("/").at(-1)!)
        events.push({ directory: "global", payload: { type: "global.disposed", properties: {} } })
        return route.fulfill(json(true))
      })
      // The repository's manifest and lock file, and the dev server they name.
      const json = (body: unknown) => ({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body),
      })
      const manifest = { name: "vectordev.ai web", packageManager: "pnpm@9.0.0", scripts: { dev: "vite --port 4321" } }
      await page.route(/\/file\/content(?:\?|$)/, (route) => {
        if (route.request().method() === "OPTIONS") return route.fallback()
        if (new URL(route.request().url()).searchParams.get("path") !== "package.json") return route.fallback()
        return route.fulfill(json({ type: "text", content: JSON.stringify(manifest) }))
      })
      await page.route(/^http:\/\/localhost:4321\//, (route) =>
        route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, body: "ok" }),
      )
      // Starting it, in a terminal of its own.
      const terminal = { id: "pty_site", title: manifest.name, command: "pnpm", args: ["run", "dev"], pid: 1 }
      await page.route(/\/pty(?:\?|$)/, (route) => {
        if (route.request().method() !== "POST") return route.fallback()
        return route.fulfill(json({ ...terminal, cwd: "/", status: "running" }))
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
