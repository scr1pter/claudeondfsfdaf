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
  type ModelServer,
} from "../helpers"
import { signature } from "../../utils/app"
import { engine, openSessionID, slash, usageProxy } from "../chat-core/support"
import {
  addLocal,
  answerTrustWhenAsked,
  closeDialog,
  enterSession,
  mcpField,
  mcpStatus,
  openMcpDialog,
  stdioServer,
  toolNames,
  writeFiles,
} from "../mcp-plugins/support"

// The context pop-up that hangs from the ring in the session's header: what a session's last request was made of,
// measured by the engine, and what can be done about it. The scripted model's window is 100,000 tokens with 10,000
// kept for the reply; a proxy in front of it reports the input tokens each test asks for, as a provider would.

const SECRET = "HUSH-RULE-4417"
const SKILL_SECRET = "HUSH-SKILL-8820"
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

const ring = (page: Page) =>
  page.getByRole("button", { name: "View context usage", exact: true }).filter({ visible: true }).first()
const popup = (page: Page) => page.getByRole("dialog", { name: "Context", exact: true })
const part = (page: Page, name: string) =>
  popup(page)
    .getByRole("list", { name: "Parts of the context" })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${name}`) })
/** The row that opens to the names of a part. */
const fold = (page: Page, name: string) => popup(page).getByRole("button", { name: new RegExp(`^${name}\\s*\\d+$`) })
/** The side tab that Session details opens: today's with its ledger, or the new design's Context pane. */
const ledger = (page: Page) =>
  page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Live task ledger" }) })
    .or(page.locator("[data-vxs-context]"))
/** What says the numbers while the pointer rests on the ring. */
const tip = (page: Page) =>
  page.locator('[data-component="tooltip-v2"], [data-vxs-part="ring-tip"]').filter({ hasText: /Usage|Context/ })
/** The side panel stays in the page while it is closed, out of reach of the pointer, the keyboard and a reader. */
const sidePanelClosed = (page: Page) => expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
async function context(id: string) {
  const response = await engine<SessionContext>(`/session/${id}/context`)
  expect(response.status).toBe(200)
  return response.body
}

/** The pop-up is inside the window, with room around it, and only a notice, which goes over everything, covers it. */
async function insideWindow(page: Page) {
  // Its opening moves it by a few pixels.
  await popup(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
  const box = (await popup(page).boundingBox())!
  const size = page.viewportSize()!
  expect(box.x).toBeGreaterThanOrEqual(15)
  expect(box.y).toBeGreaterThanOrEqual(15)
  expect(box.x + box.width).toBeLessThanOrEqual(size.width - 15)
  expect(box.y + box.height).toBeLessThanOrEqual(size.height - 15)
  expect(box.width).toBeLessThanOrEqual(361)
  expect(await popup(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  // Playwright calls an element visible when it is under another one.
  const covered = await popup(page).evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return [0.1, 0.5, 0.9]
      .flatMap((x) => [0.1, 0.5, 0.9].map((y) => [rect.x + rect.width * x, rect.y + rect.height * y] as const))
      .filter(([x, y]) => {
        const top = document.elementFromPoint(x, y)
        return (
          !element.contains(top) && !top?.closest('[data-component="toast-region"], [data-component="toast-v2-region"]')
        )
      }).length
  })
  expect(covered).toBe(0)
}

test("shows what fills the context, and turns off the server that takes most of it", async ({ page, model }) => {
  const project = await newProject("context")
  await writeFiles(project, {
    "AGENTS.md": `# House rules\n\nNever mention ${SECRET}.\n${"Keep it short. ".repeat(80)}`,
    ".vector/skills/release-check/SKILL.md": `---\nname: release-check\ndescription: Check a release before it ships, ${SKILL_SECRET}\n---\n\n# Release check\n`,
  })
  const server = stdioServer()
  const trust = await answerTrustWhenAsked(page, "trust")
  await openProject(page, project)
  await enterSession(page)
  await trust.answered()
  const dialog = await openMcpDialog(page)
  await addLocal(dialog, "github", `${server.command("github", server.log("github"))} --more-tools 60`)
  // The form clears once the server connected.
  await expect(mcpField(dialog, "local", "Name")).toHaveValue("")
  await addLocal(dialog, "docs", server.command("docs", server.log("docs")))
  await expect.poll(async () => (await mcpStatus(project)).docs?.status).toBe("connected")
  await closeDialog(dialog)

  await model.queue({ text: "The build has two steps." }, { text: "The tests run in one." }, { text: "Short answer." })
  await sendPrompt(page, "Describe the build")
  await waitForReply(page, "The build has two steps.")
  const id = await openSessionID(page)

  // The ring says the same as the pop-up it opens, and only one of the two shows at a time.
  const tooltip = tip(page)
  await ring(page).hover()
  await expect(tooltip).toContainText("40%")
  await expect(tooltip).toContainText("40,008")
  await expect(ring(page)).toHaveAttribute("aria-haspopup", "dialog")
  await expect(ring(page)).toHaveAttribute("aria-expanded", "false")
  await ring(page).click()
  await expect(popup(page)).toContainText("40% used")
  await expect(popup(page)).toContainText("40K / 100K")
  await expect(ring(page)).toHaveAttribute("aria-expanded", "true")
  await expect(tooltip).toBeHidden()
  await insideWindow(page)
  await sidePanelClosed(page)
  await expect(part(page, "System prompt")).toBeVisible()
  await expect(part(page, "Built-in tools")).toBeVisible()
  await expect(part(page, "Your messages")).toBeVisible()
  await expect(part(page, "Replies")).toBeVisible()
  await expect(part(page, "Free space")).toContainText("50K50%")
  await expect(part(page, "Kept free for auto-compact")).toContainText("10K10%")
  await expect(popup(page)).toContainText("50K until auto-compact")
  await expect(popup(page)).toContainText("Part sizes are estimates.")
  await expect(popup(page)).not.toContainText("Compacted")

  // The parts add up, and no text of the prompt, the rules or a skill leaves the engine.
  const first = await context(id)
  expect(first.state).toBe("measured")
  expect(first.groups.reduce((sum, group) => sum + group.tokens, 0)).toBe(40_008)
  expect(first.groups.find((group) => group.key === "tools")?.tools).toBeGreaterThan(5)
  expect(JSON.stringify(first)).not.toContain(SECRET)
  expect(JSON.stringify(first)).not.toContain(SKILL_SECRET)
  expect(JSON.stringify(first)).not.toContain("Describe the build")

  // Servers, rules files and skills open to their names, from the keyboard too.
  const servers = popup(page).getByRole("list", { name: "MCP tools" })
  await expect(servers).toBeHidden()
  await expect(fold(page, "MCP tools")).toContainText("62")
  await fold(page, "MCP tools").focus()
  await page.keyboard.press("Enter")
  await expect(servers.getByRole("listitem")).toHaveCount(2)
  await expect(servers.getByRole("listitem").first()).toContainText("github61 tools")
  await expect(servers.getByRole("listitem").last()).toContainText("docs1 tool")
  await fold(page, "Rules files").click()
  await expect(popup(page).getByRole("list", { name: "Rules files" })).toContainText("AGENTS.md")
  await fold(page, "Skills").click()
  await expect(popup(page).getByRole("list", { name: "Skills" })).toContainText("release-check")
  await insideWindow(page)

  // Turning a server off can be undone in the same row.
  await servers.getByRole("button", { name: "Turn off github" }).click()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("disabled")
  await servers.getByRole("button", { name: "Undo turning off github" }).click()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("connected")

  // A server that takes long to start says so, also in a pop-up closed and opened again meanwhile.
  await servers.getByRole("button", { name: "Turn off github" }).click()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("disabled")
  const connect = /\/mcp\/github\/connect/
  const start: { now?: () => void } = {}
  const slow = new Promise<void>((resolve) => (start.now = resolve))
  await page.route(connect, (route) => slow.then(() => route.continue()))
  await servers.getByRole("button", { name: "Undo turning off github" }).click()
  const starting = servers.getByRole("button", { name: "Turning on github" })
  await expect(starting).toHaveAttribute("aria-busy", "true")
  await page.keyboard.press("Escape")
  await expect(popup(page)).toBeHidden()
  await ring(page).click()
  await fold(page, "MCP tools").click()
  await expect(starting).toHaveAttribute("aria-busy", "true")
  start.now?.()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("connected")
  await expect(starting).toHaveCount(0)
  await page.unroute(connect)

  await servers.getByRole("button", { name: "Turn off github" }).click()
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("disabled")
  await expect(servers.getByRole("button", { name: "Undo turning off github" })).toBeVisible()

  await sendPrompt(page, "SHORTER: describe the tests")
  await expect(popup(page)).toBeHidden()
  await waitForReply(page, "The tests run in one.")
  await ring(page).click()
  await expect(popup(page)).toContainText("21% used")
  await expect(popup(page)).toContainText("21K / 100K")
  await fold(page, "MCP tools").click()
  await expect(servers.getByRole("listitem")).toHaveCount(1)
  await expect(servers).toContainText("docs")
  const offered = toolNames((await model.chats())[1])
  expect(offered.some((name) => name.startsWith("github_"))).toBe(false)
  expect(offered.some((name) => name.startsWith("docs_"))).toBe(true)

  // An engine restart keeps the numbers, without asking the model again.
  const before = await context(id)
  expect(before.tokens).toBe(21_008)
  await restartEngine({ config: usage(state.proxy!.url) })
  expect(await context(id)).toEqual(before)
  expect(await model.chats()).toHaveLength(2)

  // Undoing the last message goes back to the request before it.
  await page.reload()
  await expect(composer(page)).toBeVisible()
  await waitForIdle(page)
  await slash(page, "undo")
  await expect.poll(async () => (await context(id)).tokens).toBe(40_008)
  await ring(page).click()
  await expect(popup(page)).toContainText("40K / 100K")
  await expect(popup(page)).toContainText("40% used")
  await sidePanelClosed(page)
})

