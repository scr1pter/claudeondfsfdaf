// The session dialogs, the status popover and the find bar (U35): what each one says, what it sends and what the
// keyboard does. Nothing here reaches a real service: pushes land in the fake GitHub bridge and shares, forks and
// deletes in routed requests. Run: bunx playwright test e2e/signature/session-dialogs.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Request } from "@playwright/test"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import scenario, { KNOWN, OLD_LINKS, SHARE_URL, type GitlabSignIn } from "../tools/signature-scenarios/session-dialogs"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Seen = { pushed: Record<string, unknown>[]; opened: string[] }

async function open(
  page: Page,
  options: Parameters<typeof scenario>[0] = {},
  input: { on?: boolean; width?: number; sidebar?: number } = {},
) {
  const setup = scenario(options)
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      ...(input.sidebar ? { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar }) } : {}),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const trigger = (page: Page) => page.locator('[data-vxs-part="session-menu-trigger"]')
const dialog = (page: Page, name: string) => page.locator(`[data-vxs-session-dialog="${name}"]`)

async function pick(page: Page, row: string) {
  await trigger(page).click()
  await page.getByRole("menuitem", { name: row, exact: true }).click()
}

/** Picks a row that opens a dialog and waits until the menu has left the page. Its button had the focus before the
 * dialog took it, and does not get it again until the dialog closes. */
async function pickAndSettle(page: Page, row: string) {
  await trigger(page).click()
  await page.getByRole("menuitem", { name: row, exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
}

/** What the page sends to `path` with one of `methods`, as it goes out. */
function sent(page: Page, methods: string[], path: RegExp) {
  const seen: { method: string; url: URL; body: unknown }[] = []
  page.on("request", (request: Request) => {
    const url = new URL(request.url())
    if (!methods.includes(request.method()) || !path.test(url.pathname)) return
    seen.push({ method: request.method(), url, body: request.postData() ? request.postDataJSON() : undefined })
  })
  return seen
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as { __sessionDialogs: Seen }).__sessionDialogs)

test("the session menu lists the board's rows in the board's order", async ({ page }) => {
  await open(page)
  await trigger(page).click()
  const rows = page.getByRole("menuitem")
  await expect(rows.first()).toHaveText("Share publicly…")
  expect((await rows.allInnerTexts()).map((text) => text.split("\n")[0])).toEqual([
    "Share publicly…",
    "Fork…",
    "Push to GitHub…",
    "Rename",
    "Pin",
    "Copy link",
    "Open in",
    "Transcript view",
    "Archive",
    "Delete…",
  ])
})

test("share: nothing is public before the reader has reviewed it, and removing takes it back", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["POST", "DELETE"], /\/share$/)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await expect(share.getByRole("heading", { name: "Share session publicly" })).toBeVisible()
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()

  // The expiry menu closes on Escape and leaves the dialog open.
  const expiry = share.locator('[data-component="vxs-dialog-select"]')
  await expiry.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: "7 days" })).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menuitemradio")).toHaveCount(0)
  await expect(share).toBeVisible()
  await expiry.click()
  await page.getByRole("menuitemradio", { name: "30 days" }).click()
  await expect(expiry).toContainText("30 days")

  await share.getByRole("button", { name: "Create public copy" }).click()
  const create = share.getByRole("button", { name: "Create public copy" })
  await expect(create).toBeDisabled()
  expect(requests).toEqual([])
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await create.click()
  await expect(share.getByRole("textbox")).toHaveValue(SHARE_URL)
  // What was made public can still be read here.
  await share.getByRole("button", { name: "Show included transcript" }).click()
  await expect(share.getByRole("textbox", { name: "Included transcript" })).toHaveValue(/Message 14$/)
  await share.getByRole("button", { name: "Hide included transcript" }).click()
  expect(requests).toHaveLength(1)
  const body = requests[0]!.body as { expiresAt: number; consent: { updates: boolean } }
  expect(Math.round((body.expiresAt - Date.now()) / 86_400_000)).toBe(30)
  expect(body.consent.updates).toBe(false)

  await share.getByRole("button", { name: "Remove public copy" }).click()
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()
  expect(requests.map((request) => request.method)).toEqual(["POST", "DELETE"])
})

test("share: the consent to share future sessions automatically is taken back where it was given", async ({ page }) => {
  await open(page)
  const taken = sent(page, ["DELETE"], /\/share\/automatic$/)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  const stop = share.getByRole("button", { name: "Stop automatic sharing" })
  await share.getByRole("button", { name: "Create public copy" }).click()
  const remember = share.getByRole("checkbox", { name: /^Also allow automatic public sharing of future sessions/ })
  await expect(stop).toHaveCount(0)
  await share.getByRole("checkbox", { name: "Include future updates to this conversation until expiry" }).check()
  await remember.check()
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await share.getByRole("button", { name: "Create public copy" }).click()

  // Beside the link it was given with. Taking it back leaves that link up.
  await expect(share.getByRole("textbox")).toHaveValue(SHARE_URL)
  await stop.focus()
  await page.keyboard.press("Enter")
  await expect(share.getByRole("status")).toContainText("Automatic sharing of future sessions is off.")
  await expect(stop).toHaveCount(0)
  await expect(share.getByRole("textbox")).toHaveValue(SHARE_URL)
  expect(taken).toHaveLength(1)
  // The keyboard stays in the dialog.
  expect(await share.evaluate((panel) => panel.contains(document.activeElement))).toBe(true)
})

test("share: a consent given before stands in the dialog, in place of the question", async ({ page }) => {
  await open(page, { automatic: true })
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  const stop = share.getByRole("button", { name: "Stop automatic sharing" })
  await expect(stop).toBeVisible()
  await share.getByRole("button", { name: "Create public copy" }).click()
  const remember = share.getByRole("checkbox", { name: /^Also allow automatic public sharing of future sessions/ })
  await expect(share.getByRole("checkbox")).toHaveCount(2)
  await expect(remember).toHaveCount(0)
  await stop.click()
  await expect(remember).not.toBeChecked()
  await expect(stop).toHaveCount(0)
})

test("share: a copy can end at a message the reader chooses, and then never promises updates", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["POST"], /\/share$/)
  const previews: (string | null)[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname.endsWith("/share/preview")) previews.push(url.searchParams.get("untilMessageID"))
  })
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  const whole = share.getByRole("radio", { name: "Whole session" })
  const until = share.getByRole("radio", { name: "Up to this message" })
  await expect(whole).toBeChecked()
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()

  // The arrow keys move the choice, as in any group of radios.
  await whole.press("ArrowRight")
  await expect(until).toBeFocused()
  await expect(until).toBeChecked()
  // It starts at the message being read, and holds the answer to it.
  const last = share.getByRole("button", { name: /^Last message, included with its answer/ })
  await expect(last).toContainText("11:42 · ")
  await expect(share.getByText("The 8 messages up to 11:42, with reasoning and tool output.")).toBeVisible()
  expect(previews.at(-1)).toBe("msg_1001_assistant")
  // The whole conversation is on screen, so no scrolling could choose another one: the menu can.
  await last.press("Enter")
  await expect(page.getByRole("menuitemradio")).toHaveCount(3)
  // It opens at the choice made, as a select does.
  await expect(page.getByRole("menuitemradio", { checked: true })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menuitemradio")).toHaveCount(0)
  await expect(share).toBeVisible()
  await last.click()
  await page.getByRole("menuitemradio", { name: "11:58 · Run the full app test suite and fix what fails." }).click()
  await expect(last).toContainText("11:58 · Run the full app test suite")
  await expect(share.getByText("The 10 messages up to 11:58, with reasoning and tool output.")).toBeVisible()
  const chosen = previews.at(-1)
  expect(chosen).toBe("msg_1011_assistant")
  // The choice is still there after a look at the whole session.
  await whole.click()
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()
  await expect(last).toHaveCount(0)
  await until.click()
  await expect(share.getByText("The 10 messages up to 11:58, with reasoning and tool output.")).toBeVisible()

  await share.getByRole("button", { name: "Create public copy" }).click()
  await expect(share.getByText("Included transcript, 10 messages")).toBeVisible()
  await expect(share.getByRole("textbox")).toHaveValue(/This shared session ends here\.$/)
  await expect(share.getByRole("checkbox")).toHaveCount(1)
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await share.getByRole("button", { name: "Create public copy" }).click()
  await expect(share.getByRole("textbox")).toHaveValue(SHARE_URL)
  expect(requests).toHaveLength(1)
  expect(requests[0]!.body).toMatchObject({ untilMessageID: chosen, consent: { updates: false }, remember: false })
})

