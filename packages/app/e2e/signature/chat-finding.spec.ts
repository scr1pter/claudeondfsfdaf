// What a Vectorscope review found, in the conversation it was started from (Chat board; FRAME 6.6): the finding under the
// review's row, and what can be done with it. Nothing here reaches a real agent, GitHub or model.
// Run: bunx playwright test e2e/signature/chat-finding.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, minutes, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import conversation, { AI_REVIEW, STALE } from "../tools/signature-scenarios/conversation"
import changes from "../tools/signature-scenarios/changes"
import { routeReviews, type SampleFinding, type SampleReview } from "../tools/signature-scenarios/reviews"
import { seedSignature } from "./flag"

const LINES = Array.from({ length: 160 }, (_, index) => (index === 146 ? '      : "checked"' : `// ${index + 1}`))
const FIXED = LINES.with(146, '      : verified.at < ctx.head.committedAt ? "stale" : "checked"')

async function open(page: Page, input: { findings?: (string | SampleFinding)[]; setup?: Scenario } = {}) {
  const setup = input.setup ?? conversation({ header: true })
  const state = { file: LINES.join("\n") + "\n", written: [] as { path: string; content: string }[] }
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (input.findings) {
    const run: SampleReview = { id: "ses_scope_1", startedAt: minutes(29), findings: input.findings }
    await routeReviews(page, WARN_ID, () => [run])
  }
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  await page.route(/\/file\/content(?:\?|$)/, (route) =>
    route.fulfill({ headers, json: { type: "text", content: state.file } }),
  )
  await page.route(/\/file\/write(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 204, headers })
    const body = route.request().postDataJSON() as { path: string; content: string }
    state.written.push(body)
    state.file = body.content
    return route.fulfill({ headers, json: true })
  })
  await page.addInitScript(() => {
    const calls: unknown[] = []
    Reflect.set(window, "calls", calls)
    Reflect.set(window, "api", {
      ...(Reflect.get(window, "api") as object | undefined),
      repoRules: {
        save: async (rule: unknown) => (calls.push(["save", rule]), { id: "rule_1" }),
        remove: async (id: string) => void calls.push(["remove", id]),
      },
    })
    window.addEventListener("vector:delegate-parallel", (event) => calls.push((event as CustomEvent).detail))
  })
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return state
}

const calls = (page: Page) => page.evaluate(() => Reflect.get(window, "calls") as unknown[])
const cards = (page: Page) =>
  page.locator("[data-vxs-transcript]").getByRole("article", { name: /^Vectorscope finding/ })
const button = (page: Page, name: string) => cards(page).first().getByRole("button", { name, exact: true })

test("the finding stands under its review, in the board's words", async ({ page }) => {
  await open(page)
  await expect(cards(page)).toHaveCount(1)
  await expect(cards(page)).toHaveAccessibleName("Vectorscope finding, Concern: Stale evidence is labelled as checked")
  await expect(cards(page)).toHaveText(
    [
      "Vectorscope·Concern",
      "bugDouble-checked",
      "Stale evidence is labelled as checked",
      `${AI_REVIEW}:147outside the changed lines`,
      STALE.body,
      'Suggested change−      : "checked"',
      '+      : verified.at < ctx.head.committedAt ? "stale" : "checked"',
      "Apply fixAsk the agentFix in a new workspaceDismiss",
    ].join(""),
  )
})

test("Apply fix writes the reviewed lines once, and stays applied after a reload", async ({ page }) => {
  const state = await open(page)
  await button(page, "Apply fix").click()
  await expect(button(page, "Fix applied")).toBeVisible()
  expect(state.written).toEqual([{ path: AI_REVIEW, content: `${FIXED.join("\n")}\n` }])
  // Pressed again, it writes nothing.
  await expect(button(page, "Fix applied")).toBeFocused()
  await page.keyboard.press("Enter")
  await page.reload()
  await expect(button(page, "Fix applied")).toBeVisible()
  expect(state.written).toHaveLength(1)
})

