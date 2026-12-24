// The cloud computer beside the chat (U49): the bar above the message box, the pane with the computer's screen, and
// which of the two windows shows it. Fakes only (e2e/tools/signature-scenarios/cloud.ts): the native view is a still
// picture drawn where the pane reports its bounds, and no computer starts.
// Run: bunx playwright test e2e/signature/cloud-computer.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, {
  CLOUD_ID,
  CLOUD_TITLE,
  links,
  LINKS_KEY,
  OTHER_RUN,
  RUN,
  type CloudOptions,
  type CloudWindow,
  type FakeCloud,
  type FakeRun,
} from "../tools/signature-scenarios/cloud"
import { installDoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"
import { answerRetention, BOX, BOX_CHAT, openBox, type Retention } from "./retention"

type Seed = {
  on?: boolean
  width?: number
  retention?: Retention
  events?: object[]
  storage?: Record<string, string>
  questions?: () => object[]
}

async function open(page: Page, options: CloudOptions = {}, seed: Seed = {}) {
  const inner = scenario(options)
  // Each of the test's events is sent once: the fake stream ends after every answer, and the page connects again.
  const events = () => [...(inner.mock.events?.() ?? []), ...(seed.events?.splice(0) ?? [])]
  const engine = seed.retention ? { events, eventRetry: 200, capabilities: { zeroDataRetention: true } } : {}
  const asked = seed.questions ? { questions: seed.questions } : {}
  const setup = { ...inner, mock: { ...inner.mock, ...engine, ...asked } }
  await page.setViewportSize({ width: seed.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The links follow the server the app was built for.
  await seedSignature(page, { on: seed.on ?? true, storage: { ...setup.storage, ...seed.storage } })
  if (seed.retention) await answerRetention(page, seed.retention)
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const bar = (page: Page) => page.locator('[data-vxs-cloud="bar"]')
const pane = (page: Page) => page.locator('[data-vxs-cloud="pane"]')
const cards = (page: Page) => page.locator('[data-component="vxs-tasks-cloud"]')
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

const TASKS = { "vector.backgroundTasks.pane.v2": JSON.stringify({ open: true, floating: false, expanded: false }) }
const TWO_RUNS: FakeRun[] = [
  { id: RUN, state: "running", title: CLOUD_TITLE },
  { id: OTHER_RUN, state: "running", title: "Nightly import" },
]
for (const place of ["bar", "card"] as const) {
  test(`one computer's action holds up neither another one nor Stop, in the ${place}`, async ({ page }) => {
    await open(page, { runs: TWO_RUNS, linked: [RUN] }, { storage: TASKS })
    const lines = place === "bar" ? bar(page) : cards(page)
    const of = (title: string, name: string) =>
      lines.filter({ hasText: title }).getByRole("button", { name, exact: true })
    await cloud(page, (cloud) => void (cloud.waits = ["files"]), undefined)
    await of(CLOUD_TITLE, "Files").click()
    await expect(of(CLOUD_TITLE, "Take over")).toBeDisabled()
    // A question put meanwhile stays when the first action ends.
    await of("Nightly import", "Stop").click()
    await cloud(page, (cloud) => void (cloud.waits = []), undefined)
    await expect(of(CLOUD_TITLE, "Take over")).toBeEnabled()
    await expect(of("Nightly import", "Stop now")).toBeVisible()

    await cloud(page, (cloud) => void (cloud.waits = ["files"]), undefined)
    await of(CLOUD_TITLE, "Files").click()
    await expect(of(CLOUD_TITLE, "Take over")).toBeDisabled()
    await of("Nightly import", "Stop now").or(of("Nightly import", "Stop")).click()
    if (place === "card") await of("Nightly import", "Stop now").click()
    await expect(lines).toHaveCount(1)
    await of(CLOUD_TITLE, "Stop").click()
    await of(CLOUD_TITLE, "Stop now").click()
    // A card stays, and says that it was stopped.
    await expect(lines.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0)
    if (place === "card") await expect(lines).toHaveAttribute("data-tone", "stopped")
    else await expect(lines).toHaveCount(0)
    expect((await calls(page, "stop")).map((call) => call.id)).toEqual([OTHER_RUN, RUN])
  })
}

/** The second click of a double click, on what stands there by then. */
async function secondClick(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
}
for (const place of ["bar", "pane", "card"] as const) {
  test(`a double click on Take over does not give the computer back, nor the other way round, in the ${place}`, async ({
    page,
  }) => {
    await open(page, {}, place === "card" ? { storage: TASKS } : {})
    if (place === "pane") await watch(page)
    const where = place === "bar" ? bar(page) : place === "pane" ? pane(page) : cards(page)
    const take = where.getByRole("button", { name: "Take over", exact: true })
    const back = where.getByRole("button", { name: "Give back", exact: true })
    await take.click()
    await expect(back).toBeEnabled()
    await secondClick(page, back)
    await expect(back).toBeEnabled()
    expect(await calls(page, "release")).toEqual([])
    await back.click()
    await expect(take).toBeEnabled()
    await secondClick(page, take)
    await expect(take).toBeEnabled()
    expect(await calls(page, "release")).toHaveLength(1)
    expect(await calls(page, "takeover")).toHaveLength(1)
  })
}

test("a double click on Watch shows the screen, and does not hide it again", async ({ page }) => {
  await open(page)
  await button(page, "Watch").click()
  await expect(button(page, "Watch")).toHaveAttribute("aria-pressed", "true")
  await secondClick(page, button(page, "Watch"))
  await expect(view(page)).toHaveCount(1)
  await button(page, "Watch").click()
  await expect(view(page)).toHaveCount(0)
})

test("Stop in the pane works while its files are being packed", async ({ page }) => {
  await open(page)
  await watch(page)
  await cloud(page, (cloud) => void (cloud.waits = ["files", "stop"]), undefined)
  const files = pane(page).getByRole("button", { name: "Files" })
  const stop = pane(page).getByRole("button", { name: "Stop", exact: true })
  await files.click()
  await expect(files).toHaveAttribute("aria-disabled", "true")
  await expect(stop).not.toHaveAttribute("aria-disabled", "true")
  await stop.click()
  await expect(stop).toHaveAttribute("aria-disabled", "true")
  await stop.click({ force: true })
  expect(await calls(page, "stop")).toHaveLength(1)
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await expect(stop).toHaveCount(0)
})

test("a take over that comes back after Stop opens no window", async ({ page }) => {
  await open(page, { pane: false })
  await cloud(page, (cloud) => void (cloud.waits = ["takeover"]), undefined)
  await button(page, "Take over").click()
  await expect.poll(() => calls(page, "takeover")).toHaveLength(1)
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect.poll(() => calls(page, "stop")).toHaveLength(1)
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await page.waitForTimeout(500)
  expect(await calls(page, "window")).toEqual([])
})

test("a control window whose link comes after Stop is closed at once", async ({ page }) => {
  await open(page, { pane: false })
  await cloud(page, (cloud) => void (cloud.waits = ["window"]), undefined)
  await button(page, "Take over").click()
  await expect.poll(() => calls(page, "window")).toHaveLength(1)
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect.poll(() => calls(page, "stop")).toHaveLength(1)
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await expect.poll(() => calls(page, "end-control")).toEqual([{ kind: "end-control", id: RUN }])
  expect(await cloud(page, (cloud) => cloud.driving, undefined)).toEqual([])
})

test("a control window is closed too when its chat was left before Stop was pressed in Tasks", async ({ page }) => {
  await open(page, { pane: false }, { storage: TASKS })
  await cloud(page, (cloud) => void (cloud.waits = ["window"]), undefined)
  await button(page, "Take over").click()
  await expect.poll(() => calls(page, "window")).toHaveLength(1)
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^Shorten Windows installer progress/ })
    .click()
  await expect(page.getByText("Reproduce the Windows packaging limit on a clean machine")).toHaveCount(0)
  const card = page.locator('[data-component="vxs-tasks-cloud"]')
  await card.getByRole("button", { name: "Stop", exact: true }).click()
  await card.getByRole("button", { name: "Stop now" }).click()
  await expect(card).toHaveAttribute("data-tone", "stopped")
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await expect.poll(() => calls(page, "end-control")).toEqual([{ kind: "end-control", id: RUN }])
})

test("Stop pressed while zero data retention is still being read keeps the take over from being sent", async ({
  page,
}) => {
  const held = Promise.withResolvers<void>()
  const retention = () => held.promise.then(() => ({ enabled: false, web: false }))
  await open(page, { pane: false }, { retention })
  await button(page, "Take over").click()
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect.poll(() => calls(page, "stop")).toHaveLength(1)
  held.resolve()
  await page.waitForTimeout(500)
  expect(await calls(page, "takeover")).toEqual([])
})

test("a computer that runs on after its Stop was taken can still be taken over", async ({ page }) => {
  await open(page)
  await cloud(page, (cloud) => void (cloud.deaf = true), undefined)
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect.poll(() => calls(page, "stop")).toHaveLength(1)
  // It still uses the plan's hours, so nothing may say that it is stopping.
  await expect(bar(page)).toContainText("Vector could not stop the cloud computer. It is still running. Try again.")
  await expect(page.getByText("Vector is saving the computer’s disk")).toHaveCount(0)
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText("You have control of the cloud computer")
  await cloud(page, (cloud) => void (cloud.deaf = false), undefined)
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect(bar(page)).toHaveCount(0)
})

test("with the redesign off, a Stop that was taken keeps today's sentence, also when the computer runs on", async ({
  page,
}) => {
  await open(page, {}, { on: false })
  const today = page.locator('[data-component="hosted-bar"]')
  await cloud(page, (cloud) => void (cloud.deaf = true), undefined)
  await today.getByRole("button", { name: "Stop", exact: true }).click()
  await today.getByRole("button", { name: "Stop now" }).click()
  await expect(today).toContainText("Vector is saving the computer's disk and stopping it.")
})

test("a refused Stop stays said when the files answer after it", async ({ page }) => {
  await open(page, { refuse: { stop: { message: "The computer could not be stopped." } } })
  await cloud(page, (cloud) => void (cloud.waits = ["files"]), undefined)
  await button(page, "Files").click()
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect(bar(page)).toContainText("The computer could not be stopped.")
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await expect(button(page, "Files")).not.toHaveAttribute("aria-disabled", "true")
  await expect(bar(page)).toContainText("The computer could not be stopped.")
})

test("what is on its way from the bar holds up the same computer's card in Tasks", async ({ page }) => {
  await open(page, {}, { storage: TASKS })
  const card = page.locator('[data-component="vxs-tasks-cloud"]')
  await cloud(page, (cloud) => void (cloud.waits = ["files"]), undefined)
  await button(page, "Files").click()
  await expect(card.getByRole("button", { name: "Take over" })).toBeDisabled()
  await expect(card.getByRole("button", { name: "Stop", exact: true })).toBeEnabled()
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await expect(card.getByRole("button", { name: "Take over" })).toBeEnabled()
})

test("Stop on a card in the Tasks pane takes two presses, and a held key is one", async ({ page }) => {
  await open(page, {}, { storage: TASKS })
  const card = page.locator('[data-component="vxs-tasks-cloud"]')
  await card.getByRole("button", { name: "Stop", exact: true }).focus()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(card.getByRole("button", { name: "Stop now" })).toBeFocused()
  expect(await calls(page, "stop")).toEqual([])
  await page.keyboard.press("Enter")
  await expect(card).toHaveAttribute("data-tone", "stopped")
  await expect(card.getByRole("button")).toHaveCount(0)
  expect(await calls(page, "stop")).toHaveLength(1)
})

for (const code of ["LOCAL_OFF", "SIGN_IN"]) {
  test(`the Tasks pane drops a computer that cannot be reached any more (${code})`, async ({ page }) => {
    await page.clock.install()
    await open(page, {}, { storage: TASKS })
    const card = page.locator('[data-component="vxs-tasks-cloud"]')
    await expect(card).toHaveCount(1)
    const refuse = (failure: { code: string; message: string }) =>
      cloud(page, (cloud, failure) => void (cloud.refuse.status = failure), failure)
    await refuse({ code, message: "Not now." })
    await page.clock.fastForward(16_000)
    await expect(bar(page)).toHaveCount(0)
    await expect(card).toHaveCount(0)
    await expect(page.getByText("No background tasks")).toBeVisible()
  })
}

test("with the redesign off, one computer's action holds up neither another one nor Stop", async ({ page }) => {
  await open(page, { runs: TWO_RUNS, linked: [RUN] }, { on: false })
  const of = (title: string) => page.locator('[data-component="hosted-bar"]').filter({ hasText: title })
  await cloud(page, (cloud) => void (cloud.waits = ["files"]), undefined)
  await of(CLOUD_TITLE).getByRole("button", { name: "Files" }).click()
  await expect(of(CLOUD_TITLE).getByRole("button", { name: "Take over" })).toBeDisabled()
  await of("Nightly import").getByRole("button", { name: "Stop", exact: true }).click()
  await of("Nightly import").getByRole("button", { name: "Stop now" }).click()
  await expect(of("Nightly import")).toHaveCount(0)
  await of(CLOUD_TITLE).getByRole("button", { name: "Stop", exact: true }).click()
  await of(CLOUD_TITLE).getByRole("button", { name: "Stop now" }).click()
  await expect(of(CLOUD_TITLE)).toHaveCount(0)
  expect((await calls(page, "stop")).map((call) => call.id)).toEqual([OTHER_RUN, RUN])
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
    { says: "Help", open: () => menu("Help", "Diagnostics"), close: "Close help" },
    {
      says: "New isolated agent",
      // The composer's own way to the launcher. Nothing in the page is pressed or focused for it.
      open: () =>
        page.evaluate(() => {
          const detail = { missions: ["Check the installer", "Check the disk"] }
          window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail }))
        }),
      close: "Close agent launcher",
    },
    { says: "Vectorscope", open: () => verb.click(), close: "Close Vectorscope" },
  ]
  const frame = (await screen(page).boundingBox())!
  const middle = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
  for (const surface of surfaces) {
    await surface.open()
    const shown = page
      .getByRole("dialog", { name: surface.says })
      .or(page.getByRole("complementary", { name: surface.says }))
      .or(page.getByRole("region", { name: surface.says, exact: true }))
    await expect(shown).toBeVisible()
    // What a press in the middle of the screen would reach is the surface's, or the shade's behind a dialog.
    await expect
      .poll(() =>
        shown.evaluate((element, { x, y }) => {
          const top = document.elementFromPoint(x, y)
          return element.contains(top) || !!top?.closest('[data-vxs="scrim"]')
        }, middle),
      )
      .toBe(true)
    await expect(view(page), surface.says).toHaveCount(0)
    await page.getByRole("button", { name: surface.close, exact: true }).click()
    await expect(view(page), `${surface.says}, closed`).toHaveCount(1)
  }
})