test("share: while the agent works the menu keeps the keyboard, and a copy holds the whole answer", async ({
  page,
}) => {
  const live: { say?: (text: string, id?: string) => void } = {}
  await open(page, { live })
  const previews = sent(page, ["GET"], /\/share\/preview$/)
  const end = () => previews.at(-1)?.url.searchParams.get("untilMessageID")
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await share.getByRole("radio", { name: "Up to this message" }).click()
  const last = share.getByRole("button", { name: /^Last message, included with its answer/ })
  await last.press("Enter")
  await expect(page.getByRole("menuitemradio").nth(0)).toBeFocused()
  await page.keyboard.press("End")
  const newest = page.getByRole("menuitemradio").nth(2)
  await expect(newest).toBeFocused()
  live.say?.("The answer goes on.")
  await expect(page.getByText("The answer goes on.")).toBeAttached()
  await expect(newest).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(last).toContainText("12:06 · ")
  await expect.poll(end).toBe("msg_1099_assistant")

  // It is written on during the review: another look at the transcript takes the new part along.
  await share.getByRole("button", { name: "Create public copy" }).click()
  await expect(share.getByText("Included transcript, 15 messages")).toBeVisible()
  live.say?.("And it goes on.", "msg_1100_assistant")
  await expect(page.getByText("And it goes on.")).toBeAttached()
  await share.getByRole("button", { name: "Refresh" }).click()
  await expect.poll(end).toBe("msg_1100_assistant")
  // The same when it grew before the review was opened.
  await share.getByRole("button", { name: "Back" }).click()
  live.say?.("To its end.", "msg_1101_assistant")
  await expect(page.getByText("To its end.")).toBeAttached()
  await share.getByRole("button", { name: "Create public copy" }).click()
  await expect.poll(end).toBe("msg_1101_assistant")
  await expect(share.getByText("Included transcript, 15 messages")).toBeVisible()
})

test("share: a removed copy stays gone, also when the answer it ended at has grown", async ({ page }) => {
  const live: { say?: (text: string) => void } = {}
  await open(page, { live })
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await share.getByRole("radio", { name: "Up to this message" }).click()
  await share.getByRole("button", { name: /^Last message, included with its answer/ }).click()
  await page.getByRole("menuitemradio").nth(2).click()
  await expect(share.getByText("The 14 messages up to 12:06, with reasoning and tool output.")).toBeVisible()
  const create = share.getByRole("button", { name: "Create public copy" })
  await create.click()
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await create.click()
  const link = share.getByRole("textbox")
  await expect(link).toHaveValue(SHARE_URL)

  live.say?.("The answer goes on.")
  await expect(page.getByText("The answer goes on.")).toBeAttached()
  // A look at the conversation that takes longer than the removal must not bring the old link along.
  const slow = Promise.withResolvers<void>()
  await page.route(/\/share\/preview(?:\?|$)/, async (route) => {
    await slow.promise
    return route.fallback()
  })
  await page.route(/\/session\/ses_warn\/share(?:\?|$)/, async (route) => {
    await page.waitForTimeout(300)
    return route.fallback()
  })
  await share.getByRole("button", { name: "Remove public copy" }).click()
  await expect(create).toBeVisible()
  await expect(link).toHaveCount(0)
  slow.resolve()
  // The new part of the answer is counted, and the link is still gone.
  await expect(share.getByText("The 15 messages up to 12:06, with reasoning and tool output.")).toBeVisible()
  await expect(link).toHaveCount(0)
})

test("share: a refused removal says so, and a link removed while the transcript is being read stays gone", async ({
  page,
}) => {
  await open(page)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  const create = share.getByRole("button", { name: "Create public copy" })
  await create.click()
  await share.getByRole("checkbox", { name: /^Include future updates/ }).check()
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await create.click()
  const link = share.locator("[data-public-share-url]")
  await expect(link).toHaveValue(SHARE_URL)

  const previews: (() => void)[] = []
  await page.route(/\/share\/preview(?:\?|$)/, async (route) => {
    await new Promise<void>((resolve) => previews.push(resolve))
    return route.fallback()
  })
  /** Opens the transcript. Its look at the session has seen the link; the content is still to come. */
  const read = async () => {
    const seen = page.waitForResponse((response) => /\/session\/ses_warn(?:\?|$)/.test(response.url()))
    await share.getByRole("button", { name: "Show included transcript" }).click()
    await seen
  }
  const removals: (() => void)[] = []
  await page.route(/\/session\/ses_warn\/share(?:\?|$)/, async (route) => {
    const refused = !removals.length
    await new Promise<void>((resolve) => removals.push(resolve))
    if (!refused) return route.fallback()
    return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: { message: "No." } })
  })
  const remove = share.getByRole("button", { name: "Remove public copy" })
  await read()
  await remove.click()
  await expect.poll(() => removals.length).toBe(1)
  removals[0]!()
  await expect(share.getByText(/Your public link is retained so you can retry\.$/)).toBeVisible()
  await expect(link).toHaveValue(SHARE_URL)
  previews.forEach((answer) => answer())

  await expect(remove).toBeEnabled()
  await remove.click()
  await expect.poll(() => removals.length).toBe(2)
  await read()
  removals[1]!()
  await expect(link).toHaveCount(0)
  await expect.poll(() => previews.length).toBe(3)
  previews.forEach((answer) => answer())
  await expect(create).toBeEnabled()
  await expect(link).toHaveCount(0)
})

test("share: an undo while the dialog is open never leaves its messages in the copy", async ({ page }) => {
  const live: { undo?: (id: string) => void } = {}
  await open(page, { live })
  const previews = sent(page, ["GET"], /\/share\/preview$/)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await share.getByRole("radio", { name: "Up to this message" }).click()
  const last = share.getByRole("button", { name: /^Last message, included with its answer/ })
  await last.click()
  await page.getByRole("menuitemradio").nth(2).click()
  await expect(share.getByText("The 14 messages up to 12:06, with reasoning and tool output.")).toBeVisible()

  live.undo?.("msg_1020_user")
  await expect(last).toContainText("11:58 · ")
  await expect(share.getByText("The 10 messages up to 11:58, with reasoning and tool output.")).toBeVisible()
  expect(previews.at(-1)?.url.searchParams.get("untilMessageID")).toBe("msg_1011_assistant")
  // Nothing is left to end at.
  live.undo?.("msg_1000_user")
  const create = share.getByRole("button", { name: "Create public copy" })
  await expect(create).toBeDisabled()
  await share.getByRole("radio", { name: "Whole session" }).click()
  await expect(create).toBeEnabled()
})

