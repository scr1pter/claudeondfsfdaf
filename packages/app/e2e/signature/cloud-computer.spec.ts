// The cloud computer beside the chat (U49): the bar above the message box, the pane with the computer's screen, and
// which of the two windows shows it. Fakes only (e2e/tools/signature-scenarios/cloud.ts): the native view is a still
// picture drawn where the pane reports its bounds, and no computer starts.
// Run: bunx playwright test e2e/signature/cloud-computer.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  CLOUD_TITLE,
  LINKS_KEY,
  OTHER_RUN,
  RUN,
  type CloudOptions,
  type CloudWindow,
  type FakeCloud,
} from "../tools/signature-scenarios/cloud"
import { installDoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"

async function open(page: Page, options: CloudOptions = {}, seed: { on?: boolean; width?: number } = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: seed.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The links follow the server the app was built for.
  await seedSignature(page, { on: seed.on ?? true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const bar = (page: Page) => page.locator('[data-vxs-cloud="bar"]')
const pane = (page: Page) => page.locator('[data-vxs-cloud="pane"]')
const view = (page: Page) => page.locator("[data-native-view]")
const screen = (page: Page) => pane(page).locator('[data-slot="screen"]')
const messageBox = (page: Page) => page.locator('[data-component="prompt-input"]')
const toast = (page: Page) => page.locator('[data-vxs="toast-region"]')
const button = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true })
const watch = async (page: Page) => {
  await button(page, "Watch").click()
  await expect(view(page)).toHaveCount(1)
}
const calls = (page: Page, kind: string) =>
  page.evaluate((kind) => (window as unknown as CloudWindow).__cloud.calls.filter((call) => call.kind === kind), kind)
const cloud = <T>(page: Page, run: (cloud: FakeCloud, input: T) => void, input: T) =>
  page.evaluate(
    ([source, value]) => new Function(`return (${source})`)()((window as unknown as CloudWindow).__cloud, value),
    [String(run), input] as const,
  )

test("Watch shows the screen beside the chat, on its frame, and a second press hides it", async ({ page }) => {
  await open(page)
  await expect(bar(page)).toContainText("Vector is using its cloud computer")
  await expect(bar(page)).toContainText(`${CLOUD_TITLE} · Working`)
  await expect(page.getByText("4m · Codium · Using the cloud computer")).toBeVisible()
  await expect(button(page, "Watch")).toHaveAttribute("aria-pressed", "false")
  await expect(button(page, "Watch")).toHaveAttribute("title", "Watch the cloud computer beside the chat")
  await watch(page)
  await expect(button(page, "Watch")).toHaveAttribute("aria-pressed", "true")
  await expect(button(page, "Watch")).toHaveAttribute("title", "Hide the cloud computer")
  await expect(pane(page)).toContainText("Working · 4m")
  await expect(pane(page)).toContainText("Standard")
  await expect(pane(page)).toContainText("3% of this month’s cloud computer hours used")
  // The view fills the inside of the frame, 1 px in from its edge.
  const frame = await pane(page).getByRole("region", { name: "Cloud computer screen, Vector is working" }).boundingBox()
  await expect
    .poll(() => view(page).boundingBox())
    .toEqual({ x: frame!.x + 1, y: frame!.y + 1, width: frame!.width - 2, height: frame!.height - 2 })
  expect(Math.abs(frame!.width / frame!.height - 1.6)).toBeLessThan(0.01)
  await button(page, "Watch").click()
  await expect(view(page)).toHaveCount(0)
  await expect(button(page, "Watch")).toHaveAttribute("aria-pressed", "false")
  // The separate window never opened.
  expect(await calls(page, "window")).toEqual([])
})

test("a look at another pane keeps the view: no new link", async ({ page }) => {
  await open(page)
  await watch(page)
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(view(page)).toHaveCount(0)
  await page.locator('#review-panel [role="tab"]').filter({ hasText: "Cloud computer" }).click()
  await expect(view(page)).toHaveCount(1)
  expect(await calls(page, "pane")).toHaveLength(1)
})

test("a refused take over says why and changes nothing", async ({ page }) => {
  await open(page, { refuse: { takeover: { status: 409, message: "Vector is finishing a step. Try again shortly." } } })
  await watch(page)
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText("Vector is finishing a step. Try again shortly.")
  await expect(button(page, "Take over")).toBeVisible()
  expect((await calls(page, "pane")).map((call) => call.mode)).toEqual(["view"])
  // From the pane the same words come in a toast.
  await pane(page).getByRole("button", { name: "Take over" }).click()
  await expect(toast(page)).toContainText("Vector is finishing a step. Try again shortly.")
})

test("take over, then give back: the screen follows, and the keyboard stays on the button", async ({ page }) => {
  await open(page)
  // From the bar, with the pane closed: control opens beside the chat only once the service agreed.
  await button(page, "Take over").focus()
  await page.keyboard.press("Enter")
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  expect((await calls(page, "takeover")).map((call) => call.id)).toEqual([RUN])
  await expect(bar(page)).toContainText("You have control of the cloud computer")
  await expect(bar(page)).toContainText("You have control. Vector waits until you give it back.")
  await expect(pane(page)).toContainText("Vector waits until you give it back")
  await expect(button(page, "Open control")).toHaveAttribute("aria-pressed", "true")
  await expect(button(page, "Give back")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
  await expect(button(page, "Take over")).toBeFocused()
  expect((await calls(page, "pane")).map((call) => call.mode)).toEqual(["control", "view"])
})

test("control that cannot show its screen can still be given back", async ({ page }) => {
  await open(page, { refuse: { viewer: { status: 429, message: "Too many live views. Try again shortly." } } })
  await button(page, "Take over").click()
  await expect(pane(page).getByRole("button", { name: "Give back" })).toBeVisible()
  await expect(button(page, "Give back")).toBeVisible()
  await pane(page).getByRole("button", { name: "Give back" }).click()
  await expect(button(page, "Take over")).toBeVisible()
})

test("control that ends by itself goes back to watching", async ({ page }) => {
  await open(page, { runs: [{ id: RUN, state: "takeover", title: CLOUD_TITLE, takeoverMinutes: 12 }] })
  await button(page, "Open control").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  // The service's limit stands where the month's hours were.
  await expect(pane(page)).toContainText("Control goes back to Vector in 12 minutes, or when you give it back.")
  await cloud(
    page,
    (cloud, run) => {
      cloud.runs[0]!.state = "running"
      cloud.phase(run, "handed-back")
    },
    RUN,
  )
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
  await expect(bar(page)).toContainText("Vector is using its cloud computer")
})

test("the side panel's shortcut on the screen gives the keyboard back, at Give back", async ({ page }) => {
  await open(page, { runs: [{ id: RUN, state: "takeover", title: CLOUD_TITLE }] })
  await button(page, "Open control").click()
  await expect(view(page)).toHaveCount(1)
  await cloud(page, (cloud, run) => cloud.phase(run, "live", { returned: true }), RUN)
  await expect(pane(page).getByRole("button", { name: "Give back" })).toBeFocused()
})

test("in control the keyboard goes onto the screen by itself, without a mouse", async ({ page }) => {
  await open(page)
  await watch(page)
  // Watching, the screen takes no key: Tab passes it by.
  await expect(screen(page)).toHaveAttribute("tabindex", "-1")
  await screen(page).focus()
  await page.keyboard.press("Enter")
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  expect(await calls(page, "focus")).toEqual([])
  await pane(page).getByRole("button", { name: "Stop", exact: true }).focus()
  await page.keyboard.press("Tab")
  await expect(screen(page)).toBeFocused()
  await expect(screen(page)).toHaveAttribute(
    "aria-description",
    /^Press Enter to type on the cloud computer\. \S+ gives the keyboard back\.$/,
  )
  await page.keyboard.press("Enter")
  expect(await calls(page, "focus")).toEqual([{ kind: "focus", id: RUN }])
})

test("the minutes of control left are right from the first moment, in the bar and in the pane", async ({ page }) => {
  await page.clock.install()
  await open(page, { runs: [{ id: RUN, state: "running", title: CLOUD_TITLE, takeoverMinutes: 30 }] })
  await watch(page)
  // Well into the half minute between two looks at the clock.
  await page.clock.fastForward(12_000)
  await button(page, "Take over").click()
  const lines = [bar(page), pane(page)].map((place) => place.getByText("Control goes back to Vector in"))
  // As they first appear: a clock that is behind puts itself right later.
  for (const line of lines)
    expect(await line.textContent()).toBe("Control goes back to Vector in 30 minutes, or when you give it back.")
  // Not read out every minute.
  await expect(lines[0]!).toHaveAttribute("aria-live", "off")
  await page.clock.fastForward(61_000)
  await expect(bar(page)).toContainText("in 29 minutes")
  await expect(pane(page)).toContainText("in 29 minutes")
})

test("Stop in the pane stops at once and says how the run ended", async ({ page }) => {
  await open(page)
  await watch(page)
  await pane(page).getByRole("button", { name: "Stop", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect(toast(page)).toContainText("Vector is saving the computer’s disk and stopping it.")
  await expect(view(page)).toHaveCount(0)
  await expect(pane(page)).toContainText("The cloud computer stopped")
  await expect(pane(page)).toContainText("You stopped it.")
  await expect(pane(page)).toContainText("Ended · 4m")
  await expect(pane(page).getByRole("button")).toHaveCount(0)
  await expect(bar(page)).toHaveCount(0)
  // The button is gone: the keyboard stays in the pane.
  await expect(screen(page)).toBeFocused()
  expect(await calls(page, "stop")).toHaveLength(1)
  expect(await calls(page, "close")).toHaveLength(1)
})

test("a held key on Stop in the pane asks once, also when the service refuses", async ({ page }) => {
  await open(page, { refuse: { stop: { message: "Vector could not reach vectordev.ai." } } })
  await watch(page)
  await pane(page).getByRole("button", { name: "Stop", exact: true }).focus()
  await page.keyboard.down("Enter")
  await expect(toast(page)).toContainText("Vector could not reach vectordev.ai.")
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(view(page)).toHaveCount(1)
  expect(await calls(page, "stop")).toHaveLength(1)
})

test("Stop in the bar takes two presses, and a held key is one", async ({ page }) => {
  await open(page)
  await button(page, "Stop").focus()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(button(page, "Stop now")).toBeFocused()
  expect(await calls(page, "stop")).toEqual([])
  await page.keyboard.press("Enter")
  await expect(bar(page)).toHaveCount(0)
  expect(await calls(page, "stop")).toHaveLength(1)
  await expect(messageBox(page)).toBeFocused()
})

test("a lost view is tried three more times, then the person decides", async ({ page }) => {
  await open(page)
  await cloud(page, (cloud) => (cloud.next = "lost"), undefined)
  await button(page, "Watch").click()
  await expect(pane(page)).toContainText("Connecting…")
  await expect(pane(page)).toContainText("The live view closed. The computer is still working.", { timeout: 15_000 })
  expect(await calls(page, "pane")).toHaveLength(4)
  await cloud(page, (cloud) => (cloud.next = "live"), undefined)
  await pane(page).getByRole("button", { name: "Try again" }).focus()
  await page.keyboard.press("Enter")
  await expect(view(page)).toHaveCount(1)
  await expect(screen(page)).toBeFocused()
  await expect(pane(page)).not.toContainText("The live view closed.")
})

test("the view hides under a menu and a dialog, and only while they are there", async ({ page }) => {
  await open(page)
  // Tall enough for the menu of panes to end above the screen.
  await page.setViewportSize({ width: 1520, height: 1100 })
  await watch(page)
  // A menu that does not reach the screen leaves it. A tall window centres the screen well below the menu's last row.
  await page.setViewportSize({ width: 1520, height: 1100 })
  await page.locator('#review-panel [data-vxs-part="panel-add"] button').click()
  const menu = page.locator("[data-vxs-panels-menu]")
  await expect(menu).toBeVisible()
  const box = (await menu.boundingBox())!
  // By its slot: a menu takes everything under it out of the reading order.
  const frame = (await pane(page).locator('[data-slot="screen"]').boundingBox())!
  expect(box.y + box.height).toBeLessThan(frame.y)
  await expect(view(page)).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(view(page)).toHaveCount(1)
  // A small window puts the same menu over the screen.
  await page.setViewportSize({ width: 1520, height: 620 })
  await page.locator('#review-panel [data-vxs-part="panel-add"] button').click()
  await expect(menu).toBeVisible()
  await expect(view(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(view(page)).toHaveCount(1)
  await page.getByRole("button", { name: "Done by Morning: jobs and reports" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(view(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(view(page)).toHaveCount(1)
})

test("the view hides under every dialog, drawer and full screen of the app's own", async ({ page }) => {
  await open(page, { runs: [{ id: RUN, state: "takeover", title: CLOUD_TITLE }] })
  await button(page, "Open control").click()
  await expect(view(page)).toHaveCount(1)
  const menu = async (name: string, item: string) => {
    await page.getByRole("button", { name, exact: true }).first().click()
    await page.getByRole("menuitem", { name: item }).click()
  }
  const verb = page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^Vectorscope/ })
  const surfaces = [
    { says: "Report a bug", open: () => menu("Help", "Send feedback"), close: "Cancel" },
    { says: "Vector Help", open: () => menu("Help", "Diagnostics"), close: "Close help" },
    {
      says: "New isolated agent",
      // The composer's own way to the launcher. Nothing in the page is pressed or focused for it.
      open: () =>
        page.evaluate(() => {
          const detail = { missions: ["Check the installer", "Check the disk"] }
          window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail }))
        }),
      close: "Close agent launcher",
      // A dialog of the new design, in the middle of the window: the screen's middle lies under its shade.
      dialog: true,
    },
    { says: "Vectorscope", open: () => verb.click(), close: "Close Vectorscope" },
  ]
  const frame = (await screen(page).boundingBox())!
  const middle = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
  for (const surface of surfaces) {
    await surface.open()
    if (surface.dialog) await expect(page.getByRole("dialog", { name: surface.says })).toBeVisible()
    // What a press in the middle of the screen would reach is the surface's.
    if (!surface.dialog)
      await expect
        .poll(() =>
          page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".fixed")?.textContent ?? "", middle),
        )
        .toContain(surface.says)
    await expect(view(page), surface.says).toHaveCount(0)
    await page.getByRole("button", { name: surface.close, exact: true }).click()
    await expect(view(page), `${surface.says}, closed`).toHaveCount(1)
  }
})

test("the view hides under a tour, a toast that reaches it, and a place", async ({ page }) => {
  await installDoorFixtures(page, { overlays: ["walkthrough"], places: ["vectorscope"], toast: true })
  await open(page)
  await watch(page)
  // A toast stands at the bottom of the window: only a tall one in a low window reaches the screen.
  await page.setViewportSize({ width: 1520, height: 560 })
  await expect(view(page)).toHaveCount(1)
  await page.evaluate(() =>
    (window as unknown as { showVxsToast(input: Record<string, unknown>): void }).showVxsToast({
      title: "Saved",
      description: "The files are on this computer. ".repeat(6),
      dismissLabel: "Close",
      duration: 60_000,
    }),
  )
  const shown = toast(page).locator('[data-vxs="toast"]')
  await expect(shown).toBeVisible()
  const box = (await shown.boundingBox())!
  const frame = (await pane(page).locator('[data-slot="screen"]').boundingBox())!
  const over = box.y < frame.y + frame.height && box.x < frame.x + frame.width && box.x + box.width > frame.x
  expect(over).toBe(true)
  await expect(view(page)).toHaveCount(0)
  await toast(page).getByRole("button", { name: "Close" }).click()
  await expect(view(page)).toHaveCount(1)

  await page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }).click()
  await page.getByRole("menuitem", { name: "Take the tour", exact: true }).click()
  await expect(page.locator('[data-door="overlay:walkthrough"]')).toBeAttached()
  await expect(view(page)).toHaveCount(0)

  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(page.locator('[data-door="place:vectorscope"]')).toBeVisible()
  await expect(view(page)).toHaveCount(0)
})

test("a window without a side panel uses the live view's own window", async ({ page }) => {
  await open(page, {}, { width: 700 })
  await expect(button(page, "Watch")).toHaveAttribute("title", "Watch the cloud computer in its own window")
  await button(page, "Watch").click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: RUN, mode: "view" }])
  await button(page, "Take over").click()
  await expect.poll(async () => (await calls(page, "window")).map((call) => call.mode)).toEqual(["view", "control"])
  expect(await calls(page, "pane")).toEqual([])
})