test("a fix whose lines have changed since is not applied, and the card says so", async ({ page }) => {
  const state = await open(page)
  state.file = LINES.with(146, '      : "fresh"').join("\n")
  await button(page, "Apply fix").click()
  await expect(cards(page).getByRole("status")).toHaveText(
    "Those lines changed since the review, so the fix was not applied.",
  )
  await expect(button(page, "Apply fix")).toBeVisible()
  expect(state.written).toEqual([])
})

test("what a review cannot vouch for is not offered: no fix without the lines it replaces, no chip unchecked", async ({
  page,
}) => {
  await open(page, { findings: [{ ...STALE, quotes: undefined, verified: false }] })
  await expect(button(page, "Ask the agent")).toBeVisible()
  await expect(button(page, "Apply fix")).toHaveCount(0)
  await expect(cards(page).getByText("Double-checked")).toHaveCount(0)
})

test("Ask the agent puts the finding in this conversation's message box, and the person sends it", async ({ page }) => {
  await open(page)
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().includes(`/session/${WARN_ID}/prompt_async`)) return
    const body = request.postDataJSON() as { parts: { text?: string }[] }
    sent.push(body.parts.map((part) => part.text ?? "").join(""))
  })
  await button(page, "Ask the agent").click()
  const box = page.locator('[data-component="prompt-input"]')
  await expect(box).toBeFocused()
  await expect(box).toContainText("Vectorscope found a problem in the uncommitted changes in this checkout.")
  expect(sent).toEqual([])
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect.poll(() => sent).toHaveLength(1)
  expect(sent[0]).toContain(`concern · bug · ${AI_REVIEW}:147`)
})

test("a held Enter asks once and sends nothing, and a message box that takes commands gets a message", async ({
  page,
}) => {
  await open(page)
  const posts: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && path.startsWith(`/session/${WARN_ID}/`)) posts.push(path.split("/").at(-1)!)
  })
  const box = page.locator('[data-component="prompt-input"]')
  const speed = page.getByRole("button", { name: /^Speed/ })
  await expect(speed).toBeVisible()
  await box.click()
  await page.keyboard.type("!")
  // A command has no speed.
  await expect(speed).toHaveCount(0)
  await button(page, "Ask the agent").focus()
  // The second and third are what the keyboard repeats while the key is down.
  for (const _ of [1, 2, 3]) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(box).toContainText("Vectorscope found a problem")
  await expect(speed).toBeVisible()
  await page.waitForTimeout(500)
  // A second press would find the box taken and open a new task.
  await expect(page).toHaveURL(new RegExp(`/session/${WARN_ID}$`))
  expect((await box.innerText()).split("Vectorscope found a problem")).toHaveLength(2)
  expect(posts).toEqual([])
  await page.getByRole("button", { name: "Send", exact: true }).click()
  await expect.poll(() => posts).toContain("prompt_async")
  expect(posts).not.toContain("shell")
})

test("Fix in a new workspace hands the finding to the launcher", async ({ page }) => {
  await open(page)
  await button(page, "Fix in a new workspace").click()
  const [handed] = (await calls(page)) as { missions: string[] }[]
  expect(handed!.missions).toHaveLength(1)
  expect(handed!.missions[0]).toContain(
    "Fix a problem Vectorscope found in the uncommitted changes in this repository.",
  )
})

test("Dismiss by keyboard: the finding stays struck out, also after a reload, until Undo", async ({ page }) => {
  await open(page)
  await button(page, "Dismiss").focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem")).toHaveText([
    "Not a bug",
    "Intended behaviour",
    "Fixed elsewhere",
    "Won't fix now",
    /^Don't flag this again/,
  ])
  await expect(page.getByRole("menuitem").first()).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(cards(page)).toHaveAccessibleName(/, dismissed$/)
  await expect(cards(page)).toContainText("Dismissed · Not a bug")
  await expect(button(page, "Undo")).toBeFocused()
  await expect(button(page, "Apply fix")).toHaveCount(0)
  // The key that chose the reason, still held down, does not press Undo.
  await button(page, "Undo").evaluate((undo) => {
    const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true })
    if (undo.dispatchEvent(held)) (undo as HTMLElement).click()
  })
  await expect(cards(page)).toContainText("Dismissed · Not a bug")
  await page.reload()
  await expect(cards(page)).toContainText("Dismissed · Not a bug")
  await button(page, "Undo").focus()
  await page.keyboard.press("Enter")
  await expect(button(page, "Dismiss")).toBeFocused()
  await expect(cards(page)).toHaveAccessibleName(/checked$/)
})

