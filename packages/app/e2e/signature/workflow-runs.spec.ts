// The coordinated runs drawer and the agent launcher (U26A). Every control the Workflows board draws, by mouse and by
// keyboard, against a fake desktop bridge that records its calls: nothing here starts an agent, merges or pushes.
// Run: bunx playwright test e2e/signature/workflow-runs.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { ZDR_STICKY_METADATA } from "@vectordevai/core/review/session-admission"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario, NOW, projects, WARN_ID } from "../tools/signature-scenarios/base"
import scenario, {
  READY_AGENT,
  SIGNED_OUT_AGENT,
  type FakeRuns,
  type WorkflowRunsOptions,
} from "../tools/signature-scenarios/workflow-runs"
import { HOST_FOOTNOTE } from "../../src/features/agents/host-locally-model"
import { LAUNCH_OFF_IN_ZDR } from "../../src/features/zdr/launch-off"
import { seedSignature } from "./flag"
import { answerRetention } from "./retention"

async function open(page: Page, options: WorkflowRunsOptions & { on?: boolean; zdr?: "on" | "began" } = {}) {
  const setup = scenario(options)
  if (options.zdr) setup.mock.capabilities = { zeroDataRetention: true }
  if (options.zdr === "began")
    Object.assign(setup.mock.sessions.find((row) => row.id === WARN_ID)!, {
      metadata: { [ZDR_STICKY_METADATA]: { since: 1 } },
    })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (options.zdr) await answerRetention(page, () => ({ enabled: options.zdr === "on" }))
  await seedSignature(page, { on: options.on ?? true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const calls = (page: Page, method: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as { workflowRuns: FakeRuns }).workflowRuns
        .calls()
        .filter((call) => call.method === name)
        .map((call) => call.input),
    method,
  )
const release = (page: Page) =>
  page.evaluate(() => (window as unknown as { workflowRuns: FakeRuns }).workflowRuns.release())

const change = (page: Page, id: string, patch: { progress?: number }) =>
  page.evaluate(
    (input) => (window as unknown as { workflowRuns: FakeRuns }).workflowRuns.change(input.id, input.patch),
    { id, patch },
  )

async function openRuns(page: Page, options: WorkflowRunsOptions = {}) {
  await open(page, options)
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  const drawer = page.getByRole("dialog", { name: "Coordinated runs" })
  await expect(drawer).toBeVisible()
  return drawer
}

async function openRunLauncher(page: Page, options: WorkflowRunsOptions = {}) {
  const drawer = await openRuns(page, options)
  await drawer.getByRole("button", { name: "New coordinated run" }).click()
  await expect(drawer).toHaveCount(0)
  const launcher = page.getByRole("dialog", { name: "Coordinate agents" })
  await expect(launcher).toBeVisible()
  return launcher
}

async function openLauncher(page: Page, options: WorkflowRunsOptions = {}) {
  const run = await openRunLauncher(page, options)
  await run.getByRole("radio", { name: "One agent" }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await expect(launcher).toBeVisible()
  return launcher
}

const run = (drawer: Locator, name: string) => drawer.locator('[data-part="run"]', { hasText: name })

/** Every control's own box, or the box its press target is drawn over, is 24 px or more. */
const small = (root: Locator) =>
  root.evaluate((node) =>
    [...node.querySelectorAll<HTMLElement>('button, input:not([type="checkbox"]), textarea, label:has(input)')].flatMap(
      (item) => {
        // The layout size: the dialog may still be scaling in.
        const over = Number.parseFloat(getComputedStyle(item, "::after").top) || 0
        const height = item.offsetHeight - 2 * Math.min(0, over)
        return item.offsetWidth < 24 || height < 24
          ? [`${item.getAttribute("aria-label") ?? item.textContent} ${item.offsetWidth}x${height}`]
          : []
      },
    ),
  )

test("the drawer lists workspaces and runs, and a run's tasks follow the one chosen", async ({ page }) => {
  await page.clock.setFixedTime(NOW)
  const drawer = await openRuns(page)
  await expect(run(drawer, "Menu keyboard pass")).toHaveAttribute("aria-current", "true")
  await expect(drawer.getByRole("progressbar", { name: "Run progress" })).toHaveAttribute("aria-valuenow", "62")
  await expect(drawer.locator('[data-part="task"]')).toHaveCount(5)
  await expect(drawer.getByRole("button", { name: "Merge result" })).toBeDisabled()
  expect(await small(drawer)).toEqual([])

  await run(drawer, "Settings search fix").focus()
  await page.keyboard.press("Enter")
  await expect(drawer.getByRole("heading", { name: "Settings search fix" })).toBeVisible()
  await expect(drawer.getByRole("status")).toContainText("Failed · 2 of 5 tasks done · stopped 8m ago")
  await expect(drawer.getByRole("button", { name: "Stop run" })).toHaveCount(0)
  await expect(drawer.getByRole("button", { name: "Merge result" })).toHaveCount(0)

  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
})

test("a press on the scrim and the close button both close the drawer", async ({ page }) => {
  const drawer = await openRuns(page)
  // The menu it was picked from takes every press until it has faded, and the drawer listens for a press beside it one
  // timer after it is drawn. No person is that fast.
  await expect(page.locator('[data-vxs="menu"]')).toHaveCount(0)
  await page.evaluate(() => new Promise((done) => setTimeout(done)))
  await page.mouse.click(300, 500)
  await expect(drawer).toHaveCount(0)
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  await drawer.getByRole("button", { name: "Close coordinated runs" }).click()
  await expect(drawer).toHaveCount(0)
})

test("Stop says it is stopping until the desktop answers, then Resume takes its place", async ({ page }) => {
  const drawer = await openRuns(page, { hold: true })
  await drawer.getByRole("button", { name: "Stop run" }).focus()
  await page.keyboard.press("Enter")
  const stopping = drawer.getByRole("button", { name: "Stopping…" })
  await expect(stopping).toBeDisabled()
  await expect(stopping).toHaveAttribute("aria-busy", "true")
  // It keeps the keyboard, and a second press asks for nothing.
  await expect(stopping).toBeFocused()
  await page.keyboard.press("Enter")
  await release(page)
  await expect(drawer.getByRole("button", { name: "Resume" })).toBeVisible()
  expect(await calls(page, "run.stop")).toEqual(["run_menu"])
  // The pressed button is gone; the keyboard stays in the drawer.
  await expect.poll(() => drawer.evaluate((node) => node.contains(document.activeElement))).toBe(true)

  await drawer.getByRole("button", { name: "Resume" }).click()
  await expect(drawer.getByRole("button", { name: "Stop run" })).toBeVisible()
  expect(await calls(page, "run.resume")).toEqual(["run_menu"])
  await expect(drawer.getByText(/^Running · 1 of 5 tasks done · resumed just now$/)).toBeVisible()
})

test("Discard and Merge each ask by a second press", async ({ page }) => {
  const drawer = await openRuns(page)
  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Discard" }).click()
  await expect(drawer.getByRole("button", { name: "Confirm discard" })).toBeFocused()
  // Another run is another question.
  await run(drawer, "Windows packaging limit").click()
  await expect(drawer.getByRole("button", { name: "Discard", exact: true })).toBeVisible()
  expect(await calls(page, "run.discard")).toEqual([])

  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Discard" }).click()
  // A press sooner than 0.4 s after the first is a double click.
  await page.waitForTimeout(500)
  await drawer.getByRole("button", { name: "Confirm discard" }).click()
  await expect(run(drawer, "Settings search fix")).toHaveCount(0)
  await expect(run(drawer, "Menu keyboard pass")).toHaveAttribute("aria-current", "true")
  expect(await calls(page, "run.discard")).toEqual(["run_search"])

  await run(drawer, "Windows packaging limit").click()
  await drawer.getByRole("button", { name: "Merge result" }).click()
  expect(await calls(page, "run.merge")).toEqual([])
  // A press sooner than 0.4 s after the first is a double click.
  await page.waitForTimeout(500)
  await drawer.getByRole("button", { name: "Confirm merge" }).click()
  await expect(drawer.getByRole("status")).toContainText("Merged · 4 of 4 tasks done")
  expect(await calls(page, "run.merge")).toEqual(["run_windows"])
  await expect(drawer.getByRole("button", { name: "Discard" })).toHaveCount(0)
})

test("Merge result names the branch first, and stops when another one is checked out by then", async ({ page }) => {
  const drawer = await openRuns(page)
  const checkout = { current: "main", branches: [] }
  await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
    route.fulfill({ json: checkout, headers: { "access-control-allow-origin": "*" } }),
  )
  const ask = async () => {
    await drawer.getByRole("button", { name: "Merge result" }).click()
    await expect(
      drawer.getByText(`Merges into ${checkout.current} of vector, the branch checked out now.`),
    ).toBeVisible()
    // A press sooner than 0.4 s after the branch is named does not count.
    await page.waitForTimeout(500)
  }
  await run(drawer, "Windows packaging limit").click()
  await ask()
  checkout.current = "feature"
  await drawer.getByRole("button", { name: "Confirm merge" }).click()
  await expect(drawer.getByRole("alert")).toContainText("Another branch is checked out now")
  expect(await calls(page, "run.merge")).toEqual([])

  await ask()
  await drawer.getByRole("button", { name: "Confirm merge" }).click()
  await expect.poll(() => calls(page, "run.merge")).toEqual(["run_windows"])
  expect(await calls(page, "run.merge.expected")).toEqual([{ branch: "feature" }])
  await expect(drawer.locator('[data-part="outcome"]')).toContainText("Not merged and too large to copy: data/big.db.")
  await expect(drawer.getByRole("alert")).toHaveCount(0)
})

test("Merge result asks before work that started from another branch goes into this one", async ({ page }) => {
  // The desktop's own sentence (requireBranch in its parallel-workspaces.ts).
  const words =
    "This work was to go into feature, but your repository is on main now. Nothing was merged. Switch back to feature, or merge again to put it into main."
  const drawer = await openRuns(page, { refuseRun: words, startBranch: "feature" })
  await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
    route.fulfill({ json: { current: "main", branches: [] }, headers: { "access-control-allow-origin": "*" } }),
  )
  await run(drawer, "Windows packaging limit").click()
  await drawer.getByRole("button", { name: "Merge result" }).click()
  await expect(drawer.getByText("Merges into main of vector, the branch checked out now.")).toBeVisible()
  await page.waitForTimeout(500)
  await drawer.getByRole("button", { name: "Confirm merge" }).click()
  await expect(drawer.getByRole("alert")).toContainText(words)
  expect(await calls(page, "run.merge.expected")).toEqual([{ branch: "feature" }])
  // The next press is the answer.
  await expect(drawer.getByText("Merges into main of vector, the branch checked out now.")).toBeVisible()
  await page.waitForTimeout(500)
  await drawer.getByRole("button", { name: "Confirm merge" }).click()
  await expect.poll(() => calls(page, "run.merge.expected")).toEqual([{ branch: "feature" }, { branch: "main" }])
})

test("a double click or a held Enter key only asks, for Discard and for Merge result", async ({ page }) => {
  const drawer = await openRuns(page)
  await run(drawer, "Windows packaging limit").click()
  await drawer.getByRole("button", { name: "Discard", exact: true }).dblclick()
  await expect(drawer.getByRole("button", { name: "Confirm discard" })).toBeVisible()
  await drawer.getByRole("button", { name: "Merge result" }).dblclick()
  await expect(drawer.getByRole("button", { name: "Confirm merge" })).toBeVisible()
  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Discard", exact: true }).focus()
  // Playwright marks a second keydown without a keyup as a repeat, as a held key sends it.
  await page.keyboard.down("Enter")
  await page.waitForTimeout(600)
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(drawer.getByRole("button", { name: "Confirm discard" })).toBeVisible()
  expect([...(await calls(page, "run.discard")), ...(await calls(page, "run.merge"))]).toEqual([])
  await page.keyboard.press("Enter")
  await expect.poll(() => calls(page, "run.discard")).toEqual(["run_search"])
})

test("a run whose worker is busy in its own chat is neither discarded nor resumed", async ({ page }) => {
  const drawer = await openRuns(page, { busyWorker: true })
  await run(drawer, "Settings search fix").click()
  await expect(drawer.getByText("A worker is busy in its own chat. Stop it there first.")).toBeVisible()
  for (const name of ["Discard", "Resume"]) {
    const control = drawer.getByRole("button", { name, exact: true })
    await expect(control).toHaveAttribute("aria-disabled", "true")
    await control.press("Enter")
  }
  await expect(drawer.getByRole("button", { name: "Confirm discard" })).toHaveCount(0)
  expect([...(await calls(page, "run.discard")), ...(await calls(page, "run.resume"))]).toEqual([])
})

test("a failed run says why", async ({ page }) => {
  const drawer = await openRuns(page, { reason: "The provider refused the key." })
  await run(drawer, "Settings search fix").click()
  await expect(drawer.locator('[data-part="reason"]')).toHaveText("The provider refused the key.")
  await run(drawer, "Menu keyboard pass").click()
  await expect(drawer.locator('[data-part="reason"]')).toHaveCount(0)
})

test("progress on another run leaves Confirm merge and Confirm discard armed", async ({ page }) => {
  // The page's own clock, so a slow machine cannot use up the 3.5 s a confirmation lasts: one poll takes 1.5 s of it.
  await page.clock.install()
  const drawer = await openRuns(page)
  const poll = async (progress: number) => {
    await change(page, "run_menu", { progress })
    await page.clock.runFor(1600)
    await expect(run(drawer, "Menu keyboard pass")).toContainText(`${progress}%`)
  }
  await run(drawer, "Windows packaging limit").click()
  await expect(drawer.getByRole("button", { name: "Merge result" })).toBeVisible()
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500)
  await drawer.getByRole("button", { name: "Merge result" }).click()
  await poll(71)
  await drawer.getByRole("button", { name: "Confirm merge" }).click()
  await expect.poll(() => calls(page, "run.merge")).toEqual(["run_windows"])

  // The notice about the merge lies over Discard until its time is up.
  await page.clock.runFor(10_000)
  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Discard" }).click()
  await poll(74)
  await drawer.getByRole("button", { name: "Confirm discard" }).click()
  await expect.poll(() => calls(page, "run.discard")).toEqual(["run_search"])
})

