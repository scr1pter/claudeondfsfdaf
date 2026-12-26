// Zero data retention as the fake engine answers it, for the screens of the cloud computer (cloud-computer.spec.ts and
// codium.spec.ts). The engine must also say that it has it: `capabilities: { zeroDataRetention: true }`.
import { test, type Page, type Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { installScenario, type Scenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

/** What the engine answers each time it is asked. Undefined: the read fails. */
export type Retention = () => Partial<ZdrStatus> | undefined | Promise<Partial<ZdrStatus>>

/** `server`: only what is asked of it. Default: whatever no other answer was given for. */
export const answerRetention = (page: Page, retention: Retention, server?: string) =>
  page.route(
    (url) => url.pathname.endsWith("/zdr") && (!server || url.origin === server),
    async (route) => {
      const answer = await retention()
      if (!answer) return route.abort()
      return route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          attested: [],
          forced: false,
          locked: false,
          held: [],
          problems: [],
          unreadable: [],
          legacy: [],
          models: [],
          review: { privacy: "standard", attested: [] },
          ...answer,
        },
      })
    },
  )

/** A second server's address, for `openBox`. */
export const BOX = "http://127.0.0.1:4977"
const created = Date.now() - 600_000
/** The one chat on it. */
export const BOX_CHAT = {
  id: "ses_box",
  slug: "ses_box",
  projectID: "proj_box",
  directory: "/srv/packaging",
  title: "Sign the nightly build",
  version: "dev",
  time: { created, updated: created },
}

/**
 * The app with a second server next to the selected one, which has one chat, open at its own address: that does not
 * change which server is selected. `at: "here"` opens the scenario's chat on the selected server instead.
 */
export async function openBox(
  page: Page,
  setup: Scenario,
  input: {
    on?: boolean
    at?: "box" | "here"
    /** Zero data retention on the second server, and on the selected one, which otherwise has none. */
    box: Retention
    here?: Retention
    storage?: Record<string, string>
    /** What the second server has to say, each once. */
    events?: object[]
    /** What the second server answers when it is asked for its chat. */
    chat?: (route: Route) => Promise<void> | undefined
  },
) {
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as { projects: Record<string, unknown> }
  const answers: Record<string, unknown> = {
    "/global/health": { healthy: true, version: "2.0.0" },
    // The list would give the app the chat too.
    "/session": input.chat ? [] : [BOX_CHAT],
    "/session/ses_box": BOX_CHAT,
    "/session/status": {},
    "/provider": { all: [], connected: [], default: {} },
    "/global/config": {},
    "/config": {},
    "/provider/auth": {},
    "/mcp": {},
    "/experimental/capabilities": { backgroundSubagents: false, zeroDataRetention: true },
  }
  const capabilities = input.here ? { capabilities: { zeroDataRetention: true } } : {}
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(
    page,
    { ...setup, mock: { ...setup.mock, ...capabilities } },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({
        ...saved,
        list: [BOX],
        projects: { ...saved.projects, [BOX]: [{ worktree: BOX_CHAT.directory, expanded: true }] },
      }),
      ...input.storage,
    },
  })
  if (input.here) await answerRetention(page, input.here)
  // Said once: the page reads everything anew at each, and this stream ends after every answer.
  const connected = [{ payload: { id: "evt", type: "server.connected", properties: {} } }]
  await page.route(`${BOX}/**`, async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    const path = new URL(route.request().url()).pathname
    if (path === "/global/event")
      return route.fulfill({
        headers: { ...headers, "content-type": "text/event-stream" },
        body: [
          `retry: ${input.events ? 200 : 60_000}`,
          ...[...connected.splice(0), ...(input.events?.splice(0) ?? [])].map(
            (event) => `data: ${JSON.stringify(event)}`,
          ),
          "",
        ].join("\n\n"),
      })
    const chat = path === `/session/${BOX_CHAT.id}` ? input.chat?.(route) : undefined
    if (chat) return chat
    return route.fulfill({ headers, json: answers[path] ?? [] })
  })
  await answerRetention(page, input.box, BOX)
  await page.goto(input.at === "here" ? setup.paths.session : `/server/${base64Encode(BOX)}/session/${BOX_CHAT.id}`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}