test("the view hides under a tour, a toast that reaches it, and a place", async ({ page }) => {
  await installDoorFixtures(page, { overlays: ["walkthrough"], places: ["vectorscope"], toast: true })
  await open(page)
  await watch(page)
  // Low enough for a toast at the bottom of the window to reach the screen.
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
  const frame = (await pane(page).locator('[data-slot="screen"]').boundingBox())!
  const over = async () => {
    const box = (await shown.boundingBox())!
    return box.y < frame.y + frame.height && box.x < frame.x + frame.width && box.x + box.width > frame.x
  }
  // A toast stands over the message box, so it leaves the screen beside it alone.
  await expect.poll(over).toBe(false)
  await expect(view(page)).toHaveCount(1)
  // Wherever else one may ever stand, the screen makes way for it.
  const region = page.locator('[data-vxs="toast-region"]')
  await region.evaluate((element) => {
    element.style.setProperty("left", "auto", "important")
    element.style.setProperty("right", "0px", "important")
  })
  await expect.poll(over).toBe(true)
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

test("the place in the message box's row is the cloud computer while this chat's run goes on", async ({ page }) => {
  await open(page)
  const host = page.locator('[data-chip="host"]')
  await expect(bar(page)).toBeVisible()
  await expect(host).toHaveAccessibleName("Cloud computer")
  // Where a message goes has not changed, so the menu still says this computer.
  await host.click()
  await expect(page.getByRole("menuitemradio", { name: "This Mac" })).toBeChecked()
  await page.keyboard.press("Escape")
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect(host).toHaveAccessibleName("This Mac")
})

test("the place stays the cloud computer until the last of this chat's runs is over", async ({ page }) => {
  await open(page, { runs: TWO_RUNS })
  const host = page.locator('[data-chip="host"]')
  const of = (title: string, name: string) =>
    bar(page).filter({ hasText: title }).getByRole("button", { name, exact: true })
  await expect(bar(page)).toHaveCount(2)
  for (const title of [CLOUD_TITLE, "Nightly import"]) {
    await expect(host).toHaveAccessibleName("Cloud computer")
    await of(title, "Stop").click()
    await of(title, "Stop now").click()
    await expect(bar(page).filter({ hasText: title })).toHaveCount(0)
  }
  await expect(host).toHaveAccessibleName("This Mac")
})

test("a run of another chat leaves this chat's place as it is", async ({ page }) => {
  await open(page, { linked: [] })
  await expect(bar(page)).toBeVisible()
  await expect(page.locator('[data-chip="host"]')).toHaveAccessibleName("This Mac")
})

test("a job started from this chat can open beside it", async ({ page }) => {
  await open(page, { runs: [] })
  await expect(bar(page)).toHaveCount(0)
  await page.locator('[data-chip="host"]').click()
  await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
  await page.getByRole("dialog").getByRole("textbox").first().fill("Run the packaging dry run")
  await page.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click()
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

test("the Editor says that a draft for the cloud computer became a session here, and keeps its words", async ({
  page,
}) => {
  const { sent, host } = await draft(page)
  await host.click()
  await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
  await messageBox(page).click()
  await page.keyboard.type("Run the packaging dry run")
  await page.locator('[data-vxs-part="mode-switch"]').getByRole("button", { name: "Editor" }).click()
  await expect(page).toHaveURL(/\/session\/ses_new/)
  await expect(toast(page)).toContainText("This session is not on the cloud computer")
  await expect(messageBox(page).first()).toHaveText("Run the packaging dry run")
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
  await form.getByRole("button", { name: "Start", exact: true }).click()
  await expect(bar(page)).toContainText("Run the packaging dry run · Working")
  expect(sent).toEqual([])
})

test("with zero data retention the cloud computer's row says why it cannot be picked", async ({ page }) => {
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
    "Zero data retention is on, so nothing goes to your cloud computer.",
  )
  await row.click({ force: true })
  await expect(page.locator('[data-chip="host"]')).toHaveAccessibleName("This Mac")
})

const LOST = { message: "Vector could not reach vectordev.ai. Check your connection and try again." }
/** The service said yes, in words this app cannot read. */
const GARBLED = { ok: true, body: {}, message: "" }
for (const answer of [
  { name: "was lost", refuse: LOST, on: true },
  { name: "was lost", refuse: LOST, on: false },
  { name: "cannot be read", refuse: GARBLED, on: true },
])
  test(`a start whose answer ${answer.name} may have started: the runs are read before Start is offered again${answer.on ? "" : ", with the redesign off"}`, async ({
    page,
  }) => {
    await open(page, { runs: [], refuse: { start: answer.refuse } }, { on: answer.on })
    if (answer.on) await page.locator('[data-chip="host"]').click()
    if (answer.on) await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
    if (!answer.on) await page.locator('[data-action="prompt-hosted"]').click()
    const dialog = page.getByRole("dialog")
    const start = dialog.getByRole("button", { name: "Start", exact: true })
    await dialog.getByRole("textbox").first().fill("Run the packaging dry run")
    // The service has the job, and its status is slow.
    await cloud(
      page,
      (cloud, run) => {
        cloud.waits = ["status"]
        cloud.runs.unshift(run)
      },
      { id: RUN, state: "running", title: "Run the packaging dry run" } satisfies FakeRun,
    )
    await start.click()
    await expect(dialog).toContainText("Vector could not tell whether the job started")
    await expect(start).toBeDisabled()
    await cloud(page, (cloud) => void (cloud.waits = []), undefined)
    await expect(start).toBeEnabled()
    const lines = answer.on ? bar(page) : page.locator('[data-component="hosted-bar"]')
    await expect(lines).toContainText("Run the packaging dry run")
    expect(await calls(page, "start")).toHaveLength(1)
  })

test("a job the service refuses did not start, and Start is offered at once", async ({ page }) => {
  await open(page, { runs: [], refuse: { start: { status: 409, message: "Every cloud computer is busy." } } })
  await page.locator('[data-chip="host"]').click()
  await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("textbox").first().fill("Run the packaging dry run")
  await cloud(page, (cloud) => void (cloud.waits = ["status"]), undefined)
  await dialog.getByRole("button", { name: "Start", exact: true }).click()
  await expect(dialog).toContainText("Every cloud computer is busy.")
  await expect(dialog).not.toContainText("Vector could not tell")
  await expect(dialog.getByRole("button", { name: "Start", exact: true })).toBeEnabled()
})

/** What the engine says of Vector Local from now on. `unread`: it answers with an error. */
function vectorLocal(page: Page) {
  const said = { now: "off" as "off" | "on" | "unread" }
  const route = () =>
    page.route(/\/local(?:\?|$)/, (route) => {
      const headers = { "access-control-allow-origin": "*" }
      if (said.now === "unread") return route.fulfill({ status: 500, json: {}, headers })
      return route.fulfill({
        headers,
        json: {
          policy: { ...LocalPolicy.OFF, enabled: said.now === "on" },
          sources: LocalSources.SOURCES,
          problems: [],
          endpoints: [],
          blocked: [],
          log: { directory: "/home/you/.local/share/vector/local", retain_days: 30 },
        },
      })
    })
  return { route, said }
}

test("under Vector Local the place button shows what was sent, and offers no cloud computer", async ({ page }) => {
  const local = vectorLocal(page)
  local.said.now = "on"
  const before = async () => {
    await local.route()
    await page.route(/\/local\/egress\/summary(?:\?|$)/, (route) =>
      route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, json: {} }),
    )
  }
  const { host } = await draft(page, { before })
  await host.click()
  const sent = page.locator('[data-vxs-models="sent"]')
  await expect(sent).toBeVisible()
  await expect(sent.getByText("Cloud computer", { exact: true })).toHaveCount(0)
})

for (const now of ["on", "unread"] as const)
  test(`Vector Local ${now === "on" ? "turned on" : "that cannot be read"} after the cloud computer was chosen keeps the words here, at Send and at Start`, async ({
    page,
  }) => {
    const local = vectorLocal(page)
    const { sent, host, form } = await draft(page, { before: local.route })
    const created: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/session(?:\?|$)/.test(request.url())) created.push(request.url())
    })
    const why =
      now === "on"
        ? "Vector Local is on, so nothing goes to your cloud computer."
        : "Vector could not read Vector Local, so nothing goes to your cloud computer."
    await host.click()
    await page.getByRole("menuitemradio", { name: "Cloud computer" }).click()
    await messageBox(page).click()
    await page.keyboard.type("Run the packaging dry run")

    // The page does not know it yet: only the engine's own answer says it.
    local.said.now = now
    await page.keyboard.press("Enter")
    await expect(page.getByText(why).first()).toBeVisible()
    await expect(messageBox(page)).toHaveText("Run the packaging dry run")
    expect(created).toEqual([])

    local.said.now = "off"
    await messageBox(page).click()
    await page.keyboard.press("Enter")
    await expect(form.getByRole("textbox").first()).toHaveValue("Run the packaging dry run")
    await expect(page.getByText(why)).toHaveCount(0, { timeout: 15_000 })
    local.said.now = now
    await form.getByRole("button", { name: "Start", exact: true }).click()
    await expect(page.getByText(why).first()).toBeVisible()
    await page.waitForTimeout(500)
    expect(await calls(page, "start")).toEqual([])
    expect(sent).toEqual([])
  })

