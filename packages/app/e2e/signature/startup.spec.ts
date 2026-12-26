// The Signature startup screens (U30B): the start that is taking long, the start that failed, the server that does not
// answer and the error page. They run on e2e/fixtures/signature-startup.tsx: the real app with the desktop's own start
// check, which the web build leaves out, on a fake desktop. The error page inside a session runs on the app itself.
// Run: bunx playwright test e2e/signature/startup.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { compareImages } from "../tools/signature-compare"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/new-session"
import { seedSignature } from "./flag"

type Answer = "up" | "down" | "silent"

/** Opens the fixture with this engine and the other server in the given state; both can change while the test runs. */
async function open(
  page: Page,
  query: string,
  input: { engine?: Answer; other?: Answer; signature?: boolean; clock?: boolean; waitUntil?: "commit" } = {},
) {
  const setup = scenario({ first: true })
  const servers = { engine: input.engine ?? "up", other: input.other ?? "down" }
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  if (input.clock) await page.clock.install()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/127\.0\.0\.1:4096\/global\/health/, (route) => {
    if (servers.engine === "down") return route.fulfill({ status: 503, body: "{}" })
    if (servers.engine === "silent") return
    return route.fallback()
  })
  await page.route(/127\.0\.0\.1:4097\//, (route) => {
    if (servers.other === "down") return route.abort()
    if (servers.other === "silent") return
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(route.request().url().includes("/global/health") ? { healthy: true, version: "dev" } : {}),
    })
  })
  await seedSignature(page, { on: input.signature ?? true, storage: setup.storage })
  await page.goto(`/e2e/fixtures/signature-startup.html?${query}`, { waitUntil: input.waitUntil })
  return servers
}

const screen = (page: Page, name: "launch" | "unreachable" | "crash") => page.locator(`[data-vxs-startup="${name}"]`)
const anyScreen = (page: Page) => page.locator("[data-vxs-startup]")
/** The launch screen in the page itself (features/launch): the glass, or with the switch on the board's. */
const launching = (page: Page) => page.locator("#vector-launch")
const GLASS =
  ".vector-launch-ground, .vector-launch-ghost, .vector-launch-aurora, .vector-launch-glass, .vector-launch-gloss"
const shell = (page: Page) => page.locator("[data-vxs-shell]")
const calls = (page: Page) => page.evaluate(() => (window as { __startup?: { calls: string[] } }).__startup!.calls)
const reports = async (page: Page) => (await calls(page)).filter((call) => call.startsWith("report "))
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })

test("a server that does not answer is named, and the app opens once it does", async ({ page }) => {
  const servers = await open(page, "web=1&alone=1", { engine: "down" })
  await expect(screen(page, "unreachable")).toBeVisible()
  await expect(page.getByRole("alert")).toHaveText("Could not reach Office server")
  await expect(screen(page, "unreachable").getByRole("status")).toHaveText("Retrying automatically...")
  // Nothing else to offer.
  await expect(screen(page, "unreachable").getByRole("button")).toHaveCount(0)
  await expect(launching(page)).toHaveCount(0)

  servers.engine = "up"
  await expect(shell(page)).toBeVisible()
  await expect(anyScreen(page)).toHaveCount(0)
})

test("the desktop's own engine goes by the name of the computer", async ({ page }) => {
  // The desktop gives its engine ten seconds, from the first time it asks: how long the page took to load is not in it.
  const asked = page.waitForRequest(/127\.0\.0\.1:4096\/global\/health/)
  await open(page, "", { engine: "down", clock: true })
  await asked
  await expect(screen(page, "unreachable")).toHaveCount(0)
  await page.clock.fastForward(10_000)
  await expect(page.getByRole("alert")).toHaveText("Could not reach This Mac")
  await expect(page.getByRole("group", { name: "Other servers" }).getByRole("button")).toHaveText(["build-box"])
})

