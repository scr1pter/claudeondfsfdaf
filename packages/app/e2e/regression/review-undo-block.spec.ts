import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expect, test, type Page } from "../utils/test"
import { expectAppVisible, expectSessionTitle } from "../utils/waits"

// "Undo block" by keyboard. The engine's part is in the acceptance specs; here it answers that the block is undone, and
// the changes asked for next no longer have it.

// Only the old design has the button.
test.use({ design: "old" })

const directory = "C:/Vector/ReviewUndoBlock"
const sessionID = "ses_review_undo_block"
const title = "Review undo block"

type Change = { file: string; lines: number[] }

const steps = Array.from({ length: 60 }, (_, index) => `step ${index + 1}`)

/** A file of sixty lines of which each of these is changed. As the engine sends it: one hunk with all its lines. */
function diff(change: Change) {
  const lines = steps.map((text, index) =>
    change.lines.includes(index + 1) ? `-${text}\n+changed ${index + 1}\n` : ` ${text}\n`,
  )
  return {
    file: change.file,
    additions: change.lines.length,
    deletions: change.lines.length,
    status: "modified",
    patch: `diff --git a/${change.file} b/${change.file}\n--- a/${change.file}\n+++ b/${change.file}\n@@ -1,60 +1,60 @@\n${lines.join("")}`,
  }
}

const panel = (page: Page) => page.locator('[data-component="session-review-v2"]')
const row = (page: Page, name: string) =>
  panel(page).locator('[data-slot="session-review-v2-file-row"]', { hasText: name })
const undo = (page: Page, line: number) =>
  panel(page).getByRole("button", { name: `Undo block, line ${line}`, exact: true })

async function openFile(page: Page, changes: Change[], name: string) {
  await page.setViewportSize({ width: 1800, height: 1000 })
  const project = {
    id: "proj_review_undo_block",
    worktree: directory,
    vcs: "git",
    name: "review-undo-block",
    time: { created: 1700000000000, updated: 1700000000000 },
    sandboxes: [],
  }
  await mockVectorServer(page, {
    directory,
    project,
    provider: { all: [], connected: [], default: {} },
    sessions: [
      {
        id: sessionID,
        slug: "review-undo-block",
        projectID: project.id,
        directory,
        title,
        version: "dev",
        time: project.time,
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  const left = structuredClone(changes)
  const undone: { file: string; line: number }[] = []
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
  await page.route(/\/vcs\/diff(?:\?|$)/, (route) =>
    route.fulfill({ json: left.filter((change) => change.lines.length > 0).map(diff), headers }),
  )
  await page.route(/\/file\/undo(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ status: 204, headers })
    const body: { file: string; block: { line: number } } = route.request().postDataJSON()
    undone.push({ file: body.file, line: body.block.line })
    const change = left.find((item) => item.file === body.file)
    if (change) change.lines = change.lines.filter((line) => line !== body.block.line)
    await route.fulfill({ json: { id: `undo_${undone.length}`, file: body.file, change: "block" }, headers })
  })

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expectAppVisible(panel(page))
  await row(page, name).click()
  await panel(page).locator('[data-slot="session-review-v2-snippet"]').click()
  await expectAppVisible(panel(page).locator('[data-component="file"][data-mode="diff"]'))
  return undone
}

test("holding Enter on Undo block undoes that block only", async ({ page }) => {
  const undone = await openFile(page, [{ file: "src/steps.txt", lines: [10, 30, 50] }], "steps.txt")
  await undo(page, 10).focus()
  await page.keyboard.down("Enter")
  await expect(undo(page, 10)).toHaveCount(0)
  // The next block's button has taken the place of the one that went, but the keyboard is on the diff.
  await expect(panel(page).locator('[data-component="file"][data-mode="diff"]')).toBeFocused()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  expect(undone).toEqual([{ file: "src/steps.txt", line: 10 }])

  await undo(page, 30).press("Enter")
  await expect(undo(page, 30)).toHaveCount(0)
  expect(undone.map((item) => item.line)).toEqual([10, 30])
})

test("undoing a file's last block by keyboard goes on at the file that took its place", async ({ page }) => {
  const files = ["src/a.txt", "src/b.txt", "src/c.txt"].map((file) => ({ file, lines: [10] }))
  await openFile(page, files, "b.txt")
  await undo(page, 10).press("Enter")
  await expect(row(page, "b.txt")).toHaveCount(0)
  await expect(row(page, "c.txt")).toBeFocused()
})