test("a start that answers late leaves the box opened since, and its words", async ({ page }) => {
  await open(page, { runs: [] })
  const dialog = page.getByRole("dialog")
  const job = async (words: string) => {
    await page.locator('[data-chip="host"]').click()
    await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
    await dialog.getByRole("textbox").first().fill(words)
  }
  await job("Run the packaging dry run")
  await cloud(page, (cloud) => void (cloud.waits = ["start"]), undefined)
  await dialog.getByRole("button", { name: "Start", exact: true }).click()
  await expect.poll(() => calls(page, "start")).toHaveLength(1)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await job("Write the docs")
  const reads = (await calls(page, "status")).length
  await cloud(page, (cloud) => void (cloud.waits = []), undefined)
  await expect(bar(page)).toContainText("Run the packaging dry run · Working")
  // The status is read again last of all, right before the box goes.
  await expect.poll(async () => (await calls(page, "status")).length).toBeGreaterThan(reads)
  await dialog.getByRole("button", { name: "Start", exact: true }).click()
  await expect
    .poll(async () => (await calls(page, "start")).map((call) => call.prompt))
    .toEqual(["Run the packaging dry run", "Write the docs"])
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

// Zero data retention: what a person types on the cloud computer leaves this one, so it can be watched and not driven.
const ONLY_WATCH = "Zero data retention is on, so you can only watch."
const BEGAN_UNDER_IT = "This conversation started under zero data retention, so you can only watch."
const UNREAD = "Vector could not read zero data retention, so you can only watch."
/** The engine reloads its settings, as it does when another window changes them. */
const RELOADED = {
  directory: projects[0]!.directory,
  payload: { type: "server.instance.disposed", properties: { directory: projects[0]!.directory } },
}
const modes = async (page: Page) => (await calls(page, "pane")).map((call) => call.mode)

test("under zero data retention the computer can be watched, stopped and emptied, but not taken over", async ({
  page,
}) => {
  await open(page, {}, { retention: () => ({ enabled: true, web: false }) })
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(ONLY_WATCH)
  await watch(page)
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
  await expect(pane(page).getByRole("button", { name: "Take over" })).toHaveAttribute("title", ONLY_WATCH)
  await pane(page).getByRole("button", { name: "Take over" }).click()
  await expect(toast(page)).toContainText(ONLY_WATCH)
  await button(page, "Files").click()
  await expect.poll(() => calls(page, "files")).toHaveLength(1)
  expect(await calls(page, "takeover")).toEqual([])
  expect(await modes(page)).toEqual(["view"])
  await button(page, "Stop").click()
  await button(page, "Stop now").click()
  await expect.poll(() => calls(page, "stop")).toHaveLength(1)
})

test("with the web let in under zero data retention, the computer can only be watched too", async ({ page }) => {
  await open(page, {}, { retention: () => ({ enabled: true, web: true }) })
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(ONLY_WATCH)
  expect(await calls(page, "takeover")).toEqual([])
  await watch(page)
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
})

test("zero data retention switched on in control leaves the screen to watch, and Give back", async ({ page }) => {
  const retention = { enabled: false, web: false }
  const events: object[] = []
  await open(page, {}, { events, retention: () => retention })
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  const area = pane(page).locator('[data-slot="screen"]')
  await expect(area).toHaveAttribute("tabindex", "0")
  retention.enabled = true
  events.push(RELOADED)
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
  await expect(bar(page)).toContainText(ONLY_WATCH)
  await expect(pane(page).getByRole("status").first()).toContainText(ONLY_WATCH)
  await expect(button(page, "Watch")).toHaveAttribute("aria-pressed", "true")
  await expect(area).toHaveAttribute("tabindex", "-1")
  await button(page, "Give back").click()
  await expect(button(page, "Take over")).toBeVisible()
  expect(await calls(page, "release")).toHaveLength(1)
  expect(await modes(page)).toEqual(["control", "view"])
})

test("settings read again without a change leave the person in control", async ({ page }) => {
  const read = { count: 0 }
  const events: object[] = []
  await open(
    page,
    {},
    {
      events,
      retention: () => {
        read.count++
        return { enabled: false, web: false }
      },
    },
  )
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  const before = read.count
  events.push(RELOADED)
  await expect.poll(() => read.count).toBeGreaterThan(before)
  await page.waitForTimeout(500)
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  expect(await modes(page)).toEqual(["control"])
})

test("one read that fails ends nobody's control, and is asked again", async ({ page }) => {
  const engine = { fails: false, reads: 0 }
  const events: object[] = []
  const retention = () => {
    engine.reads++
    return engine.fails ? undefined : { enabled: false, web: false }
  }
  await open(page, {}, { events, retention })
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  engine.fails = true
  events.push(RELOADED)
  await page.waitForEvent("requestfailed", (request) => /\/zdr(?:\?|$)/.test(request.url()))
  // Every part of the page that reads it has had its refusal, and nothing tells them that the engine is well again.
  await page.waitForTimeout(1_000)
  engine.fails = false
  const reads = engine.reads
  await page.waitForTimeout(6_000)
  expect(engine.reads).toBeGreaterThan(reads)
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  expect(await modes(page)).toEqual(["control"])
})

test("control ends when zero data retention is read again and no answer comes", async ({ page }) => {
  const engine: { answer?: Promise<{ enabled: boolean }> } = {}
  const events: object[] = []
  await open(page, {}, { events, retention: () => engine.answer ?? { enabled: false } })
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  engine.answer = new Promise(() => {})
  events.push(RELOADED)
  await expect(view(page)).toHaveAttribute("data-native-view", "view", { timeout: 10_000 })
  await expect(bar(page)).toContainText(UNREAD)
  expect(await modes(page)).toEqual(["control", "view"])
})

test("after a read that failed, Take over in the bar gives control in the open pane too", async ({ page }) => {
  const engine = { fails: false }
  const events: object[] = []
  await open(page, {}, { events, retention: () => (engine.fails ? undefined : { enabled: false, web: false }) })
  await watch(page)
  engine.fails = true
  events.push(RELOADED)
  await expect(pane(page).getByRole("button", { name: "Take over" })).toHaveAttribute("title", UNREAD)
  engine.fails = false
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  await expect(pane(page)).not.toContainText(UNREAD)
})

test("a view that can type, kept while the pane was hidden, waits for the answer", async ({ page }) => {
  const engine: { answer?: Promise<{ enabled: boolean; web: boolean }> } = {}
  await open(page, {}, { retention: () => engine.answer ?? { enabled: false, web: false } })
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(view(page)).toHaveCount(0)
  const held = Promise.withResolvers<{ enabled: boolean; web: boolean }>()
  engine.answer = held.promise
  await page.locator('#review-panel [role="tab"]').filter({ hasText: "Cloud computer" }).click()
  await expect(pane(page)).toBeVisible()
  await page.waitForTimeout(500)
  await expect(view(page)).toHaveCount(0)
  held.resolve({ enabled: true, web: false })
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
})

test("a chat that began under zero data retention keeps its run to watch", async ({ page }) => {
  const metadata = { [CLOUD_ID]: { [ZDR_STICKY_METADATA]: true } }
  await open(page, { metadata }, { retention: () => ({ enabled: false, web: false }) })
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(BEGAN_UNDER_IT)
  expect(await calls(page, "takeover")).toEqual([])
})

test("a run already in control asks for a view that can type only once zero data retention is known", async ({
  page,
}) => {
  const engine = Promise.withResolvers<{ enabled: boolean; web: boolean }>()
  await open(page, { runs: [{ id: RUN, state: "takeover" }] }, { retention: () => engine.promise })
  await button(page, "Open control").click()
  await expect(pane(page)).toContainText("Connecting…")
  await page.waitForTimeout(500)
  expect(await modes(page)).toEqual([])
  engine.resolve({ enabled: true, web: false })
  await expect(view(page)).toHaveAttribute("data-native-view", "view")
  await expect(bar(page)).toContainText(ONLY_WATCH)
  expect(await modes(page)).toEqual(["view"])
})

test("a zero data retention that cannot be read counts as on, until it can", async ({ page }) => {
  const engine = { fails: true }
  await open(page, {}, { retention: () => (engine.fails ? undefined : { enabled: false, web: false }) })
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(UNREAD)
  expect(await calls(page, "takeover")).toEqual([])
  engine.fails = false
  await button(page, "Take over").click()
  await expect(view(page)).toHaveAttribute("data-native-view", "control")
  expect(await calls(page, "takeover")).toHaveLength(1)
})

test("the card in the Tasks pane keeps to zero data retention too", async ({ page }) => {
  const retention = { enabled: true, web: false }
  const events: object[] = []
  const layout = { open: true, floating: false, expanded: false }
  const storage = { "vector.backgroundTasks.pane.v2": JSON.stringify(layout) }
  await open(page, {}, { events, storage, retention: () => retention })
  const card = page.locator('[data-component="vxs-tasks-cloud"]')
  const windows = async () => (await calls(page, "window")).map((call) => call.mode)
  await card.getByRole("button", { name: "Take over" }).click()
  await expect(card).toContainText(ONLY_WATCH)
  expect(await calls(page, "takeover")).toEqual([])
  retention.enabled = false
  events.push(RELOADED)
  await expect(async () => {
    // The page hears of the change a moment later, and a press before that is refused.
    if ((await windows()).length === 0) await card.getByRole("button", { name: "Take over" }).click({ timeout: 1_000 })
    expect(await windows()).toEqual(["control"])
  }).toPass()
  await expect(card.getByRole("button", { name: "Open control" })).toBeVisible()
  retention.enabled = true
  events.push(RELOADED)
  await expect(card).toContainText(ONLY_WATCH)
  // The window that could type is closed, and its reason said.
  await expect.poll(() => calls(page, "end-control")).toEqual([{ kind: "end-control", id: RUN }])
  await expect(toast(page)).toContainText(ONLY_WATCH)
  await card.getByRole("button", { name: "Watch" }).click()
  await expect.poll(windows).toEqual(["control", "view"])
})

test("a window with control closes under zero data retention, also with a question in the bar's place", async ({
  page,
}) => {
  const retention = { enabled: false, web: false }
  const events: object[] = []
  const questions: object[] = []
  await open(page, {}, { on: false, events, questions: () => questions, retention: () => retention })
  const today = page.locator('[data-component="hosted-bar"]')
  await today.getByRole("button", { name: "Take over" }).click()
  await expect(today.getByRole("button", { name: "Open control" })).toBeVisible()
  const options = [{ label: "Docs", description: "" }]
  const question = { question: "Which site?", header: "Site", options }
  const asked = { id: "que_1", sessionID: CLOUD_ID, questions: [question] }
  questions.push(asked)
  events.push({ directory: projects[0]!.directory, payload: { type: "question.asked", properties: asked } })
  await expect(today).toHaveCount(0)
  expect(await calls(page, "end-control")).toEqual([])
  retention.enabled = true
  events.push(RELOADED)
  await expect.poll(() => calls(page, "end-control")).toEqual([{ kind: "end-control", id: RUN }])
  await expect(page.getByText(ONLY_WATCH)).toBeVisible()
})

test("with the redesign off, zero data retention leaves today's bar to watch too", async ({ page }) => {
  const today = page.locator('[data-component="hosted-bar"]')
  await open(page, {}, { on: false, retention: () => ({ enabled: true, web: false }) })
  await today.getByRole("button", { name: "Take over" }).click()
  await expect(today).toContainText(ONLY_WATCH)
  expect(await calls(page, "takeover")).toEqual([])
  expect(await calls(page, "window")).toEqual([])
})

test("with the redesign off, a run already in control opens to watch", async ({ page }) => {
  const today = page.locator('[data-component="hosted-bar"]')
  await open(
    page,
    { runs: [{ id: RUN, state: "takeover" }] },
    { on: false, retention: () => ({ enabled: true, web: false }) },
  )
  await expect(today).toContainText(ONLY_WATCH)
  await expect(today.getByRole("button", { name: "Open control" })).toHaveCount(0)
  await today.getByRole("button", { name: "Watch" }).click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: RUN, mode: "view" }])
  await expect(today.getByRole("button", { name: "Give back" })).toBeVisible()
})

