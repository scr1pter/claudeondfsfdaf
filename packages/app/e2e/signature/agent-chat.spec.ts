// The chat of an agent Vector ran in a workspace of its own: the person's task is their message, one line says how the
// agent stands, and what the person can do next is offered where they read it. The desktop bridge is a fake; no agent
// starts.
// Run: bunx playwright test e2e/signature/agent-chat.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { AgentBrief } from "@vectordevai/core/agent-brief"
import scenario, { boardRecord, PARENT_ID, WORKTREE } from "../tools/signature-scenarios/agent-session"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const CHAT = "ses_packaging"
const TASK = "Add a news page"
const model = { providerID: "vector-plan", modelID: "vector/codium-auto" }
const BRIEF = [
  "You are Vector's Parallel Workspace engineering agent.",
  AgentBrief.place("isolated", WORKTREE),
  AgentBrief.untouched(boardRecord.sourcePath),
  "Inspect the repository before editing. Make the smallest complete implementation that satisfies the task.",
  "",
  AgentBrief.asked("Agent 3", TASK),
].join("\n")

const messages = (error?: string) => [
  {
    info: {
      id: "msg_2000_user",
      sessionID: CHAT,
      role: "user",
      time: { created: Date.now() - 60_000 },
      agent: "build",
      model,
    },
    parts: [{ id: "prt_2000", sessionID: CHAT, messageID: "msg_2000_user", type: "text", text: BRIEF }],
  },
  {
    info: {
      id: "msg_2001_assistant",
      sessionID: CHAT,
      role: "assistant",
      time: { created: Date.now() - 50_000, completed: Date.now() - 40_000 },
      parentID: "msg_2000_user",
      ...model,
      mode: "build",
      agent: "build",
      path: { cwd: WORKTREE, root: WORKTREE },
      cost: 0,
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
      finish: "stop",
      ...(error ? { error: { name: "UnknownError", data: { message: error } } } : {}),
    },
    parts: error
      ? []
      : [
          {
            id: "prt_2001",
            sessionID: CHAT,
            messageID: "msg_2001_assistant",
            type: "text",
            text: "The news page is written.",
          },
        ],
  },
]

async function open(page: Page, record: Record<string, unknown>, options: { on?: boolean; error?: string } = {}) {
  const setup = scenario({
    record: { name: "Agent 3", taskPrompt: TASK, runtime: "vector", agentSessionId: CHAT, ...record },
  })
  const items = messages(options.error)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        pageMessages: (id: string, limit: number, before?: string) =>
          id === CHAT ? { items } : setup.mock.pageMessages(id, limit, before),
      } as typeof setup.mock,
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(
    (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    (route) => route.abort(),
  )
  await seedSignature(page, { on: options.on, storage: setup.storage })
  const here = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
  await page.goto(
    `/server/${base64Encode(here)}/session/${CHAT}?${new URLSearchParams({ project: boardRecord.sourcePath, parentSession: PARENT_ID })}`,
  )
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-component="user-message"]')).toContainText(TASK)
}

const notice = (page: Page) => page.locator("[data-agent-state]")
const header = (page: Page) => page.locator("[data-vxs-header]")
const box = (page: Page) => page.locator('[data-component="prompt-input"]')
const review = (page: Page) => page.getByRole("dialog", { name: /Review/ }).first()

test("the person's task is their message, and Vector's instructions wait in a closed row without folders", async ({
  page,
}) => {
  await open(page, {})
  const message = page.locator('[data-component="user-message"]')
  await expect(message.locator('[data-slot="user-message-text"]')).toHaveText(TASK)
  const instructions = message.locator('[data-slot="user-message-brief-text"]')
  await expect(instructions).toBeHidden()
  await message.getByText("Instructions Vector added", { exact: true }).click()
  await expect(instructions).toBeVisible()
  await expect(instructions).toContainText("Inspect the repository before editing.")
  await expect(instructions).not.toContainText("/home/")
})

test("in today's design the message is as it was", async ({ page }) => {
  await open(page, {}, { on: false })
  await expect(page.locator('[data-component="user-message"]')).toContainText("Parallel Workspace engineering agent")
  await expect(page.getByText("Instructions Vector added")).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
})

test("an agent ready for review has no box that refuses, and leads to Review & merge in its line, header and menu", async ({
  page,
}) => {
  await open(page, {})
  await expect(notice(page)).toContainText("its changes wait for your review")
  await expect(box(page)).toHaveCount(0)
  await expect(page.locator('[data-chip="mode"]')).toHaveCount(0)
  await notice(page).getByRole("button", { name: "Review & merge" }).click()
  await expect(review(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(review(page)).toHaveCount(0)
  await header(page).getByRole("button", { name: "Review & merge" }).click()
  await expect(review(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(review(page)).toHaveCount(0)
  const row = page.locator(`[data-vxs-key="${CHAT}"]`).first()
  await row.hover()
  await row.getByRole("button", { name: /^More for/ }).click()
  await page.getByRole("menuitem", { name: "Review & merge" }).click()
  await expect(review(page)).toBeVisible()
})

test("a failed agent says so in the header, clear of the time, and Run again opens its new chat", async ({ page }) => {
  await open(
    page,
    { status: "failed", changedFilesCount: 0, changedFiles: [], diff: "", error: "Model unavailable" },
    { error: "Model unavailable: scripted/test-model" },
  )
  await expect(header(page).locator('[data-vxs-part="header-status"]')).toHaveText("Failed")
  const card = page.locator('[data-timeline-row="Error"] [data-component="vxs-turn-error"]')
  await page.locator('[data-component="user-message"]').hover()
  const [time, error] = await Promise.all([
    page.locator('[data-slot="user-message-copy-wrapper"]').boundingBox(),
    card.boundingBox(),
  ])
  expect(time!.y + time!.height).toBeLessThanOrEqual(error!.y)
  await page.evaluate(() => {
    const fake = window as unknown as {
      agentSession: { record: Record<string, unknown> }
      api: { parallelWorkspaces: Record<string, unknown> }
    }
    fake.api.parallelWorkspaces.run = async (id: string) => {
      const record = fake.agentSession.record
      Object.assign(record, { status: "queued", revision: Number(record.revision) + 1, ran: id })
      setTimeout(
        () =>
          Object.assign(record, {
            status: "editing",
            agentSessionId: "ses_installer",
            revision: Number(record.revision) + 1,
          }),
        500,
      )
      return structuredClone(record)
    }
  })
  await notice(page).getByRole("button", { name: "Run again" }).click()
  await expect(page).toHaveURL(/\/session\/ses_installer/)
  await expect(notice(page)).toContainText("without asking you first")
  await expect(notice(page).getByRole("button", { name: "Stop" })).toBeVisible()
})
