// The code editor with the Vector agent in it, and the terminals (U34B, SessionTools board): every control, by mouse
// and by keyboard. With the flag off, today's editor and terminal strip are untouched.
// Run: bunx playwright test e2e/signature/session-tools.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { command, editing } from "../tools/signature-scenarios/session-tools"
import { AI_REVIEW } from "../tools/signature-scenarios/changes"
import { installScenario, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"
import { typeBehind } from "./type-behind"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const FEATURE = "packages/app/src/features/pull-requests"

type Setup = {
  on?: boolean
  busy?: boolean
  terminals?: boolean
  failure?: boolean
  command?: () => boolean
  events?: unknown[]
  shell?: (typed: string) => void
  platform?: string
}
async function open(page: Page, input: Setup = {}) {
  const setup = scenario({
    status: input.busy === false ? "idle" : "busy",
    terminals: input.terminals,
    failure: input.failure,
    command: input.command,
    shell: input.shell,
    platform: input.platform,
  })
  const events = setup.mock.events
  // Each connection of the event stream is given what has happened since the last.
  setup.mock.events = () => [...(events?.() ?? []), ...(input.events?.splice(0) ?? [])]
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded" }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

async function openEditor(page: Page, input: Setup = {}) {
  await open(page, input)
  await page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Editor" }).click()
  await expect(editor(page)).toBeVisible()
}

const event = (type: string, properties: object) => ({ directory: "/Users/you/vector", payload: { type, properties } })
const editor = (page: Page) => page.locator("[data-vxs-code-editor]")
const header = (page: Page) => page.locator('[data-vxs-header][data-kind="editor"]')
const files = (page: Page) => editor(page).getByRole("tablist", { name: "Open files" })
const row = (page: Page, path: string) => editor(page).locator(`[role="treeitem"][title="${path}"]`)
const view = (page: Page, name: string) =>
  editor(page).getByRole("tablist", { name: "Code editor views" }).getByRole("tab", { name })
const line = (page: Page, number: number) =>
  editor(page).locator(".line-numbers", { hasText: new RegExp(`^${number}$`) })
const code = (page: Page) => editor(page).locator(".monaco-editor").first()
const codeFocused = (page: Page) => code(page).evaluate((node) => node.contains(document.activeElement))
const messageBox = (page: Page) => page.locator("[data-vector-session-conversation]").getByRole("textbox")
/** Every file the editor saves, as the server is asked to write it. */
function writes(page: Page) {
  const sent: { path: string; content: string }[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/file\/write(\?|$)/.test(request.url())) sent.push(request.postDataJSON())
  })
  return sent
}
const terminals = (page: Page) => page.locator("#terminal-panel")
/** The panel hands an opened terminal the focus for a quarter of a second; a key pressed in it goes to the shell. */
const settled = (page: Page) => page.waitForTimeout(300)
const terminalTabs = (page: Page) => terminals(page).getByRole("tablist", { name: "Terminals" }).getByRole("tab")

test("the editor opens on the file Vector edits, marks its changes and follows its line", async ({ page }) => {
  await open(page)
  await expect(page.getByRole("button", { name: "Watch" })).toBeVisible()
  await page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Editor" }).click()
  await expect(files(page).getByRole("tab", { name: "ai-review.ts" })).toHaveAttribute("aria-selected", "true")
  await expect(header(page).getByText("Following Vector: editing ai-review.ts")).toBeVisible()
  await expect(editor(page).locator(".vector-agent-cursor-label")).toHaveText("Vector")
  await expect(line(page, 145)).toBeInViewport()
  await expect(editor(page).locator(".vxs-code-added")).toHaveCount(8)
  await expect(editor(page).locator(".vxs-code-removed")).toHaveCount(1)
  await expect(page.locator('[data-vxs-part="editor-live-row"]')).toContainText("Editing ai-review.ts")
  // The conversation is the session's own, message box included.
  await expect(page.locator("[data-vector-session-conversation]").getByRole("textbox")).toBeVisible()
  await expect(page.getByText("Vector Codespace opened")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Watch" })).toHaveCount(0)
})

test("an editor opened as an edit begins is not offered to watch what it shows", async ({ page }) => {
  // A command runs first, so that the edit begins when the test says.
  const events: unknown[] = []
  await open(page, { command: () => false, events })
  await expect(page.locator('[data-vxs-composer="work"]')).toBeVisible()
  events.push(event("message.part.updated", { sessionID: WARN_ID, part: editing, time: Date.now() }))
  await expect.poll(() => events.length, { intervals: [10] }).toBe(0)
  await page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Editor" }).click()
  await expect(header(page).getByText("Following Vector: editing ai-review.ts")).toBeVisible()
  // The offer comes a moment after an edit began.
  await page.waitForTimeout(1_000)
  // By itself it stays for ten seconds.
  await expect(page.getByRole("button", { name: "Watch" })).toHaveCount(0, { timeout: 1_000 })
})

test("in a narrow window the editor opens too, with the conversation in its own column", async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 740, height: 800 })
  const chrome = page.locator('[data-vxs-part="sidebar-chrome"]')
  await chrome.getByRole("button", { name: "Editor" }).click()
  await expect(files(page).getByRole("tab", { name: "ai-review.ts" })).toBeVisible()
  await messageBox(page).click()
  await page.keyboard.type("Look here")
  await expect(messageBox(page)).toHaveText("Look here")
  await chrome.getByRole("button", { name: "Agent" }).click()
  await expect(editor(page)).toHaveCount(0)
  await messageBox(page).click()
  await expect(messageBox(page)).toHaveText("Look here")
})

for (const on of [true, false])
  test(`the offer to watch goes once the agent is done (redesign ${on ? "on" : "off"})`, async ({ page }) => {
    const events: unknown[] = []
    await open(page, { on, events })
    await expect(page.getByRole("button", { name: "Watch" })).toBeVisible()
    events.push(event("session.status", { sessionID: WARN_ID, status: { type: "idle" } }))
    // By itself it stays for ten seconds.
    await expect(page.getByRole("button", { name: "Watch" })).toHaveCount(0, { timeout: 4_000 })
  })

for (const on of [true, false])
  test(`an edit that waits for permission is not offered to watch until it is made (redesign ${on ? "on" : "off"})`, async ({
    page,
  }) => {
    const tool = { messageID: "msg_1011_assistant", callID: "call_c_edit" }
    const ask = { id: "per_edit", sessionID: WARN_ID, permission: "edit", patterns: [AI_REVIEW], tool }
    const events: unknown[] = [event("permission.asked", { ...ask, metadata: {}, always: [] })]
    await open(page, { on, events })
    await expect(page.getByRole("button", { name: "Allow once" })).toBeVisible()
    const watch = page.getByRole("button", { name: "Watch" })
    // Longer than the moment a call has to say that it asks.
    await page.waitForTimeout(1_000)
    await expect(watch).toHaveCount(0)
    // A connection that ends just then takes what it was given with it: it is said again.
    await expect(async () => {
      events.push(
        event("permission.replied", { sessionID: WARN_ID, requestID: "per_edit", reply: "once" }),
        event("file.edited", { file: `/Users/you/vector/${AI_REVIEW}`, sessionID: WARN_ID, ...tool, agent: "build" }),
      )
      await expect(watch).toBeVisible({ timeout: 2_000 })
    }).toPass()
    if (!on) return
    // It stands on the line that says what goes on, and covers nothing of the chat.
    await expect(page.locator('[data-vxs-composer="work"]').getByRole("button")).toHaveAccessibleName(
      "Watch: Vector is editing ai-review.ts",
    )
    await expect(page.locator('[data-vxs="toast"]')).toHaveCount(0)
    await watch.press("Enter")
    await expect(files(page).getByRole("tab", { name: "ai-review.ts" })).toBeVisible()
  })