test("a run from elsewhere shows its bar and opens in its own window", async ({ page }) => {
  await open(page, {
    runs: [
      { id: RUN, state: "running", title: CLOUD_TITLE },
      { id: OTHER_RUN, state: "running", title: "Another job" },
    ],
    linked: [RUN],
  })
  await expect(bar(page)).toHaveCount(2)
  await bar(page).filter({ hasText: "Another job" }).getByRole("button", { name: "Watch" }).click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: OTHER_RUN, mode: "view" }])
  expect(await calls(page, "pane")).toEqual([])
})

test("a desktop without the pane keeps today's window", async ({ page }) => {
  await open(page, { pane: false })
  await button(page, "Watch").click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: RUN, mode: "view" }])
})

test("a job started from this chat can open beside it", async ({ page }) => {
  await open(page, { runs: [] })
  await expect(bar(page)).toHaveCount(0)
  await page.locator('[data-chip="host"]').click()
  await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
  await page.getByRole("dialog").getByRole("textbox").first().fill("Run the packaging dry run")
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /^Start/ })
    .click()
  await expect(bar(page)).toContainText("Run the packaging dry run · Working")
  await watch(page)
  expect(await page.evaluate((key) => localStorage.getItem(key), LINKS_KEY)).toContain(`hs_${"c".repeat(26)}`)
})

