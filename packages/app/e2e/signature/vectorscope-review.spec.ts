// The page of one review (U28), on fakes: GitHub, the engine, the models and the disk are answered in the page and in
// the mock server (signature-scenarios/vectorscope.ts and vectorscope-review.ts).
//
// What it covers: the filters and the code, the earlier runs, dismissing and remembering, posting, a fix written to the
// checkout, handing a finding to the agent or a workspace, merging, a review that runs, fails, is stopped or was not
// kept, and what stays after a reload.
// Run: bunx playwright test e2e/signature/vectorscope-review.spec.ts (CI only).
import { expect, test } from "@playwright/test"
import { RUNS_KEY } from "../tools/signature-scenarios/vectorscope"
import { HEAD } from "../tools/signature-scenarios/vectorscope-review"
import {
  active,
  calls,
  card,
  crash,
  dismiss,
  finding,
  gate,
  inWorktree,
  list,
  open,
  openReview,
  RENDER,
  reopen,
  review,
  runs,
  screen,
  tone,
} from "./vectorscope-fixture"

test("the filters count what stands, and the code opens at the line", async ({ page }) => {
  await openReview(page)
  await expect(active(page)).toHaveCount(4)
  const severity = review(page).getByRole("group", { name: "Findings" })
  await severity.getByRole("button", { name: "Nits 2" }).click()
  await expect(active(page)).toHaveCount(2)
  const evidence = review(page).getByRole("group", { name: "Evidence" })
  const checked = evidence.getByRole("button", { name: /^Checked/ })
  await checked.click()
  await expect(checked).toHaveAttribute("aria-pressed", "true")
  await expect(active(page)).toHaveCount(0)
  await review(page).getByRole("button", { name: "Show all findings" }).click()
  await expect(active(page)).toHaveCount(4)
  await expect(checked).toHaveAttribute("aria-pressed", "false")

  // The first blocking finding shows its code. The others open theirs.
  await expect(crash(page).getByText("const label = EVIDENCE_LABEL[finding.evidence]").first()).toBeVisible()
  const where = crash(page).getByRole("button", { name: `${RENDER}:88` })
  await where.click()
  await expect(where).toHaveAttribute("aria-expanded", "false")
  await tone(page)
    .getByRole("button", { name: `${RENDER}:97` })
    .click()
  await expect(tone(page).getByText("as reviewed at a1c4e02")).toBeVisible()
  await expect(tone(page).locator("[data-anchor]")).toContainText("const tone = TONE.ok")
})

test("an earlier run is read only, by keyboard, and the latest run comes back", async ({ page }) => {
  await openReview(page)
  const run = review(page).getByRole("button", { name: /^Run 2 of 2/ })
  await run.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Runs on this pull request" })
  await expect(menu.getByRole("menuitemradio", { name: /Run 2 · a1c4e02/ })).toHaveAttribute("aria-checked", "true")
  const latest = menu.getByRole("menuitemradio", { name: /Run 2 · a1c4e02/ })
  const before = menu.getByRole("menuitemradio", { name: /Run 1 · 9f8e7d6/ })
  await expect(latest).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(before).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect(
    review(page).getByText("This is an earlier run. Its findings are as they were at 9f8e7d6."),
  ).toBeVisible()
  await expect(finding(page, /Stale evidence is labelled as checked/)).toBeVisible()
  // Nothing on it can be posted, dismissed or fixed.
  for (const name of ["Dismiss", "Undo", "Comment", "Approve", "Apply fix", "Ask the agent", "Fix in a new workspace"])
    await expect(review(page).getByRole("button", { name })).toHaveCount(0)
  await review(page).getByRole("button", { name: "Show the latest run" }).click()
  await expect(crash(page)).toBeVisible()
  await expect(review(page).getByRole("button", { name: "Comment" })).toBeVisible()
})

