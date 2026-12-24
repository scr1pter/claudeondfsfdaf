import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  expect,
  newProject,
  newSession,
  openProject,
  pickMode,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { openStatus } from "../mcp-plugins/support"
import { answerTrustWhenAsked, engineJSON, openSessionID, toolParts, toolResults, writeFiles } from "./support"

// Feature 25: language-server diagnostics and formatting after an edit. Both run offline here: ruff formats Python
// (its formatter turns on where a ruff.toml is), and pyright-langserver is on the engine's PATH (the harness turns off
// downloading language servers). Both run the project's own code, so a project's `lsp` and `formatter` settings take
// effect only once the user trusts it in the app's dialog; then a write comes back formatted, and an edit that breaks
// a type shows pyright's error on the Edit card and in the result the model gets.

const UNFORMATTED = "def add(a,b):\n    return a+b\nvalue:int=add(1,2)\n"
const BROKEN = 'def add(a, b):\n    return a + b\n\n\nvalue: int = "text"\n'
const SETTINGS = {
  "vector.json": JSON.stringify({ lsp: true, formatter: true }),
  "ruff.toml": "line-length = 100\n",
  "pyrightconfig.json": "{}\n",
}

type Trust = { trusted: boolean }
type Formatter = { name: string; enabled: boolean }
type Server = { id: string; name: string; status: string }

test("in a trusted project a write is formatted and an edit's type error is reported", async ({ page, model }) => {
  const project = await newProject("lsp-trusted")
  await writeFiles(project, SETTINGS)
  const calc = path.join(project, "calc.py")
  const trust = await answerTrustWhenAsked(page, "trust")
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await trust.answered()
  await expect.poll(async () => (await engineJSON<Trust>("/config/trust", project)).trusted).toBe(true)
  await expect
    .poll(async () => (await engineJSON<Formatter[]>("/formatter", project)).find((item) => item.name === "ruff")?.enabled)
    .toBe(true)

  await model.queue(
    { tools: [{ name: "write", input: { filePath: calc, content: UNFORMATTED } }] },
    { tools: [{ name: "edit", input: { filePath: calc, oldString: "value: int = add(1, 2)", newString: 'value: int = "text"' } }] },
    { text: "Formatted and checked." },
  )
  await sendPrompt(page, "Add calc.py, then make value a string")
  await waitForReply(page, "Formatted and checked.")

  // The write came back formatted by ruff, so the edit matched the formatted line; the file now holds the type error.
  expect(await readFile(calc, "utf8")).toBe(BROKEN)
  const chats = await model.chats()
  expect(chats).toHaveLength(3)
  const written = toolResults(chats[1]).at(-1) ?? ""
  expect(written).toContain("Wrote file successfully.")
  expect(written).not.toContain("LSP errors detected")
  const edited = toolResults(chats[2]).at(-1) ?? ""
  expect(edited).toContain("Edit applied successfully.")
  expect(edited).toContain("LSP errors detected in this file, please fix:")
  expect(edited).toMatch(/ERROR \[5:14\] Type "Literal\['text'\]" is not assignable to declared type "int"/)

  // The engine runs pyright for the project, and the Status popover lists it.
  await expect
    .poll(async () => (await engineJSON<Server[]>("/lsp", project)).map((item) => [item.id, item.status]))
    .toEqual([["pyright", "connected"]])
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status])).toEqual([
    ["write", "completed"],
    ["edit", "completed"],
  ])
  // The edit's diff replaces the line ruff formatted, not the one the model wrote.
  const patch = (parts[1].state.metadata?.filediff as { patch?: string } | undefined)?.patch ?? ""
  expect(patch).toContain("-value: int = add(1, 2)")
  expect(patch).toContain('+value: int = "text"')

  // Opening the Edit card shows the error under its diff.
  const edit = await openEdit(page)
  const diagnostic = edit.locator('[data-component="diagnostics"] [data-slot="diagnostic"]')
  await expect(diagnostic).toHaveCount(1)
  await expect(diagnostic.locator('[data-slot="diagnostic-label"]')).toHaveText("Error")
  await expect(diagnostic.locator('[data-slot="diagnostic-location"]')).toHaveText("[5:14]")
  await expect(diagnostic.locator('[data-slot="diagnostic-message"]')).toContainText(
    'is not assignable to declared type "int"',
  )

  // The header shows the Status button once Settings > General > Server status is on.
  // The new design's tab does not count.
  const status = await openStatus(page, (await signature(page)) ? /^LSP$/ : /1 LSP/)
  await expect(status.getByText("pyright", { exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
})

test("in a project the user does not trust, nothing formats the file or checks it", async ({ page, model }) => {
  const project = await newProject("lsp-untrusted")
  await writeFiles(project, SETTINGS)
  const calc = path.join(project, "calc.py")
  const trust = await answerTrustWhenAsked(page, "not now")
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await trust.answered()
  expect((await engineJSON<Trust>("/config/trust", project)).trusted).toBe(false)

  // Without formatting the edit's old line is the unformatted one.
  await model.queue(
    { tools: [{ name: "write", input: { filePath: calc, content: UNFORMATTED } }] },
    { tools: [{ name: "edit", input: { filePath: calc, oldString: "value:int=add(1,2)", newString: 'value:int="text"' } }] },
    { text: "Written as given." },
  )
  await sendPrompt(page, "Add calc.py, then make value a string")
  await waitForReply(page, "Written as given.")

  expect(await readFile(calc, "utf8")).toBe('def add(a,b):\n    return a+b\nvalue:int="text"\n')
  const chats = await model.chats()
  expect(toolResults(chats[2]).at(-1)).toContain("Edit applied successfully.")
  expect(toolResults(chats[2]).at(-1)).not.toContain("LSP errors detected")
  expect(await engineJSON<Server[]>("/lsp", project)).toEqual([])
  expect(await engineJSON<Formatter[]>("/formatter", project)).toEqual([])
  const edit = await openEdit(page)
  await expect(edit.locator('[data-component="edit-content"], [data-slot="vxs-edited-body"]')).toBeVisible()
  await expect(edit.locator('[data-component="diagnostics"]')).toHaveCount(0)
})

/** Opens the diff of the edited file: today's Edit card, or the file's row in the new design's card of edited files. */
async function openEdit(page: Page) {
  if (await signature(page)) {
    const card = transcript(page).locator('[data-component="vxs-edited-card"]')
    await card.locator('[data-slot="vxs-edited-path"]', { hasText: "calc.py" }).click()
    return card
  }
  const edit = transcript(page).locator('[data-component="edit-tool"]')
  await edit.locator('[data-component="tool-trigger"]').first().click()
  return edit
}
