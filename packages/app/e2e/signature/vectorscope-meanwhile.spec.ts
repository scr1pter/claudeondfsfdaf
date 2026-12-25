// The page of one review when something else happens too (U28): the person switches runs, opens something else or closes
// the screen while a review is posted, a rule is saved or a fix is written; GitHub fails, or the pull request is over;
// and what the disk held is damaged or was too long to keep.
// Run: bunx playwright test e2e/signature/vectorscope-meanwhile.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { RUNS, RUNS_KEY } from "../tools/signature-scenarios/vectorscope"
import { HEAD, REVIEWED } from "../tools/signature-scenarios/vectorscope-review"
import {
  active,
  answer,
  calls,
  card,
  crash,
  dismiss,
  first,
  focused,
  gate,
  keep,
  list,
  open,
  openReview,
  release,
  RENDER,
  reopen,
  review,
  runs,
  screen,
  second,
  tone,
} from "./vectorscope-fixture"

const merge = (page: Page) => page.getByRole("region", { name: "Merge", exact: true })
const overview = (page: Page) =>
  list(page)
    .getByRole("button", { name: /^Overview/ })
    .click()
const sidebar = (page: Page) =>
  page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^Vectorscope/ })
const recheck = (page: Page) => list(page).getByRole("button", { name: /Recheck keyboard focus/ })
const post = (page: Page, name: string) => review(page).getByRole("button", { name, exact: true })
const kept = RUNS.map((run) => ({ ...run, ...REVIEWED[run.id] }))

test.describe("while a review is posted", () => {
  test("no other run opens on the page, and the keyboard goes on from the result", async ({ page }) => {
    await openReview(page)
    await answer(page, "pullRequests.review", { wait: true })
    await post(page, "Comment").press("Enter")
    await expect(screen(page).getByText("Posting review…")).toBeVisible()
    await expect(review(page).getByRole("button", { name: /^Run 2 of 2/ })).toBeDisabled()
    await release(page)
    await expect(review(page).getByText(/^Review posted/)).toBeVisible()
    await expect.poll(() => focused(page)).toBe("See it on GitHub")
    await expect(review(page).getByRole("button", { name: /^Run 2 of 2/ })).toBeEnabled()
  })

  // On a slow computer the page itself has taken the keyboard by then, because the button that was pressed is off.
  test("the keyboard goes on from the result also when the page took it meanwhile", async ({ page }) => {
    await openReview(page)
    await answer(page, "pullRequests.review", { wait: true })
    await post(page, "Comment").press("Enter")
    await expect(screen(page).getByText("Posting review…")).toBeVisible()
    await page.locator('[data-vxs-part="vs-pane"]').focus()
    await release(page)
    await expect(review(page).getByText(/^Review posted/)).toBeVisible()
    await expect.poll(() => focused(page)).toBe("See it on GitHub")
  })

  test("something else can be read, and it cannot be posted twice", async ({ page }) => {
    await openReview(page)
    await answer(page, "pullRequests.review", { wait: true })
    await post(page, "Comment").click()
    await list(page)
      .getByRole("button", { name: /Recheck keyboard focus/ })
      .click()
    await expect(page.getByRole("heading", { name: "Recheck keyboard focus across menu reads" })).toBeVisible()
    await list(page)
      .getByRole("button", { name: /Warn on review/ })
      .click()
    await expect(crash(page)).toBeVisible()
    await expect(post(page, "Comment")).toBeDisabled()
    await expect(screen(page).getByText("Posting review…")).toBeVisible()
    await release(page)
    await expect(review(page).getByText(/^Review posted/)).toBeVisible()
    expect(await calls(page, "review")).toHaveLength(1)
  })

  test("the screen can be closed: the review is marked as posted when it opens again", async ({ page }) => {
    await openReview(page)
    await answer(page, "pullRequests.review", { wait: true })
    await post(page, "Comment").click()
    await page.getByRole("button", { name: "Close Vectorscope" }).click()
    await expect(screen(page)).toHaveCount(0)
    await release(page)
    await sidebar(page).click()
    await list(page)
      .getByRole("button", { name: /Warn on review/ })
      .click()
    await expect(review(page).getByText(/^Review posted/)).toBeVisible()
    await expect(post(page, "Comment")).toHaveCount(0)
  })

  test("the keyboard that went on right after a dismissal is not called back to Undo", async ({ page }) => {
    await openReview(page)
    await crash(page).getByRole("button", { name: "Dismiss" }).click()
    await page.getByRole("menuitem", { name: "Not a bug" }).evaluate((item: HTMLElement) => {
      // The menu's own way to choose with the keyboard, and the next step before the page has drawn once.
      item.focus()
      item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
      document.querySelector<HTMLElement>('[data-vxs-part="vr-comment"]')!.focus()
    })
    await expect(active(page)).toHaveCount(3)
    await page.waitForTimeout(300)
    await expect(post(page, "Comment")).toBeFocused()
  })

  test("GitHub can refuse it: on the page, and when something else is open", async ({ page }) => {
    await openReview(page)
    // The keyboard stays with the kind of review that was chosen: Enter again must not post another kind.
    for (const kind of ["Request changes", "Approve", "Comment"]) {
      await answer(page, "pullRequests.review", { wait: true, error: `GitHub refused to ${kind}` })
      if (kind === "Approve") await dismiss(page, crash(page), "Not a bug")
      // Approve is off until the finding is out of the way, which reads the same as a review on its way.
      await expect(post(page, kind)).toBeEnabled()
      await post(page, kind).press("Enter")
      await expect(post(page, kind)).toBeDisabled()
      await release(page)
      await expect(screen(page).getByRole("alert")).toContainText(`GitHub refused to ${kind}`)
      await expect(post(page, kind)).toBeFocused()
    }

    await answer(page, "pullRequests.review", { wait: true, error: "GitHub refused it" })
    await post(page, "Comment").click()
    await list(page)
      .getByRole("button", { name: /Recheck keyboard focus/ })
      .click()
    await release(page)
    await expect(page.getByText("The review of PR #2184 was not posted")).toBeVisible()
  })

  test("one that cannot be put together says so, and can be tried again", async ({ page }) => {
    const [newest, ...others] = kept
    const { selection } = newest!.outcome!
    // Written by another version: a rule that is not a sentence.
    const inline = selection.inline.map((item) => ({ ...item, rule: 7 }))
    await keep(page, [{ ...newest, outcome: { ...newest!.outcome, selection: { ...selection, inline } } }, ...others])
    await openReview(page)
    await post(page, "Comment").press("Enter")
    await expect(page.getByText("The review of PR #2184 was not posted")).toBeVisible()
    await expect(post(page, "Comment")).toBeFocused()
    expect(await calls(page, "review")).toEqual([])
  })
})

