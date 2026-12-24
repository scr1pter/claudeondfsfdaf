import { writeFile } from "node:fs/promises"
import path from "node:path"
import { signature } from "../../utils/app"
import {
  expect,
  newProject,
  newSession,
  openProject,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { openSessionID, toolParts, toolResults, writeFiles } from "./support"

// Feature 23: file search. The scripted model globs and greps a project whose matches sit in hidden folders
// (.github, .hidden) as well as ordinary ones; both tools must find them, and leave the repository's .git folder out.
// The transcript groups the searches and shows each one's pattern.

const files = {
  ".github/workflows/ci.yml": "name: ci\n# needle in the workflow\n",
  ".hidden/notes.md": "a needle in a hidden folder\n",
  "src/app.ts": 'export const needle = "found"\n',
  "src/config.yml": "needle: false\n",
  "docs/readme.txt": "nothing to see here\n",
}

test("glob and grep find files in hidden folders and leave .git out", async ({ page, model }) => {
  const project = await newProject("search-hidden")
  await writeFiles(project, files)
  // A match inside .git that neither tool may report.
  await writeFile(path.join(project, ".git", "needle.yml"), "needle\n")
  await model.queue(
    { tools: [{ name: "glob", input: { pattern: "**/*.yml" } }] },
    { tools: [{ name: "grep", input: { pattern: "needle" } }] },
    { tools: [{ name: "grep", input: { pattern: "needle", include: "*.md" } }] },
    { text: "Searched the project." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Find every needle")
  await waitForReply(page, "Searched the project.")

  // What the model got back: the hidden folders' files, never .git's.
  const chats = await model.chats()
  expect(chats).toHaveLength(4)
  const glob = toolResults(chats[1]).at(-1) ?? ""
  expect(glob.split("\n").sort()).toEqual([".github/workflows/ci.yml", "src/config.yml"])
  const grep = toolResults(chats[2]).at(-1) ?? ""
  expect(grep).toContain("Found 4 matches")
  expect(grep).toContain(".github/workflows/ci.yml:")
  expect(grep).toContain(".hidden/notes.md:")
  expect(grep).toContain("src/app.ts:")
  expect(grep).toContain("src/config.yml:")
  expect(grep).toContain("  Line 1: a needle in a hidden folder")
  expect(grep).not.toContain(".git/")
  const filtered = toolResults(chats[3]).at(-1) ?? ""
  expect(filtered).toContain("Found 1 matches")
  expect(filtered).toContain(".hidden/notes.md:")
  expect(filtered).not.toContain("src/app.ts")

  // The transcript gathers the three searches in one group; opened, it lists each with its pattern.
  const group = transcript(page).getByRole("button", { name: /3 search\s?es/ })
  await expect(group).toBeVisible()
  await group.click()
  const list = transcript(page).locator('[data-component="context-tool-group-list"]')
  const rows = list.locator('[data-slot="context-tool-group-item"]')
  await expect(rows).toHaveCount(3)
  // A title is drawn twice, a copy for the shimmer exactly over the text, both hidden from assistive technology. Its
  // label is the name, once.
  const title = (row: number, name: string) =>
    rows.nth(row).locator('[data-slot="basic-tool-tool-title"]').getByLabel(name, { exact: true })
  if (await signature(page)) {
    // The new design names no tool: what was looked for, where, and how many it found.
    const slots = (name: string) => rows.locator(`[data-slot="${name}"]`)
    await expect(title(0, "Searched")).toBeVisible()
    await expect(slots("basic-tool-tool-subtitle")).toHaveText(["**/*.yml", "needle", "needle"])
    await expect(rows.nth(2).locator('[data-slot="basic-tool-tool-arg"]')).toHaveText(["*.md"])
    await expect(slots("basic-tool-tool-arg")).toHaveCount(1)
    await expect(slots("vxs-tool-result")).toHaveText(["2 results", "4 results", "1 result"])
  }
  if (!(await signature(page))) {
    await expect(title(0, "Glob")).toBeVisible()
    await expect(rows.nth(0).locator('[data-slot="basic-tool-tool-arg"]')).toHaveText(["pattern=**/*.yml"])
    await expect(title(1, "Grep")).toBeVisible()
    await expect(rows.nth(1).locator('[data-slot="basic-tool-tool-arg"]')).toHaveText(["pattern=needle"])
    await expect(rows.nth(2).locator('[data-slot="basic-tool-tool-arg"]')).toHaveText(["pattern=needle", "include=*.md"])
  }

  // The engine kept the three searches as completed.
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status])).toEqual([
    ["glob", "completed"],
    ["grep", "completed"],
    ["grep", "completed"],
  ])
})

test("a search with no match says so", async ({ page, model }) => {
  const project = await newProject("search-none")
  await writeFiles(project, files)
  await model.queue(
    { tools: [{ name: "glob", input: { pattern: "**/*.rs" } }] },
    { tools: [{ name: "grep", input: { pattern: "haystack-only" } }] },
    { text: "Nothing matched." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Look for Rust files and the haystack")
  await waitForReply(page, "Nothing matched.")
  const chats = await model.chats()
  expect(toolResults(chats[1]).at(-1)).toBe("No files found")
  expect(toolResults(chats[2]).at(-1)).toBe("No files found")
  await expect(transcript(page).getByRole("button", { name: /2 search\s?es/ })).toBeVisible()
})