test.describe("after a refused request", () => {
  test.use({ allowedErrors: { "the model refuses it": /Scripted refusal/ } })

  test("a failed request and a reload do not hide what is in use", async ({ page, model }) => {
    const project = await newProject("context-failed")
    await openProject(page, project)
    await enterSession(page)
    await model.text("The build has two steps.")
    await sendPrompt(page, "Describe the build")
    await waitForReply(page, "The build has two steps.")
    const id = await openSessionID(page)
    await model.error(400, { error: { message: "Scripted refusal" } })
    await sendPrompt(page, `Now the tests. ${"Look at each of them in turn, and say what it proves. ".repeat(60)}`)
    await expect(transcript(page).getByText("Scripted refusal")).toBeVisible()
    await waitForIdle(page)

    // A session opens on its newest messages, and here they fill the window: the answer the numbers come from is not on
    // the page, so they are the engine's alone.
    await page.reload()
    await expect(transcript(page).getByText("Scripted refusal")).toBeVisible()
    await waitForIdle(page)
    await expect(transcript(page).getByText("The build has two steps.")).toHaveCount(0)
    expect(await context(id)).toMatchObject({ state: "measured", tokens: 40_008, window: 100_000 })
    await ring(page).hover()
    const tooltip = tip(page)
    await expect(tooltip).toContainText("40%")
    await expect(tooltip).toContainText("40,008")
    await ring(page).click()
    await expect(popup(page)).toContainText("40% used")
    await expect(popup(page)).toContainText("40K / 100K")
    await popup(page).getByRole("button", { name: "Session details" }).click()
    await expect(ledger(page)).toContainText("40%")
    await expect(ledger(page)).not.toContainText("No model selected")
    // The tab is still open after another load, and says the same.
    await page.reload()
    await expect(transcript(page).getByText("Scripted refusal")).toBeVisible()
    await expect(ledger(page)).toContainText("40%")
  })
})

