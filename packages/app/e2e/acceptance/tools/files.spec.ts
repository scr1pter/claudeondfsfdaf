import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import {
  expect,
  newProject,
  newSession,
  openProject,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { signature } from "../../utils/app"
import { expectEditedFiles, offeredTools, openSessionID, toolParts, toolResults, writeFiles } from "./support"

// Feature 22: the agent's file tools. The scripted model reads, edits and writes files in a project of the test's own;
// the transcript shows each call, the files on disk change, and the model gets each tool's result. The engine refuses
// an edit to a file the conversation never read. apply_patch is offered only to GPT models (tool/registry.ts usePatch),
// so its tests run on an engine whose default model is a scripted "gpt-5" model.

test("read, edit and write change the files and show in the transcript", async ({ page, model }) => {
  const project = await newProject("files-rw")
  await writeFiles(project, { "notes.txt": "Old line\nKeep line\n" })
  const notes = path.join(project, "notes.txt")
  const fresh = path.join(project, "docs", "new.txt")
  await model.queue(
    { tools: [{ name: "read", input: { filePath: notes } }] },
    { tools: [{ name: "edit", input: { filePath: notes, oldString: "Old line", newString: "New line" } }] },
    { tools: [{ name: "write", input: { filePath: fresh, content: "Fresh file\nsecond line\n" } }] },
    { text: "Read, edited and wrote the files." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Update notes.txt and add docs/new.txt")
  await waitForReply(page, "Read, edited and wrote the files.")

  // On disk: the edit replaced one line and kept the other, and the write made the folder and the file.
  expect(await readFile(notes, "utf8")).toBe("New line\nKeep line\n")
  expect(await readFile(fresh, "utf8")).toBe("Fresh file\nsecond line\n")

  // The model got each result: the file's lines, then the edit's and the write's confirmations.
  const chats = await model.chats()
  expect(chats).toHaveLength(4)
  expect(toolResults(chats[1]).at(-1)).toContain("Old line")
  expect(toolResults(chats[2]).at(-1)).toContain("Edit applied successfully.")
  expect(toolResults(chats[3]).at(-1)).toContain("Wrote file successfully.")
  // The default model is offered edit and write, not apply_patch.
  expect(offeredTools(chats[0])).toEqual(expect.arrayContaining(["read", "edit", "write"]))
  expect(offeredTools(chats[0])).not.toContain("apply_patch")

  // The transcript: the read in a group, an Edit card counting one line added and one removed, a Write card. The new
  // design has one card for both files.
  await expect(transcript(page).getByRole("button", { name: /1 read/ })).toBeVisible()
  if (await signature(page)) await expectEditedFiles(page, { "notes.txt": "+1−1", "docs/new.txt": "+2−0" })
  if (!(await signature(page))) {
    const edit = transcript(page).locator('[data-component="edit-tool"]')
    await expect(edit).toHaveCount(1)
    await expect(edit.locator('[data-slot="message-part-title-filename"]')).toHaveText("notes.txt")
    await expect(edit.locator('[data-slot="diff-changes-additions"]').first()).toHaveText("+1")
    await expect(edit.locator('[data-slot="diff-changes-deletions"]').first()).toHaveText("-1")
    const write = transcript(page).locator('[data-component="write-tool"]')
    await expect(write).toHaveCount(1)
    await expect(write.locator('[data-slot="message-part-title-filename"]')).toHaveText("new.txt")
    await expect(write.locator('[data-slot="message-part-directory"]')).toContainText("docs")
  }

  // The engine kept the three calls as completed, with the edit's diff.
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status])).toEqual([
    ["read", "completed"],
    ["edit", "completed"],
    ["write", "completed"],
  ])
  expect(JSON.stringify(parts[1].state.metadata)).toContain("+New line")
})

test("an edit to a file the conversation never read is refused and leaves it as it was", async ({ page, model }) => {
  const project = await newProject("files-unread")
  const readme = path.join(project, "README.md")
  const before = await readFile(readme, "utf8")
  await model.queue(
    { tools: [{ name: "edit", input: { filePath: readme, oldString: "Acceptance project", newString: "Changed" } }] },
    { text: "The edit was refused until I read the file." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Rename the project in README.md")
  await waitForReply(page, "The edit was refused until I read the file.")

  expect(await readFile(readme, "utf8")).toBe(before)
  // The model was told why, and went on.
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  expect(toolResults(chats[1]).at(-1)).toContain("has not been read in this conversation, so it was not changed")
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status])).toEqual([["edit", "error"]])
  // The transcript shows the edit as failed; opened, it shows why.
  const card = transcript(page).locator('[data-kind="tool-error-card"]')
  // The new design's row writes the tool as its boards do, and says why between the two words.
  const failed = card.getByRole("button", { name: (await signature(page)) ? /^Edit .+ Failed$/ : /^edit Failed$/ })
  await expect(failed).toBeVisible()
  await expect(card).toHaveAttribute("data-open", "false")
  await failed.click()
  await expect(card).toHaveAttribute("data-open", "true")
  await expect(card.getByText(/has not been read in this conversation/).first()).toBeVisible()
})

