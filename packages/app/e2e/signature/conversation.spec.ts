// The conversation's parts (FRAME 6.3 to 6.7; the Chat and SessionTools boards): a running call, the edited-files
// cards, the Vectorscope review and its re-check, the searches' children, and a short last answer that stands still
// while older messages load. With the flag off none of it is drawn.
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
  await expect(transcript(page).locator('[data-slot="context-tool-group-summary"]')).toHaveText("1 search, 2 reads")
  // The read that failed keeps its own row, beside the group.
  await expect(transcript(page).locator('[data-kind="tool-error-card"]')).toContainText("File not found")
  await expect(card(page, "Edited 2 files")).toContainText("+125−18")
  await expect(card(page, "Edited 1 file")).toContainText("+9−2")
  // One file is its row alone; its Rewind and Review come with the pointer (chat-controls.spec.ts).
  await expect(card(page, "Edited 1 file").locator("header")).toHaveCount(0)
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

test("Rewind stands on the card while its turn runs, and does nothing until the turn has ended", async ({ page }) => {
  await open(page, conversation({ header: true, status: "busy" }))
  const reverts: string[] = []
  page.on("request", (request) => request.url().includes("/revert") && reverts.push(request.url()))
  const rewind = card(page, "Edited 2 files").getByRole("button", { name: "Rewind" })
  await expect(rewind).toHaveAttribute("aria-disabled", "true")
  await rewind.click({ force: true })
  await page.waitForTimeout(300)
  expect(reverts).toEqual([])
})

test("copying with the mouse leaves the caret in the draft", async ({ page }) => {
  await open(page, conversation({ header: true }))
  const box = page.locator('[data-component="prompt-input"]')
  await box.click()
  await page.keyboard.type("one two")
  for (const _ of "two") await page.keyboard.press("ArrowLeft")
  await transcript(page).locator('[data-component="user-message"]').first().hover()
  await transcript(page).getByRole("button", { name: "Copy message" }).first().click()
  await page.keyboard.type("and ")
  await expect(box).toHaveText("one and two")
})

for (const on of [true, false]) {
  const design = on ? "new" : "today's"

  test(`the caret stays where the arrow keys took it when the frame after the first press comes late (${design} design)`, async ({
    page,
  }) => {
    await open(page, conversation({ header: true }), on)
    const box = page.locator('[data-component="prompt-input"]')
    // A busy window, without a slow machine: the frames wait until they are let go.
    await page.evaluate(() => {
      const frame = window.requestAnimationFrame.bind(window)
      const held: FrameRequestCallback[] = []
      window.requestAnimationFrame = (run) => held.push(run)
      window.addEventListener(
        "test:frames",
        () => {
          window.requestAnimationFrame = frame
          held.forEach((run) => run(performance.now()))
        },
        { once: true },
      )
    })
    await box.click()
    await page.keyboard.type("one two")
    for (const _ of "two") await page.keyboard.press("ArrowLeft")
    await page.evaluate(() => window.dispatchEvent(new Event("test:frames")))
    await page.keyboard.type("and ")
    await expect(box).toHaveText("one and two")
  })

  test(`the caret is where it was after a look at the models (${design} design)`, async ({ page }) => {
    await open(page, conversation({ header: true }), on)
    const box = page.locator('[data-component="prompt-input"]')
    await box.click()
    await page.keyboard.type("one two")
    for (const _ of "two") await page.keyboard.press("ArrowLeft")
    await page.locator('[data-chip="model"], [data-action="prompt-model"]').first().click()
    // The menu's search has the keyboard, and with it the caret.
    await expect(page.locator("input:focus")).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(page.locator("input:focus")).toHaveCount(0)
    // The box has it back, or gets it with the first key typed on the page.
    await page.waitForTimeout(300)
    await page.keyboard.type("and ")
    await expect(box).toHaveText("one and two")
  })

  test(`selected words stay selected when the box has the keyboard again, and a press moves the caret (${design} design)`, async ({
    page,
  }) => {
    await open(page, conversation({ header: true }), on)
    const box = page.locator('[data-component="prompt-input"]')
    await box.click()
    await page.keyboard.type("one two")
    for (const _ of "two") await page.keyboard.press("Shift+ArrowLeft")
    await box.evaluate((el) => {
      el.blur()
      el.focus()
    })
    await page.keyboard.type("three")
    await expect(box).toHaveText("one three")
    await box.evaluate((el) => el.blur())
    await box.click({ position: { x: 1, y: 8 } })
    await page.keyboard.type("in ")
    await expect(box).toHaveText("in one three")
  })
}

