import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  expect,
  harness,
  lastUserText,
  type ModelServer,
  newSession,
  openProject,
  pickMode,
  openSettings,
  restartEngine,
  sendPrompt,
  setSwitch,
  settingsRow,
  test,
  waitForReply,
} from "../helpers"
import {
  CHANGED,
  git,
  openVectorscope,
  patchGlobalConfig,
  reviewerHits,
  reviewerReply,
  reviewProject,
  rootSession,
  trustWhenAsked,
} from "./support"

// VectorScope's engine-owned local reviews (feature 42). They are on only when the owner's GLOBAL config says
// experimental.vectorscope (ReviewOwner.enabled; a project config or VECTOR_CONFIG_CONTENT cannot), which no Settings
// switch writes: each test turns it on through PATCH /global/config, as an edit of the global vector.json would, before
// its page opens. The harness gives the next spec file the default engine back. The sidebar's Vectorscope opens the
// panel; its "Local reviews" button reviews the open conversation's checkout. Reviews run as hidden sessions whose
// reviewer the scripted model answers with one StructuredOutput call.
//
// Run this file as an ordinary user. The engine's private Git verifier refuses a root process (core/src/read-only-git.ts
// makeCommands), so for root a local review ends as "Review failed" (config-error), review memory answers 400 and the
// after-task review never starts. Where the shell is root's, as in a cloud container, ../as-user.sh runs it as one.

/** Turns VectorScope on and picks its model: only the owner's global config may, not the engine's own environment. */
async function enableVectorscope() {
  await patchGlobalConfig({
    experimental: { vectorscope: true },
    agent: { vectorscope: { model: "scripted/test-model" } },
  })
}

// An after-task review spends without asking, so the engine starts none on a model whose price it cannot read, and the
// scripted model has none by default (engine/src/session/code-review.ts). $1 per million tokens, in and out.
const priceModel = () =>
  restartEngine({ config: { provider: { scripted: { models: { "test-model": { cost: { input: 1, output: 1 } } } } } } })

test.afterAll(() => restartEngine())

/** Opens the project, starts a conversation (local reviews belong to one) and opens Local reviews. */
async function openLocalReviews(page: Page, model: ModelServer, project: string) {
  await model.text("Ready when you are.")
  await trustWhenAsked(page)
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Get ready for a review")
  await waitForReply(page, "Ready when you are.")
  const panel = await openVectorscope(page)
  await panel.getByRole("button", { name: "Local reviews", exact: true }).click()
  const local = panel.getByRole("region", { name: "Local VectorScope reviews" })
  await expect(local).toBeVisible()
  await expect(local.getByText(/^Verified base:/)).toBeVisible()
  return { panel, local }
}

async function listRuns(session: string, project: string) {
  const response = await fetch(
    `${harness().engine}/experimental/session/${session}/review?directory=${encodeURIComponent(project)}`,
  )
  expect(response.ok, `GET review list: ${response.status}`).toBe(true)
  return (await response.json()) as { runs: { status: string; request: { target: { kind: string; head: string } } }[] }
}