const boxLinks = () => ({ [LINKS_KEY]: links([RUN], Date.now(), { server: BOX, session: BOX_CHAT.id }) })
const OFF = { enabled: false, web: false }
const OTHER_CHAT = "ses_packaging"

for (const shown of ["its own chat", "another server's chat"])
  test(`a run keeps to its own server's zero data retention, seen from ${shown}`, async ({ page }) => {
    await openBox(page, scenario({ linked: [] }), {
      at: shown === "its own chat" ? "box" : "here",
      storage: boxLinks(),
      box: () => ({ enabled: true, web: false }),
    })
    await button(page, "Take over").click()
    await expect(bar(page)).toContainText(ONLY_WATCH)
    expect(await calls(page, "takeover")).toEqual([])
  })

test("a run's chat on another server that could not be read is asked for until it can be", async ({ page }) => {
  const engine = { fails: true, asked: 0 }
  await openBox(page, scenario({ linked: [] }), {
    at: "here",
    storage: boxLinks(),
    box: () => OFF,
    chat: (route) => {
      engine.asked++
      return engine.fails ? route.abort() : undefined
    },
  })
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(UNREAD)
  // The first retry fails too, and nothing tells the page that the server is well again.
  await expect.poll(() => engine.asked, { timeout: 15_000 }).toBeGreaterThan(3)
  await expect(button(page, "Take over")).toHaveAttribute("title", UNREAD)
  engine.fails = false
  await expect(button(page, "Take over")).not.toHaveAttribute("title", UNREAD, { timeout: 10_000 })
  await button(page, "Take over").click()
  await expect.poll(() => calls(page, "takeover")).toHaveLength(1)
})