test("share: an undo during the review never publishes what was switched off or taken back", async ({ page }) => {
  const live: { undo?: (id: string) => void } = {}
  await open(page, { live, screenshots: true })
  const previews = sent(page, ["GET"], /\/share\/preview$/)
  const published = sent(page, ["POST"], /\/share$/)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await share.getByRole("radio", { name: "Up to this message" }).click()
  await share.getByRole("button", { name: /^Last message, included with its answer/ }).click()
  await page.getByRole("menuitemradio").nth(2).click()
  await expect(share.getByText("The 14 messages up to 12:06, with reasoning and tool output.")).toBeVisible()
  const create = share.getByRole("button", { name: "Create public copy" })
  await create.click()
  // The copy being read stays; the way back reads the conversation again.
  await expect(share.getByText("Included transcript, 14 messages")).toBeVisible()
  live.undo?.("msg_1020_user")
  await expect(page.locator('[data-message-id="msg_1020_user"]')).toHaveCount(0)
  await expect(share.getByText("Included transcript, 14 messages")).toBeVisible()
  await share.getByRole("button", { name: "Back" }).click()
  await expect(share.getByText("The 10 messages up to 11:58, with reasoning and tool output.")).toBeVisible()

  await create.click()
  const screenshots = share.getByRole("checkbox", { name: "Include screenshots" })
  await screenshots.check()
  await expect.poll(() => previews.at(-1)?.url.searchParams.get("includeScreenshots")).toBe("true")
  await share.getByRole("checkbox", { name: "I have reviewed the included content and want to make it public" }).check()
  await expect(create).toBeEnabled()
  live.undo?.("msg_1000_user")
  await expect(page.locator("[data-message-id]")).toHaveCount(0)
  await screenshots.click()
  await expect(share.getByRole("radio", { name: "Whole session" })).toBeVisible()
  await expect(create).toBeDisabled()
  expect(published).toEqual([])
  await share.getByRole("radio", { name: "Whole session" }).click()
  await expect(create).toBeEnabled()
  expect(previews.at(-1)?.url.searchParams.get("includeScreenshots")).toBeNull()
})

test("share: the chat keeps its place behind the dialog", async ({ page }) => {
  await open(page, { long: "needle" })
  const chat = page.locator(".scroll-view__viewport").filter({ has: page.locator("[data-message-id]") })
  await chat.hover()
  await page.mouse.wheel(0, -900)
  await expect.poll(() => chat.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeGreaterThan(700)
  const place = await chat.evaluate((el) => {
    el.setAttribute("data-same", "")
    new MutationObserver(() => el.isConnected || document.body.setAttribute("data-chat-left", "")).observe(document, {
      childList: true,
      subtree: true,
    })
    return el.scrollTop
  })
  await pick(page, "Share publicly…")
  await expect(dialog(page, "share").getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()
  await expect(page.locator("body")).not.toHaveAttribute("data-chat-left")
  expect(Math.abs((await page.locator("[data-same]").evaluate((el) => el.scrollTop)) - place)).toBeLessThan(2)
})

test("a double click on a dialog's button never reaches the chat behind it", async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const seen: string[] = ((window as unknown as { __behind: string[] }).__behind = [])
    for (const name of ["pointerdown", "click"])
      window.addEventListener(
        name,
        (event) => {
          const target = event.target as Element
          if (!target.closest("[data-vxs-session-dialog], [role='menu'], [data-vxs-part='session-menu-trigger']"))
            seen.push(`${name} ${target.tagName} ${target.textContent?.slice(0, 40)}`)
        },
        true,
      )
  })
  await pick(page, "Rename")
  await dialog(page, "rename").getByRole("button", { name: "Cancel" }).dblclick()
  await expect(dialog(page, "rename")).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __behind: string[] }).__behind)).toEqual([])
  await expect(trigger(page)).toBeFocused()
})

test("a second Enter right after the one that closed a dialog does nothing to what takes the focus", async ({
  page,
}) => {
  await open(page)
  await pickAndSettle(page, "Rename")
  await trigger(page).evaluate((button) =>
    button.addEventListener("focus", () => {
      const again = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      button.dispatchEvent(again)
      button.setAttribute("data-second", again.defaultPrevented ? "dropped" : "through")
    }),
  )
  await dialog(page, "rename").getByRole("textbox").fill("Renamed once")
  await page.keyboard.press("Enter")
  await expect(trigger(page)).toHaveAttribute("data-second", "dropped")
  await expect(page.getByRole("menu")).toHaveCount(0)
  // Later the key works as always. By the page's clock: a slow page ends its own wait later than the test would.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 600)))
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menu")).toBeVisible()
})

test("an Enter works at once after a dialog that Escape closed, also when Enter was used in it", async ({ page }) => {
  await open(page)
  await pickAndSettle(page, "Share publicly…")
  // What takes the focus gets two in the same moment: one on a button, one on a row of its menu.
  await trigger(page).evaluate((button) => {
    button.setAttribute("data-next", "0")
    button.addEventListener("keydown", () =>
      button.setAttribute("data-next", String(Number(button.getAttribute("data-next")) + 1)),
    )
    button.addEventListener("focus", () => {
      for (const _ of [1, 2])
        button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    })
  })
  await dialog(page, "share").getByRole("radio", { name: "Whole session" }).press("Enter")
  await page.keyboard.press("Escape")
  await expect(trigger(page)).toHaveAttribute("data-next", "2")
})

test("share: the menu leaves out what an undo took back and says where older messages are", async ({ page }) => {
  await open(page, { undone: "msg_1020_user" })
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  const last = share.getByRole("button", { name: /^Last message, included with its answer/ })
  await share.getByRole("radio", { name: "Up to this message" }).click()
  await expect(share.getByText("Last message, included with its answer")).toBeVisible()
  await expect(share.getByText("For an older message, scroll up in the chat first.")).toHaveCount(0)
  await last.click()
  await expect(page.getByRole("menuitemradio")).toHaveText([/^11:42 · /, /^11:58 · /])

  await page.unrouteAll({ behavior: "ignoreErrors" })
  await open(page, { long: "needle", older: true })
  await pick(page, "Share publicly…")
  await share.getByRole("radio", { name: "Up to this message" }).click()
  await expect(share.getByText("For an older message, scroll up in the chat first.")).toBeVisible()
  await last.click()
  await expect(page.getByRole("menuitemradio")).toHaveText([/^12:06 · /])
})

test("share: a server that cannot end a copy at a message is never allowed to share the whole one instead", async ({
  page,
}) => {
  await open(page, { wholeOnly: true })
  const requests = sent(page, ["POST"], /\/share$/)
  await pick(page, "Share publicly…")
  const share = dialog(page, "share")
  await expect(share.getByText("All 14 messages, with reasoning and tool output.")).toBeVisible()
  await share.getByRole("radio", { name: "Up to this message" }).click()
  await expect(share.getByRole("alert")).toContainText("This server cannot end a share at a message yet.")
  await expect(share.getByText("All 14 messages")).toHaveCount(0)
  await expect(share.getByRole("button", { name: "Create public copy" })).toBeDisabled()
  await share.getByRole("radio", { name: "Whole session" }).click()
  await expect(share.getByRole("alert")).toHaveCount(0)
  await expect(share.getByRole("button", { name: "Create public copy" })).toBeEnabled()
  expect(requests).toEqual([])
})

test("fork: the newest message is chosen, the search narrows the list and Enter forks", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["POST"], /\/fork$/)
  await page.route(/\/session\/[^/]+\/fork(?:\?|$)/, (route) =>
    route.fulfill({ status: 500, json: { message: "Not now" } }),
  )
  await pick(page, "Fork…")
  const fork = dialog(page, "fork")
  const rows = fork.getByRole("radio")
  await expect(rows).toHaveCount(3)
  await expect(fork.getByRole("searchbox")).toBeFocused()
  await expect(rows.nth(2)).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("ArrowUp")
  await expect(rows.nth(1)).toHaveAttribute("aria-checked", "true")
  await fork.getByRole("searchbox").fill("timestamp")
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText("Also treat a finding with no timestamp as missing evidence.")
  await page.keyboard.press("Enter")
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0]!.body).toHaveProperty("messageID")
  // The server said no: the dialog stays with the choice.
  await expect(fork).toBeVisible()
  await fork.getByRole("searchbox").fill("nothing like this")
  await expect(fork.getByText("No messages to fork from")).toBeVisible()
  await expect(fork.getByRole("button", { name: "Fork", exact: true })).toBeDisabled()
})

