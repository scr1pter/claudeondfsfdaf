// The grouped "/" menu of the Signature composer (U43A): its groups, what typing does to them, and whose command wins a
// name. Fakes only (e2e/tools/signature-scenarios/commands.ts).
// Run: bunx playwright test e2e/signature/commands.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/commands"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

type Options = NonNullable<Parameters<typeof scenario>[0]>

async function open(page: Page, options: Options = {}, seed: { on?: boolean } = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { ...seed, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const menu = (page: Page) => page.getByRole("listbox", { name: "Commands" })
const row = (page: Page, trigger: string) =>
  menu(page)
    .getByRole("option")
    .filter({ has: page.getByText(`/${trigger}`, { exact: true }) })

async function type(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.type(text)
}

test("the menu groups the commands under their headings, and a command that cannot run is absent", async ({ page }) => {
  await open(page)
  await type(page, "/")
  await expect(menu(page).getByRole("group")).toHaveCount(3)
  await expect(menu(page).getByRole("group", { name: "Use a computer" }).getByRole("option")).toContainText([
    "/browser",
  ])
  const plan = menu(page).getByRole("group", { name: "Plan and review" })
  await expect(plan.getByRole("option").filter({ hasText: "/review" })).toContainText("Skill")
  await expect(menu(page).getByRole("group", { name: "This session" }).getByRole("option").first()).toContainText(
    "/compact",
  )
  // Nothing is reverted, so there is nothing to redo; the new shell has no /agent and no /workspace.
  for (const absent of ["redo", "agent", "workspace"]) await expect(row(page, absent)).toHaveCount(0)
  // The editor keeps the focus and names the selected row for a screen reader.
  const selected = menu(page).locator('[role="option"][aria-selected="true"]')
  await expect(selected).toHaveCount(1)
  expect(await editor(page).getAttribute("aria-activedescendant")).toBe(await selected.getAttribute("id"))
})

test("typing narrows the list, keeps the headings, and says when nothing matches", async ({ page }) => {
  await open(page)
  await type(page, "/open")
  // What was typed in full comes first, over a row whose words say "Open".
  await expect(menu(page).getByRole("option").first()).toContainText("/open")
  await expect(menu(page).getByRole("group", { name: "Use a computer" })).toContainText("/browser")
  await page.keyboard.type("zz")
  await expect(menu(page)).toHaveText("No commands match")
  await page.keyboard.press("Escape")
  await expect(menu(page)).toHaveCount(0)
  await expect(editor(page)).toHaveText("/openzz")
})

test("the arrow keys go around and Enter picks", async ({ page }) => {
  await open(page)
  await type(page, "/fork")
  await expect(menu(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  const rows = menu(page).getByRole("option")
  await expect(rows.first()).toContainText("/browser")
  await page.keyboard.press("ArrowUp")
  await expect(rows.last()).toHaveAttribute("aria-selected", "true")
  await expect(rows.last()).toBeInViewport()
  await page.keyboard.press("ArrowDown")
  await expect(rows.first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.type("fork")
  await expect(rows.first()).toContainText("/fork")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(editor(page)).toHaveText("")
})

test("your own command takes the name and stands in Your commands", async ({ page }) => {
  await open(page, {
    yours: [
      { name: "browser", description: "Our browser checks", source: "command" },
      { name: "tickets", description: "Read a ticket", source: "mcp" },
    ],
  })
  await type(page, "/")
  const yours = menu(page).getByRole("group", { name: "Your commands" })
  await expect(yours.getByRole("option")).toHaveCount(2)
  await expect(yours).toContainText("Our browser checks")
  await expect(yours.getByRole("option").nth(1)).toContainText("MCP")
  await expect(row(page, "browser")).toHaveCount(1)
  await row(page, "browser").click()
  await expect(editor(page)).toHaveText("/browser ")
})

test("with the switch off, today's flat list is unchanged", async ({ page }) => {
  await open(page, {}, { on: false })
  await type(page, "/")
  const list = page.locator("[data-slash-id]")
  await expect(list.first()).toBeVisible()
  await expect(page.locator('[data-vxs-composer="popover"]')).toHaveCount(0)
  await expect(page.getByText("Use a computer", { exact: true })).toHaveCount(0)
  // Today's order: the engine's commands first, in the engine's own words.
  await expect(list.first()).toContainText("guided AGENTS.md setup")
})