test("Don't flag this again saves a rule, and Undo takes it back, also after a reload", async ({ page }) => {
  await open(page)
  const dismiss = async () => {
    await button(page, "Dismiss").click()
    await page.getByRole("menuitem", { name: /^Don't flag this again/ }).click()
    await expect(cards(page)).toContainText("Won't be flagged again · saved to .vector/RULES.md")
  }
  await dismiss()
  await button(page, "Undo").click()
  await expect(button(page, "Dismiss")).toBeVisible()
  expect(await calls(page)).toEqual([
    ["save", expect.objectContaining({ filePatterns: [AI_REVIEW], description: expect.stringContaining(STALE.title) })],
    ["remove", "rule_1"],
  ])
  await dismiss()
  await page.reload()
  await expect(cards(page)).toContainText("Won't be flagged again · saved to .vector/RULES.md")
  await button(page, "Undo").click()
  await expect(button(page, "Dismiss")).toBeVisible()
  expect(await calls(page)).toEqual([["remove", "rule_1"]])
})

test("an action that ends after the conversation was left is still there on the way back", async ({ page }) => {
  await open(page)
  const written = Promise.withResolvers<void>()
  await page.route(/\/file\/write(?:\?|$)/, async (route) => {
    if (route.request().method() === "POST") await written.promise
    await route.fallback()
  })
  await button(page, "Apply fix").click()
  const sidebar = page.locator("[data-vxs-sidebar]")
  await sidebar.getByText("Shorten Windows installer progress copy").first().click()
  await expect(cards(page)).toHaveCount(0)
  written.resolve()
  await page.waitForTimeout(500)
  await sidebar.getByRole("button", { name: "Back", exact: true }).click()
  await expect(button(page, "Fix applied")).toBeVisible()
})

test("its place opens the file in Changes", async ({ page }) => {
  await open(page, { setup: changes({ chat: true }) })
  await cards(page)
    .getByRole("button", { name: `${AI_REVIEW}:147` })
    .click()
  await expect(page.locator('#review-panel [data-slot="session-review-v2-file-header"]')).toContainText("ai-review.ts")
  await expect(page.locator("#review-panel")).toContainText("unmodified lines")
})

test("a long review shows its three gravest findings, and the rest when asked", async ({ page }) => {
  await open(page, {
    findings: ["One", "Two", "Three", "Four"].map((title, index) => ({
      title,
      id: `F${index}`,
      severity: index === 3 ? ("blocking" as const) : ("concern" as const),
    })),
  })
  const titles = () => cards(page).getByRole("heading")
  await expect(titles()).toHaveText(["Four", "One", "Two"])
  await page.getByRole("button", { name: "Show 1 more finding" }).focus()
  await page.keyboard.press("Enter")
  await expect(titles()).toHaveText(["Four", "One", "Two", "Three"])
  await expect(cards(page).last().getByRole("button").first()).toBeFocused()
})

test("in a narrow window the finding is as wide as the conversation, dismissed or not", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 })
  await open(page)
  const widths = () =>
    cards(page).evaluate((card) => [
      Math.round(card.getBoundingClientRect().width),
      card.closest("[data-slot=session-turn-message-container]")!.clientWidth,
    ])
  const [width, room] = await widths()
  expect(width).toBe(room)
  await button(page, "Dismiss").click()
  await page.getByRole("menuitem", { name: "Not a bug" }).click()
  await expect(cards(page)).toContainText("Dismissed · Not a bug")
  expect(await widths()).toEqual([room, room])
})