test("fork: a new session opens with the message in its box, and the list keeps the focus while work goes on", async ({
  page,
}) => {
  const live: { say?: (text: string) => void } = {}
  await open(page, { live })
  await page.route(/\/session\/ses_warn\/fork(?:\?|$)/, async (route) => {
    const session = await page.evaluate(
      async (url) => (await fetch(url)).json(),
      new URL("/session/ses_installer", route.request().url()).href,
    )
    return route.fulfill({ json: session })
  })
  await pick(page, "Fork…")
  const fork = dialog(page, "fork")
  const row = fork.getByRole("radio").nth(1)
  await row.click()
  await expect(row).toBeFocused()
  await row.press("ArrowDown")
  await expect(fork.getByRole("radio").nth(2)).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(row).toBeFocused()
  const forks = sent(page, ["POST"], /\/fork$/)
  const words = "The agent goes on."
  live.say?.(words)
  await expect(page.getByText(words)).toBeAttached()
  await expect(row).toBeFocused()
  const answered = page.waitForResponse(/\/session\/ses_warn\/fork/)
  await fork.getByRole("button", { name: "Fork", exact: true }).press("Enter")
  await answered
  // Pressed again while the dialog fades out.
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/session\/ses_installer/)
  await expect(fork).toHaveCount(0)
  expect(forks).toHaveLength(1)
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText(
    "Run the full app test suite and fix what fails.",
  )
})

test("/fork opens the same dialog", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.type("/fork")
  await expect(page.locator('[data-slash-id="session.fork"], [data-command="session.fork"]').first()).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(dialog(page, "fork")).toBeVisible()
})

test("share: the expiry menu has its check before the label, and every label in one line", async ({ page }) => {
  await open(page)
  await pick(page, "Share publicly…")
  await dialog(page, "share")
    .getByRole("button", { name: /^Public copy expiry/ })
    .click()
  const rows = page.getByRole("menu", { name: "Public copy expiry" }).getByRole("menuitemradio")
  await expect(rows).toHaveText(["1 day", "7 days", "30 days"])
  const places = () =>
    rows.evaluateAll((all) =>
      all.map((row) => {
        const left = (part: string) =>
          Math.round(
            row.querySelector(`[data-part="${part}"]`)!.getBoundingClientRect().left - row.getBoundingClientRect().left,
          )
        return [left("check"), left("label")]
      }),
    )
  // The menu is drawn a little smaller while it opens.
  await expect.poll(places).toEqual([
    [10, 32],
    [10, 32],
    [10, 32],
  ])
  await expect(rows.locator('[data-part="check"] svg')).toHaveCount(1)
})

test("push: a commit message is there again after Escape and a press outside, until it is pushed", async ({ page }) => {
  await open(page, { github: { state: "repos" } })
  const push = dialog(page, "push")
  const message = push.getByRole("textbox", { name: "Commit message" })
  await pick(page, "Push to GitHub…")
  await push.getByRole("radio").first().click()
  await message.fill("Warn on stale review evidence")
  await page.keyboard.press("Escape")
  await expect(push).toHaveCount(0)
  await pick(page, "Push to GitHub…")
  await expect(message).toHaveValue("Warn on stale review evidence")
  await message.fill("Warn on stale evidence")
  await page.mouse.click(5, 450)
  await expect(push).toHaveCount(0)
  await pick(page, "Push to GitHub…")
  await expect(message).toHaveValue("Warn on stale evidence")
  await push.getByRole("radio").first().click()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(push).toHaveCount(0)
  await pick(page, "Push to GitHub…")
  await expect(message).toHaveValue("Update from Vector")
})

test("push: a message that repeats what Vector knows waits for the person's word", async ({ page }) => {
  await open(page, { github: { state: "repos" }, repeats: [KNOWN] })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  const go = push.getByRole("button", { name: "Commit & push" })
  await expect(go).toBeDisabled()
  await push
    .getByRole("radio", { name: /you\/vector$|you\/vector / })
    .first()
    .click()
  const message = push.getByRole("textbox", { name: "Commit message" })
  await message.fill(`Warn on stale review evidence\n\n${KNOWN}`)
  await go.click()
  await expect(push.getByRole("alert")).toContainText(KNOWN)
  // As on the board the button stays on. The same press again sends nothing: it leads to the open question's answer.
  await expect(go).toBeEnabled()
  await go.click()
  await expect(push.getByRole("button", { name: "Commit as is" })).toBeFocused()
  await expect(push.getByRole("alert")).toContainText(KNOWN)
  expect((await seen(page)).pushed).toEqual([])
  await push.getByRole("button", { name: "Commit as is" }).click()
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  const pushed = (await seen(page)).pushed
  expect(pushed).toHaveLength(1)
  expect(pushed[0]).toMatchObject({
    repo: { name: "vector" },
    commitMessage: `Warn on stale review evidence\n\n${KNOWN}`,
  })
  await push.getByRole("button", { name: "Command log" }).click()
  await expect(push.getByRole("log")).toContainText("git push")
})

for (const [kind, repeats, close, gone] of [
  ["clean", undefined, "Escape", true],
  ["one that repeats what Vector knows", [KNOWN], "Close", true],
  ["clean, while the dialog fades out", undefined, "Escape", false],
] as const) {
  test(`push: nothing goes out once the dialog was closed during the check (${kind})`, async ({ page }) => {
    await open(page, { github: { state: "repos" }, repeats: repeats && [...repeats] })
    const checked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    await page.route(/\/memory\/posting-check(?:\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      checked.resolve()
      await release.promise
      return route.fallback()
    })
    await pick(page, "Push to GitHub…")
    const push = dialog(page, "push")
    await push.getByRole("radio").first().click()
    await push.getByRole("textbox", { name: "Commit message" }).fill(KNOWN)
    await push.getByRole("button", { name: "Commit & push" }).click()
    await checked.promise
    if (close === "Escape") await page.keyboard.press("Escape")
    if (close === "Close") await push.locator('[data-slot="close"], [aria-label="Close"]').first().click()
    if (gone) await expect(push).toHaveCount(0)
    const answered = page.waitForResponse(/\/memory\/posting-check/)
    release.resolve()
    await answered
    await page.waitForTimeout(300)
    expect((await seen(page)).pushed).toEqual([])
  })
}

test("push: a check that cannot run says so and holds the push", async ({ page }) => {
  await open(page, { github: { state: "repos" }, repeats: "fails" })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("radio").first().click()
  await push.getByRole("textbox", { name: "Commit message" }).fill("Warn on stale review evidence")
  await push.getByRole("button", { name: "Commit & push" }).click()
  const anyway = push.getByRole("button", { name: "Commit anyway" })
  await expect(anyway).toBeVisible()
  expect((await seen(page)).pushed).toEqual([])
  await anyway.click()
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  expect((await seen(page)).pushed).toHaveLength(1)
})

