// An installed agent's session in the Signature shell (U25B): the conversation, its edited files and checks, the panes,
// the message box and the opening card. The desktop bridge is a fake that writes down what it is asked, so no agent
// starts, and every request that is not to this machine is refused.
// Run: bunx playwright test e2e/signature/agent-session.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { boardRecord, WORKTREE, type AgentSessionOptions } from "../tools/signature-scenarios/agent-session"
import { installScenario } from "../tools/signature-scenarios/base"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Fake = { calls: { method: string; args: unknown[] }[]; state: string; record: { status: string; turns: unknown[] } }

async function open(page: Page, options: AgentSessionOptions = {}, more: { view?: string; side?: number; width?: number; on?: boolean } = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: more.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // Last, so it wins over the mock server, which lets other hosts through.
  await page.route(
    (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    (route) => route.abort(),
  )
  await seedSignature(page, {
    on: more.on,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: more.side ?? 383 }) },
  })
  await page.goto(`${setup.paths.session}${more.view ? `&view=${more.view}` : ""}`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const asked = (page: Page, method: string) =>
  page.evaluate(
    (method) =>
      (window as unknown as { agentSession: Fake }).agentSession.calls
        .filter((call) => call.method === method)
        .map((call) => call.args),
    method,
  )
const session = (page: Page) => page.locator('[data-vxs-agent="session"]')
const tool = (page: Page, name: string) => page.locator(`[data-vxs-tool="${name}"]`)
const box = (page: Page) => session(page).locator("textarea")
const pane = (page: Page) => page.locator("#vxs-agent-pane")

test("shows the conversation, the edited files and the check, and copies a message", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page)
  const log = page.getByRole("log")
  await expect(log).toContainText("I’ll shorten each step’s copy and keep the step names.")
  await expect(session(page).getByText("Installed agent", { exact: true })).toHaveAttribute("title", /not a Vector agent/)
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Ready")

  const edited = page.getByRole("region", { name: "Edited 3 files" })
  await expect(edited.locator("header")).toContainText("+12−19")
  await expect(edited.locator('[data-slot="file"]')).toHaveCount(3)

  const shell = session(page).locator('[data-check="passed"]')
  await expect(shell.locator("summary")).toContainText("passed · 22s")
  await shell.locator("summary").click()
  await expect(shell.locator('[data-slot="output"]')).toContainText("14 pass · 0 fail · 22s")
  await shell.getByRole("button", { name: "Copy output" }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("$ bun test installer\n14 pass · 0 fail · 22s")

  await page.getByRole("button", { name: "Copy message" }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(boardRecord.taskPrompt)
})

test("sends a follow-up, shows the running turn and stops it", async ({ page }) => {
  await open(page)
  const send = session(page).getByRole("button", { name: /^Send follow-up to/ })
  await expect(send).toBeDisabled()
  await box(page).fill("Keep the units")
  await box(page).press("Shift+Enter")
  await box(page).pressSequentially("too")
  await box(page).press("Enter")
  await expect.poll(() => asked(page, "followUp")).toEqual([[boardRecord.id, "Keep the units\ntoo"]])
  await expect(box(page)).toHaveValue("")
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Working")
  await expect(session(page).locator('[data-slot="working"]')).toBeVisible()
  // A draft can be written while the agent works; Enter does not send it.
  await box(page).fill("Next")
  await box(page).press("Enter")
  await session(page).locator("form").getByRole("button", { name: /^Stop / }).click()
  await expect(session(page).locator('[data-vxs-part="header-status"]')).toHaveText("Stopped")
  await expect(page.getByText("Stopped. You can send another message when you’re ready.")).toBeVisible()
  expect(await asked(page, "followUp")).toHaveLength(1)
  await expect(box(page)).toHaveValue("Next")
})

test("rewinds the edits only after a second click, with a patch the engine can apply", async ({ page }) => {
  const patches: { patch: string; directory: string }[] = []
  await open(page)
  await page.route(/\/vcs\/apply/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    patches.push({
      patch: route.request().postDataJSON().patch,
      directory: decodeURIComponent(
        route.request().headers()["x-vector-directory"] ?? new URL(route.request().url()).searchParams.get("directory") ?? "",
      ),
    })
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ applied: patches.length > 1 }),
    })
  })
  const before = (await asked(page, "refresh")).length
  await page.getByRole("button", { name: "Rewind", exact: true }).click()
  expect(patches).toEqual([])
  await page.getByRole("button", { name: "Confirm rewind" }).click()
  await expect(page.getByText("Couldn’t rewind these edits")).toBeVisible()
  expect(patches[0]!.directory).toBe(WORKTREE)
  expect(patches[0]!.patch).toContain("@@ -1,7 +1,12 @@")
  expect(patches[0]!.patch).toContain("\n-new line 1\n")
  expect((await asked(page, "refresh")).length).toBe(before)

  await page.getByRole("button", { name: "Rewind", exact: true }).click()
  await page.getByRole("button", { name: "Confirm rewind" }).click()
  await expect(page.getByText("Edits rewound")).toBeVisible()
  await expect.poll(async () => (await asked(page, "refresh")).length).toBe(before + 1)
})

