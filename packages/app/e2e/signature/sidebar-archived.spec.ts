// Archived rows in the sidebar and Unarchive (U56.4), against a server that keeps its sessions and tells every window
// (signature-scenarios/archived.ts). What matters: no session is archived by mistake and none is lost.
// Run: bunx playwright test e2e/signature/sidebar-archived.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { archiveServer, LOGS, RELEASE, SITE, WARN_ID } from "../tools/signature-scenarios/archived"
import { minutes, projects } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

type Server = ReturnType<typeof archiveServer>
const FAILED = "Could not unarchive this session. Try again."
const WARN = "Warn on review model evidence"
const site = projects[3]!.directory

async function open(
  page: Page,
  server: Server,
  view: object = { archived: true },
  on = true,
  path = server.setup.paths.session,
) {
  await page.clock.setFixedTime(new Date(minutes(0)))
  await page.setViewportSize({ width: 1360, height: 860 })
  await server.install(page, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on,
    storage: { ...server.setup.storage, "vector.global.dat:shell.tree": JSON.stringify({ view }) },
  })
  await page.goto(path)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const row = (page: Page, id: string) => page.locator(`[data-vxs-part="tree-host"] [data-vxs-key="${id}"]`)
const strip = (page: Page, id: string) => page.locator(`[data-vxs-part="live"] [data-vxs-key="${id}"]`)
const names = (page: Page) =>
  page
    .locator('[data-vxs-part="tree-host"] [data-component="vxs-tree-row"]')
    .evaluateAll((list) => list.map((item) => item.getAttribute("aria-label")))
const archivedNames = async (page: Page) => (await names(page)).filter((name) => name?.endsWith(", Archived"))
const button = (page: Page, id: string, name: string) => row(page, id).getByRole("button", { name, exact: true })
const SHOWN = [`${RELEASE.title}, Archived`, `${LOGS.title}, Archived`]

async function menu(page: Page, id: string) {
  await row(page, id).hover()
  await row(page, id).locator("[aria-haspopup]").click()
  return page.getByRole("menu")
}

async function showArchived(page: Page) {
  // View shows once its host's row is under the pointer.
  await page.locator('[data-vxs-part="tree-host-head"]').first().hover()
  await page.locator('[data-component="vxs-tree-view"]').first().click()
  await page.getByRole("menuitemcheckbox", { name: "Show archived" }).click()
}

test("View, Show archived lists each repository's archived sessions last, and hides them again", async ({ page }) => {
  const server = archiveServer()
  await open(page, server, {})
  await expect(row(page, WARN_ID)).toBeVisible()
  const before = await names(page)
  expect(await archivedNames(page)).toEqual([])
  const toggle = async () => {
    await showArchived(page)
    await page.keyboard.press("Escape")
  }
  await toggle()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  // Nothing else moved: the archived rows only came after the others.
  expect((await names(page)).filter((name) => !name?.endsWith(", Archived"))).toEqual(before)
  await toggle()
  await expect.poll(() => names(page)).toEqual(before)
  expect(server.writes).toEqual([])
})

test("an archived row offers Unarchive on hover and in its menu, never Archive", async ({ page }) => {
  await open(page, archiveServer())
  const options = await menu(page, RELEASE.id)
  await expect(options.getByRole("menuitem")).toHaveText([
    "Open in new window",
    "Rename",
    "Pin",
    "Copy session link",
    "Unarchive",
  ])
  await page.keyboard.press("Escape")
  await row(page, RELEASE.id).hover()
  await expect(button(page, RELEASE.id, `Unarchive ${RELEASE.title}`)).toBeVisible()
  await expect(button(page, RELEASE.id, `Archive ${RELEASE.title}`)).toHaveCount(0)
})

test("Archive and Unarchive say what became of the session", async ({ page }) => {
  await open(page, archiveServer())
  const said = page.locator('[data-vxs="toast"][data-variant="line"]')
  await (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive", exact: true }).click()
  await expect(said).toHaveText("Moved back to the sidebar")
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Archive ${RELEASE.title}`).click()
  await expect(said.filter({ visible: true })).toHaveText("Archived. View › Show archived lists it.")
})

test("Unarchive in the menu puts an old session back in the list, where it stays", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive", exact: true }).click()
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    `${RELEASE.title}, Done`,
  )
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(1))
  expect(server.writes).toEqual([`unarchive ${RELEASE.id}`])
  expect(server.sessions.get(RELEASE.id)!.time.archived).toBeUndefined()
  // "Show 7 more" still counts the seven older ones, not this one.
  await expect(page.getByRole("button", { name: "Show 7 more" })).toBeVisible()
  await page.getByRole("button", { name: "Show 7 more" }).click()
  await expect(row(page, "ses_older_6")).toBeVisible()
  await expect(row(page, RELEASE.id)).toHaveCount(1)
  // And it can be archived again.
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Archive ${RELEASE.title}`).click()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect(row(page, RELEASE.id)).toHaveCount(1)
})

