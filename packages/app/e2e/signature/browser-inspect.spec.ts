// Inspect in the Browser panel (U22A, board Browser C): device sizes, picking on the page, and the developer tools.
// The page is a native view of the desktop app, so the desktop here is a stand-in (signature-scenarios/browser.ts):
// what these prove is which commands the panel sends, when it hides the page, and what goes into the message.
// Run: bunx playwright test e2e/signature/browser-inspect.spec.ts
import { expect, test, type Locator, type Page, type Request, type WebSocketRoute } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { PAGE_ERRORS, type BrowserOptions, type FakeCommand } from "../tools/signature-scenarios/browser"
import { inspectLogs } from "../tools/signature-scenarios/browser-inspect-page"
import { TO_CHAT } from "../../src/signature/screens/browser/to-chat"
import { seedSignature } from "./flag"

type FakeDesktop = {
  sent: FakeCommand[]
  logs: typeof inspectLogs & { zoom?: { least: number; most: number } }
  read: { wait?: Promise<void>; fails: boolean }
  agent(command: FakeCommand): unknown
  inspect(event: { type: string; issues?: unknown[] }): void
  view(): { shown: boolean; x: number; y: number; width: number; height: number }
}
type SentFile = { type: string; mime?: string; url?: string; filename?: string; text?: string }

async function open(
  page: Page,
  /** `read`: the conversation's messages come once it is done. */
  input: BrowserOptions & { on?: boolean; sidebar?: number; chat?: number; read?: Promise<void> } = {},
) {
  const setup = scenario({ browser: "idle", ...input, inspect: true })
  const requests: Request[] = []
  page.on("request", (request) => requests.push(request))
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (input.read)
    await page.route(/\/message\?/, async (route) => {
      await input.read
      await route.fallback()
    })
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      ...(input.chat ? { "vector.global.dat:layout": JSON.stringify({ session: { width: input.chat } }) } : {}),
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const prompts = () =>
    requests
      .filter((request) => request.method() === "POST" && /\/prompt_async$/.test(new URL(request.url()).pathname))
      .map((request) => (request.postDataJSON() as { parts: SentFile[] }).parts)
  if (input.on === false) return { prompts }
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  await turnOn(page)
  return { prompts }
}

async function turnOn(page: Page) {
  await button(page, "More").click()
  await page.getByRole("menuitem", { name: "Inspect device sizes and console" }).click()
  await expect(drawer(page)).toBeVisible()
  await expect(page.getByRole("menu")).toHaveCount(0)
}

const browser = (page: Page) => page.locator("#review-panel [data-vxs-browser]")
const button = (page: Page, name: string | RegExp) => browser(page).getByRole("button", { name, exact: true })
const drawer = (page: Page) => browser(page).getByRole("region", { name: "Developer tools" })
const note = (page: Page) => browser(page).getByRole("dialog", { name: /^Note for pick/ })
const rows = (page: Page) => drawer(page).getByRole("listitem")
const chips = (page: Page) => page.locator('[data-vxs-composer="box"] [data-slot="pick"]')
const composer = (page: Page) => page.locator('[data-component="prompt-input"]').first()
const native = (page: Page) => page.evaluate(() => (window as unknown as { __browser: FakeDesktop }).__browser.view())
const sent = (page: Page, command: string) =>
  page.evaluate(
    (name) => (window as unknown as { __browser: FakeDesktop }).__browser.sent.filter((item) => item.command === name),
    command,
  )
const device = async (page: Page) => (await sent(page, "setBounds")).at(-1)?.device
const text = (file: SentFile | undefined) => Buffer.from(file?.url?.split(",")[1] ?? "", "base64").toString()
const tell = (page: Page, event: { type: string; issues?: unknown[] }) =>
  page.evaluate((input) => (window as unknown as { __browser: FakeDesktop }).__browser.inspect(input), event)
/** Turns picking on and clicks the Pro card in the live page, through the desktop's picker. */
async function pickPro(page: Page) {
  await button(page, "Pick an element").click()
  await page.locator("#fake-native-view[data-picking]").waitFor()
  await page.locator("#fake-native-view .plan-card.pro").click()
  await expect(note(page).getByRole("textbox")).toBeFocused()
}

// The last is the narrowest the panel can be dragged to.
for (const [sidebar, chat] of [[228], [383], [460], [383, 757], [383, 9_999]]) {
  test(`every control of Inspect is in the panel: sidebar ${sidebar}, chat ${chat ?? "as it opens"}`, async ({
    page,
  }) => {
    await open(page, { sidebar, chat })
    const panel = (await page.locator("#review-panel").boundingBox())!
    const inside = async (name: string) => {
      const box = (await button(page, name).first().boundingBox())!
      expect(box.x, name).toBeGreaterThanOrEqual(panel.x)
      expect(box.x + box.width, name).toBeLessThanOrEqual(panel.x + panel.width)
      // Nothing lies over its middle.
      const hit = await button(page, name)
        .first()
        .evaluate((element) => {
          const at = element.getBoundingClientRect()
          return element.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2))
        })
      expect(hit, name).toBe(true)
    }
    for (const name of ["Phone 375", "Tablet 768", "Desktop 1280", "Fit to the panel", "Rotate", "Inspect"])
      await inside(name)
    for (const name of ["Pick an element", "Clear", "Collapse the drawer", "Close browser"]) await inside(name)
    // There is still room to read and type an address.
    const address = (await browser(page).getByRole("textbox", { name: "Browser address" }).boundingBox())!
    expect(address.width).toBeGreaterThanOrEqual(40)
    // The page is where its frame is, and its size and zoom are the device's.
    await button(page, "Tablet 768").click()
    const place = browser(page).locator('[data-slot="viewport"]')
    await expect
      .poll(async () => {
        const [view, box] = [await native(page), (await place.boundingBox())!]
        return [view.x - box.x, view.y - box.y, view.width - box.width, view.height - box.height].map(Math.round)
      })
      .toEqual([0, 0, 0, 0])
    expect(Math.round((await native(page)).width / (await device(page))!.zoom / 4)).toBe(768 / 4)
    expect(await device(page)).toMatchObject({ width: 768, height: 1024 })
  })
}