/** A new session where /cloud is offered. `sent` holds every message, command or shell line that would run here. */
async function draft(page: Page, input: { before?: () => Promise<unknown>; made?: () => Promise<unknown> } = {}) {
  const setup = scenario({ runs: [] })
  const json = (body: unknown) => ({ json: body, headers: { "access-control-allow-origin": "*" } })
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const sent: string[] = []
  await page.route(/\/session\/[^/]+\/(?:prompt_async|shell|command)(?:\?|$)/, (route) => {
    if (route.request().method() === "POST") sent.push(route.request().url())
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  const time = { created: Date.now(), updated: Date.now() }
  const made = {
    id: "ses_new",
    slug: "new",
    projectID: "proj_vector",
    directory: setup.directory,
    title: "New",
    version: "dev",
    time,
  }
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await input.made?.()
    await route.fulfill(json(made))
  })
  await page.route(/\/session\/ses_new(?:\?|$)/, (route) => route.fulfill(json(made)))
  await page.route(/\/session\/ses_new\/message(?:\?|$)/, (route) => route.fulfill(json([])))
  await seedSignature(page, { on: true, storage: setup.storage })
  await input.before?.()
  await page.goto(`/${base64Encode(setup.directory)}/session`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return { sent, host: page.locator('[data-chip="host"]'), form: page.getByRole("dialog") }
}

/** From now on the plan is read only once the returned function runs. */
async function holdPlan(page: Page) {
  await page.evaluate(() => {
    const state = window as unknown as {
      __hostedPlatform: { vectorAccount: { codium: () => Promise<unknown> } }
      __releasePlan: () => void
    }
    const account = state.__hostedPlatform.vectorAccount
    const read = account.codium
    const gate = Promise.withResolvers<void>()
    state.__releasePlan = () => {
      account.codium = read
      gate.resolve()
    }
    account.codium = () => gate.promise.then(() => read())
  })
  return () => page.evaluate(() => (window as unknown as { __releasePlan: () => void }).__releasePlan())
}

test("a message for the cloud computer waits until the plan is read, and never runs here", async ({ page }) => {
  const { sent, host, form } = await draft(page)
  await host.click()
  await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
  const url = page.url()
  await page.locator("[data-vxs-sidebar]").getByText("Release 1.99.114 checklist").first().click()
  await expect(page).not.toHaveURL(url)
  const release = await holdPlan(page)
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(host).toHaveAccessibleName("Cloud computer")
  await messageBox(page).click()
  await page.keyboard.type("Run the packaging dry run")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  await expect(page).toHaveURL(url)
  expect(sent).toEqual([])
  await release()
  await expect(page).toHaveURL(/\/session\/ses_new$/)
  await expect(form.getByRole("textbox").first()).toHaveValue("Run the packaging dry run")
  expect(sent).toEqual([])
})

test("what is typed while the cloud computer's session opens goes along, and Enter there runs nothing", async ({
  page,
}) => {
  const made = Promise.withResolvers<void>()
  const { sent, host, form } = await draft(page, { made: () => made.promise })
  await host.click()
  await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
  await messageBox(page).click()
  await page.keyboard.type("Run the packaging")
  await page.keyboard.press("Enter")
  await page.keyboard.type(" dry run")
  const release = await holdPlan(page)
  made.resolve()
  await expect(page).toHaveURL(/\/session\/ses_new$/)
  await expect(messageBox(page)).toHaveText("Run the packaging dry run")
  await messageBox(page).click()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  expect(sent).toEqual([])
  await release()
  await expect(form.getByRole("textbox").first()).toHaveValue("Run the packaging dry run")
  await page.keyboard.press("Escape")
  await expect(form).toHaveCount(0)
  // Closed, the box is one like any other.
  await messageBox(page).click()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.length).toBe(1)
})

