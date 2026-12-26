// Held prompt files belong to one server: the banner asks the one the chat or draft on screen is on, and approves there.
// `build-box.test` is a second server answered here and never reached.
// Run: bunx playwright test e2e/signature/held-files.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

// https: the app's security policy allows plain http to this computer only.
const box = "https://build-box.test"
const here = "http://127.0.0.1:4096"
const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
const session = {
  id: "ses_box",
  slug: "ses_box",
  projectID: "proj_box",
  directory: "/srv/packaging",
  title: "Sign the nightly build",
  version: "dev",
  time: { created: Date.now(), updated: Date.now() },
}
const held = {
  [here]: { path: "/home/you/.config/vector/AGENTS.md", fingerprint: "of-this-computer" },
  [box]: { path: "/root/.config/vector/agent/night.md", fingerprint: "of-the-box" },
}

type More = {
  /** The box answers without a list. */
  old?: boolean
  /** The open tabs; without it a draft for the box. */
  tabs?: object[]
  /** Runs last before the page loads. */
  ready?: () => Promise<unknown>
}

/** This computer is selected in the app. Each server holds a file of its own until it is approved there. */
async function open(
  page: Page,
  on: boolean,
  address: string | ((paths: { session: string }) => string),
  more: More = {},
) {
  const setup = scenario()
  const files: Record<string, object[]> = { [here]: [held[here]!], [box]: [held[box]!] }
  const calls: { server: string; method: string; folder: string; body: unknown }[] = []
  // What the box says about its files waits for this.
  const answer = { box: Promise.resolve() }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(`${box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/session": [session],
      "/session/ses_box": session,
      "/provider": { all: [], connected: [], default: {} },
      "/path": { directory: "/srv/packaging", worktree: "/srv/packaging", home: "/srv", state: "", config: "" },
    }
    return route.fulfill({ json: answers[path] ?? (/(config|status|auth|mcp)$/.test(path) ? {} : []), headers })
  })
  await page.route(/\/config\/prompt-trust(?:\/approve)?(?:\?|$)/, async (route) => {
    const request = route.request()
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    const url = new URL(request.url())
    const write = request.method() !== "GET"
    calls.push({
      server: url.origin,
      method: request.method(),
      folder: url.searchParams.get("directory") ?? decodeURIComponent(request.headers()["x-vector-directory"] ?? ""),
      body: write ? request.postDataJSON() : undefined,
    })
    if (url.origin === box) await answer.box
    if (url.origin === box && more.old) return route.fulfill({ json: {}, headers })
    if (!write) {
      const now = files[url.origin]!
      return route.fulfill({ json: { held: now.map((file) => (file as { path: string }).path), files: now }, headers })
    }
    files[url.origin] = []
    return route.fulfill({ json: { approved: 1 }, headers })
  })
  const saved = JSON.parse(setup.storage!["vector.global.dat:server"]!) as object
  await seedSignature(page, {
    on,
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({ ...saved, list: [box] }),
      "vector.window.browser.dat:tabs": JSON.stringify(
        more.tabs ?? [{ type: "draft", draftID: "away", server: box, directory: "/srv/packaging" }],
      ),
    },
  })
  await more.ready?.()
  await page.goto(typeof address === "string" ? address : address(setup.paths))
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return { calls, answer }
}

const chat = `/server/${base64Encode(box)}/session/ses_box`
const draft = "/new-session?draftId=away"
const banner = (page: Page) => page.locator('[data-component="prompt-trust-banner"]')
const move = (page: Page, address: string) =>
  page.evaluate((address) => {
    history.pushState(null, "", address)
    dispatchEvent(new PopStateEvent("popstate"))
  }, address)

/** The box is the server selected in the app. */
const selected = (page: Page) =>
  page.addInitScript(
    ([box, directory]) => {
      const key = "vector.global.dat:server"
      const saved = JSON.parse(localStorage.getItem(key) ?? "{}")
      const projects = { ...saved.projects, [box]: [{ worktree: directory, expanded: true }] }
      localStorage.setItem("vector.settings.dat:defaultServerUrl", box)
      localStorage.setItem(key, JSON.stringify({ ...saved, projects }))
    },
    [box, session.directory] as const,
  )

test("with no task open, the files are those held on the server selected in the app", async ({ page }) => {
  const { calls } = await open(page, true, "/place/settings", { ready: () => selected(page), tabs: [] })
  await banner(page).getByRole("button", { name: "Show files" }).click()
  await expect(banner(page).getByRole("listitem")).toHaveText([held[box]!.path])
  expect(calls.filter((call) => call.server === here)).toEqual([])
})

for (const on of [true, false]) {
  const design = on ? "in the new design" : "with the switch off"

  for (const [what, address] of [
    ["chat", chat],
    ["draft", draft],
  ] as const)
    test(`${design}, the files held for a ${what} are its own server's, and approving them writes nothing elsewhere`, async ({
      page,
    }) => {
      const { calls } = await open(page, on, address)
      await banner(page).getByRole("button", { name: "Show files" }).click()
      await expect(banner(page).getByRole("listitem")).toHaveText([held[box]!.path])
      await banner(page).getByRole("button", { name: "Approve" }).click()
      await expect(banner(page)).toHaveCount(0)
      expect(calls.filter((call) => call.method !== "GET")).toEqual([
        { server: box, method: "POST", folder: "/srv/packaging", body: { files: [held[box]] } },
      ])
      // Nor is the server that is selected in the app asked about a folder it does not have.
      expect(calls.filter((call) => call.server === here)).toEqual([])
    })

  test(`${design}, a chat whose engine answers without a list of held files says nothing and works`, async ({
    page,
  }) => {
    const { calls } = await open(page, on, chat, { old: true })
    await expect.poll(() => calls.length).toBeGreaterThan(0)
    await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
    await expect(banner(page)).toHaveCount(0)
    expect(calls.filter((call) => call.server === here)).toEqual([])
  })

  test(`${design}, the files of the server a person has left are gone before the next one answers`, async ({
    page,
  }) => {
    const { calls, answer } = await open(page, on, (paths) => paths.session)
    await banner(page).getByRole("button", { name: "Show files" }).click()
    await expect(banner(page).getByRole("listitem")).toHaveText([held[here]!.path])
    const wait = Promise.withResolvers<void>()
    answer.box = wait.promise
    await move(page, draft)
    await expect.poll(() => calls.some((call) => call.server === box)).toBe(true)
    await expect(banner(page)).toHaveCount(0)
    // A server that takes its time holds up nothing else.
    await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
    wait.resolve()
    await expect(banner(page).getByRole("listitem")).toHaveText([held[box]!.path])
    expect(calls.filter((call) => call.method !== "GET")).toEqual([])
  })

  test(`${design}, coming back to the window while the next page loads does not lose what its server holds`, async ({
    page,
  }) => {
    // The page of a draft is code of its own, under `assets` in the test build. It comes once the test lets it.
    const code = Promise.withResolvers<void>()
    const ready = () =>
      page.route(/\/(?:pages|assets)\/new-session/, async (route) => {
        await code.promise
        return route.fallback()
      })
    const { calls } = await open(page, on, (paths) => paths.session, { ready })
    await expect(banner(page)).toBeVisible()
    calls.length = 0
    await page.evaluate(() => dispatchEvent(new Event("focus")))
    await move(page, draft)
    // The window asks the server it still shows once more.
    await expect.poll(() => calls.some((call) => call.server === here)).toBe(true)
    code.resolve()
    await expect.poll(() => calls.some((call) => call.server === box)).toBe(true)
    await banner(page).getByRole("button", { name: "Show files" }).click()
    await expect(banner(page).getByRole("listitem")).toHaveText([held[box]!.path])
  })
}
