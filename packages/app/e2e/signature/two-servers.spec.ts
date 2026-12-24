// A chat on another server than the one selected in the app: what its own engine says holds for it, in both directions.
// `build-box.test` is a second server answered here and never reached; the cloud computer is a stand-in.
import { expect, test, type Page, type Route } from "@playwright/test"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { hostedCalls } from "../tools/signature-scenarios/commands"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

// https: the app's security policy allows plain http to this computer only.
const box = "https://build-box.test"
const here = "http://127.0.0.1:4096"
const directory = "/home/you/vector"

/** What each engine answers for Vector Local; "fails" is an engine that cannot say. */
type Local = "on" | "off" | "fails"
const local = (state: Local) => ({
  policy: { ...LocalPolicy.OFF, enabled: state === "on" },
  locked: [],
  log: { directory: "/home/you/.local/share/vector/local", retain_days: 30 },
  agent: false,
  sources: LocalSources.SOURCES.map((source) => ({ ...source, hosts: [...source.hosts], where: [...source.where] })),
})

/** This computer is selected in the app; a chat of the build box is on screen. */
async function open(page: Page, said: { here: Local; box: Local }, on = true) {
  const setup = scenario({ cloud: {} })
  const session = {
    id: "ses_box",
    slug: "ses_box",
    projectID: "proj_box",
    directory,
    title: "Sign the nightly build",
    version: "dev",
    time: { created: Date.now(), updated: Date.now() },
  }
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  const say = (route: Route, state: Local) =>
    state === "fails"
      ? route.fulfill({ status: 500, json: { message: "Not now" }, headers })
      : route.fulfill({ json: local(state), headers })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/127\.0\.0\.1:4096\/local(?:\?|$)/, (route) => say(route, said.here))
  await page.route(`${box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    if (path === "/local") return say(route, said.box)
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/session": [session],
      "/session/ses_box": session,
      "/session/status": {},
      "/global/config": {},
      "/config": {},
      "/provider/auth": {},
      "/mcp": {},
      "/provider": { all: [], connected: [], default: {} },
    }
    return route.fulfill({ json: answers[path] ?? [], headers })
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as object
  await seedSignature(page, {
    on,
    storage: { ...setup.storage, "vector.global.dat:server": JSON.stringify({ ...saved, list: [box] }) },
  })
  await page.goto(`/server/${base64Encode(box)}/session/ses_box`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.getByText("Sign the nightly build").first()).toBeVisible()
}

const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const pill = (page: Page) => page.locator('[data-action="prompt-local-pill"]')
const sent = async (page: Page) =>
  (await hostedCalls(page)).filter((call) => call.kind === "start").map((call) => call.prompt)
const start = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Start", exact: true })
const words = "run the slow tests"

for (const on of [true, false]) {
  const design = on ? "in the new design" : "with the switch off"
  const ask = async (page: Page) => {
    if (!on) {
      await editor(page).click()
      await page.keyboard.type(words)
      return page.locator('[data-action="prompt-hosted"]').click()
    }
    await editor(page).click()
    await page.keyboard.type(`/cloud ${words}`)
    await page.keyboard.press("Enter")
  }

  test(`${design}, a chat under Vector Local on another server sends nothing to the cloud computer`, async ({
    page,
  }) => {
    await open(page, { here: "off", box: "on" }, on)
    await expect(pill(page)).toHaveText("Local on build-box.test")
    await ask(page)
    await expect(page.getByText(/^(Off in Vector Local|Vector Local is on for build-box.test)/).first()).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await sent(page)).toEqual([])
  })

  test(`${design}, Vector Local on this computer says nothing about a chat on another server`, async ({ page }) => {
    await open(page, { here: "on", box: "off" }, on)
    await ask(page)
    await start(page).click()
    await expect.poll(() => sent(page)).toEqual([words])
    await expect(pill(page)).toHaveCount(0)
  })

  test(`${design}, a chat whose engine cannot say whether it is under Vector Local sends nothing`, async ({ page }) => {
    const said: { here: Local; box: Local } = { here: "off", box: "fails" }
    await open(page, said, on)
    await ask(page)
    await expect(page.getByText(/could not read Vector Local on build-box.test/)).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    said.box = "off"
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(start(page)).toBeVisible()
    // Turned on while the box was open, and nobody has told the app yet.
    said.box = "on"
    await start(page).click()
    await expect(page.getByText(/Vector Local is on for build-box.test/)).toBeVisible()
    await expect(page.getByRole("dialog")).toBeVisible()
    said.box = "fails"
    await start(page).click()
    await expect(page.getByText(/could not read Vector Local on build-box.test/).last()).toBeVisible()
    expect(await sent(page)).toEqual([])
    said.box = "off"
    await start(page).click()
    await expect.poll(() => sent(page)).toEqual([words])
  })
}
