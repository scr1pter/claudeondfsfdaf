// The Vectorscope overview (U27), on fakes: GitHub, the engine and the models are answered in the page and in the mock
// server (signature-scenarios/vectorscope.ts), so no review leaves this machine.
//
// What it covers: every row and button does what it says, a review of the changes runs to its end, leaves a line in the
// recent runs that opens it again, goes on while another screen is open, and is asked about first when it is large;
// signing in, Vector Local, the checks, a new pull request, and the keyboard.
// Run: bunx playwright test e2e/signature/vectorscope.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { projects, WARN_ID } from "../tools/signature-scenarios/base"
import { calls, card, first, gate, inWorktree, list, open, runs, screen, second, WORKTREE } from "./vectorscope-fixture"

test("opens from the sidebar, filters the pull requests, and Escape goes back", async ({ page }) => {
  const { from } = await open(page)
  // The model card never names a model and asks for one at the same time.
  await expect(page.locator('[data-vxs-part="vs-model"]')).toContainText("Codium Auto")
  await expect(page.locator('[data-vxs-part="vs-model"]')).not.toContainText("Connect a provider")
  await expect(screen(page).getByText("vector · 3 open pull requests")).toBeVisible()
  await expect(list(page).getByRole("button", { name: /^Overview/ })).toHaveAttribute("aria-current", "true")

  const filter = page.getByRole("searchbox", { name: "Filter pull requests" })
  await filter.fill("focus")
  await expect(list(page).getByRole("button", { name: /Recheck keyboard focus/ })).toBeVisible()
  await expect(list(page).getByRole("button", { name: /Warn on review/ })).toHaveCount(0)
  await filter.fill("nothing like this")
  await expect(list(page).getByText("No pull requests match.")).toBeVisible()
  // In a field Escape belongs to the field: the screen stays.
  await filter.press("Escape")
  await expect(screen(page)).toBeVisible()
  await filter.fill("")

  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .focus()
  await page.keyboard.press("Escape")
  await expect(screen(page)).toHaveCount(0)
  expect(page.url()).toBe(from)
})

test("a review of the changes runs to its end, is kept, and opens again after a reload", async ({ page }) => {
  await open(page, { reports: [first, second], noRuns: true })
  await expect(page.getByText("No reviews yet")).toBeVisible()
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  // The result takes the page.
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })

  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(runs(page)).toHaveCount(1)
  await expect(runs(page).first()).toContainText("Blocking")
  await expect(runs(page).first()).toContainText("3 files")
  await expect(runs(page).first()).toContainText("1 blocking")
  await expect(runs(page).first()).toContainText("1 concern")
  await expect(runs(page).first()).toContainText("Codium Auto")
  await expect(runs(page).first()).not.toContainText("Review again")

  // Reviewed again from its result: one finding is gone, one stays, one is new.
  await runs(page).first().click()
  await page.getByRole("button", { name: "Review again" }).click()
  await expect(page.getByText("The added constant is unused", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(runs(page)).toHaveCount(2)
  await expect(runs(page).first()).toContainText("Review again: 1 fixed · 1 still open · 1 new")

  await page.reload()
  await expect(runs(page)).toHaveCount(2)
  await runs(page).nth(1).click()
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible()
  await expect(page.getByText("The added constant is unused", { exact: true })).toHaveCount(0)
})