test("an old session just unarchived is still listed after the sidebar was closed and opened", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const older = page.getByRole("button", { name: /^Show \d+ more$/ })
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Unarchive ${RELEASE.title}`).click()
  await expect(older).toHaveText("Show 7 more")
  // The app's own list lets old sessions go when another one updates.
  server.update(WARN_ID)
  for (const _ of [1, 2]) {
    await page.keyboard.press("Meta+b")
    await expect(page.locator('[data-vxs-part="tree-host"]')).toHaveCount(0)
    await page.keyboard.press("Meta+b")
    await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
      `${RELEASE.title}, Done`,
    )
    await expect(older).toHaveText("Show 7 more")
  }
  // Archived elsewhere while the sidebar is closed: it does not come back as an active one.
  await page.keyboard.press("Meta+b")
  await expect(page.locator('[data-vxs-part="tree-host"]')).toHaveCount(0)
  server.archive(RELEASE.id)
  await page.waitForTimeout(600)
  await page.keyboard.press("Meta+b")
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect(older).toHaveText("Show 7 more")
})

/** A list that is longer than the window, and where it is scrolled. */
async function scroller(page: Page, top: number) {
  await page.setViewportSize({ width: 1360, height: 560 })
  await page.getByRole("button", { name: /^Show \d+ more$/ }).click()
  await expect(row(page, "ses_older_6")).toHaveCount(1)
  const list = page.locator('[data-vxs-part="sidebar-scroller"]')
  await list.evaluate((element, top) => element.scrollTo({ top }), top)
  return () => list.evaluate((element) => Math.round(element.scrollTop))
}

test("Archive and Unarchive with the mouse leave the list where it is, and with a key show where the row went", async ({
  page,
}) => {
  await open(page, archiveServer())
  const at = await scroller(page, 0)
  const main = (id: string) => row(page, id).locator('[data-component="vxs-tree-row"]')
  // Archived, the row goes to the end of its repository's list and the focus with it.
  await row(page, "ses_installer").hover()
  const before = await at()
  await row(page, "ses_installer")
    .getByRole("button", { name: /^Archive / })
    .click()
  await expect(main("ses_installer")).toBeFocused()
  await expect(main("ses_installer")).not.toBeInViewport()
  expect(await at()).toBe(before)
  // The same with a key: whoever cannot point must see it.
  await main("ses_packaging").focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(main("ses_packaging")).toBeFocused()
  await expect(main("ses_packaging")).toBeInViewport()
  expect(await at()).toBeGreaterThan(before)
  await row(page, "ses_installer").hover()
  // The row comes back above what is in view, which stays in its place on the screen.
  const above = async () => Math.round((await main("ses_packaging").boundingBox())!.y)
  const place = await above()
  await button(page, "ses_installer", "Unarchive Shorten Windows installer progress copy").click()
  await expect(main("ses_installer")).toHaveAttribute("data-state", "done")
  await expect(main("ses_installer")).toBeFocused()
  expect(await above()).toBe(place)
})

test("the focus of the only pinned row goes with it to Live", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const pinned = page.locator('[data-vxs-part="tree-pinned"]')
  await pinned.locator('[data-vxs-key="ses_older_0"] button').focus()
  server.tell("session.status", { sessionID: "ses_older_0", status: { type: "busy" } })
  await expect(pinned).toHaveCount(0)
  await expect(strip(page, "ses_older_0").locator('[data-component="vxs-tree-row"]')).toBeFocused()
})

test("the focus of a pinned session's row in its repository does not jump to Pinned", async ({ page }) => {
  await open(page, archiveServer())
  await scroller(page, 0)
  const main = row(page, "ses_older_0").locator('[data-component="vxs-tree-row"]')
  await expect(page.locator('[data-vxs-part="tree-pinned"] [data-vxs-key="ses_older_0"]')).toHaveCount(1)
  await main.focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(main).toHaveAttribute("data-state", "archived")
  await expect(main).toBeFocused()
})

test("the hover button works by keyboard, and the focus stays with the row", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await row(page, LOGS.id).locator('[data-component="vxs-tree-row"]').focus()
  await page.keyboard.press("Tab")
  await expect(button(page, LOGS.id, `Unarchive ${LOGS.title}`)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(row(page, LOGS.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    `${LOGS.title}, Done`,
  )
  await expect(row(page, LOGS.id).locator('[data-component="vxs-tree-row"]')).toBeFocused()
  expect(server.writes).toEqual([`unarchive ${LOGS.id}`])
})

test("a double click on Unarchive does not archive it again, nor touch another row", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await row(page, SITE.id).waitFor({ state: "detached" })
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Unarchive ${RELEASE.title}`).dblclick()
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    `${RELEASE.title}, Done`,
  )
  await page.waitForTimeout(500)
  expect(server.writes).toEqual([`unarchive ${RELEASE.id}`])
})

