// The search palette (U23, U43A.4): how it opens, what it finds, what a row does, and where the focus goes. Fakes only
// (e2e/tools/signature-scenarios/search.ts).
// Run: bunx playwright test e2e/signature/palette.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import artifactsScenario, { ARTIFACTS_KEY, HIDDEN, RENAMES, STACK_ID } from "../tools/signature-scenarios/artifacts"
import scenario from "../tools/signature-scenarios/search"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Options = NonNullable<Parameters<typeof scenario>[0]>

async function open(
  page: Page,
  options: Options = {},
  seed: {
    on?: boolean
    path?: string
    settings?: Record<string, unknown>
    width?: number
    storage?: Record<string, string>
  } = {},
) {
  const setup = scenario(options)
  await page.setViewportSize({ width: seed.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: seed.on, settings: seed.settings, storage: { ...setup.storage, ...seed.storage } })
  await page.goto(seed.path ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" })
const field = (page: Page) => palette(page).getByRole("combobox")
const group = (page: Page, name: string) => palette(page).getByRole("group", { name, exact: true })
const selected = (page: Page) => palette(page).locator('[role="option"][aria-selected="true"]')
const editor = (page: Page) => page.locator('[data-component="prompt-input"]')

async function search(page: Page, text: string) {
  await page.keyboard.press("Meta+k")
  await expect(field(page)).toBeFocused()
  await page.keyboard.type(text)
}

test("⌘K, ⌘P, ⌘⇧P, /open and the sidebar's Search open it, and Escape gives the focus back", async ({ page }) => {
  await open(page)
  await editor(page).click()
  await page.keyboard.type("half a thought")
  for (const keys of ["Meta+k", "Meta+p", "Meta+Shift+p"]) {
    await page.keyboard.press(keys)
    await expect(field(page)).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(palette(page)).toHaveCount(0)
    await expect(editor(page)).toBeFocused()
  }
  await expect(editor(page)).toHaveText("half a thought")
  await page.locator('[data-tour="tour-search"]').click()
  await expect(field(page)).toBeFocused()
  // The same keys close it.
  await page.keyboard.press("Meta+k")
  await expect(palette(page)).toHaveCount(0)
})

test("nothing typed: the common commands, the first selected, and the app's shortcuts wait", async ({ page }) => {
  await open(page)
  await page.keyboard.press("Meta+k")
  await expect(group(page, "Commands").getByRole("option")).toContainText([
    "New session",
    "Previous session",
    "Next session",
    "Toggle terminal",
    "Toggle review",
  ])
  // The name and the key Settings › Keyboard shortcuts gives it, also where the open session registers its own.
  await expect(selected(page)).toHaveText(/^New session.*⌘N$/)
  expect(await field(page).getAttribute("aria-activedescendant")).toBe(await selected(page).getAttribute("id"))
  await page.keyboard.press("ArrowUp")
  await expect(selected(page)).toContainText("Toggle review")
  await page.keyboard.press("ArrowDown")
  await expect(selected(page)).toContainText("New session")
  const sidebar = page.locator('[data-tour="tour-search"]')
  await page.keyboard.press("Meta+b")
  await expect(sidebar).toBeVisible()
  await page.keyboard.press("Escape")
  await page.keyboard.press("Meta+b")
  await expect(sidebar).toHaveCount(0)
})

test("a word finds commands, files, sessions and Settings, in that order", async ({ page }) => {
  await open(page)
  await search(page, "model")
  await expect(group(page, "Settings").getByRole("option").first()).toContainText("Default models")
  await expect(palette(page).locator('[data-slot="heading"]')).toHaveText(["Commands", "Files", "Sessions", "Settings"])
  await expect(group(page, "Commands").getByRole("option").first()).toContainText("Choose model")
  await expect(group(page, "Files").getByRole("option")).toHaveCount(3)
  const sessions = group(page, "Sessions").getByRole("option")
  await expect(sessions).toHaveCount(2)
  await expect(sessions.nth(1)).toContainText("Pick a default model for subagents")
  await expect(sessions.nth(1)).toContainText("vector-codium")
  await expect(palette(page).getByRole("status")).toHaveText(/^\d+ results$/)
})

test("“use” finds the computer rows, and the cloud row takes the draft with it", async ({ page }) => {
  await open(page, { hands: {}, engineHands: { available: true }, cloud: {} })
  await editor(page).click()
  await page.keyboard.type("tidy my notes")
  await search(page, "use")
  const rows = group(page, "Commands").getByRole("option")
  await expect(rows).toContainText(["Let Vector use your computer", "Run on your cloud computer", "Toggle Browser"])
  await expect(rows.first().locator("svg")).toHaveCount(1)
  await rows.nth(1).click()
  await expect(palette(page)).toHaveCount(0)
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue("tidy my notes")
})

test("a command of your own is found, and picking it writes it in the message box", async ({ page }) => {
  await open(page, { yours: [{ name: "tickets", description: "Read a ticket", source: "mcp" }] })
  await search(page, "ticket")
  await expect(selected(page)).toContainText("/tickets")
  await page.keyboard.press("Enter")
  await expect(editor(page)).toHaveText(/^\/tickets\s*$/)
  await expect(editor(page)).toBeFocused()
})

test("a file opens as a tab, stands among the recent ones, and ⌘P keeps to files", async ({ page }) => {
  await open(page)
  await search(page, "ai-review")
  await group(page, "Files").getByRole("option", { name: "ai-review.ts" }).click()
  await expect(page.locator('[data-vxs-part="panel-file"]')).toContainText("ai-review.ts")
  await page.keyboard.press("Meta+k")
  await expect(group(page, "Files").getByRole("option")).toHaveCount(1)
  await page.keyboard.press("Meta+p")
  await expect(field(page)).toHaveAttribute("placeholder", "Search files")
  await expect(palette(page).locator('[data-slot="heading"]')).toHaveText(["Files"])
  await expect(group(page, "Files").getByRole("option")).toContainText(["ai-review.ts", "README.md", "package.json"])
  await page.keyboard.type("icon")
  await expect(group(page, "Files").getByRole("option")).toHaveCount(1)
  await palette(page).getByRole("button", { name: "Search everything" }).click()
  await expect(field(page)).toBeFocused()
  await expect(palette(page).getByRole("button", { name: "Search everything" })).toHaveCount(0)
})

test("a slow answer to an older question never replaces the newer one", async ({ page }) => {
  await open(page, { delay: { m: 900 } })
  await page.keyboard.press("Meta+k")
  await expect(field(page)).toBeFocused()
  const late = page.waitForResponse((response) => /\/find\/file\?.*query=m(&|$)/.test(response.url()))
  const asked = page.waitForRequest((request) => /\/find\/file\?.*query=m(&|$)/.test(request.url()))
  await page.keyboard.type("m")
  await asked
  await page.keyboard.type("odels")
  // The second one only the newer answer has.
  const files = group(page, "Files").getByRole("option")
  await expect(files).toContainText(["models.tsx", "modal-stack.ts"])
  await late
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)))
  await expect(files).toContainText(["models.tsx", "modal-stack.ts"])
})