test("a run does one thing at a time, and says which", async ({ page }) => {
  const drawer = await openRuns(page, { hold: true })
  await run(drawer, "Windows packaging limit").click()
  await drawer.getByRole("button", { name: "Merge result" }).click()
  // A press sooner than 0.4 s after the first is a double click.
  await page.waitForTimeout(500)
  await drawer.getByRole("button", { name: "Confirm merge" }).press("Enter")
  const merging = drawer.getByRole("button", { name: "Merging…" })
  await expect(merging).toHaveAttribute("aria-busy", "true")
  await expect(merging).toBeDisabled()
  await expect(merging).toBeFocused()
  await merging.press("Enter")
  await expect(drawer.getByRole("button", { name: "Discard" })).toBeDisabled()
  await drawer.getByRole("button", { name: "Discard" }).press("Enter")
  await expect(drawer.getByRole("button", { name: "Confirm discard" })).toHaveCount(0)

  // Another run is free meanwhile, and coming back still says what the first one does.
  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Resume" }).press("Enter")
  await expect(drawer.getByRole("button", { name: "Resuming…" })).toBeDisabled()
  await drawer.getByRole("button", { name: "Resuming…" }).press("Enter")
  await expect(drawer.getByRole("button", { name: "Discard" })).toBeDisabled()
  await run(drawer, "Windows packaging limit").click()
  await expect(merging).toBeDisabled()
  await release(page)
  await expect(drawer.getByRole("status")).toContainText("Merged")
  expect(await calls(page, "run.merge")).toEqual(["run_windows"])
  expect(await calls(page, "run.resume")).toEqual(["run_search"])
  expect(await calls(page, "run.discard")).toEqual([])
})

