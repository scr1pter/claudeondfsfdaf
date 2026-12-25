// The Context pane, the screen for a session that is gone and the note in a subagent's session (U34A). With the flag
// off, today's Context tab and today's not-found block are untouched.
// Run: bunx playwright test e2e/signature/session-context.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, NOW, projects, WARN_ID } from "../tools/signature-scenarios/base"
import scenario, { CHILD_ROUTE, GONE_ID, goneRoute, OWN } from "../tools/signature-scenarios/session-context"
import { seedSignature } from "./flag"

type Input = {
  on?: boolean
  route?: string
  options?: Parameters<typeof scenario>[0]
  size?: { width: number; height: number }
  sidebar?: number
  storage?: Record<string, string>
  events?: () => unknown[]
  /** The conversation's messages come once it is done. */
  read?: Promise<void>
  /**
   * The messages before the first page come once it is done. The app also reads them by itself where the first page does
   * not fill the chat, and it does not yet while the text of its messages is being drawn.
   */
  older?: Promise<void>
}

async function load(page: Page, input: Input = {}) {
  const inner = scenario({ header: true, ...input.options })
  const setup = input.events
    ? { ...inner, mock: { ...inner.mock, events: () => [...(inner.mock.events?.() ?? []), ...input.events!()] } }
    : inner
  await page.setViewportSize(input.size ?? { width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (input.read)
    await page.route(/\/message\?/, async (route) => {
      await input.read
      await route.fallback()
    })
  if (input.older)
    await page.route(/\/message\?/, async (route) => {
      if (new URL(route.request().url()).searchParams.has("before")) await input.older
      await route.fallback()
    })
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
      ...input.storage,
    },
  })
  await page.goto(input.route ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const pane = (page: Page) => page.locator("[data-vxs-context]")
const part = (page: Page, name: string) => pane(page).getByRole("listitem", { name })
const compact = (page: Page) => pane(page).getByRole("button", { name: /^Compact/ })
const ring = (page: Page) => page.getByRole("button", { name: "View context usage", exact: true })
const closePane = (page: Page) => page.locator("#review-panel").getByRole("button", { name: "Close panel" }).click()
const popup = (page: Page) => page.getByRole("dialog", { name: "Context" })
const details = (page: Page) => pane(page).getByRole("button", { name: "Session details" })
const fact = (page: Page, name: string) =>
  pane(page)
    .locator("dl > div")
    .filter({ has: page.locator("dt", { hasText: new RegExp(`^${name}$`) }) })
    .locator("dd")

async function openPane(page: Page, input: Input = {}) {
  await load(page, input)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Context" }).click()
  await expect(pane(page)).toBeVisible()
}

/** Reading back in the chat loads the older messages. */
async function loadAll(page: Page) {
  await page.mouse.move(620, 450)
  await expect
    .poll(
      async () => {
        await page.mouse.wheel(0, -400)
        return fact(page, "Messages").textContent()
      },
      { intervals: [100] },
    )
    .toBe("14")
}

/** Counts the requests Compact now sends, and answers each: with 200, once `answer` lets it. */
async function countSummaries(page: Page, answer: () => Promise<number> = async () => 200) {
  const sent: unknown[] = []
  await page.route(new RegExp(`/session/${WARN_ID}/summarize(?:\\?|$)`), async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    sent.push(route.request().postDataJSON())
    return route.fulfill({
      status: await answer(),
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "true",
    })
  })
  return sent
}