test("a dismissed finding stays dismissed after a reload, is not posted, and comes back with Undo", async ({
  page,
}) => {
  await openReview(page)
  await dismiss(page, tone(page), "Won't fix in this pull request")
  const gone = finding(page, /Stale evidence prints .*, dismissed$/)
  await expect(gone).toContainText("Won't fix in this pull request")
  // The keyboard goes on from what took the button's place.
  await expect(gone.getByRole("button", { name: "Undo" })).toBeFocused()
  await expect(review(page).getByRole("button", { name: "Concerns 0" })).toBeVisible()

  await reopen(page)
  await expect(gone).toBeVisible()
  await expect(active(page)).toHaveCount(3)
  await review(page).getByRole("button", { name: "Request changes" }).click()
  await expect(review(page).getByRole("status").filter({ hasText: "Review posted" })).toBeVisible()
  const [sent] = (await calls(page, "review")) as {
    event: string
    head: string
    body: string
    comments: { body: string }[]
  }[]
  expect(sent).toMatchObject({ event: "request-changes", head: HEAD, number: 2184 })
  expect(JSON.stringify(sent)).toContain("The CLI report reads")
  expect(JSON.stringify(sent)).not.toContain("Stale evidence prints")
})

test("Don't flag this again saves a rule, and Undo takes it out again", async ({ page }) => {
  await openReview(page)
  await dismiss(page, tone(page), "Don't flag this again")
  const gone = page.locator('[data-vxs-part="vr-finding"][data-dismissed]').filter({ hasText: "Stale evidence prints" })
  await expect(gone).toContainText("Don't flag this again · saved to .vector/RULES.md")
  expect(await calls(page, "rules.save")).toEqual([
    expect.objectContaining({ description: expect.stringContaining("Stale evidence prints") }),
  ])
  await gone.getByRole("button", { name: "Undo" }).click()
  await expect(tone(page)).toBeVisible()
  await expect.poll(() => calls(page, "rules.remove")).toEqual(["rule-1"])
})

test("Approve waits for the blocking finding, and what was posted stays posted", async ({ page }) => {
  await openReview(page)
  const approve = review(page).getByRole("button", { name: "Approve" })
  await expect(review(page).getByText("Approve is off while a blocking finding stands.")).toBeVisible()
  await expect(approve).toHaveAttribute("aria-disabled", "true")
  await approve.press("Enter")
  expect(await calls(page, "review")).toEqual([])
  await dismiss(page, crash(page), "Not a bug")
  await approve.click()
  await expect(review(page).getByRole("status").filter({ hasText: "Review posted" })).toBeVisible()
  expect(await calls(page, "review")).toEqual([expect.objectContaining({ event: "approve" })])
  await reopen(page)
  await expect(review(page).getByText(/^Review posted/)).toBeVisible()
  await expect(review(page).getByRole("button", { name: "Approve" })).toHaveCount(0)
})

test("Apply fix writes the suggestion into the checkout once", async ({ page }) => {
  const written: { path: string; content: string }[] = []
  await openReview(page)
  await page.route(/\/file\/write(?:\?|$)/, (route) => {
    written.push(route.request().postDataJSON())
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "true",
      headers: { "access-control-allow-origin": "*" },
    })
  })
  await crash(page).getByRole("button", { name: "Apply fix" }).click()
  const applied = crash(page).getByRole("button", { name: "Fix applied" })
  await expect(applied).toHaveAttribute("aria-disabled", "true")
  await applied.press("Enter")
  expect(written).toHaveLength(1)
  expect(written[0]!.path).toBe(RENDER)
  expect(written[0]!.content.split("\n")[87]).toBe('  const label = EVIDENCE_LABEL[finding.evidence ?? "missing"]')
  // The other finding of this file has a suggestion for other lines, and no fix that Vector can write.
  await expect(tone(page).getByRole("button", { name: "Apply fix" })).toHaveCount(0)
})