test("a running review holds the other rows, not the Automatic reviews page, and goes on in Live", async ({ page }) => {
  const answer = gate()
  await open(page, { reports: [first], until: answer.until, noRuns: true })
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(card(page).getByRole("button", { name: "Stop review" })).toBeVisible()
  await expect(card(page).getByText(/Codium so far$/)).toBeVisible()

  const row = list(page).getByRole("button", { name: /Warn on review/ })
  await expect(row).toBeDisabled()
  await expect(row).toHaveAttribute("title", "Available when the review of your changes finishes")
  await expect(page.getByRole("button", { name: "Open pull request #2184" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Review pull request #2171 with Vector" })).toHaveAttribute(
    "aria-disabled",
    "true",
  )

  await list(page)
    .getByRole("button", { name: /^Automatic reviews/ })
    .click()
  await expect(page.getByRole("heading", { name: "Overview" })).toHaveCount(0)
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(card(page).getByRole("button", { name: "Stop review" })).toBeVisible()

  // Away from the screen the review is in Live, and its row leads back to it, whatever page was left open.
  await list(page)
    .getByRole("button", { name: /^Automatic reviews/ })
    .click()
  await page.keyboard.press("Escape")
  await expect(screen(page)).toHaveCount(0)
  await page.locator('[data-vxs-part="live"]').getByText("Vectorscope review · Your changes").click()
  await expect(card(page).getByRole("button", { name: "Stop review" })).toBeVisible()

  // Settings takes the whole window; its own Live list leads there too, and the keyboard goes along.
  await page.keyboard.press("Escape")
  await expect(screen(page)).toHaveCount(0)
  await page.keyboard.press("Meta+Comma")
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  await page.keyboard.press("Meta+Shift+L")
  // Opening puts the focus on Close first; a key pressed before that would land there.
  await expect(page.locator('[data-vxs-live-popover] [data-vxs-part="live-close"]')).toBeFocused()
  await page
    .locator("[data-vxs-live-popover]")
    .getByRole("button", { name: /Vectorscope review · Your changes/ })
    .press("Enter")
  await expect(page.locator("[data-vxs-live-popover]")).toHaveCount(0)
  await expect(card(page).getByRole("button", { name: "Stop review" })).toBeVisible()
  await expect.poll(() => screen(page).evaluate((element) => element.contains(document.activeElement))).toBe(true)
  // Escape goes back the way the person came.
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-vxs-settings="root"]')).toHaveCount(0)
  answer.open()
  await expect(page.locator('[data-vxs-part="live"]').getByText("Vectorscope review · Your changes")).toHaveCount(0, {
    timeout: 20_000,
  })
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(runs(page)).toHaveCount(1)
})

test("a review stays with its repository when another one is opened, and lands in its runs", async ({ page }) => {
  const answer = gate()
  await open(page, { reports: [first], until: answer.until, noRuns: true })
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(card(page).getByRole("button", { name: "Stop review" })).toBeVisible()
  await page.locator('[data-component="vxs-tree-project"]').filter({ hasText: "vectordev.ai" }).click()
  await page.getByText("Show 2 sessions").click()
  await page.getByText("Fix the pricing table").click()
  await expect(screen(page)).toHaveCount(0)
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  // Still the repository that is being reviewed.
  await expect(screen(page).getByText("vector · 3 open pull requests")).toBeVisible()
  await expect(card(page).getByRole("button", { name: "Stop review" })).toBeVisible()
  answer.open()
  await expect(
    screen(page)
      .getByText(/^vectordev\.ai · /)
      .first(),
  ).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible()
  await expect(runs(page)).toHaveCount(0)

  await page.locator("[data-vxs-sidebar]").getByText("Warn on review model evidence").click()
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(screen(page).getByText("vector · 3 open pull requests")).toBeVisible()
  await expect(runs(page)).toHaveCount(1)
  await expect(runs(page).first()).toContainText("Blocking")
})

test("Stop ends a review with what it has found so far", async ({ page }) => {
  const answer = gate()
  await open(page, { reports: [first], until: answer.until, noRuns: true })
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await answer.asked
  await card(page).getByRole("button", { name: "Stop review" }).click()
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(runs(page)).toHaveCount(1)
  await expect(runs(page).first()).toContainText("Incomplete")
})

test("a large review waits for an answer; opening something else turns it down", async ({ page }) => {
  await open(page, { files: 64, reports: [first], noRuns: true })
  await expect(card(page).getByText("61 more files")).toBeVisible()
  const start = card(page).getByRole("button", { name: "Start review" })
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(start).toBeVisible()
  await card(page).getByRole("button", { name: "Cancel" }).click()
  await expect(start).toHaveCount(0)

  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(start).toBeVisible()
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(page.getByText("Vectorscope reads each finding's model evidence")).toBeVisible()
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(card(page).getByRole("button", { name: "Review my changes" })).toBeVisible()

  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await start.click()
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
})

test("pull requests open from the list, the table and a run, and are left as they were", async ({ page }) => {
  await open(page)
  const opened = page.getByText("Vectorscope reads each finding's model evidence")
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(opened).toBeVisible()
  await expect(list(page).getByRole("button", { name: /Warn on review/ })).toHaveAttribute("aria-current", "true")
  // The pull request draws today's view, whose texts keep their room inside the card.
  await expect(page.getByText(/^A reviewer reads the diff/)).not.toHaveCSS("padding-left", "0px")
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()

  await page.getByRole("button", { name: "Open pull request #2179" }).click()
  await expect(opened).toBeVisible()
  expect((await calls(page, "view")).at(-1)).toMatchObject({ number: 2179 })
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()

  // The third run is the older review of #2184.
  await page
    .getByRole("group", { name: /Show runs/ })
    .getByRole("button", { name: "Pull requests" })
    .click()
  await expect(runs(page)).toHaveCount(3)
  await runs(page).nth(1).click()
  await expect(opened).toBeVisible()
  expect((await calls(page, "view")).at(-1)).toMatchObject({ number: 2184 })
})

test("a new pull request: a draft by default, onto the branch that was picked", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "New pull request", exact: true }).click()
  const submit = page.getByRole("button", { name: "Create on GitHub" })
  const title = page.getByRole("textbox", { name: "Title" })
  await expect(title).toBeFocused()
  await expect(submit).toHaveAttribute("aria-disabled", "true")
  await submit.press("Enter")
  expect(await calls(page, "create")).toEqual([])

  await title.fill("Warn on evidence")
  await page.getByRole("textbox", { name: "Description" }).fill("Says when evidence is missing.")
  await page.getByRole("button", { name: "Base branch: main" }).click()
  const search = page.getByPlaceholder("Find or type a branch")
  await expect(search).toBeFocused()
  await search.fill("focus")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Base branch: focus-recheck" })).toBeVisible()
  await expect(page.getByRole("checkbox", { name: "Create as draft" })).toBeChecked()

  // Closed and opened again, what was typed is still there.
  await page.getByRole("button", { name: "New pull request", exact: true }).click()
  await expect(title).toHaveCount(0)
  await page.getByRole("button", { name: "New pull request", exact: true }).click()
  await expect(title).toHaveValue("Warn on evidence")

  await submit.click()
  await expect(page.getByText("Pull request created.")).toBeVisible()
  expect(await calls(page, "create")).toEqual([
    expect.objectContaining({
      title: "Warn on evidence",
      body: "Says when evidence is missing.",
      base: "focus-recheck",
      draft: true,
    }),
  ])
})