test.describe("local reviews", () => {
  test("a review of all uncommitted changes shows its findings and stays under Existing runs", async ({
    page,
    model,
  }) => {
    await enableVectorscope()
    const project = await reviewProject("vs-local")
    await writeFile(path.join(project, "src/list.ts"), CHANGED)
    await model.queue(
      reviewerReply({
        summary: "last() now reads one past the end of the array.",
        files: ["src/list.ts"],
        findings: [
          {
            path: "src/list.ts",
            line: 3,
            severity: "concern",
            category: "bug",
            title: "last() returns undefined for every array",
            body: "items[items.length] is one past the end. Fix: read items[items.length - 1].",
            confidence: 0.9,
          },
          {
            path: "src/list.ts",
            line: 2,
            severity: "nit",
            category: "style",
            title: "index is only used once",
            body: "The variable adds nothing. Fix: inline it.",
            confidence: 0.8,
          },
        ],
      }),
    )
    const { local } = await openLocalReviews(page, model, project)
    await expect(local.getByLabel("Local review target")).toHaveValue("working-tree")
    await local.getByRole("button", { name: "Start local review" }).click()

    const result = local.getByRole("article", { name: "Local review result" })
    await expect(result.getByRole("heading", { name: "Review completed" })).toBeVisible()
    await expect(result.getByText("last() now reads one past the end of the array.")).toBeVisible()
    await expect(result.getByText("concern · last() returns undefined for every array")).toBeVisible()
    await expect(result.getByText("nit · index is only used once")).toBeVisible()
    await expect(result.getByText("src/list.ts:3")).toBeVisible()
    await expect(result.getByRole("heading", { name: "Review coverage" })).toBeVisible()
    const runs = local.getByLabel("Retained local review runs")
    await expect(runs.getByText(/^working-tree · [0-9a-f]{12} · completed$/)).toBeVisible()

    // The reviewer saw the change; the engine kept the run for this conversation.
    const reviewers = await reviewerHits(model)
    expect(reviewers).toHaveLength(1)
    expect(lastUserText(reviewers[0].body)).toContain("src/list.ts")
    expect(lastUserText(reviewers[0].body)).toContain("items[index]")
    const session = await rootSession(model)
    const listed = await listRuns(session, project)
    expect(listed.runs.map((run) => [run.request.target.kind, run.status])).toEqual([["working-tree", "completed"]])
    expect(listed.runs[0].request.target.head).toBe(git(project, "rev-parse", "HEAD"))
  })

  test("Staged changes only reviews the staged file and not the unstaged one", async ({ page, model }) => {
    await enableVectorscope()
    const project = await reviewProject("vs-staged")
    await writeFile(path.join(project, "src/list.ts"), CHANGED)
    git(project, "add", "src/list.ts")
    await writeFile(path.join(project, "src/other.ts"), "export const other = 2 // unstaged edit\n")
    await model.queue(reviewerReply({ summary: "Only the staged change.", files: ["src/list.ts"], findings: [] }))
    const { local } = await openLocalReviews(page, model, project)
    await local.getByLabel("Local review target").selectOption("staged")
    await local.getByRole("button", { name: "Start local review" }).click()
    const result = local.getByRole("article", { name: "Local review result" })
    await expect(result.getByRole("heading", { name: "Review completed" })).toBeVisible()
    await expect(result.getByText(/^staged · /)).toBeVisible()
    await expect(result.getByText("Only the staged change.")).toBeVisible()
    const reviewers = await reviewerHits(model)
    expect(reviewers).toHaveLength(1)
    expect(lastUserText(reviewers[0].body)).toContain("src/list.ts")
    expect(lastUserText(reviewers[0].body)).not.toContain("unstaged edit")
    const session = await rootSession(model)
    expect((await listRuns(session, project)).runs.map((run) => run.request.target.kind)).toEqual(["staged"])
  })

  test("Stop local review ends a running review", async ({ page, model }) => {
    await enableVectorscope()
    const project = await reviewProject("vs-stop")
    await writeFile(path.join(project, "src/list.ts"), CHANGED)
    // The reviewer's stream stays open long enough to press Stop.
    await model.queue(reviewerReply({ summary: "Never finished.", files: ["src/list.ts"], findings: [], hold: 60_000 }))
    const { local } = await openLocalReviews(page, model, project)
    await local.getByRole("button", { name: "Start local review" }).click()
    const result = local.getByRole("article", { name: "Local review result" })
    await expect(result.getByRole("heading", { name: "Review running" })).toBeVisible()
    await expect.poll(async () => (await reviewerHits(model)).length).toBe(1)
    await result.getByRole("button", { name: "Stop local review" }).click()
    await expect(result.getByRole("heading", { name: "Review cancelled" })).toBeVisible()
    await expect(result.getByRole("button", { name: "Stop local review" })).toHaveCount(0)
    const session = await rootSession(model)
    const listed = await listRuns(session, project)
    expect(listed.runs).toHaveLength(1)
    expect(listed.runs[0].status).toBe("cancelled")
    await expect(result.getByText("Never finished.")).toHaveCount(0)
  })
})

test("code review after each task reviews a finished task's changes", async ({ page, model }) => {
  await priceModel()
  await enableVectorscope()
  const project = await reviewProject("vs-after-task")
  const list = path.join(project, "src/list.ts")
  const ask = "Change last() in src/list.ts to compute the index first"
  await model.queue(
    // The engine changes no file the conversation has not read.
    { match: ask, tools: [{ name: "read", input: { filePath: list } }] },
    { match: ask, tools: [{ name: "write", input: { filePath: list, content: CHANGED } }] },
    { match: ask, text: "Changed last()." },
    reviewerReply({
      summary: "The new index is one past the end.",
      files: ["src/list.ts"],
      findings: [
        {
          path: "src/list.ts",
          line: 3,
          severity: "concern",
          category: "bug",
          title: "Off by one in last()",
          body: "items.length is past the end. Fix: subtract one.",
          confidence: 0.9,
        },
      ],
    }),
  )
  await trustWhenAsked(page)
  await openProject(page, project)
  const settings = await openSettings(page, "General")
  await expect(settingsRow(settings, "Code review after each task")).toBeVisible()
  await setSwitch(settings, "Code review after each task", true)
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()

  const bodies: Record<string, unknown>[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/prompt_async/.test(request.url())) bodies.push(request.postDataJSON())
  })
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Changed last().")
  expect(await readFile(list, "utf8")).toBe(CHANGED)
  expect(bodies.map((body) => body.codeReview)).toEqual([true])

  // The review starts once the task is idle, and reads the change the task made.
  await expect.poll(async () => (await reviewerHits(model)).length).toBe(1)
  expect(lastUserText((await reviewerHits(model))[0].body)).toContain("items[index]")
  const session = await rootSession(model)
  await expect.poll(async () => (await listRuns(session, project)).runs.map((run) => run.status)).toEqual(["completed"])

  // It stays under Pull requests > Local reviews with its finding.
  const panel = await openVectorscope(page)
  await panel.getByRole("button", { name: "Local reviews", exact: true }).click()
  const local = panel.getByRole("region", { name: "Local VectorScope reviews" })
  const runs = local.getByLabel("Retained local review runs")
  await expect(runs.getByText(/^working-tree · [0-9a-f]{12} · completed$/)).toBeVisible()
  await runs.getByRole("button", { name: "Open review" }).click()
  await expect(local.getByText("concern · Off by one in last()")).toBeVisible()
})

