// Settings › Permissions' data (U56.5): the settings scenario with the folder's Allow always answers and an agent with
// rules. F9 opens the page, as in settings.ts.

import type { Page } from "@playwright/test"
import type { Scenario } from "./base"
import settingsScenario, { settingsSample } from "./settings"

type Rule = { permission: string; pattern: string; action: "allow" | "ask" | "deny" }

export const approvedRules: Rule[] = [
  { permission: "bash", pattern: "git status *", action: "allow" },
  { permission: "edit", pattern: "src/**", action: "allow" },
  { permission: "github_create_issue", pattern: "*", action: "allow" },
]

const buildRules: Rule[] = [
  { permission: "*", pattern: "*", action: "allow" },
  { permission: "bash", pattern: "*", action: "ask" },
  { permission: "bash", pattern: "git log *", action: "allow" },
  { permission: "bash", pattern: "rm *", action: "deny" },
  { permission: "read", pattern: "*.env", action: "ask" },
  { permission: "websearch", pattern: "*", action: "deny" },
]

export type PermissionsServer = {
  approved: Rule[]
  /** Answers with an error while true. */
  fail: { list?: boolean; agents?: boolean; forget?: boolean }
  /** Holds an answer until it resolves. */
  hold: { list?: Promise<void>; forget?: Promise<void> }
  /** What was asked for: each list's folder, and each removal's folder and body. */
  listed: string[]
  forgotten: { directory: string; body: unknown }[]
}

export const permissionsServer = (): PermissionsServer => ({
  approved: [...approvedRules],
  fail: {},
  hold: {},
  listed: [],
  forgotten: [],
})

export const permissionAgents = [
  { name: "build", mode: "primary", permission: buildRules, options: {} },
  { name: "research", mode: "all", permission: buildRules, options: {} },
]

type Options = Parameters<typeof settingsScenario>[0] & {
  server?: PermissionsServer
  folder?: boolean
  modes?: boolean
}

export default function scenario(options: Options = {}): Scenario {
  const server = options.server ?? permissionsServer()
  const inner = settingsScenario({ ...options, settings: "permissions" })
  return {
    ...inner,
    mock: {
      ...inner.mock,
      agents: permissionAgents,
      ...(options.modes === false ? {} : { capabilities: { permissionMode: true } }),
    },
    storage: {
      ...inner.storage,
      ...sample(),
      ...(options.folder === false
        ? { "vector.global.dat:server": JSON.stringify({ projects: { local: [] }, lastProject: {} }) }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await routes(page, server)
    },
  }
}

// No board draws the page, so the boards' sample hides its row.
function sample() {
  const storage = settingsSample("general").storage ?? {}
  return Object.fromEntries(
    Object.entries(storage).map(([key, value]) => {
      const data = JSON.parse(value)
      return [
        key,
        JSON.stringify({
          ...data,
          settings: { ...data.settings, pages: { ...data.settings.pages, permissions: true } },
        }),
      ]
    }),
  )
}

export async function routes(page: Page, server: PermissionsServer) {
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  const refuse = { status: 500, headers, json: { message: "The engine did not answer" } }
  await page.route(
    (url) => ["/permission/approved", "/permission/approved/forget", "/agent"].includes(url.pathname),
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
      const directory =
        url.searchParams.get("directory") ?? decodeURIComponent(request.headers()["x-vector-directory"] ?? "")
      if (url.pathname === "/agent") return server.fail.agents ? route.fulfill(refuse) : route.fallback()
      if (url.pathname === "/permission/approved") {
        server.listed.push(directory)
        await server.hold.list
        return route.fulfill(server.fail.list ? refuse : { headers, json: server.approved })
      }
      const body = request.postDataJSON() as { permission: string; pattern: string }
      server.forgotten.push({ directory, body })
      await server.hold.forget
      if (server.fail.forget) return route.fulfill(refuse)
      server.approved = server.approved.filter(
        (rule) => rule.permission !== body.permission || rule.pattern !== body.pattern,
      )
      return route.fulfill({ headers, json: true })
    },
  )
}