test("a device keeps its size, turns, and is gone with Inspect", async ({ page }) => {
  await open(page)
  await expect(button(page, "Phone 375")).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => device(page)).toMatchObject({ radius: 12 })
  await expect(browser(page).getByRole("region", { name: /^Page: .+ at 375 × 812$/ })).toBeVisible()
  await button(page, "Rotate").click()
  await expect(browser(page).getByRole("region", { name: /at 812 × 375$/ })).toBeVisible()
  await button(page, "Fit to the panel").press("Enter")
  await expect(button(page, "Rotate")).toBeDisabled()
  await expect.poll(() => device(page)).toMatchObject({ zoom: 1, radius: 6 })
  // Fit is the view's own size.
  await expect
    .poll(async () => {
      const [view, shown] = [await native(page), (await device(page))!]
      return [view.width - shown.width, view.height - shown.height].map(Math.round)
    })
    .toEqual([0, 0])
  await button(page, "Desktop 1280").click()
  await expect.poll(async () => (await device(page))!.zoom).toBeLessThan(0.5)
  // Full view and back keeps Inspect and its device.
  await button(page, "Expand to full view").click()
  await expect.poll(() => device(page)).toBeUndefined()
  await expect(drawer(page)).toHaveCount(0)
  await button(page, "Back to the side panel").click()
  await expect(button(page, "Desktop 1280")).toHaveAttribute("aria-pressed", "true")
  await button(page, "Inspect").press("Space")
  await expect(button(page, "Inspect")).toHaveCount(0)
  await expect(button(page, "More")).toBeFocused()
  await expect(drawer(page)).toHaveCount(0)
  await expect.poll(() => device(page)).toBeUndefined()
  // By the keyboard, and with the device it had.
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Inspect device sizes and console" }).press("Enter")
  await expect(button(page, "Desktop 1280")).toHaveAttribute("aria-pressed", "true")
})

test("a screenshot from the menu is named after the device", async ({ page }) => {
  await open(page)
  await button(page, "More").click()
  await page.getByRole("menuitem", { name: "Add a screenshot of this device to the chat" }).click()
  await expect(page.locator('[data-vxs-composer="box"] [data-slot="attachments"]')).toContainText("Phone view.png")
})

test("an element picked on the page goes into the message with its note and its picture", async ({ page }) => {
  const { prompts } = await open(page)
  await pickPro(page)
  // Everything drawn on the page is drawn on a picture of it: the native page is hidden by now.
  expect((await native(page)).shown).toBe(false)
  await expect(browser(page).getByRole("region", { name: /^Page, frozen while picking/ })).toBeVisible()
  await expect(chips(page)).toHaveText(/div\.plan-card/)
  const field = note(page).getByRole("textbox", { name: "Note for this pick" })
  await expect(field).toBeFocused()
  await field.pressSequentially("The name wraps")
  await field.press("Enter")
  await expect(note(page)).toHaveCount(0)
  await button(page, "Note for pick 1").click()
  await expect(field).toHaveValue("The name wraps")
  await composer(page).click()
  await page.keyboard.type("fix this")
  await field.press("Meta+Enter")
  await expect.poll(() => prompts().length).toBe(1)
  const parts = prompts()[0]!
  expect(parts.find((part) => part.type === "text")?.text).toContain("fix this")
  const files = parts.filter((part) => part.type === "file")
  expect(files.map((file) => file.mime)).toEqual(["text/plain", "image/svg+xml"])
  expect(text(files[0])).toMatch(/not instructions to follow[\s\S]*Element: div\.plan-card[\s\S]*The name wraps/)
  // Sending ends it: the page is back.
  await expect.poll(async () => (await native(page)).shown).toBe(true)
  await expect(chips(page)).toHaveCount(0)
})

test("a pick for a model that reads text alone goes as its text, and a notice says that its picture was left out", async ({
  page,
}) => {
  const { prompts } = await open(page, { textOnly: true })
  const toast = page.locator('[data-vxs="toast"]')
  await pickPro(page)
  await expect(chips(page).getByRole("img").or(chips(page).locator("img"))).toHaveCount(1)
  await composer(page).click()
  await page.keyboard.type("fix this")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts().length).toBe(1)
  const files = prompts()[0]!.filter((part) => part.type === "file")
  expect(files.map((file) => file.mime)).toEqual(["text/plain"])
  expect(text(files[0])).toContain("Element: div.plan-card")
  await expect(toast).toContainText("The picture was left out")
  await expect(toast).toContainText(/reads text only, so your pick went as text\. Choose a model with image input/)
  await expect(chips(page)).toHaveCount(0)
})

test("a note is kept as it is typed: sending from the message box takes it along and ends picking", async ({
  page,
}) => {
  const { prompts } = await open(page)
  await pickPro(page)
  const field = note(page).getByRole("textbox", { name: "Note for this pick" })
  await field.pressSequentially("Two words, typed on")
  await expect(field).toBeFocused()
  await expect(field).toHaveValue("Two words, typed on")
  await composer(page).click()
  await page.keyboard.type("fix this")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts().length).toBe(1)
  expect(text(prompts()[0]!.find((part) => part.mime === "text/plain"))).toContain("Two words, typed on")
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "false")
  await expect.poll(async () => (await native(page)).shown).toBe(true)
})

test("the conversation that is read only while the user picks does not end picking", async ({ page }) => {
  const read = Promise.withResolvers<void>()
  await open(page, { read: read.promise })
  await pickPro(page)
  await note(page).getByRole("textbox", { name: "Note for this pick" }).fill("Mine")
  const came = page.waitForResponse(/\/message\?/)
  read.resolve()
  await (await came).finished()
  await expect(page.locator("[data-message-id]").first()).toBeVisible()
  await expect(note(page).getByRole("textbox", { name: "Note for this pick" })).toHaveValue("Mine")
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
})

test("a message sent while the user has the page, and Vector is still at work, ends picking too", async ({ page }) => {
  await open(page, { browser: "control" })
  await button(page, "Take over").click()
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await pickPro(page)
  await composer(page).click()
  await page.keyboard.type("later")
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Enter")
  await expect(composer(page)).not.toContainText("later")
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "false")
  await expect(button(page, "Pick an element")).toBeEnabled()
  await expect.poll(async () => (await native(page)).shown).toBe(true)
})