test("Discarding says so and is asked for once", async ({ page }) => {
  const drawer = await openRuns(page, { hold: true })
  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Discard" }).click()
  // A press sooner than 0.4 s after the first is a double click.
  await page.waitForTimeout(500)
  await drawer.getByRole("button", { name: "Confirm discard" }).press("Enter")
  const discarding = drawer.getByRole("button", { name: "Discarding…" })
  await expect(discarding).toBeDisabled()
  await discarding.press("Enter")
  await expect(drawer.getByRole("button", { name: "Resume" })).toBeDisabled()
  await release(page)
  await expect(run(drawer, "Settings search fix")).toHaveCount(0)
  expect(await calls(page, "run.discard")).toEqual(["run_search"])
})

test("a failure shows with its own run only, and not at the next opening", async ({ page }) => {
  const drawer = await openRuns(page, { refuseRun: "The worktree is locked." })
  await run(drawer, "Settings search fix").click()
  await drawer.getByRole("button", { name: "Resume" }).click()
  const failure = drawer.getByRole("alert").filter({ hasText: "The worktree is locked." })
  await expect(failure).toBeVisible()
  await expect(drawer.getByRole("button", { name: "Resume" })).toBeEnabled()
  await run(drawer, "Menu keyboard pass").click()
  await expect(run(drawer, "Menu keyboard pass")).toHaveAttribute("aria-current", "true")
  await expect(failure).toHaveCount(0, { timeout: 500 })
  await run(drawer, "Settings search fix").click()
  await expect(failure).toBeVisible()

  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  await run(drawer, "Settings search fix").click()
  await expect(run(drawer, "Settings search fix")).toHaveAttribute("aria-current", "true")
  await expect(failure).toHaveCount(0, { timeout: 500 })
})

test("the drawer opens on the first run it shows when the newest one was discarded", async ({ page }) => {
  const drawer = await openRuns(page, { runs: "over" })
  await expect(run(drawer, "Windows packaging limit")).toHaveCount(0)
  await expect(run(drawer, "Settings search fix")).toHaveAttribute("aria-current", "true")
  await expect(drawer.getByRole("button", { name: "Resume" })).toBeVisible()
})

test("a finished run opens its selective review, which merges a part and comes back to it", async ({ page }) => {
  const drawer = await openRuns(page)
  await run(drawer, "Windows packaging limit").click()
  await drawer.getByRole("button", { name: "Selective review" }).focus()
  await page.keyboard.press("Enter")
  const review = page.getByRole("dialog", { name: "Selective review" })
  await expect(review).toContainText("Windows packaging limit")
  await expect(drawer).toHaveCount(0)
  await review.getByRole("checkbox").first().click()
  await review.getByRole("button", { name: "Merge approved" }).click()
  await expect.poll(() => calls(page, "run.mergeSelection")).toHaveLength(1)
  await expect(review).toHaveCount(0)
  await expect(run(drawer, "Windows packaging limit")).toHaveAttribute("aria-current", "true")
})

test("Review & merge shows on hover and on focus and opens that workspace's review", async ({ page }) => {
  const drawer = await openRuns(page, { own: true })
  const review = drawer.getByRole("button", { name: "Review and merge Swarm worker 2" })
  await expect(review).toHaveCSS("opacity", "0")
  await drawer.locator('[data-part="workspace"]').first().hover()
  await expect(review).toHaveCSS("opacity", "1")
  await page.mouse.move(1200, 850)
  await expect(review).toHaveCSS("opacity", "0")
  // As a person gets there: from the row before it.
  await drawer.locator('[data-part="workspace-open"]').first().focus()
  await page.keyboard.press("Tab")
  await expect(review).toBeFocused()
  await expect(review).toHaveCSS("opacity", "1")
  await page.keyboard.press("Enter")
  await expect(drawer).toHaveCount(0)
})

// A review that closes gives the focus back by script. After the mouse that is no `:focus-visible`, and Enter still
// presses the button.
test("Review & merge shows also when it gets the focus back after the mouse was used", async ({ page }) => {
  const drawer = await openRuns(page, { own: true })
  const review = drawer.getByRole("button", { name: "Review and merge Swarm worker 2" })
  await drawer.evaluate((element) => {
    // The press only takes the focus, as any press with the mouse does.
    element
      .querySelector("button")!
      .addEventListener("click", (event) => event.stopImmediatePropagation(), { capture: true, once: true })
  })
  await drawer.locator("button").first().click()
  await page.mouse.move(1200, 850)
  await review.focus()
  expect(await review.evaluate((element) => element.matches(":focus-visible"))).toBe(false)
  await expect(review).toHaveCSS("opacity", "1")
})

