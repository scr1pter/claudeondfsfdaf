import { readdir, readFile, rm } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  expect,
  harness,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  settingsPanel,
  test,
  waitForIdle,
  waitForReply,
} from "../helpers"

// The network log for zero data retention, on the real app and engine: nothing is recorded while it is off, then a
// conversation on a model on this computer, a refused model call, the log from the composer's badge and from Settings,
// its export, both settings on at once, and Clear. The tests run in order and share the engine and its log.

test.describe.configure({ mode: "serial" })

const CHIP = "Zero data retention is on. Only models marked Ready can be used."
const NOT_LOGGED =
  "Commands an agent runs, MCP servers and other programs on this computer make their own connections. Vector doesn't see those, so they aren't listed here."
// What the badge says of a session, for the numbers in it.
const COUNTS = /Network log for this session, its subagents and helpers: (\d+) requests? sent, (\d+) not sent\./
const conversation: { url?: string; session?: string } = {}

const config = () => ({
  provider: {
    archive: {
      name: "Archive",
      npm: "@ai-sdk/openai-compatible",
      env: [],
      models: {
        "mythos-preview": {
          id: "mythos-preview",
          name: "Mythos Preview",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          release_date: "2025-01-01",
          limit: { context: 100_000, output: 10_000 },
          cost: { input: 0, output: 0 },
          options: {},
        },
      },
      options: { apiKey: "acceptance", baseURL: `${harness().model}/v1` },
    },
  },
})

test.beforeAll(() => restartEngine({ config: config() }))

// Both settings keep what the owner confirmed outside the config folder, which an engine restart keeps.
test.afterAll(async () => {
  await Promise.all(
    ["xdg/state/vector", "xdg/data/vector"].map(async (name) => {
      const folder = path.join(harness().root, name)
      const files = await readdir(folder).catch(() => [])
      await Promise.all(
        files
          .filter((file) => /^(zdr|local)-confirmed-/.test(file))
          .map((file) => rm(path.join(folder, file), { force: true })),
      )
    }),
  )
  await restartEngine()
})

// What another spec of the run left in the log is not of this one.
test.beforeAll(() => send("DELETE", "/local/egress", {}))

test("nothing is recorded while zero data retention is off", async ({ page, model }) => {
  await model.text("Answered before it was on.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Say hello")
  await waitForReply(page, "Answered before it was on.")
  expect(await events()).toEqual([])

  const log = await openFromSettings(page)
  await expect(log.getByText("Nothing yet. The log records requests while zero data retention is on.")).toBeVisible()
  // The new design sets the same words with a typographic apostrophe.
  await expect(log.getByText((await signature(page)) ? NOT_LOGGED.replaceAll("'", "’") : NOT_LOGGED)).toBeVisible()
})