test("a dialog whose content changes under the keyboard keeps it", async ({ page }) => {
  await open(page, { github: { state: "repos" }, repeats: [KNOWN], oldLinks: OLD_LINKS })
  const inside = (name: string) =>
    page.evaluate(
      (name) =>
        !!document.activeElement?.closest(`[data-vxs-session-dialog="${name}"]`) &&
        document.activeElement !== document.body,
      name,
    )
  // The button that starts the review goes away with the first page.
  await pick(page, "Share publicly…")
  const create = dialog(page, "share").getByRole("button", { name: "Create public copy" })
  await expect(create).toBeEnabled()
  await create.press("Enter")
  await expect(dialog(page, "share").getByRole("button", { name: "Back" })).toBeVisible()
  for (const _ of Array.from({ length: 6 })) {
    expect(await inside("share")).toBe(true)
    await page.keyboard.press("Tab")
  }
  await page.keyboard.press("Escape")
  await expect(dialog(page, "share")).toHaveCount(0)

  // Commit & push is off while the check runs.
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("radio").first().click()
  await push.getByRole("textbox", { name: "Commit message" }).fill(KNOWN)
  const go = push.getByRole("button", { name: "Commit & push" })
  await expect(go).toBeEnabled()
  await go.press("Enter")
  await expect(push.getByRole("alert")).toContainText(KNOWN)
  expect(await inside("push")).toBe(true)
  await push.getByRole("button", { name: "Commit as is" }).press("Enter")
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  expect(await inside("push")).toBe(true)
  await page.keyboard.press("Escape")

  // The answer brings up a second question. Cancel has the focus, so an Enter still held down does not say yes to it.
  const deleted = sent(page, ["DELETE"], /\/session\/ses_warn$/)
  await pick(page, "Delete…")
  await dialog(page, "delete").getByRole("button", { name: "Delete session" }).focus()
  await page.keyboard.down("Enter")
  await expect(dialog(page, "delete").getByRole("button", { name: "Delete local session only" })).toBeVisible()
  await expect(dialog(page, "delete").getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(dialog(page, "delete").getByRole("button", { name: "Cancel" })).toBeFocused()
  expect(deleted).toHaveLength(1)
})

test("push: both hosts are in the palette, and GitLab gets the choice made", async ({ page }) => {
  await open(page, { github: { state: "repos" }, gitlab: true })
  // ⌘K also searches files; the scenario's own answer is no list.
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  const palette = async (words: string) => {
    // The scenario is a Mac.
    await page.keyboard.press("Meta+k")
    const search = page.getByRole("dialog", { name: "Search" })
    await search.getByRole("combobox").fill(words)
    await search.getByRole("option", { name: words }).click()
  }
  await palette("Push to GitHub…")
  await expect(dialog(page, "push").getByRole("heading", { name: "Push to GitHub" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog(page, "push")).toHaveCount(0)
  await palette("Push to GitLab…")
  const push = dialog(page, "push")
  await expect(push.getByRole("heading", { name: "Push to GitLab" })).toBeVisible()
  await push.getByRole("radio", { name: /you\/vector-hands/ }).click()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByRole("button", { name: "Open on GitLab" })).toBeVisible()
  expect((await seen(page)).pushed).toMatchObject([{ repo: { pathWithNamespace: "you/vector-hands" } }])
})

test("push: a GitLab code that ran out leaves at once, and a dialog closed before its code waits for nothing", async ({
  page,
}) => {
  await open(page, { github: { state: "repos" }, gitlab: "signed-out" })
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  const asked = () =>
    page.evaluate(() => {
      const seen = (window as unknown as { __gitlab: GitlabSignIn }).__gitlab
      return { starts: seen.codes.length, waits: seen.answers.length, cancelled: seen.cancelled }
    })
  const code = (index: number, value: string) =>
    page.evaluate(([index, value]) => (window as unknown as { __gitlab: GitlabSignIn }).__gitlab.codes[index]!(value), [
      index,
      value,
    ] as const)
  const push = dialog(page, "push")
  const start = async () => {
    await page.keyboard.press("Meta+k")
    const palette = page.getByRole("dialog", { name: "Search" })
    await palette.getByRole("combobox").fill("Push to GitLab…")
    await palette.getByRole("option", { name: "Push to GitLab…" }).click()
    await push.getByRole("button", { name: "Connect GitLab" }).click()
  }
  await start()
  await code(0, "OLD-CODE")
  await expect(push).toContainText("OLD-CODE")
  await page.evaluate(() =>
    (window as unknown as { __gitlab: GitlabSignIn }).__gitlab.answers[0]!({ ok: false, error: "The code expired." }),
  )
  await push.getByRole("button", { name: "Try again" }).click()
  await expect(push).not.toContainText("OLD-CODE")
  await expect(push.getByRole("button", { name: "Contacting GitLab…" })).toBeVisible()
  // Closed before the new code came: nothing waits for it, and a sign-in begun elsewhere meanwhile is left alone.
  await page.keyboard.press("Escape")
  await expect(push).toHaveCount(0)
  await code(1, "UNSEEN")
  await start()
  await code(2, "NEW-CODE")
  await expect(push).toContainText("NEW-CODE")
  expect(await asked()).toEqual({ starts: 3, waits: 2, cancelled: 0 })
  // Closed while a code is on show, its wait ends.
  await page.keyboard.press("Escape")
  await expect(push).toHaveCount(0)
  expect(await asked()).toEqual({ starts: 3, waits: 2, cancelled: 1 })
})

test("push: the chosen repository stays on show, above the others, while a search hides it", async ({ page }) => {
  await open(page, { github: { state: "repos" }, gitlab: true })
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  for (const host of ["GitHub", "GitLab"]) {
    await page.keyboard.press("Meta+k")
    const palette = page.getByRole("dialog", { name: "Search" })
    await palette.getByRole("combobox").fill(`Push to ${host}…`)
    await palette.getByRole("option", { name: `Push to ${host}…` }).click()
    const push = dialog(page, "push")
    const names = push.locator('[data-part="repo-name"]')
    const chosen = push.getByRole("radio", { checked: true })
    const search = push.getByRole("searchbox")
    await expect(names).toHaveText(["you/vector", "you/vectordev.ai", "you/vector-hands"])
    await names.nth(1).click()
    await search.fill("hands")
    await expect(names).toHaveText(["you/vectordev.ai", "you/vector-hands"])
    await expect(chosen).toContainText("you/vectordev.ai")
    await search.press("ArrowDown")
    await expect(chosen).toContainText("you/vector-hands")
    await expect(names).toHaveText(["you/vector-hands"])
    await search.fill("")
    await expect(names).toHaveText(["you/vector", "you/vectordev.ai", "you/vector-hands"])
    await page.keyboard.press("Escape")
    await expect(push).toHaveCount(0)
  }
})

test("push: the arrow keys stay on the repositories that a search found", async ({ page }) => {
  await open(page, { github: { state: "repos" }, gitlab: true })
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  for (const host of ["GitHub", "GitLab"]) {
    await page.keyboard.press("Meta+k")
    const palette = page.getByRole("dialog", { name: "Search" })
    await palette.getByRole("combobox").fill(`Push to ${host}…`)
    await palette.getByRole("option", { name: `Push to ${host}…` }).click()
    const push = dialog(page, "push")
    const row = (name: string) => push.getByRole("radio", { name })
    await push.getByRole("searchbox").fill("vector")
    await row("you/vector").first().click()
    for (const name of ["you/vectordev.ai", "you/vector-hands"]) {
      await page.keyboard.press("ArrowDown")
      await expect(row(name)).toBeChecked()
      await expect(row(name)).toBeFocused()
    }
    await page.keyboard.press("Escape")
    await expect(push).toHaveCount(0)
  }
})

test("an arrow key that picks a word in an input method leaves the choice below the search alone", async ({ page }) => {
  await open(page, { github: { state: "repos" } })
  const composing = { key: "ArrowUp", isComposing: true }
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("radio").first().click()
  await push.getByRole("searchbox").dispatchEvent("keydown", composing)
  await expect(push.getByRole("radio").first()).toBeChecked()
  await page.keyboard.press("Escape")
  await expect(push).toHaveCount(0)
  await pick(page, "Fork…")
  const fork = dialog(page, "fork")
  await expect(fork.getByRole("radio").nth(2)).toBeChecked()
  await fork.getByRole("searchbox").dispatchEvent("keydown", composing)
  await expect(fork.getByRole("radio").nth(2)).toBeChecked()
})

test("push: an account without repositories makes a private one", async ({ page }) => {
  await open(page, { github: { state: "empty" } })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await expect(push.getByText("No repositories yet — create one below.")).toBeVisible()
  await push.getByRole("radio", { name: "Create new repository" }).click()
  await push.getByRole("textbox", { name: "Repository name" }).fill("evidence")
  await push.getByRole("textbox", { name: "Description" }).fill("Marks findings without evidence")
  await expect(push.getByRole("switch", { name: "Private repository" })).toBeChecked()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByText("Repository is up to date")).toBeVisible()
  expect((await seen(page)).pushed[0]).toMatchObject({
    createNew: { name: "evidence", private: true, description: "Marks findings without evidence" },
  })
})

test("push: signing in shows the code, and approving it opens the repositories", async ({ page }) => {
  await open(page, { github: { state: "signed-out" } })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("button", { name: "Connect GitHub" }).click()
  await expect(push.getByText("WDJB-MJHT")).toBeVisible()
  await push.getByRole("button", { name: "Open GitHub" }).click()
  expect((await seen(page)).opened).toEqual(["github.com/login/device"])
  await page.evaluate(() => dispatchEvent(new Event("test:github-approved")))
  await expect(push.getByRole("radio").first()).toBeVisible()
})

test("push: a refusal stays on screen in GitHub's words", async ({ page }) => {
  await open(page, { github: { state: "repos", fails: "You do not have write access to you/vector." } })
  await pick(page, "Push to GitHub…")
  const push = dialog(page, "push")
  await push.getByRole("radio").first().click()
  await push.getByRole("button", { name: "Commit & push" }).click()
  await expect(push.getByRole("alert")).toHaveText("You do not have write access to you/vector.")
  await expect(push.getByRole("button", { name: "Open repository" })).toHaveCount(0)
})

test("delete: links of an earlier release are shown before the local session goes", async ({ page }) => {
  await open(page, { oldLinks: OLD_LINKS })
  const requests = sent(page, ["DELETE"], /\/session\/ses_warn$/)
  await pick(page, "Delete…")
  const remove = page.getByRole("alertdialog", { name: "Delete session" })
  await expect(remove).toContainText('Delete session "Warn on review model evidence"?')
  // Cancel holds the focus, sends nothing and hands the focus back to the menu.
  await expect(remove.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(remove).toHaveCount(0)
  await expect(trigger(page)).toBeFocused()
  expect(requests).toEqual([])

  await pick(page, "Delete…")
  await remove.getByRole("button", { name: "Delete session" }).click()
  await expect(remove.getByRole("list", { name: "Public links" }).getByRole("listitem")).toHaveText(OLD_LINKS)
  expect(requests.map((request) => request.url.searchParams.get("acknowledgePublicShares"))).not.toContain("true")
  await remove.getByRole("button", { name: "Delete local session only" }).click()
  await expect(remove).toHaveCount(0)
  expect(requests.at(-1)!.url.searchParams.get("acknowledgePublicShares")).toBe("true")
})

test("rename: the name is selected, and only a new one is sent", async ({ page }) => {
  await open(page)
  const requests = sent(page, ["PATCH"], /\/session\/ses_warn$/)
  await pick(page, "Rename")
  const rename = dialog(page, "rename")
  await expect(rename.getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(rename).toHaveCount(0)
  expect(requests).toEqual([])
  // The dialog gives the focus back a moment after it is gone; a menu opened before that closes again.
  await expect(trigger(page)).toBeFocused()
  await pick(page, "Rename")
  await expect(rename.getByRole("textbox")).toBeFocused()
  await page.keyboard.type("Stale evidence")
  await page.keyboard.press("Enter")
  await expect.poll(() => requests.map((request) => request.body)).toEqual([{ title: "Stale evidence" }])
})

// Both presses start before the first is answered: no letter waits for the menu to be gone. With less motion the menu
// is gone at once.
for (const [how, motion] of [
  ["Enter", "no-preference"],
  ["a click", "no-preference"],
  ["Enter", "reduce"],
  ["a click", "reduce"],
] as const)
  test(`rename: letters typed right behind ${how} on the row are all in the new name, motion: ${motion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: motion })
    await open(page)
    const requests = sent(page, ["PATCH", "POST"], /\/session\/ses_warn(\/|$)/)
    await trigger(page).click()
    await page.getByRole("menuitem", { name: "Rename", exact: true }).hover()
    const pick = how === "Enter" ? page.keyboard.press("Enter") : page.mouse.down().then(() => page.mouse.up())
    if (how === "a click") await pick
    // "P", "D" and the space are rows of the menu and a pick, to a menu that still listens.
    await Promise.all([pick, page.keyboard.type("Pin Down it")])
    await expect(dialog(page, "rename").getByRole("textbox")).toHaveValue("Pin Down it")
    await expect(page.getByRole("dialog")).toHaveCount(1)
    await page.keyboard.press("Enter")
    await expect(dialog(page, "rename")).toHaveCount(0)
    await expect(trigger(page)).toBeFocused()
    expect(requests.map((request) => request.body)).toEqual([{ title: "Pin Down it" }])
    await expect(page.locator('[data-component="prompt-input"]').first()).toHaveText("")
  })

for (const motion of ["no-preference", "reduce"] as const)
  test(`a row acts once, and a menu on its way out opens no other row, motion: ${motion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion })
    await open(page)
    const requests = sent(page, ["PATCH", "POST", "DELETE"], /\/session\/ses_warn(\/|$)/)
    await trigger(page).click()
    await page.getByRole("menuitem", { name: "Pin", exact: true }).hover()
    await Promise.all([page.keyboard.press("Enter"), page.keyboard.press("d"), page.keyboard.press("Enter")])
    // The second Enter is for the menu's button, which has the focus again: it opens the menu anew, at its first row.
    await expect(page.getByRole("menuitem", { name: "Unpin", exact: true })).toBeVisible()
    await expect(page.getByRole("menu")).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(trigger(page)).toBeFocused()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(page.getByRole("alertdialog")).toHaveCount(0)
    expect(requests).toEqual([])
    await trigger(page).click()
    await expect(page.getByRole("menuitem", { name: "Unpin", exact: true })).toBeVisible()
  })

test("watch: the run's steps, its picture over the window, and the controls", async ({ page }) => {
  await open(page, { hands: "working", own: true })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await page.getByRole("button", { name: "Watch" }).last().click()
  const watch = dialog(page, "watch")
  await expect(watch.getByRole("article", { name: "Vector Hands, Working" })).toBeVisible()
  await expect(
    watch.getByText("The agent: Checking that focus moves through every row in Default models."),
  ).toBeVisible()
  await expect(watch.getByRole("listitem")).toHaveCount(5)
  await expect(watch.getByRole("listitem").nth(1)).toContainText("Clicked “Settings”")
  // One app: its name stands in the heading once, not on every step.
  await expect(watch.getByRole("listitem").nth(1)).not.toContainText("in Vector Dev")
  await expect(watch.getByRole("listitem").nth(1)).toContainText("0:09")
  await expect(watch.getByRole("listitem").last()).toContainText("now")

  // Closing a step's picture comes back to the run.
  await watch.getByRole("button", { name: /View screenshot: Clicked “Settings”/ }).click()
  const picture = page.locator('[data-slot="computer-ring"]')
  await expect(picture).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(picture).toHaveCount(0)
  await expect(watch).toBeVisible()

  await watch.getByRole("button", { name: "Take over" }).click()
  await watch.getByRole("button", { name: "Stop", exact: true }).click()
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __vectorE2E: { computerControl: { calls: { method: string; command?: string }[] } } })
        .__vectorE2E.computerControl.calls,
  )
  expect(calls.flatMap((call) => (call.method === "command" ? [call.command] : []))).toEqual(["takeover", "stop"])
})

