// One conversation open in two windows (U24A). One window sends every queue, also what was queued in the other, and the
// speed picked in either stays the newest word of the person: a pick made after a message was queued is not undone when
// that message leaves, and one made before it is.
// Run: bunx playwright test e2e/signature/queue-windows.spec.ts (CI only).
import { expect, test, type Page, type Route } from "@playwright/test"
import scenario, { installScenario, NOW, projects, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const cors = { "access-control-allow-origin": "*" }
const model = { providerID: "vector-plan", modelID: "vector/codium-auto" }
type Post = { messageID: string; agent: string; parts: { id: string; type: string; text?: string }[] }

/** `sender` was open first, so it is the one that sends. A run of `agent` works in the conversation. */
async function windows(page: Page, agent: string) {
  const setup = scenario()
  const part = (messageID: string, text: string) => [
    { id: `prt_${messageID}`, sessionID: WARN_ID, messageID, type: "text", text },
  ]
  const answer = {
    id: "msg_0002",
    sessionID: WARN_ID,
    role: "assistant",
    parentID: "msg_0001",
    agent,
    mode: agent,
    ...model,
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    path: { cwd: projects[0]!.directory, root: projects[0]!.directory },
    time: { created: NOW - 9_000 } as { created: number; completed?: number },
  }
  const messages: { info: Record<string, unknown>; parts: unknown[] }[] = [
    {
      info: { id: "msg_0001", sessionID: WARN_ID, role: "user", agent, model, time: { created: NOW - 10_000 } },
      parts: part("msg_0001", "Which providers are down?"),
    },
    { info: answer, parts: part("msg_0002", "Reading the status pages.") },
  ]
  const queues: unknown[][] = [[], []]
  const work = { busy: true }
  const sent: { window: number; agent: string }[] = []
  const push = (type: string, properties: Record<string, unknown>) =>
    queues.forEach((queue) =>
      queue.push({
        directory: projects[0]!.directory,
        payload: { type, properties: { sessionID: WARN_ID, ...properties } },
      }),
    )
  const open = async (target: Page, index: number) => {
    const mock = {
      ...setup.mock,
      eventRetry: 150,
      events: () => queues[index]!.splice(0),
      sessionStatus: () => (work.busy ? { [WARN_ID]: { type: "busy" } } : {}),
      pageMessages: ((id, limit, before) =>
        id === WARN_ID
          ? { items: messages }
          : setup.mock.pageMessages(id, limit, before)) as typeof setup.mock.pageMessages,
    }
    await target.setViewportSize({ width: 1520, height: 900 })
    await target.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
    await installScenario(target, { ...setup, mock }, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await target.route(new RegExp(`/session/${WARN_ID}/prompt_async(\\?|$)`), (route: Route) => {
      if (route.request().method() !== "POST") return route.fallback()
      const body: Post = route.request().postDataJSON()
      const info = {
        id: body.messageID,
        sessionID: WARN_ID,
        role: "user",
        agent: body.agent,
        model,
        time: { created: Date.now() },
      }
      const parts = body.parts.map((item) => ({ ...item, sessionID: WARN_ID, messageID: body.messageID }))
      sent.push({ window: index, agent: body.agent })
      messages.push({ info, parts })
      push("message.updated", { info })
      parts.forEach((item) => push("message.part.updated", { part: item, time: Date.now() }))
      return route.fulfill({ status: 204, headers: cors })
    })
    await seedSignature(target, { storage: setup.storage })
    await target.goto(setup.paths.session)
    await target.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(target.getByText("Reading the status pages.")).toBeVisible()
    return target
  }
  const sender = await open(page, 0)
  const other = await open(await page.context().newPage(), 1)
  return {
    sender,
    other,
    sent,
    /** The run ends well, so the queue goes out. */
    async end() {
      answer.time.completed = Date.now()
      work.busy = false
      push("message.updated", { info: answer })
      push("session.status", { status: { type: "idle" } })
      await expect.poll(() => sent.length).toBe(1)
      expect(sent[0]!.window).toBe(0)
    },
  }
}

const speed = (page: Page) => page.locator('[data-component="vxs-chip-row"] [data-chip="speed"]')

async function pick(page: Page, name: string) {
  await page.bringToFront()
  await speed(page).click()
  await page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click()
  await expect(speed(page)).toHaveText(new RegExp(`^${name}`))
}

async function queue(page: Page, text: string) {
  await page.bringToFront()
  await page.locator('[data-component="prompt-input"]').first().click()
  await page.keyboard.type(text)
  await page.keyboard.press("Alt+Enter")
  await expect(page.getByRole("region", { name: "Follow-up queue" })).toContainText(text)
}

/** Every window has the message that went out, so what it does to the speed is done. */
async function arrived(pages: Page[], text: string) {
  for (const page of pages) {
    await expect(page.getByRole("region", { name: "Follow-up queue" })).toHaveCount(0)
    await expect(page.locator('[data-component="user-message"]').filter({ hasText: text })).toBeVisible()
  }
}

test("a message queued in Deep research and sent by the other window leaves the Normal picked after it", async ({
  page,
}) => {
  const { sender, other, sent, end } = await windows(page, "build")
  await pick(other, "Deep research")
  await queue(other, "Compare the three providers")
  await pick(other, "Normal")
  await end()
  expect(sent[0]!.agent).toBe("research")
  await arrived([sender, other], "Compare the three providers")
  await expect(speed(other)).toHaveText("Normal")
  // The other window never picked anything, so it follows the conversation.
  await expect(speed(sender)).toHaveText(/^Deep research/)
})

test("it leaves it as well when the window was loaded again before the pick", async ({ page }) => {
  const { sender, other, end } = await windows(page, "research")
  await expect(speed(other)).toHaveText(/^Deep research/)
  await queue(other, "Compare the three providers")
  await other.reload()
  await expect(other.getByRole("region", { name: "Follow-up queue" })).toContainText("Compare the three providers")
  await pick(other, "Normal")
  await end()
  await arrived([sender, other], "Compare the three providers")
  await expect(speed(other)).toHaveText("Normal")
})

test("what is queued in one window after a pick in the other is the newer word, whichever window sends it", async ({
  page,
}) => {
  const { sender, other, sent, end } = await windows(page, "build")
  await pick(sender, "Deep research")
  await queue(other, "Only fix the typo")
  await end()
  expect(sent[0]!.agent).toBe("build")
  await arrived([sender, other], "Only fix the typo")
  await expect(speed(sender)).toHaveText("Normal")
})