test("choosing the cloud computer while a message waits for its agents keeps the message", async ({ page }) => {
  const agents = Promise.withResolvers<void>()
  const { sent, host } = await draft(page, {
    before: () =>
      page.route(/\/agent(?:\?|$)/, async (route) => {
        if (!new URL(route.request().url()).searchParams.get("directory")?.endsWith("vector-codium"))
          return route.fallback()
        await agents.promise
        return route.fallback()
      }),
  })
  await page.locator("[data-vxs-new-session]").getByRole("button", { name: "vector-codium" }).click()
  await expect(page.locator('[data-chip="project"]')).toHaveText("vector-codium")
  await messageBox(page).click()
  await page.keyboard.type("Run the packaging dry run")
  await page.keyboard.press("Enter")
  await host.click()
  await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
  await expect(page.getByText("Your message was not sent")).toBeVisible()
  agents.resolve()
  await page.waitForTimeout(700)
  expect(sent).toEqual([])
  await expect(messageBox(page)).toHaveText("Run the packaging dry run")
})

test("a new session on the cloud computer opens with its words in the form, and nothing runs here", async ({
  page,
}) => {
  const { sent, host, form } = await draft(page)
  await host.click()
  await expect(page.getByRole("menuitemradio")).toHaveText(["This MacReady", "Cloud computerReady"])
  await expect(page.getByRole("menuitem", { name: "Run a job on Cloud computer…" })).toHaveCount(0)
  await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
  await expect(host).toHaveAccessibleName("Cloud computer")
  await messageBox(page).click()
  await page.keyboard.type("Run the packaging dry run")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/session\/ses_new$/)
  await expect(form.getByRole("textbox").first()).toHaveValue("Run the packaging dry run")
  expect(await calls(page, "start")).toEqual([])

  // Closed, the words are still there; started from the menu, they are gone.
  await page.keyboard.press("Escape")
  await expect(form).toHaveCount(0)
  await expect(messageBox(page)).toHaveText("Run the packaging dry run")
  await host.click()
  await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
  await form.getByRole("button", { name: /^Start/ }).click()
  await expect(bar(page)).toContainText("Run the packaging dry run · Working")
  expect(sent).toEqual([])
})