// The numbers are read again after each reply, by the ring always, and by the pop-up and the side tab while they are open.
test.describe("reading the numbers again after a reply leaves what is being typed alone", () => {
  /** A session with one answer, and a way to type while the next one ends. */
  async function typing(page: Page, model: ModelServer) {
    const project = await newProject("context-typing")
    await model.queue(
      { text: "Ready." },
      ...["First", "Second"].map((round) => ({ text: `${round} done.`, hold: 1_500 })),
    )
    await openProject(page, project)
    await enterSession(page)
    await sendPrompt(page, "Say ready")
    await waitForReply(page, "Ready.")
    const state = { typed: "" }
    const type = async (text: string, delay?: number) => {
      state.typed += text
      await page.keyboard.type(text, { delay })
    }
    return {
      type,
      /** Counts from here how often the composer leaves the document, even within one task. */
      watch: () =>
        composer(page).evaluate((element) => {
          const counted = window as Window & { composerRemoved?: number }
          counted.composerRemoved = 0
          new MutationObserver((records) => {
            const gone = records.flatMap((record) => [...record.removedNodes]).filter((node) => node.contains(element))
            counted.composerRemoved = (counted.composerRemoved ?? 0) + gone.length
          }).observe(document.body, { childList: true, subtree: true })
        }),
      /** Sends `round`, runs `during` while it is answered, and returns once the answer and its numbers are there. */
      round: async (round: string, during: () => Promise<void>) => {
        state.typed = ""
        const again = page.waitForResponse(
          (response) => /\/session\/ses_[^/]+\/context/.test(response.url()) && response.ok(),
        )
        await sendPrompt(page, `${round} round`)
        await during()
        await waitForReply(page, `${round} done.`)
        await again
      },
      /** The composer holds what was typed, with the caret at its end, and the page around it was never taken out. */
      whole: async () => {
        await type(" and the end")
        await expect(composer(page)).toBeFocused()
        await expect(composer(page)).toHaveText(state.typed)
        const removed = await page.evaluate(() => (window as Window & { composerRemoved?: number }).composerRemoved)
        expect(removed).toBe(0)
        await page.keyboard.press("ControlOrMeta+a")
        await page.keyboard.press("Backspace")
        await expect(composer(page)).toHaveText("")
      },
    }
  }
  const LINE = "abcdefghijklmnopqrstuvwxyz 0123456789"

  test("with the pop-up closed", async ({ page, model }) => {
    const composing = await typing(page, model)
    // The ring comes back to a session whose numbers it has read before.
    const session = page.url()
    await page.keyboard.press("ControlOrMeta+Shift+s")
    await expect(page).not.toHaveURL(session)
    await page.goBack()
    await expect(page).toHaveURL(session)
    await expect(ring(page)).toBeVisible()
    await composing.watch()
    await composing.round("First", () => composing.type(LINE, 80))
    await composing.whole()
    // It was open, on those numbers, until the composer was clicked.
    await composing.round("Second", async () => {
      await ring(page).click()
      await expect(popup(page)).toContainText("40K / 100K")
      await composer(page).click()
      await expect(popup(page)).toBeHidden()
      await composing.type(LINE, 80)
    })
    await composing.whole()
  })

  test("with the pop-up open", async ({ page, model }) => {
    const composing = await typing(page, model)
    await composing.watch()
    for (const round of ["First", "Second"]) {
      // Opening it takes the focus, so the line waits in the composer while the reply ends, and goes on after it.
      await composing.round(round, async () => {
        await composing.type(LINE)
        await ring(page).click()
        await expect(popup(page)).toContainText("40K / 100K")
        await expect(popup(page)).toBeFocused()
      })
      await expect(popup(page)).toBeFocused()
      await expect(popup(page)).toContainText("40K / 100K")
      await expect(composer(page)).toHaveText(LINE)
      await composer(page).click()
      await expect(popup(page)).toBeHidden()
      await composing.whole()
    }
  })

  test("with the side tab open", async ({ page, model }) => {
    const composing = await typing(page, model)
    await ring(page).click()
    await popup(page).getByRole("button", { name: "Session details" }).click()
    await expect(ledger(page)).toContainText("40%")
    await composing.watch()
    for (const round of ["First", "Second"]) {
      await composing.round(round, () => composing.type(LINE, 80))
      await composing.whole()
      await expect(ledger(page)).toContainText("40%")
    }
  })
})