test("what is typed while the models fade out after Escape goes into the message", async ({ page }) => {
  await open(page, conversation({ header: true }))
  const box = page.locator('[data-component="prompt-input"]')
  const picker = page.locator('[data-vxs-picker="popover"]')
  await box.click()
  await page.keyboard.type("one two")
  for (const _ of "two") await page.keyboard.press("ArrowLeft")
  await page.locator('[data-chip="model"]').first().click()
  await expect(page.locator("input:focus")).toHaveCount(1)
  // As long as on a slow computer.
  await page.addStyleTag({ content: `[data-vxs-picker="popover"] { animation-duration: 2s !important }` })
  await page.keyboard.press("Escape")
  await expect(box).toBeFocused()
  await expect(picker).toHaveCount(1)
  await page.keyboard.type("and ")
  await expect(box).toHaveText("one and two")
  await expect(picker).toHaveCount(0)
  await page.keyboard.type("half ")
  await expect(box).toHaveText("one and half two")
})

test("a copy button keeps the keyboard focus", async ({ page }) => {
  await open(page, conversation({ header: true }))
  const copy = transcript(page).getByRole("button", { name: "Copy message" }).first()
  await copy.focus()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  await expect(
    transcript(page)
      .getByRole("button", { name: /Copied|Copy message/ })
      .first(),
  ).toBeFocused()
})

test("what a row grows by does not cover the row below it, and the time and Copy under a message still show", async ({
  page,
}) => {
  await open(page, conversation({ header: true }))
  // Read in the task that makes the row grow, so before the list has measured it and moved the next row down.
  const covers = await card(page, "Edited 2 files").evaluate((element) => {
    const row = element.closest<HTMLElement>("[data-timeline-key]")!
    row.scrollIntoView({ block: "center" })
    const box = row.getBoundingClientRect()
    const before = element.style.paddingBottom
    element.style.paddingBottom = "120px"
    const grown = element.getBoundingClientRect().bottom - box.bottom
    const hit = [2, 30, 60].map((below) =>
      document.elementsFromPoint(box.left + box.width / 2, box.bottom + below).some((item) => element.contains(item)),
    )
    element.style.paddingBottom = before
    return { grown: grown > 60, hit }
  })
  // The first 4 px are room for a focus ring.
  expect(covers).toEqual({ grown: true, hit: [true, false, false] })

  for (const slot of ["user-message-copy-wrapper", "text-part-copy-wrapper"]) {
    const under = transcript(page).locator(`[data-slot="${slot}"]`).last()
    await under.locator("..").hover()
    await expect(under).toHaveCSS("opacity", "1")
    const copy = under.getByRole("button", { name: /^Copy/ })
    // To the button's last pixel: what is cut off is not hit.
    expect(
      await copy.evaluate((element) => {
        const box = element.getBoundingClientRect()
        return [box.top + 1, box.bottom - 1].map((y) =>
          element.contains(document.elementFromPoint(box.left + box.width / 2, y)),
        )
      }),
    ).toEqual([true, true])
  }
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
  await page.unrouteAll({ behavior: "ignoreErrors" })
  await open(page, stopped(false))
  await expect(transcript(page).getByText("Tool execution aborted")).toBeVisible()
  await expect(tool(page, "Stopped by you")).toHaveCount(0)
})

test("a command stands on the work line as it was typed", async ({ page }) => {
  const command = "grep '^done$' log && kill $$"
  await open(
    page,
    withParts(conversation({ header: true, status: "busy" }), (parts) =>
      parts.map((part) =>
        (part.state as { status?: string } | undefined)?.status === "running"
          ? { ...part, state: { status: "running", input: { command }, time: { start: 1 } } }
          : part,
      ),
    ),
    true,
    () =>
      page.route(/\/experimental\/task(?:\?|$)/, (route) => route.fulfill({ json: { tasks: [], truncated: false } })),
  )
  await expect(page.locator('[data-vxs-composer="work"]')).toContainText(`Running ${command}`)
})

