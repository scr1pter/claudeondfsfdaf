import { expect, test } from "../utils/test"
import {
  assistantMessage,
  partUpdated,
  setupTimeline,
  textPart,
  toolPart,
  userMessage,
} from "../performance/timeline-stability/fixture"

test.describe("old design", () => {
  test.use({ design: "old" })

  test("updates edit diagnostics without resetting manual collapse state", async ({ page }) => {
    const editID = "prt_diagnostics_edit"
    const base = editPart(editID, [])
    const timeline = await setupTimeline(page, {
      messages: [userMessage(), assistantMessage([base])],
      settings: { editToolPartsExpanded: true },
    })
    const trigger = page.locator(`[data-timeline-part-id="${editID}"] [data-slot="collapsible-trigger"]`).first()
    await trigger.click()
    await expect(trigger).toHaveAttribute("aria-expanded", "false")
    await timeline.send(
      partUpdated(editPart(editID, [diagnostic("First failure", 2), diagnostic("Second failure", 4)])),
      300,
    )
    await expect(trigger).toHaveAttribute("aria-expanded", "false")
    await timeline.send(partUpdated(editPart(editID, [])), 300)
    await expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  test("preserves nested patch file state through outer collapse and reopen", async ({ page }) => {
    const patchID = "prt_nested_patch"
    const files = [patchFile("src/a.ts", "update"), patchFile("src/b.ts", "add"), patchFile("src/old.ts", "delete")]
    await setupTimeline(page, {
      messages: [
        userMessage(),
        assistantMessage([
          toolPart(
            patchID,
            "apply_patch",
            "completed",
            { files: files.map((file) => file.filePath) },
            { metadata: { files } },
          ),
        ]),
      ],
      settings: { editToolPartsExpanded: true },
    })
    const wrapper = page.locator(`[data-timeline-part-id="${patchID}"]`)
    const outer = wrapper.locator('[data-slot="collapsible-trigger"]').first()
    const deleted = wrapper.locator('[data-scope="apply-patch"] [data-type="delete"]')
    await deleted.getByRole("button").click()
    await expect(deleted.getByRole("button")).toHaveAttribute("aria-expanded", "true")
    await outer.click()
    await expect(outer).toHaveAttribute("aria-expanded", "false")
    await outer.click()
    await expect(outer).toHaveAttribute("aria-expanded", "true")
    await expect(deleted.getByRole("button")).toHaveAttribute("aria-expanded", "true")
  })
})

// One card for the files of a run of edits, and in it one row for each file, which opens and closes for itself.
test.describe("new design", () => {
  test.use({ design: "new" })

  test("updates an edit's diagnostics without opening the file that was closed", async ({ page }) => {
    const editID = "prt_diagnostics_edit"
    const timeline = await setupTimeline(page, {
      messages: [userMessage(), assistantMessage([editPart(editID, [])])],
      settings: { editToolPartsExpanded: true },
    })
    const card = page.getByRole("region", { name: "Edited 1 file", exact: true })
    const name = card.getByRole("button", { name: "src/edit.ts", exact: true })
    await expect(name).toHaveAttribute("aria-expanded", "true")
    await name.click()
    await expect(name).toHaveAttribute("aria-expanded", "false")
    await timeline.send(
      partUpdated(editPart(editID, [diagnostic("First failure", 2), diagnostic("Second failure", 4)])),
      300,
    )
    await expect(name).toHaveAttribute("aria-expanded", "false")
    await expect(card.getByText("First failure")).toHaveCount(0)
    await name.click()
    await expect(card.getByText("First failure")).toBeVisible()
    await expect(card.getByText("Second failure")).toBeVisible()
    await name.click()
    await timeline.send(partUpdated(editPart(editID, [])), 300)
    await expect(name).toHaveAttribute("aria-expanded", "false")
  })

  test("keeps each file of a patch open or closed for itself, also when the turn goes on", async ({ page }) => {
    const patchID = "prt_nested_patch"
    const files = [patchFile("src/a.ts", "update"), patchFile("src/b.ts", "add"), patchFile("src/old.ts", "delete")]
    const timeline = await setupTimeline(page, {
      messages: [
        userMessage(),
        assistantMessage([
          toolPart(
            patchID,
            "apply_patch",
            "completed",
            { files: files.map((file) => file.filePath) },
            { metadata: { files } },
          ),
        ]),
      ],
    })
    const card = page.getByRole("region", { name: "Edited 3 files", exact: true })
    const name = (file: string) => card.getByRole("button", { name: file, exact: true })
    const states = () => Promise.all(files.map((file) => name(file.filePath).getAttribute("aria-expanded")))
    await expect.poll(states).toEqual(["false", "false", "false"])
    await name("src/old.ts").click()
    await name("src/a.ts").click()
    await expect.poll(states).toEqual(["true", "false", "true"])
    await name("src/a.ts").click()
    await timeline.send(partUpdated(textPart("prt_nested_text", "Said after the patch")), 300)
    await expect(page.getByText("Said after the patch")).toBeVisible()
    await expect.poll(states).toEqual(["false", "false", "true"])
    await expect(card.locator('[data-component="file"][data-mode="diff"]')).toHaveCount(1)
  })
})

function patchFile(filePath: string, type: "add" | "update" | "delete") {
  return {
    filePath,
    relativePath: filePath,
    type,
    additions: type === "delete" ? 0 : 4,
    deletions: type === "add" ? 0 : 3,
    before: type === "add" ? undefined : source(false),
    after: type === "delete" ? undefined : source(true),
    patch: patch(type),
  }
}

function editPart(id: string, diagnostics: Record<string, unknown>[]) {
  return toolPart(
    id,
    "edit",
    "completed",
    { filePath: "src/edit.ts" },
    {
      metadata: {
        filediff: {
          file: "src/edit.ts",
          additions: 1,
          deletions: 1,
          before: source(false),
          after: source(true),
          patch: patch("update"),
        },
        diagnostics: { "src/edit.ts": diagnostics },
      },
    },
  )
}

function diagnostic(message: string, line: number) {
  return { message, severity: 1, range: { start: { line, character: 0 }, end: { line, character: 2 } } }
}

function patch(type: "add" | "update" | "delete") {
  const lines = (sign: string, changed: boolean) =>
    source(changed)
      .trimEnd()
      .split("\n")
      .map((line) => `${sign}${line}\n`)
      .join("")
  return [
    `@@ -${type === "add" ? "0,0" : "1,12"} +${type === "delete" ? "0,0" : "1,12"} @@\n`,
    type === "add" ? "" : lines("-", false),
    type === "delete" ? "" : lines("+", true),
  ].join("")
}

function source(changed: boolean) {
  return Array.from({ length: 12 }, (_, index) => `export const value${index} = ${changed ? index + 1 : index}\n`).join(
    "",
  )
}