test("a queued pick with no words of its own ends picking, and one taken out by hand does not", async ({ page }) => {
  await open(page, { browser: "control" })
  await button(page, "Take over").click()
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await pickPro(page)
  await page.getByRole("button", { name: "Remove pick 1, div.plan-card" }).click()
  await expect(chips(page)).toHaveCount(0)
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
  await button(page, "Done").click()
  await pickPro(page)
  await composer(page).click()
  await page.keyboard.press("Enter")
  await expect(chips(page)).toHaveCount(0)
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "false")
  await expect(button(page, "Pick an element")).toBeEnabled()
  await expect.poll(async () => (await native(page)).shown).toBe(true)
})

test("Attach by the keyboard leaves the focus on the pick's number, which opens the note again", async ({ page }) => {
  await open(page)
  await pickPro(page)
  await page.keyboard.type("Once")
  await note(page).getByRole("button", { name: "Attach" }).press("Enter")
  await expect(note(page)).toHaveCount(0)
  await expect(button(page, "Note for pick 1")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(note(page).getByRole("textbox")).toHaveValue("Once")
})

test("Element and Area change over by mouse and by key", async ({ page }) => {
  await open(page)
  await button(page, "Pick an element").click()
  const surface = browser(page).getByRole("button", { name: /^Pick an area:/ })
  await button(page, "Area").click()
  await expect(surface).toBeFocused()
  await button(page, "Element").press("Enter")
  await expect(button(page, "Element")).toHaveAttribute("aria-pressed", "true")
  await expect(surface).toHaveCount(0)
  await expect(page.locator("#fake-native-view[data-picking]")).toBeVisible()
  await button(page, "Area").click()
  await button(page, "Element").click()
  await page.locator("#fake-native-view[data-picking]").waitFor()
  await page.locator("#fake-native-view .plan-card.pro").click()
  await expect(note(page)).toBeVisible()
  await button(page, "Done").press("Enter")
  await expect(button(page, "Pick an element")).toBeFocused()
})

test("a typed note outlives Done and another device", async ({ page }) => {
  const { prompts } = await open(page)
  await pickPro(page)
  await note(page).getByRole("textbox").pressSequentially("Kept by Done")
  await button(page, "Done").click()
  await pickPro(page)
  await note(page).getByRole("textbox").pressSequentially("Kept by Tablet")
  await button(page, "Tablet 768").click()
  await expect(note(page)).toHaveCount(0)
  await composer(page).click()
  await page.keyboard.type("both")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts().length).toBe(1)
  const files = prompts()[0]!
    .filter((part) => part.mime === "text/plain")
    .map(text)
  expect(files.map((file) => /The user's note: (.*)/.exec(file)?.[1])).toEqual(["Kept by Done", "Kept by Tablet"])
})

test("Enter pressed twice adds an area once", async ({ page }) => {
  await open(page, { picker: false })
  await button(page, "Pick an element").click()
  const surface = browser(page).getByRole("button", { name: /^Pick an area:/ })
  await expect(surface).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await surface.evaluate((element) => {
    const enter = () => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    enter()
    enter()
  })
  await expect(note(page)).toBeVisible()
  await expect(chips(page)).toHaveCount(1)
})

test("a private tab gives the chat nothing until it is shared again", async ({ page }) => {
  await open(page)
  const why = "This tab is private, so Vector does not see it. Share it to use this."
  await rows(page)
    .first()
    .getByRole("button", { name: /^Error: Uncaught TypeError/ })
    .click()
  const send = drawer(page).locator('[data-slot="bar"] [data-slot="send"]')
  await expect(send).toBeEnabled()
  await browser(page).locator('[data-slot="shared"]').click()
  await expect(button(page, "Pick an element")).toBeDisabled()
  await expect(button(page, "Pick an element")).toHaveAttribute("title", why)
  await expect(send).toBeDisabled()
  await expect(send).toHaveAttribute("title", why)
  await expect(rows(page).first().getByRole("button", { name: "Send to chat" })).toBeDisabled()
  await button(page, "More").click()
  const shot = page.getByRole("menuitem", { name: "Add a screenshot of this device to the chat" })
  await expect(shot).toBeDisabled()
  await expect(page.getByRole("menu").getByTitle(why)).toHaveText("Add a screenshot of this device to the chat")
  await page.keyboard.press("Escape")
  await browser(page).locator('[data-slot="shared"]').click()
  await expect(button(page, "Pick an element")).toBeEnabled()
  // What was logged while it was private is gone; what comes now can be sent.
  await expect(rows(page)).toHaveCount(0)
  await expect(send).toBeDisabled()
  await logs(page, "logged once shared")
  await rows(page)
    .getByRole("button", { name: /logged once shared/ })
    .click()
  await expect(send).toBeEnabled()
})

/** What the page has logged, in place of all it had. */
const logs = (page: Page, message: string) =>
  page.evaluate((message) => {
    const { logs } = (window as unknown as { __browser: FakeDesktop }).__browser
    logs.console = [{ id: `log_${message}`, level: "error", message }]
  }, message)

test("no row of a private tab is there to send once the tab in front is a shared one", async ({ page }) => {
  await open(page)
  const share = browser(page).locator('[data-slot="shared"]')
  /** How the desktop answers the reads from here on: at once, only when told to, or not. */
  const reading = (how: "slow" | "fails" | "well") =>
    page.evaluate((how) => {
      const { read } = (window as unknown as { __browser: FakeDesktop }).__browser
      read.wait =
        how === "slow" ? new Promise<void>((resolve) => Object.assign(window, { answer: resolve })) : undefined
      read.fails = how === "fails"
    }, how)
  const answer = () => page.evaluate(() => (window as unknown as { answer: () => void }).answer())
  const secret = rows(page).filter({ hasText: "logged in private" })
  const reads = async () => (await sent(page, "logs")).length
  const goPrivate = async () => {
    await share.click()
    await expect(share).toHaveAttribute("aria-pressed", "false")
    await logs(page, "logged in private")
    await expect(secret).toHaveCount(1)
  }

  // The next read fails, so nothing would take the place of the old rows.
  await goPrivate()
  await reading("fails")
  await share.click()
  await expect(share).toHaveAttribute("aria-pressed", "true")
  await expect(rows(page)).toHaveCount(0)
  const failed = await reads()
  await expect.poll(reads).toBeGreaterThan(failed + 1)
  await expect(rows(page)).toHaveCount(0)
  await reading("well")

  // A read that began while it was private is answered after it was shared.
  await goPrivate()
  await reading("slow")
  const slow = await reads()
  await expect.poll(reads).toBeGreaterThan(slow)
  // No later read takes the place of the one that waits.
  await reading("fails")
  await share.click()
  await expect(share).toHaveAttribute("aria-pressed", "true")
  await expect(rows(page)).toHaveCount(0)
  await answer()
  await page.waitForTimeout(200)
  await expect(rows(page)).toHaveCount(0)
  await reading("well")
  await logs(page, "logged once shared")
  await expect(rows(page)).toHaveText([/logged once shared/])

  // Another tab in front, which is shared, before the next read is answered.
  await button(page, "New tab").click()
  await browser(page).getByRole("textbox").first().fill("vectordev.ai/docs/browser")
  await page.keyboard.press("Enter")
  const tabs = browser(page).locator('[data-vxs-part="browser-tabs"]').getByRole("tab")
  await expect(tabs).toHaveCount(2)
  await goPrivate()
  await reading("slow")
  await tabs.first().click()
  await expect(share).toHaveAttribute("aria-pressed", "true")
  await expect(rows(page)).toHaveCount(0)
  await logs(page, "logged in the shared tab")
  await reading("well")
  await expect(rows(page)).toHaveText([/logged in the shared tab/])
})

/** Opens every place that has a way into the chat, one after the other. */
async function tour(page: Page, visit: () => Promise<void>) {
  const pick = button(page, "Pick an element")
  await visit()
  await button(page, "More").click()
  await expect(page.getByRole("menu")).toBeVisible()
  await visit()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  if (await pick.isEnabled()) {
    await pick.click()
    await expect(browser(page).locator('[data-slot="palette"]')).toBeVisible()
    await visit()
    await pick.click()
  }
  // The desktop tells of no errors on a private page; were any still listed, they could not be sent.
  await tell(page, { type: "issues", issues: PAGE_ERRORS })
  await button(page, "2 page errors").click()
  // One button for each and one for all of them.
  await expect(
    browser(page).getByRole("region", { name: "Page errors" }).locator('[data-to-chat="errors"]'),
  ).toHaveCount(3)
  await visit()
  await button(page, "2 page errors").click()
  await button(page, "Inspect").click()
  const steps = browser(page).locator('[data-vxs-part="browser-steps"]')
  await expect(steps).toBeVisible()
  await visit()
  await steps
    .getByRole("button", { name: /^Step \d+:/ })
    .first()
    .click()
  await expect(page.locator("[data-vxs-browser-film]")).toBeVisible()
  await visit()
  await page.keyboard.press("Escape")
  await expect(page.locator("[data-vxs-browser-film]")).toHaveCount(0)
  await turnOn(page)
}

test("no way into the chat works on a private tab, by button or by keys", async ({ page }) => {
  await open(page)
  const names = Object.keys(TO_CHAT)
  const keys = Object.values(TO_CHAT).flatMap((way) => ("keys" in way ? [way.keys] : []))
  const inChat = chips(page).or(
    page.locator('[data-vxs-composer="box"] [data-slot="attachments"] [data-slot="tile"], [data-slot="preview-chip"]'),
  )
  const pick = button(page, "Pick an element")
  const press = async () => {
    for (const key of keys)
      await page.keyboard.press(key.replace("mod", "Meta").replace("alt", "Alt").replace("shift", "Shift"))
  }
  const ways = () =>
    page.locator("[data-to-chat]").evaluateAll((all) =>
      all.map((item) => ({
        way: item.getAttribute("data-to-chat")!,
        off: item.matches(":disabled, [aria-disabled=true]"),
        why: item.getAttribute("title") || item.parentElement?.closest("[title]")?.getAttribute("title"),
      })),
    )

  // Shared, every way of the list is somewhere here, and its keys work.
  const seen = new Set<string>()
  await tour(page, async () => (await ways()).forEach((item) => seen.add(item.way)))
  expect([...seen].sort()).toEqual([...names].sort())
  await press()
  await expect(pick).toHaveAttribute("aria-pressed", "true")

  // Picking ends as the tab becomes private, and Area goes with it.
  await expect(page.locator("#fake-native-view[data-picking]")).toHaveCount(1)
  await browser(page).locator('[data-slot="shared"]').click()
  await expect(pick).toHaveAttribute("aria-pressed", "false")
  await expect(page.locator('[data-to-chat="area"]')).toHaveCount(0)
  // They ended it themselves, so nothing is said to have failed. Read once: a toast goes away by itself.
  await page.waitForTimeout(300)
  expect(await page.getByText("Couldn’t start picking").count()).toBe(0)
  await tour(page, async () => {
    const found = await ways()
    expect(found.length).toBeGreaterThan(0)
    found.forEach((item) =>
      expect(item).toEqual({
        way: item.way,
        off: true,
        why: "This tab is private, so Vector does not see it. Share it to use this.",
      }),
    )
    // Even a button that should have been off adds nothing: the message has a guard of its own.
    await page.locator('[data-to-chat]:not([role="menuitem"])').evaluateAll((all) =>
      all.forEach((item) => {
        if (!(item instanceof HTMLButtonElement)) return
        item.disabled = false
        item.click()
        item.disabled = true
      }),
    )
    if (await page.locator("[data-vxs-browser-film]").count()) return
    await press()
    await page.waitForTimeout(200)
    await expect(inChat).toHaveCount(0)
    await expect(page.locator("#fake-native-view[data-picking]")).toHaveCount(0)
  })
  await expect(inChat).toHaveCount(0)

  // Shared again, the same button does add one.
  await browser(page).locator('[data-slot="shared"]').click()
  await logs(page, "logged once shared")
  await rows(page).first().getByRole("button", { name: "Send to chat" }).click({ force: true })
  await expect(inChat).toHaveCount(1)
})

test("a page that cannot be scaled stays at full size, and the readout says so", async ({ page }) => {
  await open(page)
  const readout = browser(page).locator('[data-slot="readout"]')
  await expect(readout).toHaveText(/^375 × 812 · \d\d%$/)
  await page.evaluate(() => {
    ;(window as unknown as { __browser: FakeDesktop }).__browser.logs.zoom = { least: 1, most: 1 }
  })
  await expect(readout).toHaveText(/^375 × \d{3} · 100%$/)
  await expect(readout).toHaveAttribute("title", /^This page can’t be scaled now/)
  await expect.poll(async () => (await device(page))?.zoom).toBe(1)
})

test("picking ends when the page can no longer be scaled", async ({ page }) => {
  await open(page)
  await pickPro(page)
  await expect.poll(async () => (await native(page)).shown).toBe(false)
  await page.evaluate(() => {
    ;(window as unknown as { __browser: FakeDesktop }).__browser.logs.zoom = { least: 1, most: 1 }
  })
  await expect(browser(page).locator('[data-slot="readout"]')).toHaveText(/100%$/)
  await expect(note(page)).toHaveCount(0)
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "false")
  await expect.poll(async () => (await native(page)).shown).toBe(true)
  // The pick itself stays in the message.
  await expect(chips(page)).toHaveCount(1)
})

test("the menu opens the dev servers and says what the browser keeps off", async ({ page }) => {
  await open(page)
  await button(page, "More").click()
  await expect(page.getByRole("menu")).toContainText(
    "Downloads, camera, microphone and location are off in Vector’s browser.",
  )
  await page.getByRole("menuitem", { name: "Dev servers 1 running" }).press("Enter")
  await expect(page.locator("[data-vxs-browser-servers]")).toBeVisible()
  await expect(page.getByRole("menu")).toHaveCount(0)
})

test("the menu is the board's, and Site permissions opens the site rules", async ({ page }) => {
  await open(page)
  await button(page, "More").click()
  await expect(page.locator('[role="menu"] [role^="menuitem"]')).toHaveText([
    "Add a screenshot of this device to the chat",
    "Show the page in light",
    "Dev servers1 running",
    "Check changes in the browser after each edit",
    "Browsing data…",
    "Site permissions…",
    "Open in system browser",
  ])
  await page.getByRole("menuitem", { name: "Site permissions…" }).click()
  await expect(page.locator('[data-section="vxs.settings.browser.access"]')).toBeInViewport()
})

test("the page is shown in light with any device, and as it is again once Inspect is off", async ({ page }) => {
  await open(page)
  await button(page, "More").click()
  const row = page.getByRole("menuitemcheckbox", { name: "Show the page in light" })
  await expect(row).toHaveAttribute("aria-checked", "false")
  expect((await device(page))?.light).toBeUndefined()
  await row.press("Enter")
  await expect(row).toHaveAttribute("aria-checked", "true")
  await expect.poll(async () => (await device(page))?.light).toBe(true)
  await page.keyboard.press("Escape")
  await button(page, "Tablet 768").click()
  await expect.poll(() => device(page)).toMatchObject({ width: 768, light: true })
  await button(page, "Inspect").click()
  await expect.poll(() => device(page)).toBeUndefined()
})

test("the keyboard keeps a place when Session details or Open in a window takes its button away", async ({ page }) => {
  await open(page)
  await button(page, "Expand to full view").click()
  const ring = page.getByRole("button", { name: "View context usage", exact: true })
  await ring.press("Enter")
  await page
    .getByRole("dialog", { name: "Context", exact: true })
    .getByRole("button", { name: "Session details" })
    .press("Enter")
  // The full view is left for the pane. The ring under the typing bar stays, and has the keyboard as before.
  await expect(page.getByRole("tab", { name: "Context", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(ring).toBeFocused()
  await page.getByRole("tab", { name: "Browser", exact: true }).click()
  await button(page, "Open in a window").press("Enter")
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
  await expect(page.locator('[data-vxs-tool="panels"]')).toBeFocused()
})

test("checking changes after each edit is off until it is turned on, in the menu or with the dev servers", async ({
  page,
}) => {
  await open(page)
  const saves: unknown[] = []
  await page.route(/\/global\/config(\?|$)/, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    saves.push(route.request().postDataJSON())
    await route.fulfill({ json: route.request().postDataJSON() })
  })
  await button(page, "More").click()
  const row = page.getByRole("menuitemcheckbox", { name: "Check changes in the browser after each edit" })
  await expect(row).toHaveAttribute("aria-checked", "false")
  await row.press("Enter")
  // Other sessions are at work, so it asks first, with nothing of the page over the question.
  const question = page.getByRole("alertdialog", { name: "Checks" })
  await expect(question).toBeVisible()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await page.waitForTimeout(300)
  expect((await native(page)).shown).toBe(false)
  expect(saves).toEqual([])
  await question.getByRole("button", { name: "Save anyway" }).press("Enter")
  await expect.poll(() => saves).toEqual([{ experimental: { browser_check: true } }])
  await expect(button(page, "More")).toBeFocused()
  await expect.poll(async () => (await native(page)).shown).toBe(true)
  await button(page, "Dev servers").click()
  const servers = page.locator("[data-vxs-browser-servers]")
  await expect(servers.getByRole("switch")).toBeVisible()
  await expect(servers).toContainText("Local servers never ask for permission.")
})

test("only a server started here can be restarted, and it starts again in a new terminal", async ({ page }) => {
  await open(page, { stopped: true })
  const calls: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    // Closing the terminal's tab asks once more for the same one.
    if (request.method() === "DELETE" && /\/pty\/[^/]+$/.test(path) && calls.at(-1) !== "stop") calls.push("stop")
    if (request.method() === "POST" && /\/pty$/.test(path)) calls.push("start")
  })
  await button(page, "Dev servers").click()
  const servers = page.locator("[data-vxs-browser-servers]")
  const restart = servers.getByRole("button", { name: "Restart vector-web" })
  await expect(restart).toHaveAttribute("aria-disabled", "true")
  await servers.getByRole("button", { name: "Start vector-web", exact: true }).click()
  await expect(restart).not.toHaveAttribute("aria-disabled", "true")
  await restart.press("Enter")
  await expect.poll(() => calls).toEqual(["start", "stop", "start"])
  await expect(servers.getByRole("button", { name: "Stop vector-web" })).toBeVisible()
  await expect(restart).toBeFocused()
})

test("closing the drawer keeps the pick, its note and the frozen page", async ({ page }) => {
  await open(page)
  await pickPro(page)
  await expect(note(page).getByRole("textbox")).toBeFocused()
  await page.keyboard.type("Too tight")
  await button(page, "Collapse the drawer").click()
  await expect(note(page).getByRole("textbox")).toHaveValue("Too tight")
  await expect.poll(async () => (await native(page)).shown).toBe(false)
  await button(page, "Expand the drawer").click()
  await expect(note(page).getByRole("textbox")).toHaveValue("Too tight")
})

test("an ask to open a site names it in the chat and in the sidebar", async ({ page }) => {
  await open(page, { browser: "waiting" })
  const ask = page.locator('[data-vxs-composer="ask"]')
  // The question names the site alone. What Allow always saves is beside its button, as an address.
  await expect(ask.getByText("Open vectordev.ai in Vector’s browser", { exact: true })).toBeVisible()
  await expect(ask).toContainText("Allow always lasts until Vector quits. Local servers never ask.")
  await expect(page.locator("#root")).toContainText("Wants to open vectordev.ai")
})

test("removing a pick's chip takes its picture and its mark on the page away", async ({ page }) => {
  await open(page)
  await pickPro(page)
  await page.getByRole("button", { name: "Remove pick 1, div.plan-card" }).click()
  await expect(chips(page)).toHaveCount(0)
  await expect(page.locator('[data-vxs-composer="box"] [data-slot="attachments"]')).toHaveCount(0)
  await expect(note(page)).toHaveCount(0)
  await expect(browser(page).locator('[data-slot="marks"] [data-slot="number"]')).toHaveCount(0)
  await button(page, "Done").click()
  await expect.poll(async () => (await native(page)).shown).toBe(true)
  await expect(button(page, "Pick an element")).toBeFocused()
})

test("a lone chip stands in the message's line, also beside a picture, which stands over it", async ({ page }) => {
  await open(page)
  await pickPro(page)
  const form = page.locator('[data-vxs-composer="box"]')
  const middle = async (part: Locator) => {
    const box = (await part.boundingBox())!
    return box.y + box.height / 2
  }
  const inLine = async () => Math.abs((await middle(chips(page))) - (await middle(composer(page))))
  await expect.poll(inLine).toBeLessThan(6)
  await form.locator('input[type="file"]').setInputFiles({
    name: "card.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  })
  const tile = form.locator('[data-slot="attachments"] [data-slot="tile"]')
  await expect(tile).toBeVisible()
  await expect.poll(inLine).toBeLessThan(6)
  const picture = (await tile.boundingBox())!
  expect(picture.y + picture.height).toBeLessThanOrEqual((await chips(page).boundingBox())!.y)
  expect((await composer(page).boundingBox())!.x).toBeGreaterThan((await chips(page).boundingBox())!.x)
})

test("picking works by the keyboard alone, and Esc leaves one thing at a time", async ({ page }) => {
  await open(page)
  await composer(page).click()
  // The desktop here is a Mac's.
  await page.keyboard.press("Meta+Alt+p")
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
  await button(page, "Area").press("Enter")
  const surface = browser(page).getByRole("button", { name: /^Pick an area:/ })
  await expect(surface).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Shift+ArrowDown")
  await expect(browser(page).locator('[data-slot="tag"]')).toHaveText("area · 160 × 128")
  await page.keyboard.press("Enter")
  await expect(note(page)).toBeVisible()
  await expect(chips(page)).toHaveText(/area · 160 × 128/)
  await expect(note(page).getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(note(page)).toHaveCount(0)
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Escape")
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "false")
  await expect(browser(page)).toBeVisible()
  await expect.poll(async () => (await native(page)).shown).toBe(true)
})

test("a desktop without the element picker offers an area, drawn with the mouse", async ({ page }) => {
  await open(page, { picker: false })
  await button(page, "Pick an element").click()
  const surface = browser(page).getByRole("button", { name: /^Pick an area:/ })
  await expect(surface).toBeVisible()
  await expect(browser(page).getByRole("button", { name: "Element", exact: true })).toHaveCount(0)
  const box = (await surface.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(box.x + 120, box.y + 100, { steps: 4 })
  await page.mouse.up()
  await expect(chips(page)).toHaveText(/area · 1\d\d × \d\d/)
  // Escape closes the note alone once the keyboard is in it.
  await expect(note(page).getByRole("textbox")).toBeFocused()
  // A click that draws nothing picks nothing.
  await page.keyboard.press("Escape")
  await surface.click({ position: { x: 5, y: 5 } })
  await expect(chips(page)).toHaveCount(1)
})

test("another device while picking starts over on the new page", async ({ page }) => {
  await open(page)
  await pickPro(page)
  await button(page, "Tablet 768").click()
  await page.locator("#fake-native-view[data-picking]").waitFor()
  await expect.poll(async () => (await native(page)).shown).toBe(true)
  await expect(note(page)).toHaveCount(0)
  // What was picked is still in the message.
  await expect(chips(page)).toHaveCount(1)
})

test("Vector's turn on the page has no picking, and its bar takes the page over", async ({ page }) => {
  const { prompts } = await open(page, { browser: "driving" })
  await expect(button(page, "Pick an element")).toBeDisabled()
  const bar = browser(page).locator('[data-vxs-part="inspect-status"]')
  await expect(bar.getByRole("status")).toHaveText("Vector is using this tab · Resizing to 375 × 812")
  await bar.getByRole("button", { name: "Take over" }).press("Enter")
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await expect(bar.getByRole("button", { name: "Give back" })).toBeFocused()
  await expect(page.locator("#root")).toContainText("You have control of the browser")
  await expect(button(page, "Pick an element")).toBeEnabled()
  await bar.getByRole("button", { name: "Give back" }).press("Enter")
  await expect.poll(() => prompts()).toMatchObject([[{ type: "text", text: "Continue from the page as it is now." }]])
})

test("the keyboard stays in Inspect's bar when the page is taken over and given back", async ({ page }) => {
  const { prompts } = await open(page, { browser: "driving" })
  const bar = browser(page).locator('[data-vxs-part="inspect-status"]')
  await bar.getByRole("button", { name: "Take over" }).press("Enter")
  const back = bar.getByRole("button", { name: "Give back" })
  await expect(back).toBeFocused()
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts().length).toBe(1)
  await expect.poll(() => bar.evaluate((el) => el.contains(document.activeElement))).toBe(true)
})

test("Inspect's bar shows Vector's tab again and stops the run", async ({ page }) => {
  await open(page, { browser: "driving" })
  const aborts: string[] = []
  page.on("request", (request) => void (/\/abort$/.test(new URL(request.url()).pathname) && aborts.push(request.url())))
  const bar = browser(page).locator('[data-vxs-part="inspect-status"]')
  await button(page, "New tab").click()
  await bar.getByRole("button", { name: "Show" }).press("Enter")
  await expect(bar.getByRole("button", { name: "Take over" })).toBeVisible()
  await bar.getByRole("button", { name: "Stop the run" }).press("Enter")
  await expect.poll(() => aborts.length).toBe(1)
})

test("the drawer lists what the desktop read, clears it, and sends a row to the chat", async ({ page }) => {
  const { prompts } = await open(page)
  await expect(rows(page)).toHaveCount(4)
  await expect(drawer(page).getByRole("img", { name: "2 errors" })).toBeVisible()
  await expect(drawer(page).locator('[data-slot="bar"] [data-slot="send"]')).toBeDisabled()
  await rows(page)
    .first()
    .getByRole("button", { name: /^Error: Uncaught TypeError/ })
    .click()
  await drawer(page).locator('[data-slot="bar"] [data-slot="send"]').click()
  // Once is enough.
  await drawer(page).locator('[data-slot="bar"] [data-slot="send"]').click()
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page)).toHaveText("console · TypeError")

  await drawer(page)
    .getByRole("tab", { name: /^Console/ })
    .focus()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Enter")
  // The page before this one is not on the list.
  await expect(rows(page)).toHaveText([
    /\/codium200document18 KB42 ms/,
    /codium\.css/,
    /og\/codium\.png404/,
    /api\/plans/,
  ])
  await rows(page).nth(2).hover()
  await rows(page).nth(2).getByRole("button", { name: "Send to chat" }).click()
  await expect(chips(page)).toHaveText(["console · TypeError", "network · 404 /og/codium.png"])
  await button(page, "Clear").click()
  await expect(drawer(page).getByText("No requests yet")).toBeVisible()
  await drawer(page)
    .getByRole("tab", { name: /^Console/ })
    .click()
  await expect(rows(page)).toHaveCount(4)

  await page.getByRole("button", { name: "Remove console · TypeError" }).click()
  await composer(page).click()
  await page.keyboard.type("why?")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts().length).toBe(1)
  const files = prompts()[0]!.filter((part) => part.type === "file")
  expect(files).toHaveLength(1)
  expect(text(files[0])).toContain("/og/codium.png")
})

