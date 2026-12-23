// Archived rows in the sidebar and Unarchive (U56.4), against a server that keeps its sessions and tells every window
// (signature-scenarios/archived.ts). What matters: no session is archived by mistake and none is lost.
// Run: bunx playwright test e2e/signature/sidebar-archived.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { archiveServer, LOGS, RELEASE, SITE, WARN_ID } from "../tools/signature-scenarios/archived"
import { minutes } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

type Server = ReturnType<typeof archiveServer>
const FAILED = "Could not unarchive this session. Try again."
const WARN = "Warn on review model evidence"

async function open(page: Page, server: Server, view: object = { archived: true }, on = true) {
  await page.clock.setFixedTime(new Date(minutes(0)))
  await page.setViewportSize({ width: 1360, height: 860 })
  await server.install(page, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on,
    storage: { ...server.setup.storage, "vector.global.dat:shell.tree": JSON.stringify({ view }) },
  })
  await page.goto(server.setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const row = (page: Page, id: string) => page.locator(`[data-vxs-part="tree-host"] [data-vxs-key="${id}"]`)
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
    "Move to Cloud computer…",
    "Copy session link",
    "Unarchive session",
  ])
  await page.keyboard.press("Escape")
  await row(page, RELEASE.id).hover()
  await expect(button(page, RELEASE.id, `Unarchive ${RELEASE.title}`)).toBeVisible()
  await expect(button(page, RELEASE.id, `Archive ${RELEASE.title}`)).toHaveCount(0)
})

test("Unarchive in the menu puts an old session back in the list, where it stays", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive session" }).click()
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(`${RELEASE.title}, Done`)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(1))
  expect(server.writes).toEqual([`unarchive ${RELEASE.id}`])
  expect(server.sessions.get(RELEASE.id)!.time.archived).toBeUndefined()
  // "Show 7 more" still counts the seven older ones, not this one.
  await expect(page.getByRole("button", { name: "Show 7 more" })).toBeVisible()
  await page.getByRole("button", { name: "Show 7 more" }).click()
  await expect(row(page, "ses_older_6")).toBeVisible()
  await expect(row(page, RELEASE.id)).toHaveCount(1)
  // And it can be archived again, once its button has settled.
  await page.waitForTimeout(700)
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Archive ${RELEASE.title}`).click()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  await expect(row(page, RELEASE.id)).toHaveCount(1)
})

test("the hover button works by keyboard, and the focus stays with the row", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await row(page, LOGS.id).locator('[data-component="vxs-tree-row"]').focus()
  await page.keyboard.press("Tab")
  await expect(button(page, LOGS.id, `Unarchive ${LOGS.title}`)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(row(page, LOGS.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(`${LOGS.title}, Done`)
  await expect(row(page, LOGS.id).locator('[data-component="vxs-tree-row"]')).toBeFocused()
  expect(server.writes).toEqual([`unarchive ${LOGS.id}`])
})

test("a double click on Unarchive does not archive it again, nor touch another row", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await row(page, SITE.id).waitFor({ state: "detached" })
  await row(page, RELEASE.id).hover()
  await button(page, RELEASE.id, `Unarchive ${RELEASE.title}`).dblclick()
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(`${RELEASE.title}, Done`)
  await page.waitForTimeout(500)
  expect(server.writes).toEqual([`unarchive ${RELEASE.id}`])
})

test("a refused unarchive says so and leaves the row archived, to try again", async ({ page }) => {
  const server = archiveServer()
  server.state.fail = true
  await open(page, server)
  await (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive session" }).click()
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
    await palette.getByRole("textbox").fill("Unarchive session")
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

test("an open menu keeps its action when another window acts first: Unarchive never becomes Archive", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  const item = (await menu(page, RELEASE.id)).getByRole("menuitem", { name: "Unarchive session" })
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
  await page.waitForTimeout(700)
  expect(server.writes).toEqual([])
  // Once it has settled it works as any other.
  await archive.click()
  await expect.poll(() => server.writes).toEqual([`archive ${SITE.id}`])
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

test("an archived list that is older than an event does not undo it", async ({ page }) => {
  const server = archiveServer()
  server.state.holdList = true
  await open(page, server)
  await expect.poll(() => server.waiting()).toBeGreaterThan(3)
  server.unarchive(RELEASE.id)
  server.archive("ses_installer")
  await expect(row(page, RELEASE.id)).toHaveCount(1)
  server.release()
  await expect.poll(() => archivedNames(page)).toEqual(["Shorten Windows installer progress copy, Archived", `${LOGS.title}, Archived`])
  await expect(row(page, RELEASE.id).locator('[data-component="vxs-tree-row"]')).toHaveAccessibleName(`${RELEASE.title}, Done`)
})

test("what happened while the connection was down shows after it comes back", async ({ page }) => {
  const server = archiveServer()
  await open(page, server)
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN)
  server.state.quiet = true
  server.unarchive(LOGS.id)
  server.reconnected()
  await expect.poll(() => archivedNames(page)).toEqual(SHOWN.slice(0, 1))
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

test("a failed read is said when the switch is pressed", async ({ page }) => {
  const server = archiveServer()
  server.state.failList = true
  await open(page, server, {})
  await showArchived(page)
  await expect(page.getByText("Could not read every archived session. Try again.")).toBeVisible()
})

test("grouped by Status, archived sessions have a section of their own", async ({ page }) => {
  await open(page, archiveServer(), { archived: true, group: "status" })
  await expect
    .poll(() => archivedNames(page))
    .toEqual([...SHOWN, `${SITE.title}, Archived`])
  await expect(page.locator('[data-vxs-part="tree-label"]').last()).toHaveText("Archived3")
})

test("with the switch off, no archived list is read", async ({ page }) => {
  const server = archiveServer()
  const asked: string[] = []
  page.on("request", (request) => {
    if (/\/experimental\/session\?/.test(request.url())) asked.push(request.url())
  })
  await open(page, server, { archived: true }, false)
  await page.waitForTimeout(1500)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  expect(asked).toEqual([])
})
