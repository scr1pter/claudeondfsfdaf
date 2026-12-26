// Every opener reaches the redesign's place or overlay once one is registered, and today's surface until then or with
// the switch off (frame/doors.ts). The places, overlays, pages and panes here are stand-ins (doors-fixture.ts); the
// openers are the app's own. Also: feeds run once, one toast region, the pane commands and the panel's opening width.
// Run: bunx playwright test e2e/signature/doors.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario, projects } from "../tools/signature-scenarios/base"
import newSession from "../tools/signature-scenarios/new-session"
import { cloudHost } from "../tools/signature-states/More"
import { installDoorFixtures, type DoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"

const SERVER = "http://127.0.0.1:4096"
const PLACES = ["settings", "vectorscope", "agent-dashboard", "connections", "automations", "search"]
const OVERLAYS = [
  "launcher",
  "coordinated-runs",
  "getting-started",
  "help-drawer",
  "feedback",
  "walkthrough",
  "palette",
]

async function open(
  page: Page,
  fixtures: DoorFixtures,
  input: {
    on?: boolean
    storage?: Record<string, string>
    settings?: Record<string, unknown>
    path?: string
    setup?: ReturnType<typeof scenario>
  } = {},
) {
  const setup = input.setup ?? scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await installDoorFixtures(page, fixtures)
  await seedSignature(page, {
    on: input.on ?? true,
    settings: input.settings,
    storage: { ...setup.storage, ...input.storage },
  })
  await page.goto(input.path ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return setup
}

const door = (page: Page, id: string) => page.locator(`[data-door="${id}"]`)
const verb = (page: Page, name: string) =>
  page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: new RegExp(`^${name}`) })
const footer = (page: Page, name: string) =>
  page.locator("[data-vector-nav-footer]").getByRole("button", { name, exact: true })
const mod = (page: Page) => page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
const more = async (page: Page, name: string) => {
  await verb(page, "More").click()
  await page.getByRole("menuitem", { name: new RegExp(`^${name}`) }).click()
}
const help = async (page: Page, name: string) => {
  await footer(page, "Help").click()
  await page.getByRole("menuitem", { name, exact: true }).click()
}