test("Take over waits for a run's chat that is still being read", async ({ page }) => {
  await openBox(page, scenario({ linked: [] }), {
    at: "here",
    storage: boxLinks(),
    box: () => OFF,
    chat: async (route) => {
      await new Promise((done) => setTimeout(done, 2_500))
      await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: BOX_CHAT })
    },
  })
  await button(page, "Take over").click()
  await expect.poll(() => calls(page, "takeover")).toHaveLength(1)
  await expect(bar(page)).not.toContainText(UNREAD)
})

test("a run whose chat is gone from its server can be watched, and nothing keeps asking", async ({ page }) => {
  const engine = { asked: 0 }
  await openBox(page, scenario({ linked: [] }), {
    at: "here",
    storage: boxLinks(),
    box: () => OFF,
    chat: (route) => {
      engine.asked++
      const json = { _tag: "SessionNotFoundError", sessionID: BOX_CHAT.id, message: "Session not found" }
      return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, json })
    },
  })
  await expect(button(page, "Take over")).toHaveAttribute("title", UNREAD, { timeout: 10_000 })
  const asked = engine.asked
  await page.waitForTimeout(7_000)
  expect(engine.asked).toBe(asked)
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(UNREAD)
  expect(await calls(page, "takeover")).toEqual([])
})