test("Ask the agent opens a box, sends what is written there to the open task, and says where it went", async ({
  page,
}) => {
  const { from } = await openReview(page)
  const off = tone(page).getByRole("button", { name: "Ask the agent" })
  await expect(off).toHaveAttribute("aria-disabled", "true")
  await off.press("Enter")
  const box = page.getByRole("region", { name: "Ask the agent" })
  const message = box.getByRole("textbox", { name: "Message to the agent" })
  await expect(box).toHaveCount(0)

  const ask = crash(page).getByRole("button", { name: "Ask the agent" })
  await ask.click()
  await expect(ask).toHaveAttribute("aria-expanded", "true")
  await expect(box.getByTitle("The task you have open")).toBeVisible()
  await expect(message).toBeFocused()
  await expect(message).toHaveValue(
    "Check this Vectorscope finding on #2184 and fix it in your checkout: The CLI report reads evidence from findings saved before it existed.",
  )
  // Escape closes the box alone, and what was written stays with the finding.
  await message.fill("Is this one real?")
  await page.keyboard.press("Escape")
  await expect(box).toHaveCount(0)
  await expect(ask).toBeFocused()
  await expect(screen(page)).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(message).toHaveValue("Is this one real?")
  await message.fill("")
  await expect(box.getByRole("button", { name: "Send" })).toBeDisabled()
  await page.keyboard.press("Enter")
  await expect(box).toBeVisible()
  await message.fill("Is this one real?")

  const sent = page.waitForRequest(
    (request) => request.method() === "POST" && (request.postData() ?? "").includes("Is this one real?"),
  )
  await page.keyboard.press("Enter")
  await expect(screen(page)).toHaveCount(0)
  expect(page.url()).toBe(from)
  expect(new URL((await sent).url()).pathname).toContain(new URL(from).pathname.split("/").at(-1))
  expect((await sent).postData()).toContain("Treat it as a claim to check")
  expect((await sent).postData()).toContain("The CLI report reads")

  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(crash(page).getByText("Sent to the agent in")).toBeVisible()
  await crash(page).getByRole("button", { name: "Open the task" }).click()
  await expect(screen(page)).toHaveCount(0)
  expect(page.url()).toBe(from)
})

test("without the finding in its context the message goes alone", async ({ page }) => {
  await openReview(page)
  await crash(page).getByRole("button", { name: "Ask the agent" }).click()
  const box = page.getByRole("region", { name: "Ask the agent" })
  await expect(box.getByText("Blocking · The CLI report reads")).toBeVisible()
  await box.getByRole("button", { name: "Remove finding from context" }).click()
  await expect(box.getByText("Blocking · The CLI report reads")).toHaveCount(0)
  await box.getByRole("textbox").fill("Which test covers this?")
  const sent = page.waitForRequest(
    (request) => request.method() === "POST" && (request.postData() ?? "").includes("Which test covers this?"),
  )
  await box.getByRole("button", { name: "Send" }).click()
  expect((await sent).postData()).not.toContain("<finding>")
})

test("the page says where a finding went only when the task shows the message", async ({ page }) => {
  await openReview(page)
  // The engine turns the message down: it goes back into the task's message box.
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => route.fulfill({ status: 500, json: {} }))
  await crash(page).getByRole("button", { name: "Ask the agent" }).click()
  const message = page.getByRole("region", { name: "Ask the agent" }).getByRole("textbox")
  const refused = page.waitForResponse((response) => response.url().includes("/prompt_async"))
  await message.fill("Is this one real?")
  await page.keyboard.press("Enter")
  await refused
  await expect(screen(page)).toHaveCount(0)
  await expect(page.locator('[data-component="prompt-input"]')).toContainText("Is this one real?")
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(crash(page)).toBeVisible()
  await expect(crash(page).getByText("Sent to the agent in")).toHaveCount(0)
})