test.describe("apply_patch on a GPT model", () => {
  test.beforeAll(() =>
    restartEngine({
      config: {
        model: "scripted/gpt-5-acceptance",
        provider: {
          scripted: {
            models: {
              "gpt-5-acceptance": {
                id: "gpt-5-acceptance",
                name: "GPT-5 Acceptance",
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
          },
        },
      },
    }),
  )
  test.afterAll(() => restartEngine())

  test("one patch adds, updates and deletes files", async ({ page, model }) => {
    const project = await newProject("files-patch")
    await writeFiles(project, {
      "src/app.py": 'def greet():\n    print("Hi")\n',
      "old.txt": "obsolete\n",
    })
    const patch = [
      "*** Begin Patch",
      "*** Add File: notes/added.md",
      "+# Added",
      "+by the patch",
      "*** Update File: src/app.py",
      "@@ def greet():",
      '-    print("Hi")',
      '+    print("Hello, world!")',
      "*** Delete File: old.txt",
      "*** End Patch",
    ].join("\n")
    await model.queue(
      { tools: [{ name: "read", input: { filePath: path.join(project, "src/app.py") } }] },
      { tools: [{ name: "read", input: { filePath: path.join(project, "old.txt") } }] },
      { tools: [{ name: "apply_patch", input: { patchText: patch } }] },
      { text: "Patched three files." },
    )
    await openProject(page, project)
    await newSession(page)
    await pickMode(page, "Full access")
    await sendPrompt(page, "Patch the project")
    await waitForReply(page, "Patched three files.")

    // The model it ran on was offered apply_patch in place of edit and write.
    const chats = await model.chats()
    expect(chats[0].body.model).toBe("gpt-5-acceptance")
    expect(offeredTools(chats[0])).toContain("apply_patch")
    expect(offeredTools(chats[0])).not.toContain("edit")

    expect(await readFile(path.join(project, "notes/added.md"), "utf8")).toBe("# Added\nby the patch\n")
    expect(await readFile(path.join(project, "src/app.py"), "utf8")).toBe('def greet():\n    print("Hello, world!")\n')
    expect(existsSync(path.join(project, "old.txt"))).toBe(false)
    const result = toolResults(chats[3]).at(-1) ?? ""
    expect(result).toContain("Success. Updated the following files:")
    expect(result).toContain("A notes/added.md")
    expect(result).toContain("M src/app.py")
    expect(result).toContain("D old.txt")

    // The Patch card lists the three files with what happened to each; the new design's card says it in lines.
    if (await signature(page))
      return expectEditedFiles(page, { "notes/added.md": "+2−0", "src/app.py": "+1−1", "old.txt": "+0−1" })
    const card = transcript(page).locator('[data-component="apply-patch-tool"]')
    await expect(card).toHaveCount(1)
    // Patch cards start closed (Settings > General "Expand edit tool parts" is off); opening it lists the files.
    await card.locator('[data-component="tool-trigger"]').first().click()
    await expect(card.locator('[data-slot="apply-patch-filename"]')).toHaveText(["added.md", "app.py", "old.txt"])
    await expect(card.locator('[data-slot="apply-patch-change"][data-type="added"]')).toHaveText("Created")
    await expect(card.locator('[data-slot="apply-patch-change"][data-type="removed"]')).toHaveText("Deleted")
  })

  test("a patch with several sections per file, an end-of-file anchor and add-then-update applies them all", async ({
    page,
    model,
  }) => {
    const project = await newProject("files-patch-sections")
    await writeFiles(project, { "list.txt": "alpha\nbeta\ngamma\ndelta\nlast\n" })
    // Two hunks in one section, a second section for the same file anchored at its end, and a file the patch adds and
    // then updates.
    const patch = [
      "*** Begin Patch",
      "*** Update File: list.txt",
      "@@",
      "-beta",
      "+BETA",
      "@@",
      "-delta",
      "+DELTA",
      "*** Update File: list.txt",
      "@@",
      "-last",
      "+end",
      "*** End of File",
      "*** Add File: fresh.txt",
      "+one",
      "+two",
      "*** Update File: fresh.txt",
      "@@",
      "-two",
      "+three",
      "*** End Patch",
    ].join("\n")
    await model.queue(
      { tools: [{ name: "read", input: { filePath: path.join(project, "list.txt") } }] },
      { tools: [{ name: "apply_patch", input: { patchText: patch } }] },
      { text: "Every section applied." },
    )
    await openProject(page, project)
    await newSession(page)
    await pickMode(page, "Full access")
    await sendPrompt(page, "Patch list.txt in several places")
    await waitForReply(page, "Every section applied.")

    expect(await readFile(path.join(project, "list.txt"), "utf8")).toBe("alpha\nBETA\ngamma\nDELTA\nend\n")
    expect(await readFile(path.join(project, "fresh.txt"), "utf8")).toBe("one\nthree\n")
    const result = toolResults((await model.chats())[2]).at(-1) ?? ""
    expect(result).toContain("M list.txt")
    expect(result).toContain("A fresh.txt")
    const parts = await toolParts(await openSessionID(page))
    expect(parts.map((part) => [part.tool, part.state.status])).toEqual([
      ["read", "completed"],
      ["apply_patch", "completed"],
    ])
    // One card for the two files.
    if (await signature(page)) return expectEditedFiles(page, { "list.txt": "+3−3", "fresh.txt": "+2−0" })
    const card = transcript(page).locator('[data-component="apply-patch-tool"]')
    await expect(card).toHaveCount(1)
    // Patch cards start closed (Settings > General "Expand edit tool parts" is off); opening it lists the files.
    await card.locator('[data-component="tool-trigger"]').first().click()
    await expect(card.locator('[data-slot="apply-patch-filename"]')).toHaveText(["list.txt", "fresh.txt"])
  })
})