test("a rule that is still being saved is taken out again by Undo after another run was opened", async ({ page }) => {
  await openReview(page)
  await answer(page, "repoRules.save", { wait: true })
  await dismiss(page, tone(page), "Don't flag this again")
  const gone = page.locator('[data-vxs-part="vr-finding"][data-dismissed]').filter({ hasText: "Stale evidence prints" })
  await expect(gone).toContainText("Saving to .vector/RULES.md…")
  await review(page)
    .getByRole("button", { name: /^Run 2 of 2/ })
    .click()
  await page.getByRole("menuitemradio", { name: /Run 1 · 9f8e7d6/ }).click()
  // Two seconds is what the page waits for the rule before it moves on without it.
  await expect(review(page).getByText(/^This is an earlier run/)).toBeVisible()
  await review(page).getByRole("button", { name: "Show the latest run" }).press("Enter")
  await expect.poll(() => focused(page)).toMatch(/^Run 2 of 2/)
  await expect(gone).toContainText("Saving to .vector/RULES.md…")
  await release(page)
  await expect(gone).toContainText("Don't flag this again · saved to .vector/RULES.md")
  await gone.getByRole("button", { name: "Undo" }).click()
  await expect.poll(() => calls(page, "rules.remove")).toEqual(["rule-1"])

  // After a restart nothing here can take the rule out of the file, so the line says where it is.
  await answer(page, "repoRules.save", {})
  await dismiss(page, tone(page), "Don't flag this again")
  await expect(gone).toContainText("Don't flag this again · saved")
  await reopen(page)
  await expect(gone).toContainText("To see it again, take its rule out of that file.")
  await expect(gone.getByRole("button", { name: "Undo" })).toHaveCount(0)
})