test("an old message with the same words is not the one that was sent, and the line follows the task's name", async ({
  page,
}) => {
  const events: unknown[] = []
  const tasks: { id: string; directory: string; title: string }[] = []
  await openReview(page, {}, undefined, {
    change: (setup) => {
      tasks.push(...(setup.mock.sessions as typeof tasks))
      Object.assign(setup.mock, { events: () => events.splice(0), eventRetry: 200 })
    },
  })
  const task = tasks.find((item) => item.id === "ses_warn")!
  const tell = (type: string, properties: object) =>
    events.push({ directory: task.directory, payload: { type, properties } })
  const vectorscope = () =>
    page
      .locator('[data-vxs-part="sidebar-verbs"]')
      .getByRole("button", { name: /^Vectorscope/ })
      .click()
  const ask = async () => {
    await crash(page).getByRole("button", { name: "Ask the agent" }).click()
    await page.getByRole("region", { name: "Ask the agent" }).getByRole("textbox").fill("Is this one real?")
    await page.keyboard.press("Enter")
  }
  const box = page.locator('[data-component="prompt-input"]')
  const line = crash(page).locator('[data-vxs-part="vr-went"]')

  // This one is refused, so its words go back into the message box.
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => route.fulfill({ status: 500, json: {} }), {
    times: 1,
  })
  await ask()
  await expect(box).toContainText("Is this one real?")
  await box.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await expect(box).toHaveText("")
  // The one of last week, with the same words, is read in only now.
  const old = { sessionID: task.id, messageID: "msg_0000_last_week" }
  tell("message.updated", {
    info: {
      id: old.messageID,
      sessionID: old.sessionID,
      role: "user",
      time: { created: 1 },
      agent: "build",
      model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    },
  })
  tell("message.part.updated", {
    part: { id: "prt_0000_last_week", ...old, type: "text", text: "Is this one real?" },
  })
  await expect(page.locator("#main-content, main").first().getByText("Is this one real?")).toBeAttached()
  await vectorscope()
  await expect(crash(page)).toBeVisible()
  await expect(line).toHaveCount(0)

  // This one arrives.
  const arrived = page.waitForResponse((response) => response.url().includes("/prompt_async") && response.ok())
  await ask()
  await arrived
  await expect(screen(page)).toHaveCount(0)
  await vectorscope()
  await expect(line).toContainText(task.title)
  tell("session.updated", { info: { ...task, title: "Count the evidence once" } })
  await expect(line).toContainText("Count the evidence once")
  await expect(line).not.toContainText(task.title)
})

test("another task that is opened meanwhile does not get the finding: a new one starts, and it is said", async ({
  page,
}) => {
  const { from } = await openReview(page)
  const posts: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && (request.postData() ?? "").includes("Is this one real?"))
      posts.push(new URL(request.url()).pathname)
  })
  await crash(page).getByRole("button", { name: "Ask the agent" }).click()
  const message = page.getByRole("region", { name: "Ask the agent" }).getByRole("textbox")
  await message.fill("Is this one real?")
  const other = page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first()
  // The click comes before the task that the box named is on screen.
  await message.evaluate(
    (field, row) => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
      ;(row as HTMLElement).click()
    },
    await other.elementHandle(),
  )
  await expect(page.getByText("A new task has the finding")).toBeVisible({ timeout: 10_000 })
  await expect.poll(() => posts.length).toBeGreaterThan(0)
  for (const task of ["ses_installer", new URL(from).pathname.split("/").at(-1)!])
    expect(posts.filter((path) => path.includes(task))).toEqual([])
})

test("a box that says New task starts one, whatever is opened next", async ({ page }) => {
  // Over a page that has no message box.
  await open(page, { review: true }, undefined, { path: "/place/artifacts" })
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  const posts: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && (request.postData() ?? "").includes("Is this one real?"))
      posts.push(new URL(request.url()).pathname)
  })
  const ask = crash(page).getByRole("button", { name: "Ask the agent" })
  const box = page.getByRole("region", { name: "Ask the agent" })
  const message = box.getByRole("textbox")
  const other = page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first()
  await ask.click()
  await expect(box.getByTitle(/^No task of this repository is open/)).toBeVisible()
  await message.fill("Is this one real?")
  // Another task is clicked in the same moment: it gets nothing.
  await message.evaluate(
    (field, row) => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
      ;(row as HTMLElement).click()
    },
    await other.elementHandle(),
  )
  await expect.poll(() => posts.length).toBeGreaterThan(0)
  await page.waitForTimeout(500)
  expect(posts.filter((path) => path.includes("ses_installer"))).toEqual([])
})

