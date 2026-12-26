// The review of an agent's isolated work (U26C): the sheet, the selective review, and above all what they send. The
// desktop is the stand-in of workflow-review.ts, so nothing is merged, pushed or started.
// Run: bunx playwright test e2e/signature/workflow-review.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import scenario, {
  RECHECK_AGENT,
  RUN,
  SWARM_AGENT,
  type ReviewDesk,
  type WorkflowReviewOptions,
} from "../tools/signature-scenarios/workflow-review"
import { seedSignature } from "./flag"

declare global {
  interface Window {
    reviewDesk: ReviewDesk
  }
}

const FIRST = "Review Swarm worker 2"
const SECOND = "Review Recheck keyboard focus across menu reads"

async function open(page: Page, options: WorkflowReviewOptions = {}, input: { on?: boolean; width?: number } = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: input.on ?? true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

/** As a person opens it: More, Coordinated runs, "Review & merge" beside the agent. */
async function fromDrawer(page: Page) {
  await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^More/ }).click()
  await page.getByRole("menuitem", { name: /^Coordinated runs/ }).click()
  await page.getByRole("button", { name: "Review and merge Swarm worker 2" }).click()
  const sheet = page.getByRole("dialog", { name: FIRST })
  await expect(sheet).toBeFocused()
  return sheet
}

async function openSheet(page: Page, options: WorkflowReviewOptions = {}) {
  await open(page, options)
  return fromDrawer(page)
}

async function openDialog(page: Page, target: WorkflowReviewOptions["open"], options: WorkflowReviewOptions = {}) {
  await open(page, { ...options, open: target })
  const dialog = page.getByRole("dialog", { name: "Selective review" })
  await expect(dialog).toBeVisible()
  return dialog
}

const button = (panel: Locator, name: string) => panel.getByRole("button", { name, exact: true })
const calls = (page: Page) => page.evaluate(() => window.reviewDesk.calls.filter((call) => call !== "mainDiff"))
/** The second press counts once the first can no longer be a double click. */
async function confirm(page: Page, panel: Locator, first: string, second: string) {
  await button(panel, first).click()
  await page.waitForTimeout(500)
  await button(panel, second).click()
}
/** The agent's folder gets another diff than the one on screen. */
const changeFolder = (page: Page) =>
  page.evaluate((id) => {
    const agent = window.reviewDesk.agents.find((item) => item.id === id)!
    agent.diff = String(agent.diff).replace("firstEnabled(items())", "somethingElse()")
    agent.revision = Number(agent.revision) + 1
  }, SWARM_AGENT)
const focusInside = (panel: Locator) =>
  expect.poll(() => panel.evaluate((element) => element.contains(document.activeElement))).toBe(true)

test("the sheet shows the agent it was opened for, and closes by Escape, by its button and by a press beside it", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  await expect(sheet).toContainText("Vector · vector-parallel/swarm-worker-2-4b1e9c07 · Codium Auto")
  await expect(sheet.locator(".vxs-rv-tile")).toHaveText(["Files3", "Added+142", "Removed−18", "RiskMedium"])
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await expect(page.locator("[data-vxs-sidebar]")).toBeVisible()
  await fromDrawer(page)
  await button(sheet, "Close review").click()
  await expect(sheet).toHaveCount(0)
  await fromDrawer(page)
  await page.mouse.click(300, 450)
  await expect(sheet).toHaveCount(0)
  expect(await calls(page)).toEqual([])
})

test("an agent at work again in its own chat offers Stop alone, which stops that chat", async ({ page }) => {
  // Its session is busy in this scenario, while its record still says "needs review".
  const sheet = await openSheet(page, { agent: { agentSessionId: "ses_swarm2" } })
  const aborted: string[] = []
  await page.route(/\/session\/[^/]+\/abort/, (route) => {
    aborted.push(new URL(route.request().url()).pathname)
    return route.fulfill({ json: true, headers: { "access-control-allow-origin": "*" } })
  })
  await expect(sheet.locator(".vxs-rv-status")).toHaveText("Working")
  await expect(sheet.locator("[data-vector-merge-action]")).toHaveCount(0)
  for (const name of ["Discard", "Open PR"]) await expect(button(sheet, name)).toHaveCount(0)
  await expect(button(sheet, "Merge approved")).toHaveAttribute("aria-disabled", "true")
  await sheet.getByRole("button", { name: /^Stop/ }).click()
  await expect.poll(() => aborted).toEqual(["/session/ses_swarm2/abort"])
  expect(await calls(page)).toEqual([`stop ${SWARM_AGENT}`])
})

test("Merge all asks once more, and a double click is not an answer", async ({ page }) => {
  const sheet = await openSheet(page)
  const merge = sheet.locator("[data-vector-merge-action]")
  await merge.dblclick()
  await expect(merge).toHaveText("Confirm merge")
  expect(await calls(page)).toEqual([])
  await page.evaluate(() => void (window.reviewDesk.hold.merge = true))
  await page.waitForTimeout(500)
  await merge.dblclick()
  await expect(merge).toHaveText("Merging…")
  await merge.click({ force: true })
  await page.evaluate(() => window.reviewDesk.release("merge"))
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Merged")
  await expect(merge).toHaveCount(0)
  await expect(button(sheet, "Discard")).toHaveCount(0)
  await focusInside(sheet)
  expect(await calls(page)).toEqual([`merge ${SWARM_AGENT}`])
})

test("an agent whose helper still works in the background is not finished, and Stop reaches the helper", async ({
  page,
}) => {
  // The status as the engine tells it when the review opens: the agent's own session is idle, the one it started is not.
  await open(page, { agent: { agentSessionId: "ses_recheck" } })
  await page.route(/\/session\/status/, (route) =>
    route.fulfill({ json: { ses_swarm2: { type: "busy" } }, headers: { "access-control-allow-origin": "*" } }),
  )
  const aborted: string[] = []
  await page.route(/\/session\/[^/]+\/abort/, (route) => {
    aborted.push(new URL(route.request().url()).pathname)
    return route.fulfill({ json: true, headers: { "access-control-allow-origin": "*" } })
  })
  const sheet = await fromDrawer(page)
  await expect(sheet.locator(".vxs-rv-status")).toHaveText("Working")
  await expect(sheet.locator("[data-vector-merge-action]")).toHaveCount(0)
  await sheet.getByRole("button", { name: /^Stop/ }).click()
  await expect.poll(() => aborted).toContain("/session/ses_swarm2/abort")
})

