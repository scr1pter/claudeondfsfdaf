import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import {
  expect,
  type ModelServer,
  newProject,
  newSession,
  openProject,
  pickMode,
  openSettings,
  pickOption,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { alive, engineJSON, ptys, removePty, terminalOutput, toolResults } from "./support"

// Feature 27: terminals. The app's terminal panel opens a terminal the user types into, adds tabs, renames one with a
// double-click and closes them; the engine runs each tab's shell (GET /pty) and ends it on close. The agent's terminal
// tool opens a terminal of its own, which joins the panel as a tab marked "Opened by an agent", types into it, waits
// for its output, renames and closes it; asked to reveal it, the app opens the panel at that tab. Settings > General >
// Terminal Shell picks the shell new terminals start. The terminal draws on a canvas, so what it shows is read from
// what the engine sends it over its WebSocket. The session header, where the panel's button is, shows once the
// session has its first message, so each test starts with a prompt.

/** Opens the session's terminal panel with its header button. */
async function openPanel(page: Page) {
  await page.getByRole("button", { name: "Toggle terminal" }).filter({ visible: true }).first().click()
  const panel = panelOf(page)
  await expect(panel).toBeVisible()
  return panel
}

const panelOf = (page: Page) => page.getByRole("region", { name: "Terminal", exact: true })

/** Starts the session: the first prompt and its reply. */
async function startSession(page: Page, model: ModelServer) {
  await model.queue({ text: "Ready." })
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Get ready")
  await waitForReply(page, "Ready.")
}

/** A tab's wrapper, which holds the tab and its close button. */
function tabWrapper(panel: Locator, name: string | RegExp) {
  return panel
    .locator('[data-slot="tabs-trigger-wrapper"], [data-vxs-part="terminal-tab"]')
    .filter({ has: panel.page().getByRole("tab", { name }) })
}

// Each test's terminals end with it, passed or not.
const projects: string[] = []
test.afterEach(async () => {
  for (const project of projects.splice(0))
    await Promise.all((await ptys(project)).map((item) => removePty(project, item.id)))
})

test("the terminal panel runs what the user types, and its tabs open, rename and close", async ({ page, model }) => {
  const project = await newProject("terminal-panel")
  projects.push(project)
  const output = terminalOutput(page)
  await openProject(page, project)
  await startSession(page, model)
  const panel = await openPanel(page)

  // Opening the panel starts one terminal.
  await expect(panel.getByRole("tab")).toHaveCount(1)
  await expect(panel.getByRole("tab").first()).toContainText("Terminal 1")
  await expect.poll(async () => (await ptys(project)).length).toBe(1)
  const first = (await ptys(project))[0]
  expect(first.status).toBe("running")
  // Wait for the shell's prompt before typing.
  await expect.poll(() => output.text.length).toBeGreaterThan(0)
  await panel.locator('[data-component="terminal"]').first().click()
  await page.keyboard.type("echo $((6*7)) > term-out.txt; echo typed-$((6*7))")
  await page.keyboard.press("Enter")
  await expect.poll(() => readFile(path.join(project, "term-out.txt"), "utf8").catch(() => "")).toBe("42\n")
  await expect.poll(() => output.text).toContain("typed-42")

  // A second tab, its own terminal.
  await panel.getByRole("button", { name: "New terminal" }).first().click()
  await expect(panel.getByRole("tab")).toHaveCount(2)
  await expect(panel.getByRole("tab", { name: /Terminal 2/ })).toBeVisible()
  await expect.poll(async () => (await ptys(project)).length).toBe(2)
  const second = (await ptys(project)).find((item) => item.id !== first.id)!

  // Double-click its name to rename it; Enter saves it on the engine.
  await panel
    .getByRole("tab", { name: /Terminal 2/ })
    .getByText("Terminal 2")
    .dblclick()
  // The name's field covers the tab, beside the wrapper that holds the tab's button.
  const input = panel.locator('input[type="text"], input[data-slot="rename"]')
  await expect(input).toBeFocused()
  await input.fill("Logs")
  await input.press("Enter")
  await expect(panel.getByRole("tab", { name: /Logs/ })).toBeVisible()
  await expect.poll(async () => (await ptys(project)).find((item) => item.id === second.id)?.title).toBe("Logs")

  // Closing a tab ends its terminal.
  const logs = tabWrapper(panel, /Logs/)
  await logs.hover()
  // The new design's button names the terminal it closes.
  await logs.getByRole("button", { name: /^Close (terminal|Logs)$/ }).click()
  await expect(panel.getByRole("tab")).toHaveCount(1)
  await expect.poll(async () => (await ptys(project)).map((item) => item.id)).toEqual([first.id])
  await expect.poll(() => alive(second.pid!)).toBe(false)

  // The last tab closes from its menu, and the panel with it.
  await panel.getByRole("tab", { name: /Terminal 1/ }).click({ button: "right" })
  await page.getByRole("menuitem", { name: "Close" }).click()
  await expect(panel).toBeHidden()
  await expect.poll(async () => (await ptys(project)).length).toBe(0)
  await expect.poll(() => alive(first.pid!)).toBe(false)
})

test("the agent's terminal joins the panel as its tab, and the agent types, waits, renames and closes it", async ({
  page,
  model,
}) => {
  const project = await newProject("terminal-agent")
  projects.push(project)
  const output = terminalOutput(page)
  await openProject(page, project)
  await startSession(page, model)
  await model.queue(
    { tools: [{ name: "terminal", input: { action: "open", title: "Agent shell" } }] },
    { text: "Opened a terminal." },
  )
  await sendPrompt(page, "Open a terminal")
  await waitForReply(page, "Opened a terminal.")

  // The engine runs it as the agent's; opened, the panel shows it as the agent's tab and starts no terminal of its own.
  await expect.poll(async () => (await ptys(project)).length).toBe(1)
  const terminal = (await ptys(project))[0]
  expect(terminal.title).toBe("Agent shell")
  expect(terminal.owner?.kind).toBe("agent")
  expect(toolResults((await model.chats())[2]).at(-1)).toContain("Opened")
  const panel = await openPanel(page)
  const tab = panel.getByRole("tab", { name: /Agent shell/ })
  await expect(tab).toBeVisible()
  // Words for assistive technology alone; the new design's are the name of the tab's glyph.
  await expect(tab).toHaveAccessibleName(/Opened by an agent/)
  await expect(panel.getByRole("tab")).toHaveCount(1)
  expect((await ptys(project)).map((item) => item.id)).toEqual([terminal.id])

  await model.queue(
    {
      tools: [
        { name: "terminal", input: { action: "type", id: terminal.id, text: "echo agent-$((40+2))", enter: true } },
      ],
    },
    { tools: [{ name: "terminal", input: { action: "wait", id: terminal.id, pattern: "agent-42", timeout: 15000 } }] },
    { tools: [{ name: "terminal", input: { action: "rename", id: terminal.id, title: "Renamed by agent" } }] },
    { text: "Typed, waited and renamed." },
  )
  await sendPrompt(page, "Echo something there, then rename it")
  await waitForReply(page, "Typed, waited and renamed.")
  const chats = await model.chats()
  const waited = toolResults(chats[5]).at(-1) ?? ""
  expect(waited).toContain("Matched the pattern.")
  expect(waited).toContain("agent-42")
  expect(toolResults(chats[6]).at(-1)).toContain(`Renamed ${terminal.id} to "Renamed by agent".`)
  // The panel showed what the agent typed and its output, and the tab took the new name.
  await expect.poll(() => output.text).toContain("agent-42")
  await expect(panel.getByRole("tab", { name: /Renamed by agent/ })).toBeVisible()
  await expect.poll(async () => (await ptys(project))[0]?.title).toBe("Renamed by agent")

  await model.queue(
    { tools: [{ name: "terminal", input: { action: "close", id: terminal.id } }] },
    { text: "Closed the terminal." },
  )
  await sendPrompt(page, "Close it")
  await waitForReply(page, "Closed the terminal.")
  expect(toolResults((await model.chats())[8]).at(-1)).toContain("Closed")
  await expect(panel.getByRole("tab", { name: /Renamed by agent/ })).toHaveCount(0)
  expect(await ptys(project)).toEqual([])
  await expect.poll(() => alive(terminal.pid!)).toBe(false)
})

test("an agent's reveal opens the closed panel at its terminal", async ({ page, model }) => {
  const project = await newProject("terminal-reveal")
  projects.push(project)
  await openProject(page, project)
  await startSession(page, model)
  const panel = panelOf(page)
  await expect(panel).toBeHidden()
  await model.queue(
    { tools: [{ name: "terminal", input: { action: "open", title: "Shown shell", reveal: true } }] },
    { text: "Opened and showed a terminal." },
  )
  await sendPrompt(page, "Open a terminal and show it to me")
  await waitForReply(page, "Opened and showed a terminal.")

  await expect.poll(async () => (await ptys(project)).map((item) => item.title)).toEqual(["Shown shell"])
  await expect(panel).toBeVisible()
  const tab = panel.getByRole("tab", { name: /Shown shell/ })
  await expect(tab).toHaveAttribute("aria-selected", "true")
  // Words for assistive technology alone; the new design's are the name of the tab's glyph.
  await expect(tab).toHaveAccessibleName(/Opened by an agent/)
})

test.describe("the terminal shell setting", () => {
  // Saving the shell changes the engine's global config; the next engine starts from the run's own again.
  test.afterAll(() => restartEngine())

  test("a shell picked in Settings starts the next terminal", async ({ page, model }) => {
    const project = await newProject("terminal-shell")
    projects.push(project)
    // The engine offers dash, once by name.
    const shells = await engineJSON<{ name: string }[]>("/pty/shells", project)
    expect(
      shells.filter((shell) => shell.name === "dash"),
      JSON.stringify(shells),
    ).toHaveLength(1)
    await openProject(page, project)
    await startSession(page, model)
    const settings = await openSettings(page, "General")
    await pickOption(settings, "Terminal Shell", "dash")
    await expect.poll(async () => (await engineJSON<{ shell?: string }>("/config", project)).shell).toBe("dash")
    await page.keyboard.press("Escape")
    await expect(settings).toBeHidden()

    const output = terminalOutput(page)
    const panel = await openPanel(page)
    await expect.poll(async () => (await ptys(project)).length).toBe(1)
    expect((await ptys(project))[0].command).toContain("dash")
    await expect.poll(() => output.text.length).toBeGreaterThan(0)
    await panel.locator('[data-component="terminal"]').first().click()
    await page.keyboard.type("echo shell-is-$(basename $(readlink -f /proc/$$/exe))")
    await page.keyboard.press("Enter")
    await expect.poll(() => output.text).toContain("shell-is-dash")
  })
})