test("with code review after each task off, a finished task is not reviewed", async ({ page, model }) => {
  await priceModel()
  await enableVectorscope()
  const project = await reviewProject("vs-after-task-off")
  const list = path.join(project, "src/list.ts")
  const ask = "Change last() in src/list.ts to compute the index first"
  await model.queue(
    { match: ask, tools: [{ name: "read", input: { filePath: list } }] },
    { match: ask, tools: [{ name: "write", input: { filePath: list, content: CHANGED } }] },
    { match: ask, text: "Changed last() unreviewed." },
    reviewerReply({ summary: "Must not run.", files: ["src/list.ts"], findings: [] }),
  )
  await trustWhenAsked(page)
  await openProject(page, project)
  const settings = await openSettings(page, "General")
  await setSwitch(settings, "Code review after each task", false)
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
  const bodies: Record<string, unknown>[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/prompt_async/.test(request.url())) bodies.push(request.postDataJSON())
  })
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Changed last() unreviewed.")
  expect(await readFile(list, "utf8")).toBe(CHANGED)
  // The prompt went without the after-task review request.
  expect(bodies).toHaveLength(1)
  expect(bodies[0]).not.toHaveProperty("codeReview")
  // Give an after-task review the time it would take to start.
  await page.waitForTimeout(3_000)
  expect(await reviewerHits(model)).toEqual([])
  expect(await model.pending()).toBe(1)
  expect((await listRuns(await rootSession(model), project)).runs).toEqual([])
})

test("review memory: allow review use, add an entry, then erase it", async ({ page, model }) => {
  await enableVectorscope()
  const project = await reviewProject("vs-memory")
  const { panel } = await openLocalReviews(page, model, project)
  const memory = panel.getByRole("region", { name: "Repository review memory" })
  await expect(memory).toBeVisible()
  await memory.getByRole("button", { name: "Refresh current memory" }).click()
  await expect(memory.getByText("Use in supported reviews is off.", { exact: true })).toBeVisible()

  const confirm = async () => {
    const preview = memory.getByRole("region", { name: "Exact memory change preview" })
    await expect(preview).toBeVisible()
    await preview.getByLabel("I reviewed this exact memory change").check()
    await preview.getByRole("button", { name: "Confirm this change" }).click()
    await expect(preview).toBeHidden()
  }

  await memory.getByRole("button", { name: "Preview allowing review use" }).click()
  await confirm()
  await expect(
    memory.getByText("Use of approved entries in supported reviews is allowed.", { exact: true }),
  ).toBeVisible()

  await memory.getByLabel("Memory entry type").selectOption("preference")
  await memory.getByLabel("Memory entry text").fill("Prefer early returns over nested conditionals.")
  await memory.getByLabel("Memory entry reason").fill("The team agreed on it in review.")
  await memory.getByLabel("Memory entry paths").fill("src/**")
  await memory.getByRole("button", { name: "Preview new entry" }).click()
  await confirm()
  const entries = memory.getByLabel("Stored review memory entries")
  await expect(entries.getByText("Prefer early returns over nested conditionals.")).toBeVisible()

  // The engine holds the entry for this repository.
  const inspect = async () => {
    const response = await fetch(
      `${harness().engine}/experimental/review-memory?directory=${encodeURIComponent(project)}`,
    )
    expect(response.ok, `GET review memory: ${response.status}`).toBe(true)
    return JSON.stringify(await response.json())
  }
  expect(await inspect()).toContain("Prefer early returns over nested conditionals.")

  await memory.getByRole("button", { name: "Preview erasing repository memory" }).click()
  await confirm()
  await expect(entries.getByText("Prefer early returns over nested conditionals.")).toHaveCount(0)
  expect(await inspect()).not.toContain("Prefer early returns over nested conditionals.")
})