test("the question before Merge all names the branch it goes into, and another checkout asks again", async ({
  page,
}) => {
  const sheet = await openSheet(page, { agent: { swarmRole: undefined } })
  const checkout = { current: "main", branches: [] }
  await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
    route.fulfill({ json: checkout, headers: { "access-control-allow-origin": "*" } }),
  )
  await button(sheet, "Merge all").click()
  await expect(sheet.getByText("Merges into main of vector, the branch checked out now.")).toBeVisible()
  checkout.current = "feature"
  await page.waitForTimeout(500)
  await button(sheet, "Confirm merge").click()
  await expect(sheet.getByRole("alert")).toContainText("Another branch is checked out now")
  expect(await calls(page)).toEqual([])
  await button(sheet, "Merge all").click()
  await expect(sheet.getByText("Merges into feature of vector, the branch checked out now.")).toBeVisible()
  await page.waitForTimeout(500)
  await button(sheet, "Confirm merge").click()
  await expect.poll(() => calls(page)).toEqual([`merge ${SWARM_AGENT}`])
})

test("Merge approved stops at another checkout too, and names it before it can be pressed again", async ({ page }) => {
  await open(page, { agent: { swarmRole: undefined } })
  const checkout = { current: "main", branches: [] }
  await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
    route.fulfill({ json: checkout, headers: { "access-control-allow-origin": "*" } }),
  )
  const sheet = await fromDrawer(page)
  await sheet.locator(".vxs-rv-approve").first().click()
  const merge = button(sheet, "Merge approved")
  await expect(merge).toHaveAttribute("title", "Merges into main of vector, the branch checked out now.")
  checkout.current = "feature"
  await merge.click()
  await expect(sheet.getByRole("alert")).toContainText("Another branch is checked out now")
  await expect(sheet.getByText("Merges into feature of vector, the branch checked out now.")).toBeVisible()
  expect(await calls(page)).toEqual([])
  await merge.click()
  await expect.poll(async () => (await calls(page)).length).toBe(1)
})

// The desktop's own sentence; parallel-workspaces.review.test.ts there puts the review against the real refusal.
const OTHER_BRANCH =
  "This work was to go into feature, but your repository is on main now. Nothing was merged. Switch back to feature, or merge again to put it into main."

for (const [all, name, first, second] of [
  [true, "merge", "Merge all", "Confirm merge"],
  [false, "mergeSelection", "Merge approved", "Merge approved"],
] as const)
  test(`${first} asks before work that started from another branch goes into this one`, async ({ page }) => {
    await open(page, { agent: { swarmRole: undefined, sourceBranch: "feature" } })
    await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
      route.fulfill({ json: { current: "main", branches: [] }, headers: { "access-control-allow-origin": "*" } }),
    )
    const sheet = await fromDrawer(page)
    const sent = () => page.evaluate((name) => window.reviewDesk.expected[name] as { branch?: string }, name)
    const count = async () => (await calls(page)).filter((call) => call.startsWith(`${name} `)).length
    await page.evaluate(([name, words]) => void (window.reviewDesk.fail[name!] = words!), [name, OTHER_BRANCH])
    if (all) await confirm(page, sheet, first, second)
    if (!all) {
      await sheet.locator(".vxs-rv-approve").first().click()
      await button(sheet, first).click()
    }
    await expect(sheet.getByRole("alert")).toHaveText(OTHER_BRANCH)
    expect((await sent()).branch).toBe("feature")
    expect(await count()).toBe(1)
    // A key that is still held is no answer.
    const next = button(sheet, second)
    await expect(next).not.toHaveAttribute("aria-disabled", "true")
    await page.waitForTimeout(500)
    await sheet.focus()
    await page.keyboard.down("Enter")
    await next.focus()
    await page.keyboard.down("Enter")
    await page.keyboard.up("Enter")
    expect(await count()).toBe(1)
    await expect(sheet.getByRole("alert")).toHaveText(OTHER_BRANCH)
    await next.click()
    await expect.poll(count).toBe(2)
    expect((await sent()).branch).toBe("main")
  })

test("a run's selective review names the branch too, and stops at another one", async ({ page }) => {
  const checkout = { current: "main", branches: [] }
  const dialog = await openDialog(page, { run: RUN })
  await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
    route.fulfill({ json: checkout, headers: { "access-control-allow-origin": "*" } }),
  )
  await dialog.locator(".vxs-rv-approve").first().click()
  const merge = button(dialog, "Merge approved")
  await merge.click()
  await expect(dialog.getByRole("alert")).toContainText("Another branch is checked out now")
  await expect(dialog.getByText("Merges into main of vector, the branch checked out now.")).toBeVisible()
  await expect(merge).toHaveAttribute("title", "Merges into main of vector, the branch checked out now.")
  expect(await calls(page)).toEqual([])
  await merge.click()
  await expect.poll(async () => (await calls(page)).length).toBe(1)
  expect(await page.evaluate(() => window.reviewDesk.expected["run.mergeSelection"])).toEqual({ branch: "main" })
})