test("watch: Take over and Stop end the steps, and a stopped run stays readable", async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await open(page, { hands: "working" })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await page.getByRole("button", { name: "Watch" }).last().click()
  const watch = dialog(page, "watch")
  // What the desktop says after each press: the fake only records it. A run that ended has no holder any more.
  const says = (patch: Record<string, unknown>) =>
    page.evaluate(async (next) => {
      const control = (
        window as unknown as {
          __vectorE2E: { computerControl: { state(): Promise<object>; emit(state: object): void } }
        }
      ).__vectorE2E.computerControl
      control.emit({ ...(await control.state()), ...next })
    }, patch)

  await watch.getByRole("button", { name: "Take over" }).click()
  await says({ phase: "paused", pause: "button", step: undefined })
  const last = watch.getByRole("listitem").last()
  await expect(last).toContainText("Paused while you have control")
  await expect(last).toContainText("No screenshots while you use the computer")
  await expect(last).toContainText("1:48")
  await expect(watch.getByRole("listitem")).toHaveCount(5)

  await says({ phase: "working", pause: undefined, step: "Pressing Tab" })
  await expect(last).toContainText("now")

  await watch.getByRole("button", { name: "Stop", exact: true }).click()
  await says({ phase: "stopped", holder: undefined, pause: undefined, step: undefined })
  await expect(watch.getByRole("article", { name: "Vector Hands, Stopped" })).toContainText(
    "Stopped by you · 1m 48s · 9 actions",
  )
  await expect(watch.getByText("From Recheck keyboard focus across menu reads")).toBeVisible()
  await expect(watch.getByRole("button", { name: "Open that task" })).toBeVisible()
  await expect(last).toContainText("Stopped by you")
  await expect(last).toContainText("Your computer is yours again")
  await expect(watch.getByRole("listitem")).toHaveCount(5)
  await expect(watch.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0)
})