for (const on of [true, false])
  test(`a running command's row${on ? " opens what it wrote so far, and is no button before that" : ": as it was in the old design"}`, async ({
    page,
  }) => {
    const running = (part: Record<string, unknown>, command: string, output?: string) => ({
      ...part,
      id: `${part.id}_${command}`,
      callID: `${part.callID}_${command}`,
      state: { status: "running", input: { command }, metadata: output ? { output } : {}, time: { start: 1 } },
    })
    await open(
      page,
      withParts(conversation({ header: true, status: "busy" }), (parts) =>
        parts.flatMap((part) =>
          part.tool === "bash" ? [running(part, "quiet"), running(part, "loud", "12 files checked")] : [part],
        ),
      ),
      on,
    )
    const rows = page.locator('[data-component="tool-trigger"]').filter({ hasText: on ? "loud" : "Shell" })
    await expect(rows.last()).toBeVisible()
    const written = page.getByText("12 files checked")
    if (!on) {
      await rows.last().click()
      await expect(written).toHaveCount(0)
      return
    }
    await expect(tool(page, "quiet").first()).toBeVisible()
    await expect(transcript(page).getByRole("button", { name: /quiet/ })).toHaveCount(0)
    const arrow = page.locator('[data-slot="collapsible-arrow"]')
    await expect(tool(page, "quiet").first().locator(arrow)).toHaveCount(0)
    await expect(tool(page, "loud").first().locator(arrow)).toHaveCount(1)
    const row = transcript(page)
      .getByRole("button", { name: /Shell\s*loud/ })
      .first()
    await row.click()
    await expect(written.first()).toBeVisible()
    await row.press("Enter")
    await expect(written).toHaveCount(0)
  })

test("a command's row says how it ended, and nothing when that is not known", async ({ page }) => {
  const ends: [string, Record<string, unknown>, RegExp][] = [
    ["one", { exit: 0 }, /passed · 41s$/],
    ["two", { exit: 3 }, /failed · 41s$/],
    ["three", { exit: null, timedOut: true }, /timed out · 41s$/],
    ["four", { stopped: true }, /stopped · 41s$/],
    ["five", { exit: null, background: true }, /started in background$/],
    ["six", {}, /six\s*41s$/],
  ]
  await open(
    page,
    withParts(conversation({ header: true }), (parts) =>
      parts.flatMap((part) =>
        part.tool === "bash"
          ? ends.map(([command, metadata], index) => ({
              ...part,
              id: `${part.id}_${index}`,
              callID: `${part.callID}_${index}`,
              state: { ...(part.state as object), input: { command }, metadata: { output: "x", ...metadata } },
            }))
          : [part],
      ),
    ),
  )
  for (const [command, , says] of ends)
    await expect(
      transcript(page).getByRole("button", { name: new RegExp(`Shell\\s*${command}\\b`) }),
    ).toHaveAccessibleName(says)
  // A failed step says so in a word, after what went wrong.
  await expect(transcript(page).getByRole("button", { name: /File not found/ })).toHaveAccessibleName(/Failed$/)
})