test("Merge all, Merge approved and Open PR hold the desktop to what was on screen", async ({ page }) => {
  await open(page, { agent: { swarmRole: undefined } })
  await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
    route.fulfill({ json: { current: "main", branches: [] }, headers: { "access-control-allow-origin": "*" } }),
  )
  const sheet = await fromDrawer(page)
  const shown = await page.evaluate(() => String(window.reviewDesk.agents[0]!.diff))
  const expected = (name: string) => page.evaluate((name) => window.reviewDesk.expected[name], name)
  await confirm(page, sheet, "Open PR", "Confirm GitHub PR")
  await expect.poll(() => expected("pullRequest")).toEqual({ diff: shown })
  await sheet.locator(".vxs-rv-approve").first().click()
  await button(sheet, "Merge approved").click()
  await expect.poll(() => expected("mergeSelection")).toEqual({ diff: shown, branch: "main" })
  await expect(sheet.locator(".vxs-rv-tile").first()).toHaveText("Files2")
  const left = await page.evaluate(() => String(window.reviewDesk.agents[0]!.diff))
  await button(sheet, "Merge all").click()
  await expect(sheet.getByText("Merges into main of vector, the branch checked out now.")).toBeVisible()
  await page.waitForTimeout(500)
  await button(sheet, "Confirm merge").click()
  await expect.poll(() => expected("merge")).toEqual({ diff: left, branch: "main" })
})

test("when the changes cannot be read again nothing merges, and Try again reads them", async ({ page }) => {
  const sheet = await openSheet(page, { agent: { swarmRole: undefined } })
  await page.evaluate(() => void (window.reviewDesk.fail.refresh = "The folder is busy."))
  await confirm(page, sheet, "Merge all", "Confirm merge")
  const line = sheet.getByRole("alert")
  await expect(line).toContainText("The folder is busy.")
  expect(await calls(page)).toEqual([])
  await page.evaluate(() => void (window.reviewDesk.fail.refresh = "Still busy."))
  await line.getByRole("button", { name: "Try again" }).click()
  await expect(line).toContainText("Still busy.")
  await line.getByRole("button", { name: "Try again" }).click()
  await expect(line).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-vxs-review]"))).toBe(true)
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect.poll(() => calls(page)).toEqual([`merge ${SWARM_AGENT}`])
})

test("Open PR says when the repository's own check before a commit is skipped", async ({ page }) => {
  const sheet = await openSheet(page, { agent: { swarmRole: undefined, skipsCommitCheck: true } })
  const line = sheet.getByText("Your repository's own check before a commit does not run on this pull request.")
  await button(sheet, "Merge all").click()
  await expect(button(sheet, "Confirm merge")).toBeVisible()
  await expect(line).toHaveCount(0)
  await button(sheet, "Open PR").click()
  await expect(button(sheet, "Confirm GitHub PR")).toBeVisible()
  await expect(line).toBeVisible()
})

test("a merged agent is removed only on a second press, with what it deletes on screen", async ({ page }) => {
  const sheet = await openSheet(page, { agent: { swarmRole: undefined, swarmRunId: undefined } })
  await confirm(page, sheet, "Merge all", "Confirm merge")
  const removals = async () => (await calls(page)).filter((call) => call.startsWith("remove"))
  const line = sheet.getByText("it is deleted with every file in it that was not merged")
  await button(sheet, "Remove from list").dblclick()
  await expect(line).toBeVisible()
  expect(await removals()).toEqual([])
  // The desktop's own question comes back, and stays on screen while the next press asks.
  await page.evaluate(
    () =>
      void (window.reviewDesk.fail.remove = "1 file that git ignores is deleted too: data/big.db. Remove it again."),
  )
  await page.waitForTimeout(500)
  await button(sheet, "Confirm removal").dblclick()
  await expect(sheet.getByRole("alert")).toContainText("data/big.db")
  expect(await removals()).toHaveLength(1)
  await expect(line).toHaveCount(0, { timeout: 5000 })
  await button(sheet, "Remove from list").click()
  await expect(line).toBeVisible()
  await expect(sheet.getByRole("alert")).toContainText("data/big.db")
  await page.waitForTimeout(500)
  await button(sheet, "Confirm removal").click()
  await expect(sheet).toHaveCount(0)
  expect(await removals()).toHaveLength(2)
})

test("a discarded agent has no Remove: its group may still use the folder", async ({ page }) => {
  const sheet = await openSheet(page, { agent: { swarmRole: undefined, swarmRunId: undefined } })
  await confirm(page, sheet, "Discard", "Confirm discard")
  await expect(button(sheet, "Merge all")).toHaveCount(0)
  await expect(button(sheet, "Remove from list")).toHaveCount(0)
})

test("an agent that worked in the repository itself is only marked done", async ({ page }) => {
  const sheet = await openSheet(page, {
    agent: { swarmRole: undefined, isolatedPath: projects[0]!.directory, sourcePath: projects[0]!.directory },
  })
  await expect(sheet.getByText("Its changes are already there")).toBeVisible()
  for (const name of ["Merge all", "Discard", "Open PR"]) await expect(button(sheet, name)).toHaveCount(0)
  await sheet.locator(".vxs-rv-approve").first().click()
  await expect(button(sheet, "Merge approved")).toHaveAttribute("aria-disabled", "true")
  await button(sheet, "Done").click()
  await expect(sheet).toHaveCount(0)
  expect(await calls(page)).toEqual([`remove ${SWARM_AGENT}`])
})

test("a run's worker says that its merge does not reach the repository", async ({ page }) => {
  const sheet = await openSheet(page)
  await button(sheet, "Merge all").click()
  await expect(sheet.getByText("Merges into the run’s own copy, not into your repository.")).toBeVisible()
})

test("Merge all by keyboard: a held Enter key arms it and no more, and an unanswered question goes away", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  const merge = sheet.locator("[data-vector-merge-action]")
  await merge.focus()
  await page.keyboard.down("Enter")
  await page.waitForTimeout(600)
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(merge).toHaveText("Confirm merge")
  expect(await calls(page)).toEqual([])
  await expect(merge).toHaveText("Merge all", { timeout: 5_000 })
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  await page.keyboard.press("Enter")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Merged")
  await focusInside(sheet)
  expect(await calls(page)).toEqual([`merge ${SWARM_AGENT}`])
})