test("a run's worker has no review of its own", async ({ page }) => {
  const drawer = await openRuns(page)
  await expect(drawer.locator('[data-part="workspace"]', { hasText: "Swarm worker 2" })).toBeVisible()
  await expect(drawer.getByRole("button", { name: /^Review and merge/ })).toHaveCount(0)
})

test("a workspace opens from its row and from its task", async ({ page }) => {
  const drawer = await openRuns(page)
  await drawer.getByRole("button", { name: "Open workspace →" }).first().click()
  await expect(drawer).toHaveCount(0)
  await expect(page).toHaveURL(/ses_swarm2/)
  await page.goBack()
  await expect(page).toHaveURL(/ses_warn$/)
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  // Its right end is Review & merge while the pointer is on the row.
  await drawer
    .locator('[data-part="workspace-open"]')
    .last()
    .click({ position: { x: 40, y: 16 } })
  await expect(drawer).toHaveCount(0)
  await expect(page).toHaveURL(/ses_recheck/)
})

test("the reload every 1.5 s leaves the keyboard where it is", async ({ page }) => {
  const reloaded = async () => {
    const before = (await calls(page, "workspace.list")).length
    await expect.poll(async () => (await calls(page, "workspace.list")).length).toBeGreaterThan(before + 3)
  }
  const drawer = await openRuns(page)
  for (const control of [
    run(drawer, "Menu keyboard pass"),
    drawer.getByRole("button", { name: "Open workspace →" }).first(),
  ]) {
    await control.focus()
    await reloaded()
    await expect(control).toBeFocused()
  }
  await drawer.getByRole("button", { name: "New coordinated run" }).click()
  await page.getByRole("dialog").getByRole("radio", { name: "One agent" }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await launcher.getByRole("radio", { name: /^Together/ }).click()
  await launcher.getByRole("radio", { name: "Join Menu keyboard pass" }).click()
  await launcher.getByRole("radio", { name: "Custom" }).click()
  for (const control of [
    launcher.getByRole("radio", { name: "Custom" }),
    launcher.getByRole("checkbox", { name: "Swarm worker 2 may message This agent" }),
  ]) {
    await control.focus()
    await reloaded()
    await expect(control).toBeFocused()
  }
})

test("a coordinated run takes its name, goal, routing and amounts, and opens the drawer", async ({ page }) => {
  const launcher = await openRunLauncher(page)
  await expect(launcher.getByRole("textbox", { name: "Agent instructions" })).toBeFocused()
  expect(await small(launcher)).toEqual([])
  // Nothing written yet: the launcher says what is missing and puts the keyboard there.
  await launcher.getByRole("button", { name: "Start coordinated run" }).click()
  await expect(launcher.getByRole("alert")).toBeVisible()
  await expect(launcher.getByRole("textbox", { name: "Agent instructions" })).toBeFocused()

  await launcher.getByRole("textbox", { name: "Run name" }).fill("Focus pass")
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Reach every menu by keyboard.")
  await launcher.getByRole("radio", { name: "Balanced" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(launcher.getByRole("radio", { name: "Quality" })).toHaveAttribute("aria-checked", "true")
  await launcher.getByRole("button", { name: "Concurrent agents: 4" }).click()
  await page.getByRole("spinbutton", { name: "Concurrent agents" }).fill("3")
  await page.getByRole("spinbutton", { name: "Max agents" }).fill("5")
  await page.keyboard.press("Tab")
  await page.keyboard.press("Escape")
  await expect(launcher.getByRole("button", { name: "Concurrent agents: 3" })).toBeVisible()
  await launcher.getByRole("button", { name: "Start coordinated run" }).click()
  await expect(page.getByRole("dialog", { name: "Coordinated runs" })).toBeVisible()
  const [created] = await calls(page, "run.create")
  expect(created).toMatchObject({ name: "Focus pass", strategy: "quality", maxAgents: 5, maxConcurrency: 3 })
})

test("a run says which other models it uses, and keeps to the chosen one when asked", async ({ page }) => {
  const launcher = await openRunLauncher(page)
  const line = launcher.locator("[data-vxs-run-models]")
  await expect(line).toContainText("Codium Auto, or one of your other connected models, DeepSeek")
  await expect(line).toContainText(
    "Claude Haiku 5.5 (Vector Codium), GPT-6 Luna (Vector Codium) and 2 more from Vector Codium",
  )
  await expect(launcher.getByRole("button", { name: "Model: Codium Auto" })).toHaveAttribute(
    "title",
    /another you have connected/,
  )
  await launcher.getByRole("switch", { name: "Only this model" }).focus()
  await page.keyboard.press("Space")
  await expect(line).toContainText("Every agent of the run, and its planning, use Codium Auto.")
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Reach every menu by keyboard.")
  await launcher.getByRole("button", { name: "Start coordinated run" }).click()
  await expect(page.getByRole("dialog", { name: "Coordinated runs" })).toBeVisible()
  const [created] = await calls(page, "run.create")
  expect(created).toMatchObject({ primaryModel: "vector/codium-auto" })
  expect((created as { modelPool: { model: string }[] }).modelPool.map((item) => item.model)).toEqual([
    "vector/codium-auto",
  ])
})

test("the model chip opens the model list inside the launcher", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("button", { name: "Model: Codium Auto" }).click()
  const picker = page.getByRole("dialog", { name: "Choose model", exact: true })
  await expect(picker.getByRole("textbox", { name: "Search models" })).toBeFocused()
  // Any other model of the scenario: its name is read from the list, then typed into the search.
  const names = picker.locator('[data-slot="row"] [data-slot="name"]')
  await expect.poll(() => names.count()).toBeGreaterThan(1)
  const other = (await names.allTextContents()).map((name) => name.trim()).find((name) => name !== "Codium Auto")!
  await page.keyboard.type(other)
  await picker.locator('[data-slot="row"]').filter({ hasText: other }).first().click()
  await expect(launcher.getByRole("button", { name: `Model: ${other}` })).toBeFocused()
})

// Answers the provider list with two providers more: one that agents have no route to, and one signed in without a key.
async function withheldProviders(page: Page, only = false) {
  const provider = scenario().mock.provider as { all: { models: Record<string, object> }[]; connected: string[] }
  const model = Object.values(provider.all[0]!.models)[0]!
  const more = [
    { id: "google", name: "Google", source: "api", npm: "@ai-sdk/google" },
    { id: "openai", name: "OpenAI", source: "custom", npm: "@ai-sdk/openai" },
  ].map(({ npm, ...item }) => ({
    ...item,
    env: [],
    options: {},
    models: {
      one: { ...model, id: "one", providerID: item.id, name: `${item.name} One`, api: { id: "one", url: "", npm } },
    },
  }))
  await page.route(
    (url) => url.pathname === "/provider",
    (route) =>
      route.fulfill({
        json: {
          ...provider,
          all: [...provider.all, ...more],
          connected: [...(only ? [] : provider.connected), ...more.map((item) => item.id)],
        },
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      }),
  )
}

test("a model that agents in a new workspace cannot run is not offered, and says why", async ({ page }) => {
  await open(page)
  await withheldProviders(page)
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await launcher.getByRole("button", { name: "Model: Codium Auto" }).click()
  const picker = page.getByRole("dialog", { name: "Choose model", exact: true })
  await picker.getByRole("button", { name: /^Not in a new workspace \(2\)/ }).click()
  const off = picker.locator('[data-slot="off"]')
  await expect(off.filter({ hasText: "Google" })).toContainText(
    "Agents in a new workspace can’t use this provider yet.",
  )
  await expect(off.filter({ hasText: "OpenAI" })).toContainText("Agents in a new workspace need an API key.")
  await expect(picker.locator('[data-slot="row"]').filter({ hasText: /Google One|OpenAI One/ })).toHaveCount(0)
})

test("with only such models connected, the launcher says so and starts nothing", async ({ page }) => {
  await open(page)
  await withheldProviders(page, true)
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await expect(launcher.getByRole("radio", { name: /^Vector/ })).toContainText("No model for agents")
  await expect(launcher).toContainText("Your connected models can’t run agents in a new workspace yet.")
  await launcher.getByRole("textbox").last().fill("Fix the tests")
  await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeDisabled()
})

test("the launcher names what an agent in a new workspace goes without", async ({ page }) => {
  await open(page)
  await page.route(
    (url) => url.pathname === "/global/config",
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: {
              mcp: {
                house: { type: "local", command: ["house"] },
                off: { type: "local", command: ["off"], enabled: false },
              },
              plugin: ["guard"],
            },
            headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          })
        : route.fallback(),
  )
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  const without =
    "Plugins made for normal sessions don’t run in a new workspace, so what they check or refuse does not apply there. Agents in a new workspace can’t use your MCP servers yet: house."
  await expect(launcher).toContainText(without)
  // A comparison starts a Vector agent too. An installed runtime alone has its own plugins.
  await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
  await launcher.getByRole("switch", { name: "Compare ready runtimes" }).click()
  await expect(launcher.getByRole("button", { name: "Launch 2 comparisons" })).toBeVisible()
  await expect(launcher).toContainText(without)
  await launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` }).click()
  await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeVisible()
  await expect(launcher).not.toContainText("in a new workspace")
})

test("one agent alone launches with its name and instructions", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("textbox", { name: "Workspace name" }).fill("Fix focus order")
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order in menu.tsx.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher).toHaveCount(0)
  expect(await calls(page, "workspace.create")).toMatchObject([{ name: "Fix focus order", runtime: "vector" }])
  expect(await calls(page, "group.create")).toEqual([])
})

test("a launch that fails says why and keeps the form", async ({ page }) => {
  const launcher = await openLauncher(page, { refuse: "No room for another worktree." })
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher.getByRole("alert")).toContainText("No room for another worktree.")
  // The workspaces reload every 1.5 s and empty the shared error: the message stays until the person acts again.
  const reloads = (await calls(page, "workspace.list")).length
  await expect.poll(async () => (await calls(page, "workspace.list")).length).toBeGreaterThan(reloads + 1)
  await expect(launcher.getByRole("alert")).toContainText("No room for another worktree.")
  await expect(launcher.getByRole("textbox", { name: "Agent instructions" })).toHaveValue("Fix the focus order.")
  await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeFocused()
  await launcher.getByRole("button", { name: "Cancel" }).click()
  await expect(launcher).toHaveCount(0)
  // The drawer it was opened from is gone, so the keyboard goes back to More.
  await expect(page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]')).toBeFocused()
})

test("Together: a new group keeps Coordinator and Custom off until someone can be messaged", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("radio", { name: /^Alone/ }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(launcher.getByRole("radio", { name: /^Together/ })).toHaveAttribute("aria-checked", "true")
  await expect(launcher.getByRole("switch")).toHaveCount(0)
  expect(await small(launcher)).toEqual([])
  await launcher.getByRole("radio", { name: "Everyone" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(launcher.getByRole("radio", { name: "Coordinator" })).toBeFocused()
  await expect(launcher.getByText("This choice opens once the group has a second agent.")).toBeVisible()
  await expect(launcher.getByRole("radio", { name: "Everyone" })).toHaveAttribute("aria-checked", "true")

  await launcher.getByRole("radio", { name: "Your repository’s files" }).click()
  await expect(launcher.getByText("every edit lands in your working tree as it happens")).toBeVisible()
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher).toHaveCount(0)
  expect(await calls(page, "group.create")).toMatchObject([{ topology: "shared-main" }])
})

test("Together: joining a group opens who may message whom, pair by pair", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("radio", { name: /^Together/ }).click()
  await launcher.getByRole("radio", { name: "Join Menu keyboard pass" }).click()
  await expect(launcher.getByRole("radiogroup", { name: "Where the group works" })).toHaveCount(0)
  await launcher.getByRole("radio", { name: "Coordinator" }).click()
  await launcher.getByRole("radiogroup", { name: "Coordinator" }).getByRole("radio", { name: "Swarm worker 2" }).click()
  await expect(launcher.getByText("Swarm worker 2 may message every other agent")).toBeVisible()
  await launcher.getByRole("radio", { name: "Custom" }).click()
  const boxes = launcher.getByRole("checkbox")
  await expect(boxes).toHaveCount(6)
  expect(await small(launcher)).toEqual([])
  await launcher.getByRole("checkbox", { name: "This agent may message Swarm worker 2" }).uncheck()
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher).toHaveCount(0)
  expect(await calls(page, "group.create")).toEqual([])
  const [saved] = (await calls(page, "group.setGraph")) as { id: string; graph: { links: unknown[] } }[]
  expect(saved?.id).toBe("group_menu")
  expect(saved?.graph.links.length).toBeGreaterThan(0)
})

test("an agent that is made but does not start says why after the launcher closed", async ({ page }) => {
  const launcher = await openLauncher(page, { refuseStart: "The engine is not running." })
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher).toHaveCount(0)
  await expect(page.getByText("The engine is not running.").first()).toBeVisible()
})

test("over a place, a launch still starts when its new session's draft is a session by now", async ({ page }) => {
  await open(page)
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await held
    return route.fulfill({
      json: {
        id: "ses_late",
        slug: "ses_late",
        projectID: "proj_vector",
        directory: projects[0]!.directory,
        title: "A first message",
        version: "dev",
        time: { created: NOW, updated: NOW },
      },
      headers: { "access-control-allow-origin": "*" },
    })
  })
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto("/")
  await expect(page).toHaveURL(/draftId=/)
  const box = page.getByRole("main").getByRole("textbox").first()
  await box.click()
  await page.keyboard.type("A first message")
  const asked = page.waitForRequest((request) => request.method() === "POST" && /\/session(?:\?|$)/.test(request.url()))
  await page.keyboard.press("Enter")
  await asked
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings" }).click()
  await expect(page).toHaveURL(/\/place\/settings/)
  answer()
  await expect
    .poll(() => page.evaluate(() => JSON.stringify({ ...localStorage }).includes("ses_late")), { timeout: 10_000 })
    .toBe(true)
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await launcher.getByRole("textbox").last().fill("Fix the tests")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect
    .poll(() => calls(page, "workspace.create"))
    .toEqual([expect.objectContaining({ parentSessionId: "ses_late" })])
  expect(errors).toEqual([])
})

test("a launch from a new session that fails says why, and the text is still there", async ({ page }) => {
  await open(page, { refuse: "The disk is full." })
  await page.route(/\/session(\?.*)?$/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const time = { created: 1, updated: 1 }
    const directory = projects[0]!.directory
    return route.fulfill({ json: { id: "ses_new", title: "New", directory, projectID: "p", version: "1", time } })
  })
  await page.goto(scenario().paths["new-session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page).toHaveURL(/draftId=/)
  const ask = () =>
    page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("vector:delegate-parallel", { detail: { missions: ["Fix the tests"] } })),
    )
  await ask()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(page).toHaveURL(/\/session\/ses_new/)
  await expect(launcher.getByRole("alert")).toContainText("The disk is full.")
  await expect(launcher.getByRole("textbox", { name: "Agent instructions" })).toHaveValue("Fix the tests")
})

test("Launch pressed again while it checks starts one agent", async ({ page }) => {
  const launcher = await openLauncher(page, { hold: true })
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  // Two in one task, before the app can say that it is busy.
  await launcher.getByRole("button", { name: "Launch agent" }).evaluate((node: HTMLButtonElement) => {
    node.form!.requestSubmit()
    node.form!.requestSubmit()
  })
  await release(page)
  await expect(launcher).toHaveCount(0)
  expect(await calls(page, "workspace.create")).toHaveLength(1)
})

test("a pairing that was not saved is said after the launcher closed", async ({ page }) => {
  const launcher = await openLauncher(page, { refusePairing: true })
  await launcher.getByRole("radio", { name: /^Together/ }).click()
  await launcher.getByRole("radio", { name: "Join Menu keyboard pass" }).click()
  await launcher.getByRole("radio", { name: "Coordinator" }).click()
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher).toHaveCount(0)
  await expect(page.getByText("Pairing was not saved: No such member.").first()).toBeVisible()
})

test("without a way to share a checkout, Together is off and says why", async ({ page }) => {
  const launcher = await openLauncher(page, { alone: true })
  await expect(launcher.getByRole("radio", { name: /^Together/ })).toBeDisabled()
  await expect(launcher.getByText("Working together starts once Vector connects to this workspace.")).toBeVisible()
})

test("Host locally picks the ready agent, searches, and compares runtimes", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
  const search = launcher.getByRole("searchbox", { name: "Search coding agents" })
  await expect(search).toBeFocused()
  const ready = launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` })
  await expect(ready).toHaveAttribute("aria-checked", "true")
  await expect(launcher.getByRole("button", { name: `${READY_AGENT.name} model: Agent default` })).toBeVisible()
  expect(await small(launcher)).toEqual([])
  // A legal line, word for word today's.
  await expect(launcher.getByText(HOST_FOOTNOTE, { exact: true })).toBeVisible()

  // The board: the field's border shows the focus, with no ring around it, and the search reads the row's own line.
  await expect(search).toHaveCSS("outline-style", "none")
  await expect(search).toHaveCSS("border-color", "rgba(182, 159, 247, 0.45)")
  await search.fill("your")
  await expect(launcher.getByRole("radio")).toHaveCount(1)
  await expect(ready).toBeVisible()
  await search.fill("nothing like this")
  await expect(launcher.getByText("No coding agents match")).toBeVisible()
  await search.fill("")
  const before = (await calls(page, "agents.detect")).length
  await launcher.getByRole("button", { name: "Check this computer again" }).click()
  await expect.poll(async () => (await calls(page, "agents.detect")).length).toBe(before + 1)

  await launcher.getByRole("switch", { name: "Compare ready runtimes" }).focus()
  await page.keyboard.press("Space")
  await expect(launcher.getByRole("switch", { name: "Compare ready runtimes" })).toHaveAttribute("aria-checked", "true")
  await expect(launcher.getByRole("button", { name: "Launch 2 comparisons" })).toBeEnabled()
  await ready.click()
  await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeEnabled()

  await launcher.getByRole("button", { name: "Back to the agent launcher" }).click()
  await expect(launcher.getByRole("button", { name: "Change the installed runtime" })).toBeFocused()
  await expect(launcher.getByRole("radio", { name: /^Host locally/ })).toHaveAttribute("aria-checked", "true")
  await expect(launcher.getByText(`${READY_AGENT.name} · Model: Agent default`, { exact: true })).toBeVisible()
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  await expect(launcher).toHaveCount(0)
  expect(await calls(page, "workspace.create")).toMatchObject([{ runtime: READY_AGENT.id }])
})