test("a search that was cut short names no number", async ({ page }) => {
  await open(
    page,
    withParts(conversation({ header: true }), (parts) =>
      parts.map((part) =>
        part.tool === "grep"
          ? { ...part, state: { ...(part.state as object), metadata: { matches: 100, truncated: true } } }
          : part,
      ),
    ),
  )
  await transcript(page)
    .getByRole("button", { name: /Explored/ })
    .click()
  await expect(transcript(page).locator('[data-slot="context-tool-group-item"]').first()).toHaveText(
    /Searched\s*modelEvidence\s*in\s*packages\/app\/src$/,
  )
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

test("a review that is only starting appears, and one that ended is drawn again once its result is read", async ({
  page,
}) => {
  const run: SampleReview = { id: "ses_scope_run", startedAt: Date.now() - 60_000, status: "unknown" }
  const state = { run, refuse: false }
  await open(page, conversation({ header: true }), true, async () => {
    await routeReviews(page, WARN_ID, () => [state.run])
    await page.route(/\/review\/ses_scope_run(?:\?|$)/, (route) =>
      state.refuse ? route.fulfill({ status: 500, body: "{}" }) : route.fallback(),
    )
  })
  await expect(card(page, "Edited 2 files")).toBeVisible()
  await expect(review(page)).toHaveCount(0)
  state.run = { ...run, status: "running" }
  await expect(review(page)).toContainText("Specialist · Review", { timeout: 10_000 })
  state.refuse = true
  state.run = { ...run, status: "completed", findings: ["One"] }
  // It runs no more, and what it found is not known: nothing true can be drawn.
  await expect(review(page)).toHaveCount(0, { timeout: 10_000 })
  state.refuse = false
  await expect(review(page)).toHaveText(/1 finding/, { timeout: 10_000 })
})

test("a long review outlives one answer that says nothing", async ({ page }) => {
  const run: SampleReview = { id: "ses_scope_run", startedAt: Date.now() - 60_000, status: "unknown" }
  const state = { run }
  await page.clock.install()
  await open(page, conversation({ header: true }), true, () => routeReviews(page, WARN_ID, () => [state.run]))
  await expect(card(page, "Edited 2 files")).toBeVisible()
  state.run = { ...run, status: "running" }
  await expect(review(page)).toContainText("Specialist · Review", { timeout: 10_000 })
  await page.clock.fastForward(6 * 60_000)
  await expect(review(page)).toHaveCount(1)
  state.run = { ...run, status: "unknown" }
  await expect(review(page)).toHaveCount(0, { timeout: 10_000 })
  state.run = { ...run, status: "completed", findings: ["One"] }
  await expect(review(page)).toHaveText(/1 finding/, { timeout: 10_000 })
})

test("a review is not shown running for ever when the engine stops answering", async ({ page }) => {
  const runs: SampleReview[] = [
    { id: "ses_scope_done", startedAt: minutes(5), status: "completed", findings: ["One"] },
    { id: "ses_scope_run", startedAt: minutes(1), status: "running" },
  ]
  const state = { refuse: false }
  await page.clock.install()
  await open(page, conversation({ header: true }), true, async () => {
    await routeReviews(page, WARN_ID, () => runs)
    await page.route(/\/experimental\/session\/[^/]+\/review(?:\?|$)/, (route) => {
      if (!state.refuse) return route.fallback()
      return route.fulfill({ status: 500, body: "{}" })
    })
  })
  await expect(review(page)).toHaveCount(2)
  state.refuse = true
  await page.clock.fastForward(60_000)
  await page.waitForTimeout(500)
  await expect(review(page)).toHaveCount(2)
  // More than five minutes without an answer: what is finished stays, what ran is no longer said to run.
  await expect(async () => {
    await page.clock.fastForward(60_000)
    await expect(review(page)).toHaveText([/1 finding/], { timeout: 500 })
  }).toPass({ intervals: [50], timeout: 40_000 })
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

test.describe("a short last answer", () => {
  const user = (index: number) => `msg_1${String(index).padStart(3, "0")}_user`
  const turn = (index: number, answer: string): Item[] => [
    {
      info: { id: user(index), sessionID: WARN_ID, role: "user", time: { created: minutes(200 - index) } },
      parts: [
        { id: `prt_${index}_u`, sessionID: WARN_ID, messageID: user(index), type: "text", text: `Question ${index}` },
      ],
    },
    {
      info: {
        id: `msg_1${String(index).padStart(3, "0")}_v`,
        sessionID: WARN_ID,
        role: "assistant",
        parentID: user(index),
        time: { created: minutes(200 - index) + 1, completed: minutes(200 - index) + 2 },
      },
      parts: [
        {
          id: `prt_${index}_v`,
          sessionID: WARN_ID,
          messageID: `msg_1${String(index).padStart(3, "0")}_v`,
          type: "text",
          text: answer,
        },
      ],
    },
  ]
  /** The last turn first, 40 more behind it. `hold` keeps the older page back; `fail` refuses it. */
  function paged(input: { older: boolean; hold?: Promise<void>; fail?: boolean; answer?: string }) {
    const setup = conversation({ header: true })
    const base = setup.mock.pageMessages(WARN_ID, 100) as { items: Item[] }
    const agent = base.items.find((item) => item.info.role === "assistant")!.info
    const asker = base.items.find((item) => item.info.role === "user")!.info
    const fill = (items: Item[]) =>
      items.map((item) => ({
        ...item,
        info: { ...(item.info.role === "user" ? { ...asker, summary: undefined } : agent), ...item.info },
      }))
    return {
      ...setup,
      mock: {
        ...setup.mock,
        capabilities: { vectorscopeRuns: false },
        pageMessages: ((id: string, _limit: number, before?: string) => {
          if (id !== WARN_ID) return { items: [] }
          if (before)
            return { items: fill(Array.from({ length: 40 }, (_, index) => turn(index, `Answer ${index}`)).flat()) }
          return {
            items: fill(turn(99, input.answer ?? "The last answer.")),
            ...(input.older ? { cursor: user(99) } : {}),
          }
        }) as Scenario["mock"]["pageMessages"],
      },
      setup: async (page: Page, baseURL: string) => {
        await setup.setup?.(page, baseURL)
        await page.route(/\/message\?.*before=/, async (route) => {
          if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
          await input.hold
          if (input.fail)
            return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "{}" })
          return route.fallback()
        })
      },
    } satisfies Scenario
  }
  const last = (page: Page) => transcript(page).getByText("Question 99", { exact: true })
  /** Every place the last question is painted at, from its first frame on. */
  const watch = (page: Page) =>
    page.addInitScript(() => {
      const seen: number[] = []
      Object.assign(window, { seen })
      const look = () => {
        const node = [...document.querySelectorAll('[data-vxs-transcript] [data-slot="user-message-text"]')].find(
          (item) => item.textContent === "Question 99",
        )
        const y = node?.getBoundingClientRect().y
        if (y !== undefined && !document.getElementById("vector-launch") && seen.at(-1) !== y) seen.push(y)
        next()
      }
      // A row is measured inside the frame, after its callbacks; the task after it reads what was painted.
      const next = () => requestAnimationFrame(() => setTimeout(look))
      next()
    })
  const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: number[] }).seen)

  for (const height of [407, 557, 600, 707, 900, 1300])
    test(`does not move when older messages load above it, ${height} px tall`, async ({ page }) => {
      const gate = Promise.withResolvers<void>()
      await page.setViewportSize({ width: 1360, height })
      await watch(page)
      await open(page, paged({ older: true, hold: gate.promise }))
      await expect(last(page)).toBeVisible()
      await page.waitForTimeout(500)
      const before = (await last(page).boundingBox())!.y
      gate.resolve()
      await expect(transcript(page).getByText("Question 39", { exact: true })).toBeAttached()
      await page.waitForTimeout(500)
      expect((await last(page).boundingBox())!.y).toBe(before)
      expect(await seen(page)).toHaveLength(1)
    })

  test("stays where it is when the older messages cannot be read", async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    await watch(page)
    await open(page, paged({ older: true, hold: gate.promise, fail: true }))
    await expect(last(page)).toBeVisible()
    gate.resolve()
    await page.waitForTimeout(1500)
    expect(await seen(page)).toHaveLength(1)
    expect((await last(page).boundingBox())!.y).toBeGreaterThan(300)
  })

  test("one that fills the chat asks for no older messages by itself", async ({ page }) => {
    const asked: string[] = []
    page.on("request", (request) => {
      if (/\/message\?.*before=/.test(request.url())) asked.push(request.url())
    })
    const long = Array.from({ length: 80 }, (_, index) => `Paragraph ${index} of a long answer.`).join("\n\n")
    await open(page, paged({ older: true, answer: long }))
    await expect(transcript(page).getByText("Paragraph 79 of a long answer.", { exact: true })).toBeInViewport()
    await page.waitForTimeout(1000)
    expect(asked).toEqual([])
  })

  test("starts at the top when there is nothing older", async ({ page }) => {
    await watch(page)
    await open(page, paged({ older: false }))
    await expect(last(page)).toBeVisible()
    await page.waitForTimeout(500)
    expect((await last(page).boundingBox())!.y).toBeLessThan(120)
    expect(await seen(page)).toHaveLength(1)
  })
})
