// The sidebar with the flag on. Its top and footer (U08): the verbs, the hooks and names kept from today's sidebar
// (TESTS 2.9), and the More and Help menus by keyboard alone (FRAME 3.2: Esc hands focus back to the row).
// Run: bunx playwright test e2e/signature/sidebar.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario, minutes, projects, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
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

test("six verbs; Artifacts is the fourth, where the boards draw On-call", async ({ page }) => {
  await open(page)
  await expect(verbs(page).locator('[data-component="vxs-row"] [data-slot="label"]')).toHaveText([
    "New session",
    "Search",
    "Automations",
    "Artifacts",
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
async function openTree(
  page: Page,
  mode: "expanded" | "rail" | "hidden" = "expanded",
  change: (setup: Scenario) => Scenario = (setup) => setup,
) {
  const setup = change(treeScenario())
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

/**
 * The helpers reach the app as events, a moment after the sessions, and Option Up passes them by until then. A hidden
 * sidebar shows nothing of them: this goes up to the first one and back, until it is there.
 */
async function helpersThere(page: Page) {
  await expect(async () => {
    await page.keyboard.press("Alt+ArrowUp")
    await expect(page).toHaveURL(/ses_sim$/)
    await page.keyboard.press("Alt+ArrowUp")
    await expect(page).not.toHaveURL(/ses_sim$/)
    const reached = page.url()
    await page.goBack()
    await expect(page).toHaveURL(/ses_sim$/)
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${WARN_ID}$`))
    expect(reached).toContain("ses_hands_review")
  }).toPass()
}

const names = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((list) => list.map((item) => item.getAttribute("aria-label")))

const LIVE_ROWS = '[data-vxs-part="live"] [data-component="vxs-tree-row"]'
const LISTED_ROWS = '[data-vxs-part="tree-host"] [data-component="vxs-tree-row"]'
const SIM = "Check Remote’s Sessions screen on iPhone, Ready to review"
const P8 = "Fix Codium P8 CI, Needs you: Wants to run pnpm install --frozen-lockfile"
const RECHECK = [
  "Recheck keyboard focus across menu reads, Running",
  "Swarm worker 2, Running",
  "Review: Hands Windows fixes, Ready to review",
]
const REST = [
  "Warn on review model evidence, Ready to review",
  "Give the packaging dry-run a Windows-sized limit, Failed: Checks failed · 3",
  "Shorten Windows installer progress copy, Done, unread",
]

/** The page's connection to the server delivers these events when they are sent. */
function live() {
  type Event = { directory: string; payload: { type: string; properties: { info?: { id: string } } } }
  const sent: Event[] = []
  const gone = new Set<string>()
  const send = (type: string, properties: object, project = projects[0]!) =>
    sent.push({ directory: project.directory, payload: { type, properties } })
  return {
    change: (setup: Scenario): Scenario => ({
      ...setup,
      mock: {
        ...setup.mock,
        events: () =>
          [...((setup.mock.events?.() ?? []) as Event[]), ...sent].filter(
            (event) => event.payload.type === "session.deleted" || !gone.has(event.payload.properties.info?.id ?? ""),
          ),
      },
    }),
    status: (sessionID: string, type: "busy" | "idle") => send("session.status", { sessionID, status: { type } }),
    asks: (sessionID: string, command: string) =>
      send("permission.asked", {
        id: `per_${sessionID}`,
        sessionID,
        permission: "bash",
        patterns: [command],
        always: [],
        metadata: {},
      }),
    /** The one sample question that waits, in the second repository, is answered. */
    answered: () =>
      send("permission.replied", { sessionID: "ses_p8", requestID: "per_ses_p8", reply: "once" }, projects[1]!),
    /** The running session starts a helper, in its own project or in another. */
    helper: (id: string, title: string, project = projects[0]!) =>
      send(
        "session.created",
        {
          info: {
            id,
            slug: id,
            projectID: project.id,
            directory: project.directory,
            title,
            version: "dev",
            parentID: "ses_recheck",
            time: { created: minutes(20), updated: minutes(1) },
          },
        },
        project,
      ),
    /** The server no longer sends this session (the sample repeats the helpers with every connection). */
    archived: (id: string) => gone.add(id),
    /** Another window deletes this session. */
    deleted: (id: string) => {
      gone.add(id)
      send("session.deleted", { info: { id, directory: projects[0]!.directory, title: id, parentID: "ses_recheck" } })
    },
    /** Another window archives this session, which is at rest and no helper, or deletes it. */
    left: (id: string, how: "archived" | "deleted") => {
      const info = treeScenario().mock.sessions.find((item) => item.id === id)!
      send("session.status", { sessionID: id, status: { type: "idle" } })
      if (how === "deleted") return send("session.deleted", { info })
      send("session.updated", { info: { ...info, time: { ...(info.time as object), archived: minutes(0) } } })
    },
  }
}

const groupedBy = (group: "status" | "recent") => (setup: Scenario) => ({
  ...setup,
  storage: { ...setup.storage, "vector.global.dat:shell.tree": JSON.stringify({ view: { group } }) },
})

test("the tree lists each repository's rows with their status in the name", async ({ page }) => {
  await openTree(page)
  const tree = page.locator('[data-vxs-part="sidebar-scroller"]')
  await expect(tree.getByRole("group", { name: "Pinned" }).getByRole("button")).toHaveAccessibleName(
    "Release 1.99.114 checklist, Done",
  )
  await expect
    .poll(() => names(page, LISTED_ROWS))
    // What runs or needs you is in Live, with its helpers.
    .toEqual([SIM, ...REST])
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
    "Copy session link",
    "Archive",
  ])
  await expect(menu.getByRole("menuitem", { name: "Open in new window" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
  // The dialog a row opens gives the focus back to that row.
  await page.keyboard.press("Enter")
  await expect(menu.getByRole("menuitem", { name: "Open in new window" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs-session-dialog="rename"]').getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-vxs-session-dialog="rename"]')).toHaveCount(0)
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
    "New workspace…",
    "Edit repository…",
    "Clear notifications",
    "Close repository",
  ])
  // An open menu takes the focus a moment after it is drawn; each key waits for the row it acts on.
  await expect(options.getByRole("menuitem", { name: "New session" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(options.getByRole("menuitem", { name: "New workspace…" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(options.getByRole("menuitem", { name: "Edit repository…" })).toBeFocused()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  await expect(dialog.getByLabel("Name")).toHaveValue("vector")
  await expect(dialog.getByLabel("Workspace startup script")).toHaveValue("bun install")
  // The Signature dialog has no Icon or Color field.
  await expect(dialog.getByText(/icon|color/i)).toHaveCount(0)
  // The dialog takes the focus a moment after it is drawn; until then a key goes to the menu that is closing.
  await expect(dialog.locator(":focus")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  // The menu row that opened the dialog is gone; the repository's More button has the focus again.
  await expect(projectMore).toBeFocused()
})

test("with less motion, a dialog opened from a row's menu gives the focus back to that row", async ({ page }) => {
  // The menu has no fade-out then, and is gone before the dialog is there.
  await page.emulateMedia({ reducedMotion: "reduce" })
  await openTree(page)
  const row = page.locator('[data-vxs-part="tree-row"][data-selected]')
  await row.locator('[data-component="vxs-tree-row"]').focus()
  const more = row.locator("[aria-haspopup]")
  await more.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem", { name: "Open in new window" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  const rename = page.locator('[data-vxs-session-dialog="rename"]')
  await expect(rename.getByRole("textbox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(rename).toHaveCount(0)
  await expect(more).toBeFocused()
})

test("Save in Edit repository closes it and says so", async ({ page }) => {
  await openTree(page)
  const repository = page.locator('[data-vxs-part="tree-project"]').first()
  await repository.hover()
  await repository.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-vxs="toast"][data-variant="line"]')).toHaveText("Repository settings saved")
})

test("a save that ends late leaves Edit repository open when it was opened again meanwhile", async ({ page }) => {
  await openTree(page)
  const saving = Promise.withResolvers<void>()
  await page.route(/\/project\/[^/?]+(?:\?|$)/, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    await saving.promise
    return route.fallback()
  })
  const repository = page.locator('[data-vxs-part="tree-project"]').first()
  const edit = async () => {
    await repository.hover()
    await repository.locator("[aria-haspopup]").click()
    await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  }
  await edit()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  const script = dialog.getByLabel("Workspace startup script")
  await dialog.getByRole("button", { name: "Save" }).click()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  await edit()
  await script.fill("bun run setup")
  saving.resolve()
  await expect(page.locator('[data-vxs="toast"][data-variant="line"]')).toHaveText("Repository settings saved")
  await expect(script).toHaveValue("bun run setup")
  await expect(script).toBeFocused()
})

test("Escape and a press beside Edit repository leave it open while its words are not saved; Cancel drops them", async ({
  page,
}) => {
  await openTree(page)
  const repository = page.locator('[data-vxs-part="tree-project"]').first()
  const edit = async () => {
    await repository.hover()
    await repository.locator("[aria-haspopup]").click()
    await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  }
  await edit()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  const script = dialog.getByLabel("Workspace startup script")
  await script.fill("bun install && bun run setup")
  await page.keyboard.press("Escape")
  await page.mouse.click(1200, 40)
  await page.waitForTimeout(400)
  await expect(script).toHaveValue("bun install && bun run setup")
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  // Nothing typed: a press beside it closes it as before.
  await edit()
  await expect(script).toHaveValue("bun install")
  await page.mouse.click(1200, 40)
  await expect(dialog).toHaveCount(0)
})

test("Edit repository keeps the lines of a startup script, and one line is as tall as the name", async ({ page }) => {
  await openTree(page)
  const repository = page.locator('[data-vxs-part="tree-project"]').first()
  await repository.hover()
  await repository.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  const script = dialog.getByLabel("Workspace startup script")
  const height = (field: typeof script) => field.evaluate((node: HTMLElement) => node.offsetHeight)
  expect(await height(script)).toBe(await height(dialog.getByLabel("Name")))
  await script.fill("bun install\nbun run setup")
  const sent = page.waitForRequest((request) => request.method() === "PATCH" && request.url().includes("/project/"))
  await dialog.getByRole("button", { name: "Save" }).click()
  expect((await sent).postDataJSON()).toMatchObject({ commands: { start: "bun install\nbun run setup" } })
})

test("a row's menu stands beside the sidebar at one place, in Live and in the list", async ({ page }) => {
  await openTree(page)
  const left = async (part: string) => {
    const row = page.locator(`[data-vxs-part="${part}"] [data-vxs-part="tree-row"]`).first()
    await row.hover()
    await row.locator("[aria-haspopup]").click()
    const menu = page.locator('[data-vxs-sidebar-menu="row"]')
    await expect(menu).toBeVisible()
    const at = await menu.evaluate((element: HTMLElement) => element.offsetParent!.getBoundingClientRect().left)
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)
    return at
  }
  expect(await left("live")).toBe(await left("tree-host"))
})

test("a right click and the menu key open the menu of a row, a Live row, a repository and a host", async ({ page }) => {
  await openTree(page)
  const live = page.locator('[data-vxs-part="live"] [data-component="vxs-tree-row"]').first()
  const row = page.locator('[data-vxs-part="tree-host"] [data-component="vxs-tree-row"]').first()
  const targets = [
    [live, "row"],
    [row, "row"],
    [page.locator('[data-component="vxs-tree-project"]').first(), "project"],
    [page.locator('[data-component="vxs-tree-host"]').first(), "view"],
  ] as const
  const address = page.url()
  for (const [target, name] of targets) {
    const menu = page.locator(`[data-vxs-sidebar-menu="${name}"]`)
    const open = target.locator("xpath=..").locator('[aria-haspopup][aria-expanded="true"]')
    for (const press of [() => target.click({ button: "right" }), () => target.press("ContextMenu")]) {
      await press()
      await expect(menu).toBeVisible()
      await expect(open).toHaveCount(1)
      await page.keyboard.press("Escape")
      await expect(menu).toHaveCount(0)
      // The keyboard is still there.
      await expect(target.locator("xpath=..").locator(":focus")).toHaveCount(1)
    }
  }
  expect(page.url()).toBe(address)
})

test("the status legend opens beside its row, and only moves up as far as it has to", async ({ page }) => {
  await openTree(page)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.locator('[data-vxs-part="tree-host-head"]').first().hover()
  await page.locator('[data-component="vxs-tree-view"]').first().click()
  await page.getByRole("menuitem", { name: "Status legend" }).click()
  const legend = page.locator('[data-vxs-sidebar-menu="legend"]')
  await expect(legend).toBeVisible()
  const box = () =>
    legend.evaluate((element: HTMLElement) => {
      const at = element.offsetParent!.getBoundingClientRect()
      return { left: at.left, bottom: at.bottom }
    })
  await expect.poll(box).toEqual({ left: 532, bottom: 886 })
})

test("Pin in a row's menu lists the row under Pinned, and Unpin takes it out", async ({ page }) => {
  await openTree(page)
  const pinned = '[data-vxs-part="tree-pinned"] [data-component="vxs-tree-row"]'
  await expect.poll(() => names(page, pinned)).toEqual(["Release 1.99.114 checklist, Done"])
  const row = page.locator('[data-vxs-part="tree-host"] [data-vxs-part="tree-row"]', {
    has: page.locator('[aria-label^="Give the packaging"]'),
  })
  await row.hover()
  await row.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  await expect
    .poll(() => names(page, pinned))
    // A new pin goes below the older ones, as on the More board.
    .toEqual(["Release 1.99.114 checklist, Done", "Give the packaging dry-run a Windows-sized limit, Failed"])
  await row.hover()
  await row.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Unpin", exact: true }).click()
  await expect.poll(() => names(page, pinned)).toEqual(["Release 1.99.114 checklist, Done"])
})

test("a running session is drawn once: in Live with its helpers, back in its project with the strip collapsed", async ({
  page,
}) => {
  await openTree(page)
  const strip = page.getByRole("region", { name: "Live" })
  await expect(strip.getByRole("list", { name: "Live items" }).locator("> li")).toHaveCount(2)
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  await expect(
    strip
      .getByRole("list", { name: "Helpers of Recheck keyboard focus across menu reads" })
      .getByRole("listitem")
      .getByRole("button", { name: "Swarm worker 2, Running" }),
  ).toBeVisible()
  await expect(page.locator('[data-vxs-key="ses_recheck"], [data-vxs-key="ses_p8"]')).toHaveCount(2)
  // The counts are the project's own, wherever its rows are drawn.
  const vector = page.locator('[data-vxs-part="tree-project"]').first()
  await expect(vector).toHaveText("vector4")

  await strip.getByRole("button", { name: "Collapse Live" }).click()
  await expect.poll(() => names(page, LISTED_ROWS)).toEqual([SIM, ...RECHECK, ...REST, P8])
  await expect(vector).toHaveText("vector4")
  await strip.getByRole("button", { name: "Expand Live" }).click()
  await expect.poll(() => names(page, LISTED_ROWS)).toEqual([SIM, ...REST])
})

test("the open session is highlighted in Live, and its menu opens from there", async ({ page }) => {
  await openTree(page)
  const strip = page.locator('[data-vxs-part="live"]')
  await strip.getByRole("button", { name: RECHECK[0] }).click()
  await expect(page).toHaveURL(/ses_recheck/)
  await expect(page.locator('[data-vxs-sidebar] [data-component="vxs-tree-row"][aria-current="page"]')).toHaveCount(1)
  await expect(strip.locator('[aria-current="page"]')).toHaveAccessibleName(RECHECK[0]!)
  const row = strip.locator('[data-vxs-key="ses_recheck"]')
  await row.hover()
  await expect(row.getByRole("button", { name: "Archive Recheck keyboard focus across menu reads" })).toBeVisible()
  await row.locator("[aria-haspopup]").click()
  const menu = page.getByRole("menu", { name: "Recheck keyboard focus across menu reads options" })
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Open in new window",
    "Rename",
    "Pin",
    "Mark as unread",
    "Copy session link",
    "Archive",
  ])
  // Pinned while it is in Live: listed under Pinned once it is not.
  await menu.getByRole("menuitem", { name: "Pin", exact: true }).click()
  await expect(menu).toHaveCount(0)
  const pinned = '[data-vxs-part="tree-pinned"] [data-component="vxs-tree-row"]'
  await expect.poll(() => names(page, pinned)).toEqual(["Release 1.99.114 checklist, Done"])
  await strip.getByRole("button", { name: "Collapse Live" }).click()
  await expect.poll(() => names(page, pinned)).toEqual(["Release 1.99.114 checklist, Done", RECHECK[0]])
})

test("a row that needs you keeps Review in its place beside the hover actions", async ({ page }) => {
  await openTree(page)
  const row = page.locator('[data-vxs-part="live"] [data-vxs-key="ses_p8"]')
  const review = row.getByRole("button", { name: "Review Fix Codium P8 CI" })
  expect((await row.boundingBox())!.height).toBe(44)
  await row.hover()
  const more = row.locator("[aria-haspopup]")
  // The board's font, and one whose "Review" is wider, as other computers have.
  for (const spacing of ["0px", "0.5px"]) {
    await page.addStyleTag({
      content: `html [data-component="vxs-live-review"] [data-slot="pill"] { letter-spacing: ${spacing} !important }`,
    })
    await page.mouse.move(800, 400)
    const rest = (await review.boundingBox())!
    await row.hover()
    expect(await review.boundingBox()).toEqual(rest)
    const box = (await more.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(rest.x)
  }
  await review.click()
  await expect(page).toHaveURL(/ses_p8/)
})

test("a repository whose rows are all in Live says so, and its line goes to them", async ({ page }) => {
  await openTree(page)
  const line = page.locator('[data-vxs-part="sidebar-scroller"]').getByRole("button", { name: "1 in Live" })
  await expect(line).toHaveCount(1)
  await expect(line).toHaveAttribute("title", "Go to it in Live")
  await line.focus()
  await page.keyboard.press("Enter")
  await expect(page.locator(LIVE_ROWS).first()).toBeFocused()
  await expect(page.locator(LIVE_ROWS).first()).toHaveAccessibleName(P8)
  await page.getByRole("button", { name: "Collapse Live" }).click()
  await expect(line).toHaveCount(0)
})

test("grouped by Status, each group's line goes to its own session in Live", async ({ page }) => {
  await openTree(page, "expanded", groupedBy("status"))
  const tree = page.locator('[data-vxs-part="sidebar-scroller"]')
  await expect
    .poll(() => tree.locator('[data-vxs-part="tree-label"]').allTextContents())
    .toEqual(["Needs you1", "Running1", "Failed1", "Ready to review9", "Done1"])
  const lines = tree.getByRole("button", { name: "1 in Live" })
  await expect(lines).toHaveCount(2)
  await lines.nth(1).click()
  await expect(page.locator(LIVE_ROWS).and(page.getByRole("button", { name: RECHECK[0] }))).toBeFocused()
  await lines.nth(0).click()
  await expect(page.locator(LIVE_ROWS).and(page.getByRole("button", { name: P8 }))).toBeFocused()
})

test("a helper that works in another repository is listed there, not under its parent in Live", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  feed.helper("ses_away", "Port the fix to Codium", projects[1])
  await expect.poll(() => names(page, LISTED_ROWS)).toEqual([SIM, ...REST, "Port the fix to Codium, Done"])
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  await expect(page.getByRole("button", { name: "1 in Live" })).toHaveCount(0)
})

test("Option Up and Down go through Live's rows, then the list", async ({ page }) => {
  await openTree(page)
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  const open = () => page.evaluate(() => /session\/([^/?]+)/.exec(location.pathname)?.[1])
  const visited: (string | undefined)[] = []
  for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp"]) {
    const from = await open()
    await page.keyboard.press(`Alt+${key}`)
    await expect.poll(open).not.toBe(from)
    visited.push(await open())
  }
  expect(visited).toEqual(["ses_sim", "ses_hands_review", "ses_swarm2", "ses_recheck", "ses_p8"])
  // The rows are where they were drawn before: opening one does not move it.
  await page.keyboard.press("Alt+ArrowDown")
  await expect.poll(open).toBe("ses_recheck")
})

for (const mode of ["hidden", "rail"] as const)
  test(`with the sidebar ${mode}, previous and next session go through the same rows, by key and from Search`, async ({
    page,
  }) => {
    await openTree(page, mode)
    await helpersThere(page)
    const open = () => page.evaluate(() => /session\/([^/?]+)/.exec(location.pathname)?.[1])
    for (const id of ["ses_sim", "ses_hands_review", "ses_swarm2"]) {
      await page.keyboard.press("Alt+ArrowUp")
      await expect.poll(open).toBe(id)
    }
    for (const [name, id] of [
      ["Next session", "ses_hands_review"],
      ["Previous session", "ses_swarm2"],
    ] as const) {
      await page.keyboard.press("Meta+k")
      await page.getByRole("combobox").fill(name)
      await page.getByRole("option", { name }).click()
      await expect.poll(open).toBe(id)
    }
  })

test("Option Down goes on through the rows that Show N more has opened", async ({ page }) => {
  await openTree(page)
  await page.getByRole("button", { name: "Show 7 more" }).click()
  const rows = page.locator(`[data-vxs-part="tree-host"] [data-vxs-part="tree-row"]`)
  await expect(rows).toHaveCount(11)
  const keys = await rows.evaluateAll((list) => list.map((item) => item.getAttribute("data-vxs-key")))
  const open = () => page.evaluate(() => /session\/([^/?]+)/.exec(location.pathname)?.[1])
  // The first is above the open session.
  expect(keys[1]).toBe(WARN_ID)
  for (const key of keys.slice(2)) {
    await page.keyboard.press("Alt+ArrowDown")
    await expect.poll(open).toBe(key)
  }
})

for (const mode of ["rail", "hidden"] as const)
  test(`with the sidebar ${mode === "rail" ? "a rail" : "hidden"}, Option Up and Down keep the order it has when wide`, async ({
    page,
  }) => {
    await openTree(page, mode)
    // The header counts what the wide sidebar would list in Live.
    await expect(page.locator('[data-vxs-part="live-pill"]')).toHaveAccessibleName("Live: 1 needs you, 1 running")
    await helpersThere(page)
    const open = () => page.evaluate(() => /session\/([^/?]+)/.exec(location.pathname)?.[1])
    const visited: (string | undefined)[] = []
    for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp"]) {
      const from = await open()
      await page.keyboard.press(`Alt+${key}`)
      await expect.poll(open).not.toBe(from)
      visited.push(await open())
    }
    expect(visited).toEqual(["ses_sim", "ses_hands_review", "ses_swarm2", "ses_recheck", "ses_p8"])
  })

test("Option Down goes on through the rows Show N more has opened once the sidebar is hidden", async ({ page }) => {
  await openTree(page)
  await page.getByRole("button", { name: "Show 7 more" }).click()
  const rows = page.locator(`[data-vxs-part="tree-host"] [data-vxs-part="tree-row"]`)
  await expect(rows).toHaveCount(11)
  const keys = await rows.evaluateAll((list) => list.map((item) => item.getAttribute("data-vxs-key")))
  expect(keys[1]).toBe(WARN_ID)
  await page.keyboard.press("Meta+b")
  await expect(page.locator('[data-vxs-part="hidden-chrome"]')).toBeVisible()
  const open = () => page.evaluate(() => /session\/([^/?]+)/.exec(location.pathname)?.[1])
  for (const key of keys.slice(2)) {
    await page.keyboard.press("Alt+ArrowDown")
    await expect.poll(open).toBe(key)
  }
})

test("a session that failed after a Deny reads as failed, with its newest reason", async ({ page }) => {
  const KEY = "vector.global.dat:notification"
  await openTree(page, "expanded", (setup) => {
    const { list } = JSON.parse(setup.storage![KEY]!) as { list: { session: string; type: string; error?: object }[] }
    const real = list.find((item) => item.session === "ses_packaging")!
    const failed = (message: string) => ({ ...real, error: { name: "UnknownError", data: { message } } })
    const denied = failed("The user rejected permission to use this specific tool call.")
    const next = [...list.filter((item) => item !== real), denied, failed("The model went away"), real, denied]
    return { ...setup, storage: { ...setup.storage, [KEY]: JSON.stringify({ list: next }) } }
  })
  await expect
    .poll(() => names(page, LISTED_ROWS))
    .toContain("Give the packaging dry-run a Windows-sized limit, Failed: Checks failed · 3")
})

test("Option Up and Down in the terminal go to its shell, not to another session", async ({ page }) => {
  const pty = { id: "pty_keys", title: "Terminal 1" }
  const listed: (typeof pty)[] = []
  const sent: string[] = []
  await openTree(page, "expanded", (setup) => ({
    ...setup,
    setup: async (page, baseURL) => {
      await setup.setup?.(page, baseURL)
      await page.route(
        (url) => ["/pty", `/pty/${pty.id}`, `/pty/${pty.id}/connect-token`].includes(url.pathname),
        (route) => {
          const path = new URL(route.request().url()).pathname
          const list = path === "/pty" && route.request().method() === "GET"
          if (path === "/pty" && !list && !listed.length) listed.push(pty)
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify(list ? listed : path.endsWith("/connect-token") ? { ticket: "e2e-ticket" } : pty),
          })
        },
      )
      await page.routeWebSocket(
        (url) => url.pathname === `/pty/${pty.id}/connect`,
        (ws) => ws.onMessage((data) => void sent.push(data.toString())),
      )
    },
  }))
  const address = page.url()
  await page.locator('[data-vxs-tool="terminal"]').click()
  const terminal = page.locator('[data-component="terminal"]')
  await expect(async () => {
    await terminal.click()
    await page.keyboard.press("a")
    expect(sent.join("")).toContain("a")
  }).toPass()
  sent.splice(0)
  for (const key of ["Alt+ArrowUp", "Alt+ArrowDown", "Alt+Shift+ArrowUp", "Alt+Shift+ArrowDown"])
    await page.keyboard.press(key)
  await expect.poll(() => sent.join("")).toBe("\x1b[1;3A\x1b[1;3B\x1b[1;4A\x1b[1;4B")
  expect(page.url()).toBe(address)
})

test("Option Shift Down goes to the repository after the open one, also with the sidebar hidden", async ({ page }) => {
  await openTree(page, "hidden")
  const repository = page.locator('[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="project"]')
  // The open session is the first repository's.
  await page.keyboard.press("Alt+Shift+ArrowDown")
  await expect(repository).toHaveText("vector-codium")
  await page.keyboard.press("Alt+Shift+ArrowDown")
  await expect(repository).toHaveText("vector-hands")
})

test("a click on a Pinned row counts when a session event comes in the middle of it", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  const count = page.locator('[data-vxs-part="live"] [data-slot="count"]')
  await expect(count).toHaveText("2")
  const pin = page.locator('[data-vxs-part="tree-pinned"] [data-vxs-key]')
  const id = await pin.getAttribute("data-vxs-key")
  await pin.hover()
  await page.mouse.down()
  feed.status("ses_recheck", "idle")
  await expect(count).toHaveText("1")
  await page.mouse.up()
  await expect(page).toHaveURL(new RegExp(`/session/${id}$`))
})

test("a session event leaves the focus on a rail tile", async ({ page }) => {
  const feed = live()
  await openTree(page, "rail", feed.change)
  const tile = page.getByRole("button", { name: "Shorten Windows installer progress copy, unread" })
  await tile.focus()
  feed.status(WARN_ID, "busy")
  await expect(page.locator("[data-vxs-rail-tile]")).toHaveCount(5)
  await expect(tile).toBeFocused()
})

test("Mark as unread on the open session shows once another one is open", async ({ page }) => {
  await openTree(page)
  const row = page.locator(`[data-vxs-part="tree-host"] [data-vxs-key="${WARN_ID}"]`)
  await row.hover()
  await row.getByRole("button", { name: "More for Warn on review model evidence" }).click()
  await page.getByRole("menuitem", { name: "Mark as unread" }).click()
  await page.locator('[data-vxs-part="tree-host"] [data-vxs-key="ses_sim"] [data-component="vxs-tree-row"]').click()
  await expect(page).toHaveURL(/ses_sim/)
  await expect(row.locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    "Warn on review model evidence, Ready to review, unread",
  )
  // Opening it again reads it.
  await row.locator('[data-component="vxs-tree-row"]').click()
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await page.locator('[data-vxs-part="tree-host"] [data-vxs-key="ses_sim"] [data-component="vxs-tree-row"]').click()
  await expect(page).toHaveURL(/ses_sim/)
  await expect(row.locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    "Warn on review model evidence, Ready to review",
  )
})

test("a session that stops while the pointer is on the rows moves once the pointer has left", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  const strip = page.locator('[data-vxs-part="live"]')
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  await strip.locator('[data-vxs-key="ses_p8"]').hover()
  feed.status("ses_recheck", "idle")
  // Its status and the count change at once, the rows do not.
  await expect(strip.locator('[data-slot="count"]')).toHaveText("1")
  await expect(
    strip.locator('[data-vxs-key="ses_recheck"] [data-component="vxs-tree-row"]').first(),
  ).toHaveAccessibleName("Recheck keyboard focus across menu reads, Done")
  await expect(page.locator('[data-vxs-part="tree-host"] [data-vxs-key="ses_recheck"]')).toHaveCount(0)
  await page.mouse.move(900, 400)
  await expect
    .poll(() => names(page, LISTED_ROWS))
    .toEqual([SIM, "Recheck keyboard focus across menu reads, Done", ...RECHECK.slice(1), ...REST])
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8])
})

test("a new helper or a second line in Live moves no row under the pointer", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  const row = page.locator(`[data-vxs-part="tree-host"] [data-vxs-key="${WARN_ID}"]`)
  await row.hover()
  const rest = (await row.boundingBox())!
  feed.helper("ses_swarm3", "Swarm worker 3")
  feed.asks("ses_recheck", "pnpm lint")
  // That it needs you shows at once; what for, and the helper, once the pointer has left.
  await expect
    .poll(() => names(page, LIVE_ROWS))
    .toEqual([P8, "Recheck keyboard focus across menu reads, Needs you", ...RECHECK.slice(1)])
  expect(await row.boundingBox()).toEqual(rest)
  await page.mouse.move(900, 400)
  await expect
    .poll(() => names(page, LIVE_ROWS))
    .toEqual([
      "Recheck keyboard focus across menu reads, Needs you: Wants to run pnpm lint",
      ...RECHECK.slice(1),
      "Swarm worker 3, Done",
      P8,
    ])
  // A row of 28 px, and 16 more for the second line.
  await expect.poll(async () => (await row.boundingBox())!.y - rest.y).toBe(44)
})

test("Live goes with its last item, not from under the pointer, and is back with the next one", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  const strip = page.locator('[data-vxs-part="live"]')
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  await strip.getByRole("button", { name: "Collapse Live" }).focus()
  await strip.getByText("Live", { exact: true }).hover()
  feed.status("ses_recheck", "idle")
  feed.status("ses_p8", "idle")
  feed.answered()
  await expect(strip.locator('[data-slot="count"]')).toHaveText("0")
  await expect(strip.locator('[data-vxs-key="ses_p8"]')).toBeVisible()
  await page.mouse.move(900, 400)
  await expect(strip).toHaveCount(0)
  // The keyboard goes on to the list, which now has what Live drew.
  await expect(page.locator('[data-vxs-part="sidebar-scroller"] button').first()).toBeFocused()
  await expect(page.locator(LISTED_ROWS).and(page.getByRole("button", { name: /^Fix Codium P8 CI, / }))).toHaveCount(1)
  feed.status("ses_recheck", "busy")
  await expect(strip.locator('[data-slot="count"]')).toHaveText("1")
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual(RECHECK)
})

test("the rail's Live goes with the last item, also while its list is open", async ({ page }) => {
  const feed = live()
  await openTree(page, "rail", feed.change)
  const button = page.locator('[data-vxs-rail-button][data-rail="live"]')
  await button.focus()
  await page.keyboard.press("Enter")
  await expect(page.locator("[data-vxs-rail-live]")).toBeVisible()
  feed.status("ses_recheck", "idle")
  feed.status("ses_p8", "idle")
  feed.answered()
  await expect(button).toHaveCount(0)
  await expect(page.locator("[data-vxs-rail-live]")).toHaveCount(0)
  await expect(page.locator('[data-vxs-rail-button][data-rail="search"]')).toBeFocused()
})

/** Archives a session by keyboard, with its row's button or from its menu. */
async function archive(page: Page, feed: ReturnType<typeof live>, id: string, from: "button" | "menu" = "button") {
  const row = page.locator(`[data-vxs-key="${id}"]`)
  await row.locator('[data-component="vxs-tree-row"]').focus()
  await page.keyboard.press("Tab")
  await expect(row.getByRole("button", { name: /^Archive / })).toBeFocused()
  if (from === "menu") {
    await page.keyboard.press("Tab")
    await page.keyboard.press("Enter")
    await expect(page.getByRole("menuitem", { name: "Open in new window" })).toBeFocused()
    await page.keyboard.press("End")
    await expect(page.getByRole("menuitem", { name: "Archive", exact: true })).toBeFocused()
  }
  feed.archived(id)
  // The sample repeats this session as new with every connection. One that was answered before now would bring the row
  // back after the reply, which a server does not do. The next connection starts once that answer has been read.
  await page.waitForRequest((request) => new URL(request.url()).pathname === "/global/event")
  await page.keyboard.press("Enter")
  await expect(row).toHaveCount(0)
}
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.closest("[data-vxs-key]")?.getAttribute("data-vxs-key"))

test("a focused row that goes moves the focus to its parent, or to its repository", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  // A helper's row has no Archive; it goes when its session is deleted.
  await page.locator('[data-vxs-key="ses_swarm2"] [data-component="vxs-tree-row"]').focus()
  feed.deleted("ses_swarm2")
  await expect(page.locator('[data-vxs-key="ses_swarm2"]')).toHaveCount(0)
  await expect.poll(() => focused(page)).toBe("ses_recheck")
  await archive(page, feed, "ses_packaging", "menu")
  await expect.poll(() => focused(page)).toBe(projects[0]!.directory)
})

test("the focus moves on when the reply comes before the closing menu has handed the focus back", async ({ page }) => {
  // For a moment after a pick neither the menu nor its row has the focus. The reply is held until then, and the
  // hand-back until the reply has taken the row away, so the two always meet.
  await page.addInitScript((id) => {
    const until = (done: () => boolean) =>
      new Promise<void>((resolve) => {
        const check = () => (done() ? resolve() : requestAnimationFrame(check))
        check()
      })
    const fetch = window.fetch
    window.fetch = Object.assign(async (...input: Parameters<typeof fetch>) => {
      const request = new Request(...input)
      const reply = await fetch(request)
      if (request.method === "PATCH" && request.url.includes(id))
        await until(
          () => !document.querySelector('[data-vxs-sidebar-menu="row"]') && document.activeElement === document.body,
        )
      return reply
    }, fetch)
    const focus = HTMLElement.prototype.focus
    HTMLElement.prototype.focus = function (options) {
      const row =
        this.matches('[aria-haspopup="true"], [aria-haspopup="menu"]') && this.closest(`[data-vxs-key="${id}"]`)
      if (!row || document.activeElement !== document.body) return focus.call(this, options)
      void until(() => !row.isConnected).then(() => focus.call(this, options))
    }
  }, "ses_packaging")
  const feed = live()
  await openTree(page, "expanded", feed.change)
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  await archive(page, feed, "ses_packaging", "menu")
  await expect.poll(() => focused(page)).toBe(projects[0]!.directory)
})

test("grouped by Status, where no repository is drawn, the focus goes to the next row", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", (setup) => groupedBy("status")(feed.change(setup)))
  await expect.poll(() => names(page, LIVE_ROWS)).toEqual([P8, ...RECHECK])
  await archive(page, feed, "ses_packaging")
  await expect.poll(() => focused(page)).toBe("ses_sim")
})

test("a row's menu stays open while its session stops, and focus follows a row that moves", async ({ page }) => {
  const feed = live()
  await openTree(page, "expanded", feed.change)
  const strip = page.locator('[data-vxs-part="live"]')
  const row = strip.locator('[data-vxs-key="ses_recheck"]')
  await row.locator('[data-component="vxs-tree-row"]').focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Recheck keyboard focus across menu reads options" })
  await expect(menu).toBeVisible()
  feed.status("ses_recheck", "idle")
  await expect(strip.locator('[data-slot="count"]')).toHaveText("1")
  await expect(menu).toBeVisible()
  await page.keyboard.press("Escape")
  const moved = page.locator('[data-vxs-part="tree-host"] [data-vxs-key="ses_recheck"] [data-component="vxs-tree-row"]')
  await expect(moved).toBeFocused()
  // And back: it works again.
  feed.status("ses_recheck", "busy")
  await expect(row.locator('[data-component="vxs-tree-row"]')).toBeFocused()
})

/** Five sessions are live, one of them with four helpers. */
const fiveLive = (setup: Scenario): Scenario => {
  const busy = ["ses_sim", WARN_ID, "ses_installer", "ses_h1", "ses_h2"]
  const swarm = setup.mock.sessions.find((item) => item.id === "ses_swarm2")!
  const extra = ["ses_h1", "ses_h2"].map((id, index) => ({
    ...swarm,
    id,
    title: `Swarm worker ${index + 3}`,
    summary: undefined,
    time: { created: minutes(150 - index), updated: minutes(2) },
  }))
  const started = extra.map((info) => ({
    directory: projects[0]!.directory,
    payload: { type: "session.created", properties: { info } },
  }))
  return {
    ...setup,
    mock: {
      ...setup.mock,
      sessions: [...setup.mock.sessions, ...extra],
      sessionStatus: {
        ...(setup.mock.sessionStatus as object),
        ...Object.fromEntries(busy.map((id) => [id, { type: "busy" }])),
      },
      events: () => [...(setup.mock.events?.() ?? []), ...started],
    },
  }
}

test("Live draws four items and three helpers; the rest is +N more", async ({ page }) => {
  await openTree(page, "expanded", fiveLive)
  const strip = page.locator('[data-vxs-part="live"]')
  await expect(strip.locator('[data-slot="count"]')).toHaveText("5")
  // Needs you, then the oldest first; of the helpers those that work before the one that is ready.
  await expect
    .poll(() => names(page, LIVE_ROWS))
    .toEqual([
      P8,
      "Shorten Windows installer progress copy, Running, unread",
      "Warn on review model evidence, Running",
      "Recheck keyboard focus across menu reads, Running",
      "Swarm worker 2, Running",
      "Swarm worker 3, Running",
      "Swarm worker 4, Running",
    ])
  // The fifth item stays in its project.
  await expect(strip.locator('[data-component="vxs-live-more"]')).toHaveText(["+1 more", "+1 more"])
  await expect
    .poll(() => names(page, LISTED_ROWS))
    .toEqual(["Check Remote’s Sessions screen on iPhone, Running", REST[1]])
  await strip.getByRole("button", { name: "+1 more" }).first().click()
  await expect(page).toHaveURL(/ses_recheck/)
})

test("a repository whose sessions are all finished shows no 0", async ({ page }) => {
  await openTree(page, "expanded", (setup) => {
    // Without a changed file a finished session is Done, not Ready to review. The sample's list reads these objects.
    setup.mock.sessions
      .filter((item) => item.id.startsWith("ses_hands_"))
      .forEach((item) => Object.assign(item, { summary: undefined }))
    return setup
  })
  const heads = page.locator('[data-vxs-part="tree-host"] [data-component="vxs-tree-project"]')
  await expect(heads.nth(0)).toHaveText("vector4")
  await expect(heads.nth(2)).toHaveText("vector-hands" + "hands")
})

test("+N more under Live opens Search with every live item", async ({ page }) => {
  await openTree(page, "expanded", fiveLive)
  const more = page.getByTitle("Show every live item in Search")
  await expect(more).toHaveText("+1 more")
  await more.click()
  const search = page.getByRole("dialog", { name: "Search" })
  const items = search.getByRole("group", { name: "Live", exact: true }).getByRole("option")
  await expect(search.getByRole("combobox", { name: "Search live items" })).toBeFocused()
  await expect(search.getByRole("group")).toHaveCount(1)
  await expect(items).toContainText([
    "Fix Codium P8 CI, Needs you",
    "Shorten Windows installer progress copy, Running",
    "Warn on review model evidence, Running",
    "Recheck keyboard focus across menu reads, Running",
    "Check Remote’s Sessions screen on iPhone, Running",
  ])
  // What is typed keeps to them, and the chip's button leads to everything else.
  await page.keyboard.type("remote")
  await expect(items).toHaveCount(1)
  await expect(search.getByRole("option")).toHaveCount(1)
  await search.getByRole("button", { name: "Search everything" }).click()
  await expect(search.getByRole("group", { name: "Sessions" })).toBeVisible()
  await expect(search.getByRole("group", { name: "Live", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(more).toBeFocused()
  await page.keyboard.press("Enter")
  await page.keyboard.type("remote")
  await expect(items).toHaveCount(1)
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/ses_sim/)
})

test("the rows of Search's live items stay in place while it is open", async ({ page }) => {
  const server = live()
  await openTree(page, "expanded", (setup) => server.change(fiveLive(setup)))
  await page.getByTitle("Show every live item in Search").click()
  const search = page.getByRole("dialog", { name: "Search" })
  const items = search.getByRole("group", { name: "Live", exact: true }).getByRole("option")
  await expect(items).toHaveCount(5)
  await page.keyboard.press("ArrowDown")
  const picked = search.getByRole("option", { name: "Shorten Windows installer progress copy" })
  await expect(picked).toHaveAttribute("aria-selected", "true")
  await expect(picked).toContainText("Running")

  // The selected one finishes, and the last one asks: neither takes another row under the selection.
  server.status("ses_installer", "idle")
  server.asks("ses_sim", "bun test")
  await expect(items).toContainText([
    "Fix Codium P8 CI, Needs you",
    "Shorten Windows installer progress copy",
    "Warn on review model evidence, Running",
    "Recheck keyboard focus across menu reads, Running",
    "Check Remote’s Sessions screen on iPhone, Needs you",
  ])
  await expect(picked).not.toContainText("Running")
  await expect(picked).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/ses_installer/)
})

test("a live item of Search that another window archives or deletes says so", async ({ page }) => {
  const server = live()
  await openTree(page, "expanded", (setup) => server.change(fiveLive(setup)))
  await page.getByTitle("Show every live item in Search").click()
  const search = page.getByRole("dialog", { name: "Search" })
  const items = search.getByRole("group", { name: "Live", exact: true }).getByRole("option")
  await expect(items).toHaveCount(5)
  await page.keyboard.press("ArrowDown")

  server.left("ses_installer", "deleted")
  server.left("ses_sim", "archived")
  await expect(items.nth(4)).toContainText("Archived")
  await expect(items.nth(1)).toHaveText(/^Shorten Windows installer progress copy/)
  await expect(items.nth(1)).not.toContainText("Running")
  await expect(items.nth(1)).toHaveAttribute("aria-selected", "true")
  // There is no session behind it any more.
  await expect(items.nth(1)).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Enter")
  await expect(items).toHaveCount(5)

  await items.nth(4).click()
  await expect(page).toHaveURL(/ses_sim/)
})

test("Backspace in the empty field and ⌘P leave Search's live items", async ({ page }) => {
  await openTree(page, "expanded", fiveLive)
  const more = page.getByTitle("Show every live item in Search")
  await more.click()
  const search = page.getByRole("dialog", { name: "Search" })
  await expect(search.getByRole("combobox", { name: "Search live items" })).toBeFocused()
  await page.keyboard.type("r")
  await page.keyboard.press("Backspace")
  await expect(search.getByRole("combobox", { name: "Search live items" })).toBeFocused()
  await page.keyboard.press("Backspace")
  await expect(search.getByRole("group", { name: "Commands" })).toBeVisible()
  await expect(search.getByRole("button", { name: "Search everything" })).toHaveCount(0)
  await page.keyboard.press("Escape")

  await more.click()
  await page.keyboard.press("Control+p")
  await expect(search.getByRole("combobox", { name: "Search files" })).toBeFocused()
  await expect(search.getByRole("group", { name: "Live", exact: true })).toHaveCount(0)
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
  await expect
    .poll(() => names(page, '[data-vxs-part="rail-group"] button'))
    .toEqual(["Show sidebar", "New session", "Search", "Live: 2 items, 1 needs you", "Vectorscope"])
  await expect
    .poll(() => names(page, "[data-vxs-rail-tile]"))
    .toEqual([
      "Fix Codium P8 CI, Needs you",
      "Recheck keyboard focus across menu reads, Running",
      "Swarm worker 2, Running",
      "Shorten Windows installer progress copy, unread",
    ])
  await expect(rail.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
  await rail.getByRole("button", { name: "Show sidebar" }).click()
  await expect(page.locator('[data-vxs-sidebar][data-mode="expanded"]')).toBeVisible()
})

test("with more tiles than fit, the rail's tiles scroll and its foot stays in sight", async ({ page }) => {
  await openTree(page, "rail", (setup) => ({
    ...setup,
    mock: {
      ...setup.mock,
      sessionStatus: Object.fromEntries(
        setup.mock.sessions.slice(0, 14).map((row) => [row.id, { type: "busy" }] as const),
      ),
    },
  }))
  await page.setViewportSize({ width: 1360, height: 720 })
  const tiles = page.locator("[data-vxs-rail-tile]")
  await expect.poll(() => tiles.count()).toBeGreaterThanOrEqual(11)
  await expect(page.locator('[data-rail="show"]')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('[data-rail="settings"]')).toBeInViewport({ ratio: 1 })
  // The last tile is reached with the wheel and with the keyboard.
  await expect(tiles.last()).not.toBeInViewport({ ratio: 1 })
  await tiles.first().hover()
  await page.mouse.wheel(0, 2000)
  await expect(tiles.last()).toBeInViewport({ ratio: 1 })
  await tiles.first().focus()
  await expect(tiles.first()).toBeInViewport({ ratio: 1 })
  await page.locator('[data-rail="settings"]').focus()
  await page.keyboard.press("Shift+Tab")
  await expect(tiles.last()).toBeFocused()
  await expect(tiles.last()).toBeInViewport({ ratio: 1 })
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

test("the focus stays on a rail tile and on a row of the Live list while another session starts", async ({ page }) => {
  const feed = live()
  await openTree(page, "rail", feed.change)
  const rail = page.locator('[data-vxs-sidebar][data-mode="rail"]')
  const tiles = rail.locator("[data-vxs-rail-tile]")
  const first = tiles.first()
  await expect(first).toBeVisible()
  const count = await tiles.count()
  await first.focus()
  feed.status("ses_sim", "busy")
  await expect(tiles).toHaveCount(count + 1)
  await expect(first).toBeFocused()
  await rail.locator('[data-rail="live"]').press("Enter")
  const rows = page.locator('[data-vxs-part="live-row"]')
  const row = rows.first()
  await expect(row).toBeVisible()
  const listed = await rows.count()
  await row.focus()
  feed.status("ses_sim", "idle")
  await expect(rows).toHaveCount(listed - 1)
  await expect(row).toBeFocused()
})