test("a chat that turns up after its server did not have it counts like any other", async ({ page }) => {
  const engine = { fails: false, reads: 0 }
  const events: object[] = []
  const say = (type: string, properties: object) =>
    events.push({ directory: BOX_CHAT.directory, payload: { type, properties } })
  await openBox(page, scenario({ linked: [] }), {
    at: "here",
    events,
    storage: boxLinks(),
    box: () => {
      engine.reads++
      return engine.fails ? undefined : OFF
    },
    chat: (route) => route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, json: {} }),
  })
  await expect(button(page, "Take over")).toHaveAttribute("title", UNREAD, { timeout: 10_000 })
  say("session.updated", { info: BOX_CHAT })
  await expect(button(page, "Take over")).not.toHaveAttribute("title", UNREAD)
  // Then one read fails, which is asked again as ever.
  engine.fails = true
  const failed = page.waitForEvent("requestfailed", (request) => request.url().startsWith(`${BOX}/zdr`))
  say("server.instance.disposed", {})
  await failed
  await page.waitForTimeout(1_000)
  engine.fails = false
  const reads = engine.reads
  await expect.poll(() => engine.reads, { timeout: 8_000 }).toBeGreaterThan(reads)
  await page.waitForTimeout(3_000)
  await expect(button(page, "Take over")).not.toHaveAttribute("title", UNREAD)
})