test("the pane says how full the context is, what fills it and what the session used", async ({ page }) => {
  await openPane(page)
  await expect(page.locator('#review-panel [data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "context")
  await expect(pane(page).getByText("From the latest turn · Codium Auto")).toBeVisible()
  await expect(pane(page).getByRole("img", { name: "38% of context used" })).toBeVisible()
  await expect(
    pane(page).getByRole("list", { name: "What fills the context window" }).getByRole("listitem"),
  ).toHaveText(["System and tools9%", "Memory4%", "Conversation15%", "Files read7%", "Tool output3%", "Free62%"])
  await expect(part(page, "Files read, 7% of the context window")).toBeVisible()
  await expect(fact(page, "Usage")).toHaveText("38%")
  await expect(fact(page, "Messages")).toHaveText("14")
  await expect(fact(page, "Cost")).toHaveText("Codium")
  await expect(pane(page).getByText("Codium sessions count toward your plan, not a bill.")).toBeVisible()
  // The ring under the typing bar leads here too, by its pop-up's "Session details".
  await closePane(page)
  await expect(pane(page)).toHaveCount(0)
  await ring(page).click()
  await popup(page).getByRole("button", { name: "Session details" }).click()
  await expect(pane(page)).toBeVisible()
})

test("until the conversation is read, the pane does not say that it is empty", async ({ page }) => {
  const read = Promise.withResolvers<void>()
  await openPane(page, { read: read.promise })
  await expect(pane(page)).toContainText("Loading messages")
  await expect(pane(page)).not.toContainText("Nothing to summarise yet.")
  await expect(fact(page, "Messages")).toHaveText("—")
  read.resolve()
  await expect(fact(page, "Messages")).toHaveText(/^\d+\+?$/)
  await expect(pane(page)).not.toContainText("Loading messages")
})

test("a subagent's page reads the conversation above it, also when one message of it came before", async ({ page }) => {
  const ABOVE = "ses_recheck"
  const reads: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === `/session/${ABOVE}/message`) reads.push(request.url())
  })
  const info = {
    id: "msg_9_stray",
    sessionID: ABOVE,
    role: "user",
    agent: "build",
    model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    time: { created: NOW },
  }
  const event = (type: string, properties: unknown) => ({
    directory: projects[0]!.directory,
    payload: { type, properties },
  })
  const above = scenario().mock.sessions.find((session) => session.id === ABOVE)!
  await load(page, {
    // The new title comes after the message, so it says when that is here.
    events: () => [
      event("message.updated", { sessionID: ABOVE, info }),
      event("session.updated", { sessionID: ABOVE, info: { ...above, title: "Its message is here" } }),
    ],
  })
  await expect(page.getByText("Its message is here").first()).toBeVisible()
  expect(reads).toHaveLength(0)
  // In the app, without a new start: what the event brought stays.
  await page.evaluate((route) => {
    history.pushState(null, "", route)
    dispatchEvent(new PopStateEvent("popstate"))
  }, CHILD_ROUTE)
  await expect(page).toHaveURL(/ses_swarm2/)
  await expect.poll(() => reads.length).toBeGreaterThan(0)
})

test("with an engine that measures, the ring and the pane show its numbers", async ({ page }) => {
  await openPane(page, { options: { measured: {} } })
  await page.getByRole("button", { name: "View context usage" }).hover()
  await expect(page.getByRole("tooltip")).toContainText("Context50% used")
  await expect(pane(page).getByText("50% of context used")).toBeVisible()
  await expect(fact(page, "Usage")).toHaveText("50%")
  // Rules, tools and MCP servers are the board's "System and tools". Of the tools' 20%, 14 of 20 parts are files read.
  await expect(pane(page).locator('[data-slot="part"]')).toHaveText([
    "System and tools11%",
    "Memory3%",
    "Conversation16%",
    "Files read14%",
    "Tool output6%",
    "Kept free for auto-compact16%",
    "Free34%",
  ])
  await expect(pane(page).getByText("Vector compacts on its own when the conversation nears the limit.")).toBeVisible()
})

test("the engine's word on auto-compact counts, not the app's own", async ({ page }) => {
  await openPane(page, { options: { measured: { compact: { auto: true, at: 90_000, reserved: 0 }, free: 0 } } })
  await expect(pane(page)).toContainText("That can be well before the model’s limit.")
})

test("Auto-compact that the engine says is off is not promised, and all that is left is free", async ({ page }) => {
  await openPane(page, { options: { measured: { compact: { auto: false, reserved: 0 }, free: 100_000 } } })
  await expect(pane(page)).toContainText("Auto-compact is off.")
  await expect(pane(page)).not.toContainText("Kept free")
  await expect(part(page, "Free")).toContainText("50%")
})

test("after a compaction the engine's estimate of the new size is shown as one", async ({ page }) => {
  await openPane(page, {
    options: {
      compacted: 3,
      measured: { state: "estimated", tokens: 20_000, free: 148_000, groups: [{ key: "summary", tokens: 20_000 }] },
    },
  })
  await expect(pane(page)).toContainText("10% of context used")
  await expect(pane(page)).toContainText(/Compacted .+ ago\./)
  await expect(pane(page)).toContainText("This size is an estimate until the next reply.")
  await expect(part(page, "Conversation")).toContainText("10%")
})

test("messages that were undone do not count", async ({ page }) => {
  await openPane(page, { options: { undone: 0 } })
  await expect(pane(page)).toContainText("Nothing measured yet")
  await expect(pane(page)).toContainText("After the first reply, this shows what fills the context.")
})