test("the page rests while the start waits for the engine", async ({ page }) => {
  const asked = page.waitForRequest(/127\.0\.0\.1:4096\/global\/health/)
  await open(page, "", { engine: "down" })
  await asked
  // The first requests bring code and pictures with them.
  await page.waitForTimeout(1500)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Performance.enable")
  const read = async () =>
    Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((item) => [item.name, item.value]))
  const before = await read()
  await page.waitForTimeout(2000)
  const after = await read()
  // Without a pause between its questions the page is busy all the time; with one, next to never.
  const busy = (after.TaskDuration! - before.TaskDuration!) / (after.Timestamp! - before.Timestamp!)
  expect(busy).toBeLessThan(0.5)
})

test("another server is picked from the keyboard: it is tried first, and named only when it fails too", async ({
  page,
}) => {
  const servers = await open(page, "web=1", { engine: "down", other: "silent", clock: true })
  await expect(screen(page, "unreachable")).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(button(page, "Switch to build-box")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(screen(page, "launch").getByRole("status")).toHaveText("Still starting…")
  await expect(screen(page, "unreachable")).toHaveCount(0)

  // It never answers, so after ten seconds it is the one that could not be reached.
  await page.clock.fastForward(10_000)
  await expect(page.getByRole("alert")).toHaveText("Could not reach build-box")
  // The page is back, and so is the keyboard's place in it.
  await expect(button(page, "Switch to Office server")).toBeFocused()

  servers.engine = "up"
  await page.keyboard.press("Enter")
  await expect(shell(page)).toBeVisible()
  await expect(anyScreen(page)).toHaveCount(0)
})

test("a start that takes a minute says so, with Reload focused, and leaves by itself when it recovers", async ({
  page,
}) => {
  await open(page, "hold=1", { clock: true })
  await expect(launching(page)).toBeVisible()
  await page.waitForFunction(() => "__startup" in window)
  await page.clock.fastForward(61_000)
  await expect(launching(page)).toHaveAttribute("data-state", "failed")
  await expect(launching(page).getByText("Vector didn’t finish starting.", { exact: true })).toBeVisible()
  await expect(launching(page).getByRole("status")).toHaveText("Vector didn’t finish starting")
  await expect(launching(page).locator(GLASS).filter({ visible: true })).toHaveCount(0)
  await expect(button(page, "Reload")).toHaveCount(1)
  await expect(button(page, "Reload")).toBeFocused()

  await page.keyboard.press("Tab")
  await expect(button(page, "Restart Vector")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect.poll(() => calls(page)).toEqual(["restart"])

  await page.evaluate(() => (window as { __startup?: { release: () => void } }).__startup!.release())
  await expect(shell(page)).toBeVisible()
  await expect(anyScreen(page)).toHaveCount(0)
  await expect(launching(page)).toHaveCount(0)
})

async function picture(page: Page) {
  const path = test.info().outputPath(`${crypto.randomUUID()}.png`)
  await page.screenshot({ path })
  return path
}

/** The fixture's own script: by its file on the dev server, by its chunk in the test build. */
const CODE = /signature-startup(?:\.tsx|-[^/]*\.js)/

/** Not one pixel that a person could tell apart (the gate's own tolerance). */
async function expectSame(page: Page, before: string) {
  expect(await compareImages(before, await picture(page))).toMatchObject({ pass: true, different: 0 })
}

/**
 * Writes down, for every frame before it is painted, whether the glass and the board's mark are in it. `read`: the browser
 * has read the launch screen whole; it can paint once while it is still reading the page, and has only its ground then.
 */
async function watchFrames(page: Page) {
  await page.addInitScript((glass) => {
    const frames: { glass: boolean; board: boolean; read: boolean }[] = []
    Object.assign(window, { __frames: frames })
    const look = () => {
      const node = document.getElementById("vector-launch")
      if (node)
        frames.push({
          glass: [...node.querySelectorAll(glass)].some((part) => part.checkVisibility()),
          // The tile of the app icon, 56 wide, with the same picture of the chip in it.
          board:
            !!node.querySelector(".vector-launch-glyph")?.checkVisibility() &&
            node.querySelector<HTMLElement>(".vector-launch-tile")!.offsetWidth === 56,
          read: !!node.nextElementSibling,
        })
      requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }, GLASS)
  return () =>
    page.evaluate(
      () => (window as unknown as { __frames: { glass: boolean; board: boolean; read: boolean }[] }).__frames,
    )
}

test("a normal start shows the board's launch screen from the first frame until the app is there, never the glass", async ({
  page,
}) => {
  const frames = await watchFrames(page)
  await open(page, "")
  await expect(shell(page)).toBeVisible()
  await expect(launching(page)).toHaveCount(0)
  const seen = await frames()
  expect(seen.length).toBeGreaterThan(0)
  expect(seen.filter((frame) => frame.glass)).toEqual([])
  expect(seen.filter((frame) => frame.read && !frame.board)).toEqual([])
})

for (const [name, prepare] of [
  ["the board's launch screen", { signature: true, unreadable: true }],
  ["today's glass", { signature: false, unreadable: false }],
] as const) {
  // A look that was switched off stays off. Where the saved values cannot be read, the app's own look counts.
  test(`${name} from the first frame when ${prepare.unreadable ? "the saved values cannot be read" : "the switch is off"}`, async ({
    page,
  }) => {
    const frames = await watchFrames(page)
    if (prepare.unreadable)
      await page.addInitScript(() => {
        Storage.prototype.getItem = () => {
          throw new Error("unreadable")
        }
      })
    // Only the page's own launch screen: the app's code is still on its way.
    await page.route(CODE, () => {})
    await open(page, "", { signature: prepare.signature, waitUntil: "commit" })
    await expect(launching(page)).toHaveAttribute("data-state", "veiled")
    await expect.poll(async () => (await frames()).length).toBeGreaterThan(2)
    const [shown, other] = prepare.signature ? (["board", "glass"] as const) : (["glass", "board"] as const)
    expect((await frames()).filter((frame) => frame[other] || (frame.read && !frame[shown]))).toEqual([])
  })
}

test("when the app's code never loads, the failed start still looks like the board", async ({ page }) => {
  await page.route(CODE, (route) => route.abort())
  await open(page, "")
  await expect(launching(page)).toHaveAttribute("data-state", "failed")
  await expect(button(page, "Reload")).toBeFocused()
  await expect(button(page, "Restart Vector")).toBeVisible()
  await expect(launching(page).locator(GLASS).filter({ visible: true })).toHaveCount(0)
  // The same picture as when the app is alive under it and its stylesheet has arrived.
  const alone = await picture(page)
  await page.unrouteAll({ behavior: "ignoreErrors" })
  await open(page, "hold=1&fail=1")
  await page.waitForFunction(() => "__startup" in window)
  await expect(button(page, "Reload")).toBeFocused()
  await expectSame(page, alone)
})

test("the page's launch screen and the app's own are the same picture, before and after the app's styles", async ({
  page,
}) => {
  // On a busy machine a start below can already count as slow. Only on a Mac does that change the words, for the keychain.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "Win32" })
    Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" })
  })
  // The app's code arrives empty: neither the app nor its styles.
  await page.route(CODE, (route) => route.fulfill({ contentType: "text/javascript", body: "" }))
  // The test build links the styles in the page itself.
  await page.route(/\/assets\/[^/]*\.css/, (route) => route.fulfill({ contentType: "text/css", body: "" }))
  await open(page, "")
  await expect(launching(page).getByText("Still starting…")).toBeVisible()
  const first = await picture(page)
  await page.unrouteAll({ behavior: "ignoreErrors" })

  await open(page, "hold=1")
  await page.waitForFunction(() => "__startup" in window)
  await expect(launching(page)).toHaveAttribute("data-state", /^(veiled|slow)$/)
  await expectSame(page, first)

  await page.unrouteAll({ behavior: "ignoreErrors" })
  await open(page, "", { engine: "down", other: "silent" })
  await button(page, "Switch to build-box").click()
  await expect(screen(page, "launch").getByText("Still starting…")).toBeVisible()
  await expect(launching(page)).toHaveCount(0)
  await expectSame(page, first)
})

test("Reload loads the window again; the web build has no Restart Vector", async ({ page }) => {
  await open(page, "hold=1&fail=1&web=1")
  await expect(button(page, "Reload")).toBeFocused()
  await expect(button(page, "Restart Vector")).toHaveCount(0)
  const loaded = page.waitForEvent("load")
  await page.keyboard.press("Enter")
  await loaded
  await expect(button(page, "Reload")).toBeFocused()
})

test("the error page: what it says, and every button by mouse and keyboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page, "crash=1")
  await expect(screen(page, "crash")).toBeVisible()
  await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeFocused()
  await expect(screen(page, "crash")).toContainText("An error occurred while loading the application.")
  await expect(screen(page, "crash")).toContainText("Version: 2.0.0")
  const details = page.getByRole("textbox", { name: "Error Details" })
  await expect(details).toHaveValue(/^TypeError: Cannot read properties of undefined/)
  await expect(details).toHaveAttribute("readonly", "")
  // The error went to the desktop's own log, as today.
  await expect.poll(async () => (await calls(page)).filter((call) => call.startsWith("recorded"))).toHaveLength(1)

  // The keyboard goes through everything in the order it is read.
  await page.keyboard.press("Tab")
  await expect(details).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(button(page, "Copy error details")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(button(page, "Copied")).toBeFocused()
  // Windows gives lines back with its own line ends.
  const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")
  expect(copied).toBe(await details.inputValue())
  await expect(button(page, "Copy error details")).toBeVisible()

  await page.keyboard.press("Tab")
  await expect(button(page, "Restart")).toBeFocused()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Tab")
  await expect(button(page, "Export Logs")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect
    .poll(async () => (await calls(page)).filter((call) => ["restart", "logs"].includes(call)))
    .toEqual(["restart", "logs"])

  await page.keyboard.press("Tab")
  await expect(button(page, "Report Error")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(button(page, "Error Reported")).toBeDisabled()
  await expect(button(page, "Error Reported")).toBeFocused()
  // The crash reports take one error once, and the page that failed had sent it already.
  expect(await reports(page)).toHaveLength(1)

  await page.keyboard.press("Tab")
  await expect(button(page, "Check for updates")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(button(page, "Update to 2.0.1")).toBeFocused()
  await button(page, "Update to 2.0.1").click()
  expect((await calls(page)).filter((call) => ["check", "install"].includes(call))).toEqual(["check", "install"])
})

test("Report this issue opens the report with the details in it, and gives the focus back", async ({ page }) => {
  await open(page, "crash=1")
  await button(page, "Report this issue").focus()
  await page.keyboard.press("Enter")
  const report = page.getByRole("dialog", { name: "Report a bug" })
  await expect(report.getByRole("textbox", { name: "Bug report" })).toBeFocused()
  await expect(report.getByRole("textbox", { name: "Bug report" })).toHaveValue(/reading 'directory'/)
  // The page behind is out of reach.
  await page.keyboard.press("Shift+Tab")
  await expect(screen(page, "crash").locator(":focus")).toHaveCount(0)
  await report.getByRole("textbox", { name: "Bug report" }).focus()
  await page.keyboard.press("Escape")
  await expect(report).toHaveCount(0)
  await expect(button(page, "Report this issue")).toBeFocused()
})

test("an update check that fails says why", async ({ page }) => {
  await open(page, "crash=1&update=error")
  await button(page, "Check for updates").click()
  await expect(page.getByRole("alert")).toHaveText("The update server did not answer.")
})

test("an update check says it is the latest version, or that one is on its way; no button without updates", async ({
  page,
}) => {
  await open(page, "crash=1&update=none")
  await expect(screen(page, "crash").getByRole("status")).toHaveText("")
  await button(page, "Check for updates").click()
  await expect(button(page, "Checking...")).toBeDisabled()
  await expect(screen(page, "crash").getByRole("status")).toHaveText("You're running the latest version of Vector.")
  await expect(button(page, "Check for updates")).toBeEnabled()

  await open(page, "crash=1&update=downloading")
  await button(page, "Check for updates").click()
  await expect(button(page, "Downloading...")).toBeDisabled()

  await open(page, "crash=1&update=disabled")
  await expect(button(page, "Restart")).toBeVisible()
  await expect(button(page, "Check for updates")).toHaveCount(0)
})

test("an error that comes after a failed start takes the focus over", async ({ page }) => {
  await open(page, "hold=1&fail=1&crash=1")
  await expect(button(page, "Reload")).toBeFocused()
  await page.evaluate(() => (window as { __startup?: { release: () => void } }).__startup!.release())
  await expect(screen(page, "crash")).toBeVisible()
  await expect(launching(page)).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeFocused()
})

for (const [name, query] of [
  ["recovers", "hold=1&fail=1"],
  ["gives way to the error page", "hold=1&fail=1&crash=1"],
] as const) {
  test(`a failed start that ${name} leaves as it was, without "Still starting…" coming back`, async ({ page }) => {
    await open(page, query)
    await expect(button(page, "Reload")).toBeFocused()
    await page.evaluate(() => {
      const frames: { state?: string; hint: boolean; failure: boolean }[] = []
      const look = () => {
        const node = document.getElementById("vector-launch")
        if (!node) return
        frames.push({
          state: node.dataset.state,
          hint: !!node.querySelector(".vector-launch-hint")?.checkVisibility(),
          failure: !!node.querySelector(".vector-launch-failure")?.checkVisibility(),
        })
        requestAnimationFrame(look)
      }
      look()
      Object.assign(window, { __leaving: frames })
      ;(window as { __startup?: { release: () => void } }).__startup!.release()
    })
    await expect(launching(page)).toHaveCount(0)
    const frames = await page.evaluate(
      () => (window as unknown as { __leaving: { state?: string; hint: boolean; failure: boolean }[] }).__leaving,
    )
    expect(frames.filter((frame) => frame.state === "revealing").length).toBeGreaterThan(0)
    expect(frames.filter((frame) => frame.hint || !frame.failure)).toEqual([])
  })
}

test("keys and passwords stay out of the details, the copy, the report, the log and the crash reports", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page, "crash=1&leak=1")
  const details = page.getByRole("textbox", { name: "Error Details" })
  await expect(details).toHaveValue(/https:\/\/\[redacted\]@localhost\/data with \[redacted\]/)
  await button(page, "Copy error details").click()
  await expect(button(page, "Copied")).toBeVisible()
  await button(page, "Report this issue").click()
  const draft = await page.getByRole("textbox", { name: "Bug report" }).inputValue()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  await button(page, "Cancel").click()
  await button(page, "Report Error").click()
  const written = await calls(page)
  expect(written.filter((call) => call.startsWith("recorded"))).toHaveLength(1)
  // What is searched is what would really leave: the error is in there, and so is its cause.
  const sent = (await reports(page)).join("\n")
  expect(sent).toContain("[redacted]@localhost/data")
  expect(sent).toContain(
    "Refused: password: '[redacted]', x-api-key: [redacted], [redacted], /Users/[redacted]/vector/a.ts:1:2",
  )
  for (const text of [await details.inputValue(), copied, draft, ...written]) {
    expect(text).not.toContain("hunter2")
    expect(text).not.toContain("0123456789")
  }
})

test("the error page stands when the error cannot be read, and names a local server that did not start", async ({
  page,
}) => {
  await open(page, "crash=1&odd=1")
  await expect(page.getByRole("textbox", { name: "Error Details" })).toHaveValue("Vector could not read this error.")
  await expect(button(page, "Restart")).toBeVisible()
  await open(page, "crash=1&startup=1")
  await expect(screen(page, "crash")).toContainText("An error occurred while starting the local server.")
})

test("in a small window the error page scrolls and nothing sticks out", async ({ page }) => {
  await open(page, "crash=1")
  await page.setViewportSize({ width: 480, height: 320 })
  await button(page, "Report this issue").scrollIntoViewIfNeeded()
  await expect(button(page, "Report this issue")).toBeInViewport()
  await page.getByRole("heading", { level: 1 }).scrollIntoViewIfNeeded()
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport()
  expect(await screen(page, "crash").evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
})

test("the desktop's menu waits while a dialog is open, as the app's own shortcuts do", async ({ page }) => {
  const setup = scenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(`/e2e/fixtures/signature-startup.html?alone=1&session=${encodeURIComponent(setup.paths.session)}`)
  // On a Mac the keys of the menu go to the menu, never to the page.
  const menu = (id: string) =>
    page.evaluate((id) => (window as { __startup?: { menu?: (id: string) => void } }).__startup!.menu!(id), id)
  const project = page.locator('[data-vxs-part="tree-project"]').first()
  await project.locator('[data-component="vxs-tree-project"]').hover()
  await project.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  await expect(dialog).toBeVisible()
  await menu("vector.navigation.toggle")
  await menu("session.new")
  // Saving the logs changes nothing on the page.
  await menu("logs.export")
  await expect.poll(() => calls(page)).toContain("logs")
  await expect(dialog).toBeVisible()
  await expect(page.locator("[data-vxs-sidebar]")).toHaveAttribute("data-mode", "expanded")

  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await menu("vector.navigation.toggle")
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
})

/** The app itself, at a session whose own record the engine cannot read. Its messages and the list are fine. */
async function openDamaged(page: Page, id?: string) {
  const setup = scenario()
  const damaged = id ?? setup.sessionID
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(new RegExp(`/session/${damaged}(?:\\?|$)`), (route) =>
    route.request().resourceType() === "document"
      ? route.fallback()
      : route.fulfill({
          status: 500,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ name: "UnknownError", data: { message: "The session file is damaged." } }),
        }),
  )
  await seedSignature(page, { storage: setup.storage })
  const failed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/session/${damaged}` && response.status() === 500,
  )
  await page.goto(setup.paths.session.replace(setup.sessionID, damaged))
  await failed
}

test("a session that fails shows the error page in its own panel; the sidebar stays", async ({ page }) => {
  // One the list does not have: nothing else tells what it is.
  await openDamaged(page, "ses_lost")
  await expect(screen(page, "crash")).toBeVisible()
  await expect(page.getByRole("textbox", { name: "Error Details" })).toHaveValue(/The session file is damaged\./)
  await expect(page.locator("[data-vxs-sidebar]")).toBeVisible()
  const sidebar = (await page.locator("[data-vxs-sidebar]").boundingBox())!
  const panel = (await screen(page, "crash").boundingBox())!
  expect(panel.x).toBeGreaterThanOrEqual(sidebar.x + sidebar.width)
  expect(panel.x + panel.width).toBeLessThanOrEqual(1360)
  // The web build offers what it has: another try and a restart, no logs and no updater.
  await expect(screen(page, "crash").locator('[data-part="actions"]').getByRole("button")).toHaveText([
    "Try again",
    "Restart",
  ])
})

test("a session the list has opens whole although its own read fails", async ({ page }) => {
  await openDamaged(page)
  // Its name comes from the list, its messages from their own read: nothing is missing, so there is no error to show.
  await expect(page.locator("[data-vxs-header]")).toContainText("Warn on review model evidence")
  await expect(page.getByText("Findings now carry an evidence state")).toBeVisible()
  await expect(page.locator('[data-component="prompt-input"]')).toBeEditable()
  await expect(anyScreen(page)).toHaveCount(0)
})

/** The fixture at a session the engine cannot give: the error page in the panel, on the desktop. */
async function openSession(page: Page) {
  const setup = scenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // Its messages too: a session picked in the sidebar is already known from the list.
  await page.route(new RegExp(`/session/${setup.sessionID}(?:/message)?(?:\\?|$)`), (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ name: "UnknownError", data: { message: "The session file is damaged." } }),
    }),
  )
  await seedSignature(page, { storage: setup.storage })
  return {
    row: page.locator('[data-vxs-sidebar] [data-component="vxs-tree-row"]', {
      hasText: "Warn on review model evidence",
    }),
    start: (path = setup.paths.session) =>
      page.goto(`/e2e/fixtures/signature-startup.html?alone=1&session=${encodeURIComponent(path)}`),
  }
}

test("in a session's panel, Report Error sends the error, and the report dialog keeps the keyboard", async ({
  page,
}) => {
  await (await openSession(page)).start()
  await expect(screen(page, "crash")).toBeVisible({ timeout: 30_000 })
  const before = (await reports(page)).length
  await button(page, "Report Error").click()
  await expect.poll(async () => (await reports(page)).length).toBe(before + 1)
  expect((await reports(page)).at(-1)).toContain("The session file is damaged.")

  await button(page, "Report this issue").focus()
  await page.keyboard.press("Enter")
  const report = page.getByRole("dialog", { name: "Report a bug" })
  await expect(report.getByRole("textbox", { name: "Bug report" })).toBeFocused()
  // It lies over the sidebar, and Tab goes round in it: never to the app behind.
  expect(await report.evaluate((node) => node.contains(document.elementFromPoint(680, 430)))).toBe(true)
  expect(await page.evaluate(() => !!document.elementFromPoint(20, 200)?.closest("[data-vxs-sidebar]"))).toBe(false)
  for (const key of [...Array(8).fill("Tab"), ...Array(8).fill("Shift+Tab")]) {
    await page.keyboard.press(key)
    expect(await page.evaluate(() => !!document.activeElement?.closest("#root"))).toBe(false)
  }
  await report.getByRole("textbox", { name: "Bug report" }).focus()
  await page.keyboard.press("Escape")
  await expect(button(page, "Report this issue")).toBeFocused()
})

test("a session that fails while the person is in the sidebar is announced, and the focus stays there", async ({
  page,
}) => {
  const session = await openSession(page)
  await session.start("/")
  await expect(shell(page)).toBeVisible()
  await button(page, "Show 8 more").click()
  await session.row.focus()
  await expect(session.row).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(screen(page, "crash")).toBeVisible({ timeout: 30_000 })
  await expect(page.locator("[data-vxs-sidebar] :focus")).toHaveCount(1)
  await expect(screen(page, "crash").getByRole("alert")).toHaveText("An error occurred while loading the application.")
})

test("with the switch off, every one of these is today's page", async ({ page }) => {
  await open(page, "crash=1", { signature: false })
  await expect(page.getByText("Please report this error to the Vector team")).toBeVisible()
  await expect(page.getByRole("button", { name: "Restart" })).toBeVisible()
  await expect(anyScreen(page)).toHaveCount(0)

  await open(page, "web=1", { signature: false, engine: "down" })
  await expect(page.getByText("Could not reach Office server")).toBeVisible()
  await expect(page.locator('[data-component="logo-splash"]')).toBeVisible()
  await expect(page.getByRole("button", { name: "build-box", exact: true })).toBeVisible()
  await expect(anyScreen(page)).toHaveCount(0)

  await open(page, "hold=1&fail=1", { signature: false })
  await expect(launching(page).getByRole("button", { name: "Reload" })).toBeFocused()
  await expect(anyScreen(page)).toHaveCount(0)
})