test("Check this computer again keeps the keyboard while it checks", async ({ page }) => {
  const launcher = await openLauncher(page, { hold: true })
  await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
  await launcher.getByRole("button", { name: "Check this computer again" }).press("Enter")
  const checking = launcher.locator('[data-part="check"]')
  await expect(checking).toHaveAttribute("aria-busy", "true")
  await expect(checking).toBeDisabled()
  const before = (await calls(page, "agents.detect")).length
  await checking.press("Enter")
  expect((await calls(page, "agents.detect")).length).toBe(before)
  await release(page)
  await expect(checking).toBeEnabled()
  await expect(checking).toBeFocused()
})

test("Change and Back gives the runtime from before back, unless an agent was picked", async ({ page }) => {
  const launcher = await openLauncher(page)
  const vector = launcher.getByRole("radio", { name: /^Vector/ })
  const ready = launcher.getByRole("radio", { name: `${READY_AGENT.name}, Ready · your installed command line` })
  const change = launcher.getByRole("button", { name: "Change the installed runtime" })
  await change.click()
  await expect(ready).toHaveAttribute("aria-checked", "true")
  await launcher.getByRole("button", { name: "Back to the agent launcher" }).click()
  await expect(vector).toHaveAttribute("aria-checked", "true")
  await change.click()
  await ready.click()
  await launcher.getByRole("button", { name: "Back to the agent launcher" }).click()
  await expect(vector).toHaveAttribute("aria-checked", "false")
  await expect(launcher.getByRole("radio", { name: /^Host locally/ })).toHaveAttribute("aria-checked", "true")
})