test("files do not wait for the sessions, and it says that it is still searching", async ({ page }) => {
  await open(page, { slowList: 5_000 })
  await search(page, "models")
  await expect(group(page, "Files").getByRole("option")).toHaveCount(2, { timeout: 3_000 })
  await field(page).fill("zzzz")
  await expect(palette(page).getByRole("status")).toHaveText("Searching…")
  await expect(palette(page).getByRole("status")).toHaveText("No results found")
})

test("a command that moves no focus gives it back to the message box", async ({ page }) => {
  await open(page)
  await editor(page).click()
  await search(page, "toggle sidebar")
  await page.keyboard.press("Enter")
  await expect(palette(page)).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
})

test("a session opens, an archived one says so, and a repository that cannot be read is told", async ({ page }) => {
  await open(page, { brokenList: true })
  await search(page, "rename review")
  await expect(selected(page)).toContainText("Archived")
  await expect(palette(page)).toContainText("Couldn’t read every session.")
  await field(page).fill("recheck keyboard")
  await expect(selected(page)).toContainText("Recheck keyboard focus")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/session\/ses_recheck$/)
  await expect(palette(page)).toHaveCount(0)
})

test("a Settings row opens its page, and nothing found says so", async ({ page }) => {
  await open(page)
  await search(page, "schedules")
  await group(page, "Settings").getByRole("option").filter({ hasText: "Settings › GitHub" }).first().click()
  await expect(page).toHaveURL(/\/place\/settings\/github\//)
  // Outside a session it finds everything but files.
  await search(page, "review")
  await expect(group(page, "Sessions").getByRole("option").first()).toBeVisible()
  await expect(group(page, "Files")).toHaveCount(0)
  await field(page).fill("zzzz")
  await expect(palette(page).locator('[data-slot="none"]')).toHaveText("No results found")
  await expect(palette(page).getByRole("status")).toHaveText("No results found")
  expect(await field(page).getAttribute("aria-activedescendant")).toBeNull()
})

test("a shortcut the person gave to today's search opens it, and ⌘K then does not", async ({ page }) => {
  await open(page, {}, { settings: { keybinds: { "file.open": "mod+j" } } })
  await page.keyboard.press("Meta+k")
  await expect(palette(page)).toHaveCount(0)
  await page.keyboard.press("Meta+j")
  await expect(field(page)).toBeFocused()
})

test("it stays inside a narrow window", async ({ page }) => {
  await open(page, {}, { width: 760 })
  await search(page, "model")
  const box = (await palette(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(760)
  await expect(group(page, "Files").getByRole("option").first()).toBeVisible()
  const wide = await palette(page)
    .locator('[data-slot="results"]')
    .evaluate((list) => list.scrollWidth - list.clientWidth)
  expect(wide).toBeLessThanOrEqual(0)
})

for (const width of [228, 460])
  test(`with the sidebar at ${width} it stands in the middle of the stage`, async ({ page }) => {
    await open(page, {}, { storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width }) } })
    await search(page, "model")
    await expect(group(page, "Files").getByRole("option").first()).toBeVisible()
    const box = (await palette(page).boundingBox())!
    expect(box.width).toBe(640)
    expect(Math.abs(box.x + box.width / 2 - (width + (1520 - width) / 2))).toBeLessThanOrEqual(1)
  })