test("a managed copy cannot be rewound and says why", async ({ page }) => {
  await open(page, { record: { isolation: "copy", gitBranch: undefined } })
  const rewind = page.getByRole("button", { name: "Rewind", exact: true })
  await expect(rewind).toBeDisabled()
  await expect(rewind).toHaveAttribute("title", /Only a Git worktree/)
  await expect(session(page).locator('[data-vxs-part="branch-static"]')).toHaveText("Managed copy")
})

test("opens Changes from the card at a file and finishes the work with two clicks", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Open diff for installer-copy.test.ts" }).click()
  await expect(pane(page)).toHaveAttribute("data-pane", "changes")
  await expect(page).toHaveURL(/view=changes/)
  await expect(pane(page).getByText("packages/desktop/build/installer-copy.test.ts", { exact: true })).toBeInViewport()
  await pane(page).getByRole("button", { name: "Merge all" }).click()
  expect(await asked(page, "merge")).toEqual([])
  await expect(pane(page).getByRole("button", { name: "Confirm merge" })).toBeVisible()
  await expect(pane(page).getByRole("button", { name: "Open PR" })).toBeEnabled()
  await expect(pane(page).getByRole("button", { name: "Discard" })).toBeEnabled()
  await pane(page).getByRole("button", { name: "Close Changes" }).click()
  await expect(pane(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/view=changes/)
})

test("the header opens every pane, by button, menu and key", async ({ page }) => {
  await open(page)
  await tool(page, "changes").click()
  await expect(tool(page, "changes")).toHaveAttribute("aria-pressed", "true")
  await tool(page, "changes").click()
  await expect(pane(page)).toHaveCount(0)

  await tool(page, "panels").click()
  await expect(page.locator('[data-vxs-panels-menu] [role^="menuitem"]')).toContainText([
    "Changes",
    "Browser",
    "Files",
    "Show side panel",
  ])
  await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Browser" }).click()
  await expect(pane(page)).toHaveAttribute("data-pane", "browser")
  await expect(tool(page, "panels")).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Meta+Alt+0")
  await expect(pane(page)).toHaveCount(0)
  await page.keyboard.press("Meta+Shift+R")
  await expect(pane(page)).toHaveAttribute("data-pane", "changes")

  await tool(page, "terminal").click()
  await expect(page.locator("#vxs-agent-terminal")).toBeVisible()
  await expect(pane(page)).toBeVisible()
  await tool(page, "terminal").click()
  await expect(page.locator("#vxs-agent-terminal")).toHaveCount(0)

  await tool(page, "tasks").click()
  await expect(page.locator("#vector-bg-tasks")).toBeVisible()
})

test("More options opens Run details and refreshes; the ring opens the context", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: "Run details" }).click()
  await expect(pane(page)).toContainText("This is your own")
  await expect(pane(page)).toContainText("Terminal output")
  await pane(page).getByRole("button", { name: "Close Run details" }).click()
  const before = (await asked(page, "refresh")).length
  await page.getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: "Refresh activity" }).click()
  await expect.poll(async () => (await asked(page, "refresh")).length).toBe(before + 1)
  await page.getByRole("button", { name: "View context usage" }).click()
  await expect(pane(page).getByRole("region", { name: "Context" })).toContainText("about 3,200 tokens")
})