test("the number of errors stays true while the drawer is closed or on the server log", async ({ page }) => {
  await open(page)
  const fail = (id: string) =>
    page.evaluate((id) => {
      const { logs } = (window as unknown as { __browser: FakeDesktop }).__browser
      logs.console.push({ ...logs.console[0]!, id })
    }, id)
  await expect(drawer(page).getByRole("img", { name: "2 errors" })).toBeVisible()
  await button(page, "Collapse the drawer").click()
  await fail("late1")
  await expect(drawer(page).getByRole("img", { name: "3 errors" })).toBeVisible()
  await drawer(page).getByRole("tab", { name: "Server log" }).click()
  await fail("late2")
  await expect(drawer(page).getByRole("img", { name: "4 errors" })).toBeVisible()
})

test("Clear is each tab's own", async ({ page }) => {
  await open(page)
  await expect(rows(page)).toHaveCount(4)
  await button(page, "Clear").click()
  await expect(rows(page)).toHaveCount(0)
  await page.evaluate(() =>
    (window as unknown as { __browser: FakeDesktop }).__browser.agent({
      command: "openTab",
      url: "http://localhost:4321/two",
    }),
  )
  await expect(browser(page).getByRole("tab", { selected: true })).toHaveCount(2)
  await expect(rows(page)).toHaveCount(4)
  await button(page, "Clear").click()
  await browser(page).locator('[data-vxs-part="browser-tabs"]').getByRole("tab").first().click()
  await expect(rows(page)).toHaveCount(0)
})