test("with the switch off, ⌘K opens today's search", async ({ page }) => {
  await open(page, {}, { on: false })
  await page.keyboard.press("Meta+k")
  await expect(page.getByPlaceholder("Search files, commands, and sessions")).toBeVisible()
  await expect(page.locator('[data-vxs-screen="palette"]')).toHaveCount(0)
})

test("an artifact opens in its own session's pane, under the name the person gave it", async ({ page }) => {
  const setup = artifactsScenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    storage: { ...setup.storage, [ARTIFACTS_KEY]: JSON.stringify({ titles: RENAMES, hidden: HIDDEN }) },
  })
  await page.goto("/")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await search(page, "card breakpoints")
  await expect(group(page, "Artifacts").getByRole("option")).toHaveCount(1)
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(new RegExp(`/session/${STACK_ID}$`))
  await expect(page.locator('[data-vxs-screen="artifacts"]')).toContainText("Card breakpoints")
  await expect(palette(page)).toHaveCount(0)
})

test("the board's word finds Model servers, and the row leads to Vector Local in Settings", async ({ page }) => {
  await open(page)
  await page.keyboard.press("Meta+k")
  await field(page).fill("model")
  const row = page.locator("[data-vxs-palette]").getByRole("option", { name: /^Model servers/ })
  await expect(row).toContainText("Settings › Vector Local")
  await row.click()
  await expect(page).toHaveURL(/\/place\/settings\/local\//)
  await expect(
    page.locator('[data-vxs-settings="content"]').getByRole("heading", { name: "Vector Local" }),
  ).toBeVisible()
})

for (const [word, name, way, address, heading] of [
  ["model", "Automatic model routing", "Settings › General › Verified completion", "general", "Verified completion"],
  ["motion", "Reduced motion", "Settings › Accessibility › Display and motion", "accessibility", "Display and motion"],
] as const) {
  test(`${name} is found by its own name, and leads to its section`, async ({ page }) => {
    await open(page)
    await search(page, word)
    const row = group(page, "Settings").getByRole("option").filter({ hasText: name })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(way)
    await row.click()
    await expect(page).toHaveURL(new RegExp(`/place/settings/${address}/`))
    const content = page.locator('[data-vxs-settings="content"]')
    await expect(content.getByRole("heading", { name: heading, exact: true })).toBeFocused()
    await expect(content.getByText(name, { exact: true })).toBeInViewport()
  })
}