test("the amounts are saved while typing, also when Escape closes them", async ({ page }) => {
  const launcher = await openRunLauncher(page)
  await launcher.getByRole("button", { name: "Concurrent agents: 4" }).click()
  await page.getByRole("spinbutton", { name: "Concurrent agents" }).press("ControlOrMeta+a")
  await page.keyboard.type("3")
  // Before the field is left: Escape can close the box without the field saying it changed.
  await expect(launcher.locator('[data-part="count"]')).toHaveText("3")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("spinbutton")).toHaveCount(0)
  await launcher.getByRole("button", { name: "Concurrent agents: 3" }).click()
  // The box puts the keyboard in its first field once it is open.
  await expect(page.getByRole("spinbutton", { name: "Concurrent agents" })).toBeFocused()
  await page.getByRole("spinbutton", { name: "Max agents" }).press("ControlOrMeta+a")
  await page.keyboard.type("12")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("spinbutton")).toHaveCount(0)
  await launcher.getByRole("button", { name: "Concurrent agents: 3" }).click()
  await expect(page.getByRole("spinbutton", { name: "Max agents" })).toHaveValue("12")
})

test("Compare turned off under Together leaves the keyboard in the launcher", async ({ page }) => {
  const launcher = await openLauncher(page)
  const compare = launcher.getByRole("switch", { name: "Compare ready runtimes" })
  await compare.click()
  await launcher.getByRole("radio", { name: /^Together/ }).click()
  await compare.press("Enter")
  await expect(compare).toHaveCount(0)
  await expect(launcher.getByRole("radio", { name: /^Vector/ })).toBeFocused()
})