test("a page that had to wait for a rule does not open over a later one", async ({ page }) => {
  const reviewer = gate()
  await openReview(page, { reports: [first], until: reviewer.until })
  await answer(page, "repoRules.save", { wait: true })
  await dismiss(page, tone(page), "Don't flag this again")
  await recheck(page).click()
  await overview(page)
  await expect(card(page)).toBeVisible()
  await page.clock.runFor(5_000)
  await expect(card(page)).toBeVisible()
  expect(await calls(page, "view")).toHaveLength(1)

  // A review that was asked for starts all the same: it runs wherever the person goes.
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await dismiss(page, crash(page), "Don't flag this again")
  await review(page).getByRole("button", { name: "Review again" }).click()
  await overview(page)
  await page.clock.runFor(5_000)
  await reviewer.asked
  await expect(card(page)).toBeVisible()
})

test("a pull request that was on its way when the screen closed opens with the screen", async ({ page }) => {
  await open(page, { review: true })
  await answer(page, "pullRequests.view", { wait: true })
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await page.getByRole("button", { name: "Close Vectorscope" }).click()
  await expect(screen(page)).toHaveCount(0)
  await sidebar(page).click()
  await expect(screen(page)).toBeVisible()
  await expect.poll(() => calls(page, "view")).toHaveLength(2)
  await release(page)
  await expect(page.getByRole("heading", { name: "Warn on review model evidence" })).toBeVisible()
  await expect(crash(page)).toBeVisible()
  await expect(screen(page).getByText(/^Vector couldn't load this pull request/)).toHaveCount(0)
})

test("one that was on its way does not open in the repository the screen opens on next", async ({ page }) => {
  await open(page, { review: true })
  await answer(page, "pullRequests.view", { wait: true })
  await runs(page).first().click()
  await expect.poll(() => calls(page, "view")).toHaveLength(1)
  await page.locator('[data-component="vxs-tree-project"]').filter({ hasText: "vectordev.ai" }).click()
  await page.getByText("Show 2 sessions").click()
  await page.getByText("Fix the pricing table").click()
  await expect(screen(page)).toHaveCount(0)
  await sidebar(page).click()
  await expect(
    screen(page)
      .getByText(/^vectordev\.ai · /)
      .first(),
  ).toBeVisible()
  await release(page)
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible()
  await expect(crash(page)).toHaveCount(0)
  expect(await calls(page, "view")).toHaveLength(1)
})

test("a fix that is still being written is applied when its run comes back", async ({ page }) => {
  await openReview(page)
  const writing = gate()
  await page.route(/\/file\/write(?:\?|$)/, async (route) => {
    await writing.until()
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "true",
      headers: { "access-control-allow-origin": "*" },
    })
  })
  await crash(page).getByRole("button", { name: "Apply fix" }).click()
  await writing.asked
  await expect(crash(page).getByRole("button", { name: "Applying…" })).toBeVisible()
  await list(page)
    .getByRole("button", { name: /Recheck keyboard focus/ })
    .click()
  await expect(page.getByRole("heading", { name: "Recheck keyboard focus across menu reads" })).toBeVisible()
  writing.open()
  await list(page)
    .getByRole("button", { name: /Warn on review/ })
    .click()
  await expect(crash(page).getByRole("button", { name: "Fix applied" })).toBeVisible()
})