test("with zero data retention and the web off, the cloud computer's row says why it cannot be picked", async ({
  page,
}) => {
  const setup = scenario({ runs: [] })
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    { ...setup, mock: { ...setup.mock, capabilities: { zeroDataRetention: true } } },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(/\/zdr(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        enabled: true,
        web: false,
        attested: [],
        forced: false,
        locked: false,
        held: [],
        problems: [],
        unreadable: [],
        legacy: [],
        review: { privacy: "standard", attested: [] },
        models: [],
      },
      headers: { "access-control-allow-origin": "*" },
    }),
  )
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(`/${base64Encode(setup.directory)}/session`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator('[data-chip="host"]').click()
  const row = page.getByRole("menuitemradio", { name: "Cloud computer" })
  await expect(row).toHaveAttribute("aria-disabled", "true")
  await expect(page.getByRole("menu", { name: "Host" })).toContainText(
    "Zero data retention is on and the web is off, so nothing goes to your cloud computer.",
  )
  await row.click({ force: true })
  await expect(page.locator('[data-chip="host"]')).toHaveAccessibleName("This Mac")
})

test("a second window on the chat comes up with the pane, and hiding it there leaves the first alone", async ({
  page,
  context,
}) => {
  await open(page)
  await watch(page)
  const second = await context.newPage()
  // The side panel comes back as the first window left it.
  await open(second)
  await expect(view(second)).toHaveCount(1)
  await button(second, "Watch").click()
  await expect(view(second)).toHaveCount(0)
  await expect(view(page)).toHaveCount(1)
})