test("flag on: the sidebar's openers reach the registered places", async ({ page }) => {
  await open(page, { places: PLACES, settings: ["general"] })
  for (const [name, id] of [
    ["Search", "search"],
    ["Automations", "automations"],
    ["Vectorscope", "vectorscope"],
  ] as const) {
    await verb(page, name).click()
    await expect(door(page, `place:${id}`)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/place/${id}$`))
  }
  await more(page, "Agent Dashboard")
  await expect(door(page, "place:agent-dashboard")).toBeVisible()
  await more(page, "MCP")
  await expect(door(page, "place:connections")).toHaveAttribute("data-rest", "mcp")
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("flag on: Settings opens the place once the page is there", async ({ page }) => {
  const setup = await open(page, { places: PLACES, settings: ["general"] })
  await footer(page, "Settings").click()
  await expect(door(page, "place:settings")).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)

  await page.goto(setup.paths.session)
  await page.keyboard.press(`${await mod(page)}+Comma`)
  await expect(door(page, "place:settings")).toBeVisible()
})

test("flag on: Settings opens today's dialog while the page is not built", async ({ page }) => {
  await open(page, { places: PLACES, settings: ["usage"], unbuilt: ["general"] })
  await page.keyboard.press(`${await mod(page)}+Comma`)
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(page).not.toHaveURL(/\/place\//)
})

test("flag on: Host settings, Pair a phone and Connected tools open the page they name", async ({ page }) => {
  await open(
    page,
    { places: PLACES, settings: ["general", "servers", "remote"] },
    {
      storage: {
        // The board's three hosts, the connected workspace and the desktop app's Remote page: all from the dev sample.
        "vector.signature.sample.v1": JSON.stringify({
          more: { connected: true },
          tree: { hosts: [cloudHost, { name: "build-box", kind: "server", offline: true }] },
          settings: { pages: { remote: true } },
        }),
      },
    },
  )
  await more(page, "Connected tools")
  await expect(page).toHaveURL(/\/place\/connections$/)

  const host = page.locator('[data-vxs-part="tree-host-head"]').first()
  await host.locator('[data-component="vxs-tree-host"]').click()
  await page.getByRole("menuitem", { name: "Pair a phone" }).click()
  await expect(page).toHaveURL(/\/place\/settings\/remote$/)

  await host.hover()
  await host.locator('[data-component="vxs-tree-view"]').click()
  await page.getByRole("menuitem", { name: "Host settings" }).click()
  await expect(page).toHaveURL(/\/place\/settings\/servers$/)
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("flag on: the overlays' openers reach the registered overlays", async ({ page }) => {
  await open(
    page,
    { overlays: OVERLAYS, runs: { total: 2, running: 1 } },
    {
      storage: {
        "vector.onboarding.v1": JSON.stringify({ tour: true }),
      },
    },
  )
  await verb(page, "Search").click()
  await expect(door(page, "overlay:palette")).toBeAttached()
  await more(page, "Getting started")
  await expect(door(page, "overlay:getting-started")).toBeAttached()
  await more(page, "Coordinated runs")
  await expect(door(page, "overlay:coordinated-runs")).toBeAttached()
  await help(page, "Send feedback")
  await expect(door(page, "overlay:feedback")).toBeAttached()
  await help(page, "Take the tour")
  await expect(door(page, "overlay:walkthrough")).toBeAttached()
  // The composer hands several tasks to the launcher with this event.
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Fix the tests", "Update the docs"] } }),
    ),
  )
  await expect(door(page, "overlay:launcher")).toBeAttached()
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("flag on, nothing registered: the openers still open today's surfaces", async ({ page }) => {
  await open(page, { unbuilt: ["general"] })
  await help(page, "Send feedback")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await footer(page, "Settings").click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(page).not.toHaveURL(/\/place\//)
})

test("flag off: registered places and overlays change nothing", async ({ page }) => {
  await open(page, { places: PLACES, overlays: OVERLAYS, settings: ["general"], panes: ["plan"] }, { on: false })
  await page.keyboard.press(`${await mod(page)}+Comma`)
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(page).not.toHaveURL(/\/place\//)
  await expect(page.locator("[data-door]")).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.dataset.feed)).toBeUndefined()
})

test("flag on: a place opened over a draft keeps acting on the draft's repository", async ({ page }) => {
  await open(page, { places: ["vectorscope"] })
  // The last project of the list, so neither the first one nor a default can stand in for it.
  const directory = projects.filter((project) => project.host === "mac").at(-1)!.directory
  await page.goto(`/${base64Encode(directory)}/session`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page).toHaveURL(/draftId=/)
  await verb(page, "Vectorscope").click()
  await expect(door(page, "place:vectorscope")).toBeVisible()
  // Today's MCP dialog asks for the servers of the repository in front.
  const asked = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/mcp"))
  await more(page, "MCP")
  const request = await asked
  const sent = request.headers()["x-vector-directory"] ?? new URL(request.url()).searchParams.get("directory") ?? ""
  expect(decodeURIComponent(sent)).toBe(directory)
})

const newSessionIn = (page: Page) => page.locator('[data-vxs-part="new-dock"] [data-chip="project"]')

test("flag on: New session on a place starts in the repository of the work it covers", async ({ page }) => {
  // This scenario's engine answers for the folder it is asked about, so the chip names the draft's own repository.
  await open(page, {}, { setup: newSession() })
  // A session of the third repository in the list, so that the first cannot stand in for it.
  await page.goto(`/server/${base64Encode(SERVER)}/session/ses_hands_0`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator("[data-vector-session-header]")).toContainText("Port the hover cards")
  await verb(page, "Artifacts").click()
  await expect(page).toHaveURL(/\/place\/artifacts/)
  await verb(page, "New session").click()
  await expect(page).toHaveURL(/draftId=/)
  await expect(newSessionIn(page)).toHaveText("vector-hands")

  // The draft is the work under the place now, and the shortcut asks the same question.
  await footer(page, "Settings").click()
  await expect(page).toHaveURL(/\/place\/settings/)
  await page.keyboard.press(`${await mod(page)}+KeyT`)
  await expect(page).toHaveURL(/draftId=/)
  await expect(newSessionIn(page)).toHaveText("vector-hands")
})

test("flag on: New session still answers after a session was chosen in the sidebar", async ({ page }) => {
  await open(page, {}, { setup: newSession(), path: `/server/${base64Encode(SERVER)}/session/ses_warn` })
  await page.getByRole("button", { name: /^Fix Codium P8 CI, Needs you/ }).click()
  await expect(page.locator("[data-vector-session-header]")).toContainText("Fix Codium P8 CI")
  await verb(page, "New session").click()
  await expect(page).toHaveURL(/draftId=/)
  await expect(newSessionIn(page)).toHaveText("vector-codium")
})

/** The old layout's addresses, by folder: notifications and today's links still use them, so they are clicked in the page. */
const follow = (page: Page, href: string) =>
  page.evaluate((href) => {
    const link = document.createElement("a")
    link.href = href
    document.getElementById("root")!.append(link)
    link.click()
    link.remove()
  }, href)
const oldSession = (id: string, repository: string) =>
  `/${base64Encode(projects.find((project) => project.name === repository)!.directory)}/session/${id}`

for (const on of [true, false]) {
  const flag = `flag ${on ? "on" : "off"}`

  test(`${flag}: after another session was opened, New session writes into a new one`, async ({ page }) => {
    const sent: string[] = []
    page.on("request", (request) => {
      if (/\/prompt_async(\?|$)/.test(request.url())) sent.push(new URL(request.url()).pathname)
    })
    await open(page, {}, { on, setup: newSession(), path: `/server/${base64Encode(SERVER)}/session/ses_warn` })
    await installLaunched(page, projects.find((project) => project.name === "vector-codium")!.directory)
    const key = `${await mod(page)}+KeyT`
    await page.keyboard.press(key)
    await expect(page).toHaveURL(/draftId=/)
    if (on) await page.getByRole("button", { name: /^Fix Codium P8 CI, Needs you/ }).click()
    if (!on) await follow(page, oldSession("ses_p8", "vector-codium"))
    await expect(page).toHaveURL(/\/server\/[^/]+\/session\/ses_p8$/)
    await page.keyboard.press(key)
    await expect(page).toHaveURL(/draftId=/)
    await page.locator('[data-component="prompt-input"]').click()
    await page.keyboard.type("Port the last test")
    await page.keyboard.press("Enter")
    await expect.poll(() => sent).toEqual(["/session/ses_launched/prompt_async"])
  })

  test(`${flag}: an old address of a session opens it, and New session still answers`, async ({ page }) => {
    await open(page, {}, { on, setup: newSession(), path: oldSession("ses_p8", "vector-codium") })
    await expect(page).toHaveURL(/\/server\/[^/]+\/session\/ses_p8$/)
    await page.keyboard.press(`${await mod(page)}+KeyT`)
    await expect(page).toHaveURL(/draftId=/)
  })
}

test("flag on: the old addresses redirect without the old layout, and Back leaves them out", async ({ page }) => {
  await page.addInitScript(() => {
    const built: string[] = []
    Object.assign(window, { built })
    // Solid makes an element by copying its template, also when it never reaches the page.
    const copy = Node.prototype.cloneNode
    const take = Document.prototype.importNode
    const look = (node: Node) => {
      if (node instanceof Element && node.querySelector('[data-component="sidebar-nav-desktop"]'))
        built.push(location.pathname)
    }
    Node.prototype.cloneNode = function (deep) {
      look(this)
      return copy.call(this, deep)
    }
    Document.prototype.importNode = function <T extends Node>(node: T, deep?: boolean | ImportNodeOptions) {
      look(node)
      return Reflect.apply(take, this, [node, deep])
    }
  })
  await open(page, {}, { setup: newSession(), path: `/server/${base64Encode(SERVER)}/session/ses_warn` })
  await follow(page, oldSession("ses_p8", "vector-codium"))
  await expect(page).toHaveURL(/\/server\/[^/]+\/session\/ses_p8$/)
  await follow(page, `${oldSession("", "vector-hands").replace(/\/$/, "")}?prompt=Port%20it`)
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("Port it")
  const first = page.url()
  await follow(page, oldSession("", "vector-hands").replace(/\/session\/$/, ""))
  await expect(page).not.toHaveURL(first)
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  expect(await page.evaluate(() => Reflect.get(window, "built"))).toEqual([])
  await page.goBack()
  await expect(page).toHaveURL(first)
  await page.goBack()
  await expect(page).toHaveURL(/\/session\/ses_p8$/)
})

test("today's Shortcuts keeps what an old address put on it, also after the new design was tried", async ({ page }) => {
  await open(page, {}, { on: false, setup: newSession(), path: oldSession("ses_p8", "vector-codium") })
  await expect(page).toHaveURL(/\/server\/[^/]+\/session\/ses_p8$/)
  const catalog = () =>
    page.evaluate(() => Object.entries(localStorage).find(([key]) => key.includes("command.catalog"))?.[1] ?? "")
  await expect.poll(catalog).toContain("Toggle sidebar")
  await seedSignature(page, { on: true })
  await page.reload()
  await expect.poll(catalog).toContain("Agent or Editor")
  await seedSignature(page, { on: false })
  await page.reload()
  const settings = page.locator(".settings-v2-workspace")
  await expect(async () => {
    await page.keyboard.press("Meta+Comma")
    await expect(settings).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await settings.getByRole("tab", { name: "Keyboard shortcuts", exact: true }).click()
  await expect(settings.getByText("Toggle sidebar", { exact: true })).toBeVisible()
  await expect(settings.getByText("Agent or Editor", { exact: true })).toHaveCount(0)
})

test("flag on: the app's own Back passes over the old addresses", async ({ page }) => {
  await open(page, {}, { setup: newSession(), path: `/server/${base64Encode(SERVER)}/session/ses_warn` })
  await follow(page, `${oldSession("", "vector-hands").replace(/\/$/, "")}?prompt=Port%20it`)
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("Port it")
  const back = page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Back" })
  await back.click()
  await expect(page).toHaveURL(/\/session\/ses_warn$/)
  await expect(page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Forward" })).toBeEnabled()
})

test("flag on: an address that names no folder says so and goes to the start", async ({ page }) => {
  await open(page, {}, { setup: newSession() })
  await follow(page, "/abcde/session/ses_p8")
  await expect(page.getByText("Invalid directory in URL.")).toBeVisible()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
})

test("flag on: New session knows the session's repository while its server does not answer", async ({ page }) => {
  await open(page, {}, { setup: newSession(), path: `/server/${base64Encode(SERVER)}/session/ses_warn` })
  await page.route(/127\.0\.0\.1:4096\/session\/ses_p8(\?|$)/, (route) => route.abort())
  await page.getByRole("button", { name: /^Fix Codium P8 CI, Needs you/ }).click()
  await expect(page).toHaveURL(/ses_p8/)
  await footer(page, "Settings").click()
  await expect(page).toHaveURL(/\/place\/settings/)
  // Settings has the whole window, so the shortcut stands in for the sidebar's button.
  await page.keyboard.press(`${await mod(page)}+KeyT`)
  await expect(page).toHaveURL(/draftId=/)
  await expect(newSessionIn(page)).toHaveText("vector-codium")
})

test("flag on: New session on a place opened by its address starts in the repository used last", async ({ page }) => {
  const setup = newSession()
  const directory = projects.find((project) => project.name === "vector-hands")!.directory
  const server = { ...JSON.parse(setup.storage!["vector.global.dat:server"]!), lastProject: { local: directory } }
  await open(
    page,
    {},
    { path: "/place/settings", setup, storage: { "vector.global.dat:server": JSON.stringify(server) } },
  )
  // Settings has the whole window, so the shortcut stands in for the sidebar's button.
  await page.keyboard.press(`${await mod(page)}+KeyT`)
  await expect(page).toHaveURL(/draftId=/)
  await expect(newSessionIn(page)).toHaveText("vector-hands")
})

test("flag on: New session on a place with no repository at all goes to the first run", async ({ page }) => {
  await open(page, {}, { storage: { "vector.global.dat:server": JSON.stringify({ projects: {}, lastProject: {} }) } })
  await page.goto("/place/settings")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  // Settings has the whole window, so the shortcut stands in for the sidebar's button.
  await page.keyboard.press(`${await mod(page)}+KeyT`)
  await expect(page).not.toHaveURL(/\/place\//)
  await expect(page.getByRole("region", { name: "New session" })).toBeVisible()
})

/** The desktop's agent workspaces: what was asked for, and the records it made. */
const installWorkspaces = (page: Page) =>
  page.addInitScript(() => {
    const created: Record<string, unknown>[] = []
    const find = async (id: string) => created.find((record) => record.id === id)
    Object.assign(window, {
      created,
      api: {
        parallelWorkspaces: {
          list: async (scope?: { parentSessionId?: string }) =>
            created.filter((record) => record.parentSessionId === scope?.parentSessionId),
          create: async (input: Record<string, unknown>) => {
            const now = new Date().toISOString()
            const record = {
              ...input,
              id: `ws${created.length}`,
              isolatedPath: `/tmp/isolated${created.length}`,
              status: "running",
              mergeState: "none",
              changedFiles: [],
              changedFilesCount: 0,
              activity: [],
              lastAction: "",
              createdAt: now,
              updatedAt: now,
            }
            created.push(record)
            return record
          },
          run: find,
          refresh: find,
        },
      },
    })
  })

/** The engine starts the session that a draft is sent into, and knows it from then on. */
const installLaunched = (page: Page, directory: string) =>
  page.route(/\/session(\/ses_launched)?(\?.*)?$/, (route) => {
    const request = route.request()
    const known = new URL(request.url()).pathname.endsWith("/ses_launched")
    if (request.resourceType() === "document" || (known ? request.method() !== "GET" : request.method() !== "POST"))
      return route.fallback()
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        id: "ses_launched",
        title: "New",
        directory,
        projectID: "p",
        version: "1",
        time: { created: 1, updated: 1 },
      },
    })
  })

const launch = async (page: Page) => {
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Fix the tests"] } })),
  )
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Launch/ })
    .last()
    .click()
}

test("flag on: New session on a place starts beside the session that the draft under it became", async ({ page }) => {
  await installWorkspaces(page)
  const directory = projects.filter((project) => project.host === "mac").at(-1)!.directory
  const setup = newSession()
  // Home is a new session in the repository used last; this one is not the first of the list.
  const server = { ...JSON.parse(setup.storage!["vector.global.dat:server"]!), lastProject: { local: directory } }
  await open(
    page,
    { places: ["vectorscope"] },
    { path: "/", setup, storage: { "vector.global.dat:server": JSON.stringify(server) } },
  )
  await installLaunched(page, directory)
  await expect(page).toHaveURL(/draftId=/)
  await verb(page, "Vectorscope").click()
  await launch(page)
  await expect(page.locator("[data-vector-agent-launcher-overlay]")).toHaveCount(0)
  await expect(door(page, "place:vectorscope")).toBeVisible()
  await verb(page, "New session").click()
  await expect(page).toHaveURL(/draftId=/)
  await expect(newSessionIn(page)).toHaveText("vectordev.ai")
})

for (const deleted of [false, true])
  test(`flag on: agents launched from a place over a draft stay with the session it becomes${deleted ? ", until it is deleted" : ""}`, async ({
    page,
  }) => {
    await installWorkspaces(page)
    await open(page, { places: ["vectorscope"] })
    const directory = projects.filter((project) => project.host === "mac").at(-1)!.directory
    await installLaunched(page, directory)
    await page.goto(`/${base64Encode(directory)}/session`)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(page).toHaveURL(/draftId=/)
    const draft = new URL(page.url()).searchParams.get("draftId")!
    await verb(page, "Vectorscope").click()
    await expect(door(page, "place:vectorscope")).toBeVisible()
    const made = () =>
      page.evaluate(() =>
        (window as unknown as { created: { sourcePath: string; parentSessionId: string }[] }).created.map((record) => [
          record.sourcePath,
          record.parentSessionId,
        ]),
      )
    for (const count of [1, 2]) {
      await launch(page)
      await expect.poll(made).toEqual(Array.from({ length: count }, () => [directory, "ses_launched"]))
      await expect(page.locator("[data-vector-agent-launcher-overlay]")).toHaveCount(0)
      await expect(door(page, "place:vectorscope")).toBeVisible()
    }
    if (!deleted) {
      // The browser's Back is the session the draft became, and Forward the place again.
      await page.goBack()
      await expect(page).toHaveURL(/\/session\/ses_launched/)
      await page.goForward()
      await expect(door(page, "place:vectorscope")).toBeVisible()
      // The sidebar's own Back too.
      await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Back", exact: true }).click()
      await expect(page).toHaveURL(/\/session\/ses_launched/)
      return
    }
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent("vector:session-tabs-removed", { detail: { directory: "", sessionIDs: ["ses_launched"] } }),
      ),
    )
    // Its session is gone, so Back leads Home, as for any draft that is no longer there, and Home is a new session.
    await page.goBack()
    await expect(page).toHaveURL((url) => ![null, draft].includes(url.searchParams.get("draftId")))
    await expect(page).not.toHaveURL(/ses_launched|place\/vectorscope/)
  })

test("flag on: the /mcp command reaches the same place as the More menu", async ({ page }) => {
  await open(page, { places: ["connections"] })
  await page.keyboard.press(`${await mod(page)}+Semicolon`)
  await expect(door(page, "place:connections")).toHaveAttribute("data-rest", "mcp")
})

test("flag on: feeds run while their screen is closed", async ({ page }) => {
  await open(page, { places: ["search"] })
  await expect(page.locator("html")).toHaveAttribute("data-feed", "ran")
})

type ShowToast = (options: { title: string; actions?: { label: string; onClick: () => void }[] }) => void

test("flag on: a toast of either kind shows once, in the redesign's one region, and its buttons work", async ({
  page,
}) => {
  await open(page, { toast: true }, { path: "/place/artifacts" })
  const region = page.locator('[data-vxs="toast-region"]')
  await expect(region).toHaveCount(1)
  await expect(page.locator('[data-component="toast-v2-region"]')).toHaveCount(0)
  // Today's: without a task there is nothing to launch agents for, and the launcher says so in a toast.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Fix the tests"] } })),
  )
  const today = region.getByRole("status").filter({ hasText: "Open a repository first" })
  await expect(today).toHaveCount(1)
  await expect(page.getByText("Open a repository first", { exact: true })).toHaveCount(1)
  const look = (node: Element) => {
    const style = getComputedStyle(node)
    return [style.width, style.backgroundColor, style.borderRadius, style.borderTopColor, style.boxShadow]
  }
  const first = await today.evaluate(look)
  // Today's launcher opens all the same; the toast stays above it, and its button works.
  await expect(page.locator("[data-vector-agent-launcher-overlay]")).toBeVisible()
  await today.getByRole("button", { name: "Dismiss" }).click()
  await expect(today).toHaveCount(0)
  // The redesign's.
  await page.evaluate(() =>
    (globalThis as unknown as { showVxsToast: ShowToast }).showVxsToast({
      title: "Saved",
      actions: [{ label: "Undo", onClick: () => (document.documentElement.dataset.undone = "yes") }],
    }),
  )
  const saved = region.getByRole("status").filter({ hasText: "Saved" })
  await expect(saved).toHaveCount(1)
  // One look: the same card.
  expect(await saved.evaluate(look)).toEqual(first)
  await saved.getByRole("button", { name: "Undo" }).click()
  await expect(page.locator("html")).toHaveAttribute("data-undone", "yes")
  await expect(saved).toHaveCount(0)
})

test("flag on: a toast keeps off the message box and off a dialog's buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await open(page, { toast: true })
  const toast = page.locator('[data-vxs="toast"]')
  const show = () =>
    page.evaluate(() =>
      (globalThis as unknown as { showVxsToast(options: Record<string, unknown>): void }).showVxsToast({
        title: "Update failed",
        persistent: true,
      }),
    )
  const box = async (target: Locator) => (await target.boundingBox())!
  await show()
  const dock = page.locator('[data-component="session-prompt-dock"]')
  await expect
    .poll(async () => (await box(dock)).y - ((await box(toast)).y + (await box(toast)).height))
    .toBeCloseTo(8, 0)
  // A dialog where the toast stands: it makes way, and comes back.
  await page.evaluate(() => {
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.id = "over"
    dialog.style.cssText = "position:fixed;left:400px;right:20px;top:300px;bottom:30px;z-index:300"
    document.body.append(dialog)
  })
  await expect.poll(async () => (await box(toast)).y + (await box(toast)).height).toBeLessThanOrEqual(300)
  await page.evaluate(() => document.getElementById("over")!.remove())
  await expect.poll(async () => (await box(toast)).y).toBeGreaterThan(400)
})

// The model is connected and the repository open, but no answer has come yet: the card counts both as done.
test("flag on: More counts the first steps as the card does", async ({ page }) => {
  await open(page, {}, { storage: { "vector.onboarding.v1": JSON.stringify({ tour: true }) } })
  await verb(page, "More").click()
  const row = page.getByRole("menuitem", { name: /^Getting started/ })
  await expect(row).toContainText("2/3")
  await expect(row).toHaveAttribute("title", "Getting started · 2 of 3 first steps done")
  await row.click()
  await expect(page.locator('[data-vxs-dialog="getting-started"]')).toContainText("2 of 3 first steps.")
})

for (const on of [true, false])
  test(`flag ${on ? "on" : "off"}: a first launch has ${on ? "New session's Get set up card" : "today's Getting started"} alone`, async ({
    page,
  }) => {
    await open(page, {}, { on, path: "/", storage: { "vector.onboarding.v1": "{}" } })
    const checklist = page.getByRole("button", { name: "Close getting started", exact: true })
    const card = page.locator('[data-vxs-part="setup"]')
    await expect(on ? card : checklist).toBeVisible()
    // The checklist comes 600 ms after the start.
    await page.waitForTimeout(1_500)
    await expect(on ? checklist : card).toHaveCount(0)
    await expect(page.locator('[data-vxs-dialog="getting-started"]')).toHaveCount(0)
  })

test("flag on: a shortcut the person recorded replaces the default one", async ({ page }) => {
  await open(page, {}, { settings: { keybinds: { "sidebar.toggle": "mod+shift+u" } } })
  const sidebar = page.locator('[data-vxs-part="sidebar-verbs"]')
  await expect(sidebar).toBeVisible()
  await page.keyboard.press(`${await mod(page)}+KeyB`)
  await page.waitForTimeout(300)
  await expect(sidebar).toBeVisible()
  await page.keyboard.press(`${await mod(page)}+Shift+KeyU`)
  await expect(sidebar).toBeHidden()
})

test("flag on: the sidebar's tooltips name the keys the person has", async ({ page }) => {
  // Search has none, Back has another, and Forward's own went to the Live popover.
  const keybinds = {
    "sidebar.toggle": "mod+shift+u",
    "file.open": "none",
    "common.goBack": "mod+j",
    "live.open": "mod+]",
  }
  await open(page, {}, { settings: { keybinds } })
  const mac = (await mod(page)) === "Meta"
  const hide = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Hide sidebar" })
  await expect(hide).toHaveAttribute("title", mac ? "Hide sidebar  ⇧⌘U" : "Hide sidebar  Ctrl+Shift+U")
  await expect(verb(page, "Search")).toHaveAttribute("title", "Search")
  const step = (name: RegExp) => page.locator("[data-vxs-sidebar]").getByRole("button", { name })
  await expect(step(/^Back/)).toHaveAttribute("title", mac ? "Back  ⌘J" : "Back  Ctrl+J")
  await expect(step(/^Forward/)).toHaveAttribute("title", "Forward")
  await expect(verb(page, "New session")).toHaveAttribute("title", mac ? "New session  ⌘N" : "New session  Ctrl+N")
  await hide.click()
  const show = page.locator('[data-vxs-part="hidden-chrome"]').getByRole("button", { name: /^Show sidebar/ })
  await expect(show).toHaveAttribute("title", mac ? "Show sidebar  ⇧⌘U" : "Show sidebar  Ctrl+Shift+U")
})

test("flag on: only a strip of open sessions that is drawn takes the window's first row", async ({ page }) => {
  const setup = await open(page, {}, { path: "/new-session", storage: { "vector.shell.session-tabs.v1": "true" } })
  const stage = page.locator("[data-vxs-stage]")
  const strip = page.locator("[data-vxs-session-tabs]")
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  await expect(strip).toHaveCount(0)
  await expect(stage).not.toHaveAttribute("data-vxs-tabbed")
  await page.goto(setup.paths.session)
  await expect(strip).toBeVisible()
  await expect(stage).toHaveAttribute("data-vxs-tabbed", "")
  await strip
    .getByRole("button", { name: /^Close/ })
    .last()
    .click()
  await expect(strip).toHaveCount(0)
  await expect(stage).not.toHaveAttribute("data-vxs-tabbed")
})

const chat = (page: Page) =>
  page.locator("[data-vector-session-conversation]").evaluate((node) => (node as HTMLElement).offsetWidth)

test("flag on: the panel opens as wide as its first pane's board and keeps that width", async ({ page }) => {
  await open(page, { panes: ["plan"] })
  const stage = await page.locator("[data-vector-session-split]").evaluate((node) => (node as HTMLElement).offsetWidth)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitemradio", { name: /^More/ }).click()
  await expect(door(page, "pane:plan")).toBeVisible()
  await expect.poll(() => chat(page)).toBe(stage - 656)
  const strip = page.locator('#review-panel [data-vxs-part="panel-strip"]')
  await expect(strip.getByRole("img", { name: "2 of 5 steps" })).toHaveText("2/5")

  // Another tab keeps it.
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(strip.getByRole("tab", { name: /^Changes/ })).toHaveAttribute("aria-selected", "true")
  await expect.poll(() => chat(page)).toBe(stage - 656)

  // Opened again with Changes first, it is Changes' width.
  await strip.getByRole("button", { name: "Close panel" }).click()
  await expect.poll(() => chat(page)).toBe(stage)
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect.poll(() => chat(page)).toBe(stage - 537)

  // A drag starts from the width on screen, and wins from then on.
  const edge = await page.locator("#review-panel").evaluate((node) => node.getBoundingClientRect().x)
  await page.mouse.move(edge, 400)
  await page.mouse.down()
  await page.mouse.move(edge - 60, 400, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => chat(page)).toBe(stage - 537 - 60)
  await strip.getByRole("button", { name: "Close panel" }).click()
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitemradio", { name: /^More/ }).click()
  await expect.poll(() => chat(page)).toBe(stage - 537 - 60)
})

test("flag on: a pane's command opens it, runs onCommand, and from the palette hides it again", async ({ page }) => {
  await open(page, { panes: ["plan"] })
  // ⌘K also searches files; the scenario's own answer is no list.
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  const run = async () => {
    await page.keyboard.press(`${await mod(page)}+KeyK`)
    await page.getByRole("dialog").getByRole("combobox").fill("Toggle More")
    await page.getByRole("dialog").getByText("Toggle More").first().click()
  }
  await run()
  await expect(door(page, "pane:plan")).toBeVisible()
  await expect(page.locator("html")).toHaveAttribute("data-pane-command", "palette")
  await run()
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
})

test("flag on: Escape answers the update question over a full-screen page and stays on that page", async ({ page }) => {
  await page.route(/\/session\/status(\?.*)?$/, (route) => route.fulfill({ json: { ses_busy: { type: "busy" } } }))
  await open(page, { update: "9.9.9" })
  await page.evaluate(() => {
    history.pushState({}, "", "/place/connections")
    dispatchEvent(new PopStateEvent("popstate"))
  })
  await expect(page).toHaveURL(/\/place\/connections$/)
  // The stand-in arrives after the sidebar's first drawing, and only an updater would announce it: draw it again.
  await page.getByRole("button", { name: "Hide sidebar" }).click()
  await page.getByRole("button", { name: "Show sidebar" }).click()
  await page.locator("[data-vector-update]").click()
  const question = page.getByRole("alertdialog", { name: "Restart to update to Vector 9.9.9?" })
  await expect(question.getByRole("button", { name: "Later" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(question).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/connections$/)
})

test("flag on: the Agent and Editor switch says what the session on screen shows", async ({ page }) => {
  await open(page, {})
  const mode = page.locator('[data-vxs-part="mode-switch"]')
  const editor = page.locator("[data-vxs-code-editor]")
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^Recheck keyboard focus/ })
    .first()
    .click()
  await expect(page).toHaveURL(/ses_recheck/)
  await mode.getByRole("button", { name: "Editor" }).click()
  await expect(editor).toBeVisible()
  await expect(mode).toHaveAttribute("data-mode", "editor")

  await page.goBack()
  await expect(page).not.toHaveURL(/ses_recheck/)
  await expect(editor).toHaveCount(0)
  await expect(mode).toHaveAttribute("data-mode", "agent")

  // In the session it was opened in, the Editor is still open.
  await page.goForward()
  await expect(editor).toBeVisible()
  await expect(mode).toHaveAttribute("data-mode", "editor")
  await page.getByRole("button", { name: "Back to Vector Agent" }).click()
  await expect(editor).toHaveCount(0)
  await expect(mode).toHaveAttribute("data-mode", "agent")
})