test.describe("a pull request that is over", () => {
  test("shows how it was merged here, and offers no second merge", async ({ page }) => {
    await openReview(page)
    await merge(page).getByRole("button", { name: "Merge…" }).press("Enter")
    // Escape answers the question with no, and the keyboard is back on the button that asked it.
    await expect(merge(page).getByRole("button", { name: "Cancel" })).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(merge(page).getByRole("button", { name: "Merge…" })).toBeFocused()

    await merge(page).getByRole("button", { name: "Merge…" }).click()
    // A second press counts only after a moment.
    await page.waitForTimeout(450)
    await merge(page).getByRole("button", { name: "Confirm squash merge" }).click()
    // GitHub still calls it open for a moment.
    await expect(merge(page).getByText("Merged into main as one squashed commit")).toBeVisible()
    await expect(merge(page).getByRole("button")).toHaveCount(0)
    await expect(merge(page).getByRole("link", { name: "See it on GitHub" })).toBeVisible()
    await expect(page.locator('[data-vxs-part="vr-pill"]')).toHaveText("Merged")
    await expect(crash(page)).toBeVisible()
    await expect(review(page).getByText("This pull request is merged, so there is nothing left to post.")).toBeVisible()
    await expect(post(page, "Comment")).toHaveCount(0)
    expect(await calls(page, "merge")).toHaveLength(1)
  })

  test("a merge that GitHub refuses leaves the question answered and the keyboard on it", async ({ page }) => {
    await openReview(page)
    await answer(page, "pullRequests.merge", { error: "The head moved" })
    await merge(page).getByRole("button", { name: "Merge…" }).click()
    await page.waitForTimeout(450)
    await merge(page).getByRole("button", { name: "Confirm squash merge" }).press("Enter")
    await expect(screen(page).getByRole("alert")).toContainText("The head moved")
    await expect(merge(page).getByRole("button", { name: "Merge…" })).toBeFocused()
    await expect(page.locator('[data-vxs-part="vr-pill"]')).toHaveText("Open")
  })

  for (const [state, pill, line] of [
    ["MERGED", "Merged", "Merged into main"],
    ["CLOSED", "Closed", "Closed without merging"],
  ] as const)
    test(`${pill.toLowerCase()} on GitHub, opened from its run`, async ({ page }) => {
      await open(page, { review: true })
      await answer(page, "pullRequests.view", { value: { state } })
      await runs(page).first().click()
      await expect(crash(page)).toBeVisible()
      await expect(page.locator('[data-vxs-part="vr-pill"]')).toHaveText(pill)
      await expect(merge(page).getByText(line, { exact: true })).toBeVisible()
      await expect(merge(page).getByRole("button")).toHaveCount(0)
      await expect(post(page, "Approve")).toHaveCount(0)
    })
})

test("commits pushed since the review are named before anything is posted", async ({ page }) => {
  await open(page, { review: true })
  await answer(page, "pullRequests.view", { value: { headRefOid: "77aa88bb".repeat(5) } })
  await runs(page).first().click()
  await expect(
    review(page).getByText(
      `This run reviewed ${HEAD.slice(0, 7)}. The pull request is at 77aa88b now: review again before you post.`,
    ),
  ).toBeVisible()
  await expect(crash(page)).toContainText("Evidence may be stale")
})

test("a review is read from this computer while GitHub cannot be reached", async ({ page }) => {
  await open(page, { review: true })
  await answer(page, "pullRequests.view", { error: "getaddrinfo ENOTFOUND api.github.com" })
  await runs(page).first().click()
  await expect(page.getByRole("heading", { name: "Pull request #2184" })).toBeVisible()
  await expect(screen(page).getByRole("alert")).toBeVisible()
  await expect(crash(page)).toBeVisible()
  for (const name of ["Dismiss", "Undo", "Comment", "Approve", "Apply fix", "Ask the agent", "Review again", "Merge…"])
    await expect(page.locator('[data-vxs-part="vr-page"]').getByRole("button", { name, exact: true })).toHaveCount(0)
  await review(page)
    .getByRole("button", { name: /^Run 2 of 2/ })
    .click()
  await page.getByRole("menuitemradio", { name: /Run 1 · 9f8e7d6/ }).click()
  await expect(
    review(page).getByText("This is an earlier run. Its findings are as they were at 9f8e7d6."),
  ).toBeVisible()
  // And once GitHub answers, the pull request is back.
  await answer(page, "pullRequests.view", {})
  await screen(page).getByRole("button", { name: "Try again" }).click()
  await expect(page.getByRole("heading", { name: "Warn on review model evidence" })).toBeVisible()
  await expect(post(page, "Comment")).toBeVisible()
})

test("a run without a review names itself, with GitHub and without", async ({ page }) => {
  const failed = {
    ...RUNS[0]!,
    id: "failed",
    verdict: "not-reviewed" as const,
    note: "The model did not answer",
  }
  await keep(page, [failed, ...kept])
  await open(page, { review: true })
  const why = "The run you opened did not finish: The model did not answer This is the newest run with a review."
  await answer(page, "pullRequests.view", { error: "getaddrinfo ENOTFOUND api.github.com" })
  await runs(page).first().click()
  await expect(crash(page)).toBeVisible()
  await expect(review(page).getByText(why)).toBeVisible()
  await overview(page)
  await answer(page, "pullRequests.view", {})
  await runs(page).first().click()
  await expect(page.getByRole("heading", { name: "Warn on review model evidence" })).toBeVisible()
  await expect(review(page).getByText(why)).toBeVisible()
})