test("signing out takes the bar at once with the pane closed too", async ({ page }) => {
  await open(page)
  await expect(button(page, "Watch")).toBeVisible()
  await page.evaluate(() => {
    const cloud = (window as unknown as CloudWindow).__cloud
    cloud.refuse.status = { code: "SIGN_IN", message: "Sign in to Vector to use your cloud computer." }
    cloud.signed(false)
  })
  // The next read of the status is up to 15 seconds away.
  await expect(bar(page)).toHaveCount(0, { timeout: 3_000 })
})

async function hold(page: Page, target: Locator) {
  await target.focus()
  await page.keyboard.down("Enter")
  for (const _ of Array.from({ length: 8 })) {
    await page.waitForTimeout(60)
    await page.keyboard.down("Enter")
  }
  await page.keyboard.up("Enter")
}

test("Files held down asks once, in the bar and in the pane", async ({ page }) => {
  await open(page)
  await watch(page)
  await hold(page, button(page, "Files"))
  expect(await calls(page, "files")).toHaveLength(1)
  await hold(page, pane(page).getByRole("button", { name: "Files" }))
  expect(await calls(page, "files")).toHaveLength(2)
})

test("Watch held down opens one window where the screen has its own", async ({ page }) => {
  await open(page, { pane: false })
  await hold(page, button(page, "Watch"))
  expect(await calls(page, "window")).toHaveLength(1)
})