test("a failed check shows its log and copies the fix prompt", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page)
  await page.getByRole("button", { name: "Inspect the CI · test failure" }).click()
  await expect(list(page).getByText("test › review.render · TypeError")).toBeVisible()
  await page.getByRole("button", { name: "Copy fix prompt for the agent" }).click()
  await expect(page.getByRole("button", { name: "Copied, paste it to the agent" })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Fix the failing check review.render.")
  await page.getByRole("button", { name: "Hide the CI · test log" }).click()
  await expect(list(page).getByText("test › review.render · TypeError")).toHaveCount(0)
})

test("signed out: the changes can still be reviewed, and signing in brings the pull requests", async ({ page }) => {
  await open(page, { signedIn: false })
  await expect(page.getByRole("button", { name: "New pull request", exact: true })).toHaveCount(0)
  await expect(card(page).getByRole("button", { name: "Review my changes" })).toBeEnabled()
  // Only the changes' runs are in reach.
  await expect(runs(page)).toHaveCount(2)
  const signIn = page.getByRole("region", { name: "Pull requests on GitHub" })
  // The buttons of this box go with it: the keyboard then goes on from the page, not from the top of the window.
  const pane = page.locator('[data-vxs-part="vs-pane"]')
  await signIn.getByRole("button", { name: "Not now" }).press("Enter")
  await expect(signIn).toHaveCount(0)
  await expect(pane).toBeFocused()
  const connect = list(page).getByRole("button", { name: "Connect GitHub" })
  await connect.press("Enter")
  await expect(signIn.getByText("WDJB-MJHT")).toBeVisible()
  await signIn.getByRole("button", { name: "Not now" }).press("Enter")
  // Opened from the list, whose button is still there: it has the keyboard again.
  await expect(connect).toBeFocused()
  await page.reload()
  await signIn.getByRole("button", { name: "Connect GitHub" }).press("Enter", { timeout: 30_000 })
  await expect(signIn.getByText("WDJB-MJHT")).toBeVisible()
  await expect(pane).toBeFocused()
  await signIn.getByRole("button", { name: "Open GitHub" }).click()
  await expect.poll(() => calls(page, "auth.openVerification")).toHaveLength(1)
  await page.evaluate(() => (window as unknown as { __authorizeGithub: () => void }).__authorizeGithub())
  await expect(list(page).getByRole("button", { name: /Warn on review/ })).toBeVisible()
  await expect(signIn).toHaveCount(0)
  await expect(screen(page).getByText("@you", { exact: true }).first()).toBeVisible()

  await page.getByRole("button", { name: "Sign out of GitHub" }).press("Enter")
  await expect(signIn).toBeVisible()
  await expect(pane).toBeFocused()
})