test("the ring and /context open and close it, and it never opens the side panel", async ({ page, model }) => {
  const project = await newProject("context-open")
  await model.text("Ready.")
  await openProject(page, project)
  await enterSession(page)

  await sendPrompt(page, "Say ready")
  await waitForReply(page, "Ready.")
  const first = page.url()

  // The ring: a click opens and closes it, Escape gives the focus back, a click elsewhere closes it.
  await ring(page).click()
  await expect(popup(page)).toBeFocused()
  await ring(page).click()
  await expect(popup(page)).toBeHidden()
  await expect(ring(page)).toHaveAttribute("aria-expanded", "false")
  await ring(page).focus()
  await page.keyboard.press("Enter")
  await expect(popup(page)).toBeFocused()
  await page.keyboard.press("Tab")
  expect(await popup(page).evaluate((element) => element.contains(document.activeElement))).toBe(true)
  // Typing in it does not reach the composer.
  await page.keyboard.press("x")
  await expect(composer(page)).toHaveText("")
  await page.keyboard.press("Escape")
  await expect(popup(page)).toBeHidden()
  await expect(ring(page)).toBeFocused()
  await ring(page).click()
  await transcript(page).getByText("Ready.", { exact: true }).click()
  await expect(popup(page)).toBeHidden()

  // The command: from the composer and from the command palette, under its own name.
  await slash(page, "context")
  await expect(popup(page)).toContainText("40K / 100K")
  await sidePanelClosed(page)
  await page.keyboard.press("Escape")
  await expect(popup(page)).toBeHidden()
  await expect(composer(page)).toBeFocused()
  const palette = page.getByPlaceholder("Search files, commands, and sessions")
  const fromPalette = async () => {
    await page.keyboard.press("ControlOrMeta+k")
    await palette.fill("Show context")
    await page.getByText("Show context", { exact: true }).click()
    // It is still there once the palette is gone.
    await expect(palette).toHaveCount(0)
    await expect(popup(page)).toContainText("40K / 100K")
  }
  // The palette is gone when it closes, so the message gets the keyboard back.
  await composer(page).click()
  await fromPalette()
  await page.keyboard.press("Escape")
  await expect(popup(page)).toBeHidden()
  await expect(composer(page)).toBeFocused()
  await fromPalette()
  await sidePanelClosed(page)

  // The ledger is one quiet step away, and a saved layout with it open still works.
  await popup(page).getByRole("button", { name: "Session details" }).click()
  await expect(popup(page)).toBeHidden()
  await expect(ledger(page)).toContainText("40%")
  // The new design's pane keeps the shares of input, output and cache behind a step of its own.
  if (await signature(page)) await ledger(page).getByRole("button", { name: "Session details" }).click()
  await expect(page.getByText("Chat usage breakdown")).toBeVisible()
  await expect(page.getByText("What fills the context")).toHaveCount(0)
  await page.reload()
  await expect(ledger(page)).toContainText("40%")
  await ring(page).click()
  await expect(popup(page)).toContainText("40K / 100K")
  await insideWindow(page)

  // The editor covers the conversation and its ring: the command opens it in the window's corner. The new design keeps
  // the conversation beside the code, without the ring.
  await page.keyboard.press("Escape")
  await page
    .getByRole("group", { name: /^(Workspace mode|Agent or Editor)$/ })
    .getByRole("button", { name: "editor" })
    .click()
  if (await signature(page)) await expect(page.getByRole("region", { name: "Code editor", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "View context usage", exact: true }).first()).not.toBeInViewport()
  await fromPalette()
  await insideWindow(page)
  await popup(page).locator('[data-component="select-v2"]').click()
  await page.getByRole("option", { name: "Within 64K" }).click({ trial: true })
  await page.keyboard.press("Escape")
  await expect(page.getByRole("option")).toHaveCount(0)
  await expect(popup(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(popup(page)).toBeHidden()
  await page.getByRole("button", { name: "Back to Vector Agent" }).first().click()
  await ring(page).click()
  await expect(popup(page)).toContainText("40K / 100K")

  // Another session closes it: what it shows belongs to this one.
  await page.keyboard.press("ControlOrMeta+Shift+s")
  await expect(page).not.toHaveURL(first)
  await expect(popup(page)).toBeHidden()

  // A narrow and a short window.
  await page.goto(first)
  await expect(composer(page)).toBeVisible()
  await waitForIdle(page)
  await page.getByRole("button", { name: /^Hide (Vector )?sidebar$/ }).click()
  for (const size of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
    { width: 1440, height: 420 },
  ]) {
    await page.setViewportSize(size)
    await expect(ring(page)).toBeVisible()
    await ring(page).click()
    await expect(popup(page)).toContainText("40K / 100K")
    await insideWindow(page)
    await popup(page).getByRole("button", { name: "Compact now" }).scrollIntoViewIfNeeded()
    await expect(popup(page).getByRole("button", { name: "Compact now" })).toBeInViewport({ ratio: 1 })
    // Today the ledger's side panel has no place in a narrow window. The new design opens it over the chat.
    await expect(popup(page).getByRole("button", { name: "Session details" })).toHaveCount(
      size.width < 768 && !(await signature(page)) ? 0 : 1,
    )
    await page.keyboard.press("Escape")
    await expect(popup(page)).toBeHidden()
  }
})

test("Compact now waits for the run to end, then shrinks the conversation", async ({ page, model }) => {
  const project = await newProject("context-compact")
  await model.setHelper({ text: "SUMMARY: the layout was discussed." })
  await model.queue(
    { text: "First answer." },
    { text: "Second answer, slowly.", hold: 6_000 },
    { text: "Third.", hold: 3_000 },
  )
  await openProject(page, project)
  await enterSession(page)
  await sendPrompt(page, `Describe the layout ${"in detail ".repeat(30)}`)
  await waitForReply(page, "First answer.")
  const id = await openSessionID(page)
  await ring(page).click()
  const compact = popup(page).getByRole("button", { name: "Compact now" })
  await expect(compact).toBeEnabled()

  await sendPrompt(page, "And the tests")
  await ring(page).click()
  await expect(compact).toHaveAttribute("aria-disabled", "true")
  await compact.hover()
  await expect(page.getByRole("tooltip")).toContainText("Available when the run is done.")
  await compact.click({ force: true })
  await waitForReply(page, "Second answer, slowly.")
  const divider = transcript(page).getByText((await signature(page)) ? "Conversation compacted" : "Session compacted")
  await expect(divider).toHaveCount(0)
  // The pop-up stayed open and the button came back by itself.
  await expect(compact).toBeEnabled()

  await compact.click()
  await expect(divider).toBeVisible()
  await waitForIdle(page)
  await expect(popup(page)).toContainText("Estimates until the next reply.")
  await expect(popup(page)).toContainText("Compacted just now.")
  await expect(part(page, "Summary from compaction")).toBeVisible()
  const compacted = await context(id)
  expect(compacted.state).toBe("estimated")
  expect(compacted.tokens).toBeLessThan(40_008)
  expect(Math.abs(Date.now() - compacted.compact.last!)).toBeLessThan(60_000)

  // Numbers change while it is open.
  await sendPrompt(page, "SHORTER: what next?")
  await ring(page).click()
  await expect(popup(page)).toContainText("Estimates until the next reply.")
  await waitForReply(page, "Third.")
  await expect(popup(page)).toContainText("21K / 100K")
  await expect(popup(page)).not.toContainText("Estimates until the next reply.")

  // The time it was compacted is known right after a restart too.
  await restartEngine({ config: usage(state.proxy!.url) })
  expect((await context(id)).compact.last).toBe(compacted.compact.last)
})

test("where auto-compact runs can be changed and put back to the default", async ({ page, model }) => {
  const project = await newProject("context-limit")
  await model.queue({ text: "Ready." })
  await openProject(page, project)
  await enterSession(page)
  await sendPrompt(page, "Say ready")
  await waitForReply(page, "Ready.")
  const id = await openSessionID(page)
  await ring(page).click()
  await expect(popup(page)).toContainText("Applies to every session.")

  const choice = popup(page).locator('[data-component="select-v2"]')
  await expect(choice).toHaveText("Default (90K)")
  // The menu closes alone, and picking from it leaves the pop-up open.
  await choice.click()
  await expect(page.getByRole("option", { name: "Within 64K", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("option")).toHaveCount(0)
  await expect(popup(page)).toBeVisible()
  await choice.click()
  await page.getByRole("option", { name: "Within 64K", exact: true }).click()
  await expect(choice).toHaveText("Within 64K (54K)")
  // Vector reloaded to save it. The choice stayed where it was, with the focus.
  await expect(choice).toBeFocused()
  await expect(popup(page)).toContainText("14K until auto-compact")
  expect((await engine<{ compaction?: unknown }>("/global/config")).body.compaction).toMatchObject({
    max_context: 64_000,
  })
  await choice.click()
  await page.getByRole("option", { name: "Default", exact: true }).click()
  await expect(choice).toHaveText("Default (90K)")
  await expect(popup(page)).toContainText("50K until auto-compact")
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
  await ring(page).click()
  await expect(popup(page)).toContainText("Nothing measured yet.")
  // Nothing to compact, choose or turn off.
  await expect(popup(page).getByRole("button")).toHaveText(["Session details"])
  expect(await context(session.id)).toMatchObject({ state: "empty", tokens: 0, groups: [] })

  expect((await engine("/session/ses_0000000000000000000000000/context")).status).toBe(404)
})