test("the changes are reviewed from their newest run, also when an older one was open", async ({ page }) => {
  await open(page, {
    reports: [first, second, { summary: "Nothing new.", findings: [second.findings[1]!] }],
    noRuns: true,
  })
  const again = async (title: string) => {
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  }
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await again("The count is read twice")
  await review(page).getByRole("button", { name: "Review again" }).click()
  await again("The added constant is unused")
  await review(page)
    .getByRole("button", { name: /^Run 2 of 2/ })
    .click()
  await page
    .getByRole("menuitemradio", { name: /^Findings|Run 1/ })
    .last()
    .click()
  await again("The count is read twice")
  await overview(page)
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(review(page).getByRole("button", { name: /^Run 3 of 3/ })).toBeVisible({ timeout: 20_000 })
  // Against the second run, which no longer had "The count is read twice".
  await expect(review(page).getByText("1 fixed", { exact: true })).toBeVisible()
  await expect(review(page).getByText("0 new", { exact: true })).toBeVisible()
  await expect(page.getByText("The count is read twice", { exact: true })).toHaveCount(0)
})

test("Stop says that it was heard, and the keyboard follows a review from its question to its end", async ({
  page,
}) => {
  const reviewer = gate()
  await open(page, { files: 64, reports: [first], until: reviewer.until, noRuns: true })
  await card(page).getByRole("button", { name: "Review my changes" }).press("Enter")
  await card(page).getByRole("button", { name: "Start review" }).press("Enter")
  const stop = card(page).getByRole("button", { name: "Stop review" })
  await expect(stop).toBeFocused()
  await reviewer.asked
  await stop.press("Enter")
  await expect(stop).toHaveAttribute("aria-disabled", "true")
  await expect(review(page).getByText(/^Review incomplete for your uncommitted changes/)).toBeVisible({
    timeout: 20_000,
  })
  expect(await focused(page)).not.toBe("nowhere")

  // The same question on the review's own page.
  await review(page).getByRole("button", { name: "Review again" }).press("Enter")
  await review(page).getByRole("button", { name: "Start review" }).press("Enter")
  await expect(review(page).getByRole("button", { name: "Stop review" })).toBeFocused()
})

test("Show all findings puts the keyboard on the filters it cleared", async ({ page }) => {
  await openReview(page)
  await review(page).getByRole("button", { name: "Nits 2" }).click()
  await review(page)
    .getByRole("button", { name: /^Checked/ })
    .click()
  await review(page).getByRole("button", { name: "Show all findings" }).press("Enter")
  await expect(active(page)).toHaveCount(4)
  await expect.poll(() => focused(page)).toMatch(/^All/)
})

test("a dismissed finding that the evidence filter hides leaves the keyboard on that filter", async ({ page }) => {
  await openReview(page)
  await review(page)
    .getByRole("button", { name: /^Checked/ })
    .click()
  await crash(page).getByRole("button", { name: "Dismiss" }).press("Enter")
  await page.getByRole("menuitem", { name: "Not a bug" }).press("Enter")
  await expect(crash(page)).toHaveCount(0)
  await expect.poll(() => focused(page)).toMatch(/^Checked/)
})

test("a dismissed finding leaves the keyboard on the filter also when the page took it first", async ({ page }) => {
  await openReview(page)
  await review(page)
    .getByRole("button", { name: /^Checked/ })
    .click()
  await crash(page).getByRole("button", { name: "Dismiss" }).press("Enter")
  // As on a slow computer: the page has the keyboard before the frame in which the filter would get it.
  await crash(page).evaluate((card) => {
    const pane = card.closest<HTMLElement>('[data-vxs-part="vs-pane"]')!
    new MutationObserver((_, watch) => {
      if (card.isConnected) return
      watch.disconnect()
      pane.focus({ preventScroll: true })
    }).observe(pane, { childList: true, subtree: true })
  })
  await page.getByRole("menuitem", { name: "Not a bug" }).press("Enter")
  await expect(crash(page)).toHaveCount(0)
  await expect.poll(() => focused(page)).toMatch(/^Checked/)
})