test("a held Enter on Ask the agent opens the box and does not send it unread", async ({ page }) => {
  await openReview(page)
  const ask = crash(page).getByRole("button", { name: "Ask the agent" })
  await ask.focus()
  await page.keyboard.down("Enter")
  const message = page.getByRole("region", { name: "Ask the agent" }).getByRole("textbox")
  await expect(message).toBeFocused()
  for (const _ of [1, 2]) await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.waitForTimeout(300)
  await expect(message).toBeFocused()
  await expect(message).toHaveValue(/^Check this Vectorscope finding on #2184/)
})

test("what was written to the agent stays with the finding when the review is run again", async ({ page }) => {
  await openReview(page, {
    reports: [
      {
        summary: "One new thing.",
        findings: [{ title: "The kept count is read twice", severity: "concern", line: 2, path: RENDER }],
      },
    ],
  })
  const again = review(page).getByRole("button", { name: "Review again" })
  await again.click()
  const twice = finding(page, /The kept count is read twice/)
  await expect(twice).toBeVisible({ timeout: 20_000 })
  await twice.getByRole("button", { name: "Ask the agent" }).click()
  const message = page.getByRole("region", { name: "Ask the agent" }).getByRole("textbox")
  await message.fill("Is this one real?")
  await again.click()
  await expect(review(page).getByText(/^Nothing changed since the last review/)).toBeVisible({ timeout: 20_000 })
  // It does not come back by itself: the keyboard may be in something else by now.
  await page.waitForTimeout(300)
  await expect(message).toHaveCount(0)
  await twice.getByRole("button", { name: "Ask the agent" }).click()
  await expect(message).toHaveValue("Is this one real?")
})

test("a new pull request is written over the one that is open", async ({ page }) => {
  await openReview(page)
  const button = page.getByRole("button", { name: "New pull request", exact: true })
  const title = page.getByRole("textbox", { name: "Title" })
  await button.click()
  await expect(button).toHaveAttribute("aria-expanded", "true")
  await expect(title).toBeFocused()
  await expect(review(page)).toBeVisible()
  await button.focus()
  await page.keyboard.press("Escape")
  await expect(title).toHaveCount(0)
  await expect(review(page)).toBeVisible()

  await button.click()
  const submit = page.getByRole("button", { name: "Create on GitHub" })
  await submit.click()
  await expect(title).toBeFocused()
  expect(await calls(page, "create")).toEqual([])
  await title.fill("Warn on evidence")
  await expect(page.getByRole("checkbox", { name: "Create as draft" })).not.toBeChecked()
  await submit.click()
  await expect(page.getByText("Pull request created.")).toBeVisible()
  await expect(review(page)).toBeVisible()
  expect(await calls(page, "create")).toEqual([expect.objectContaining({ title: "Warn on evidence", draft: false })])
})

test("Fix in a new workspace opens a workspace with the finding as its task", async ({ page }) => {
  await openReview(page)
  await page.evaluate(() =>
    window.addEventListener("vector:delegate-parallel", (event) =>
      Object.assign(window, { __delegated: (event as CustomEvent).detail }),
    ),
  )
  await tone(page).getByRole("button", { name: "Fix in a new workspace" }).click()
  await expect
    .poll(() =>
      page.evaluate(() => JSON.stringify((window as unknown as { __delegated?: unknown }).__delegated ?? null)),
    )
    .toContain("Stale evidence prints")
})

test("Merge asks first, forgets the question when the page is left, and merges what was shown", async ({ page }) => {
  await openReview(page)
  const merge = page.getByRole("region", { name: "Merge", exact: true })
  await merge.getByRole("button", { name: "Merge…" }).click()
  // A second Enter must not merge.
  await expect(merge.getByRole("button", { name: "Cancel" })).toBeFocused()
  await expect(merge.getByRole("button", { name: "Confirm squash merge" })).toBeVisible()
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(merge.getByRole("button", { name: "Merge…" })).toBeVisible()
  await merge.getByRole("button", { name: "Merge…" }).click()
  await merge.getByRole("button", { name: "Rebase" }).click()
  // Pressed as fast as this, the changed question was not read.
  await merge
    .getByRole("button", { name: "Confirm rebase merge" })
    .evaluate((confirm) => (confirm as HTMLElement).click())
  await page.waitForTimeout(450)
  expect(await calls(page, "merge")).toEqual([])
  await merge.getByRole("button", { name: "Confirm rebase merge" }).click()
  await expect
    .poll(() => calls(page, "merge"))
    .toEqual([expect.objectContaining({ number: 2184, strategy: "rebase", head: HEAD })])
})

test("Review again compares with the run before it and joins the runs", async ({ page }) => {
  const answer = gate()
  await openReview(page, {
    until: answer.until,
    reports: [
      {
        summary: "One new thing.",
        findings: [{ title: "The kept count is read twice", severity: "concern", line: 2, path: RENDER }],
      },
    ],
  })
  await review(page).getByRole("button", { name: "Review again" }).click()
  const stop = review(page).getByRole("button", { name: "Stop review" })
  await expect(stop).toBeVisible()
  // The button that was pressed is gone, and the keyboard is still on the page.
  expect(await page.evaluate(() => document.activeElement?.closest("[data-vxs-vectorscope]") !== null)).toBe(true)
  const merge = page.getByRole("region", { name: "Merge", exact: true })
  await expect(merge.getByRole("button", { name: "Merge…" })).toBeDisabled()
  answer.open()
  await expect(review(page).getByText("Since the review of a1c4e02")).toBeVisible({ timeout: 20_000 })
  await expect(finding(page, /The kept count is read twice/)).toContainText("New")
  await expect(review(page).getByRole("button", { name: /^Run 3 of 3/ })).toBeVisible()

  // The same diff again: nothing is sent, and what was dismissed stays dismissed.
  await dismiss(page, finding(page, /The kept count is read twice/), "Not a bug")
  await review(page).getByRole("button", { name: "Review again" }).click()
  await expect(
    review(page).getByText(/^Nothing changed since the last review, so nothing was sent to a model/),
  ).toBeVisible({
    timeout: 20_000,
  })
  await expect(review(page).getByText("This run sent nothing to a model")).toBeVisible()
  await expect(finding(page, /The kept count is read twice, dismissed$/)).toContainText("Not a bug")
})

test("a review that fails says so and leaves the last one on the page", async ({ page }) => {
  await openReview(page, { reports: [{ summary: "Never read.", findings: [] }] })
  await page.route(/\/session\/ses_review_\d+\/message/, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: "{}",
      headers: { "access-control-allow-origin": "*" },
    }),
  )
  await review(page).getByRole("button", { name: "Review again" }).click()
  await expect(screen(page).getByRole("alert")).toBeVisible({ timeout: 20_000 })
  await expect(review(page).getByText(/^The last review failed/)).toBeVisible()
  await expect(review(page).getByRole("button", { name: "Run 2 of 2" })).toBeVisible()
  await expect(crash(page)).toBeVisible()
  // The Overview keeps the line of the review that failed, and its own page says why nothing is there to read.
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(runs(page).first()).toContainText("Not reviewed")
  await runs(page).first().click()
  await expect(review(page).getByText(/^The run you opened did not finish/)).toBeVisible()
})