test("a compaction that was undone is not one any more", async ({ page }) => {
  await openPane(page, { options: { compacted: 3, undone: 14, measured: {} } })
  await expect(pane(page).getByText("50% of context used")).toBeVisible()
  await expect(pane(page)).not.toContainText("Compacted")
  // Not "Nothing new to summarise yet." either: the button waits for the rolled back messages, as it says.
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await expect(compact(page)).toHaveAccessibleDescription("Available when no messages are rolled back.")
})

test("files read are only told apart from other tool output once every message is loaded", async ({ page }) => {
  const older = Promise.withResolvers<void>()
  await openPane(page, { options: { paged: true, measured: {} }, older: older.promise })
  await expect(part(page, "Tool calls and results, 20%")).toBeVisible()
  await expect(pane(page)).not.toContainText("Files read")
  await expect(pane(page)).not.toContainText("Tool output")
  older.resolve()
  await loadAll(page)
  await expect(part(page, "Files read, 14%")).toBeVisible()
  await expect(part(page, "Tool output, 6%")).toBeVisible()
  await expect(pane(page)).not.toContainText("Tool calls and results")
})

test("nor are they after a compaction, of which the old messages say nothing", async ({ page }) => {
  const groups = [
    { key: "summary" as const, tokens: 8_000 },
    { key: "results" as const, tokens: 12_000 },
    { key: "files" as const, tokens: 4_000 },
  ]
  await openPane(page, {
    options: { compacted: 3, measured: { state: "estimated", tokens: 24_000, free: 144_000, groups } },
  })
  await expect(pane(page).locator('[data-slot="part"]')).toHaveText([
    "Conversation4%",
    "Attached files2%",
    "Tool calls and results6%",
    "Kept free for auto-compact16%",
    "Free72%",
  ])
})

test("more in use than the window: the parts are shares of what is in use, and nothing is made up", async ({
  page,
}) => {
  const groups = [
    { key: "system" as const, tokens: 20_000 },
    { key: "prompts" as const, tokens: 200_000 },
  ]
  await openPane(page, {
    options: { measured: { tokens: 220_000, free: 0, compact: { auto: false, reserved: 0 }, groups } },
  })
  await expect(pane(page)).toContainText("110% of context used")
  await expect(pane(page).locator('[data-slot="part"]')).toHaveText([
    "System and tools9%",
    "Conversation91%",
    "Files read0%",
    "Tool output0%",
    "Free0%",
  ])
})

test("a size the engine could only estimate says so without a compaction too", async ({ page }) => {
  await openPane(page, { options: { measured: { state: "estimated" } } })
  await expect(pane(page)).toContainText("nears the limit. This size is an estimate until the next reply.")
})

test("and with auto-compact off", async ({ page }) => {
  await openPane(page, { options: { measured: { state: "estimated", compact: { auto: false, reserved: 0 } } } })
  await expect(pane(page)).toContainText("Auto-compact is off. This size is an estimate until the next reply.")
})

test("right after an undo, a measurement of a reply that is gone tells no files read", async ({ page }) => {
  await openPane(page, { options: { undone: 12, measured: {} } })
  await expect(part(page, "Tool calls and results, 20%")).toBeVisible()
  await expect(pane(page)).not.toContainText("Files read")
})

test("Compact now runs today's compact command, by mouse and from the keyboard", async ({ page }) => {
  await openPane(page)
  const sent = await countSummaries(page)
  await compact(page).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ providerID: "vector-plan", modelID: "vector/codium-auto" })
  await details(page).focus()
  await page.keyboard.press("Tab")
  await expect(pane(page).getByRole("region", { name: "Context" })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(compact(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.length).toBe(2)
  // It takes the next press once the engine has answered the last one.
  await expect(compact(page)).not.toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Space")
  await expect.poll(() => sent.length).toBe(3)
})

test("Compact now is sent once while the engine has not answered, and a request that failed is said", async ({
  page,
}) => {
  await openPane(page)
  const engine: { answer?: (status: number) => void } = {}
  const sent = await countSummaries(page, () => new Promise((resolve) => (engine.answer = resolve)))
  await compact(page).dblclick()
  await expect(compact(page)).toHaveText("Compacting")
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await compact(page).click({ force: true })
  // The pane drawn anew still knows.
  await closePane(page)
  await expect(pane(page)).toHaveCount(0)
  await ring(page).click()
  await popup(page).getByRole("button", { name: "Session details" }).click()
  await expect(compact(page)).toHaveText("Compacting")
  await compact(page).click({ force: true })
  await page.waitForTimeout(500)
  expect(sent).toHaveLength(1)
  engine.answer!(500)
  await expect(compact(page)).toHaveText("Compact now")
  await expect(compact(page)).toHaveAccessibleDescription("Couldn’t compact the conversation. Try again.")
  await expect(pane(page).getByRole("status")).toHaveText("Couldn’t compact the conversation. Try again.")
  await compact(page).click()
  await expect.poll(() => sent.length).toBe(2)
  await expect(compact(page)).toHaveAccessibleDescription("Summarises the conversation so far to free space.")
})