test("changes the list notices take the question back and say so", async ({ page }) => {
  const sheet = await openSheet(page)
  await button(sheet, "Merge all").click()
  await changeFolder(page)
  await expect(sheet.locator(".vxs-rv-changes")).toContainText("somethingElse()")
  await expect(sheet.getByText("not the ones you were looking at")).toBeVisible()
  const merge = sheet.locator("[data-vector-merge-action]")
  await expect(merge).toHaveText("Merge all")
  // A press that was on its way was meant for the old changes: it neither merges nor asks. The next one asks again.
  await merge.click()
  await expect(merge).toHaveText("Merge all")
  await expect(sheet.getByText("not the ones you were looking at")).toBeVisible()
  await merge.click()
  await expect(merge).toHaveText("Confirm merge")
  await expect(sheet.getByText("not the ones you were looking at")).toBeVisible()
  expect(await calls(page)).toEqual([])
})

test("changes that arrive after the question stop the merge and say so", async ({ page }) => {
  const sheet = await openSheet(page)
  await button(sheet, "Merge all").click()
  // The folder changes without the list noticing: only the check right before the merge can see it.
  await page.evaluate(() => {
    window.reviewDesk.listed = structuredClone(window.reviewDesk.agents)
  })
  await changeFolder(page)
  await page.waitForTimeout(500)
  await sheet.locator("[data-vector-merge-action]").click()
  await expect(sheet.getByRole("alert")).toContainText("not the ones you were looking at")
  await expect(sheet.locator("[data-vector-merge-action]")).toHaveText("Merge all")
  expect(await calls(page)).toEqual([])
  await page.evaluate(() => {
    window.reviewDesk.listed = undefined
  })
  // The new changes are on screen now, and can be merged after another look.
  await expect(sheet.locator(".vxs-rv-changes")).toContainText("somethingElse()")
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Merged")
  expect(await calls(page)).toEqual([`merge ${SWARM_AGENT}`])
})

test("changes that the list brings between the two presses: the second press answers nothing and the warning stays", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  const merge = sheet.locator("[data-vector-merge-action]")
  // The app's own refresh, held back until the question is on screen.
  await page.evaluate((id) => {
    const { api } = window as unknown as { api: { parallelWorkspaces: { list: () => Promise<unknown> } } }
    const list = api.parallelWorkspaces.list
    api.parallelWorkspaces.list = () =>
      new Promise((resolve) => {
        const wait = setInterval(() => {
          if (document.querySelector("[data-vector-merge-action]")?.textContent !== "Confirm merge") return
          clearInterval(wait)
          api.parallelWorkspaces.list = list
          const agent = window.reviewDesk.agents.find((item) => item.id === id)!
          agent.diff = String(agent.diff).replace("firstEnabled(items())", "somethingElse()")
          agent.revision = Number(agent.revision) + 1
          resolve(list())
        }, 20)
      })
    const held = api.parallelWorkspaces.list
    api.parallelWorkspaces.list = () => {
      document.documentElement.dataset.held = "yes"
      return held()
    }
  }, SWARM_AGENT)
  await expect(page.locator("html")).toHaveAttribute("data-held", "yes")
  await button(sheet, "Merge all").click()
  await expect(sheet.getByRole("alert")).toContainText("not the ones you were looking at")
  await merge.click()
  await expect(merge).toHaveText("Merge all")
  await expect(sheet.getByRole("alert")).toContainText("not the ones you were looking at")
  expect(await calls(page)).toEqual([])
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Merged")
  expect(await calls(page)).toEqual([`merge ${SWARM_AGENT}`])
})

test("the sheet stays on its agent when the lists change, and offers nothing once that agent is gone", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  await page.evaluate((id) => {
    window.reviewDesk.agents = window.reviewDesk.agents.filter((item) => item.id !== id)
  }, SWARM_AGENT)
  await expect(sheet.getByText("This is the last review it had.")).toBeVisible()
  await expect(sheet).toHaveAccessibleName(FIRST)
  await expect(sheet.locator("[data-vector-merge-action]")).toHaveAttribute("aria-disabled", "true")
  await expect(button(sheet, "Open Vector")).toHaveAttribute("aria-disabled", "true")
  await sheet.getByRole("radio", { name: "Main" }).click()
  await expect(sheet.getByText("could not read the main working tree")).toBeVisible()
  await sheet.locator("[data-vector-merge-action]").click({ force: true })
  await page.waitForTimeout(500)
  await sheet.locator("[data-vector-merge-action]").click({ force: true })
  expect(await calls(page)).toEqual([])
})

test("a failed merge shows the desktop's words and can be tried again", async ({ page }) => {
  const sheet = await openSheet(page)
  await page.evaluate(() => void (window.reviewDesk.fail.merge = "menu.tsx conflicts with the repository."))
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect(sheet.getByRole("alert")).toHaveText("menu.tsx conflicts with the repository.")
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Merged")
  await expect(sheet.getByRole("alert")).toHaveCount(0)
})

test("Open PR and Discard ask once more; one question replaces the other", async ({ page }) => {
  const sheet = await openSheet(page)
  await button(sheet, "Discard").click()
  await expect(button(sheet, "Confirm discard")).toBeVisible()
  await button(sheet, "Open PR").click()
  await expect(button(sheet, "Discard")).toBeVisible()
  await page.waitForTimeout(500)
  await button(sheet, "Confirm GitHub PR").click()
  await expect(sheet.getByRole("link", { name: "View PR", exact: true })).toHaveAttribute(
    "href",
    "https://example.com/pull/2191",
  )
  await expect(button(sheet, "Open PR")).toHaveCount(0)
  await expect(sheet.getByRole("link", { name: "View preview" })).toHaveAttribute("href", "http://localhost:5174/")
  await focusInside(sheet)
  await confirm(page, sheet, "Discard", "Confirm discard")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Discarded")
  expect(await calls(page)).toEqual([`pullRequest ${SWARM_AGENT}`, `discard ${SWARM_AGENT}`])
})

