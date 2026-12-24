// The sidebar reads and clears the marks (Failed, unread) of the server whose rows it shows, whichever server's session
// is on screen, one outside the server list included.
// Run: bunx playwright test e2e/signature/server-marks.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

// https: the app's security policy allows plain http to this computer only.
const box = "https://build-box.test"
const directory = "/Users/you/vector"
/** Where the app keeps the second server's marks. */
const BOX_MARKS = `vector.global.dat:${box}\u0000notification`

const mark = (session: string, failed: boolean) => ({
  type: failed ? "error" : "turn-complete",
  directory,
  session,
  time: Date.now(),
  viewed: false,
  ...(failed ? { error: { name: "UnknownError", data: { message: "Checks failed" } } } : {}),
})

/** This computer has a failed and an unread session; `box`, a second server, answers with sessions of its own. */
async function open(page: Page, busy = false) {
  const setup = scenario()
  const session = {
    id: "ses_box",
    slug: "ses_box",
    projectID: "proj_box",
    directory,
    title: "Sign the nightly build",
    version: "dev",
    time: { created: Date.now(), updated: Date.now() },
  }
  const second = { ...session, id: "ses_box_two", slug: "ses_box_two", title: "Upload the nightly build" }
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(`${box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/session": [session, second],
      "/session/ses_box": session,
      "/session/ses_box_two": second,
      "/session/status": busy ? { ses_box: { type: "busy" } } : {},
      "/global/config": {},
      "/config": {},
      "/provider/auth": {},
      "/mcp": {},
      "/provider": { all: [], connected: [], default: {} },
    }
    return route.fulfill({ json: answers[path] ?? [], headers })
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as object
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({ ...saved, list: [box] }),
      "vector.global.dat:notification": JSON.stringify({
        list: [mark("ses_installer", false), mark("ses_packaging", true)],
      }),
      [BOX_MARKS]: JSON.stringify({ list: [mark("ses_other", false)] }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expectMarks(page)
}

const row = (page: Page, id: string) => page.locator(`[data-vxs-key="${id}"]`).first().getByRole("button").first()

async function expectMarks(page: Page) {
  await expect(row(page, "ses_packaging")).toHaveAccessibleName(/Failed: Checks failed/)
  await expect(row(page, "ses_installer")).toHaveAccessibleName(/unread$/)
}

/** As a clicked link or Back and Forward would do. */
const go = (page: Page, server: string, id: string) =>
  page.evaluate(
    (next) => {
      history.pushState({}, "", next)
      dispatchEvent(new PopStateEvent("popstate"))
    },
    `/server/${base64Encode(server)}/session/${id}`,
  )

test("a link to a session on a server outside the list says so, and the sidebar stays", async ({ page }) => {
  await open(page)
  await go(page, "http://203.0.113.9:4096", "ses_elsewhere")
  await expect(page.getByText("not in your server list", { exact: false })).toBeVisible()
  await expectMarks(page)
})

test("another server's session on screen leaves this computer's marks alone", async ({ page }) => {
  await open(page)
  await go(page, box, "ses_box")
  await expect(page.getByText("Sign the nightly build").first()).toBeVisible()
  await expectMarks(page)
})

test("the header's Live list opens the other server's sessions on that server", async ({ page }) => {
  await open(page, true)
  await go(page, box, "ses_box_two")
  await expect(page.getByText("Upload the nightly build").first()).toBeVisible()
  // The header lists what is live while the sidebar does not.
  await page.locator('[data-vxs-part="sidebar-chrome"] button').first().click()
  await page.locator('[data-vxs-part="live-pill"]').click()
  await page.locator('[data-vxs-part="live-row"]', { hasText: "Sign the nightly build" }).first().click()
  await expect(page.locator("[data-vxs-live-popover]")).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/server/${base64Encode(box)}/session/ses_box$`))
})

test("a repository's Clear notifications clears its own server's marks", async ({ page }) => {
  await open(page)
  await go(page, box, "ses_box")
  await expect(page.getByText("Sign the nightly build").first()).toBeVisible()
  const repository = page.locator('[data-vxs-part="tree-project"]').first()
  await repository.hover()
  await repository.locator('[data-vxs-part="tree-actions"] button').last().click()
  await page.getByRole("menuitem", { name: "Clear notifications" }).click()
  await expect(page.getByRole("button", { name: /Failed: Checks failed|, unread$/ })).toHaveCount(0)
  // Nothing is left to clear.
  await repository.hover()
  await repository.locator('[data-vxs-part="tree-actions"] button').last().click()
  await expect(page.getByRole("menuitem", { name: "Clear notifications" })).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Escape")
  expect(await page.evaluate((key) => localStorage.getItem(key), BOX_MARKS)).toContain('"viewed":false')
})

test("Clear notifications is off for a repository that has none", async ({ page }) => {
  await open(page)
  const clear = page.getByRole("menuitem", { name: "Clear notifications" })
  const more = async (index: number) => {
    const repository = page.locator('[data-vxs-part="tree-project"]').nth(index)
    await repository.hover()
    await repository.locator('[data-vxs-part="tree-actions"] button').last().click()
    await expect(clear).toBeVisible()
  }
  await more(1)
  await expect(clear).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(clear).toHaveCount(0)
  await more(0)
  await expect(clear).toBeEnabled()
  await clear.click()
  await expect(clear).toHaveCount(0)
  await more(0)
  await expect(clear).toBeDisabled()
})

test("Mark all read reads this computer's marks, not the other server's", async ({ page }) => {
  await open(page)
  await go(page, box, "ses_box")
  await expect(page.getByText("Sign the nightly build").first()).toBeVisible()
  await page.locator('[data-vxs-part="tree-host-head"]').first().hover()
  await page.locator('[data-component="vxs-tree-view"]').first().click()
  await page.getByRole("menuitem", { name: "Mark all read" }).click()
  await expect(page.getByRole("button", { name: /Failed: Checks failed|, unread$/ })).toHaveCount(0)
  expect(await page.evaluate((key) => localStorage.getItem(key), BOX_MARKS)).toContain('"viewed":false')
})