test("the ready agent's model list and its Options open by keyboard", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("radio", { name: /^Host locally/ }).click()
  await launcher.getByRole("button", { name: `${READY_AGENT.name} model: Agent default` }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByPlaceholder("Search models")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByPlaceholder("Search models")).toHaveCount(0)
  await expect(launcher).toBeVisible()
  await launcher.getByRole("button", { name: `Options for ${READY_AGENT.name}` }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog", { name: "Coding agents", exact: true })).toBeVisible()
})

test("an agent that cannot start opens today's setup above the launcher", async ({ page }) => {
  const launcher = await openLauncher(page)
  await launcher.getByRole("radio", { name: /^Host locally/ }).click()
  await launcher.getByRole("radio", { name: new RegExp(`^${SIGNED_OUT_AGENT.name}, Sign in needed`) }).click()
  const setup = page.getByRole("dialog", { name: "Coding agents", exact: true })
  await expect(setup).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(setup).toHaveCount(0)
  await expect(launcher).toBeVisible()
})

test("more agents than cores is said, and not refused", async ({ page }) => {
  const launcher = await openLauncher(page, { cores: 2 })
  await expect(launcher.getByText("on a 2-core computer")).toBeVisible()
  // Codium and installed agents do not run on the person's own keys.
  await expect(launcher.getByText("every agent uses up the plan, key or account it runs on")).toBeVisible()
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeEnabled()
})

test("flag off: today's drawer and launcher show, and none of the new ones", async ({ page }) => {
  await open(page, { on: false })
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  await expect(page.getByRole("heading", { name: "Multi-agent orchestration" })).toBeVisible()
  await page.getByRole("button", { name: "New coordinated run" }).click()
  await expect(page.locator("form[data-vector-agent-launcher]")).toBeVisible()
  await expect(page.locator(".vxs-runs, .vxs-launcher")).toHaveCount(0)
})

// https: the app's security policy allows plain http to this computer only.
const box = "https://build-box.test"

/** Another server beside this computer. What is made on it is written down. */
async function besideBox(page: Page) {
  const session = {
    id: "ses_box",
    slug: "ses_box",
    projectID: "proj_box",
    directory: projects[0]!.directory,
    title: "Sign the nightly build",
    version: "dev",
    time: { created: NOW, updated: NOW },
  }
  const created: string[] = []
  const setup = scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(`${box}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    if (route.request().method() === "POST") created.push(path)
    if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
    const answers: Record<string, unknown> = {
      ...Object.fromEntries(
        ["/session/status", "/global/config", "/config", "/provider/auth", "/mcp"].map((path) => [path, {}]),
      ),
      "/global/health": { healthy: true, version: "2.0.0" },
      "/session": [session],
      "/session/ses_box": session,
      "/provider": setup.mock.provider,
    }
    return route.fulfill({ json: answers[path] ?? [], headers })
  })
  const saved = JSON.parse(setup.storage["vector.global.dat:server"]!) as object
  await seedSignature(page, {
    on: true,
    storage: { ...setup.storage, "vector.global.dat:server": JSON.stringify({ ...saved, list: [box] }) },
  })
  return created
}

for (const kind of ["agent", "run"] as const)
  test(`from another server's session an isolated ${kind} is refused, and named`, async ({ page }) => {
    const created = await besideBox(page)
    await page.goto(`/server/${base64Encode(box)}/session/ses_box`)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(page.getByText("Sign the nightly build").first()).toBeVisible()
    await page.keyboard.press("ControlOrMeta+Shift+W")
    const launcher = page.getByRole("dialog", { name: /New isolated agent|Coordinate agents/ })
    await expect(launcher).toBeVisible()
    if (kind === "run") await launcher.getByRole("radio", { name: "Coordinated run" }).click()
    await launcher.getByRole("textbox").last().fill("Fix the tests")
    await launcher.getByRole("button", { name: /^(Launch agent|Start coordinated run)$/ }).click()
    await expect(launcher.getByRole("alert")).toContainText("this session is on build-box.test")
    await expect(launcher.getByRole("textbox").last()).toHaveValue("Fix the tests")
    expect([...(await calls(page, "workspace.create")), ...(await calls(page, "run.create"))]).toEqual([])
    expect(created.filter((path) => path === "/session")).toEqual([])
  })

for (const [name, address] of [
  ["session", WARN_ID],
  [
    "agent's own chat",
    `ses_installer?${new URLSearchParams({ project: projects[0]!.directory, parentSession: WARN_ID })}`,
  ],
] as const)
  test(`with another server open, an agent launched from this computer's ${name} belongs to its task`, async ({
    page,
  }) => {
    const created = await besideBox(page)
    await page.addInitScript((box) => localStorage.setItem("vector.settings.dat:defaultServerUrl", box), box)
    const here = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
    await page.goto(`/server/${base64Encode(here)}/session/${address}`)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(page.getByRole("main").getByRole("textbox").first()).toBeVisible()
    await page.keyboard.press("ControlOrMeta+Shift+W")
    const launcher = page.getByRole("dialog", { name: "New isolated agent" })
    await expect(launcher).toBeVisible()
    await launcher.getByRole("textbox").last().fill("Fix the tests")
    await launcher.getByRole("button", { name: "Launch agent" }).click()
    await expect
      .poll(async () => JSON.stringify(await calls(page, "workspace.create")))
      .toContain(`"parentSessionId":"${WARN_ID}"`)
    expect(created.filter((path) => path === "/session")).toEqual([])
  })