test("Merge approved sends the ticked changes alone, by keyboard", async ({ page }) => {
  const sheet = await openSheet(page)
  const approved = button(sheet, "Merge approved")
  await expect(approved).toHaveAttribute("aria-disabled", "true")
  const tick = sheet.getByRole("checkbox", { name: "Approve this change" })
  await sheet.getByRole("button", { name: /^popover\.tsx/ }).focus()
  await page.keyboard.press("Enter")
  await expect(sheet.locator(".vxs-rv-path")).toContainText("components/popover.tsx")
  await tick.focus()
  await page.keyboard.press("Space")
  await expect(tick).toHaveAttribute("aria-checked", "true")
  await expect(sheet.getByText("1 of 3 files approved")).toBeVisible()
  await approved.focus()
  await page.keyboard.press("Enter")
  await expect(sheet.getByText("0 of 2 files approved")).toBeVisible()
  const sent = await calls(page)
  expect(sent).toHaveLength(1)
  expect(JSON.parse(sent[0]!.slice(`mergeSelection ${SWARM_AGENT} `.length))).toEqual({
    hunkIds: [expect.any(String)],
    files: [],
  })
  await expect(sheet.getByRole("button", { name: /^popover\.tsx/ })).toHaveCount(0)
})

test("what Merge approved left is said in the sheet, and in a notice only when the sheet is gone by then", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  const notice = page.locator('[data-vxs="toast"]').filter({ hasText: "Approved changes merged" })
  await sheet.locator(".vxs-rv-approve").first().click()
  await button(sheet, "Merge approved").click()
  await expect(sheet.locator(".vxs-rv-summary")).toHaveText("2 changed files remain in isolated review.")
  await expect(notice).toHaveCount(0)
  await page.evaluate(() => void (window.reviewDesk.hold.mergeSelection = true))
  await sheet.locator(".vxs-rv-approve").first().click()
  await button(sheet, "Merge approved").click()
  await expect.poll(async () => (await calls(page)).length).toBe(2)
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await page.evaluate(() => window.reviewDesk.release("mergeSelection"))
  await expect(notice).toContainText("1 changed file remains in isolated review.")
})

test("a merge that comes back blocked is a failure, as is a blocked Merge approved", async ({ page }) => {
  const sheet = await openSheet(page)
  await page.evaluate(() => {
    window.reviewDesk.block.merge = "menu.tsx has newer changes in the repository."
    window.reviewDesk.block.mergeSelection = "Selected changes conflict with the repository."
  })
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect(sheet.getByRole("alert")).toHaveText("menu.tsx has newer changes in the repository.")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Failed")
  await sheet.getByRole("checkbox").click()
  await button(sheet, "Merge approved").click()
  await expect(sheet.getByRole("alert")).toHaveText("Selected changes conflict with the repository.")
  await expect(sheet.getByText("1 of 3 files approved")).toBeVisible()
  await button(sheet, "Merge approved").click()
  await expect(sheet.getByRole("alert")).toHaveCount(0)
  await expect(sheet.getByText("0 of 2 files approved")).toBeVisible()
})

test("a changed binary, a new file as the desktop writes it and one it cannot show are approved whole", async ({
  page,
}) => {
  const sheet = await openSheet(page, {
    agent: {
      changedFiles: ["art/logo.png", "src/new.ts", "art/raw.bin"],
      diff: [
        "diff --git a/art/logo.png b/art/logo.png",
        "index 1111111..2222222 100644",
        "GIT binary patch",
        "literal 4",
        "LcmZQzWB>sG000",
        "",
        "diff --git a/src/new.ts b/src/new.ts",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/src/new.ts",
        "@@",
        "+import first",
      ].join("\n"),
    },
  })
  const tick = sheet.getByRole("checkbox", { name: "Approve this file" })
  await expect(sheet.locator(".vxs-rv-changes")).toContainText("Binary or non-text change.")
  await tick.click()
  await sheet.getByRole("button", { name: /^new\.ts/ }).click()
  await expect(sheet.locator(".vxs-rv-row")).toHaveText(/1\+import first/)
  await expect(tick).toHaveAttribute("aria-checked", "false")
  await sheet.getByRole("button", { name: /^raw\.bin/ }).click()
  await expect(sheet.locator(".vxs-rv-changes")).toContainText("Vector cannot show this file.")
  await tick.press("Space")
  await expect(sheet.getByText("2 of 3 files approved")).toBeVisible()
  await button(sheet, "Merge approved").click()
  await expect(sheet.getByText("0 of 1 file approved")).toBeVisible()
  expect(await calls(page)).toEqual([
    `mergeSelection ${SWARM_AGENT} ${JSON.stringify({ hunkIds: [], files: ["art/logo.png", "art/raw.bin"] })}`,
  ])
})

test("a managed copy, which has no Git, is reviewed file by file and has no pull request", async ({ page }) => {
  const sheet = await openSheet(page, {
    agent: {
      isolation: "copy",
      gitBranch: undefined,
      changedFiles: ["notes.md", "photo.png"],
      diff: [
        "diff --vector a/notes.md b/notes.md",
        "--- a/notes.md",
        "+++ b/notes.md",
        "@@",
        "- Old line",
        "+ New line",
        "+ - a list",
        "diff --vector a/photo.png b/photo.png",
        "Binary or large file changed.",
      ].join("\n"),
    },
  })
  await expect(sheet).toContainText("Vector · Managed isolated copy · Codium Auto")
  await expect(button(sheet, "Open PR")).toHaveCount(0)
  await expect(sheet.locator(".vxs-rv-row")).toHaveText([/1−Old line1\+New line/, /2\+- a list/])
  await sheet.getByRole("radio", { name: "Main" }).click()
  await expect(sheet.getByText("if the folder does not use Git, its changes cannot show here.")).toBeVisible()
  await sheet.getByRole("radio", { name: "Agent tree" }).click()
  await sheet.getByRole("checkbox", { name: "Approve this file" }).click()
  await button(sheet, "Merge approved").click()
  await expect(sheet.getByText("0 of 1 file approved")).toBeVisible()
  expect(await calls(page)).toEqual([
    `mergeSelection ${SWARM_AGENT} ${JSON.stringify({ hunkIds: [], files: ["notes.md"] })}`,
  ])
})