test("a refused unarchive says so and leaves the row archived, to try again", async ({ page }) => {
  const server = archiveServer()
  server.state.fail = true
  await open(page, server)
  await (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive", exact: true }).click()
  await expect(page.getByText(FAILED)).toBeVisible()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  server.state.fail = false
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Unarchive ${RELEASE.title}`).click()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(1))
})

test("a session deleted elsewhere cannot be unarchived, and that is said", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  server.sessions.delete(LOGS.id)
  await row(page, LOGS.id).hover()
  await button(page, LOGS.id, `Unarchive ${LOGS.title}`).click()
  await expect(page.getByText(FAILED)).toBeVisible()
})

test("the open session's Unarchive command says when it failed, and works after", async ({ page }) => {
  const server = archiveServer()
  server.archive(WARN_ID)
  server.state.fail = true
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual([`${WARN}, Archived`, ...SHOWN])
  const run = async () => {
    // The sample runs as on a Mac.
    await page.keyboard.press("Meta+K")
    const palette = page.getByRole("dialog")
    await palette.getByRole("combobox").fill("Unarchive session")
    await palette.getByText("Unarchive session", { exact: true }).click()
  }
  await run()
  await expect(page.getByText(FAILED)).toBeVisible()
  server.state.fail = false
  await run()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  expect(server.sessions.get(WARN_ID)!.time.archived).toBeUndefined()
})

test("two windows: what one archives or unarchives, the other shows", async ({ page, context }) => {
  const server = archiveServer()
  const other = await context.newPage()
  await open(page, server)
  await open(other, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect.poll(() => archivedNames(other)).toEqual(SHOWN)

  await row(other, RELEASE.id).hover()
  await button(other, RELEASE.id, `Unarchive ${RELEASE.title}`).click()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(1))
  await expect(row(page, RELEASE.id)).toHaveCount(1)
  await expect.poll(async () => (await names(page)).toString()).toBe((await names(other)).toString())

  await row(page, "ses_installer").hover()
  await button(page, "ses_installer", "Archive Shorten Windows installer progress copy").click()
  const installer = "Shorten Windows installer progress copy, Archived"
  await expect.poll(() => archivedNames(other)).toEqual([installer, ...SHOWN.slice(1)])
  await expect.poll(() => archivedNames(page)).toEqual([installer, ...SHOWN.slice(1)])
  expect(server.writes).toEqual([`unarchive ${RELEASE.id}`, "archive ses_installer"])
})

test("an open menu keeps its action when another window acts first: Unarchive never becomes Archive", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server)
  const item = (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive", exact: true })
  await expect(item).toBeVisible()
  server.unarchive(RELEASE.id)
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"][data-state="done"]')).toHaveCount(1)
  await item.click()
  await expect.poll(() => server.writes).toEqual([`unarchive ${RELEASE.id}`])
  expect(server.sessions.get(RELEASE.id)!.time.archived).toBeUndefined()
})

test("nor does a button that turns into Archive under the pointer", async ({ page }) => {
  const server = archiveServer()
  // The only session of its repository here, so its row stays in its place when it changes.
  for (const id of ["ses_site_0", "ses_site_1"]) server.sessions.delete(id)
  await open(page, server)
  await page.locator('[data-component="vxs-tree-project"]').last().click()
  await row(page, SITE.id).hover()
  const box = (await button(page, SITE.id, `Unarchive ${SITE.title}`).boundingBox())!
  await page.mouse.move(box.x + 8, box.y + 8)
  await page.mouse.down()
  server.unarchive(SITE.id)
  const archive = button(page, SITE.id, `Archive ${SITE.title}`)
  await expect(archive).toBeVisible()
  await page.mouse.up()
  await page.mouse.click(box.x + 8, box.y + 8)
  await page.waitForTimeout(300)
  expect(server.writes).toEqual([])
  // Pointed at anew, it works as any other.
  await archive.click()
  await expect.poll(() => server.writes).toEqual([`archive ${SITE.id}`])
})

test("Archive works while another session keeps updating", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await row(page, "ses_installer").hover()
  const timer = setInterval(() => server.update("ses_recheck"), 50)
  await page.waitForTimeout(1500)
  await button(page, "ses_installer", "Archive Shorten Windows installer progress copy").click()
  await expect.poll(() => server.writes).toEqual(["archive ses_installer"])
  clearInterval(timer)
  await expect.poll(() => archivedNames(page)).toHaveLength(3)
})

test("the row that slides under the pointer is not archived by a click in the same spot", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  const name = "Archive Give the packaging dry-run a Windows-sized limit"
  await row(page, "ses_packaging").hover()
  const box = (await button(page, "ses_packaging", name).boundingBox())!
  const spot = [box.x + box.width / 2, box.y + box.height / 2] as const
  await page.mouse.click(...spot)
  await expect.poll(() => archivedNames(page)).toHaveLength(3)
  // Another row's button is there now.
  await page.waitForTimeout(1300)
  const under = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"),
    spot,
  )
  expect(under).toMatch(/^Archive /)
  await page.mouse.click(...spot)
  await page.waitForTimeout(300)
  expect(server.writes).toEqual(["archive ses_packaging"])
  // Once the pointer moves it is pressed like any other.
  await page.mouse.move(spot[0] + 1, spot[1])
  await page.mouse.click(spot[0] + 1, spot[1])
  await expect.poll(() => server.writes).toHaveLength(2)
})

test("while a request runs its row takes no second press", async ({ page }) => {
  const server = archiveServer()
  server.state.hold = true
  server.state.quiet = true
  await open(page, server)
  await row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]').focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(button(page, RELEASE.id, `Unarchive ${RELEASE.title}`)).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  expect(server.writes).toEqual([`unarchive ${RELEASE.id}`])
  server.release()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(1))
})

test("a helper's row has no Archive: archived, it could not be found again", async ({ page }) => {
  await open(page, archiveServer())
  const helper = page.locator('[data-vxs-key="ses_swarm2"]')
  await helper.hover()
  await expect(helper.getByRole("button", { name: "More for Swarm worker 2" })).toBeVisible()
  await expect(helper.getByRole("button", { name: /^Archive/ })).toHaveCount(0)
  await helper.locator("[aria-haspopup]").click()
  await expect(page.getByRole("menu").getByRole("menuitem").last()).toHaveText("Copy session link")
})

test("the helpers of an archived session leave with it, but one that runs", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const listed = (id: string) => page.locator(`[data-vxs-key="${id}"]`)
  await expect(listed("ses_hands_review")).toHaveCount(1)
  // Another window archives it while a helper still works; that one updates, then ends.
  server.archive("ses_recheck")
  server.tell("session.status", { sessionID: "ses_recheck", status: { type: "idle" } })
  await expect(row(page, "ses_recheck")).toHaveAttribute("data-state", "archived")
  await expect(listed("ses_hands_review")).toHaveCount(0)
  await expect(listed("ses_swarm2")).toHaveCount(1)
  // Also in a window that opens later: the session above it is in no list.
  await page.reload()
  await expect(row(page, RELEASE.id)).toHaveCount(1)
  for (const id of ["ses_swarm2", "ses_hands_review"]) server.helper(id)
  await expect(listed("ses_swarm2")).toHaveCount(1)
  await expect(listed("ses_hands_review")).toHaveCount(0)
  server.tell("session.status", { sessionID: "ses_swarm2", status: { type: "idle" } })
  await expect(listed("ses_swarm2")).toHaveCount(0)
})

test("an archived session that works or waits is in Live, says so and can be unarchived there", async ({ page }) => {
  const server = archiveServer()
  // Show archived is off: a session at work is never hidden.
  await open(page, server, {})
  await expect(strip(page, "ses_recheck")).toHaveCount(1)
  server.archive("ses_recheck")
  const item = strip(page, "ses_recheck").locator('[data-component="vxs-tree-row"]').first()
  await expect(item).toHaveAttribute("data-archived", "")
  await expect(item).toHaveAttribute("data-state", "running")
  await expect(item).toHaveAttribute("aria-label", /, Running, Archived$/)
  // Another client starts a turn in one this window never read.
  server.tell("session.status", { sessionID: RELEASE.id, status: { type: "busy" } })
  await expect(strip(page, RELEASE.id)).toHaveCount(1)
  await expect(row(page, RELEASE.id)).toHaveCount(0)
  const ask = {
    id: "per_rel",
    sessionID: RELEASE.id,
    permission: "bash",
    // The marker the engine puts before a command after computer use is not for the reader.
    patterns: ["#after-screen pnpm lint"],
    always: [],
    metadata: {},
  }
  server.tell("permission.asked", ask)
  const waits = strip(page, RELEASE.id).locator('[data-component="vxs-tree-row"]').first()
  await expect(waits).toHaveAttribute("aria-label", `${RELEASE.title}, Needs you: Wants to run pnpm lint, Archived`)
  server.tell("permission.replied", { sessionID: RELEASE.id, requestID: ask.id, reply: "once" })
  await expect(waits).toHaveAttribute("data-state", "running")
  // Its turn is over: it is an archived session as any other.
  server.tell("session.status", { sessionID: RELEASE.id, status: { type: "idle" } })
  await expect(page.locator(`[data-vxs-key="${RELEASE.id}"]`)).toHaveCount(0)
  await strip(page, "ses_recheck").first().hover()
  await strip(page, "ses_recheck")
    .getByRole("button", { name: /^Unarchive/ })
    .click()
  await expect.poll(() => server.writes).toEqual(["unarchive ses_recheck"])
  await expect(item).not.toHaveAttribute("data-archived")
  await expect(item).toHaveAttribute("data-state", "running")
})

test("a window that opens later has the archived session at work in Live too", async ({ page }) => {
  const server = archiveServer()
  // Nobody tells this window of it.
  server.state.quiet = true
  server.archive("ses_recheck")
  await open(page, server, {})
  const item = strip(page, "ses_recheck").locator('[data-component="vxs-tree-row"]').first()
  await expect(item).toHaveAttribute("data-state", "running")
  await expect(item).toHaveAttribute("data-archived", "")
})

test("an open archived session that updates does not inflate Show N more", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]').click()
  await expect(page).toHaveURL(new RegExp(RELEASE.id))
  await page.waitForTimeout(1000)
  for (const _ of Array.from({ length: 6 })) {
    server.update(RELEASE.id)
    await page.waitForTimeout(300)
  }
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveText("Show 7 more")
})

test("the open archived session's menu in the header offers Unarchive", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  // Another window archives it while it is open here.
  server.archive(WARN_ID)
  await expect.poll(() => archivedNames(page)).toEqual([`${WARN}, Archived`, ...SHOWN])
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await page.getByRole("menuitem", { name: "Unarchive", exact: true }).click()
  await expect.poll(() => server.writes).toEqual([`unarchive ${WARN_ID}`])
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await expect(page.getByRole("menuitem", { name: "Archive", exact: true })).toBeVisible()
})

const dock = (page: Page, kind: "permission" | "question") =>
  kind === "permission"
    ? page.getByRole("button", { name: "Allow once" })
    : page.locator('[data-component="session-question-dock"]')

for (const by of ["key", "pointer"] as const)
  test(`Archive in the header's menu, by ${by}, puts the keyboard in the message box of what comes next`, async ({
    page,
  }) => {
    const server = archiveServer()
    await open(page, server)
    const was = page.url()
    const more = page.getByRole("button", { name: "More options" })
    const item = page.getByRole("menuitem", { name: "Archive", exact: true })
    if (by === "key") {
      await more.focus()
      await page.keyboard.press("Enter")
      await item.focus()
      await page.keyboard.press("Enter")
    } else {
      await more.click()
      await item.click()
    }
    await expect(page).not.toHaveURL(was)
    await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
    // And it stays there: what is typed is the next session's.
    await page.keyboard.type("next")
    await expect(page.locator('[data-component="prompt-input"]')).toHaveText("next")
  })