for (const on of [true, false])
  test(`a question goes first: the offer to watch stands back while it is open (redesign ${on ? "on" : "off"})`, async ({
    page,
  }) => {
    const options = [{ label: "3000", description: "The usual one" }]
    const questions = [{ header: "Port", question: "Which port?", options }]
    const events: unknown[] = []
    await open(page, { on, events })
    const watch = page.getByRole("button", { name: "Watch" })
    const said = page.locator("body").getByText("is editing ai-review.ts")
    await expect(watch).toBeVisible()
    await expect(said).toHaveCount(1)
    events.push(event("question.asked", { id: "que_port", sessionID: WARN_ID, questions }))
    await expect(page.getByText("Which port?").first()).toBeVisible()
    // By itself it stays for ten seconds.
    await expect(watch).toHaveCount(0, { timeout: 4_000 })
    await expect(said).toHaveCount(0)
    // Another edit meanwhile, by a helper, does not bring it back over the question.
    const tool = { messageID: "msg_1011_assistant", callID: "call_c_edit" }
    const edited = event("file.edited", {
      file: `/Users/you/vector/${AI_REVIEW}`,
      sessionID: WARN_ID,
      ...tool,
      agent: "build",
    })
    events.push(edited)
    await page.waitForTimeout(1_000)
    await expect(watch).toHaveCount(0)
    await expect(async () => {
      events.push(event("question.replied", { sessionID: WARN_ID, requestID: "que_port", answers: [["3000"]] }), edited)
      await expect(watch).toBeVisible({ timeout: 2_000 })
    }).toPass()
  })

test("in the editor too the note of what is edited stands back while a question is open", async ({ page }) => {
  const events: unknown[] = []
  await openEditor(page, { events })
  const note = page.locator('[data-vxs-part="editor-following"]')
  const live = page.locator('[data-vxs-part="editor-live-row"]')
  await expect(note).toHaveText("Following Vector: editing ai-review.ts")
  await expect(live).toContainText("Editing ai-review.ts")
  const questions = [{ header: "Port", question: "Which port?", options: [{ label: "3000", description: "Usual" }] }]
  events.push(event("question.asked", { id: "que_port", sessionID: WARN_ID, questions }))
  await expect(page.getByText("Which port?").first()).toBeVisible()
  await expect(note).toHaveText("Following Vector")
  await expect(live).not.toContainText("Editing")
  await expect(async () => {
    events.push(event("question.replied", { sessionID: WARN_ID, requestID: "que_port", answers: [["3000"]] }))
    await expect(note).toHaveText("Following Vector: editing ai-review.ts", { timeout: 2_000 })
  }).toPass()
})

for (const on of [true, false])
  test(`an edit that failed is not offered to watch (redesign ${on ? "on" : "off"})`, async ({ page }) => {
    const part = {
      id: "prt_c_edit",
      sessionID: WARN_ID,
      messageID: "msg_1011_assistant",
      type: "tool",
      callID: "call_c_edit",
      tool: "edit",
      state: { status: "error", input: {}, error: "Found multiple matches for oldString.", time: { start: 1, end: 2 } },
    }
    await open(page, { on, events: [event("message.part.updated", { sessionID: WARN_ID, part, time: Date.now() })] })
    await expect(page.locator("[data-vector-session-conversation]").getByRole("textbox")).toBeVisible()
    await page.waitForTimeout(1_000)
    await expect(page.getByRole("button", { name: "Watch" })).toHaveCount(0)
  })

test("beside the code a finished call is 36 px high, and its arrow comes for the pointer and the keyboard", async ({
  page,
}) => {
  await openEditor(page)
  const shell = page.locator("[data-vxs-transcript]").getByRole("button", { name: /^Shell/ })
  const arrow = shell.locator('[data-slot="collapsible-arrow"]')
  await shell.scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  expect((await shell.boundingBox())!.height).toBe(36)
  await expect(arrow).toHaveCSS("opacity", "0")
  await shell.hover()
  await expect(arrow).toHaveCSS("opacity", "1")
  await shell.click()
  await expect(shell).toHaveAttribute("aria-expanded", "true")
  await page.mouse.move(0, 0)
  await expect(arrow).toHaveCSS("opacity", "1")
  await shell.press("Enter")
  await expect(shell).toHaveAttribute("aria-expanded", "false")
})

test("a call that runs is no button, and becomes one in place once there is something to open", async ({ page }) => {
  const events: unknown[] = []
  let done = false
  await openEditor(page, { events, command: () => done })
  const row = page.locator('[data-timeline-part-id="prt_c_command"] [data-slot="collapsible-trigger"]').first()
  await expect(row).toContainText("bun test evidence")
  await expect(row).not.toHaveAttribute("role")
  await expect(row).not.toHaveAttribute("tabindex")
  await expect(row).not.toHaveAttribute("aria-expanded")
  await row.hover()
  await expect(row).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
  await row.evaluate((node) => node.setAttribute("data-same", ""))
  done = true
  events.push({
    directory: "/Users/you/vector",
    payload: {
      type: "message.part.updated",
      properties: { sessionID: WARN_ID, part: command(true), time: Date.now() },
    },
  })
  await expect(row).toHaveAttribute("role", "button")
  await expect(row).toHaveAttribute("data-same", "")
  await expect(row).toHaveAttribute("tabindex", "0")
  await row.focus()
  await page.keyboard.press("Space")
  await expect(row).toHaveAttribute("aria-expanded", "true")
  await expect(page.locator(`[id="${await row.getAttribute("aria-controls")}"]`)).toBeVisible()
  await page.keyboard.press("Enter")
  await expect(row).toHaveAttribute("aria-expanded", "false")
  // A letter or an arrow does not send the keyboard to the message box.
  await page.keyboard.press("k")
  await page.keyboard.press("ArrowDown")
  await expect(row).toBeFocused()
})

test("the header's switches: Vector Tab, follow, Explorer, agent column, and the way back", async ({ page }) => {
  await openEditor(page)
  const tab = header(page).getByRole("switch", { name: "Vector Tab" })
  await expect(tab).toHaveAttribute("aria-checked", "true")
  await tab.focus()
  await page.keyboard.press("Space")
  await expect(tab).toHaveAttribute("aria-checked", "false")
  await tab.click()
  await expect(tab).toHaveAttribute("aria-checked", "true")

  await header(page).getByRole("button", { name: "Stop following the agent" }).click()
  await expect(header(page).getByText("Following Vector")).toHaveCount(0)
  await expect(header(page).getByRole("button", { name: "Follow the agent" })).toHaveAttribute("aria-pressed", "false")

  await header(page).getByRole("button", { name: "Hide Explorer" }).click()
  await expect(editor(page).getByRole("tree")).toHaveCount(0)
  await header(page).getByRole("button", { name: "Show Explorer" }).click()
  await expect(editor(page).getByRole("tree")).toBeVisible()

  const column = page.locator("[data-vector-session-conversation]")
  await expect.poll(() => column.evaluate((node) => (node as HTMLElement).offsetWidth)).toBe(338)
  await header(page).getByRole("button", { name: "Hide Vector Agent" }).click()
  await expect.poll(() => column.evaluate((node) => (node as HTMLElement).offsetWidth)).toBe(0)
  await header(page).getByRole("button", { name: "Show Vector Agent" }).click()
  await expect(column.getByRole("textbox")).toBeVisible()

  await header(page).getByRole("button", { name: "Back to Vector Agent" }).click()
  await expect(editor(page)).toHaveCount(0)
  await expect(header(page)).toHaveCount(0)
  await expect(page.locator('[data-vxs-header] [data-vxs-part="header-menu"]').getByRole("button")).toBeVisible()
  await expect(messageBox(page)).toBeFocused()
})