test("a repository that is not on GitHub says so in the list, without an error, and its changes can be reviewed", async ({
  page,
}) => {
  await open(page, { listFails: "NoGithubRemoteError: This repository isn't connected to GitHub yet." })
  await expect(
    list(page).getByText("This repository isn't connected to GitHub yet. Once it is, its pull requests show here."),
  ).toBeVisible()
  await expect(screen(page).getByText("vector · not connected to GitHub")).toBeVisible()
  await expect(screen(page).getByRole("alert")).toHaveCount(0)
  // Nothing here offers what needs GitHub.
  await expect(screen(page).getByRole("button", { name: "New pull request", exact: true })).toBeDisabled()
  await expect(screen(page).getByText("Automatic reviews")).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Checks", exact: true })).toHaveCount(0)
  expect(await calls(page, "ci.runs")).toHaveLength(0)
  await expect(card(page).getByRole("button", { name: "Review my changes" })).toBeEnabled()
})

test("pull requests that cannot be read say why in plain words", async ({ page }) => {
  await open(page, { listFails: "Error invoking remote method 'pr-list': Error: Couldn't reach GitHub." })
  await expect(screen(page).getByRole("alert")).toHaveText("Couldn't reach GitHub.")
  await expect(screen(page).getByRole("button", { name: "New pull request", exact: true })).toBeEnabled()
})

test("Automatic reviews: a sign-in that opens and closes with its own button keeps the keyboard on the page", async ({
  page,
}) => {
  await open(page, { review: true })
  await list(page)
    .getByRole("button", { name: /Automatic reviews/ })
    .click()
  const pane = page.locator('[data-vxs-part="vs-pane"]')
  await pane.getByRole("button", { name: "Update GitHub permissions" }).press("Enter")
  await expect(pane).toBeFocused()
  await pane.getByRole("button", { name: "Close", exact: true }).press("Enter")
  await expect(pane.getByRole("button", { name: "Update GitHub permissions" })).toBeVisible()
  await expect(pane).toBeFocused()
})

test("Vector Local on: no cloud review starts, and the GitHub row says why and can be allowed", async ({ page }) => {
  await open(page, { local: true, reports: [first], noRuns: true })
  const review = card(page).getByRole("button", { name: "Review my changes" })
  await expect(review).toHaveAttribute("aria-disabled", "true")
  await expect(review).toHaveAttribute("title", "Choose a model on your model server first")
  await review.press("Enter")
  await expect(card(page).getByRole("button", { name: "Stop review" })).toHaveCount(0)

  const why = screen(page).getByRole("button", { name: "Why", exact: true })
  await why.click()
  await expect(why).toHaveAttribute("aria-expanded", "true")
  await expect(screen(page).getByText("GitHub Enterprise on your network can be listed instead")).toBeVisible()
  await screen(page).getByRole("button", { name: "Allow…" }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
  // Escape closes the dialog, not the screen under it.
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(screen(page)).toBeVisible()
})

test("Change opens the default models, and the page stays usable in a narrow window", async ({ page }) => {
  await open(page, {}, { width: 760, height: 700 })
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  // The page is under the list there: choosing a row brings it into view.
  await expect(page.getByText("Vectorscope reads each finding's model evidence")).toBeInViewport()
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(page.getByRole("heading", { name: "Overview" })).toBeInViewport()
  const wide = await page.evaluate(() => {
    const root = document.querySelector("[data-vxs-vectorscope]")!
    return [...root.querySelectorAll('[data-vxs-part="vs-body"], [data-vxs-part="vs-pane"]')].map(
      (el) => el.scrollWidth - el.clientWidth,
    )
  })
  expect(wide).toEqual([0, 0])
  await page.getByRole("button", { name: "Change the review model" }).click()
  await expect(page).toHaveURL(/\/place\/settings\/models/)
  await expect(page.getByRole("heading", { name: "Models", level: 1 })).toBeVisible()
})

test("with no task open, the repository it names is the one a review reads", async ({ page }) => {
  await open(page, { reports: [first], noRuns: true })
  await page.goto("/")
  await expect(page.locator('[data-vxs-part="sidebar-verbs"]')).toBeVisible({ timeout: 30_000 })
  const read = page.waitForRequest((request) => /\/vcs\/diff\/raw(?:\?|$)/.test(request.url()))
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(screen(page).getByText("vector · 3 open pull requests")).toBeVisible()
  await expect(card(page).getByText("3 uncommitted files")).toBeVisible()
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  expect(new URL((await read).url()).searchParams.get("directory")).toMatch(/\/vector$/)
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
})

// The start page is still making its new session then. The message box of that session used to end the whole app when it
// went away half built. Not every visit meets that moment, so there are three.
test("opened the moment the sidebar is there, it shows", async ({ page }) => {
  await open(page, { noRuns: true })
  await page.addInitScript(() => {
    const seen = new MutationObserver(() => {
      const rows = [...document.querySelectorAll<HTMLElement>('[data-vxs-part="sidebar-verbs"] button')]
      const row = rows.find((item) => item.textContent?.startsWith("Vectorscope"))
      if (!row) return
      seen.disconnect()
      setTimeout(() => row.click())
    })
    addEventListener("DOMContentLoaded", () => seen.observe(document.body, { childList: true, subtree: true }))
  })
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  for (const _ of [1, 2, 3]) {
    await page.goto("/")
    await expect(page).toHaveURL(/\/place\/vectorscope/, { timeout: 30_000 })
    await expect(screen(page).getByText("vector · 3 open pull requests")).toBeVisible()
  }
  expect(errors).toEqual([])
})

/** The folders the engine is asked about files in, from now on. */
const folders = (page: Page) => {
  const asked: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (/^\/(vcs|file)\//.test(url.pathname)) asked.push(url.searchParams.get("directory") ?? "")
  })
  return () => [...new Set(asked)]
}

