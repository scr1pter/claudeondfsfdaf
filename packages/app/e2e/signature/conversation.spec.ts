// The conversation's parts (FRAME 6.3 to 6.7; the Chat and SessionTools boards): a running call, the edited-files
// cards, the Vectorscope review and its re-check, and the searches' children. With the flag off none of it is drawn.
// Run: bunx playwright test e2e/signature/conversation.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, minutes, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import conversation, { AI_REVIEW, PULL_REQUESTS } from "../tools/signature-scenarios/conversation"
import { routeReviews, type SampleReview } from "../tools/signature-scenarios/reviews"
import { seedSignature } from "./flag"

type Item = { info: Record<string, unknown> & { id: string }; parts: Record<string, unknown>[] }

async function open(page: Page, setup: Scenario, on = true, before?: () => Promise<unknown>) {
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await before?.()
  await seedSignature(page, { on, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const transcript = (page: Page) => page.locator("[data-vxs-transcript]")
const card = (page: Page, name: string) => transcript(page).getByRole("region", { name })
const review = (page: Page) => transcript(page).getByRole("button", { name: /Vectorscope review/ })
const tool = (page: Page, text: string) =>
  transcript(page).locator('[data-component="tool-trigger"]').filter({ hasText: text })

/** The scenario with the turn's parts changed. */
function withParts(setup: Scenario, change: (parts: Record<string, unknown>[], info: Item["info"]) => Item["parts"]) {
  const messages = setup.mock.pageMessages
  return {
    ...setup,
    mock: {
      ...setup.mock,
      pageMessages: ((id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        return {
          ...page,
          items: page.items.map((item) =>
            item.info.role === "assistant" ? { ...item, parts: change(item.parts, item.info) } : item,
          ),
        }
      }) as Scenario["mock"]["pageMessages"],
    },
  }
}

test("the board's conversation: every part where it happened, in the board's words", async ({ page }) => {
  await open(page, conversation({ header: true }))
  await expect(transcript(page).locator('[data-slot="context-tool-group-summary"]')).toHaveText(/search.*read/)
  // The read that failed keeps its own row, beside the group.
  await expect(transcript(page).locator('[data-kind="tool-error-card"]')).toContainText("File not found")
  await expect(card(page, "Edited 2 files")).toContainText("+125−18")
  await expect(card(page, "Edited 1 file")).toContainText("+9−2")
  await expect(card(page, "Edited 1 file").getByRole("button", { name: "Rewind" })).toHaveCount(0)
  await expect(review(page)).toHaveAttribute("title", "Vectorscope review · Ready to review · 1 finding")
  await expect(transcript(page).getByRole("note")).toHaveText("Vectorscope re-checked · no open findings")
  // Top to bottom: first card, review, its fix, the re-check.
  const tops = await Promise.all(
    [card(page, "Edited 2 files"), review(page), card(page, "Edited 1 file"), transcript(page).getByRole("note")].map(
      async (part) => (await part.boundingBox())!.y,
    ),
  )
  expect(tops).toEqual(tops.toSorted((a, b) => a - b))
})

test("the group's children say what was searched, where, and how much it found", async ({ page }) => {
  await open(page, conversation({ header: true }))
  await transcript(page)
    .getByRole("button", { name: /Explored/ })
    .click()
  const rows = transcript(page).locator('[data-slot="context-tool-group-item"]')
  await expect(rows).toHaveText([
    /Searched\s*modelEvidence\s*in\s*packages\/app\/src\s*6 results/,
    /ai-review\.ts/,
    /pull-requests\.tsx/,
  ])
})

test("a file's name opens its change under it, by mouse and keyboard, and Open diff opens Changes on it", async ({
  page,
}) => {
  await open(page, conversation({ header: true }))
  const files = card(page, "Edited 2 files")
  const name = files.getByRole("button", { name: AI_REVIEW, exact: true })
  await name.click()
  await expect(name).toHaveAttribute("aria-expanded", "true")
  await expect(files.locator('[data-slot="vxs-edited-body"]')).toContainText("evidenceState(verified, ctx)")
  await name.press("Enter")
  await expect(files.locator('[data-slot="vxs-edited-body"]')).toHaveCount(0)
  await files.getByRole("button", { name: `Open diff for ${PULL_REQUESTS}` }).press("Enter")
  await expect(page.locator("#review-panel")).toBeVisible()
})

test("a running edit names its file on its row and on the work line, without Thinking", async ({ page }) => {
  const setup = withParts(conversation({ header: true, status: "busy" }), (parts) =>
    parts.map((part) =>
      part.tool === "bash" && (part.state as { status: string }).status === "running"
        ? {
            ...part,
            tool: "edit",
            state: { status: "running", input: { filePath: `/repo/${AI_REVIEW}` }, time: { start: 1 } },
          }
        : part,
    ),
  )
  await open(page, setup)
  await expect(tool(page, "Editing")).toHaveText(/Edit\s*ai-review\.ts\s*Editing/)
  await expect(page.locator('[data-vxs-composer="work"]')).toContainText("Editing ai-review.ts")
  await expect(transcript(page).locator('[data-timeline-row="Thinking"]')).toHaveCount(0)
})

test("a call the user stopped says so; one that failed on its own stays an error", async ({ page }) => {
  const stopped = (aborted: boolean) =>
    withParts(conversation({ header: true }), (parts, info) => {
      if (aborted) info.error = { name: "MessageAbortedError", data: { message: "Aborted" } }
      return parts.map((part) =>
        part.tool === "bash"
          ? {
              ...part,
              tool: "edit",
              state: {
                status: "error",
                input: { filePath: `/repo/${AI_REVIEW}` },
                error: "Tool execution aborted",
                metadata: { interrupted: true },
                time: { start: 1, end: 2 },
              },
            }
          : part,
      )
    })
  await open(page, stopped(true))
  await expect(tool(page, "Stopped by you")).toHaveText(/Edit\s*ai-review\.ts\s*Stopped by you/)
})

test("a running review is a card with its time and agents; when it ends the row says what it found", async ({
  page,
}) => {
  const run: SampleReview = { id: "ses_scope_run", startedAt: minutes(1), status: "running" }
  const state = { run }
  const setup = conversation({ header: true })
  await open(page, setup, true, () => routeReviews(page, WARN_ID, () => [state.run], ["ses_run_a", "ses_run_b"]))
  await expect(review(page)).toContainText("Specialist · Review · 2 agents")
  state.run = { ...run, status: "completed", findings: ["One", "Two"] }
  await expect(review(page)).toHaveText(/Vectorscope review\s*2 findings/, { timeout: 10_000 })
  await expect(transcript(page).getByRole("note")).toHaveCount(0)
})

test("a review without a verified result never looks finished, and none at all draws nothing", async ({ page }) => {
  const state: { runs: SampleReview[] } = {
    runs: [
      { id: "ses_a", startedAt: minutes(20), status: "failed" },
      { id: "ses_b", startedAt: minutes(19), status: "cancelled" },
    ],
  }
  await open(page, conversation({ header: true }), true, () => routeReviews(page, WARN_ID, () => state.runs))
  await expect(review(page)).toHaveText([/Not finished/, /Stopped/])
  state.runs = []
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(card(page, "Edited 2 files")).toBeVisible()
  await expect(review(page)).toHaveCount(0)
})

test("the review row opens Vectorscope", async ({ page }) => {
  await open(page, conversation({ header: true }))
  await review(page).press("Enter")
  await expect(page.getByText(/Local reviews/).first()).toBeVisible()
})

test("the flag off draws none of it and never asks for reviews", async ({ page }) => {
  const asked: string[] = []
  page.on("request", (request) => {
    if (/\/experimental\/session\/[^/]+\/review/.test(request.url())) asked.push(request.url())
  })
  await open(page, conversation({ header: true }), false)
  await expect(page.getByText("Findings now carry an evidence state")).toBeVisible()
  await expect(page.locator('[data-component^="vxs-review"], [data-component="vxs-edited-card"]')).toHaveCount(0)
  expect(asked).toEqual([])
})