test("comparing: a card brings its own agent, with no question and no approval carried over", async ({ page }) => {
  const sheet = await openSheet(page)
  await sheet.getByRole("checkbox").click()
  await button(sheet, "Merge all").click()
  await page.getByRole("button", { name: /^Recheck keyboard focus/ }).click()
  const second = page.getByRole("dialog", { name: SECOND })
  await expect(second).toBeVisible()
  await expect(second.locator("[data-vector-merge-action]")).toHaveText("Merge all")
  await expect(second.getByText("0 of 2 files approved")).toBeVisible()
  await expect(second.getByRole("alert")).toHaveCount(0)
  await confirm(page, second, "Merge all", "Confirm merge")
  await expect(second.locator(".vxs-rv-status")).toContainText("Merged")
  expect(await calls(page)).toEqual([`merge ${RECHECK_AGENT}`])
})

test("Agent tree, Main and Side-by-side, with arrow keys, Refresh main and a main tree that cannot be read", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  const mode = (name: string) => sheet.getByRole("radio", { name })
  await expect(button(sheet, "Refresh main")).toHaveCount(0)
  await mode("Agent tree").focus()
  await page.keyboard.press("ArrowRight")
  await expect(mode("Main")).toBeFocused()
  await expect(
    sheet.getByText("Vector sees no changes in the main working tree. New files that are not text do not show here."),
  ).toBeVisible()
  await expect(button(sheet, "Merge approved")).toHaveCount(0)
  await page.evaluate(() => {
    window.reviewDesk.main = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-old\n+mine"
  })
  await button(sheet, "Refresh main").click()
  await expect(button(sheet, "Refreshed")).toBeVisible()
  await expect(sheet.getByRole("group", { name: "Main working tree" })).toContainText("mine")
  await page.evaluate(() => void (window.reviewDesk.fail.mainDiff = "gone"))
  await button(sheet, "Refresh main").click()
  await expect(sheet.getByText("could not read the main working tree")).toBeVisible()
  await expect(sheet.getByText("Main working tree is clean.")).toHaveCount(0)
  await button(sheet, "Try again").press("Enter")
  await expect(sheet.getByRole("group", { name: "Main working tree" })).toContainText("mine")
  await expect.poll(() => sheet.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  await mode("Main").focus()
  await page.keyboard.press("ArrowRight")
  await expect(mode("Side-by-side")).toBeFocused()
  await expect(sheet.getByRole("group", { name: "Agent worktree" })).toContainText("firstEnabled")
  await page.keyboard.press("ArrowRight")
  await expect(mode("Agent tree")).toBeFocused()
  await expect(button(sheet, "Merge approved")).toBeVisible()
})

test("the main tree is read again when the agent's turn ends", async ({ page }) => {
  const sheet = await openSheet(page)
  const become = (status: string) =>
    page.evaluate(
      ([id, next]) => {
        const agent = window.reviewDesk.agents.find((item) => item.id === id)!
        Object.assign(agent, { status: next, revision: Number(agent.revision) + 1 })
      },
      [SWARM_AGENT, status],
    )
  const reads = () => page.evaluate(() => window.reviewDesk.calls.filter((call) => call === "mainDiff").length)
  await sheet.getByRole("radio", { name: "Main" }).click()
  await expect(sheet.getByText("Vector sees no changes in the main working tree.")).toBeVisible()
  const before = await reads()
  await become("editing")
  await expect.poll(reads).toBe(before + 1)
  await page.evaluate(() => {
    window.reviewDesk.main = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,1 +1,1 @@\n-old\n+mine"
  })
  await become("needs review")
  await expect(sheet.getByRole("group", { name: "Main working tree" })).toContainText("mine")
  expect(await reads()).toBe(before + 2)
})

test("activity opens and closes, and Open Vector goes to the agent's session", async ({ page }) => {
  const sheet = await openSheet(page, { agent: { agentSessionId: "ses_swarm2" } })
  const activity = sheet.getByRole("button", { name: /Vector activity/ })
  await activity.click()
  await expect(sheet.getByRole("group", { name: "Vector activity" })).toContainText("Engine status changed to busy.")
  await activity.press("Enter")
  await expect(activity).toHaveAttribute("aria-expanded", "false")
  await button(sheet, "Open Vector").click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/\/session\/ses_swarm2/)
})

test("Open Vector pressed by keyboard leaves the keyboard on the title of the agent's session", async ({ page }) => {
  const sheet = await openSheet(page, { agent: { agentSessionId: "ses_swarm2" } })
  await button(sheet, "Open Vector").press("Enter")
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(/\/session\/ses_swarm2/)
  const title = page.locator("[data-vector-session-title]")
  await expect(title).toBeFocused()
  // It stays there while the session is still being read, and the next Tab goes on from the title.
  await page.waitForTimeout(1_000)
  await expect(title).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(page.locator("[data-vxs-header] :focus")).toHaveCount(1)
})

test("an installed agent keeps its message box, its refresh and its stop", async ({ page }) => {
  await openSheet(page, {
    second: { runtime: "codex", provider: "codex", model: "", externalSessionId: "session-1", turns: [] },
  })
  await page.getByRole("button", { name: /^Recheck keyboard focus/ }).click()
  const sheet = page.getByRole("dialog", { name: SECOND })
  await expect(button(sheet, "Open Vector")).toHaveCount(0)
  await sheet.getByRole("button", { name: /^Refresh .* activity$/ }).click()
  const box = sheet.getByRole("textbox")
  await box.fill("Name the")
  await box.press("Shift+Enter")
  await box.pressSequentially("ring")
  await page.evaluate(() => void (window.reviewDesk.fail.followUp = "It is not signed in."))
  await box.press("Enter")
  await expect(sheet.getByRole("alert")).toHaveText("It is not signed in.")
  await expect(box).toHaveValue("Name the\nring")
  await box.press("Enter")
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Queued")
  await expect(sheet.getByRole("log").locator('[data-agent-turn="user"]')).toContainText("Name the")
  await expect(box).toBeDisabled()
  await expect(sheet.locator("[data-vector-merge-action]")).toHaveCount(0)
  await focusInside(sheet)
  await sheet.getByRole("button", { name: /^Stop/ }).click()
  await expect(sheet.locator(".vxs-rv-status")).toContainText("Stopped")
  expect(await calls(page)).toEqual([
    `followUp ${RECHECK_AGENT} Name the\nring`,
    `followUp ${RECHECK_AGENT} Name the\nring`,
    `stop ${RECHECK_AGENT}`,
  ])
})