test("watch: a run that nobody stopped here is not said to be stopped by you", async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  await open(page, { hands: "working" })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await page.getByRole("button", { name: "Watch" }).last().click()
  const watch = dialog(page, "watch")
  await expect(watch.getByRole("listitem")).toHaveCount(5)
  await page.evaluate(async () => {
    const control = (
      window as unknown as { __vectorE2E: { computerControl: { state(): Promise<object>; emit(state: object): void } } }
    ).__vectorE2E.computerControl
    control.emit({ ...(await control.state()), phase: "stopped", holder: undefined, step: undefined })
  })
  await expect(watch.getByRole("article", { name: "Vector Hands, Stopped" })).toContainText(
    "Stopped · 1m 48s · 9 actions",
  )
  await expect(watch.getByText("Stopped by you")).toHaveCount(0)
})

test("Copy link says that the link was copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page)
  await pick(page, "Copy link")
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/session\/ses_/)
})

test("watch: after the computer was locked the mouse and keyboard check stands in for Resume", async ({ page }) => {
  await open(page, { hands: "paused", own: true, checkInput: true })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await page.getByRole("button", { name: "Watch" }).last().click()
  const watch = dialog(page, "watch")
  await expect(watch.getByRole("button", { name: "Stop", exact: true })).toBeVisible()
  await expect(watch.getByRole("button", { name: "Resume" })).toHaveCount(0)
  await watch.getByRole("button", { name: "Check mouse and keyboard" }).click()
  await expect(page.locator('[data-component="computer-input-check"]')).toBeVisible()
})