test("over a task in a worktree the screen shows the worktree's changes, and a review reads the same", async ({
  page,
}) => {
  await open(page, { reports: [first], noRuns: true }, undefined, inWorktree(page, WARN_ID))
  await expect(
    screen(page)
      .getByText(/^vector-fix-limit · /)
      .first(),
  ).toBeVisible()
  await expect(card(page).getByText("3 uncommitted files")).toBeVisible()
  const asked = folders(page)
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  expect(asked()).toEqual([WORKTREE])
})

const box = "https://build-box.test"
/** A second server that has nothing to say, and is never reached. */
const buildBox = (page: Page) =>
  page.route(`${box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    const answers: Record<string, unknown> = {
      "/global/health": { healthy: true, version: "2.0.0" },
      "/provider": { all: [], connected: [], default: {} },
      "/path": { directory: "/srv/packaging", worktree: "/srv/packaging", home: "/srv", state: "", config: "" },
    }
    return route.fulfill({ json: answers[path] ?? (/(config|status|auth|mcp)$/.test(path) ? {} : []), headers })
  })
const withBuildBox = (setup: { storage?: Record<string, string> }) => {
  const saved = JSON.parse(setup.storage!["vector.global.dat:server"]!) as object
  setup.storage!["vector.global.dat:server"] = JSON.stringify({ ...saved, list: [box] })
}

test("over a draft for another server it names no repository of this computer, and asks it nothing", async ({
  page,
}) => {
  const asked = folders(page)
  await open(page, { noRuns: true }, undefined, {
    path: "/new-session?draftId=away",
    storage: {
      "vector.window.browser.dat:tabs": JSON.stringify([
        { type: "draft", draftID: "away", server: box, directory: "/srv/packaging" },
      ]),
    },
    change: withBuildBox,
    before: () => buildBox(page),
  })
  await expect(card(page).getByText("Open a repository to review its changes")).toBeVisible()
  await expect(card(page).getByRole("button", { name: "Review my changes" })).toBeDisabled()
  await expect(screen(page).getByText(/^(vector|packaging) · /)).toHaveCount(0)
  expect(asked()).toEqual([])
})

test("on another server with no repository, and nothing open, it does not take this computer's last one", async ({
  page,
}) => {
  const asked = folders(page)
  await open(page, { noRuns: true }, undefined, {
    // Started on a page, as after a reload: no task and no draft is under it.
    path: "/place/artifacts",
    storage: {
      "vector.settings.dat:defaultServerUrl": box,
      "vector.last-active-project-path.v1": projects[0]!.directory,
    },
    change: withBuildBox,
    before: () => buildBox(page),
  })
  await expect(card(page).getByText("Open a repository to review its changes")).toBeVisible()
  await expect(card(page).getByRole("button", { name: "Review my changes" })).toBeDisabled()
  await expect(screen(page).getByText(/^vector · /)).toHaveCount(0)
  expect(asked()).toEqual([])
})