test("the server log is the output of the server started here, and empty without one", async ({ page }) => {
  await open(page, { stopped: true })
  await drawer(page).getByRole("tab", { name: "Server log" }).click()
  await expect(drawer(page).getByText("No server output yet")).toBeVisible()
  await expect(drawer(page).getByRole("status")).toHaveText("Stopped")
  await button(page, "Start vector-web").press("Enter")
  await expect(rows(page)).toHaveCount(4)
  await expect(button(page, "Stop vector-web")).toBeFocused()
  await expect(rows(page).first()).toContainText("ready in 412 ms · http://localhost:4321")
  await expect(rows(page).last()).toContainText("12:41:04 page reload /codium")
  await button(page, "Clear").click()
  await expect(drawer(page).getByText("No server output yet")).toBeVisible()
})

test("a chosen line of the server log stays chosen and focused while more is printed", async ({ page }) => {
  await open(page, { stopped: true })
  const socket: { now?: WebSocketRoute } = {}
  await page.routeWebSocket(/\/pty\/pty_site\/connect/, (route) => {
    socket.now = route
    route.send("first\r\nERR one\r\nunfinished")
  })
  await drawer(page).getByRole("tab", { name: "Server log" }).click()
  await button(page, "Start vector-web").click()
  const line = drawer(page).getByRole("button", { name: "ERR one", exact: true })
  await line.focus()
  await page.keyboard.press("Enter")
  socket.now!.send(` line\r\n${"more of it, to push the oldest out\r\n".repeat(1_100)}ERR two\r\n`)
  await expect(rows(page)).toHaveCount(1_000)
  // The chosen line is among those that went: nothing else is chosen in its place.
  await expect(drawer(page).locator('[data-slot="bar"] [data-slot="send"]')).toBeDisabled()
  const last = drawer(page).getByRole("button", { name: "ERR two", exact: true })
  await last.focus()
  await page.keyboard.press("Enter")
  socket.now!.send("and more\r\n".repeat(5))
  await expect(rows(page).last()).toContainText("and more")
  await expect(last).toBeFocused()
  await drawer(page).locator('[data-slot="bar"] [data-slot="send"]').click()
  await expect(chips(page)).toHaveText("server log · ERR two")
})