test("a review that is stopped leaves the last one on the page", async ({ page }) => {
  const answer = gate()
  await openReview(page, { until: answer.until, reports: [{ summary: "Never read.", findings: [] }] })
  await review(page).getByRole("button", { name: "Review again" }).click()
  await answer.asked
  await review(page).getByRole("button", { name: "Stop review" }).click()
  await expect(review(page).getByRole("button", { name: "Review again" })).toBeVisible({ timeout: 20_000 })
  await expect(
    review(page)
      .getByText(/^(Review incomplete|The last review was stopped)/)
      .first(),
  ).toBeVisible()
  // What was not finished can be neither approved nor taken for clean.
  await expect(review(page).getByText("No issues found on the changed lines.")).toHaveCount(0)
  await expect(review(page).getByRole("button", { name: /^Fixed since/ })).toHaveCount(0)
})

test("a run that was not kept says so, in place of another run's findings", async ({ page }) => {
  await open(page)
  // The Overview's own runs hold no reviews: they were made before reviews were kept.
  await page
    .getByRole("group", { name: /Show runs/ })
    .getByRole("button", { name: "Pull requests" })
    .click()
  await runs(page).nth(1).click()
  await expect(screen(page).getByText("The run you opened was too long to keep.")).toBeVisible()
})

test("a pull request that was never reviewed offers its first review", async ({ page }) => {
  await open(page, { review: true, noRuns: true, reports: [{ summary: "All is well.", findings: [] }] })
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(review(page).getByText("Not reviewed yet")).toBeVisible()
  await review(page).getByRole("button", { name: "Review with Vector" }).click()
  await expect(review(page).getByText("No issues found on the changed lines.")).toBeVisible({ timeout: 20_000 })
  await review(page).getByRole("button", { name: "Approve" }).click()
  await expect(review(page).getByText(/^Review posted/)).toBeVisible()
  await list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
  await expect(runs(page)).toHaveCount(1)
  await expect(runs(page).first()).toContainText("Clean")
})