test("Compacting ends with the summary, not with the run that goes on, and a cut request is no failure then", async ({
  page,
}) => {
  const events: unknown[] = []
  const push = (type: string, properties: unknown) =>
    events.push({ directory: projects[0]!.directory, payload: { type, properties } })
  await openPane(page, { events: () => events.splice(0) })
  const engine: { cut?: () => void } = {}
  await page.route(new RegExp(`/session/${WARN_ID}/summarize(?:\\?|$)`), async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await new Promise<void>((resolve) => (engine.cut = resolve))
    return route.abort()
  })
  await compact(page).click()
  await expect(compact(page)).toHaveText("Compacting")
  await expect.poll(() => engine.cut !== undefined).toBe(true)
  const after = scenario({ header: true, compacted: 0 }).mock.pageMessages(WARN_ID, 100).items.slice(-2) as {
    info: { id: string; time: object }
  }[]
  push("session.status", { sessionID: WARN_ID, status: { type: "busy" } })
  for (const message of after) push("message.updated", { info: message.info })
  await expect(compact(page)).toHaveText("Compact now")
  await expect(compact(page)).toHaveAccessibleDescription("Available when the run is done.")
  await expect(pane(page).getByText(/^Compacted/)).toBeVisible()
  engine.cut!()
  await page.waitForTimeout(500)
  push("session.status", { sessionID: WARN_ID, status: { type: "idle" } })
  // Not that it failed: the summary is there, and nothing came after it.
  await expect(compact(page)).toHaveAccessibleDescription("Nothing new to summarise yet.")
})

test("after a compaction the old size says so until a reply was measured", async ({ page }) => {
  await openPane(page, { options: { compacted: 5, after: "prompt", status: "busy" } })
  await expect(fact(page, "Usage")).toHaveText("38%")
  await expect(pane(page).getByText(/^Compacted .+ The next reply shows the new size\.$/)).toBeVisible()
  // It was so when the pane opened: nothing to read out.
  await expect(pane(page).getByRole("status")).toBeEmpty()
})

test("the first measured reply after a compaction shows the new size and the button is back", async ({ page }) => {
  await openPane(page, { options: { compacted: 5, after: "reply" } })
  await expect(fact(page, "Usage")).toHaveText("15%")
  await expect(pane(page).getByText(/^Compacted/)).toHaveCount(0)
  await expect(compact(page)).not.toHaveAttribute("aria-disabled", "true")
})

test("replies without a size after a compaction do not promise that the next one has it", async ({ page }) => {
  await openPane(page, { options: { compacted: 5, after: "unsized" } })
  await expect(fact(page, "Usage")).toHaveText("38%")
  await expect(pane(page).getByText(/^Compacted .+ The replies since then came without their size\.$/)).toBeVisible()
  await expect(pane(page).getByText("The next reply shows the new size.")).toHaveCount(0)
  await expect(compact(page)).not.toHaveAttribute("aria-disabled", "true")
})

test("a command the person ran themselves after a compaction is not a reply without a size", async ({ page }) => {
  await openPane(page, { options: { compacted: 5, after: "shell" } })
  await expect(pane(page).getByText(/^Compacted .+ The next reply shows the new size\.$/)).toBeVisible()
})

test("a compacted session of which only the summary is loaded does not say that nothing happened", async ({ page }) => {
  await openPane(page, { options: { compacted: 180, paged: true }, older: new Promise(() => {}) })
  await expect(pane(page).getByRole("img", { name: "Not measured since the compaction" })).toBeVisible()
  await expect(pane(page).getByText(/^Compacted/)).toBeVisible()
  await details(page).click()
  await expect(fact(page, "Model")).toHaveText("Unavailable")
  await expect(fact(page, "Provider")).toHaveText("Unavailable")
})