test("an installed agent's conversation: its words, its tool calls and whose agent it is", async ({ page }) => {
  const at = "2026-12-09T09:00:00.000Z"
  await openSheet(page, {
    second: {
      runtime: "codex",
      provider: "codex",
      model: "",
      externalSessionId: "session-1",
      turns: [
        { id: "a", role: "user", text: "Add a focus ring.", at, state: "done" },
        {
          id: "b",
          role: "agent",
          text: "The ring is in **focus-ring.css**.",
          at,
          state: "done",
          activity: [{ id: "t", kind: "tool", label: "Read menu.tsx", state: "done" }],
        },
      ],
    },
  })
  await page.getByRole("button", { name: /^Recheck keyboard focus/ }).click()
  const talk = page.getByRole("dialog", { name: SECOND }).getByRole("log")
  await expect(talk.locator("[data-agent-ownership]")).toBeVisible()
  await expect(talk.locator('[data-agent-turn="user"]')).toContainText("Add a focus ring.")
  await expect(talk.locator('[data-agent-turn="agent"] strong')).toHaveText("focus-ring.css")
  const tools = talk.locator("[data-agent-tool-activity]")
  await tools.locator("summary").press("Enter")
  await expect(tools).toContainText("Read menu.tsx")
  await tools.locator("summary").click()
  await expect(tools).not.toHaveAttribute("open")
})

test("a rename, a new mode and a name with a space are said and sent as they are", async ({ page }) => {
  const sheet = await openSheet(page, {
    agent: {
      changedFiles: ["src/new name.ts", "run.sh", "art/my logo.bin"],
      diff: [
        "diff --git a/src/old name.ts b/src/new name.ts",
        "similarity index 100%",
        "rename from src/old name.ts",
        "rename to src/new name.ts",
        "diff --git a/run.sh b/run.sh",
        "old mode 100644",
        "new mode 100755",
        "index 1111111..2222222",
        "--- a/run.sh",
        "+++ b/run.sh",
        "@@ -1 +1 @@",
        "-echo one",
        "+echo two",
      ].join("\n"),
    },
  })
  const changes = sheet.locator(".vxs-rv-changes")
  await expect(sheet.locator(".vxs-rv-file")).toHaveCount(3)
  await expect(changes).toContainText("Renamed from src/old name.ts")
  await expect(changes).not.toContainText("Binary")
  await sheet.getByRole("button", { name: /^run\.sh/ }).click()
  await expect(changes).toContainText("Mode changed from 100644 to 100755")
  await expect(changes).toContainText("This goes along with any change you approve in this file.")
  await expect(changes).toContainText("echo two")
  await sheet.getByRole("button", { name: /^my logo\.bin/ }).click()
  await sheet.getByRole("checkbox", { name: "Approve this file" }).click()
  await button(sheet, "Merge approved").click()
  await expect(sheet.locator(".vxs-rv-file")).toHaveCount(2)
  await expect(sheet.getByRole("alert")).toHaveCount(0)
  expect(await calls(page)).toEqual([
    `mergeSelection ${SWARM_AGENT} ${JSON.stringify({ hunkIds: [], files: ["art/my logo.bin"] })}`,
  ])
})

test("checks that never ran are not called passed, on the card either", async ({ page }) => {
  const report = { startedAt: "", completedAt: "", passed: true, hadChecks: false, checks: [], failureSummary: "" }
  const sheet = await openSheet(page, { agent: { validationReport: report } })
  await expect(sheet.locator(".vxs-rv-section-head")).toHaveText("ValidationNo checks detected")
  await expect(sheet.getByRole("button", { name: "Swarm worker 2, Vector, no checks detected" })).toBeVisible()
  await expect(sheet.locator('[aria-current="true"] .vxs-rv-dot')).toHaveAttribute("data-tone", "undetected")
})

test("a read failure is gone when the sheet opens again; one that came while it was closed is shown", async ({
  page,
}) => {
  const sheet = await openSheet(page)
  await page.evaluate(() => void (window.reviewDesk.fail.merge = "Read."))
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect(sheet.getByRole("alert")).toHaveText("Read.")
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await fromDrawer(page)
  await expect(sheet.getByRole("alert")).toHaveCount(0)
  await page.evaluate(() => {
    window.reviewDesk.fail.merge = "Missed."
    window.reviewDesk.hold.merge = true
  })
  await confirm(page, sheet, "Merge all", "Confirm merge")
  await expect.poll(async () => (await calls(page)).length).toBe(2)
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await page.evaluate(() => window.reviewDesk.release("merge"))
  await expect(page.getByText("Merge blocked")).toBeVisible()
  await fromDrawer(page)
  await expect(sheet.getByRole("alert")).toHaveText("Missed.")
})

test("checks that failed and an error of the agent are said in words", async ({ page }) => {
  const sheet = await openSheet(page, {
    agent: {
      error: "The preview did not start.",
      validationPassed: false,
      validationReport: {
        startedAt: "",
        completedAt: "",
        passed: false,
        hadChecks: true,
        failureSummary: "",
        checks: [
          {
            id: "t",
            label: "Typecheck",
            command: "pnpm",
            args: [],
            reason: "",
            status: "failed",
            durationMs: 1,
            output: "",
          },
        ],
      },
    },
  })
  await expect(sheet.getByText("The preview did not start.")).toBeVisible()
  await expect(sheet.getByText("Needs attention")).toBeVisible()
  await expect(sheet.getByRole("list", { name: "Checks" })).toContainText("Typecheck, failed")
  await expect(sheet.getByRole("button", { name: /^Swarm worker 2, Vector, checks failed/ })).toBeVisible()
})

