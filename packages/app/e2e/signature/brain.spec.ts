// The Memory page (U29A) over a small engine that keeps what the page changes (signature-scenarios/brain.ts).
// Backups go through a fake bridge in the page; nothing leaves this machine.
// Run: bunx playwright test e2e/signature/brain.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/brain"
import { settingsSample } from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

type Input = NonNullable<Parameters<typeof scenario>[0]> & { tab?: string }

async function open(page: Page, input: Input = {}) {
  const sample = settingsSample("more")
  const { tab, ...options } = input
  const setup = scenario({ settings: "memory", board: "more", ...sample.scenarioOptions, ...options })
  await page.setViewportSize({ width: 1520, height: 900 })
  // The sample's ages are counted from its own clock.
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: { ...setup.storage, ...sample.storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(brain(page)).toBeVisible()
  if (tab) await page.getByRole("tab", { name: tab }).first().click()
}

const brain = (page: Page) => page.locator("[data-vxs-brain]")
const says = (page: Page, text: string | RegExp) => expect(brain(page).locator('[data-brain="status"]')).toContainText(text)
const entry = (page: Page, text: string) => brain(page).getByRole("article", { name: text })

test("tabs: arrow keys move and select, and the counts say what waits", async ({ page }) => {
  await open(page)
  const memory = page.getByRole("tab", { name: /^Memory/ })
  await expect(memory).toHaveAttribute("aria-selected", "true")
  await expect(memory).toContainText("2")
  await memory.focus()
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("tab", { name: /^Skills/ })).toBeFocused()
  await expect(brain(page)).toHaveAttribute("data-tab", "skills")
  await page.keyboard.press("End")
  await expect(brain(page)).toHaveAttribute("data-tab", "backup")
  await page.keyboard.press("ArrowRight")
  await expect(memory).toBeFocused()
})

test("memory: approve, reject, remember, search and forget", async ({ page }) => {
  await open(page)
  const typecheck = entry(page, "Run bun typecheck from the package folder, not the root")
  await expect(typecheck).toContainText("From what you typed · 2d")
  await typecheck.getByRole("button", { name: "Approve" }).click()
  await says(page, "Approved. Vector will use it.")
  await entry(page, "Windows tests need --timeout 30000").getByRole("button", { name: "Reject" }).click()
  await says(page, "Rejected and forgotten.")
  await expect(entry(page, "Windows tests need --timeout 30000")).toHaveCount(0)

  const field = brain(page).getByRole("textbox", { name: "New memory" })
  await field.fill("Write release notes in the past tense")
  await field.press("Enter")
  await expect(field).toHaveValue("")
  const added = entry(page, "Write release notes in the past tense")
  await expect(added).toContainText("Added by you")

  // What the engine refuses stays in the box, with its reason.
  await field.fill("the secret is hidden")
  await field.press("Enter")
  await expect(brain(page).getByRole("alert").filter({ hasText: "looks like a secret" })).toBeVisible()
  await expect(field).toHaveValue("the secret is hidden")

  await brain(page).getByRole("searchbox", { name: "Search memory" }).fill("past tense")
  await expect(entry(page, "Release notes live in docs/vector/release/")).toHaveCount(0)
  await added.hover()
  await added.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Forget…" }).click()
  await expect(added.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(added.getByRole("button", { name: "Cancel" })).toHaveCount(0)
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  await added.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Forget…" }).click()
  await added.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(brain(page).getByText("Nothing in memory matches.")).toBeVisible()
})

test("memory: an entry's words are text, never markup", async ({ page }) => {
  await open(page)
  const field = brain(page).getByRole("textbox", { name: "New memory" })
  await field.fill('<img src=x onerror="window.__ran = true"> stays text')
  await field.press("Enter")
  await expect(brain(page).getByText('<img src=x onerror="window.__ran = true"> stays text')).toBeVisible()
  expect(await page.evaluate(() => "__ran" in window)).toBe(false)
})

test("memory: use in reviews asks before it changes", async ({ page }) => {
  await open(page)
  const control = brain(page).getByRole("switch", { name: "Use in reviews" })
  await expect(control).toBeEnabled()
  await expect(control).not.toBeChecked()
  await control.press("Space")
  await brain(page).getByRole("button", { name: "Use them", exact: true }).click()
  await expect(control).toBeChecked()
})

test("memory: a file you import waits for your review, and a backup of it can be exported", async ({ page }) => {
  await open(page)
  await brain(page)
    .getByLabel("Import memory from a file")
    .setInputFiles({ name: "memory.md", mimeType: "text/markdown", buffer: Buffer.from("- Imported from a sample file") })
  await expect(entry(page, "Imported from a sample file")).toBeVisible()
  await brain(page).getByRole("button", { name: /^Approve all/ }).click()
  await expect(brain(page).getByText("Vector uses them now.")).toBeVisible()
  const download = page.waitForEvent("download")
  await brain(page).getByRole("button", { name: "Export as JSON" }).click()
  expect((await download).suggestedFilename()).toMatch(/\.json$/)
})

test("skills: approve a draft, and the row takes its place in use", async ({ page }) => {
  await open(page, { tab: "Skills" })
  await brain(page).getByRole("button", { name: "Approve", exact: true }).click()
  await says(page, /Approved/)
  await expect(page.getByRole("tab", { name: /^Skills/ })).not.toContainText("1")
})

test("workflow insights: the mode and the reset are saved", async ({ page }) => {
  await open(page, { tab: "Workflow insights" })
  await expect(brain(page).getByRole("table")).toContainText("Balanced · solo · Codium Auto")
  await brain(page).getByText("Off", { exact: true }).click()
  await expect(brain(page).getByRole("switch", { name: "Explore cheaper settings" })).toBeDisabled()
  await brain(page).getByRole("button", { name: "Reset", exact: true }).click()
  await brain(page).locator('[data-brain="confirm"]').getByRole("button", { name: "Reset", exact: true }).click()
  await expect(brain(page).getByRole("table")).not.toContainText("Balanced")
})

test("documents: open one, edit a record, keep the suggestions, go back", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Review 6" }).click()
  const record = brain(page).locator('[data-record="r3n8w5t2h6v9a"]')
  await record.getByRole("button", { name: "Edit" }).click()
  const box = record.getByRole("textbox", { name: "Edit record" })
  await expect(box).toBeFocused()
  await box.fill("Brain helpers have their own share.")
  await record.getByRole("button", { name: "Save" }).click()
  await expect(record).toContainText("Brain helpers have their own share.")
  await expect(record).toContainText("Edited by you")
  await expect(record.getByRole("button", { name: "Edit" })).toBeFocused()

  await brain(page).getByRole("button", { name: "Keep all" }).click()
  await expect(brain(page).getByText(/suggestions from/)).toHaveCount(0)

  await page.getByRole("tab", { name: "Pages" }).click()
  await brain(page).getByRole("spinbutton", { name: /Page/ }).fill("7")
  await page.keyboard.press("Enter")
  await expect(brain(page).locator("mark")).toContainText("Plus includes four smaller models")

  await brain(page).getByRole("button", { name: "All documents" }).click()
  await expect(brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true })).toBeFocused()
})