test("Compact now waits, says why and stays in reach of the keyboard while the agent works", async ({ page }) => {
  await openPane(page, { options: { status: "busy" } })
  const sent = await countSummaries(page)
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await expect(compact(page)).toHaveAccessibleDescription("Available when the run is done.")
  await compact(page).focus()
  await expect(compact(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await compact(page).click({ force: true })
  // The command itself would have sent it by now.
  await page.waitForTimeout(500)
  expect(sent).toHaveLength(0)
})

test("Compact now waits and says why while messages are rolled back", async ({ page }) => {
  await openPane(page, { options: { undone: 12 } })
  const sent = await countSummaries(page)
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await expect(compact(page)).toHaveAccessibleDescription("Available when no messages are rolled back.")
  await compact(page).focus()
  await page.keyboard.press("Enter")
  await compact(page).click({ force: true })
  // What the presses send comes before this one.
  await page.evaluate((path) => fetch(path, { method: "POST", body: '"last"' }), `/session/${WARN_ID}/summarize`)
  expect(sent).toEqual(["last"])
})

for (const on of [true, false])
  test(`/compact and its command are off while messages are rolled back, ${on ? "in the new design" : "with the switch off"}`, async ({
    page,
  }) => {
    await load(page, { on, options: { undone: 12 } })
    const sent = await countSummaries(page)
    const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    await box.click()
    await page.keyboard.type("/")
    // Redo is there only while something is rolled back.
    await expect(page.locator('[data-slash-id="session.redo"]')).toBeVisible()
    await expect(page.locator('[data-slash-id="session.compact"]')).toHaveCount(0)
    await page.keyboard.type("compact")
    await expect(box).toHaveText("/compact")
    await expect(page.locator('[data-slash-id="session.compact"]')).toHaveCount(0)
    if (!on) return
    // Sent without the list, the new design says that it is not there and keeps the words.
    await page.keyboard.press("Escape")
    await page.keyboard.press("Enter")
    await expect(page.getByText("/compact isn’t available here.")).toBeVisible()
    await expect(box).toHaveText("/compact")
    expect(sent).toHaveLength(0)
  })

test("a session that was just compacted says so, keeps the last measured size and does not offer it again", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(NOW))
  await openPane(page, { options: { compacted: 0 } })
  await expect(pane(page).getByText(/^Compacted just now\. The summary keeps what this session needs\./)).toBeVisible()
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await expect(compact(page)).toHaveAccessibleDescription("Nothing new to summarise yet.")
  // The summary's own size is neither the old context's nor the new one's.
  await expect(pane(page).getByRole("img", { name: "38% of context used" })).toBeVisible()
  await expect(part(page, "Conversation, 15%")).toBeVisible()
  await expect(fact(page, "Usage")).toHaveText("38%")
  await expect(fact(page, "Messages")).toHaveText("16")
})

test("while the conversation is being compacted the button says so and does not start a second one", async ({
  page,
}) => {
  await openPane(page, { options: { compacted: 0, status: "busy" } })
  const sent = await countSummaries(page)
  await expect(compact(page)).toHaveText("Compacting")
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await compact(page).click({ force: true })
  await page.waitForTimeout(500)
  expect(sent).toHaveLength(0)
  await expect(pane(page).getByText(/^Compacted/)).toHaveCount(0)
})

test("a compaction that ends while the pane is open is told to a screen reader", async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW))
  await openPane(page, { options: { compacted: -1 } })
  await expect(pane(page).getByRole("status")).toHaveText("The conversation was compacted.")
})

test("Auto-compact turned off is not promised", async ({ page }) => {
  await openPane(page, { options: { compaction: { auto: false } } })
  await expect(pane(page).getByText("Auto-compact is off.")).toBeVisible()
  await expect(pane(page).getByText("Vector compacts on its own")).toHaveCount(0)
  await expect(compact(page)).not.toHaveAttribute("aria-disabled", "true")
})