test("signing out, and turning Vector Local on, close a live screen and leave nothing to press", async ({ page }) => {
  await page.clock.install()
  await open(page, { runs: [{ id: RUN, state: "takeover", title: CLOUD_TITLE }] })
  await button(page, "Open control").click()
  const refuse = (failure: { code: string; message: string } | undefined) =>
    page.evaluate((failure) => {
      const cloud = (window as unknown as CloudWindow).__cloud
      if (failure) return void (cloud.refuse.status = failure)
      delete cloud.refuse.status
    }, failure)
  const closed = async (message: string) => {
    await expect(pane(page)).toContainText(message)
    await expect(view(page)).toHaveCount(0)
    await expect(pane(page).getByRole("button")).toHaveCount(0)
    await expect(bar(page)).toHaveCount(0)
    await expect(pane(page)).not.toContainText("Vector waits until you give it back")
    await expect(screen(page)).toHaveAttribute("aria-label", "Cloud computer screen, not showing")
  }

  await expect(view(page)).toHaveCount(1)
  const signIn = "Sign in to Vector to use your cloud computer."
  await refuse({ code: "SIGN_IN", message: signIn })
  await cloud(page, (cloud) => cloud.signed(false), undefined)
  await closed(signIn)
  expect(await calls(page, "close")).toHaveLength(1)
  await refuse(undefined)
  await cloud(page, (cloud) => cloud.signed(true), undefined)
  await expect(view(page)).toHaveCount(1)
  await expect(button(page, "Give back")).toBeVisible()

  // Nothing tells the page of Vector Local: the next read of the status does, on its timer.
  const local = "Vector Local keeps the cloud computer off on this computer."
  await refuse({ code: "LOCAL_OFF", message: local })
  await page.clock.fastForward(16_000)
  await closed(local)
  expect(await calls(page, "close")).toHaveLength(2)
  await refuse(undefined)
  await page.clock.fastForward(16_000)
  await expect(view(page)).toHaveCount(1)
})

