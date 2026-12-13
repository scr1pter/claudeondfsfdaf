// The sidebar with the flag on. Its top and footer (U08): the six verbs, the hooks and names kept from today's sidebar
// (TESTS 2.9), and the More and Help menus by keyboard alone (FRAME 3.2: Esc hands focus back to the row).
// Run: bunx playwright test e2e/signature/sidebar.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario, minutes } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

async function open(page: Page) {
  const setup = scenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const verbs = (page: Page) => page.locator('[data-vxs-part="sidebar-verbs"]')
const footer = (page: Page) => page.locator("[data-vector-nav-footer]")

test("six verbs, with On-call fourth", async ({ page }) => {
  await open(page)
  await expect(verbs(page).locator('[data-component="vxs-row"] [data-slot="label"]')).toHaveText([
    "New session",
    "Search",
    "Automations",
    "On-call",
    "Vectorscope",
    "More",
  ])
})

test("today's hooks and names stay on the parts that play the same role", async ({ page }) => {
  await open(page)
  await expect(page.locator("[data-vector-mode-switch]").getByRole("button", { name: "editor" })).toHaveAttribute(
    "aria-pressed",
    "false",
  )
  await expect(page.locator("[data-vector-mode-switch] button:last-child")).toHaveAccessibleName("Editor")
  await expect(verbs(page).locator('[data-tour="nav-pull-requests"]')).toContainText("Vectorscope")
  await expect(footer(page).getByRole("button", { name: "Settings", exact: true })).toHaveAttribute(
    "data-vector-settings",
  )
  await expect(footer(page).getByRole("button", { name: "Help", exact: true })).toHaveAttribute(
    "data-tour",
    "nav-getting-started",
  )
  // No update is waiting in this scenario, so there is no Update button.
  await expect(footer(page).locator("[data-vector-update]")).toHaveCount(0)
})

test("the More menu works by keyboard and hands focus back to its row", async ({ page }) => {
  await open(page)
  // By its popup, not its role: the rest of the page is hidden from assistive technology while the menu is open.
  const more = verbs(page).locator("[aria-haspopup]")
  await expect(more).toHaveAccessibleName("More")
  await more.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "More" })
  await expect(menu.getByRole("menuitem", { name: "Agent Dashboard" })).toBeFocused()
  await expect(more).toHaveAttribute("aria-expanded", "true")
  await expect(menu.locator('[data-tour="nav-agent-dashboard"]')).toHaveCount(1)
  await expect(menu.locator('[data-tour="nav-mcp"]')).toHaveText("MCP")
  await expect(menu.locator('[data-tour="nav-plugins"]')).toHaveText("Plugins")
  // The Help button alone carries its tour anchor, also while the menu with Getting started is open.
  await expect(page.locator('[data-tour="nav-getting-started"]')).toHaveCount(1)
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitem", { name: "MCP" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
})

test("the Help menu starts with Take the tour and hands focus back to Help", async ({ page }) => {
  await open(page)
  const help = footer(page).locator("[aria-haspopup]")
  await expect(help).toHaveAccessibleName("Help")
  await help.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Help" })
  await expect(menu.getByRole("menuitem").first()).toHaveText("Take the tour")
  await expect(menu.getByRole("menuitem", { name: "Take the tour" })).toBeFocused()
  await expect(menu.getByRole("menuitem")).toContainText([
    "Take the tour",
    "Docs",
    "Best practices",
    "Changelog",
    "Send feedback",
    "Diagnostics",
  ])
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(help).toBeFocused()
})