test("Session details opens what today's tab lists, from the keyboard, and stays open across panes", async ({
  page,
}) => {
  await openPane(page, { options: { own: "limited" } })
  await expect(details(page)).toHaveAttribute("aria-expanded", "false")
  await expect(fact(page, "Provider")).toHaveCount(0)
  await details(page).focus()
  await page.keyboard.press("Enter")
  await expect(details(page)).toHaveAttribute("aria-expanded", "true")
  await expect(details(page)).toBeFocused()
  const section = pane(page).getByRole("region", { name: "Session details" })
  await expect(section.getByRole("heading", { name: "Session details" })).toBeInViewport()
  // Only the pane scrolled, not the clipped boxes around it.
  expect(
    await pane(page).evaluate((node) => {
      const scroll = node.querySelector('[data-slot="scroll"]')!
      const moved = (item: Element | null): boolean => !!item && (item.scrollTop > 0 || moved(item.parentElement))
      return { pane: scroll.scrollTop > 0, around: moved(node) }
    }),
  ).toEqual({ pane: true, around: false })
  for (const [name, value] of [
    ["Session", "Warn on review model evidence"],
    ["Provider", "OpenRouter"],
    ["Model", OWN.name],
    ["Context limit", "200,000"],
    ["Total tokens", "100,000"],
    ["Chat input tokens", "60,000"],
    ["Chat output tokens", "10,000"],
    ["Chat reasoning tokens", "10,000"],
    ["User messages", "7"],
    ["Assistant messages", "7"],
  ] as const)
    await expect(fact(page, name)).toHaveText(value)
  await expect(section.getByRole("listitem")).toHaveText([
    "Input 60.0%",
    "Output 10.0%",
    "Reasoning 10.0%",
    "Cache 20.0%",
  ])
  await expect(section.getByText("No recorded runs yet for this task type.")).toBeVisible()

  // Another pane in front, then back.
  const scroll = pane(page).getByRole("region", { name: "Context" })
  await scroll.evaluate((node) => node.scrollTo({ top: 200 }))
  await page.waitForTimeout(300)
  await page
    .locator('#review-panel [data-vxs-part="panel-strip"]')
    .getByRole("button", { name: "Open a panel" })
    .click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Changes" }).click()
  await expect(pane(page)).toHaveCount(0)
  await page
    .locator('#review-panel [data-vxs-part="panel-strip"]')
    .getByRole("tab", { name: /Context/ })
    .click()
  await expect(details(page)).toHaveAttribute("aria-expanded", "true")
  await expect.poll(() => scroll.evaluate((node) => node.scrollTop)).toBe(200)

  await details(page).click()
  await expect(section).toHaveCount(0)
})

test("a model with its own price shows dollars and no plan note", async ({ page }) => {
  await openPane(page, { options: { own: "limited" } })
  await expect(fact(page, "Cost")).toHaveText("$0.21")
  await expect(pane(page).getByText("Codium sessions count toward your plan")).toHaveCount(0)
})

test("Codium shows percentages only: no tokens, no dollars, no context size", async ({ page }) => {
  await openPane(page)
  await details(page).click()
  await expect(fact(page, "Tokens")).toHaveText("Codium")
  await expect(fact(page, "Provider")).toHaveText("Vector Codium")
  await expect(fact(page, "Context limit")).toHaveCount(0)
  // Nothing was recorded for the whole chat, so the mix is the latest turn's and not four times 0%.
  await expect(pane(page).getByRole("region", { name: "Session details" }).getByRole("listitem")).toHaveText([
    "Input 97.4%",
    "Output 0.3%",
    "Reasoning 0.0%",
    "Cache 2.4%",
  ])
  const words = await pane(page).evaluate((node) =>
    [
      node.textContent,
      ...Array.from(node.querySelectorAll("[title], [aria-label]")).flatMap((item) => [
        item.getAttribute("title"),
        item.getAttribute("aria-label"),
      ]),
    ].join("\n"),
  )
  expect(words).not.toMatch(/\$|\d,\d{3}|\d+(?:\.\d+)?k\b|\d+ tokens/i)
})

test("a session with no messages says that nothing was measured", async ({ page }) => {
  await openPane(page, { options: { messages: 0 } })
  await expect(pane(page).getByRole("img", { name: "Nothing measured yet" })).toBeVisible()
  await expect(pane(page).getByText("After the first reply, this shows what fills the context.")).toBeVisible()
  await expect(pane(page).getByRole("list")).toHaveCount(0)
  await expect(compact(page)).toHaveAttribute("aria-disabled", "true")
  await expect(fact(page, "Messages")).toHaveText("0")
  await details(page).click()
  await expect(fact(page, "Model")).toHaveText("No model selected")
  await expect(pane(page).getByText("Chat usage breakdown")).toHaveCount(0)
})

test("a model that lists no context size gives shares of what is in use", async ({ page }) => {
  await openPane(page, { options: { own: "unlimited" } })
  await expect(pane(page).getByRole("img", { name: "This model lists no context size" })).toBeVisible()
  await expect(part(page, "Conversation, 39% of what is in use")).toBeVisible()
  await expect(part(page, "Free")).toHaveCount(0)
  await expect(fact(page, "Usage")).toHaveText("—")
})

test("a model that is no longer in the list is not said to list no size", async ({ page }) => {
  await openPane(page, { options: { own: "removed" } })
  await expect(pane(page).getByRole("img", { name: "Context size not known" })).toBeVisible()
  await expect(part(page, "Conversation, 39% of what is in use")).toBeVisible()
})