/** Leaves the open session with the focus nowhere, and expects nothing to bring it into the next one's message box. */
async function leaveWithoutFocus(page: Page, open: string) {
  // For half a second after a menu or a dialog the frame looks after the keyboard (frame-root.tsx).
  await page.waitForTimeout(700)
  await page.evaluate(
    (to) => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      history.pushState({}, "", to)
      dispatchEvent(new PopStateEvent("popstate"))
    },
    open.replace(WARN_ID, "ses_installer"),
  )
  await expect(page).toHaveURL(new RegExp("ses_installer$"))
  const box = page.locator('[data-component="prompt-input"]')
  await expect(box).toBeVisible()
  await page.waitForTimeout(500)
  await expect(box).not.toBeFocused()
}

test("a row's menu gives the focus back to its button, also when the list changes while it closes", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server)
  // The row shows its buttons while the focus is in it.
  await row(page, WARN_ID).locator('[data-component="vxs-tree-row"]').focus()
  const more = row(page, WARN_ID).locator("[aria-haspopup]")
  await more.focus()
  await page.keyboard.press("Enter")
  // On a busy computer it is there a moment before it has the focus.
  await expect(page.getByRole("menuitem", { name: "Open in new window" })).toBeFocused()
  // The menu stays until its animation is ended below, and has given the focus back by then.
  await page.addStyleTag({ content: "[data-vxs=menu][data-closed] { animation-duration: 60s !important }" })
  await page.keyboard.press("Escape")
  await expect(more).toBeFocused()
  server.tell("session.status", { sessionID: RELEASE.id, status: { type: "busy" } })
  await expect(strip(page, RELEASE.id)).toBeVisible()
  await expect(more).toBeFocused()
  const closing = page.getByRole("menu", { includeHidden: true })
  await expect(closing).toHaveCount(1)
  await closing.evaluate((el) => el.getAnimations().forEach((animation) => animation.finish()))
  await expect(closing).toHaveCount(0)
  await expect(more).toBeFocused()
})

test("Archive in the menu of a row that never had the focus leaves it on the row that has it", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const main = row(page, WARN_ID).locator('[data-component="vxs-tree-row"]')
  await main.focus()
  // As in Safari, where a press gives a button no focus.
  await page.evaluate(() => document.addEventListener("mousedown", (event) => event.preventDefault(), true))
  await menu(page, "ses_installer")
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
  await expect(row(page, "ses_installer")).toHaveCount(0)
  await expect(page.getByRole("menu", { includeHidden: true })).toHaveCount(0)
  await expect(main).toBeFocused()
})

test("Delete that is answered with no takes no focus later, when the session is left", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const more = page.getByRole("button", { name: "More options" })
  await more.click()
  await page.getByRole("menuitem", { name: "Delete…", exact: true }).click()
  await expect(page.getByRole("alertdialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("alertdialog")).toHaveCount(0)
  await expect(more).toBeFocused()
  await leaveWithoutFocus(page, server.setup.paths.session)
})

test("an Archive the engine refused takes no focus later, when the session is left", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await page.route(new RegExp(`/session/${WARN_ID}(?:\\?|$)`), (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} })
      : route.fallback(),
  )
  await page.getByRole("button", { name: "More options" }).click()
  const refused = page.waitForResponse((response) => response.request().method() === "PATCH")
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
  await refused
  await expect(page).toHaveURL(new RegExp(`${WARN_ID}$`))
  await leaveWithoutFocus(page, server.setup.paths.session)
})

test("the open session keeps its chat, its approval and Stop while it is archived and works on", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const answer = page.getByText("Findings now carry an evidence state").first()
  await expect(answer).toBeVisible()
  server.tell("session.status", { sessionID: WARN_ID, status: { type: "busy" } })
  const stop = page.getByRole("button", { name: "Stop", exact: true })
  await expect(stop).toBeVisible()
  // Another window archives it, then its agent works on.
  server.archive(WARN_ID)
  await expect(strip(page, WARN_ID).locator("[data-archived]")).toHaveCount(1)
  server.update(WARN_ID)
  await page.waitForTimeout(600)
  await expect(answer).toBeVisible()
  await expect(stop).toBeVisible()
  const ask = {
    id: "per_warn",
    sessionID: WARN_ID,
    permission: "bash",
    patterns: ["pnpm lint"],
    always: [],
    metadata: {},
  }
  server.tell("permission.asked", ask)
  await expect(dock(page, "permission")).toBeVisible()
  server.update(WARN_ID)
  await page.waitForTimeout(600)
  await expect(dock(page, "permission")).toBeVisible()
  server.unarchive(WARN_ID)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect(dock(page, "permission")).toBeVisible()
  await expect(answer).toBeVisible()
})