test("a review too long to keep is whole until the window closes, and says so afterwards", async ({ page }) => {
  const body = "This sentence is here to make the review too long to keep on this computer. ".repeat(30)
  await open(page, {
    noRuns: true,
    reports: [
      {
        summary: "Long.",
        findings: [
          ...first.findings,
          ...Array.from({ length: 40 }, (_, index) => ({
            title: `Something else, number ${index}`,
            severity: "concern" as const,
            line: 2,
            body,
          })),
        ],
      },
    ],
  })
  // Long lines, so the code around its findings is too long to keep as well.
  await page.route(/\/file\/content/, (route) =>
    new URL(route.request().url()).searchParams.get("path")?.endsWith("review.format.ts")
      ? route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({
            type: "text",
            content: Array.from({ length: 24 }, (_, line) => `const line${line} = "${"x".repeat(180)}"`).join("\n"),
          }),
        })
      : route.fallback(),
  )
  await card(page).getByRole("button", { name: "Review my changes" }).click()
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  await expect(review(page).getByText("This run sent the diff to")).toBeVisible()
  await expect(review(page).getByText("This run sent nothing to a model")).toHaveCount(0)
  await overview(page)
  await runs(page).first().click()
  await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible()
  await page.reload()
  await expect(runs(page)).toHaveCount(1)
  await runs(page).first().click()
  await expect(screen(page).getByText("The run you opened was too long to keep.")).toBeVisible()
})

test("runs that another version wrote differently do not take the screen down", async ({ page }) => {
  const [newest, ...others] = kept
  const { banners: _, ...outcome } = newest!.outcome!
  await keep(page, [
    { ...newest, outcome },
    { ...newest, id: "head-is-a-number", pr: { number: 2184, head: 7 } },
    { id: "nothing" },
    ...others,
  ])
  await open(page, { review: true })
  // The one without its notes keeps its line; the two that name nothing readable are left out.
  await expect(runs(page)).toHaveCount(6)
  await runs(page).first().click()
  await expect(review(page).getByText("Vector can't read the run you opened.")).toBeVisible()
  await expect(review(page).getByText(/^One concern: stale evidence is still labelled/)).toBeVisible()
})

test("a kept run says that its files were rebuilt from the diff", async ({ page }) => {
  const label = "Your checkout is on `focus-recheck`, not on this pull request."
  await keep(
    page,
    kept.map((run) =>
      run.id === "run-1"
        ? { ...run, outcome: { ...run.outcome!, label, checkout: { ...run.outcome!.checkout, mode: "rebuilt" } } }
        : run,
    ),
  )
  await openReview(page)
  await expect(review(page).getByText(/not on this pull request\. For the most accurate review/)).toBeVisible()
  // The checkout is not what was reviewed, so nothing goes to it.
  await expect(crash(page).getByRole("button", { name: "Apply fix" })).toHaveCount(0)
  await expect(crash(page).getByRole("button", { name: "Ask the agent" })).toHaveCount(0)
  await expect(crash(page).getByRole("button", { name: `${RENDER}:88` })).toBeVisible()
})

test("changes that cannot be read are not called none", async ({ page }) => {
  await open(page, { noRuns: true })
  await page.route(/\/vcs\/status(?:\?|$)/, (route) =>
    route.fulfill({ status: 500, body: "{}", headers: { "access-control-allow-origin": "*" } }),
  )
  await card(page).getByRole("button", { name: "Check again" }).click()
  await expect(card(page).getByText("Vector couldn't read this repository's changes")).toBeVisible()
  await expect(card(page).getByText("No uncommitted changes")).toHaveCount(0)
})

for (const [holdback, words] of [
  ["off", "are kept with the run"],
  ["secrets", "are not kept where the repository holds secrets back"],
] as const)
  test(`the lines around a finding ${words}`, async ({ page }) => {
    await open(page, { reports: [first], noRuns: true })
    await page.route(/\/file\/content/, (route) => {
      const path = new URL(route.request().url()).searchParams.get("path") ?? ""
      const content = path.endsWith("review.json")
        ? JSON.stringify({ holdback })
        : path.endsWith("review.format.ts")
          ? "const kept = 2\nconst added = 3\nexport { kept }\n"
          : undefined
      if (content === undefined) return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ type: "text", content }),
      })
    })
    await page.reload()
    await card(page).getByRole("button", { name: "Review my changes" }).click({ timeout: 30_000 })
    await expect(page.getByText("The count is read twice", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
    const lines = () =>
      page.evaluate((key) => {
        const [run] = JSON.parse(localStorage.getItem(key) ?? '{"list":[]}').list
        return run && Object.keys(run.code ?? {}).length
      }, RUNS_KEY)
    if (holdback === "off") await expect.poll(lines).toBe(2)
    await page.clock.runFor(2_000)
    expect(await lines()).toBe(holdback === "off" ? 2 : 0)
  })