test("the review of the changes has its runs, findings and fixes, and nothing to post", async ({ page }) => {
  await open(page, {
    noRuns: true,
    reports: [
      { summary: "One thing.", findings: [{ title: "The count is read twice", severity: "blocking", line: 1 }] },
    ],
  })
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  const found = finding(page, /The count is read twice/)
  await expect(found).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole("button", { name: /^(Comment|Request changes|Approve)$/ })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Merge", exact: true })).toHaveCount(0)
  await dismiss(page, found, "Won't fix now")
  await expect(page.locator('[data-vxs-part="vr-finding"][data-dismissed]')).toContainText("Won't fix now")
})

for (const width of [760, 1520])
  for (const sidebar of width === 760 ? [383] : [228, 460])
    test(`the page and Close stay in reach at ${width} px with a sidebar of ${sidebar}`, async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem("vector.global.dat:shell.sidebar", JSON.stringify({ mode: "expanded", width: value }))
      }, sidebar)
      await openReview(page, {}, { width, height: 900 })
      await expect(page.getByRole("button", { name: "Close Vectorscope" })).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole("button", { name: "Sign out of GitHub" })).toBeInViewport({ ratio: 1 })
      const over = await page.evaluate(() => {
        const root = document.querySelector("[data-vxs-vectorscope]")!
        return [
          root,
          ...root.querySelectorAll(
            '[data-vxs-part="vs-body"], [data-vxs-part="vs-pane"], [data-vxs-part="vr-finding"]',
          ),
        ]
          .map((el) => el.scrollWidth - el.clientWidth)
          .filter((extra) => extra > 0)
      })
      expect(over).toEqual([])
      await page.getByRole("button", { name: "Close Vectorscope" }).click()
      await expect(screen(page)).toHaveCount(0)
    })

test("a fix that waits for the one before it is written where it was pressed, whatever is opened meanwhile", async ({
  page,
}) => {
  const worktree = inWorktree(page, "ses_recheck")
  await open(page, { review: true }, undefined, {
    ...worktree,
    change: (setup) => {
      worktree.change!(setup)
      // The second finding of the kept run gets a fix of its own, on a line of the same file.
      const kept = JSON.parse(setup.storage![RUNS_KEY]!, (_, value) => {
        if (value?.id === "f2") return { ...value, verified: true }
        if (!value?.outcome?.fixes?.f1 || !value.code?.f2) return value
        const f2 = { ...value.outcome.fixes.f1, line: 97, endLine: 97, before: [value.code.f2.lines[3]] }
        const fixes = { ...value.outcome.fixes, f2: { ...f2, after: ["  // the second fix"] } }
        return { ...value, outcome: { ...value.outcome, fixes } }
      })
      setup.storage![RUNS_KEY] = JSON.stringify(kept)
    },
  })
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(review(page)).toBeVisible()
  const first = gate()
  const written: string[] = []
  await page.route(/\/file\/write(?:\?|$)/, async (route) => {
    written.push(new URL(route.request().url()).searchParams.get("directory") ?? "")
    await first.until()
    return route.fulfill({ json: true, headers: { "access-control-allow-origin": "*" } })
  })
  await crash(page).getByRole("button", { name: "Apply fix" }).click()
  await first.asked
  await tone(page).getByRole("button", { name: "Apply fix" }).click()
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^Recheck keyboard focus/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/session\/ses_recheck/)
  first.open()
  await expect.poll(() => written).toHaveLength(2)
  expect(written).toEqual(["/Users/you/vector", "/Users/you/vector"])
})