test("offline, signed out and Vector Local each say so", async ({ page }) => {
  const offline = "Vector could not reach vectordev.ai. Check your connection and try again."
  await open(page)
  await watch(page)
  // A screen that is live does not need the status.
  await cloud(page, (cloud, message) => (cloud.refuse.status = { message }), offline)
  await cloud(page, (cloud) => (cloud.next = "lost"), undefined)
  await button(page, "Files").click()
  await expect(toast(page)).toContainText("The download opened in your browser.")
  await expect(view(page)).toHaveCount(1)
  await cloud(page, (cloud, run) => cloud.phase(run, "lost"), RUN)
  await expect(pane(page)).toContainText(offline)
  await cloud(
    page,
    (cloud) => {
      delete cloud.refuse.status
      cloud.next = "live"
    },
    undefined,
  )
  await pane(page).getByRole("button", { name: "Try again" }).click()
  await expect(view(page)).toHaveCount(1)

  const local = "Vector Local keeps the cloud computer off on this computer. Allow it in Settings → Vector Local."
  await cloud(
    page,
    (cloud, message) => {
      cloud.refuse.viewer = { code: "LOCAL_OFF", message }
      cloud.next = "live"
    },
    local,
  )
  await cloud(page, (cloud, run) => cloud.phase(run, "lost"), RUN)
  await expect(pane(page)).toContainText(local)
  await expect(pane(page).getByRole("button", { name: "Try again" })).toHaveCount(0)
})

test("an ended plan's kept files are still offered", async ({ page }) => {
  await open(page, {
    runs: [],
    account: "ended",
    kept: { state: "open", until: Date.now() + 5 * 86_400_000, disks: [{ computer: 1 }] },
  })
  await expect(bar(page)).toContainText("Your cloud computer’s files")
  // Each button turns into the next one, and the keyboard stays on it.
  await button(page, "Download your files").focus()
  await page.keyboard.press("Enter")
  await expect(button(page, "Start the computer")).toBeFocused()
  await button(page, "Cancel").focus()
  await page.keyboard.press("Enter")
  await expect(button(page, "Not now")).toBeFocused()
  await button(page, "Download your files").click()
  await expect(bar(page)).toContainText("Vector starts the computer once to pack its files for download.")
  await button(page, "Start the computer").click()
  await expect.poll(async () => (await calls(page, "download-start")).length).toBe(1)
  await button(page, "Not now").click()
  await expect(bar(page)).toHaveCount(0)
})

test("with the redesign off, today's bar and window are as they were", async ({ page }) => {
  await open(page, {}, { on: false })
  const today = page.locator('[data-component="hosted-bar"]')
  await expect(today).toContainText("Vector is using its cloud computer")
  await expect(bar(page)).toHaveCount(0)
  await today.getByRole("button", { name: "Watch" }).click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: RUN, mode: "view" }])
  await today.getByRole("button", { name: "Stop", exact: true }).click()
  await today.getByRole("button", { name: "Stop now" }).click()
  await expect(today).toHaveCount(0)
  expect(await calls(page, "pane")).toEqual([])
})