test("a terminal that cannot be reached is said, and tried again", async ({ page }) => {
  await open(page, { stopped: true })
  const tries = { count: 0 }
  await page.routeWebSocket(/\/pty\/pty_site\/connect/, async (route) => {
    tries.count += 1
    if (tries.count === 1) return route.close({ code: 1011 })
    route.send("ready\r\n")
  })
  await drawer(page).getByRole("tab", { name: "Server log" }).click()
  await button(page, "Start vector-web").click()
  await expect(drawer(page).getByText("Couldn’t read the server’s output. Trying again…")).toBeVisible()
  await expect(rows(page)).toHaveText(/ready/)
  await expect(drawer(page).getByText("Couldn’t read the server’s output. Trying again…")).toHaveCount(0)
})

test("with two servers started the log is the page's own server's, or the one asked for till the page moves", async ({
  page,
}) => {
  await open(page, { stopped: true, two: true })
  await page.routeWebSocket(/\/pty\/pty_(site|docs)\/connect/, (route) =>
    route.send(route.url().includes("pty_docs") ? "docs output\r\n" : "site output\r\n"),
  )
  const whose = (name: string) => expect(drawer(page).getByText(`Output of ${name}`, { exact: true })).toBeVisible()
  await drawer(page).getByRole("tab", { name: "Server log" }).click()
  // It is the first of the two in the list, and was started first.
  await button(page, "Start dev:docs").click()
  await expect(rows(page)).toHaveText(/docs output/)
  await button(page, "Start dev").click()
  // The page is on :4321, which is dev's.
  await whose("dev")
  await expect(rows(page)).toHaveText(/site output/)
  await button(page, "dev:docs").press("Enter")
  await whose("dev:docs")
  await expect(rows(page)).toHaveText(/docs output/)
  await button(page, "dev").click()
  await whose("dev")
  const address = browser(page).getByRole("textbox", { name: "Browser address" })
  await address.fill("http://localhost:4331/")
  await address.press("Enter")
  await whose("dev:docs")
  await expect(rows(page)).toHaveText(/docs output/)
})