test("the Explorer works by keyboard, and the file tabs open, move and close", async ({ page }) => {
  // Nothing runs: an agent that is followed would open its file again.
  await openEditor(page, { busy: false })
  // The folders of changed files are open already.
  await row(page, `${FEATURE}/ai-review.ts`).click()
  await page.keyboard.press("ArrowLeft")
  await expect(row(page, FEATURE)).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(row(page, FEATURE)).toHaveAttribute("aria-expanded", "false")
  await expect(row(page, FEATURE)).toBeFocused()
  await expect(row(page, `${FEATURE}/ai-review.ts`)).toHaveCount(0)
  await page.keyboard.press("ArrowRight")
  await expect(row(page, `${FEATURE}/ai-review.ts`)).toBeVisible()
  await expect(row(page, `${FEATURE}/evidence-state.ts`)).toContainText("A")

  await row(page, `${FEATURE}/pull-requests.tsx`).focus()
  await page.keyboard.press("Enter")
  const second = files(page).getByRole("tab", { name: "pull-requests.tsx" })
  await expect(second).toHaveAttribute("aria-selected", "true")
  await second.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(files(page).getByRole("tab", { name: "ai-review.ts" })).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(second).toBeFocused()
  await page.keyboard.press("Delete")
  await expect(second).toHaveCount(0)
  await row(page, `${FEATURE}/pull-requests.tsx`).click()
  await second.click({ button: "middle" })
  await expect(second).toHaveCount(0)
  await files(page).getByRole("tab", { name: "ai-review.ts" }).focus()
  await page.keyboard.press("Delete")
  await expect(files(page)).toHaveCount(0)
  await expect(editor(page).getByText("Open a file to begin")).toBeVisible()
  await expect(editor(page).locator('[role="treeitem"]:focus, [role="tab"]:focus')).toHaveCount(1)

  // A file dragged from the Explorer carries what the message box reads as a mention.
  const carried = await row(page, "README.md").evaluate((node) => {
    const event = new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer() })
    node.dispatchEvent(event)
    return { draggable: (node as HTMLElement).draggable, text: event.dataTransfer?.getData("text/plain") }
  })
  expect(carried).toEqual({ draggable: true, text: "file:README.md" })
})

test("with no changed file the Explorer still lists the project, and nothing claims an agent is live", async ({
  page,
}) => {
  await openEditor(page, { busy: false, terminals: true })
  await expect(editor(page).getByText("Open a file to begin")).toBeVisible()
  await expect(row(page, "README.md")).toBeVisible()
  await expect(page.locator('[data-vxs-part="editor-live-row"]')).toHaveCount(0)
})

test("Escape in the terminal or the message box leaves the editor open", async ({ page }) => {
  await openEditor(page, { busy: false, terminals: true })
  await page.keyboard.press("Control+Backquote")
  await expect(terminals(page)).toHaveAttribute("aria-hidden", "false")
  await terminals(page).locator("textarea").focus()
  await page.keyboard.press("Escape")
  await messageBox(page).focus()
  await page.keyboard.press("Escape")
  await expect(editor(page)).toBeVisible()
  await row(page, "README.md").focus()
  await page.keyboard.press("Escape")
  await expect(editor(page)).toHaveCount(0)
})

test("the code editor keeps its own keys, and the palette still opens from it with another", async ({ page }) => {
  await openEditor(page, { busy: false, platform: "Win32" })
  const sent = writes(page)
  await row(page, "README.md").click()
  await code(page).click()
  await page.keyboard.type("hello")
  await page.keyboard.press("Control+BracketRight")
  await expect.poll(() => sent.at(-1)?.content).toMatch(/^\s+hello$/)
  await page.keyboard.press("Control+BracketLeft")
  await expect.poll(() => sent.at(-1)?.content).toBe("hello")
  await expect(editor(page)).toBeVisible()
  await page.keyboard.press("Control+k")
  const field = editor(page).getByRole("textbox", { name: "Edit with Vector" })
  await expect(field).toBeFocused()
  await expect(page.locator("[data-vxs-palette]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect.poll(() => codeFocused(page)).toBe(true)
  await page.keyboard.press("Control+p")
  await expect(page.locator("[data-vxs-palette]")).toBeVisible()
})

test("outside a Mac, Ctrl keys pressed in a terminal go to the shell and run no command", async ({ page }) => {
  const typed: string[] = []
  await open(page, { busy: false, terminals: true, shell: (text) => typed.push(text), platform: "Win32" })
  const url = page.url()
  await page.locator('[data-vxs-tool="terminal"]').click()
  await expect(terminals(page)).toHaveAttribute("aria-hidden", "false")
  await expect(terminals(page).locator('[data-component="terminal"] canvas')).toBeVisible()
  await settled(page)
  await terminals(page).locator("textarea").focus()
  for (const [key, bytes] of [
    ["p", "\x10"],
    ["k", "\x0b"],
    ["n", "\x0e"],
    ["b", "\x02"],
    ["BracketLeft", "\x1b"],
  ]) {
    await page.keyboard.press(`Control+${key}`)
    await expect.poll(() => typed.join("")).toContain(bytes)
  }
  await expect(page.locator("[data-vxs-palette]")).toHaveCount(0)
  await expect(page.locator("[data-vxs-sidebar]").first()).toHaveAttribute("data-mode", "expanded")
  expect(page.url()).toBe(url)
  // They are Vector's everywhere else.
  await page.locator('[data-component="prompt-input"]').focus()
  await page.keyboard.press("Control+k")
  await expect(page.locator("[data-vxs-palette]")).toBeVisible()
})

test("a file the user comes back to is where they left it, its change marks moved with what they typed", async ({
  page,
}) => {
  await openEditor(page, { busy: false })
  const sent = writes(page)
  await row(page, `${FEATURE}/ai-review.ts`).click()
  await code(page).click()
  await page.keyboard.press("ControlOrMeta+Home")
  await page.keyboard.type("// one\n// two\n// three\n")
  await page.keyboard.press("ControlOrMeta+End")
  const top = (selector: string) =>
    editor(page)
      .locator(selector)
      .first()
      .evaluate((node) => Math.round(node.getBoundingClientRect().top))
  await expect(line(page, 148)).toBeInViewport()
  await expect(editor(page).locator(".vxs-code-added")).toHaveCount(8)
  const before = await top(".vxs-code-added")
  // pull-requests.tsx has not been opened before, so the code is taken down while it loads.
  await row(page, `${FEATURE}/pull-requests.tsx`).click()
  await expect(files(page).getByRole("tab", { name: "pull-requests.tsx" })).toHaveAttribute("aria-selected", "true")
  await expect(line(page, 1)).toBeInViewport()
  await files(page).getByRole("tab", { name: "ai-review.ts" }).click()
  await expect(line(page, 148)).toBeInViewport()
  await expect(editor(page).locator(".vxs-code-added")).toHaveCount(8)
  expect(await top(".vxs-code-added")).toBe(before)
  // Nothing but the edit was saved, and the last save has it.
  await expect(files(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0)
  expect(sent.length).toBeGreaterThan(0)
  expect(sent.filter((item) => !item.content.startsWith("// one\n"))).toEqual([])
})

test("Search finds text, opens a hit at its line, and says when nothing matches", async ({ page }) => {
  await openEditor(page)
  await view(page, "Explorer").focus()
  await page.keyboard.press("ArrowRight")
  await expect(view(page, "Search files in Code Editor")).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ArrowRight")
  await expect(view(page, "Problems")).toBeFocused()
  await view(page, "Search files in Code Editor").click()
  const field = editor(page).getByRole("searchbox", { name: "Search files in Code Editor" })
  await expect(field).toBeFocused()
  await field.fill("evidenceState(")
  const hits = editor(page).locator('[data-vxs-part="editor-hit"]')
  await expect(hits).toHaveCount(4)
  await hits.filter({ hasText: "298" }).click()
  await expect(files(page).getByRole("tab", { name: "pull-requests.tsx" })).toHaveAttribute("aria-selected", "true")
  await expect(line(page, 298)).toBeInViewport()
  await field.fill("nothing here")
  await expect(editor(page).getByText("No results in this workspace")).toBeVisible()
})

test("Problems lists what is wrong in the open file, jumps to it and can ignore it", async ({ page }) => {
  await openEditor(page)
  await view(page, "Problems").click()
  await expect(editor(page).getByText("No problems in ai-review.ts")).toBeVisible()
  await editor(page).locator(".monaco-editor .view-line", { hasText: "Evidence is current" }).click()
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
  await page.keyboard.type('const token = "abcdefgh1234')
  const problem = editor(page).locator('[data-vxs-part="editor-problem"]', { hasText: "Possible hardcoded secret" })
  await expect(problem).toContainText("Line 142")
  await problem.getByRole("button", { name: /Line 142/ }).click()
  await expect(line(page, 142)).toBeInViewport()
  await problem.getByRole("button", { name: "Ignore" }).click()
  await expect(problem).toHaveCount(0)
})

test("an agent's copy: the note on the shared file, watching it, and the way back to your version", async ({
  page,
}) => {
  await openEditor(page)
  await page
    .locator('[data-vxs-part="editor-live-row"]')
    .getByRole("button", { name: /Swarm worker 2/ })
    .click()
  const copy = editor(page).getByText("Agent's copy, read-only")
  await expect(copy).toBeVisible()
  await editor(page).getByRole("button", { name: "Stop watching Swarm worker 2" }).click()
  await expect(copy).toHaveCount(0)
  await expect(files(page).getByRole("tab", { name: "ai-review.ts" })).toHaveAttribute("aria-selected", "true")
  await page
    .locator('[data-vxs-part="editor-live-row"]')
    .getByRole("button", { name: /Swarm worker 2/ })
    .click()
  await expect(copy).toBeVisible()
  const worker = page.locator('[data-vxs-part="editor-live-row"]').getByRole("button", { name: /Swarm worker 2/ })
  await worker.focus()
  await page.keyboard.press("Enter")
  await expect(worker).toBeFocused()
  await editor(page).getByRole("button", { name: "Open your version" }).click()
  await expect.poll(() => codeFocused(page)).toBe(true)
  await expect(files(page).getByRole("tab", { name: "menu.tsx" })).toHaveAttribute("aria-selected", "true")
  await expect(
    editor(page).getByText("Swarm worker 2 is editing an isolated copy of this file in its own workspace."),
  ).toBeVisible()
})

test("typing marks the file unsaved; Edit with Vector opens on its shortcut and closes on Escape", async ({ page }) => {
  await openEditor(page, { busy: false })
  await row(page, "README.md").click()
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await page.keyboard.type("hello")
  await expect(files(page).getByRole("img", { name: "Unsaved changes" })).toBeVisible()
  await page.keyboard.press("ControlOrMeta+k")
  const field = editor(page).getByRole("textbox", { name: "Edit with Vector" })
  await expect(field).toBeFocused()
  await expect(editor(page).getByRole("button", { name: "Edit", exact: true })).toBeDisabled()
  await field.fill("Say hello twice")
  await expect(editor(page).getByRole("button", { name: "Edit", exact: true })).toBeEnabled()
  // Escape that drops an input method's suggestion is not one for the box.
  const session = await page.context().newCDPSession(page)
  await session.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 })
  await page.keyboard.press("Escape")
  await expect(field).toBeFocused()
  await session.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 })
  await page.keyboard.press("Escape")
  await expect(field).toHaveCount(0)
  await expect.poll(() => codeFocused(page)).toBe(true)
  // By Tab too: the tab, its Close button, then the code.
  await files(page).getByRole("tab", { name: "README.md" }).focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Tab")
  await expect.poll(() => codeFocused(page)).toBe(true)
})

