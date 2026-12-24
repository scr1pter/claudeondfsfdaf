// A step that was refused its permission (U34C): its row says that it did not happen and who refused it, the count of
// what was explored leaves it out, and a turn that the denial ended says so where it stopped.
// Run: bunx playwright test e2e/signature/denied-step.spec.ts
import { expect, test, type Page } from "@playwright/test"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import scenario, { installScenario, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

type Item = { info: Record<string, unknown> & { id: string }; parts: Record<string, unknown>[] }
type Step = [tool: string, input: Record<string, unknown>, error?: string]

const denied = new PermissionV1.RejectedError().message
const read = { filePath: "packages/app/main.py" }

/** The open session with one turn of these steps, and a reply after it if the turn went on. */
async function open(
  page: Page,
  steps: Step[],
  input: {
    on?: boolean
    reply?: string
    busy?: boolean
    /** The turn ended with this error. */
    error?: string
    /** The context was full too: the engine compacts on its own and lets the model go on. */
    compacted?: boolean
  } = {},
) {
  const setup = scenario({ status: input.busy ? "busy" : "idle" })
  const [user, assistant] = (setup.mock.pageMessages(WARN_ID, 100) as { items: Item[] }).items as [Item, Item]
  const time = { start: 1, end: 2 }
  const turn = {
    info: input.error
      ? { ...assistant.info, error: { name: "UnknownError", data: { message: input.error } } }
      : assistant.info,
    parts: steps.map(([tool, state, error], index) => ({
      id: `prt_b_${index}`,
      sessionID: WARN_ID,
      messageID: assistant.info.id,
      type: "tool",
      callID: `call_b_${index}`,
      tool,
      state: error
        ? { status: "error", input: state, error, time }
        : { status: "completed", input: state, output: "x", title: "", metadata: {}, time },
    })),
  }
  const reply = {
    info: { ...assistant.info, id: "msg_1002_assistant" },
    parts: [{ id: "prt_c_text", sessionID: WARN_ID, messageID: "msg_1002_assistant", type: "text", text: input.reply }],
  }
  const compaction = {
    info: { ...user.info, id: "msg_1003_user" },
    parts: [{ id: "prt_d", sessionID: WARN_ID, messageID: "msg_1003_user", type: "compaction", auto: true }],
  }
  setup.mock.pageMessages = (id) => ({
    items:
      id === WARN_ID ? [user, turn, ...(input.reply ? [reply] : []), ...(input.compacted ? [compaction] : [])] : [],
  })
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: input.on ?? true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const group = page.locator('[data-component="context-tool-group-trigger"]')
  const counts = group.locator('[data-slot="tool-count-summary-item"][data-active="true"]')
  return {
    group,
    counts,
    // The digits of a count roll, so its number is read from its name.
    said: () =>
      counts.evaluateAll((items) =>
        items.map((item) => {
          const word = item.querySelector('[data-slot="tool-count-label-word"]')!
          return `${item.querySelector('[data-component="animated-number"]')!.getAttribute("aria-label")}${word.textContent}`
        }),
      ),
    rows: page.locator('[data-slot="context-tool-group-item"]'),
    failed: page.locator('[data-kind="tool-error-card"]'),
    ending: page.getByRole("note").filter({ hasText: "Vector stopped this turn" }),
  }
}

test("a denied read says so, is not counted, and the turn says that it stopped there", async ({ page }) => {
  const app = await open(page, [["read", read, denied]])
  await expect(app.group).toContainText("Not read: you denied it")
  await expect(app.group).toContainText("main.py")
  await expect(app.group).not.toContainText("Explored")
  await expect(app.counts).toHaveCount(0)
  await app.group.click()
  await expect(app.rows).toHaveCount(1)
  await expect(app.rows).toContainText("Not read: you denied it")
  await expect(app.rows).toContainText("main.py")
  await expect(app.ending).toHaveText("You denied a step · Vector stopped this turn")
})

test("beside steps that went through, only those are counted and the denied one is named", async ({ page }) => {
  const app = await open(page, [
    ["read", { filePath: "packages/app/a.ts" }],
    ["grep", { pattern: "evidence" }],
    ["read", read, denied],
    [
      "list",
      { path: "/etc" },
      new PermissionV1.DeniedError({ ruleset: [], permission: "list", pattern: "/etc" }).message,
    ],
  ])
  await expect(app.group).toContainText("Explored")
  await expect.poll(app.said).toEqual(["1 read", "1 search", "2 denied"])
  await app.group.click()
  await expect(app.rows).toHaveCount(4)
  await expect(app.rows.nth(0)).toContainText("a.ts")
  await expect(app.rows.nth(2)).toContainText("Not read: you denied it")
  await expect(app.rows.nth(3)).toContainText("Not listed: a permission rule denies it")
})

test("several denied steps and nothing else: nothing was explored", async ({ page }) => {
  const app = await open(page, [
    ["read", read, denied],
    ["glob", { pattern: "**/*.py" }, denied],
  ])
  await expect(app.group).toContainText("Not explored")
  await expect.poll(app.said).toEqual(["2 denied"])
  await app.group.click()
  await expect(app.rows.nth(1)).toContainText("Not searched: you denied it")
})

test("a denied command says so with the command, and the turn names it", async ({ page }) => {
  const app = await open(page, [["bash", { command: "pnpm install", description: "Install" }, denied]])
  await expect(app.failed).toContainText("Not run: you denied it")
  await expect(app.failed).toContainText("pnpm install")
  await expect(app.failed).not.toContainText("The user rejected")
  await expect(app.ending).toHaveText("You denied the command · Vector stopped this turn")
})

test("a step nobody answered in time, a rule's refusal and a plain failure are not called yours", async ({ page }) => {
  const app = await open(page, [
    ["bash", { command: "one" }, new PermissionV1.CorrectedError({ feedback: "No one answered in time." }).message],
    ["webfetch", { url: "https://example.com" }, 'A permission rule denies webfetch "*". Do not retry it.'],
    ["bash", { command: "two" }, "The command failed to start"],
  ])
  await expect(app.failed.nth(0)).toContainText("Not run: it was declined")
  await expect(app.failed.nth(1)).toContainText("Not fetched: a permission rule denies it")
  await expect(app.failed.nth(2)).toContainText("The command failed to start")
  await expect(page.locator("body")).not.toContainText("you denied it")
  await expect(app.ending).toHaveCount(0)
})

test("a turn that went on after the denial, or still works, does not say that it stopped", async ({ page }) => {
  const app = await open(page, [["read", read, denied]], { reply: "I can answer that without the file." })
  await expect(page.getByText("I can answer that without the file.")).toBeVisible()
  await expect(app.group).toContainText("Not read: you denied it")
  await expect(app.ending).toHaveCount(0)
})

test("a denial that also filled the context is followed by a compaction, and Vector goes on", async ({ page }) => {
  const app = await open(page, [["bash", { command: "pnpm install" }, denied]], { compacted: true })
  await expect(page.getByText("Session compacted")).toBeVisible()
  await expect(app.failed).toContainText("Not run: you denied it")
  await expect(app.ending).toHaveCount(0)
})

test("while the turn works on after a rule's refusal, the row does not say that the file is being read", async ({
  page,
}) => {
  const app = await open(page, [["read", read, 'A permission rule denies read "x". Do not retry it.']], { busy: true })
  await expect(app.group).toContainText("Not read: a permission rule denies it")
  await expect(app.group).not.toContainText("Exploring")
  await expect(app.group.locator("[data-pending]")).toHaveCount(0)
})

test("a denied question whether to go on repeating itself ends the turn with the same line, not an error", async ({
  page,
}) => {
  const app = await open(page, [["bash", { command: "pnpm test" }, "Tool execution aborted"]], { error: denied })
  await expect(app.ending).toHaveText("You denied a step · Vector stopped this turn")
  await expect(page.locator("body")).not.toContainText("The user rejected")
})

test("a denied subagent, and a batch of them, say so with their names", async ({ page }) => {
  const task = { subagent_type: "general", prompt: "x" }
  const app = await open(page, [
    ["task", { ...task, description: "Review the diff" }, denied],
    [
      "task",
      {
        tasks: [
          { ...task, description: "Check the docs" },
          { ...task, description: "Check the tests" },
        ],
      },
      denied,
    ],
  ])
  await expect(app.failed.nth(0)).toContainText("Not run: you denied it")
  await expect(app.failed.nth(0)).toContainText("Review the diff")
  await expect(app.failed.nth(1)).toContainText("Check the docs, Check the tests")
  await expect(page.locator(".vector-task-chip")).toHaveCount(0)
  await expect(page.locator("body")).not.toContainText("The user rejected")
})

test("beside a subagent that did start, the chip stays and stands for both", async ({ page }) => {
  const task = { subagent_type: "general", prompt: "x" }
  const app = await open(page, [
    ["task", { ...task, description: "Review the diff" }, denied],
    ["task", { ...task, description: "Check the docs" }],
  ])
  await expect(page.locator(".vector-task-chip")).toHaveCount(1)
  await expect(page.locator(".vector-task-chip")).toContainText("Review the diff, Check the docs")
  await expect(app.failed).toHaveCount(0)
  await expect(app.ending).toHaveText("You denied a step · Vector stopped this turn")
})

test("a denied search names what it was for before it is unfolded", async ({ page }) => {
  const app = await open(page, [["glob", { pattern: "**/*.py" }, denied]])
  await expect(app.group).toContainText("Not searched: you denied it")
  await expect(app.group).toContainText("pattern=**/*.py")
})

test("while the turn still works, nothing says that it stopped", async ({ page }) => {
  const app = await open(page, [["bash", { command: "pnpm install" }, denied]], { busy: true })
  await expect(app.failed).toContainText("Not run: you denied it")
  await expect(app.ending).toHaveCount(0)
})

test("today's app keeps its words and its count", async ({ page }) => {
  const app = await open(
    page,
    [
      ["read", read, denied],
      ["bash", { command: "pnpm install" }, denied],
    ],
    { on: false },
  )
  await expect(app.group).toContainText("Explored")
  await expect.poll(app.said).toEqual(["1 read"])
  await expect(app.failed).toContainText("Shell")
  await expect(page.locator("body")).not.toContainText("you denied it")
  await expect(app.ending).toHaveCount(0)
})