test("a conversation's model calls are listed, and the composer's badge opens them", async ({ page, model }) => {
  await send("PUT", "/zdr", { enabled: true })
  // A greeting first, so the session's title is asked of the model once its first real task comes.
  await model.setTitle("README layout overview")
  await model.queue({ text: "Hello! What should we work on?" }, { text: "Here is the overview you asked for." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Hello there")
  await waitForReply(page, "Hello! What should we work on?")
  await sendPrompt(page, "Explain how the README is organised")
  await waitForReply(page, "Here is the overview you asked for.")
  await expect(page.locator("[data-vector-session-title]").first()).toHaveText("README layout overview")
  conversation.url = page.url()
  conversation.session = (await model.chats())[0].session

  // From the keyboard: the badge opens on what this session sent, and its first item is the log.
  const badge = page.getByRole("button", { name: CHIP })
  // A shield alone in the new design, with the same name.
  await expect(badge).toHaveText((await signature(page)) ? "" : "ZDR")
  await page.mouse.move(0, 0)
  await badge.focus()
  await page.keyboard.press("Enter")
  const popover = page.getByRole("menu")
  await expect(popover).toContainText(COUNTS)
  expect(COUNTS.exec(await popover.innerText())?.[2]).toBe("0")
  await expect(popover.getByRole("menuitem", { name: "Settings" })).toBeVisible()
  await expect(popover.getByRole("menuitem", { name: "What Vector sent" })).toBeFocused()
  await page.keyboard.press("Enter")

  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log).toContainText("requests Vector decided while zero data retention was on")
  await expectThisSession(log)
  const call = log.getByRole("row").filter({ hasText: "Agent: build" }).first()
  await expect(call).toContainText("Model servers on this computer")
  await expect(call).toContainText(new URL(harness().model).host)
  await expect(call).toContainText("Scripted")
  await expect(call).toContainText("Allowed")
  await expect(await opened(call)).toContainText("This model server runs on this computer.")
  await expect(log.getByRole("row").filter({ hasText: "Conversation title" }).first()).toContainText("Allowed")
  // Only zero data retention was on, so there is nothing to tell apart.
  await expect(log.getByRole("columnheader", { name: "Decided by" })).toHaveCount(0)
  await expect(log.getByRole("group", { name: "Decided by" })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(log).toBeHidden()

  // Every request the model server received has a line of its own, and no line says more than its origin.
  const hits = await model.hits()
  const lines = (await events()).filter((event) => event.purpose === "inference")
  expect(lines).toHaveLength(hits.length)
  expect(lines.every((event) => event.origin === harness().model && event.zdr?.decision === "allow")).toBe(true)
  expect(JSON.stringify(lines)).not.toContain("README")
  expect(JSON.stringify(lines)).not.toContain("/v1")
})

test("a model call it refuses is listed with why, though nothing was sent", async ({ page, model }) => {
  const refused = await fetch(`${harness().engine}/session/${conversation.session}/prompt_async`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: { providerID: "archive", modelID: "mythos-preview" },
      parts: [{ type: "text", text: "Summarize the archive" }],
    }),
  })
  expect(refused.status).toBe(400)
  await model.settle()
  expect(await model.hits(), "requests that reached the model server").toEqual([])

  await page.goto(conversation.url!)
  await waitForIdle(page)
  await page.getByRole("button", { name: CHIP }).click()
  await expect(page.getByRole("menu")).toContainText(/, 1 not sent\./)
  await page.getByRole("menuitem", { name: "What Vector sent" }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await log.getByRole("button", { name: "Blocked or asked" }).click()
  const rows = requests(log)
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText("Archive")
  await expect(rows).toContainText("Blocked")
  await expect(await opened(rows)).toContainText("30-day data retention")
  expect((await events()).filter((event) => event.decision === "block")).toMatchObject([
    {
      origin: harness().model,
      provider: "Archive",
      rule: "zero-data-retention",
      settings: ["zdr"],
      zdr: { decision: "block", rule: "refused" },
    },
  ])
})