test("a helper's open question is there again after Archive and Unarchive", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const parent = page.locator('[data-vxs-key="ses_recheck"]')
  await parent.locator('[data-component="vxs-tree-row"]').first().click()
  await expect(page).toHaveURL(/ses_recheck/)
  server.tell("question.asked", {
    id: "que_swarm2",
    sessionID: "ses_swarm2",
    questions: [
      { question: "Which menu first?", header: "Menu", options: [{ label: "File", description: "The file menu" }] },
    ],
  })
  await expect(dock(page, "question")).toContainText("Which menu first?")
  await page.locator('[data-vxs-part="session-menu-trigger"]').click()
  await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
  await expect.poll(() => server.writes).toEqual(["archive ses_recheck"])
  await expect(page).not.toHaveURL(/ses_recheck/)
  await expect(dock(page, "question")).toHaveCount(0)
  // Its helper waits, so it is in Live, archived or not.
  await strip(page, "ses_recheck").hover()
  await strip(page, "ses_recheck")
    .getByRole("button", { name: /^Unarchive/ })
    .click()
  await expect.poll(() => server.writes).toEqual(["archive ses_recheck", "unarchive ses_recheck"])
  await parent.locator('[data-component="vxs-tree-row"]').first().click()
  await expect(page).toHaveURL(/ses_recheck/)
  await expect(dock(page, "question")).toContainText("Which menu first?")
})

test("a helper's open question is found after a reload, also when its session was archived meanwhile", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server)
  await page.locator('[data-vxs-key="ses_recheck"] [data-component="vxs-tree-row"]').first().click()
  await expect(page).toHaveURL(/ses_recheck/)
  server.tell("question.asked", {
    id: "que_swarm2",
    sessionID: "ses_swarm2",
    questions: [
      { question: "Which menu first?", header: "Menu", options: [{ label: "File", description: "The file menu" }] },
    ],
  })
  await expect(dock(page, "question")).toContainText("Which menu first?")
  await page.reload()
  await expect(dock(page, "question")).toContainText("Which menu first?")
  server.archive("ses_recheck")
  await page.waitForTimeout(500)
  await page.reload()
  await expect(dock(page, "question")).toContainText("Which menu first?")
  server.unarchive("ses_recheck")
  await page.waitForTimeout(500)
  await expect(dock(page, "question")).toContainText("Which menu first?")
})

/** A helper of the Recheck session asks, and the window finds it only by reading that helper. */
const ASKS = {
  id: "que_swarm2",
  sessionID: "ses_swarm2",
  questions: [
    { question: "Which menu first?", header: "Menu", options: [{ label: "File", description: "The file menu" }] },
  ],
}
const recheck = `/${base64Encode(projects[0]!.directory)}/session/ses_recheck`

test("a helper's open question is found when the helper cannot be read at first", async ({ page }) => {
  const server = archiveServer()
  await open(page, server, {}, true, recheck)
  server.tell("question.asked", ASKS)
  await expect(dock(page, "question")).toContainText("Which menu first?")
  // Tried again after a pause.
  server.state.refuse = 1
  await page.reload()
  await expect(dock(page, "question")).toContainText("Which menu first?")
  // And when it stays away, once the connection is back.
  server.state.refuse = 1_000
  await page.reload()
  await page.waitForTimeout(5_000)
  await expect(dock(page, "question")).toHaveCount(0)
  server.state.refuse = 0
  // Right after a start the app takes a greeting of the server for part of it.
  await page.clock.setFixedTime(new Date(minutes(-1)))
  server.reconnected()
  await expect(dock(page, "question")).toContainText("Which menu first?")
})

test("a question asked while the connection was down is found, however soon after a load that was", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server, {}, true, recheck)
  await expect(row(page, WARN_ID)).toHaveCount(1)
  // The clock stands still, so for the app its last load ended just now.
  server.reconnected()
  await expect.poll(() => new Set(server.reads).size).toBe(projects.length)
  server.state.quiet = true
  server.tell("question.asked", ASKS)
  await expect(dock(page, "question")).toHaveCount(0)
  server.reconnected()
  await expect(dock(page, "question")).toContainText("Which menu first?")
})

test("a helper's question that came before its repository was open is there once it is", async ({ page }) => {
  const server = archiveServer()
  const kept = Object.entries(server.setup.storage).map(([key, value]) => {
    const state = JSON.parse(value.startsWith("{") ? value : "{}") as { projects?: { local: { worktree: string }[] } }
    if (!state.projects) return [key, value]
    const local = state.projects.local.filter((item) => item.worktree === site)
    return [key, JSON.stringify({ ...state, projects: { local }, lastProject: { local: site } })]
  })
  server.setup.storage = Object.fromEntries(kept)
  // Listed as working, so the helper is read at the start; its repository must not be open before that.
  const helper = page.waitForResponse((answer) => new URL(answer.url()).pathname === "/session/ses_swarm2")
  // On a session of the other repository: from its New session page the question is found either way.
  await open(page, server, {}, true, `/${base64Encode(site)}/session/ses_site_0`)
  await expect(page.locator(`[data-vxs-key="${site}"]`)).toHaveCount(1)
  await expect(page.locator(`[data-vxs-key="${projects[0]!.directory}"]`)).toHaveCount(0)
  await (await helper).finished()
  server.tell("question.asked", ASKS)
  await page.waitForTimeout(1_000)
  await page.evaluate((path) => {
    history.pushState({}, "", path)
    dispatchEvent(new PopStateEvent("popstate"))
  }, recheck)
  await expect(page).toHaveURL(/ses_recheck/)
  await expect(dock(page, "question")).toContainText("Which menu first?")
})

