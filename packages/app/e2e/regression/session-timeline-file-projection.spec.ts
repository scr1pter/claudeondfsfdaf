import { expect, test, type Page } from "../utils/test"
import { assistantMessage, setupTimeline, toolPart, userMessage } from "../performance/timeline-stability/fixture"

// The new design has one card for the files of a run of edits (session/timeline/diff-summary-row.tsx).
const card = (page: Page) => page.getByRole("region", { name: "Edited 1 file", exact: true })

for (const design of ["old", "new"] as const)
  test.describe(`${design} design`, () => {
    test.use({ design })

    test("renders completed write content", async ({ page }) => {
      const id = "prt_file_projection_write"
      await setupTimeline(page, {
        messages: [
          userMessage(),
          assistantMessage([
            toolPart(id, "write", "completed", { filePath: "src/write.ts", content: "export const written = true\n" }),
          ]),
        ],
        settings: { editToolPartsExpanded: true },
      })

      if (design === "new") {
        await expect(card(page).getByRole("button", { name: "src/write.ts", exact: true })).toHaveAttribute(
          "aria-expanded",
          "true",
        )
        return expect(card(page).getByText("export const written = true")).toBeVisible()
      }
      await expect(page.locator(`[data-timeline-part-id="${id}"] [data-component="write-content"]`)).toBeVisible()
    })

    test("renders a completed single-file patch", async ({ page }) => {
      const id = "prt_file_projection_single_patch"
      await setupTimeline(page, {
        messages: [
          userMessage(),
          assistantMessage([
            toolPart(
              id,
              "apply_patch",
              "completed",
              { files: ["src/a.ts"] },
              {
                metadata: {
                  files: [
                    {
                      filePath: "src/a.ts",
                      relativePath: "src/a.ts",
                      type: "update",
                      additions: 1,
                      deletions: 1,
                      before: "export const value = 1\n",
                      after: "export const value = 2\n",
                      patch: "@@ -1 +1 @@\n-export const value = 1\n+export const value = 2\n",
                    },
                  ],
                },
              },
            ),
          ]),
        ],
        settings: { editToolPartsExpanded: true },
      })

      if (design === "new") {
        await expect(card(page).getByRole("button", { name: "src/a.ts", exact: true })).toHaveAttribute(
          "aria-expanded",
          "true",
        )
        await expect(card(page)).toContainText("+1−1")
        return expect(card(page).locator('[data-component="file"][data-mode="diff"]')).toContainText(
          "export const value = 2",
        )
      }
      await expect(
        page.locator(`[data-timeline-part-id="${id}"] [data-component="apply-patch-file-diff"]`),
      ).toBeVisible()
    })
  })
