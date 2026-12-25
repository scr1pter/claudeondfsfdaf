import { writeFile } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { expect, lastUserText, newSession, openProject, test } from "../helpers"
import { installDesktopBridge, type BridgeCall, type FakePullRequest } from "./desktop-bridge"
import {
  CHANGED,
  git,
  openVectorscope,
  reasons,
  reviewerHits,
  reviewerReply,
  reviewProject,
  reviewSays,
  trustWhenAsked,
  type Finding,
} from "./support"

// The pull requests panel (feature 43). Its GitHub side is the desktop app's main process (packages/desktop
// github-api.ts and github-pr.ts), which always talks to api.github.com: no base URL can point it at a loopback GitHub,
// so the acceptance run cannot drive it. The web build has no window.api and says so; the other tests give the page a
// fake desktop bridge (desktop-bridge.ts) that answers as a signed-in `gh` would and records every call the panel
// makes. The panel, its review (hidden engine sessions and the scripted model) and the git checkout are real.

const SIGNED_IN = {
  authenticated: true,
  configured: true,
  login: "octo-tester",
  source: "gh" as const,
  detail: "Signed in with the GitHub CLI.",
}

const OFF_BY_ONE: Finding = {
  path: "src/list.ts",
  line: 3,
  severity: "concern",
  category: "bug",
  title: "Off by one in last()",
  body: "items[index] reads one past the end, so last() returns undefined for every array.",
  confidence: 0.9,
  suggestion: "  return items[index - 1]",
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()

/**
 * A repository whose main has src/list.ts, with two pushed branches: fix-last (the owner's pull request #12, checked
 * out) and add-format (someone else's #7). Their diffs are git's own, as `gh pr diff` gives them.
 */
async function prProject(name: string) {
  const project = await reviewProject(name)
  const base = git(project, "rev-parse", "main")
  git(project, "checkout", "-qb", "add-format")
  await writeFile(path.join(project, "src/format.ts"), FORMAT)
  git(project, "add", ".")
  git(project, "commit", "-qm", "Add a formatter")
  const formatHead = git(project, "rev-parse", "HEAD")
  const formatDiff = git(project, "diff", "main", "add-format") + "\n"
  git(project, "checkout", "-q", "main")
  git(project, "checkout", "-qb", "fix-last")
  await writeFile(path.join(project, "src/list.ts"), CHANGED)
  git(project, "commit", "-qam", "Read the last item through an index")
  const head = git(project, "rev-parse", "HEAD")
  const diff = git(project, "diff", "main", "fix-last") + "\n"
  const mine: FakePullRequest = {
    number: 12,
    title: "Fix last() for empty arrays",
    author: "octo-tester",
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    headRefName: "fix-last",
    additions: 2,
    deletions: 1,
    changedFiles: 1,
    url: "https://github.com/acme/widgets/pull/12",
    updatedAt: hoursAgo(2),
    reviewDecision: "REVIEW_REQUIRED",
    body: "Reads the last item through an index.",
    files: [{ path: "src/list.ts", additions: 2, deletions: 1 }],
    comments: [{ author: "teammate", body: "Can you add a test for an empty array?", createdAt: hoursAgo(1) }],
    headRefOid: head,
    baseRefOid: base,
    isCrossRepository: false,
  }
  const theirs: FakePullRequest = {
    number: 7,
    title: "Add a number formatter",
    author: "someone-else",
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    headRefName: "add-format",
    additions: 3,
    deletions: 0,
    changedFiles: 1,
    url: "https://github.com/acme/widgets/pull/7",
    updatedAt: hoursAgo(26),
    body: "",
    files: [{ path: "src/format.ts", additions: 3, deletions: 0 }],
    comments: [],
    headRefOid: formatHead,
    baseRefOid: base,
    isCrossRepository: false,
  }
  return { project, head, mine, theirs, diffs: { 12: diff, 7: formatDiff } }
}

const FORMAT = "export function format(value: number) {\n  return value.toFixed(2)\n}\n"

async function openSignedIn(page: Page, input: Awaited<ReturnType<typeof prProject>>) {
  const bridge = await installDesktopBridge(page, {
    status: SIGNED_IN,
    prs: [input.mine, input.theirs],
    diffs: input.diffs,
  })
  await trustWhenAsked(page)
  await openProject(page, input.project)
  // The sidebar, and Vectorscope in it, shows inside a conversation.
  await newSession(page)
  await bridge.enable()
  const panel = await openVectorscope(page)
  await expect(panel.getByText(`${await repositoryName(page, input.project)} · 2 open pull requests`)).toBeVisible()
  // The new design's page names the account in more places than its header.
  const account = (await signature(page)) ? panel.locator('[data-vxs-part="vs-account"]') : panel
  await expect(account.getByText("@octo-tester")).toBeVisible()
  return { panel, bridge }
}

/** What Vectorscope calls the repository: today by its name on GitHub, the new design by its folder. */
const repositoryName = async (page: Page, project: string) =>
  (await signature(page)) ? path.basename(project) : "acme/widgets"

/** The column with the open pull requests. */
const pulls = (panel: Locator) =>
  panel.locator("aside").or(panel.getByRole("region", { name: "Changes, pull requests and checks", exact: true }))

/** Where a review is posted from. */
const posting = (review: Locator) => review.locator("footer").or(review.locator('[data-vxs-part="vr-post"]'))

const calls = (all: BridgeCall[], method: string) => all.filter((call) => call.method === method)

test("the web build has no GitHub side and says it is in the desktop app", async ({ page }) => {
  await openProject(page)
  await newSession(page)
  const panel = await openVectorscope(page)
  await expect(panel.getByRole("alert")).toHaveText("Pull requests are available in the Vector desktop app.")
  await expect(panel.getByRole("button", { name: "New pull request" })).toHaveCount(0)
  // The new design's column keeps its search field, as its board draws it signed out.
  if (!(await signature(page)))
    await expect(panel.getByRole("searchbox", { name: "Filter pull requests" })).toHaveCount(0)
  await panel.getByRole("button", { name: "Close Vectorscope" }).click()
  await expect(panel).toBeHidden()
})

test("signed in: the list and its filter, a pull request's details, Review with Vector, and a posted comment", async ({
  page,
  model,
}) => {
  const input = await prProject("pr-review")
  const { panel, bridge } = await openSignedIn(page, input)

  // The open pull requests, newest first, and the filter over title, number, author and branch.
  const list = pulls(panel)
  const mine = list.getByRole("button", { name: /Fix last\(\) for empty arrays/ })
  const theirs = list.getByRole("button", { name: /Add a number formatter/ })
  await expect(mine).toContainText("#12")
  await expect(mine).toContainText("Review required")
  await expect(theirs).toContainText("someone-else")
  const filter = panel.getByRole("searchbox", { name: "Filter pull requests" })
  await filter.fill("add-format")
  await expect(theirs).toBeVisible()
  await expect(mine).toHaveCount(0)
  await filter.fill("no such pull request")
  await expect(list.getByText("No pull requests match.")).toBeVisible()
  await filter.fill("#12")
  await expect(mine).toBeVisible()
  await expect(theirs).toHaveCount(0)
  await filter.fill("")

  // Opening one shows what the desktop bridge's `gh pr view` gave.
  await mine.click()
  await expect(panel.getByRole("heading", { name: "Fix last() for empty arrays", level: 2 })).toBeVisible()
  await expect(panel.getByText("wants to merge into")).toBeVisible()
  await expect(panel.getByText("Reads the last item through an index.")).toBeVisible()
  await expect(panel.getByText("Can you add a test for an empty array?")).toBeVisible()
  await expect(
    panel.getByRole("link", { name: "Open #12 on GitHub" }).or(panel.getByTitle("Opens #12 on GitHub")),
  ).toHaveAttribute("href", input.mine.url)

  // Review with Vector reads the newest head and its diff, and reviews the checkout in place: it is that commit.
  await model.queue(
    reviewerReply({ summary: "last() reads one past the end.", files: ["src/list.ts"], findings: [OFF_BY_ONE] }),
  )
  const review = panel.getByRole("region", { name: "AI review" })
  await review.getByRole("button", { name: "Review with Vector" }).click()
  await expect(review.getByText(`Reviewed ${input.head.slice(0, 7)} · `, { exact: false })).toBeVisible()
  await reviewSays(review, "Reviewing your checkout")
  const finding = review.getByRole("article").filter({ hasText: "Off by one in last()" })
  await expect(finding).toContainText("src/list.ts:3")
  await expect(finding.getByText("Suggested change")).toBeVisible()
  // A pull request's finding is not applied or handed to the agent until a double-check confirmed it.
  await expect(finding.getByRole("button", { name: "Apply fix" })).toHaveCount(0)
  // The new design shows that there is such a button, and on it why this finding cannot go.
  const ask = finding.getByRole("button", { name: "Ask the agent" })
  if (await signature(page)) {
    await expect(ask).toBeDisabled()
    await expect(ask).toHaveAttribute("title", "Only a double-checked finding goes to the agent in your checkout.")
  }
  if (!(await signature(page))) await expect(ask).toHaveCount(0)
  const hits = await reviewerHits(model)
  expect(hits).toHaveLength(1)
  expect(lastUserText(hits[0].body)).toContain("Fix last() for empty arrays")
  expect(lastUserText(hits[0].body)).toContain("return items[index]")
  const before = await bridge.calls()
  expect(calls(before, "list")[0]?.args).toEqual([input.project, { state: "open", limit: 100 }])
  expect(calls(before, "view").map((call) => call.args)).toEqual([
    [input.project, 12],
    [input.project, 12],
  ])
  expect(calls(before, "diff").map((call) => call.args)).toEqual([[input.project, 12, input.head]])

  // Nothing is posted until a button says so; Comment posts the finding on its line as the signed-in account.
  expect(calls(before, "review")).toEqual([])
  const footer = posting(review)
  await expect(footer.getByText("Posting as @octo-tester")).toBeVisible()
  await expect(footer.getByRole("button", { name: "Approve" })).toBeEnabled()
  await footer.getByRole("button", { name: "Comment" }).click()
  await expect(footer.getByText("Review posted")).toBeVisible()
  await expect(footer.getByText("with 1 comment on the lines they're about")).toBeVisible()
  const posted = calls(await bridge.calls(), "review")
  expect(posted).toHaveLength(1)
  const body = posted[0].args[0] as {
    cwd: string
    number: number
    head: string
    event: string
    untrusted: boolean
    body: string
    comments: { path: string; line: number; side: string; body: string }[]
  }
  expect(body).toMatchObject({ cwd: input.project, number: 12, head: input.head, event: "comment", untrusted: false })
  expect(body.comments).toHaveLength(1)
  expect(body.comments[0]).toMatchObject({ path: "src/list.ts", line: 3, side: "RIGHT" })
  expect(body.comments[0].body).toContain("Off by one in last()")
})

test("Request changes on someone else's pull request leaves a dismissed finding out", async ({ page, model }) => {
  const input = await prProject("pr-request-changes")
  // The checkout stays on fix-last, so #7's files are rebuilt from its diff.
  const { panel, bridge } = await openSignedIn(page, input)
  await pulls(panel).getByRole("button", { name: /Add a number formatter/ }).click()
  await expect(panel.getByRole("heading", { name: "Add a number formatter", level: 2 })).toBeVisible()
  await model.queue(
    reviewerReply({
      summary: "Two problems in the formatter.",
      files: ["src/format.ts"],
      findings: [
        {
          path: "src/format.ts",
          line: 2,
          severity: "concern",
          category: "bug",
          title: "toFixed throws for NaN digits",
          body: "A caller passing a bad digits count gets a RangeError.",
          confidence: 0.85,
        },
        {
          path: "src/format.ts",
          line: 1,
          severity: "concern",
          category: "reliability",
          title: "No check that value is finite",
          body: "Infinity formats as the string Infinity.",
          confidence: 0.85,
        },
      ],
    }),
  )
  const review = panel.getByRole("region", { name: "AI review" })
  await review.getByRole("button", { name: "Review with Vector" }).click()
  await expect(review.getByText("Two problems in the formatter.")).toBeVisible()
  // The label's backticks render as code, so the branch reads without them.
  await expect(review.getByText(/^Your checkout is on fix-last, not this pull request\./)).toBeVisible()
  expect(lastUserText((await reviewerHits(model))[0].body)).toContain("Add a number formatter")

  const dropped = review.getByRole("article").filter({ hasText: "No check that value is finite" })
  await dropped.getByRole("button", { name: "Dismiss", exact: true }).click()
  const menu = reasons(page)
  await expect(menu.getByText("Dismiss with a reason. It is left out of what you post.")).toBeVisible()
  await menu.getByRole("menuitem", { name: "Won't fix in this pull request" }).click()
  await expect(dropped).toContainText("Won't fix in this pull request")

  const footer = posting(review)
  await footer.getByRole("button", { name: "Request changes" }).click()
  await expect(footer.getByText("Review posted")).toBeVisible()
  const posted = calls(await bridge.calls(), "review")
  expect(posted).toHaveLength(1)
  const body = posted[0].args[0] as { event: string; number: number; untrusted: boolean; body: string; comments: { body: string }[] }
  expect(body).toMatchObject({ event: "request-changes", number: 7, untrusted: true })
  const sent = [body.body, ...body.comments.map((comment) => comment.body)].join("\n")
  expect(sent).toContain("toFixed throws for NaN digits")
  expect(sent).not.toContain("No check that value is finite")
})

test("merge asks to confirm with the chosen strategy, and New pull request creates one", async ({ page }) => {
  const input = await prProject("pr-merge")
  const { panel, bridge } = await openSignedIn(page, input)
  await pulls(panel)
    .getByRole("button", { name: /Fix last\(\) for empty arrays/ })
    .click()

  const design = await signature(page)
  const strategy = design
    ? panel.getByRole("group", { name: "Merge", exact: true })
    : panel.getByRole("radiogroup", { name: "Merge strategy" })
  const way = (name: string) => strategy.getByRole(design ? "button" : "radio", { name })
  const chosen = design ? "aria-pressed" : "aria-checked"
  await expect(way("Squash")).toHaveAttribute(chosen, "true")
  await way("Rebase").click()
  await expect(way("Rebase")).toHaveAttribute(chosen, "true")
  await panel.getByRole("button", { name: "Merge…" }).click()
  await panel.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(panel.getByRole("button", { name: "Merge…" })).toBeVisible()
  expect(calls(await bridge.calls(), "merge")).toEqual([])
  await panel.getByRole("button", { name: "Merge…" }).click()
  // In its first 0.4 seconds the new design takes a press for the second half of the one before.
  if (design) await page.waitForTimeout(450)
  await panel.getByRole("button", { name: "Confirm rebase merge" }).click()
  // Today's panel goes back to the list; the new design stays on the page, which says how it was merged.
  await expect(panel.getByText(design ? "Rebased onto main and merged" : "Select a pull request")).toBeVisible()
  await expect(panel.getByText(`${await repositoryName(page, input.project)} · 1 open pull request`)).toBeVisible()
  await expect(pulls(panel).getByRole("button", { name: /Fix last\(\) for empty arrays/ })).toHaveCount(0)
  expect(calls(await bridge.calls(), "merge").map((call) => call.args[0])).toEqual([
    { cwd: input.project, number: 12, strategy: "rebase", head: input.head },
  ])

  await panel.getByRole("button", { name: "New pull request" }).click()
  const form = panel.locator("#pull-request-create-form, #vectorscope-create-form")
  await expect(form.getByRole("heading", { name: "New pull request" })).toBeVisible()
  // Over a pull request's page the new design's button is lit, and asks for the title instead.
  if (design) {
    await form.getByRole("button", { name: "Create on GitHub" }).click()
    await expect(form.getByLabel("Title")).toBeFocused()
    expect(calls(await bridge.calls(), "create")).toEqual([])
  }
  if (!design) await expect(form.getByRole("button", { name: "Create on GitHub" })).toBeDisabled()
  await form.getByLabel("Title").fill("Add a changelog")
  if (design) {
    await form.getByRole("button", { name: /^Base branch: / }).click()
    await page.getByRole("searchbox", { name: "Find or type a branch" }).fill("main")
    await page.keyboard.press("Enter")
    await expect(form.getByRole("button", { name: "Base branch: main", exact: true })).toBeVisible()
  }
  if (!design) await form.getByLabel("Base branch (optional)").fill("main")
  await form.getByLabel("Description").fill("Notes for 1.0.")
  await form.getByLabel("Create as draft").check()
  await form.getByRole("button", { name: "Create on GitHub" }).click()
  await expect(panel.getByText("Pull request created.")).toBeVisible()
  await expect(panel.getByRole("link", { name: "Open on GitHub ↗" })).toHaveAttribute(
    "href",
    "https://github.com/acme/widgets/pull/13",
  )
  await expect(pulls(panel).getByRole("button", { name: /Add a changelog/ })).toContainText("Draft")
  expect(calls(await bridge.calls(), "create").map((call) => call.args[0])).toEqual([
    { cwd: input.project, title: "Add a changelog", body: "Notes for 1.0.", base: "main", draft: true },
  ])
})