for (const [rule, limit] of [
  ["Vector Local", "parallel-external-off-in-local"],
  ["zero data retention", "parallel-external-off-in-zdr"],
] as const)
  for (const on of ["this computer", "the selected server"] as const)
    test(`the launcher ${on === "this computer" ? "says" : "does not say"} ${rule} is on when it is on ${on}`, async ({
      page,
    }) => {
      const here = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
      await besideBox(page)
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
      for (const [server, enabled] of [
        [here, on === "this computer"],
        [box, on !== "this computer"],
      ] as const) {
        const local = {
          policy: { ...LocalPolicy.OFF, enabled: enabled && rule === "Vector Local" },
          locked: [],
          log: { directory: "/home/you/.local/share/vector/local", retain_days: 30 },
          agent: false,
          sources: LocalSources.SOURCES,
        }
        const answers: Record<string, object> = {
          "/local": local,
          "/experimental/capabilities": { zeroDataRetention: true },
        }
        await page.route(
          (url) => url.origin === server && url.pathname in answers,
          (route) => route.fulfill({ json: answers[new URL(route.request().url()).pathname], headers }),
        )
        await answerRetention(page, () => ({ enabled: enabled && rule !== "Vector Local" }), server)
      }
      await page.addInitScript((box) => localStorage.setItem("vector.settings.dat:defaultServerUrl", box), box)
      await page.goto(`/server/${base64Encode(here)}/session/${WARN_ID}`)
      await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
      await page.keyboard.press("ControlOrMeta+Shift+W")
      const launcher = page.getByRole("dialog", { name: "New isolated agent" })
      await expect(launcher).toBeVisible()
      const limits = launcher.locator('[data-component^="parallel-external-off-in"]')
      if (on === "this computer") return expect(limits).toHaveAttribute("data-component", limit)
      // The launcher is up, so what the engines said as the page opened is in.
      await expect(launcher.getByRole("radio", { name: /^Vector/ })).toContainText("Ready")
      await expect(limits).toHaveCount(0)
    })

for (const [name, zdr, reason] of [
  ["a session that began under zero data retention", "began", LAUNCH_OFF_IN_ZDR.started],
  ["any session while zero data retention is on", "on", LAUNCH_OFF_IN_ZDR.on],
] as const)
  test(`the launcher of ${name} says before a start that nothing starts there`, async ({ page }) => {
    await open(page, { zdr })
    await page.setViewportSize({ width: 1024, height: 560 })
    await page.keyboard.press("ControlOrMeta+Shift+W")
    const launcher = page.getByRole("dialog", { name: /^(New isolated agent|Coordinate agents)$/ })
    await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
    const said = launcher.getByRole("status").filter({ hasText: reason })
    await expect(said).toBeInViewport({ ratio: 1 })
    await expect(launcher.getByRole("radio", { name: /^Vector/ })).not.toContainText("Ready")
    await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeDisabled()
    // The list of installed agents: one that could start elsewhere, by its own command.
    await launcher.getByRole("button", { name: "Change the installed runtime" }).click()
    await expect(said).toBeInViewport({ ratio: 1 })
    await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeDisabled()
    await launcher.getByRole("button", { name: "Back to the agent launcher" }).click()
    await launcher.getByRole("radio", { name: "Coordinated run" }).click()
    await expect(said).toBeInViewport({ ratio: 1 })
    await expect(launcher.getByRole("button", { name: "Start coordinated run" })).toBeDisabled()
    // Enter in a field sends the form past its button.
    await launcher.getByRole("textbox", { name: "Run name" }).press("Enter")
    expect([...(await calls(page, "workspace.create")), ...(await calls(page, "run.create"))]).toEqual([])
  })

/** This computer has the scenario's models, and the selected server, the box, one of its own. `none`: nothing here. */
async function otherModels(page: Page, none = false) {
  await besideBox(page)
  const here = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
  const provider = scenario().mock.provider as { all: { id: string; models: Record<string, object> }[] }
  const own = provider.all[0]!
  const only = { ...Object.values(own.models)[0], id: "vector/box-one", name: "Box One" }
  const answers: Record<string, object> = {
    [box]: {
      all: [{ ...own, models: { [only.id]: only } }],
      connected: [own.id],
      default: { [own.id]: only.id },
    },
    ...(none ? { [here]: { ...provider, connected: [] } } : {}),
  }
  await page.route(
    (url) => url.origin in answers && url.pathname === "/provider",
    (route) =>
      route.fulfill({
        json: answers[new URL(route.request().url()).origin],
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      }),
  )
  await page.addInitScript((box) => localStorage.setItem("vector.settings.dat:defaultServerUrl", box), box)
  return here
}

for (const kind of ["agent", "run"] as const)
  test(`the launcher's ${kind} takes a model of this computer, not of the selected server`, async ({ page }) => {
    const here = await otherModels(page)
    await page.goto(`/server/${base64Encode(here)}/session/${WARN_ID}`)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await page.keyboard.press("ControlOrMeta+Shift+W")
    const launcher = page.getByRole("dialog", { name: /New isolated agent|Coordinate agents/ })
    if (kind === "run") await launcher.getByRole("radio", { name: "Coordinated run" }).click()
    await launcher.getByRole("button", { name: /^Model: / }).click()
    const picker = page.getByRole("dialog", { name: "Choose model", exact: true })
    const names = picker.locator('[data-slot="row"] [data-slot="name"]')
    await expect.poll(() => names.count()).toBeGreaterThan(1)
    expect((await names.allTextContents()).join()).not.toContain("Box One")
    await page.keyboard.press("Escape")
    await expect(picker).toHaveCount(0)
    await launcher.getByRole("textbox").last().fill("Fix the tests")
    await launcher.getByRole("button", { name: /^(Launch agent|Start coordinated run)$/ }).click()
    const method = kind === "run" ? "run.create" : "workspace.create"
    await expect.poll(async () => (await calls(page, method)).length).toBe(1)
    expect(JSON.stringify(await calls(page, method))).not.toContain("box-one")
  })

test("with no model on this computer, the launcher says so although the selected server has one", async ({ page }) => {
  const here = await otherModels(page, true)
  await page.goto(`/server/${base64Encode(here)}/session/${WARN_ID}`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.keyboard.press("ControlOrMeta+Shift+W")
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await expect(launcher.getByRole("radio", { name: /^Vector/ })).toContainText("No provider connected")
  await launcher.getByRole("textbox").last().fill("Fix the tests")
  await expect(launcher.getByRole("button", { name: "Launch agent" })).toBeDisabled()
  // Settings opens for the server of the session, which is this computer: there the provider is needed.
  await launcher.getByRole("button", { name: "Open settings" }).click()
  await expect(page.getByText(`On ${new URL(here).host}, the server of the session you came from.`)).toBeVisible()
})