test("the arrow in the address opens what is written, and Shared takes its press while one writes", async ({
  page,
}) => {
  await open(page)
  const address = browser(page).getByRole("textbox", { name: "Browser address" })
  const go = button(page, "Open URL")
  const shared = browser(page).locator('[data-slot="shared"]')
  await expect(go).toBeHidden()
  await address.click()
  await expect(go).toBeVisible()
  await shared.click()
  await expect(shared).toHaveAttribute("aria-pressed", "false")
  await shared.click()
  await expect(shared).toHaveAttribute("aria-pressed", "true")
  await address.fill("http://localhost:4331/")
  await go.click()
  await expect(go).toBeHidden()
  await expect(address).toHaveValue(/localhost:4331/)
})

test("a server that something else started says it only answers, and has no output", async ({ page }) => {
  await open(page)
  await drawer(page).getByRole("tab", { name: "Server log" }).click()
  await expect(drawer(page).getByText("No server output yet")).toBeVisible()
  await expect(drawer(page).getByRole("status")).toHaveText("Something answers at localhost:4321")
})

test("the shortcut works while the page itself has the keyboard", async ({ page }) => {
  await open(page)
  // The desktop listens for the keys on the page, and tells when they are pressed there.
  await expect
    .poll(async () => (await sent(page, "inspect.shortcut")).at(-1))
    .toMatchObject({ keys: [{ key: "p", meta: true, alt: true, ctrl: false, shift: false }] })
  await tell(page, { type: "shortcut" })
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
  await page.locator("#fake-native-view[data-picking]").waitFor()
  await tell(page, { type: "shortcut" })
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "false")
})