// The tree, its menus, the rail and the hidden sidebar (U09), on the tree's own sample (signature-scenarios/sidebar.ts).
async function openTree(page: Page, mode: "expanded" | "rail" | "hidden" = "expanded") {
  const setup = treeScenario()
  // The sample's ages are counted from its own clock.
  await page.clock.setFixedTime(new Date(minutes(0)))
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: { ...setup.storage, "vector.global.dat:shell.sidebar": JSON.stringify({ mode }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const names = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((list) => list.map((item) => item.getAttribute("aria-label")))

test("the tree lists each repository's rows with their status in the name", async ({ page }) => {
  await openTree(page)
  const tree = page.locator('[data-vxs-part="sidebar-scroller"]')
  await expect(tree.getByRole("group", { name: "Pinned" }).getByRole("button")).toHaveAccessibleName(
    "Release 1.99.114 checklist, Done",
  )
  await expect
    .poll(() => names(page, '[data-vxs-part="tree-host"] [data-component="vxs-tree-row"]'))
    .toEqual([
      "Check Remote’s Sessions screen on iPhone, Ready to review",
      "Recheck keyboard focus across menu reads, Running",
      "Swarm worker 2, Running",
      "Review: Hands Windows fixes, Ready to review",
      "Warn on review model evidence, Ready to review",
      "Give the packaging dry-run a Windows-sized limit, Failed: Checks failed · 3",
      "Shorten Windows installer progress copy, Done, unread",
      "Fix Codium P8 CI, Needs you: Wants to run pnpm install --frozen-lockfile",
    ])
  const mac = tree.getByRole("group", { name: "This Mac" })
  await expect(mac.locator('[data-component="vxs-tree-row"][aria-current="page"]')).toHaveAccessibleName(
    "Warn on review model evidence, Ready to review",
  )
  await expect(mac.locator('[data-component="vxs-tree-project"]')).toHaveText([
    "vector4",
    "vector-codiumcodium1",
    "vector-hands" + "hands5",
    "vectordev.ai2",
  ])
  await expect(mac.locator('[data-component="vxs-tree-project"]').nth(2)).toHaveAttribute("aria-expanded", "false")
  // The older sessions are folded away until asked for.
  await mac.getByRole("button", { name: "Show 7 more" }).click()
  await expect(mac.getByRole("button", { name: "Cache the lint results, Done" })).toBeVisible()
})

test("a row's menu and a repository's menu work by keyboard", async ({ page }) => {
  await openTree(page)
  const row = page.locator('[data-vxs-part="tree-row"][data-selected]')
  await row.locator('[data-component="vxs-tree-row"]').focus()
  await page.keyboard.press("Tab")
  await expect(row.getByRole("button", { name: "Archive Warn on review model evidence" })).toBeFocused()
  await page.keyboard.press("Tab")
  const more = row.locator("[aria-haspopup]")
  await expect(more).toHaveAccessibleName("More for Warn on review model evidence")
  await expect(more).toBeFocused()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Warn on review model evidence options" })
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Open in new window",
    "Rename",
    "Pin",
    "Mark as unread",
    "Move to Cloud computer…",
    "Copy session link",
    "Archive",
  ])
  await expect(menu.getByRole("menuitem", { name: "Open in new window" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()

  const project = page.locator('[data-vxs-part="tree-project"]').first()
  await project.locator('[data-component="vxs-tree-project"]').focus()
  await page.keyboard.press("Tab")
  await expect(project.getByRole("button", { name: "New session in vector" })).toBeFocused()
  await page.keyboard.press("Tab")
  const projectMore = project.locator("[aria-haspopup]")
  await expect(projectMore).toBeFocused()
  await page.keyboard.press("Enter")
  const options = page.getByRole("menu", { name: "vector options" })
  await expect(options.getByRole("menuitem")).toHaveText([
    "New session",
    "Edit repository…",
    "Clear notifications",
    "Close repository",
  ])
  // An open menu takes the focus a moment after it is drawn; each key waits for the row it acts on.
  await expect(options.getByRole("menuitem", { name: "New session" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(options.getByRole("menuitem", { name: "Edit repository…" })).toBeFocused()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  await expect(dialog.getByLabel("Name")).toHaveValue("vector")
  await expect(dialog.getByLabel("Workspace startup script")).toHaveValue("bun install")
  // The Signature dialog has no Icon or Color field.
  await expect(dialog.getByText(/icon|color/i)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  // The menu row that opened the dialog is gone; the repository's More button has the focus again.
  await expect(projectMore).toBeFocused()
})

test("Pin in a row's menu lists the row under Pinned, and Unpin takes it out", async ({ page }) => {
  await openTree(page)
  const pinned = '[data-vxs-part="tree-pinned"] [data-component="vxs-tree-row"]'
  await expect.poll(() => names(page, pinned)).toEqual(["Release 1.99.114 checklist, Done"])
  const row = page.locator('[data-vxs-part="tree-host"] [data-vxs-part="tree-row"]', {
    has: page.locator('[aria-label^="Recheck keyboard focus"]'),
  })
  await row.hover()
  await row.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  await expect
    .poll(() => names(page, pinned))
    .toEqual(["Recheck keyboard focus across menu reads, Running", "Release 1.99.114 checklist, Done"])
  await row.hover()
  await row.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click()
  await expect.poll(() => names(page, pinned)).toEqual(["Release 1.99.114 checklist, Done"])
})

test("a host's row folds its repositories away and shows what is still going on", async ({ page }) => {
  await openTree(page)
  const mac = page.locator('[data-vxs-part="sidebar-scroller"]').getByRole("group", { name: "This Mac" })
  const head = mac.locator('[data-component="vxs-tree-host"]')
  await expect(head).toHaveAttribute("aria-expanded", "true")
  await expect(head.locator('[data-vxs-part="tree-counts"]')).toHaveCount(0)
  await head.click()
  await expect(head).toHaveAttribute("aria-expanded", "false")
  await expect(mac.locator('[data-component="vxs-tree-project"]')).toHaveCount(0)
  await expect(mac.locator('[data-component="vxs-tree-row"]')).toHaveCount(0)
  // One session needs you; three are under way, that one among them.
  await expect(head.locator('[data-vxs-part="tree-needs"]')).toHaveText("1")
  await expect(head.locator('[data-vxs-part="tree-counts"]')).toHaveText("13")
  await head.click()
  await expect(head).toHaveAttribute("aria-expanded", "true")
  await expect(mac.locator('[data-component="vxs-tree-project"]')).toHaveCount(4)
})

test("the View menu opens from the keyboard and hands the focus back to View", async ({ page }) => {
  await openTree(page)
  const head = page.locator('[data-vxs-part="tree-host-head"]').first()
  await head.locator('[data-component="vxs-tree-host"]').focus()
  await page.keyboard.press("Tab")
  const view = head.locator('[data-component="vxs-tree-view"]')
  await expect(view).toBeFocused()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "View options" })
  await expect(menu.getByRole("menuitem").first()).toBeFocused()
  await expect(menu.getByRole("menuitem").first()).toContainText("Group by")
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(view).toBeFocused()
})

test("the rail has Show sidebar, its four items and a tile per session that wants attention", async ({ page }) => {
  await openTree(page, "rail")
  const rail = page.locator('[data-vxs-sidebar][data-mode="rail"]')
  await expect.poll(() => names(page, '[data-vxs-part="rail-group"] button')).toEqual([
    "Show sidebar",
    "New session",
    "Search",
    "Live: 2 items, 1 needs you",
    "Vectorscope",
  ])
  await expect.poll(() => names(page, "[data-vxs-rail-tile]")).toEqual([
    "Fix Codium P8 CI, Needs you",
    "Recheck keyboard focus across menu reads, Running",
    "Swarm worker 2, Running",
    "Shorten Windows installer progress copy, unread",
  ])
  await expect(rail.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
  await rail.getByRole("button", { name: "Show sidebar" }).click()
  await expect(page.locator('[data-vxs-sidebar][data-mode="expanded"]')).toBeVisible()
})

test("the rail's Live button opens the Live popover beside the rail and takes the focus back", async ({ page }) => {
  await openTree(page, "rail")
  const live = page.locator('[data-vxs-rail-button][data-rail="live"]')
  await live.focus()
  await page.keyboard.press("Enter")
  const popover = page.locator("[data-vxs-rail-live]")
  await expect(popover).toHaveAccessibleName("Live")
  await expect(live).toHaveAttribute("aria-expanded", "true")
  await expect(popover.locator('[data-vxs-part="live-row-title"]')).toHaveText([
    "Fix Codium P8 CI",
    "Recheck keyboard focus across menu reads",
  ])
  // 8 px into the stage from the 52 px rail, under the header's row, 320 wide; its rows are the header popover's.
  await expect.poll(() => popover.boundingBox()).toMatchObject({ x: 60, y: 40, width: 320 })
  await expect
    .poll(() =>
      popover
        .locator('[data-vxs-part="live-row"]')
        .evaluateAll((list) => list.map((item) => item.getBoundingClientRect().height)),
    )
    .toEqual([32, 32])
  await page.keyboard.press("Escape")
  await expect(popover).toHaveCount(0)
  await expect(live).toBeFocused()
  // A row opens its session and closes the popover.
  await live.click()
  await popover.getByRole("button", { name: "Recheck keyboard focus across menu reads" }).click()
  await expect(popover).toHaveCount(0)
  await expect(page).toHaveURL(/ses_recheck/)
})

test("with the sidebar hidden, Show sidebar sits at the top left and brings it back", async ({ page }) => {
  await openTree(page, "hidden")
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  const chrome = page.locator('[data-vxs-part="hidden-chrome"]')
  await expect(chrome.getByRole("button")).toHaveCount(3)
  // The header keeps the room for these three and draws none of its own.
  await expect(page.getByRole("button", { name: "Show sidebar" })).toHaveCount(1)
  // Nothing to go forward to on a fresh page.
  await expect(chrome.getByRole("button", { name: "Back" })).toBeVisible()
  await expect(chrome.getByRole("button", { name: "Forward" })).toBeDisabled()
  await chrome.getByRole("button", { name: "Show sidebar" }).click()
  await expect(page.locator('[data-vxs-sidebar][data-mode="expanded"]')).toBeVisible()
  await expect(chrome).toHaveCount(0)
})
