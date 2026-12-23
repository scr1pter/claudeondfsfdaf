// The app's own servers as hosts of the sidebar tree (audit finding 15): their repositories and sessions, the Hosts
// menu with three of them, and a row that opens on its own server. Every server is a fake.
// Run: bunx playwright test e2e/signature/sidebar-hosts.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

// https: the app's security policy allows plain http to this computer only.
const box = "https://build-box.test"
const spare = "https://spare.test"
const directory = "/srv/packaging"

const session = {
  id: "ses_box",
  slug: "ses_box",
  projectID: "proj_box",
  directory,
  title: "Sign the nightly build",
  version: "dev",
  time: { created: Date.now() - 540_000, updated: Date.now() - 540_000 },
}

/** `box` answers with one repository and one session; `spare` never answers. */
async function open(page: Page, servers: string[]) {
  const setup = scenario()
  const read: string[] = []
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(`${spare}/**`, (route) => route.abort())
  await page.route(`${box}/**`, (route) => {
    const url = new URL(route.request().url())
    const json = (body: unknown) =>
      route.fulfill({ json: body, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } })
    read.push(url.pathname + url.search)
    if (url.pathname === "/global/health") return json({ healthy: true, version: "2.0.0" })
    if (url.pathname === "/session") return json([session])
    if (url.pathname === `/session/${session.id}`) return json(session)
    if (url.pathname.endsWith("/event"))
      return route.fulfill({
        contentType: "text/event-stream",
        body: "",
        headers: { "access-control-allow-origin": "*" },
      })
    if (["/project", "/session/status", "/global/config", "/config", "/provider/auth", "/mcp"].includes(url.pathname))
      return json(url.pathname === "/project" ? [] : {})
    if (url.pathname === "/provider") return json({ all: [], connected: [], default: {} })
    return json([])
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as {
    list?: string[]
    projects: Record<string, unknown>
  }
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({
        ...saved,
        list: servers,
        projects: { ...saved.projects, [box]: [{ worktree: directory, expanded: true }] },
      }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return read
}

const host = (page: Page, name: string) => page.locator('[data-vxs-part="tree-host"]').filter({ hasText: name })

test("a second server is a host with its own repositories and sessions", async ({ page }) => {
  const read = await open(page, [box])
  const group = host(page, "build-box.test")
  await expect(group.getByRole("button", { name: "packaging" })).toBeVisible()
  await expect(group.getByText(session.title)).toBeVisible()
  expect(read.some((url) => url.startsWith("/session?") && url.includes("packaging"))).toBe(true)
  // Two hosts collapse on their own; the Hosts menu starts at three.
  await expect(page.locator('[data-component="vxs-tree-host"][aria-haspopup]')).toHaveCount(0)
})

test("a row of another server opens on that server", async ({ page }) => {
  await open(page, [box])
  await host(page, "build-box.test").getByText(session.title).click()
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(box)}/session/${session.id}$`))
})

test("another server's repository has no menu, which would act on the current one", async ({ page }) => {
  await open(page, [box])
  const repository = host(page, "build-box.test").locator('[data-vxs-part="tree-project"]')
  await expect(host(page, "build-box.test").getByText(session.title)).toBeVisible()
  await repository.hover()
  await expect(repository.locator('[data-vxs-part="tree-actions"]')).toHaveCount(0)
  await repository.getByRole("button").click()
  await expect(host(page, "build-box.test").getByText(session.title)).toHaveCount(0)
})

test("three servers bring the Hosts menu, and it says which one is offline", async ({ page }) => {
  await open(page, [box, spare])
  await page.locator('[data-component="vxs-tree-host"][aria-haspopup]').first().click()
  const menu = page.getByRole("menu", { name: "Hosts" })
  await expect(menu.getByRole("menuitemradio", { name: /build-box\.test/ })).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: /spare\.test.*offline/i })).toBeVisible({ timeout: 15_000 })
  await expect(menu.getByRole("menuitem", { name: "Add server" })).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Pair a phone" })).toBeVisible()
  await menu.getByRole("menuitemradio", { name: /build-box\.test/ }).click()
  await expect(host(page, "build-box.test").getByText(session.title)).toBeVisible()
})
