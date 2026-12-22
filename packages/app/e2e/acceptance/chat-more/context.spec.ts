import type { Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import type { SessionContext } from "@vectordevai/sdk/v2/client"
import {
  composer,
  expect,
  harness,
  newProject,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { engine, openSessionID, slash, usageProxy } from "../chat-core/support"
import {
  addLocal,
  closeDialog,
  enterSession,
  mcpStatus,
  openMcpDialog,
  stdioServer,
  toolNames,
  writeFiles,
} from "../mcp-plugins/support"

// The Context tab's breakdown: what a session's last request was made of, measured by the engine, and what can be done
// about it. The scripted model's window is 100,000 tokens with 10,000 kept for the reply; a proxy in front of it
// reports the input tokens each test asks for, as a provider would.

const SECRET = "HUSH-RULE-4417"
const state: { proxy?: Awaited<ReturnType<typeof usageProxy>> } = {}
const usage = (url: string) => ({ provider: { scripted: { options: { baseURL: `${url}/v1` } } } })

test.beforeAll(async () => {
  state.proxy = await usageProxy((prompt) => (prompt.includes("SHORTER") ? 21_000 : 40_000))
  await restartEngine({ config: usage(state.proxy.url) })
})
test.afterAll(async () => {
  await restartEngine()
  await state.proxy?.close()
})

const gauge = (page: Page) =>
  page.getByRole("button", { name: "View context usage", exact: true }).filter({ visible: true }).first()
const panel = (page: Page) => page.getByRole("region", { name: "What fills the context" })
const row = (page: Page, name: string) =>
  panel(page)
    .locator(".vector-context-panel-row")
    .filter({ hasText: new RegExp(`^${name}`) })
async function context(id: string) {
  const response = await engine<SessionContext>(`/session/${id}/context`)
  expect(response.status).toBe(200)
  return response.body
}

test("shows what fills the context, and turns off the server that takes most of it", async ({ page, model }) => {
  const project = await newProject("context")
  await writeFiles(project, {
    "AGENTS.md": `# House rules\n\nNever mention ${SECRET}.\n${"Keep it short. ".repeat(80)}`,
  })
  const server = stdioServer()
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openMcpDialog(page)
  await addLocal(dialog, "github", `${server.command("github", server.log("github"))} --more-tools 60`)
  // The form clears once the server connected.
  await expect(dialog.getByPlaceholder("Name, e.g. filesystem")).toHaveValue("")
  await addLocal(dialog, "docs", server.command("docs", server.log("docs")))
  await expect.poll(async () => (await mcpStatus(project)).docs?.status).toBe("connected")
  await closeDialog(dialog)

  await model.queue({ text: "The build has two steps." }, { text: "The tests run in one." }, { text: "Short answer." })
  await sendPrompt(page, "Describe the build")
  await waitForReply(page, "The build has two steps.")
  const id = await openSessionID(page)

  await gauge(page).click()
  await expect(panel(page)).toContainText("40%")
  await expect(panel(page)).toContainText("40,008 of 100,000 tokens")
  await expect(panel(page)).toContainText(/Last request \d/)
  await expect(row(page, "System prompt")).toBeVisible()
  await expect(row(page, "Built-in tools")).toContainText(/\d+ tools/)
  await expect(row(page, "Your messages")).toBeVisible()
  await expect(row(page, "Replies")).toBeVisible()
  await expect(row(page, "Free space")).toContainText("50K")
  await expect(row(page, "Kept free for auto-compact")).toContainText("10K")
  // The gauge and the ledger below say the same.
  await gauge(page).hover()
  await expect(page.locator('[data-component="tooltip-v2"]').filter({ hasText: "Usage" })).toContainText("40%")
  await expect(page.locator('[data-component="tooltip-v2"]').filter({ hasText: "Usage" })).toContainText("40,008")
  await page.mouse.move(0, 0)

  // The parts add up, and no text of the prompt or the rules leaves the engine.
  const first = await context(id)
  expect(first.state).toBe("measured")
  expect(first.groups.reduce((sum, group) => sum + group.tokens, 0)).toBe(40_008)
  expect(JSON.stringify(first)).not.toContain(SECRET)
  expect(JSON.stringify(first)).not.toContain("Describe the build")

  // Servers and rules files open to their own rows, from the keyboard too.
  await expect(panel(page).getByRole("list", { name: "MCP tools" })).toBeHidden()
  await row(page, "MCP tools").focus()
  await page.keyboard.press("Enter")
  const servers = panel(page).getByRole("list", { name: "MCP tools" })
  await expect(servers.getByRole("listitem")).toHaveCount(2)
  await expect(servers.getByRole("listitem").first()).toContainText("github61 tools")
  await expect(servers.getByRole("listitem").last()).toContainText("docs1 tool")
  await row(page, "Rules files").click()
  await expect(panel(page).getByRole("list", { name: "Rules files" })).toContainText("AGENTS.md")

  // One server takes a large share: a row says so, and turning it off can be undone.
  const callout = panel(page).locator(".vector-context-panel-callout")
  await expect(callout).toHaveCount(1)
  await expect(callout).toContainText(/github adds [\d.]+K tokens to every request\./)
  await callout.getByRole("button", { name: "Turn off github" }).click()
  await expect(callout).toContainText("github is off from the next message.")
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("disabled")
  await callout.getByRole("button", { name: "Undo turning off github" }).click()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("connected")
  await expect(callout).toContainText("to every request")
  await callout.getByRole("button", { name: "Turn off github" }).click()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("disabled")

  await sendPrompt(page, "SHORTER: describe the tests")
  await waitForReply(page, "The tests run in one.")
  await expect(panel(page)).toContainText("21,008 of 100,000 tokens")
  await expect(callout).toHaveCount(0)
  await expect(servers.getByRole("listitem")).toHaveCount(1)
  const offered = toolNames((await model.chats())[1])
  expect(offered.some((name) => name.startsWith("github_"))).toBe(false)
  expect(offered.some((name) => name.startsWith("docs_"))).toBe(true)

  // An engine restart keeps the numbers, without asking the model again.
  const before = await context(id)
  await restartEngine({ config: usage(state.proxy!.url) })
  expect(await context(id)).toEqual(before)
  expect(await model.chats()).toHaveLength(2)

  // Undoing the last message goes back to the request before it.
  await page.reload()
  await expect(composer(page)).toBeVisible()
  await waitForIdle(page)
  await slash(page, "undo")
  await expect.poll(async () => (await context(id)).tokens).toBe(40_008)
  if (!(await panel(page).isVisible())) await gauge(page).click()
  await expect(panel(page)).toContainText("40,008 of 100,000 tokens")
})

test("Compact now waits for the run to end, then shrinks the conversation", async ({ page, model }) => {
  const project = await newProject("context-compact")
  await model.setHelper({ text: "SUMMARY: the layout was discussed." })
  await model.queue({ text: "First answer." }, { text: "Second answer, slowly.", hold: 4_000 }, { text: "Third." })
  await openProject(page, project)
  await enterSession(page)
  await sendPrompt(page, `Describe the layout ${"in detail ".repeat(30)}`)
  await waitForReply(page, "First answer.")
  const id = await openSessionID(page)
  await gauge(page).click()
  const compact = panel(page).getByRole("button", { name: "Compact now" })
  await expect(compact).toBeEnabled()

  await sendPrompt(page, "And the tests")
  await expect(compact).toBeDisabled()
  await expect(panel(page)).toContainText("Available when the run is done.")
  await waitForReply(page, "Second answer, slowly.")
  await expect(compact).toBeEnabled()

  await compact.click()
  await expect(transcript(page).getByText("Session compacted")).toBeVisible()
  await waitForIdle(page)
  await expect(panel(page)).toContainText("These are estimates until the next one.")
  await expect(row(page, "Summary from compaction")).toBeVisible()
  const compacted = await context(id)
  expect(compacted.state).toBe("estimated")
  expect(compacted.tokens).toBeLessThan(40_008)

  await sendPrompt(page, "SHORTER: what next?")
  await waitForReply(page, "Third.")
  await expect(panel(page)).toContainText("21,008 of 100,000 tokens")
  await expect(panel(page)).not.toContainText("These are estimates until the next one.")
})

test("where auto-compact runs can be changed and put back to the default", async ({ page, model }) => {
  const project = await newProject("context-limit")
  await model.queue({ text: "Ready." })
  await openProject(page, project)
  await enterSession(page)
  await sendPrompt(page, "Say ready")
  await waitForReply(page, "Ready.")
  const id = await openSessionID(page)
  await gauge(page).click()
  await expect(panel(page)).toContainText("Auto-compact runs at 90,000 tokens (90%).")

  const choice = panel(page).locator('[data-component="select-v2"]')
  const pick = async (name: string) => {
    await choice.click()
    await page.getByRole("option", { name, exact: true }).click()
    await expect(choice).toContainText(name)
  }
  await pick("Within 64K tokens")
  await expect(panel(page)).toContainText("Auto-compact runs at 54,000 tokens (54%).")
  expect((await engine<{ compaction?: unknown }>("/global/config")).body.compaction).toMatchObject({
    max_context: 64_000,
  })
  await pick("Default")
  await expect(panel(page)).toContainText("Auto-compact runs at 90,000 tokens (90%).")
  expect((await engine<{ compaction?: object }>("/global/config")).body.compaction ?? {}).not.toHaveProperty(
    "max_context",
  )
  expect((await context(id)).compact.at).toBe(90_000)
})

test("a session without a request says so, and an unknown one is refused", async ({ page }) => {
  const project = await newProject("context-empty")
  await openProject(page, project)
  const created = await fetch(`${harness().engine}/session?directory=${encodeURIComponent(project)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  const session = (await created.json()) as { id: string; directory: string }
  await page.goto(`/${base64Encode(session.directory)}/session/${session.id}`)
  await gauge(page).click()
  await expect(panel(page)).toContainText("Nothing to show yet.")
  await expect(panel(page).getByRole("button")).toHaveCount(0)
  expect(await context(session.id)).toMatchObject({ state: "empty", tokens: 0, groups: [] })

  expect((await engine("/session/ses_0000000000000000000000000/context")).status).toBe(404)
})