test("documents: nothing is sent to a model before the preview and Send", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/distill")) sent.push(request.url())
  })
  const helper = brain(page).locator('[data-helper="documents"]')
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  const send = helper.getByRole("button", { name: "Send these documents to the model" })
  await expect(helper).toContainText("Runs on Codium Auto (Codium).")
  // Codium has not been allowed yet, so sending stops at that check.
  await send.click()
  await expect(helper).toContainText("Prepare a new preview")
  expect(sent).toEqual([])

  await brain(page).getByRole("switch", { name: "Use Codium for Brain helpers" }).press("Space")
  await says(page, "Saved in your personal Brain settings.")
  await helper.getByRole("button", { name: "Prepare the preview" }).click()
  await send.click()
  await expect(helper).toContainText("Finished.")
  expect(sent.length).toBeGreaterThan(0)
})

test("backup: restoring asks first, over a fake vault", async ({ page }) => {
  await open(page, { tab: "Backup" })
  await brain(page).getByRole("button", { name: /^Restore/ }).first().click()
  await expect(brain(page).getByText(/Restored/)).toHaveCount(0)
  await brain(page).locator('[data-brain="under"]').getByRole("button", { name: /^Restore/ }).click()
  await says(page, /Restored/)
})

test("held prompt files: review, then approve", async ({ page }) => {
  await open(page, { held: true })
  const banner = page.getByRole("region", { name: "Prompt files held" })
  await expect(banner).toContainText("2 prompt files outside this repository changed")
  await expect(page.locator('[data-component="prompt-trust-banner"]')).toBeHidden()
  await banner.getByRole("button", { name: "Review" }).click()
  await expect(banner.getByRole("listitem")).toHaveCount(2)
  await banner.getByRole("button", { name: "Approve" }).click()
  await expect(banner).toHaveCount(0)
  await says(page, "Approved.")
})

test("a guest is told whose memory it is", async ({ page }) => {
  await open(page, { guest: true })
  await expect(brain(page).getByRole("status").filter({ hasText: "owner" }).first()).toBeVisible()
  await expect(brain(page).getByRole("switch", { name: "Let Vector learn as it works" })).toBeDisabled()
})

test("an engine that fails says so and can be asked again", async ({ page }) => {
  await open(page, { down: true })
  await expect(brain(page).getByRole("alert").getByRole("button", { name: "Try again" })).toBeVisible()
})

test("with nothing kept, every list says so", async ({ page }) => {
  await open(page, { empty: true })
  await expect(brain(page).getByText(/Nothing remembered for this repository yet/)).toBeVisible()
  await page.getByRole("tab", { name: "Documents" }).click()
  await expect(brain(page).getByText("No documents for this repository yet.")).toBeVisible()
  await expect(brain(page).getByText("No research kept for this repository.")).toBeVisible()
})