test("replies without a size do not read as a session that has none", async ({ page }) => {
  await openPane(page, { options: { own: "limited", tokens: 0 } })
  await expect(pane(page).getByText("The replies so far came without their size.")).toBeVisible()
  await expect(pane(page).getByText("After the first reply")).toHaveCount(0)
  await details(page).click()
  await expect(fact(page, "Model")).toHaveText("Unavailable")
  await expect(fact(page, "Provider")).toHaveText("Unavailable")
})

test("a configured size to compact at is not called the limit", async ({ page }) => {
  await openPane(page, { options: { compaction: { max_context: 64_000 } } })
  await expect(
    pane(page).getByText("Vector compacts on its own. That can be well before the model’s limit."),
  ).toBeVisible()
})

test("a model that costs more past 200,000 tokens compacts before that, and the pane says so", async ({ page }) => {
  await openPane(page, { options: { own: "tiered" } })
  await expect(pane(page).getByText("That can be well before the model’s limit.")).toBeVisible()
})

test("a reserve of half the window is not called the limit either", async ({ page }) => {
  await openPane(page, { options: { own: "limited", compaction: { reserved: 100_000 } } })
  await expect(pane(page).getByText("That can be well before the model’s limit.")).toBeVisible()
})

for (const [own, compaction] of [
  ["large", { max_context: 0 }],
  ["large", { reserved: 30_000 }],
  ["limited", { max_context: 300_000 }],
  ["wide", undefined],
] as const)
  test(`a ${own} model compacts near its limit with ${JSON.stringify(compaction ?? {})}`, async ({ page }) => {
    await openPane(page, { options: { own, compaction } })
    await expect(
      pane(page).getByText("Vector compacts on its own when the conversation nears the limit."),
    ).toBeVisible()
  })

test("a very large model is not promised to compact near its limit", async ({ page }) => {
  await openPane(page, { options: { own: "large" } })
  await expect(pane(page).getByRole("img", { name: "8% of context used" })).toBeVisible()
  await expect(
    pane(page).getByText("Vector compacts on its own. That can be well before the model’s limit."),
  ).toBeVisible()
})

test("messages that fill the whole estimate leave no made-up row for the system", async ({ page }) => {
  await openPane(page, { options: { tokens: 30_000 } })
  await expect(part(page, "Conversation")).toBeVisible()
  await expect(part(page, "System and tools")).toHaveCount(0)
  const shares = await pane(page).locator('[data-slot="part"] [data-slot="percent"]').allTextContents()
  expect(shares.reduce((sum, text) => sum + parseInt(text), 0)).toBe(100)
})

test("a long session names the messages that are not loaded, and settles once they are", async ({ page }) => {
  const older = Promise.withResolvers<void>()
  await openPane(page, { options: { paged: true }, older: older.promise })
  await expect(part(page, "System, tools and earlier messages")).toBeVisible()
  await expect(fact(page, "Messages")).toHaveText("2+")
  await expect(fact(page, "Usage")).toHaveText("38%")
  await details(page).click()
  await expect(fact(page, "User messages")).toHaveText("1+")
  await expect(fact(page, "Assistant messages")).toHaveText("1+")
  await details(page).click()
  older.resolve()
  await loadAll(page)
  await expect(part(page, "Memory, 4%")).toBeVisible()
  await expect(part(page, "System and tools, 9%")).toBeVisible()
})

test("a very long title and system prompt stay inside the pane at every width", async ({ page }) => {
  const title = `${"Keep every word of this title ".repeat(8)}${"withoutaspace".repeat(20)}`
  await openPane(page, {
    options: { title, system: "Follow the rules. ".repeat(10_000) },
    sidebar: 228,
    size: { width: 1520, height: 900 },
  })
  await details(page).click()
  await expect(fact(page, "Session")).toHaveText(title)
  const inside = () =>
    pane(page).evaluate((node) => {
      const edge = node.getBoundingClientRect()
      const scroll = node.querySelector('[data-slot="scroll"]')!
      return (
        scroll.scrollWidth <= scroll.clientWidth &&
        Array.from(node.querySelectorAll("dt, dd, p, [data-slot=part] > *, button")).every((item) => {
          const box = item.getBoundingClientRect()
          const next = item.nextElementSibling?.getBoundingClientRect()
          // In a row the words stop before what stands beside them, and the row is as high as they are.
          const row = item.closest("[data-slot=part], dl > div")
          return (
            box.left >= edge.left &&
            box.right <= edge.right + 0.5 &&
            item.scrollWidth <= item.clientWidth + 1 &&
            (!row || !next || next.width === 0 || box.right <= next.left + 0.5) &&
            (!row || row.scrollHeight <= row.clientHeight)
          )
        })
      )
    })
  expect(await inside()).toBe(true)
  // The parts still add up to what is used.
  const shares = await pane(page).locator('[data-slot="part"] [data-slot="percent"]').allTextContents()
  expect(shares.reduce((sum, text) => sum + parseInt(text), 0)).toBe(100)
  await page.setViewportSize({ width: 1000, height: 700 })
  await expect.poll(inside).toBe(true)
  await page.setViewportSize({ width: 860, height: 760 })
  await expect.poll(async () => (await pane(page).boundingBox())?.width).toBeLessThan(420)
  await expect.poll(inside).toBe(true)
  await page.setViewportSize({ width: 2200, height: 1100 })
  await expect.poll(inside).toBe(true)
})