test("status: the tabs take the arrow keys, and the switches do what they say", async ({ page }) => {
  await open(page, {
    mcp: { filesystem: { status: "connected" }, docs: { status: "needs_auth" }, old: { status: "disabled" } },
  })
  const requests = sent(page, ["POST"], /\/mcp\//)
  await page.route(/\/mcp\/[^/]+\/(?:connect|disconnect|auth\/authenticate)(?:\?|$)/, (route) =>
    route.request().method() === "POST" ? route.fulfill({ json: true }) : route.fallback(),
  )
  // A sign-in that is still to be done leaves the chip as the board draws it.
  const chip = page.getByRole("button", { name: "Status: Ready. Server configurations" })
  await chip.click()
  const popover = page.locator("[data-vxs-status-popover]")
  await expect(popover.getByRole("tab", { name: "MCP" })).toHaveAttribute("aria-selected", "true")
  await expect(popover.getByRole("tab")).toHaveText(["Servers", "MCP", "LSP"])

  const paths = () => requests.map((request) => request.url.pathname)
  await expect(popover.getByRole("switch", { name: "Use old" })).not.toBeChecked()
  await popover.locator('[data-component="vxs-switch"]').nth(0).click()
  await expect.poll(paths).toEqual(["/mcp/filesystem/disconnect"])
  await popover.getByRole("button", { name: "Needs sign-in" }).click()
  await expect.poll(paths).toEqual(["/mcp/filesystem/disconnect", "/mcp/docs/auth/authenticate"])
  await popover.locator('[data-component="vxs-switch"]').nth(1).click()
  await expect.poll(() => paths().at(-1)).toBe("/mcp/docs/disconnect")
  await popover.locator('[data-component="vxs-switch"]').nth(2).click()
  await expect.poll(() => paths().at(-1)).toBe("/mcp/old/connect")

  await popover.getByRole("tab", { name: "MCP" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(popover.getByRole("tab", { name: "LSP" })).toBeFocused()
  await expect(popover.getByRole("tabpanel")).toContainText("typescript")
  await page.keyboard.press("Home")
  await expect(popover.getByRole("tab", { name: "Servers" })).toBeFocused()
  await expect(popover.getByRole("tabpanel")).toContainText("build-box")
  await page.keyboard.press("Escape")
  await expect(popover).toHaveCount(0)
  await expect(chip).toBeFocused()

  await chip.click()
  await popover.getByRole("tab", { name: "Servers" }).click()
  await popover.getByRole("button", { name: "Manage servers" }).click()
  await expect(popover).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/settings\/servers$/)
  await expect(page.getByRole("heading", { level: 1, name: "Servers", exact: true })).toBeVisible()
})

test("status: the chip says when the server does not answer, and when it does again", async ({ page }) => {
  await open(page)
  const chip = page.locator('[data-vxs-part="header-status"]')
  const color = () =>
    chip.locator('[data-vxs-part="header-status-dot"]').evaluate((dot) => getComputedStyle(dot).backgroundColor)
  await expect(chip).toHaveText("Ready")
  await expect(chip).toHaveAccessibleName("Status: Ready. Server configurations")
  const ready = await color()
  const lost = { value: true }
  await page.route(/\/global\/(health|event)/, (route) => (lost.value ? route.abort() : route.fallback()))
  await expect(chip).toHaveText("Offline", { timeout: 40_000 })
  await expect(chip).toHaveAccessibleName("Status: Offline. Server configurations")
  expect(await color()).not.toBe(ready)
  lost.value = false
  await expect(chip).toHaveText("Ready", { timeout: 40_000 })
  expect(await color()).toBe(ready)
})

test("status: the chip says that the session waits for the person", async ({ page }) => {
  await open(page, { permission: true })
  const chip = page.locator('[data-vxs-part="header-status"]')
  await expect(chip).toHaveText("Waiting for you")
  await expect(chip.locator('[data-vxs-part="header-status-orbit"]')).toHaveCount(0)
  await expect(chip.locator('[data-vxs-part="header-status-dot"]')).toBeVisible()
})

for (const issue of [
  { status: "failed", error: "Connection refused" },
  { status: "needs_client_registration", error: "Register a client first" },
])
  test(`status: an MCP server that ${issue.status.replaceAll("_", " ")} shows on the chip`, async ({ page }) => {
    await open(page, { mcp: { docs: issue } })
    const chip = page.getByRole("button", { name: "Status: Ready. An MCP server failed. Server configurations" })
    await expect(chip.locator('[data-vxs-part="header-status-dot"]')).toHaveCSS(
      "background-color",
      "rgb(232, 119, 125)",
    )
  })

test("status: a plugin that did not start says so, in a toast and in its tab", async ({ page }) => {
  const message = "Failed to load plugin vector-notify@1.2.0: no default export"
  await open(page, { plugins: ["vector-notify@1.2.0", "vector-format"], pluginError: message })
  await expect(page.locator('[data-vxs-part="header-status"]')).toBeVisible()
  // Said once, by the app's notifications.
  await expect(page.getByText(message)).toHaveCount(1)
  await expect(page.getByText(message)).toBeVisible()
  await page.locator('[data-vxs-part="header-status"]').click()
  const popover = page.locator("[data-vxs-status-popover]")
  await popover.getByRole("tab", { name: "Plugins" }).click()
  await expect(popover.locator('[data-part="row"]').first()).toContainText("Failed")
  await expect(popover.locator('[data-part="row"]').last()).not.toContainText("Failed")
})

test("status: a plugin that did not start in a repository not on screen says so too", async ({ page }) => {
  const message = "Failed to load plugin vector-notify@1.2.0: no default export"
  const live: { fail?: (directory: string, message: string) => void } = {}
  await open(page, { live })
  await expect(page.locator('[data-vxs-part="header-status"]')).toBeVisible()
  live.fail?.("/Users/you/vector-codium", message)
  live.fail?.("/Users/you/vector-hands", message)
  await expect(page.getByText("A plugin did not start")).toBeVisible()
  await expect(page.getByText(message)).toBeVisible()
})

test("find: matches light up in the chat alone, step with Enter and go when it closes", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.press("ControlOrMeta+f")
  const find = page.getByRole("search", { name: "Find in chat" })
  const field = find.getByRole("searchbox")
  await expect(field).toBeFocused()
  await expect(find.getByRole("button", { name: "Next match" })).toBeDisabled()
  await page.keyboard.type("evidence")
  const lit = () =>
    page.evaluate(() => ({
      all: ["vxs-find", "vxs-find-current"].reduce((total, name) => total + (CSS.highlights.get(name)?.size ?? 0), 0),
      current: [...(CSS.highlights.get("vxs-find-current") ?? [])].map((range) => {
        const rect = (range as Range).getBoundingClientRect()
        return Math.round(rect.top + rect.left)
      }),
      outside: [...(CSS.highlights.get("vxs-find") ?? [])].filter(
        (range) => !(range as Range).startContainer.parentElement?.closest("[data-vector-session-conversation]"),
      ).length,
    }))
  // The colours are there only while the bar is, and the text inherits them from the transcript: as rules of every
  // element they make each scroll step more work.
  const colour = () =>
    page
      .locator("[data-message-id]")
      .first()
      .evaluate((element) =>
        ["vxs-find", "vxs-find-current"].map(
          (name) => getComputedStyle(element, `::highlight(${name})`).backgroundColor,
        ),
      )
  await expect(page.locator("html")).toHaveAttribute("data-vxs-finding", "")
  expect(await colour()).toEqual(["rgba(214, 169, 92, 0.22)", "rgba(214, 169, 92, 0.45)"])
  const first = await lit()
  // The sidebar's "Warn on review model evidence" and the header's title are no matches.
  expect(first.outside).toBe(0)
  expect(first.all).toBeGreaterThan(3)
  expect(first.current).toHaveLength(1)
  await page.keyboard.press("Enter")
  const second = await lit()
  expect(second.current).not.toEqual(first.current)
  await page.keyboard.press("Shift+Enter")
  expect((await lit()).current).toEqual(first.current)
  // The two arrow buttons do the same, from the mouse and the keyboard.
  const next = find.getByRole("button", { name: "Next match" })
  const previous = find.getByRole("button", { name: "Previous match" })
  for (const press of ["click", "Enter"]) {
    await (press === "click" ? next.click() : next.press(press))
    expect((await lit()).current).toEqual(second.current)
    await (press === "click" ? previous.click() : previous.press(press))
    expect((await lit()).current).toEqual(first.current)
  }
  await field.fill("no such words")
  await expect(page.getByText("No chat matches")).toBeVisible()
  await field.fill("a-b (")
  await expect(find.getByRole("button", { name: "Previous match" })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(find).toHaveCount(0)
  await expect(box).toBeFocused()
  expect((await lit()).all).toBe(0)
  expect(await colour()).toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"])
})

test("find: closed by keyboard, it hands the keyboard to the message box when nothing had it before", async ({
  page,
}) => {
  await open(page)
  const find = page.getByRole("search", { name: "Find in chat" })
  for (const close of ["Enter", "Escape"]) {
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await page.keyboard.press("ControlOrMeta+f")
    await expect(find.getByRole("searchbox")).toBeFocused()
    if (close === "Enter") await find.getByRole("button", { name: "Close find" }).focus()
    await page.keyboard.press(close)
    await expect(find).toHaveCount(0)
    await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
  }
})

test("find: Escape closes a menu opened beside the bar first, then the bar", async ({ page }) => {
  await open(page)
  await page.keyboard.press("ControlOrMeta+f")
  const find = page.getByRole("search", { name: "Find in chat" })
  await expect(find.getByRole("searchbox")).toBeFocused()
  const panels = page.getByRole("button", { name: "Panels", exact: true })
  await panels.click()
  await expect(page.getByRole("menu")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(find).toBeVisible()
  await expect(panels).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(find).toHaveCount(0)
})

test("find: a match inside a very long message comes on screen itself", async ({ page }) => {
  const live: { say?: (text: string) => void } = {}
  await open(page, { long: "zebra", live })
  const box = page.locator('[data-component="prompt-input"]')
  await page.keyboard.press("ControlOrMeta+f")
  const find = page.getByRole("search", { name: "Find in chat" })
  await find.getByRole("searchbox").fill("zebra")
  const shown = () =>
    page.evaluate(() => {
      const range = [...(CSS.highlights.get("vxs-find-current") ?? [])][0] as Range | undefined
      const rect = range?.getBoundingClientRect()
      const chat = document.querySelector("[data-vector-session-conversation]")!.getBoundingClientRect()
      return !!rect && rect.top >= chat.top && rect.bottom <= chat.bottom
    })
  // On a slow computer the chat, which follows its end, would take the reader back down after the jump.
  const computer = await page.context().newCDPSession(page)
  await computer.send("Emulation.setCPUThrottlingRate", { rate: 5 })
  for (const key of ["Enter", "Enter", "Shift+Enter", "Enter"]) {
    await page.keyboard.press(key)
    await expect.poll(shown).toBe(true)
  }
  await computer.send("Emulation.setCPUThrottlingRate", { rate: 1 })
  // Nor do the agent's next words. The first match is a long way above them.
  await page.keyboard.press("Shift+Enter")
  await expect.poll(shown).toBe(true)
  for (const count of [6, 12]) {
    const words = `The agent goes on, ${count}.`
    live.say?.(`${words}\n\n`.repeat(count))
    await expect(page.getByText(words).first()).toBeAttached()
    expect(await shown()).toBe(true)
  }
  // A reader who went on in the message box stays there when the bar closes.
  await box.click()
  await page.keyboard.type("next")
  await page.keyboard.press("Escape")
  await expect(find).toHaveCount(0)
  await expect(box).toBeFocused()
})

test("a narrow window holds every dialog, and the find bar stays in the chat", async ({ page }) => {
  await open(page, { github: { state: "repos" } }, { width: 480 })
  for (const [row, name] of [
    ["Share publicly…", "share"],
    ["Fork…", "fork"],
    ["Push to GitHub…", "push"],
    ["Delete…", "delete"],
  ] as const) {
    await pick(page, row)
    const box = await dialog(page, name).boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(480)
    expect(box!.y + box!.height).toBeLessThanOrEqual(860)
    await page.keyboard.press("Escape")
    await expect(dialog(page, name)).toHaveCount(0)
  }
  await page.keyboard.press("ControlOrMeta+f")
  const bar = await page.getByRole("search", { name: "Find in chat" }).boundingBox()
  expect(bar!.x).toBeGreaterThanOrEqual(0)
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(480)
})

for (const sidebar of [228, 460])
  test(`beside a ${sidebar} px sidebar the find bar and the status popover stay over the chat`, async ({ page }) => {
    await open(page, {}, { width: 1200, sidebar })
    const inside = async (part: Locator) => {
      const box = (await part.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(sidebar)
      expect(box.x + box.width).toBeLessThanOrEqual(1200)
    }
    await page.keyboard.press("ControlOrMeta+f")
    const find = page.getByRole("search", { name: "Find in chat" })
    await find.getByRole("searchbox").fill("evidence")
    await inside(find)
    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "Status: Ready. Server configurations" }).click()
    const status = page.locator("[data-vxs-status-popover]")
    await expect(status).toBeVisible()
    await inside(status)
  })

test("flag off: today's dialogs, find bar and header stay", async ({ page }) => {
  await open(page, { oldLinks: OLD_LINKS }, { on: false })
  await page.locator('[aria-label="More options"]:visible').first().click()
  await expect(page.getByRole("menuitem", { name: "Fork…" })).toHaveCount(0)
  await page.getByRole("menuitem", { name: "Delete" }).click()
  await expect(page.getByRole("dialog")).toContainText("Warn on review model evidence")
  await expect(page.locator("[data-vxs-session-dialog]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  const box = page.locator('[data-component="prompt-input"]')
  for (const [command, words] of [
    ["fork", "Run the full app test suite and fix what fails."],
    ["share", "Included transcript"],
  ] as const) {
    await box.click()
    await page.keyboard.type(`/${command}`)
    await expect(page.locator(`[data-slash-id="session.${command}"]`).first()).toBeVisible()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toContainText(words, { ignoreCase: true })
    await expect(page.locator("[data-vxs-session-dialog]")).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
  }
  await page.keyboard.press("ControlOrMeta+f")
  await expect(page.getByPlaceholder("Search chat")).toBeFocused()
  await expect(page.locator("[data-vxs-find], [data-vxs-part='header-status']")).toHaveCount(0)
})