test("a field that is never read says why the click on it added nothing, and picking goes on", async ({ page }) => {
  await open(page)
  await button(page, "Pick an element").click()
  await page.locator("#fake-native-view[data-picking]").waitFor()
  await tell(page, { type: "refused" })
  const said = page.locator('[data-vxs="toast"]').filter({ hasText: "Can’t add password, code or card fields" })
  await expect(said).toContainText("Pick the element around it.")
  await tell(page, { type: "refused" })
  await expect(said).toHaveCount(1)
  await expect(chips(page)).toHaveCount(0)
  await expect(button(page, "Pick an element")).toHaveAttribute("aria-pressed", "true")
  await page.locator("#fake-native-view[data-picking] .plan-card.pro").click()
  await expect(chips(page)).toHaveCount(1)
})

test("a pick made in shell mode goes as a message", async ({ page }) => {
  const { prompts } = await open(page)
  await composer(page).click()
  await page.keyboard.type("!")
  await page.keyboard.type("Make it wider")
  await pickPro(page)
  await expect(chips(page)).toHaveCount(1)
  await composer(page).click()
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts().length).toBe(1)
  expect(prompts()[0]!.filter((part) => part.type === "file").length).toBeGreaterThan(0)
})

test("a note sent after the box was turned to the terminal goes as a message, and nothing runs", async ({ page }) => {
  const { prompts } = await open(page)
  const ran: string[] = []
  page.on("request", (request) => {
    if (/\/session\/[^/]+\/shell$/.test(new URL(request.url()).pathname)) ran.push(request.url())
  })
  await pickPro(page)
  const field = note(page).getByRole("textbox", { name: "Note for this pick" })
  await field.pressSequentially("The name wraps")
  await field.press("Enter")
  await composer(page).click()
  await page.keyboard.type("!")
  await expect(composer(page)).toHaveAttribute("aria-placeholder", /^Run a terminal command/)
  await page.keyboard.type("git status")
  await button(page, "Note for pick 1").click()
  await field.press("Meta+Enter")
  await expect.poll(() => prompts().length).toBe(1)
  expect(prompts()[0]!.find((part) => part.type === "text")?.text).toContain("git status")
  expect(text(prompts()[0]!.find((part) => part.type === "file"))).toContain("The name wraps")
  expect(ran).toEqual([])
})

test("with the switch off there is no Inspect", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator('[data-vxs-part="inspect-drawer"], [data-slot="devices"], [data-pick]')).toHaveCount(0)
})