test("a session archived again before Unarchive's answer arrives stays archived", async ({ page }) => {
  const server = archiveServer()
  server.state.hold = true
  await open(page, server)
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Unarchive ${RELEASE.title}`).click()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(1))
  server.archive(RELEASE.id)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  server.release()
  await page.waitForTimeout(500)
  expect(await archivedNames(page)).toEqual(SHOWN)
  await expect(row(page, RELEASE.id)).toHaveCount(1)
})

test("a session unarchived elsewhere before Archive's answer arrives stays open and listed", async ({ page }) => {
  const server = archiveServer()
  server.state.hold = true
  await open(page, server, {})
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await row(page, WARN_ID).hover()
  await button(page, WARN_ID, `Archive ${WARN}`).click()
  await expect(row(page, WARN_ID)).toHaveCount(0)
  server.unarchive(WARN_ID)
  await expect(row(page, WARN_ID)).toHaveCount(1)
  server.release()
  await page.waitForTimeout(500)
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await expect(row(page, WARN_ID)).toHaveCount(1)
  // It is not archived, so nothing says that it is. Counted at once: a notice goes by itself.
  expect(await page.getByText("Archived. View › Show archived lists it.").count()).toBe(0)
  // The next Archive counts like any other.
  server.state.hold = false
  await row(page, WARN_ID).hover()
  await button(page, WARN_ID, `Archive ${WARN}`).click()
  await expect(row(page, WARN_ID)).toHaveCount(0)
  await expect(page).not.toHaveURL(new RegExp(WARN_ID))
})

test("an agent's update from before Archive, told after it, does not keep the archived session open", async ({
  page,
}) => {
  const server = archiveServer()
  server.state.hold = true
  await open(page, server, {})
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await row(page, WARN_ID).hover()
  await button(page, WARN_ID, `Archive ${WARN}`).click()
  await expect(row(page, WARN_ID)).toHaveCount(0)
  server.late(WARN_ID)
  await expect(row(page, WARN_ID)).toHaveCount(1)
  server.release()
  await expect(page).not.toHaveURL(new RegExp(WARN_ID))
})

test("an archived list that is older than an event does not undo it", async ({ page }) => {
  const server = archiveServer()
  server.state.holdList = true
  await open(page, server)
  await expect.poll(() => server.waiting()).toBeGreaterThan(3)
  server.unarchive(RELEASE.id)
  server.archive("ses_installer")
  await expect(row(page, RELEASE.id)).toHaveCount(1)
  server.release()
  await expect
    .poll(() => archivedNames(page))
    .toEqual(["Shorten Windows installer progress copy, Archived", `${LOGS.title}, Archived`])
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(
    `${RELEASE.title}, Done`,
  )
})

test("what happened while the connection was down shows after it comes back", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  server.state.quiet = true
  server.unarchive(LOGS.id)
  server.archive("ses_installer")
  server.reconnected()
  await expect
    .poll(() => archivedNames(page))
    .toEqual(["Shorten Windows installer progress copy, Archived", ...SHOWN.slice(0, 1)])
  await expect(row(page, "ses_installer")).toHaveCount(1)
  // The one out of the archive is old: it is offered with the other older sessions.
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveText("Show 8 more")
})

test("a session archived while the connection was down leaves the list, also with Show archived off", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server, {})
  await expect(row(page, "ses_installer")).toHaveCount(1)
  const more = page.getByRole("button", { name: /^Show \d+ more$/ })
  await expect(more).toHaveText("Show 7 more")
  server.state.quiet = true
  server.archive("ses_installer")
  server.reconnected()
  await expect(row(page, "ses_installer")).toHaveCount(0)
  await expect(more).toHaveText("Show 7 more")
})

const toggleSidebar = async (page: Page, shown: boolean) => {
  await page.keyboard.press("Meta+b")
  await expect(page.locator('[data-vxs-part="tree-host"]')).toHaveCount(shown ? 1 : 0)
}

test("a start reads no repository's whole history, however long; a reconnect does once", async ({ page }) => {
  const server = archiveServer()
  server.fill(1_000)
  const asked: URL[] = []
  page.on("request", (request) => asked.push(new URL(request.url())))
  const lists = () => asked.filter((url) => url.pathname.endsWith("/session"))
  const whole = () => asked.filter((url) => url.pathname.endsWith("/experimental/session"))
  await open(page, server, {})
  await expect(row(page, WARN_ID)).toHaveCount(1)
  await page.waitForTimeout(1_500)
  expect(whole()).toEqual([])
  // Each repository's recent ones, once.
  expect(
    lists()
      .map((url) => url.searchParams.get("directory"))
      .sort(),
  ).toEqual(projects.map((item) => item.directory).sort())
  expect(lists().filter((url) => !(Number(url.searchParams.get("limit")) <= 100))).toEqual([])
  server.reconnected()
  await expect.poll(() => new Set(server.reads).size).toBe(projects.length)
  await page.waitForTimeout(1_000)
  // Page by page, and no page twice.
  const pages = whole().map((url) => url.search)
  expect(new Set(pages).size).toBe(pages.length)
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveText("Show 1007 more")
})

test("a session archived elsewhere while the sidebar is closed and the connection down is not listed", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server, {})
  await expect(row(page, "ses_installer")).toHaveCount(1)
  // With the switch off nothing was read that nobody asked for.
  expect(server.reads).toEqual([])
  await toggleSidebar(page, false)
  server.state.quiet = true
  server.archive("ses_installer")
  server.state.quiet = false
  server.reconnected()
  await expect.poll(() => server.reads.length).toBe(projects.length)
  await toggleSidebar(page, true)
  await expect(row(page, WARN_ID)).toHaveCount(1)
  await expect(row(page, "ses_installer")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveText("Show 7 more")
})

test("an answer that comes after the sidebar was closed does not undo an event", async ({ page }) => {
  const server = archiveServer()
  await open(page, server, {})
  await expect(row(page, "ses_installer")).toHaveCount(1)
  server.state.holdList = true
  server.reconnected()
  await expect.poll(() => server.waiting()).toBeGreaterThan(0)
  await toggleSidebar(page, false)
  server.archive("ses_installer")
  await page.waitForTimeout(600)
  server.release()
  await page.waitForTimeout(400)
  await toggleSidebar(page, true)
  await expect(row(page, WARN_ID)).toHaveCount(1)
  await expect(row(page, "ses_installer")).toHaveCount(0)
})

test("Show N more counts right for sessions this window never read, and for one started during a read", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server, {})
  const more = page.getByRole("button", { name: /^Show \d+ more$/ })
  await expect(more).toHaveText("Show 7 more")
  server.update(LOGS.id)
  server.remove(RELEASE.id)
  await page.waitForTimeout(600)
  await expect(more).toHaveText("Show 7 more")
  // One old session that was only counted leaves for the archive, and works on there.
  server.archive("ses_older_6")
  await expect(more).toHaveText("Show 6 more")
  server.update("ses_older_6")
  await page.waitForTimeout(600)
  await expect(more).toHaveText("Show 6 more")
  server.state.holdList = true
  server.reconnected()
  await expect.poll(() => server.waiting()).toBeGreaterThan(0)
  server.create("ses_new", "Started elsewhere")
  await expect(row(page, "ses_new")).toHaveCount(1)
  server.release()
  await page.waitForTimeout(600)
  await expect(row(page, "ses_new")).toHaveCount(1)
  await expect(more).toHaveText("Show 6 more")
})

test("Show N more counts a new session whose folder is written another way", async ({ page }) => {
  const server = archiveServer()
  await open(page, server, {})
  const more = page.getByRole("button", { name: /^Show \d+ more$/ })
  await expect(more).toHaveText("Show 7 more")
  server.create("ses_new", "Started elsewhere", `${projects[0]!.directory}/`)
  await expect(row(page, "ses_new")).toHaveCount(1)
  await expect(more).toHaveText("Show 7 more")
  server.state.holdList = true
  server.reconnected()
  await expect.poll(() => server.waiting()).toBeGreaterThan(0)
  server.create("ses_newer", "Started during the read", `${projects[0]!.directory}/`)
  await expect(row(page, "ses_newer")).toHaveCount(1)
  server.release()
  await page.waitForTimeout(600)
  await expect(more).toHaveText("Show 7 more")
})

test("Show N more is the same whichever list comes last", async ({ page }) => {
  const server = archiveServer()
  server.fill(100)
  server.state.holdRecent = true
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await page.waitForTimeout(300)
  server.state.holdRecent = false
  server.release()
  await expect(row(page, WARN_ID)).toHaveCount(1)
  // The seven of before, and the hundred.
  const more = page.getByRole("button", { name: /^Show \d+ more$/ })
  await expect(more).toHaveText("Show 107 more")
  // One that was only counted leaves for the archive, on a computer whose clock is behind.
  server.archive("ses_fill_99", minutes(4))
  await expect(more).toHaveText("Show 106 more")
})

test("a folder that could not be read while Show archived was off is read when it comes on", async ({ page }) => {
  const server = archiveServer()
  server.state.failList = true
  await open(page, server, {})
  await expect(row(page, WARN_ID)).toHaveCount(1)
  server.reconnected()
  // Until the second try has failed as well.
  await page.waitForTimeout(6_500)
  expect(server.reads.length).toBeGreaterThanOrEqual(2 * projects.length)
  server.state.failList = false
  await showArchived(page)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
})

test("renaming an archived session keeps its repository's older sessions on offer", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  // The app's session total drops with every event of an archived session, more than once here.
  for (const _ of Array.from({ length: 9 })) server.archive(RELEASE.id)
  await page.waitForTimeout(600)
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveText("Show 7 more")
})

test("a session that is archived, comes back and is archived again does not leave a false Show more", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server)
  const more = page.getByRole("button", { name: /^Show \d+ more$/ })
  await expect(more).toHaveText("Show 7 more")
  for (const id of ["ses_installer", WARN_ID]) {
    server.archive(id)
    await expect.poll(() => archivedNames(page)).toHaveLength(SHOWN.length + 1)
    server.unarchive(id)
    await expect.poll(() => archivedNames(page)).toHaveLength(SHOWN.length)
    server.archive(id)
    await expect.poll(() => archivedNames(page)).toHaveLength(SHOWN.length + 1)
    await page.waitForTimeout(300)
    await expect(more).toHaveText("Show 7 more")
    server.unarchive(id)
    await expect.poll(() => archivedNames(page)).toHaveLength(SHOWN.length)
  }
})

test("a session that works on after it was archived does not make Show more grow", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  server.archive("ses_installer")
  await expect.poll(() => archivedNames(page)).toHaveLength(SHOWN.length + 1)
  // More updates than the repository has sessions.
  for (const _ of Array.from({ length: 30 })) server.update("ses_installer")
  for (const _ of Array.from({ length: 30 })) server.update(RELEASE.id)
  await page.waitForTimeout(1500)
  await expect(page.getByRole("button", { name: /^Show \d+ more$/ })).toHaveText("Show 7 more")
})

test("a failed read is said when the switch is pressed", async ({ page }) => {
  const server = archiveServer()
  server.state.failList = true
  await open(page, server, {})
  await showArchived(page)
  await expect(page.getByText("Could not read the archived sessions. Try again.")).toBeVisible()
})

const UNREAD = "Could not read the archived sessions. Try again."

test("a repository that does not answer is said, hides no other and is read again when it is opened", async ({
  page,
}) => {
  const server = archiveServer()
  server.state.missing = site
  await open(page, server, {})
  await showArchived(page)
  await expect(page.getByText(UNREAD)).toBeVisible()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  // Once more after a pause, then no more on its own.
  await expect.poll(() => server.reads.filter((folder) => folder === site).length, { timeout: 8_000 }).toBe(2)
  await page.waitForTimeout(1000)
  server.state.missing = ""
  await page.keyboard.press("Escape")
  await page.locator(`[data-vxs-key="${site}"] [data-component="vxs-tree-project"]`).click()
  await expect(row(page, SITE.id)).toHaveCount(1)
  // The others were read once.
  expect(server.reads.filter((folder) => folder === projects[0]!.directory)).toHaveLength(1)
})

test("a read that failed as the window opened is made up for, and only said when it fails again", async ({ page }) => {
  const server = archiveServer()
  server.state.failList = true
  await open(page, server)
  await expect.poll(() => server.reads.length).toBeGreaterThan(0)
  await expect(page.getByText(UNREAD)).toHaveCount(0)
  await expect(page.getByText(UNREAD)).toBeVisible({ timeout: 8_000 })
  server.state.failList = false
  await page.reload()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
})

test("the archived sessions of a worktree that is away for a moment come once it is back, and nothing is said", async ({
  page,
}) => {
  const server = archiveServer()
  const tree = `${projects[0]!.directory}-tree`
  server.worktrees.push(tree)
  server.state.away = tree
  server.create("ses_tree", "Try it in a worktree", tree)
  const info = server.sessions.get("ses_tree")!
  info.time.archived = info.time.updated + 1
  await open(page, server, {})
  await showArchived(page)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect(row(page, "ses_tree")).toHaveCount(0)
  await expect(page.locator('[data-vxs="toast"], [data-component="toast-v2"], [data-component="toast"]')).toHaveCount(0)
  server.state.away = ""
  // It is read once more after a pause.
  await expect(row(page, "ses_tree")).toHaveCount(1, { timeout: 8_000 })
  expect(server.reads.filter((folder) => folder === tree)).toHaveLength(2)
})

for (const on of [true, false])
  test(`a worktree that is away is told of when its chat is opened, and is loaded when it is back and opened again (${on ? "new design" : "switch off"})`, async ({
    page,
  }) => {
    const server = archiveServer()
    const tree = `${projects[0]!.directory}-tree`
    server.worktrees.push(tree)
    server.create("ses_tree", "Try it in a worktree", tree)
    server.state.away = tree
    await open(page, server, {}, on)
    const notice = page.getByText("Failed to reload vector-tree")
    const go = (path: string) =>
      page.evaluate((path) => {
        history.pushState({}, "", path)
        dispatchEvent(new PopStateEvent("popstate"))
      }, path)
    await page.waitForTimeout(500)
    await expect(page.getByText("vector-tree")).toHaveCount(0)
    await go(`/${base64Encode(tree)}/session/ses_tree`)
    await expect(notice).toHaveCount(1)
    await go(server.setup.paths.session)
    await expect(page).toHaveURL(new RegExp(WARN_ID))
    server.state.away = ""
    const agents = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return url.pathname === "/config" && url.searchParams.get("directory") === tree
    })
    await go(`/${base64Encode(tree)}/session/ses_tree`)
    await agents
  })

test("a message that waits in a worktree that is away says so, though nobody opens its chat", async ({ page }) => {
  const server = archiveServer()
  const tree = `${projects[0]!.directory}-tree`
  server.worktrees.push(tree)
  server.create("ses_tree", "Try it in a worktree", tree)
  server.state.away = tree
  const content = "And the tests?"
  await page.addInitScript(
    (input) => {
      const key = `queue:${encodeURIComponent(input.server)}:ses_tree`
      localStorage.setItem("vector.followup.dat:index", JSON.stringify({ [input.server]: { ses_tree: 1 } }))
      localStorage.setItem(`vector.followup.dat:${key}`, JSON.stringify({ items: [input.item] }))
    },
    {
      server: `http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`,
      item: {
        id: "fol_tree",
        sessionID: "ses_tree",
        sessionDirectory: tree,
        prompt: [{ type: "text", content, start: 0, end: content.length }],
        context: [],
        agent: "build",
        model: { providerID: "vector", modelID: "codium-auto" },
      },
    },
  )
  await open(page, server, {})
  await expect(page.getByText("Failed to reload vector-tree")).toHaveCount(1)
})

test("an extra worktree folder that never answers is not complained about", async ({ page }) => {
  const server = archiveServer()
  const gone = `${projects[0]!.directory}-gone`
  server.worktrees.push(gone)
  server.state.missing = gone
  await open(page, server, {})
  await showArchived(page)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect.poll(() => server.reads.filter((folder) => folder === gone).length, { timeout: 8_000 }).toBe(2)
  await page.waitForTimeout(500)
  await expect(page.getByText(UNREAD)).toHaveCount(0)
})

test("a new connection never asks this server for a repository of another one", async ({ page }) => {
  const other = "http://127.0.0.1:4997"
  const folder = "/srv/packaging"
  const server = archiveServer()
  const saved = JSON.parse(server.setup.storage["vector.global.dat:server"]!) as { projects: Record<string, unknown> }
  server.setup.storage["vector.global.dat:server"] = JSON.stringify({
    ...saved,
    list: [other],
    projects: { ...saved.projects, [other]: [{ worktree: folder, expanded: true }] },
  })
  const old = Array.from({ length: 60 }, (_, index) => ({
    id: `ses_build_${index}`,
    slug: `ses_build_${index}`,
    projectID: "prj_box",
    directory: folder,
    title: `Old build ${index}`,
    version: "dev",
    time: { created: minutes(index * 1_000), updated: minutes(index * 1_000) },
  }))
  const asked: string[] = []
  page.on("request", (request) => {
    if (!request.url().startsWith(other)) asked.push(decodeURIComponent(request.url()))
  })
  // After the scenario's own routes, which would answer for the other server too.
  const install = server.install
  server.install = async (window, baseURL) => {
    await install(window, baseURL)
    await window.route(`${other}/**`, (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === "/global/event") return route.abort()
      const json = url.pathname === "/global/health" ? { healthy: true, version: "2.0.0" } : {}
      const list = url.pathname === "/session" ? old.slice(0, Number(url.searchParams.get("limit") ?? 100)) : []
      return route.fulfill({
        json: ["/session", "/project", "/permission", "/question"].includes(url.pathname) ? list : json,
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      })
    })
  }
  await open(page, server, {})
  const box = page.locator('[data-vxs-part="tree-host"]').filter({ hasText: "127.0.0.1:4997" })
  await box.getByRole("button", { name: "Show more", exact: true }).click()
  await expect(box.getByText("Old build 59", { exact: true })).toBeVisible()
  await page.clock.setFixedTime(new Date(minutes(0).valueOf() + 60_000))
  asked.length = 0
  server.reconnected()
  await expect.poll(() => server.reads.length).toBeGreaterThanOrEqual(projects.length)
  await page.waitForTimeout(500)
  expect(asked.filter((url) => url.includes(folder) || url.includes("127.0.0.1:4997"))).toEqual([])
  await expect(box.getByText("Old build 59", { exact: true })).toBeVisible()
})

test("a new connection reads an unfolded repository again; a failed read offers Show N more once more", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server, {})
  server.state.failList = true
  const more = page.getByRole("button", { name: "Show 7 more" })
  await more.click()
  await page.waitForTimeout(500)
  await expect(more).toBeVisible()
  server.state.failList = false
  await more.click()
  await expect(row(page, "ses_older_6")).toBeVisible()
  server.forget("ses_older_6")
  server.reconnected()
  await expect(row(page, "ses_older_6")).toHaveCount(0)
  await expect(row(page, "ses_older_5")).toBeVisible()
})

test("a repository unfolded and closed before the connection was down has no old rows when it comes back", async ({
  page,
}) => {
  const server = archiveServer()
  await open(page, server, {}, true, `/${base64Encode(site)}/session/ses_site_0`)
  await page.route(/\/file\?/, (route) =>
    route.fulfill({ json: route.request().url().includes("/find/file") ? ["vector"] : [] }),
  )
  await page.getByRole("button", { name: "Show 7 more" }).click()
  await expect(row(page, "ses_older_6")).toBeVisible()
  const vector = page.locator(`[data-vxs-key="${projects[0]!.directory}"]`)
  await vector.hover()
  await vector.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Close repository" }).click()
  await expect(vector).toHaveCount(0)
  server.forget("ses_older_6")
  server.reconnected()
  await expect.poll(() => server.reads).toContain(site)
  await page.locator('[data-vxs-part="tree-host-head"]').first().hover()
  await page.getByRole("button", { name: /^New session on / }).click()
  await page.getByRole("menuitem", { name: "Open a folder…" }).click()
  const picker = page.getByRole("dialog", { name: "Open a folder" })
  await picker.getByRole("textbox", { name: "Folder" }).fill("vector")
  await picker.getByRole("radio", { name: "vector" }).click()
  await picker.getByRole("button", { name: "Open", exact: true }).click()
  await expect(vector).toHaveCount(1)
  await expect(row(page, WARN_ID)).toHaveCount(1)
  await page.waitForTimeout(500)
  await expect(row(page, "ses_older_6")).toHaveCount(0)
  await page.getByRole("button", { name: /^Show \d+ more$/ }).click()
  await expect(row(page, "ses_older_5")).toBeVisible()
  await expect(row(page, "ses_older_6")).toHaveCount(0)
})

test("grouped by Status, archived sessions have a section of their own", async ({ page }) => {
  await open(page, archiveServer(), { archived: true, group: "status" })
  await expect.poll(() => archivedNames(page)).toEqual([...SHOWN, `${SITE.title}, Archived`])
  await expect(page.locator('[data-vxs-part="tree-label"]').last()).toHaveText("Archived3")
})

test("with the switch off, no archived list is read, and the session lists are asked for as before", async ({
  page,
}) => {
  const server = archiveServer()
  const asked: string[] = []
  const lists: URL[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname.endsWith("/experimental/session")) asked.push(request.url())
    else if (url.pathname.endsWith("/session") && url.searchParams.has("roots")) lists.push(url)
  })
  await open(page, server, { archived: true }, false)
  await page.waitForTimeout(1500)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  expect(asked).toEqual([])
  expect(lists.length).toBeGreaterThan(0)
  expect(lists.filter((url) => url.searchParams.has("archived"))).toEqual([])
})
