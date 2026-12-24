// SessionTools view=notfound and view=child (U34A): a session that is not there, and a subagent's session.
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario, WARN_ID } from "../tools/signature-scenarios/base"
import views, { CHILD_ID, MISSING_ID } from "../tools/signature-scenarios/session-views"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

async function open(page: Page, view: "missing" | "child", on = true, storage: Record<string, string> = {}) {
  await page.setViewportSize({ width: 1520, height: 900 })
  const setup = views({ view })
  await installScenario(page, setup, test.info().project.use.baseURL!)
  await seedSignature(page, { on, storage: { ...setup.storage, ...storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

test("a session that is not there: the board's words, an empty header, and a way out", async ({ page }) => {
  await open(page, "missing")
  const missing = page.locator("[data-vxs-session-missing]")
  await expect(missing.getByRole("heading", { name: "This session cannot be found" })).toBeVisible()
  await expect(missing).toContainText("This tab points to a session that no longer exists on this server.")
  await expect(missing.getByLabel("Session ID")).toHaveText(MISSING_ID)
  const header = page.locator("[data-vxs-header]")
  await expect(header).toHaveCount(1)
  await expect(header.getByRole("button")).toHaveCount(0)
  // It never had a tab, so there is none to go on to.
  await missing.getByRole("button", { name: "Close tab" }).focus()
  await page.keyboard.press("Enter")
  await expect(missing).toHaveCount(0)
  await expect(page).not.toHaveURL(new RegExp(MISSING_ID))
})

test("closing the tab of a missing session goes on to the next one, which opens", async ({ page, baseURL }) => {
  const setup = views({ view: "missing" })
  await page.setViewportSize({ width: 1520, height: 900 })
  const server = "http://127.0.0.1:4096"
  await installScenario(page, setup, baseURL!)
  await seedSignature(page, {
    storage: {
      ...setup.storage,
      "vector.window.browser.dat:tabs": JSON.stringify(
        [MISSING_ID, WARN_ID].map((sessionId) => ({ type: "session", server, sessionId })),
      ),
    },
  })
  await page.goto(`/server/${base64Encode(server)}/session/${MISSING_ID}`)
  await page.locator("[data-vxs-session-missing]").getByRole("button", { name: "Close tab" }).click()
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await expect(page.locator("[data-vxs-session-missing]")).toHaveCount(0)
  await expect(page.locator("[data-vxs-transcript]")).toBeVisible()
})

test("the header of a missing session keeps the way back to a hidden sidebar", async ({ page }) => {
  await open(page, "missing", true, { [SIDEBAR_KEY]: JSON.stringify({ mode: "hidden", width: 383 }) })
  await expect(page.locator("[data-vxs-session-missing]")).toBeVisible()
  await page.getByRole("button", { name: "Show sidebar" }).click()
  await expect(page.locator("[data-vxs-sidebar]")).toBeVisible()
})

test("a subagent's session says who started it, first, and its notice leads to both places", async ({ page }) => {
  await open(page, "child")
  const transcript = page.locator("[data-vxs-transcript]")
  const note = transcript.getByRole("note").filter({ hasText: "Started by" })
  await expect(note).toHaveText("Started by Recheck keyboard focus across menu reads")
  const ask = transcript.getByText("Read menus twice only when they change.")
  await expect(ask).toBeVisible()
  const [first, second] = await Promise.all([note.boundingBox(), ask.boundingBox()])
  expect(first!.y + first!.height).toBeLessThan(second!.y)
  // The branch and the status stand after the title, not beside the tools at the right.
  const header = page.locator("[data-vxs-header]")
  const chips = [
    header.locator('[data-vxs-part="header-title-group"]'),
    header.locator('[data-vxs-part="branch-chip"]'),
    header.getByRole("button", { name: "Status: Working" }),
  ]
  const [title, branch, status] = await Promise.all(chips.map((part) => part.boundingBox()))
  expect(Math.round(branch!.x - title!.x - title!.width)).toBe(4)
  expect(Math.round(status!.x - branch!.x - branch!.width)).toBe(4)
  const notice = page.locator('[data-vxs-composer="child"]')
  await expect(notice).toContainText("This is a subagent. Talk to it from Background tasks.")
  await expect(page.locator('[data-component="prompt-input"]')).toHaveCount(0)
  await notice.getByRole("button", { name: "Talk to this subagent" }).click()
  await expect(page.getByRole("complementary", { name: "Background tasks" })).toBeVisible()
  await notice.getByRole("button", { name: "Back to main session" }).click()
  await expect(page).not.toHaveURL(new RegExp(CHILD_ID))
  await expect(transcript.getByRole("note").filter({ hasText: "Started by" })).toHaveCount(0)
})

test("flag off: today's words, and Close Tab works there too", async ({ page }) => {
  await open(page, "missing", false)
  await expect(page.locator("[data-vxs-session-missing], [data-vxs-header]")).toHaveCount(0)
  await expect(page.getByText("This session cannot be found")).toBeVisible()
  await page.getByRole("button", { name: "Close Tab" }).click()
  await expect(page.getByText("This session cannot be found")).toHaveCount(0)
})