test("a run of a server that was taken out of the app is refused at once", async ({ page }) => {
  const storage = { [LINKS_KEY]: links([RUN], Date.now(), { server: "http://127.0.0.1:4988", session: "ses_gone" }) }
  await open(page, { linked: [] }, { storage, retention: () => OFF })
  await button(page, "Take over").click()
  await expect(bar(page)).toContainText(UNREAD, { timeout: 2_000 })
  expect(await calls(page, "takeover")).toEqual([])
})

test("after a reload of the page, a window that can type still closes under zero data retention", async ({ page }) => {
  const retention = { ...OFF }
  const events: object[] = []
  await open(page, { runs: [{ id: RUN, state: "takeover" }] }, { on: false, events, retention: () => retention })
  const today = page.locator('[data-component="hosted-bar"]')
  await today.getByRole("button", { name: "Open control" }).click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: RUN, mode: "control" }])
  await page.reload()
  await expect(today.getByRole("button", { name: "Open control" })).toBeVisible()
  // The desktop's window is still there, as the fake's was before the reload.
  await cloud(page, (fake, run) => void fake.driving.push(run), RUN)
  retention.enabled = true
  events.push(RELOADED)
  await expect.poll(() => calls(page, "end-control")).toEqual([{ kind: "end-control", id: RUN }])
  await expect(page.getByText(ONLY_WATCH).first()).toBeVisible()
})

test("a run without a known chat keeps to the one its window was opened from", async ({ page }) => {
  const retention = { ...OFF }
  const events: object[] = []
  const metadata = { [OTHER_CHAT]: { [ZDR_STICKY_METADATA]: true } }
  await open(page, { linked: [], metadata }, { on: false, events, retention: () => retention })
  const today = page.locator('[data-component="hosted-bar"]')
  await today.getByRole("button", { name: "Take over" }).click()
  await expect.poll(() => calls(page, "window")).toEqual([{ kind: "window", id: RUN, mode: "control" }])
  // Another chat, which began under zero data retention.
  await page.evaluate((id) => {
    history.pushState({}, "", location.pathname.replace(/[^/]+$/, id))
    dispatchEvent(new PopStateEvent("popstate"))
  }, OTHER_CHAT)
  await expect(today).toContainText(BEGAN_UNDER_IT)
  await page.waitForTimeout(1_000)
  expect(await calls(page, "end-control")).toEqual([])
  // From there its own chat still counts.
  retention.enabled = true
  events.push(RELOADED)
  await expect.poll(() => calls(page, "end-control")).toEqual([{ kind: "end-control", id: RUN }])
})