test("after Vector starts again, the badge and the log still have what was sent before", async ({ page }) => {
  const lines = (await events()).filter((event) => event.session_id === conversation.session)
  const sent = lines.filter((event) => event.decision === "allow").length
  expect(sent).toBeGreaterThan(0)
  await restartEngine({ config: config() })
  // This run of the engine has sent nothing for the session.
  expect((await events()).filter((event) => event.session_id === conversation.session)).toEqual([])

  await page.goto(conversation.url!)
  await waitForIdle(page)
  await page.getByRole("button", { name: CHIP }).click()
  const popover = page.getByRole("menu")
  await expect(popover).toContainText(COUNTS)
  const said = COUNTS.exec(await popover.innerText())!
  expect(Number(said[1])).toBeGreaterThanOrEqual(sent)
  expect(said[2]).toBe("1")
  await popover.getByRole("menuitem", { name: "What Vector sent" }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expectThisSession(log)
  const rows = requests(log)
  await expect(rows.filter({ hasText: "Agent: build" }).filter({ hasText: "Allowed" }).first()).toBeVisible()
  await expect(await opened(rows.filter({ hasText: "Archive" }))).toContainText("30-day data retention")
  await expect(rows).toHaveCount(Number(said[1]) + 1)
  await page.keyboard.press("Escape")
  await expect(log).toBeHidden()

  // And so has the log Settings opens, which is every session's.
  const all = await openFromSettings(page)
  await expect(all.getByRole("row").filter({ hasText: "Archive" })).toHaveCount(1)
})

test("with Vector Local on too, one log says which setting decided each request", async ({ page, model }) => {
  await send("PATCH", "/local", { enabled: true, endpoints: { add: [harness().model] }, confirm: true })
  await model.text("Both settings are on.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Explain what the tests cover")
  await waitForReply(page, "Both settings are on.")

  const log = await openFromSettings(page)
  await expect(log).toContainText("requests Vector decided while Vector Local or zero data retention was on")
  // Who decided has a column in today's log; in the new design a request says it once it is opened, as it does why. The
  // one of this turn is the newest.
  if (await signature(page)) await opened(requests(log).filter({ hasText: "Agent: build" }).first())
  if (!(await signature(page))) await expect(log.getByRole("columnheader", { name: "Decided by" })).toBeVisible()
  const both = log.getByRole("row").filter({ hasText: "Vector Local, Zero data retention" })
  await expect(both.filter({ hasText: "Agent: build" })).toHaveCount(1)
  await expect(both.filter({ hasText: "Agent: build" })).toContainText(
    "Zero data retention: This model server runs on this computer.",
  )
  const by = log.getByRole("group", { name: "Decided by" })
  await by.getByRole("button", { name: "Vector Local" }).click()
  await expect(log.getByRole("row").filter({ hasText: "Agent: build" })).toHaveCount(1)
  await by.getByRole("button", { name: "Zero data retention" }).click()
  // The refused call was zero data retention's alone.
  await expect(log.getByRole("row").filter({ hasText: "Archive" })).toHaveCount(1)

  // Vector Local's own view of it is the lines written while it was on.
  const local = await events("local")
  expect(local.length).toBeGreaterThan(0)
  expect(local.every((event) => event.settings?.includes("local"))).toBe(true)
  expect(local.some((event) => event.provider === "Archive")).toBe(false)
})

test("exports what it keeps and clears it after asking", async ({ page }) => {
  await openProject(page)
  await newSession(page)
  const log = await openFromSettings(page)
  await expect(requests(log).first()).toBeVisible()
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    log.getByRole("button", { name: "Export CSV" }).click(),
  ])
  expect(file.suggestedFilename()).toMatch(/^vector-network-log-\d{4}-\d{2}-\d{2}\.csv$/)
  const csv = await readFile(await file.path(), "utf8")
  expect(csv.split("\n")[0]).toContain("decided_by,provider,agent,zdr_decision")
  expect(csv).toContain("Archive")

  await log.getByRole("button", { name: "Clear" }).click()
  const erase = { name: "Erase the network log?" }
  const ask = page.getByRole("dialog", erase).or(page.getByRole("alertdialog", erase))
  await expect(ask).toContainText("Vector Local and zero data retention keep one log, so it erases both.")
  await ask.getByRole("button", { name: "Erase" }).click()
  await expect(log.getByRole("status").filter({ hasText: /^The network log is erased\.$/ })).toBeVisible()
  await expect(requests(log).filter({ hasText: "Archive" })).toHaveCount(0)
  expect((await events()).some((event) => event.provider === "Archive")).toBe(false)
})

type Line = {
  origin: string
  session_id?: string
  purpose: string
  decision: string
  provider?: string
  settings?: string[]
  zdr?: { decision: string }
}

/** The network log as the engine serves it. */
async function events(setting?: "local" | "zdr"): Promise<Line[]> {
  const response = await fetch(`${harness().engine}/local/egress${setting ? `?setting=${setting}` : ""}`)
  expect(response.status).toBe(200)
  return response.json()
}

async function send(method: string, route: string, body: unknown) {
  const response = await fetch(`${harness().engine}${route}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  expect(response.status, await response.clone().text()).toBe(200)
}

/** Settings › Zero data retention › Network log › Open. */
async function openFromSettings(page: Page) {
  const settings = await openSettings(page, "Zero data retention")
  await settingsPanel(settings, "Zero data retention").locator('[data-action="settings-zdr-open-log"]').click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log).toBeVisible()
  return log
}

/** The log's requests, without the line of its columns' names. */
function requests(log: Locator) {
  return log.locator("tbody tr, [role=row][data-decision]")
}

/** The one request with why it was decided so on screen: today's log always says it, the new design's on a press. */
async function opened(request: Locator) {
  if (await signature(request.page())) await request.getByRole("button").click()
  return request
}

/** The log shows this session's requests alone. */
async function expectThisSession(log: Locator) {
  if (!(await signature(log.page())))
    return expect(log.getByRole("checkbox", { name: "This session only" })).toBeChecked()
  const sessions = log.getByRole("group", { name: "Sessions" })
  await expect(sessions.getByRole("button", { name: "This session" })).toHaveAttribute("aria-pressed", "true")
}