test("picks the agent's model in the app's own picker", async ({ page }) => {
  await open(page)
  const chip = page.locator('[data-action="external-agent-model"]')
  await expect(chip).toHaveText("Agent default")
  await chip.click()
  await page.getByRole("menuitemradio").nth(1).click()
  await expect.poll(async () => (await asked(page, "setRuntimeModel")).length).toBe(1)
  await expect(chip).not.toHaveText("Agent default")
})

test("the branch, host and repository chips open, and the repository's path copies", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page)
  const branch = session(page).getByRole("button", { name: /^Branch installer-copy/ })
  await branch.click()
  await expect(branch).toHaveAttribute("aria-expanded", "true")
  await page.keyboard.press("Escape")
  await page.locator('[data-action="prompt-host"]').click()
  await expect(page.getByRole("menu", { name: "Host" })).toBeVisible()
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Repository: vector", exact: true }).click()
  await page.getByRole("menuitem", { name: "Copy path" }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(boardRecord.sourcePath)
})

test("Add files says why it can't in a window without file paths", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "Add files" }).click()
  await expect(page.getByText("Files can be added in the desktop app")).toBeVisible()
})

test("a failed check offers Try a fix, once per click", async ({ page }) => {
  const check = { ...boardRecord.validationReport!.checks[0]!, status: "failed" as const, output: "1 fail" }
  await open(page, { record: { validationReport: { hadChecks: true, passed: false, checks: [check] } } })
  await expect(page.locator("[data-agent-check-failed]")).toContainText("1 fail")
  expect(await asked(page, "repair")).toEqual([])
  await page.getByRole("button", { name: "Try a fix" }).click()
  await expect.poll(() => asked(page, "repair")).toEqual([[boardRecord.id]])
})

test("the opening card keeps the failure on show, and Retry loads the session", async ({ page }) => {
  await open(page, { workspace: "missing" })
  const alert = page.locator('[data-vxs-agent="opening"]').getByRole("alert")
  await expect(alert).toHaveText("Parallel workspace was not found.")
  // The window's own poll clears its error every 1.5 seconds; the card keeps it.
  await page.waitForTimeout(3_500)
  await expect(alert).toHaveText("Parallel workspace was not found.")
  await page.getByRole("button", { name: "Retry" }).click()
  await expect(alert).toHaveText("Parallel workspace was not found.")
  await page.evaluate(() => {
    ;(window as unknown as { agentSession: Fake }).agentSession.state = "ready"
  })
  await expect(session(page)).toBeVisible()
})

test("Back on the opening card leaves the workspace", async ({ page }) => {
  await open(page, { workspace: "loading" })
  await expect(page.getByRole("status").filter({ hasText: "Vector is reconnecting" })).toBeVisible()
  await page.getByRole("button", { name: "Back", exact: true }).last().click()
  await expect(page).not.toHaveURL(/parallel-workspaces/)
})

for (const side of [228, 460])
  test(`fits beside a ${side} px sidebar`, async ({ page }) => {
    await open(page, {}, { side, width: 1200 })
    await expect(box(page)).toBeVisible()
    const spill = await session(page).evaluate((root) => root.scrollWidth - root.clientWidth)
    expect(spill).toBe(0)
    await tool(page, "changes").click()
    // Not enough room for two columns: the pane covers the chat.
    const stage = await session(page).locator('[data-slot="stage"]').boundingBox()
    const cover = await pane(page).boundingBox()
    expect(cover!.x + cover!.width).toBeCloseTo(stage!.x + stage!.width, 0)
    if (stage!.width <= 900) expect(cover!.width).toBeCloseTo(stage!.width, 0)
  })

test("with the switch off, today's workspace shows", async ({ page }) => {
  await open(page, {}, { on: false })
  await expect(page.locator("section.vector-agent-workspace")).toBeVisible()
  await expect(page.locator("[data-vxs-agent]")).toHaveCount(0)
})
