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

/** Sessions from weeks ago, more than the first read brings. */
const old = Array.from({ length: 70 }, (_, index) => ({
  ...session,
  id: `ses_old_${String(index).padStart(2, "0")}`,
  slug: `ses_old_${index}`,
  title: `Old build ${index}`,
  time: { created: Date.now() - (40 + index) * 86_400_000, updated: Date.now() - (40 + index) * 86_400_000 },
}))

/** `box` answers with one repository and its sessions; `spare` never answers. */
async function open(page: Page, servers: string[], sessions = [session]) {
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
    if (url.pathname === "/session")
      return json(sessions.slice(0, Number(url.searchParams.get("limit") ?? sessions.length)))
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

test("older sessions of another server are read when Show more is pressed, not before", async ({ page }) => {
  const read = await open(page, [box], [session, ...old])
  const group = host(page, "build-box.test")
  const more = group.getByRole("button", { name: /^Show \d+ more$/ })
  await expect(more).toBeVisible()
  await expect(group.getByText("Old build 69")).toHaveCount(0)
  const whole = () => read.filter((url) => url.startsWith("/session?") && !url.includes("limit="))
  expect(whole()).toHaveLength(0)
  await more.click()
  await expect(group.getByText("Old build 69")).toBeVisible()
  expect(whole()).toHaveLength(1)
  await expect(more).toHaveCount(0)
})

test("Add server and Pair a phone open where servers and phones are set up", async ({ page }) => {
  await open(page, [box, spare])
  const trigger = page.locator('[data-component="vxs-tree-host"][aria-haspopup]').first()
  await trigger.click()
  await page.getByRole("menuitem", { name: "Add server" }).click()
  await expect(page.locator('[data-vxs-settings="root"], [role="dialog"]').getByText("build-box.test").first()).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-vxs-settings="root"], [role="dialog"]')).toHaveCount(0)
  await trigger.focus()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Pair a phone" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: /Settings|Remote|General/ }).first()).toBeVisible()
})