test("an edit saves by itself, and one made just before the editor closes is not lost", async ({ page }) => {
  await openEditor(page, { busy: false })
  const sent = writes(page)
  await row(page, "README.md").click()
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await page.keyboard.type("hello")
  await expect.poll(() => sent.at(-1)?.content).toBe("hello")
  await expect(files(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0)
  // Typing on while a save runs loses nothing.
  await page.keyboard.press("Enter")
  for (const word of "one two three four five six".split(" ")) {
    await page.keyboard.type(`${word} `)
    await page.waitForTimeout(word.length % 2 ? 700 : 350)
  }
  // Also on Windows, which this browser says it runs on: a file without line ends gets "\n".
  const content = () => sent.at(-1)?.content
  await expect.poll(content).toBe("hello\none two three four five six ")
  await page.keyboard.type("again")
  await header(page).getByRole("button", { name: "Back to Vector Agent" }).click()
  await expect(editor(page)).toHaveCount(0)
  await expect.poll(content).toBe("hello\none two three four five six again")
  // ai-review.ts was open and not edited: it is not written. The editor's own save is not someone else's change.
  expect(sent.filter((item) => item.path !== "README.md")).toEqual([])
  await expect(page.getByText("Workspace file changed")).toHaveCount(0)
})

for (const computer of ["Windows NT 10.0; Win64; x64", "X11; Linux x86_64"])
  test.describe(`line ends on ${computer.split(" ")[0]}`, () => {
    test.use({
      userAgent: `Mozilla/5.0 (${computer}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`,
    })

    test("a save changes what was typed, and no line end or space of another line", async ({ page }) => {
      const events: unknown[] = []
      await openEditor(page, { busy: false, events })
      const outside = async (content: string) => {
        await page.evaluate(
          (body) => fetch("http://127.0.0.1:4096/file/write", { method: "POST", body: JSON.stringify(body) }),
          { path: "README.md", content },
        )
        events.push({
          directory: "/Users/you/vector",
          payload: { type: "file.watcher.updated", properties: { file: "README.md", event: "change" } },
        })
      }
      const lines = editor(page).locator(".monaco-editor .view-line")
      const sent = writes(page)
      const saved = () => sent.at(-1)?.content
      await row(page, "README.md").click()
      await lines.first().click()
      await expect.poll(() => codeFocused(page)).toBe(true)
      // The caret goes to the end of the first line, and a word and a new line are typed there.
      const type = async (text: string, last: string) => {
        await outside(text)
        await expect(lines.filter({ hasText: last })).toBeVisible()
        await page.keyboard.press("ControlOrMeta+Home")
        await page.keyboard.press("End")
        await page.keyboard.type("!")
        await page.keyboard.press("Enter")
        await page.keyboard.type("new")
      }
      await type("a  \nb\t\n\nlf", "lf")
      await expect.poll(saved).toBe("a  !\nnew\nb\t\n\nlf")
      await type("a  \r\nb\t\r\n\r\ncrlf\r\n", "crlf")
      await expect.poll(saved).toBe("a  !\r\nnew\r\nb\t\r\n\r\ncrlf\r\n")
      await type("a\nb\r\nc\nmixed\r\n\r\n", "mixed")
      await expect.poll(saved).toBe("a!\nnew\r\nb\r\nc\nmixed\r\n\r\n")
      await outside("a!\nnew\nb\r\nc\nmixed\r\n\r\n")
      await expect(lines.filter({ hasText: "mixed" })).toBeVisible()
      await page.keyboard.press("ControlOrMeta+Home")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("End")
      // The same words with other line ends, as git writes them: the next save has the new ones.
      await outside("a!\nnew\nb\nc\nmixed\n\n")
      await page.waitForTimeout(1500)
      await page.keyboard.type("er")
      await expect.poll(saved).toBe("a!\nnewer\nb\nc\nmixed\n\n")
      // Everything deleted and taken back: the file as it was.
      await outside("one\r\ntwo\r\nback")
      await expect(lines.filter({ hasText: "back" })).toBeVisible()
      await page.keyboard.press("ControlOrMeta+a")
      await page.keyboard.press("Delete")
      await expect.poll(saved).toBe("")
      await page.keyboard.press("ControlOrMeta+z")
      await expect.poll(saved).toBe("one\r\ntwo\r\nback")
    })

    test("lines cut, moved, indented and taken back keep their own ends", async ({ page }) => {
      const events: unknown[] = []
      await openEditor(page, { busy: false, events })
      const outside = async (content: string) => {
        await page.evaluate(
          (body) => fetch("http://127.0.0.1:4096/file/write", { method: "POST", body: JSON.stringify(body) }),
          { path: "README.md", content },
        )
        events.push({
          directory: "/Users/you/vector",
          payload: { type: "file.watcher.updated", properties: { file: "README.md", event: "change" } },
        })
      }
      const lines = editor(page).locator(".monaco-editor .view-line")
      const sent = writes(page)
      const saved = () => sent.at(-1)?.content
      await row(page, "README.md").click()
      await lines.first().click()
      await expect.poll(() => codeFocused(page)).toBe(true)
      // Two lines cut and taken back, and two carets at once: every line keeps its own end.
      await outside("a\nb\r\nc\r\nd\nundo\n")
      await expect(lines.filter({ hasText: "undo" })).toBeVisible()
      await page.keyboard.press("ControlOrMeta+Home")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Shift+ArrowDown")
      await page.keyboard.press("Shift+ArrowDown")
      await page.keyboard.press("Delete")
      await expect.poll(saved).toBe("a\nd\nundo\n")
      await page.keyboard.press("ControlOrMeta+z")
      await expect.poll(saved).toBe("a\nb\r\nc\r\nd\nundo\n")
      await page.keyboard.press("ControlOrMeta+Home")
      await lines.filter({ hasText: "undo" }).click({ modifiers: ["Alt"] })
      await page.keyboard.press("Home")
      await page.keyboard.press("Enter")
      await expect.poll(saved).toBe("\na\nb\r\nc\r\nd\n\nundo\n")
      await page.keyboard.press("Escape")
      // A line moved with the keyboard, and more lines indented at once than the editor tells of one by one.
      await outside("a\nb\r\nc\r\nd\nmove\n")
      await expect(lines.filter({ hasText: "move" })).toBeVisible()
      await page.keyboard.press("ControlOrMeta+Home")
      await page.keyboard.press("ArrowDown")
      await page.keyboard.press("Alt+ArrowDown")
      await expect.poll(saved).toBe("a\nc\r\nb\r\nd\nmove\n")
      const many = Array.from({ length: 1200 }, (_, index) => `many${index % 3 ? "\n" : "\r\n"}`)
      await outside(many.join(""))
      await expect(lines.filter({ hasText: "many" }).first()).toBeVisible()
      await page.keyboard.press("ControlOrMeta+a")
      await page.keyboard.press("Tab")
      await expect.poll(saved).toBe(many.map((line) => `  ${line}`).join(""))
    })
  })

test("what another program writes is shown, and never written over unseen", async ({ page }) => {
  const events: unknown[] = []
  await openEditor(page, { busy: false, events })
  const outside = async (content: string) => {
    await page.evaluate(
      (body) => fetch("http://127.0.0.1:4096/file/write", { method: "POST", body: JSON.stringify(body) }),
      { path: "README.md", content },
    )
    events.push({
      directory: "/Users/you/vector",
      payload: { type: "file.watcher.updated", properties: { file: "README.md", event: "change" } },
    })
  }
  const text = editor(page).locator(".monaco-editor .view-lines")
  const notice = page.getByText("Workspace file changed")
  await row(page, "README.md").click()
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await expect.poll(() => codeFocused(page)).toBe(true)

  // Nothing typed: the new text comes in under the caret, and moving the caret writes nothing back.
  const sent = writes(page)
  await outside("agent")
  await expect(text).toHaveText("agent")
  await page.keyboard.press("ArrowRight")
  await page.waitForTimeout(1500)
  expect(sent.map((item) => item.content)).toEqual(["agent"])
  await expect(notice).toHaveCount(0)

  // Typed and saved, the caret still in the code: the next text comes in too.
  await page.keyboard.press("End")
  await page.keyboard.type(" me")
  await expect.poll(() => sent.at(-1)?.content).toBe("agent me")
  await expect(files(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0)
  await outside("agent")
  await expect(text).toHaveText("agent")
  await expect(notice).toHaveCount(0)
  sent.length = 0

  // Something typed: both stay, the user is told, and closing the file does not decide it either.
  await page.keyboard.press("End")
  await page.keyboard.type("!")
  await outside("agent again")
  await expect(notice.first()).toBeVisible()
  await expect(text).toHaveText("agent!")
  await files(page).getByRole("button", { name: "Close README.md" }).click()
  await page.waitForTimeout(1000)
  expect(sent.map((item) => item.content)).toEqual(["agent again"])

  // The draft outlives the editor.
  await header(page).getByRole("button", { name: "Back to Vector Agent" }).click()
  await page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Editor" }).click()
  await row(page, "README.md").click()
  await expect(text).toHaveText("agent!")
  await expect(files(page).getByRole("img", { name: "Unsaved changes" })).toBeVisible()
  expect(sent.map((item) => item.content)).toEqual(["agent again"])
})

test("lines another program puts in above the caret do not move what is typed next to another line", async ({
  page,
}) => {
  const events: unknown[] = []
  await openEditor(page, { busy: false, events })
  const outside = async (content: string) => {
    await page.evaluate(
      (body) => fetch("http://127.0.0.1:4096/file/write", { method: "POST", body: JSON.stringify(body) }),
      { path: "README.md", content },
    )
    events.push({
      directory: "/Users/you/vector",
      payload: { type: "file.watcher.updated", properties: { file: "README.md", event: "change" } },
    })
  }
  const text = editor(page).locator(".monaco-editor .view-lines")
  const lines = Array.from({ length: 8 }, (_, index) => `line ${index + 1}`)
  await outside(lines.join("\n"))
  await row(page, "README.md").click()
  await text.getByText("line 5", { exact: true }).click()
  await page.keyboard.press("End")
  await expect.poll(() => codeFocused(page)).toBe(true)
  const sent = writes(page)

  // Above it, below it, and the line right under it, all at once.
  const next = ["new 1", "new 2", ...lines.slice(0, 5), "under", ...lines.slice(5, 7), "last"]
  await outside(next.join("\n"))
  await expect(text).toContainText("new 1")
  await page.keyboard.type("!")
  await expect.poll(() => sent.at(-1)?.content).toBe(next.join("\n").replace("line 5", "line 5!"))

  // At the start of a line, what comes in before it pushes it down.
  await page.keyboard.press("Home")
  await outside((sent.at(-1)?.content ?? "").replace("line 5!", "before\nline 5!"))
  await expect(text).toContainText("before")
  await page.keyboard.type("?")
  await expect.poll(() => sent.at(-1)?.content).toContain("before\n?line 5!")

  // A block that is wrapped and indented, the caret at the end of one of its lines.
  await outside("one()\ntwo()\nthree()\nfour()")
  await expect(text).toContainText("four()")
  await text.getByText("three()", { exact: true }).click()
  await page.keyboard.press("End")
  await outside("try {\n  one()\n  two()\n  three()\n  four()\n} catch {}\n")
  await expect(text).toContainText("catch")
  await page.keyboard.type("!")
  await expect.poll(() => sent.at(-1)?.content).toContain("  two()\n  three()!\n  four()")
  // Taking the letter back leaves the other side's change.
  await page.keyboard.press("ControlOrMeta+z")
  await expect.poll(() => sent.at(-1)?.content).toContain("try {\n  one()\n  two()\n  three()\n  four()")
})

test("an agent that goes to another file waits until the user has stopped writing in this one", async ({ page }) => {
  const events: unknown[] = []
  await openEditor(page, { events })
  const edits = (path: string, callID: string, sessionID = WARN_ID) =>
    events.push({
      directory: "/Users/you/vector",
      payload: {
        type: "message.part.updated",
        properties: {
          sessionID,
          time: Date.now(),
          part: {
            id: `prt_${callID}`,
            sessionID,
            messageID: "msg_follow_other",
            type: "tool",
            tool: "edit",
            callID,
            state: {
              status: "running",
              input: { filePath: `/Users/you/vector/${path}`, oldString: "a", newString: "b" },
              time: { start: Date.now() },
            },
          },
        },
      },
    })
  const tab = (name: string) => files(page).getByRole("tab", { name })
  await expect(tab("ai-review.ts")).toHaveAttribute("aria-selected", "true")
  await row(page, "README.md").click()
  await expect(tab("README.md")).toHaveAttribute("aria-selected", "true")
  const sent = writes(page)
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await page.keyboard.type("on")

  edits(`${FEATURE}/evidence-state.ts`, "one")
  const go = header(page).getByRole("button", { name: "Go to Vector in evidence-state.ts" })
  await expect(go).toBeVisible()
  await page.keyboard.type("e word")
  await expect(tab("README.md")).toHaveAttribute("aria-selected", "true")
  // Three seconds without a key, and the editor follows again.
  await expect(tab("evidence-state.ts")).toHaveAttribute("aria-selected", "true", { timeout: 6_000 })
  await expect(go).toHaveCount(0)
  expect([...new Set(sent.map((item) => item.path))]).toEqual(["README.md"])
  expect(sent.at(-1)?.content).toContain("one word")

  // Or at once: the button, or leaving the code.
  await row(page, "README.md").click()
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await page.keyboard.type("x")
  edits(`${FEATURE}/pull-requests.tsx`, "two")
  await header(page).getByRole("button", { name: "Go to Vector in pull-requests.tsx" }).click()
  await expect(tab("pull-requests.tsx")).toHaveAttribute("aria-selected", "true")
  await row(page, "README.md").click()
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await page.keyboard.type("y")
  edits(`${FEATURE}/ai-review.ts`, "three")
  await expect(header(page).getByRole("button", { name: "Go to Vector in ai-review.ts" })).toBeVisible()
  await messageBox(page).click()
  await expect(tab("ai-review.ts")).toHaveAttribute("aria-selected", "true", { timeout: 2_000 })

  // Another chat's agent in the same checkout is not this one's.
  edits(`${FEATURE}/pull-requests.tsx`, "four", "ses_other_chat")
  await page.waitForTimeout(1_500)
  await expect(tab("ai-review.ts")).toHaveAttribute("aria-selected", "true")
  await expect(header(page).getByText("Following Vector: editing ai-review.ts")).toBeVisible()
})

test("the version on disk can be had back, and a file that cannot be saved says so once", async ({ page }) => {
  const events: unknown[] = []
  await openEditor(page, { busy: false, events })
  const outside = async (content: string) => {
    await page.evaluate(
      (body) => fetch("http://127.0.0.1:4096/file/write", { method: "POST", body: JSON.stringify(body) }),
      { path: "README.md", content },
    )
    events.push({
      directory: "/Users/you/vector",
      payload: { type: "file.watcher.updated", properties: { file: "README.md", event: "change" } },
    })
  }
  const text = editor(page).locator(".monaco-editor .view-lines")
  await outside("hello")
  await row(page, "README.md").click()
  await expect(text).toHaveText("hello")
  await text.locator(".view-line").first().click()
  await page.keyboard.press("End")
  await page.keyboard.type("!")
  await outside("agent")
  await page.getByRole("button", { name: "Use the other version" }).first().click()
  await expect(text).toHaveText("agent")
  await expect(files(page).getByRole("img", { name: "Unsaved changes" })).toHaveCount(0)

  // The letter taken back by hand comes to the same.
  await text.locator(".view-line").first().click()
  await page.keyboard.press("End")
  await page.keyboard.type("?")
  await outside("agent again")
  await expect(text).toHaveText("agent?")
  await expect(page.getByText("Workspace file changed").first()).toBeVisible()
  await page.keyboard.press("ControlOrMeta+z")
  await expect(text).toHaveText("agent again")

  await page.route(/\/file\/write(\?|$)/, (route) => route.fulfill({ status: 400, body: "{}" }))
  await page.keyboard.type("x")
  const failed = page.getByText("Could not save edit")
  await expect(failed).toHaveCount(1)
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowLeft"]) {
    await page.keyboard.press(key)
    await page.waitForTimeout(600)
  }
  await expect(failed).toHaveCount(1)
})

test("a file picked in the search palette opens in the code editor", async ({ page }) => {
  await openEditor(page, { busy: false })
  await page.route(/\/find\/file\?/, (route) =>
    route.fulfill({ json: ["README.md"], headers: { "access-control-allow-origin": "*" } }),
  )
  await page.keyboard.press("Meta+p")
  const palette = page.locator("[data-vxs-palette]")
  await palette.getByRole("combobox").fill("README")
  await palette.getByRole("option", { name: /README\.md/ }).click()
  await expect(palette).toHaveCount(0)
  await expect(files(page).getByRole("tab", { name: "README.md" })).toHaveAttribute("aria-selected", "true")
  await expect(editor(page)).toBeVisible()
})

test("Escape belongs to the code while the caret is in it, and closes the editor from the Explorer", async ({
  page,
}) => {
  await openEditor(page, { busy: false })
  await row(page, "README.md").click()
  await editor(page).locator(".monaco-editor .view-line").first().click()
  await page.keyboard.press("Shift+Home")
  await page.waitForTimeout(600)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  await expect(editor(page)).toBeVisible()
  await row(page, "README.md").focus()
  await page.keyboard.press("Escape")
  await expect(editor(page)).toHaveCount(0)
})

test("Escape while the sidebar is dragged ends the drag and leaves the editor open", async ({ page }) => {
  await openEditor(page)
  const edge = page.locator('[data-vxs-part="sidebar-resize"]')
  const before = await edge.boundingBox()
  await edge.hover()
  await page.mouse.down()
  await page.mouse.move(before!.x + 60, 400, { steps: 4 })
  await expect(edge).toHaveAttribute("data-dragging", "")
  await page.keyboard.press("Escape")
  await expect(edge).not.toHaveAttribute("data-dragging")
  await page.mouse.up()
  await expect(editor(page)).toBeVisible()
  expect((await edge.boundingBox())!.x).toBe(before!.x)
})

test("Escape in the Tasks pane closes that pane, not Changes beside it", async ({ page }) => {
  await open(page, { busy: false })
  const panel = page.locator("#review-panel")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await page.locator('[data-vxs-tool="tasks"]').click()
  const tasks = page.locator("#vector-bg-tasks")
  await expect(tasks).toBeVisible()
  await tasks.getByRole("button").first().focus()
  await page.keyboard.press("Escape")
  await expect(tasks).toBeHidden()
  await expect(panel).toHaveAttribute("aria-hidden", "false")
})

test("closing a pane opened over the editor shows the pane beside it, not the editor again", async ({ page }) => {
  await open(page, { busy: false })
  const strip = page.locator('#review-panel [data-vxs-part="panel-strip"]')
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(strip.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true")
  await page.locator('[data-vxs-part="sidebar-chrome"]').getByRole("button", { name: "Editor" }).click()
  await expect(editor(page)).toBeVisible()
  await page.evaluate(
    (sessionID) => window.dispatchEvent(new CustomEvent("vector:open-research-sources", { detail: { sessionID } })),
    WARN_ID,
  )
  await expect(strip.getByRole("tab", { name: "Sources" })).toHaveAttribute("aria-selected", "true")
  await strip.getByRole("button", { name: "Close Sources" }).click()
  await expect(strip.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true")
  await expect(editor(page)).toHaveCount(0)
})

test("the Panels menu still counts the changed files once the panel is closed again", async ({ page }) => {
  await open(page, { busy: false })
  const panel = page.locator("#review-panel")
  const changes = page.locator('[data-vxs-tool="changes"]')
  await changes.click()
  await expect(panel.locator('[data-vxs-part="panel-strip"] [data-slot="count"]')).toHaveText(/^\d+$/)
  await panel.getByRole("button", { name: "Close panel" }).click()
  await expect(panel).toHaveAttribute("aria-hidden", "true")
  await page.locator('[data-vxs-tool="panels"]').click()
  // The header's number, whatever the panel lists.
  await expect(
    page
      .locator("[data-vxs-panels-menu]")
      .getByRole("menuitemradio", { name: "Changes" })
      .locator('[data-slot="count"]'),
  ).toHaveText("4")
  await expect(changes).toContainText("4")
})

test("both column edges resize with the arrow keys and by dragging", async ({ page }) => {
  await openEditor(page)
  const explorer = editor(page).getByRole("complementary", { name: "Code editor sidebar" })
  const before = await explorer.evaluate((node) => (node as HTMLElement).offsetWidth)
  await page.getByRole("separator", { name: "Resize the Explorer" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect.poll(() => explorer.evaluate((node) => (node as HTMLElement).offsetWidth)).toBeGreaterThan(before)
  const column = page.locator("[data-vector-session-conversation]")
  await page.getByRole("separator", { name: "Resize the agent column" }).focus()
  await page.keyboard.press("ArrowLeft")
  await expect.poll(() => column.evaluate((node) => (node as HTMLElement).offsetWidth)).toBeGreaterThan(338)

  const drag = async (name: string, by: number) => {
    const edge = (await page.getByRole("separator", { name }).boundingBox())!
    await page.mouse.move(edge.x + edge.width / 2, 400)
    await page.mouse.down()
    await page.mouse.move(edge.x + edge.width / 2 + by, 400, { steps: 4 })
    await page.mouse.up()
  }
  const widths = () =>
    Promise.all([explorer, column].map((item) => item.evaluate((node) => (node as HTMLElement).offsetWidth)))
  const [left, right] = await widths()
  await drag("Resize the Explorer", 40)
  await drag("Resize the agent column", -40)
  await expect.poll(widths).toEqual([left! + 40, right! + 40])
})

test("a failed command has its bar under the terminal: sent to the message box, or dismissed by keyboard", async ({
  page,
}) => {
  await open(page, { busy: false, terminals: true, failure: true })
  await page.locator('[data-vxs-tool="terminal"]').click()
  const bar = terminals(page).getByRole("group", { name: "Failed command" })
  await expect(bar).toContainText("Exit code 3")
  await settled(page)
  expect((await bar.boundingBox())!.height).toBe(36)
  // The terminal ends where the bar starts.
  const [body, under] = await Promise.all([
    terminals(page).locator('[data-vxs-part="terminal-body"]').boundingBox(),
    bar.boundingBox(),
  ])
  expect(body!.y + body!.height).toBe(under!.y)
  const send = bar.getByRole("button", { name: "Send to agent" })
  expect((await send.boundingBox())!.height).toBe(24)
  await send.click()
  await expect(bar).toHaveCount(0)
  await expect(page.locator('[data-slot="terminal-failure-chip"]')).toContainText("Exit code 3")
})

test("a failed command's bar is dismissed by keyboard, and the terminal has the keyboard again", async ({ page }) => {
  await open(page, { busy: false, terminals: true, failure: true })
  await page.locator('[data-vxs-tool="terminal"]').click()
  const bar = terminals(page).getByRole("group", { name: "Failed command" })
  await expect(bar).toBeVisible()
  await settled(page)
  await bar.getByRole("button", { name: "Send to agent" }).focus()
  await page.keyboard.press("Tab")
  await expect(bar.getByRole("button", { name: "Dismiss" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(bar).toHaveCount(0)
  await expect(terminals(page).locator("textarea")).toBeFocused()
})

for (const how of ["Enter", "click"] as const)
  test(`letters typed right behind Rename on a terminal's tab are in its name, by ${how}`, async ({ page }) => {
    await open(page, { busy: false, terminals: true })
    await page.locator('[data-vxs-tool="terminal"]').click()
    await expect(terminalTabs(page)).toHaveText(["zsh", "dev server", "testsexited 0"])
    await settled(page)
    await terminalTabs(page).nth(1).click({ button: "right" })
    await typeBehind(page, page.getByRole("menuitem", { name: "Rename" }), how, "Pin Down it")
    await expect(terminals(page).getByRole("textbox", { name: "Rename" })).toHaveValue("Pin Down it")
    await page.keyboard.press("Enter")
    await expect(terminalTabs(page).nth(1)).toHaveText("Pin Down it")
  })

test("a right click inside the menu of a terminal's tab leaves the menu where it is", async ({ page }) => {
  await open(page, { busy: false, terminals: true })
  await page.locator('[data-vxs-tool="terminal"]').click()
  await settled(page)
  await terminalTabs(page).nth(1).click({ button: "right" })
  const menu = page.getByRole("menu")
  // It grows as it opens.
  await menu.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
  const before = await menu.boundingBox()
  await menu.getByRole("menuitem", { name: "Close" }).click({ button: "right" })
  // Time enough for it to move.
  await page.waitForTimeout(300)
  expect(await menu.boundingBox()).toEqual(before)
})

test("a finished terminal ends with its exit code, once however often it is opened", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await open(page, { busy: false, terminals: true })
  await page.locator('[data-vxs-tool="terminal"]').click()
  const shown = async () => {
    const box = (await terminals(page).locator('[data-component="terminal"] canvas').boundingBox())!
    await page.mouse.move(box.x + 1, box.y + 1)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width - 20, box.y + box.height - 4, { steps: 5 })
    await page.mouse.up()
    await page.evaluate(() => document.execCommand("copy"))
    return page.evaluate(() => navigator.clipboard.readText())
  }
  for (const _ of ["first", "again"]) {
    await terminalTabs(page).nth(2).click()
    await expect.poll(async () => (await shown()).match(/Process exited with code 0/g)?.length).toBe(1)
    expect(await shown()).toContain("Tests  14 passed (14)")
    // A terminal that still runs has no such line.
    await terminalTabs(page).nth(1).click()
    await expect.poll(shown).toContain("Watching for file changes")
    expect(await shown()).not.toContain("Process exited")
  }
})

test("the terminals: tabs by mouse and keyboard, rename, close, new and hide", async ({ page }) => {
  await open(page, { busy: false, terminals: true })
  await page.locator('[data-vxs-tool="terminal"]').click()
  await expect(terminals(page)).toHaveAttribute("aria-hidden", "false")
  await expect.poll(() => terminals(page).evaluate((node) => (node as HTMLElement).offsetHeight)).toBe(240)
  await expect(terminalTabs(page)).toHaveText(["zsh", "dev server", "testsexited 0"])

  await terminalTabs(page).nth(1).click()
  await expect(terminalTabs(page).nth(1)).toHaveAttribute("aria-selected", "true")
  await expect(terminals(page).locator('[data-component="terminal"] canvas')).toBeVisible()
  await settled(page)
  await terminalTabs(page).nth(1).focus()
  await page.keyboard.press("Tab")
  await expect(terminals(page).getByRole("button", { name: "Close dev server" })).toBeFocused()
  await terminalTabs(page).nth(1).focus()
  await page.keyboard.press("ArrowRight")
  await expect(terminalTabs(page).nth(2)).toBeFocused()
  await expect(terminalTabs(page).nth(1)).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("Home")
  await page.keyboard.press("Enter")
  await expect(terminalTabs(page).first()).toHaveAttribute("aria-selected", "true")

  await settled(page)
  await terminalTabs(page).first().focus()
  await page.keyboard.press("F2")
  const field = terminals(page).getByRole("textbox", { name: "Rename" })
  await expect(field).toBeFocused()
  await field.fill("shell")
  // The Enter that accepts a word of an input method is not the one that saves the name.
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true })
  await expect(field).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(terminalTabs(page).first()).toHaveText("shell")

  // A double click on another tab opens it and renames it; the terminal it opens does not take the field away.
  await terminalTabs(page).nth(1).dblclick()
  await field.fill("web")
  await page.keyboard.press("Enter")
  await expect(terminalTabs(page).nth(1)).toHaveText("web")

  await terminalTabs(page).nth(2).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Close" }).click()
  await expect(terminalTabs(page)).toHaveCount(2)
  await terminals(page).getByRole("button", { name: "New terminal" }).click()
  await expect(terminalTabs(page)).toHaveCount(3)
  await expect(terminalTabs(page).nth(2)).toHaveAttribute("aria-selected", "true")
  await settled(page)
  await terminalTabs(page).nth(2).focus()
  await page.keyboard.press("Delete")
  await expect(terminalTabs(page)).toHaveCount(2)
  // Another tab than the open one: the focus goes to its neighbour.
  await settled(page)
  await terminalTabs(page).first().click()
  await settled(page)
  await terminalTabs(page).nth(1).focus()
  await page.keyboard.press("Delete")
  await expect(terminalTabs(page)).toHaveCount(1)
  await expect(terminalTabs(page).first()).toBeFocused()
  await terminals(page).getByRole("button", { name: "Hide terminal" }).click()
  await expect(messageBox(page)).toBeFocused()
  await expect(terminals(page)).toHaveAttribute("aria-hidden", "true")
})

for (const on of [true, false])
  test(`flag ${on ? "on" : "off"}: keys that end an input method's word do not end the rename of a terminal`, async ({
    page,
  }) => {
    await open(page, { on, busy: false, terminals: true })
    await page.keyboard.press("Control+Backquote")
    await expect(terminals(page)).toHaveAttribute("aria-hidden", "false")
    // A terminal that has just opened takes the focus.
    await expect(terminals(page).locator("textarea")).toBeFocused()
    const tab = terminals(page).getByRole("tab").first()
    await tab.getByText("zsh").dblclick()
    const field = terminals(page).locator('input:not([type="file"])')
    await expect(field).toBeFocused()
    const session = await page.context().newCDPSession(page)
    for (const key of ["Enter", "Escape"]) {
      await field.fill("")
      await session.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 })
      await expect(field).toHaveValue("にほ")
      await page.keyboard.press(key)
      await expect(field).toBeFocused()
      await session.send("Input.insertText", { text: "日本" })
      await expect(field).toHaveValue("日本")
    }
    await page.keyboard.press("Enter")
    await expect(tab).toContainText("日本")
  })

test("switching between Agent and Editor leaves the keyboard where it was, terminal open or not", async ({ page }) => {
  const typed: string[] = []
  await open(page, { busy: false, terminals: true, shell: (text) => typed.push(text) })
  await page.keyboard.press("Control+Backquote")
  await expect(terminals(page)).toBeVisible()
  await expect(terminalTabs(page).first()).toBeVisible()
  await settled(page)
  // The terminal in the same column is a text field as well.
  const box = page.locator('[data-vector-session-conversation] [data-component="prompt-input"]')
  await box.click()
  await page.keyboard.press("Meta+Shift+E")
  await expect(editor(page)).toBeVisible()
  await page.waitForTimeout(1_000)
  await page.keyboard.type("not for the shell")
  await expect(box).toContainText("not for the shell")
  await page.keyboard.press("Meta+Shift+E")
  await expect(editor(page)).toHaveCount(0)
  await page.waitForTimeout(1_000)
  await expect(box).toBeFocused()
  expect(typed.join("")).not.toContain("shell")

  // A terminal that had the keyboard keeps it.
  await terminals(page).locator("canvas").first().click()
  await settled(page)
  await page.keyboard.press("Meta+Shift+E")
  await expect(editor(page)).toBeVisible()
  await expect.poll(() => terminals(page).evaluate((node) => node.contains(document.activeElement))).toBe(true)
})

for (const on of [true, false])
  test(`flag ${on ? "on" : "off"}: a second Enter on Send to agent under a failed command does not send the message`, async ({
    page,
  }) => {
    const failure = { id: 1, command: "sh check.sh", cwd: "/", exitCode: 3 }
    const sent: string[] = []
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname
      if (request.method() === "POST" && /\/(prompt_async|message|command|shell)$/.test(path)) sent.push(path)
    })
    await open(page, { on, busy: false, terminals: true })
    await page.route(/\/pty(?:\/pty_zsh(?:\/failure)?)?(?:\?|$)/, async (route) => {
      const request = route.request()
      if (request.method() !== "GET" || !["fetch", "xhr"].includes(request.resourceType())) return route.fallback()
      const headers = { "access-control-allow-origin": "*" }
      const path = new URL(request.url()).pathname
      if (path.endsWith("/failure"))
        return route.fulfill({ headers, json: { ...failure, output: "cart total is wrong", truncated: false } })
      const zsh = {
        id: "pty_zsh",
        title: "zsh",
        command: "/bin/zsh",
        args: [],
        cwd: "/",
        status: "running",
        pid: 1,
        failure,
      }
      return route.fulfill({ headers, json: path.endsWith("/pty") ? [zsh] : zsh })
    })
    await page.reload()
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await page.keyboard.press("Control+Backquote")
    const send = page.getByRole("button", { name: "Send to agent" })
    await expect(send).toBeVisible()
    // The terminal takes the focus once it is drawn.
    await expect(page.locator('[data-component="terminal"] textarea').first()).toBeFocused()
    const box = page.locator('[data-component="prompt-input"]').first()
    await box.click()
    await page.keyboard.type("Half a thought")
    await send.press("Enter")
    await page.waitForFunction(() => document.activeElement?.matches('[data-component="prompt-input"]'))
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    await expect(page.getByRole("button", { name: /^Failed command: sh check\.sh, exit code 3/ })).toBeVisible()
    await expect(box).toHaveText("Half a thought")
    expect(sent).toEqual([])
  })

test("flag off: today's editor and terminal strip are drawn as before", async ({ page }) => {
  await open(page, { on: false, terminals: true })
  await page.locator('button:has-text("Editor")').first().click()
  await expect(page.locator("[data-vector-codespace]")).toBeVisible()
  await expect(editor(page)).toHaveCount(0)
  await expect(page.locator("[data-vxs-editor]")).toHaveCount(0)
  // The agent beside the code opens at its last message, and stays where the user scrolls it.
  const agent = page.locator(".vector-editor-agent-timeline")
  const away = () => agent.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)
  await expect(agent.getByText("Ready for your review")).toBeVisible()
  await page.waitForTimeout(1_000)
  expect(await away()).toBeLessThan(2)
  await agent.hover()
  await page.mouse.wheel(0, -200)
  await expect.poll(away).toBeGreaterThan(100)
  await page.waitForTimeout(500)
  expect(await away()).toBeGreaterThan(100)
  await page.keyboard.press("Control+Backquote")
  await expect(page.locator('#terminal-panel [data-slot="tabs-list"]')).toBeVisible()
  await expect(page.locator('[data-vxs-part="terminal-bar"]')).toHaveCount(0)
})