test("the selective review merges what is ticked in one agent and closes", async ({ page }) => {
  const dialog = await openDialog(page, { workspace: SWARM_AGENT })
  await expect(button(dialog, "Merge approved")).toHaveAttribute("aria-disabled", "true")
  await dialog.getByRole("checkbox").click()
  await page.evaluate(() => void (window.reviewDesk.fail.mergeSelection = "menu.tsx conflicts."))
  await button(dialog, "Merge approved").click()
  await expect(dialog.getByRole("alert")).toHaveText("menu.tsx conflicts.")
  await expect(dialog.getByText("1 of 3 files approved")).toBeVisible()
  await button(dialog, "Merge approved").dblclick()
  await expect(dialog).toHaveCount(0)
  expect((await calls(page)).map((call) => call.split(" ").slice(0, 2).join(" "))).toEqual([
    `mergeSelection ${SWARM_AGENT}`,
    `mergeSelection ${SWARM_AGENT}`,
  ])
})

test("Try again in the selective review keeps the keyboard in the dialog", async ({ page }) => {
  const dialog = await openDialog(page, { workspace: SWARM_AGENT })
  await dialog.getByRole("checkbox").click()
  await page.evaluate(() => void (window.reviewDesk.fail.refresh = "The folder is busy."))
  await button(dialog, "Merge approved").click()
  const line = dialog.getByRole("alert")
  await expect(line).toContainText("The folder is busy.")
  await line.getByRole("button", { name: "Try again" }).press("Enter")
  await expect(line).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-vxs-review]"))).toBe(true)
  expect(await calls(page)).toEqual([])
})

test("the selective review of a run goes back to the run", async ({ page }) => {
  const dialog = await openDialog(page, { run: RUN })
  await expect(dialog).toContainText("Menu keyboard pass")
  await button(dialog, "Cancel").click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText("Menu keyboard pass").first()).toBeVisible()
  expect(await calls(page)).toEqual([])
})

test("a run's selection merges once and goes back to the run; blocked, it stays and says why", async ({ page }) => {
  const dialog = await openDialog(page, { run: RUN })
  await dialog.getByRole("button", { name: /^popover\.tsx/ }).press("Enter")
  await dialog.getByRole("checkbox").press("Space")
  await page.evaluate(() => void (window.reviewDesk.block["run.mergeSelection"] = "popover.tsx conflicts."))
  await button(dialog, "Merge approved").press("Enter")
  await expect(dialog.getByRole("alert")).toHaveText("popover.tsx conflicts.")
  await expect(dialog.getByText("1 of 3 files approved")).toBeVisible()
  await page.evaluate(() => void (window.reviewDesk.hold["run.mergeSelection"] = true))
  await button(dialog, "Merge approved").dblclick()
  await expect(button(dialog, "Merging…")).toHaveAttribute("aria-disabled", "true")
  await page.evaluate(() => window.reviewDesk.release("run.mergeSelection"))
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText("Menu keyboard pass").first()).toBeVisible()
  const sent = await calls(page)
  expect(sent).toHaveLength(2)
  expect(sent[1]).toMatch(
    new RegExp(`^run\\.mergeSelection ${RUN} {"hunkIds":\\["hunk-[0-9a-f]{8}"\\],"files":\\[\\]}$`),
  )
  expect(await page.evaluate(() => (window.reviewDesk.runs[0]!.changedFiles as string[]).length)).toBe(2)
})

test("every control is 24 px or more, shows a whole focus ring, and Tab stays inside", async ({ page }) => {
  const sheet = await openSheet(page)
  const small = await sheet.evaluate((element) =>
    Array.from(element.querySelectorAll<HTMLElement>("button, a, textarea"))
      .filter((item) => item.getAttribute("role") !== "radio")
      .map((item) => ({ name: item.innerText || item.ariaLabel, box: item.getBoundingClientRect() }))
      .filter((item) => item.box.height < 24 || item.box.width < 24)
      .map((item) => item.name),
  )
  expect(small).toEqual([])
  // A segment is 22 px, as on the board; its pointer area is larger.
  const main = (await sheet.getByRole("radio", { name: "Main" }).boundingBox())!
  await page.mouse.click(main.x + main.width / 2, main.y - 1.5)
  await expect(sheet.getByRole("radio", { name: "Main" })).toHaveAttribute("aria-checked", "true")
  for (const _ of Array.from({ length: 24 })) {
    await page.keyboard.press("Tab")
    const seen = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement
      return { inside: !!active.closest("[data-vxs-review]"), ring: getComputedStyle(active).outlineStyle }
    })
    expect(seen).toEqual({ inside: true, ring: "solid" })
  }
})

test("a narrow window keeps every action in view", async ({ page }) => {
  const sheet = await openSheet(page)
  await page.setViewportSize({ width: 640, height: 700 })
  for (const name of ["Open Vector", "Open PR", "Discard", "Merge all"])
    await expect(button(sheet, name)).toBeInViewport({ ratio: 1 })
  expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0)
})

test("switch off: today's review sheet opens, not this one", async ({ page }) => {
  await open(page, {}, { on: false })
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  await page
    .locator("button:not([title])", { hasText: "Swarm worker 2" })
    .filter({ hasText: "3 files" })
    .hover({ position: { x: 24, y: 12 } })
  await page
    .getByRole("button", { name: /^Review (&|and) merge/ })
    .first()
    .click()
  const merge = page.locator("[data-vector-merge-action]")
  await expect(merge).toBeVisible()
  // Its own green, from vector-premium.css.
  await expect(merge).toHaveCSS("background-color", "rgb(110, 231, 168)")
  await expect(page.locator("[data-vxs-review]")).toHaveCount(0)
  expect(await calls(page)).toEqual([])
})