test("a session that is gone: its id and computer, and Close tab leads home when no tab holds it", async ({ page }) => {
  await load(page, { route: goneRoute() })
  const screen = page.locator("[data-vxs-session-missing]")
  await expect(screen.getByRole("heading", { name: "This session cannot be found" })).toBeVisible()
  await expect(screen.getByText("This tab points to a session that no longer exists on this server.")).toBeVisible()
  await expect(screen.getByLabel("Session ID")).toHaveText(GONE_ID)
  await expect(screen.getByText("This Mac")).toBeVisible()
  await expect(page.locator("[data-vxs-header]")).toHaveCount(1)
  await screen.getByRole("button", { name: "Close tab" }).focus()
  await page.keyboard.press("Enter")
  await expect(screen).toHaveCount(0)
  await expect.poll(() => new URL(page.url()).pathname).not.toContain(GONE_ID)
})

test("a session deleted while it is open: Close tab removes its tab and opens the one beside it", async ({ page }) => {
  const events: unknown[] = []
  await load(page, { events: () => events.splice(0) })
  await expect(page.locator("[data-vxs-header]")).toContainText("Warn on review model evidence")
  const row = page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy")
  await row.click()
  await expect(page.locator("[data-vxs-header]")).toContainText("Shorten Windows installer progress copy")
  const gone = new URL(page.url()).pathname.split("/").at(-1)!
  events.push({
    directory: projects[0]!.directory,
    payload: { type: "session.deleted", properties: { info: { id: gone, directory: projects[0]!.directory } } },
  })
  const screen = page.locator("[data-vxs-session-missing]")
  await expect(screen.getByLabel("Session ID")).toHaveText(gone)
  await expect(page.locator("[data-vxs-header]")).toHaveCount(1)
  await screen.getByRole("button", { name: "Close tab" }).click()
  await expect(screen).toHaveCount(0)
  await expect.poll(() => page.url()).toContain(WARN_ID)
})

test("the note in a subagent's session opens Background tasks and goes back to the main session", async ({ page }) => {
  await load(page, { route: CHILD_ROUTE })
  const note = page.getByRole("note").filter({ hasText: "This is a subagent. Talk to it from Background tasks." })
  const talk = note.getByRole("button", { name: "Talk to this subagent" })
  const back = note.getByRole("button", { name: "Back to main session" })
  await expect(talk).toHaveAttribute("title", "Open Background tasks to talk to Swarm worker 2")
  await expect(back).toHaveAttribute("title", "Open Recheck keyboard focus across menu reads")
  await talk.click()
  await expect(page.locator("#vector-bg-tasks")).toBeVisible()
  await back.click()
  await expect.poll(() => page.url()).toContain("ses_recheck")
})

test("back in the main session with a key, its message box has the keyboard", async ({ page }) => {
  await load(page, { route: CHILD_ROUTE })
  await page.getByRole("button", { name: "Back to main session" }).focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => page.url()).toContain("ses_recheck")
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
})

test("flag off: today's Context tab and today's not-found block", async ({ page }) => {
  await load(page, { on: false })
  await page.getByRole("button", { name: "View context usage" }).click()
  await popup(page).getByRole("button", { name: "Session details" }).click()
  await expect(page.getByText("Live task ledger")).toBeVisible()
  await expect(pane(page)).toHaveCount(0)
  await page.goto(goneRoute())
  await expect(page.getByText("This session cannot be found")).toBeVisible()
  await expect(page.locator("[data-vxs-session-missing]")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Close Tab", exact: true })).toBeVisible()
})
