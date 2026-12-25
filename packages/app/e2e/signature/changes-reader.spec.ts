// The Changes reader (U18): under the Signature shell, one line of context, the board's fold bars, columns and file
// chip; with the flag off, today's reader. The diff is drawn in a shadow root, which the gate's text comparison does
// not enter, so its words are read here line by line.
// Run: bunx playwright test e2e/signature/changes-reader.spec.ts (CI only).
import path from "node:path"
import { pathToFileURL } from "node:url"
import { expect, test, type Page } from "@playwright/test"
import scenario, { AI_REVIEW } from "../tools/signature-scenarios/changes"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import { installSseTransport } from "../utils/sse-transport"
import { seedSignature } from "./flag"

const slot = (page: Page, name: string) => page.locator(`[data-slot="session-review-v2-${name}"]`)
const folds = (page: Page) => slot(page, "fold-text")
const line = (page: Page, text: string) => page.locator("[data-line]", { hasText: text })
const chip = (page: Page) => page.getByRole("tab", { name: "ai-review.ts" })

async function open(page: Page, on: boolean, tail?: number, before?: () => Promise<unknown>) {
  const setup = scenario({ tail })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on,
    storage: { ...setup.storage, "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 383 }) },
  })
  await before?.()
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (on) await page.locator('[data-vxs-tool="changes"]').click()
  if (!on) await page.getByRole("button", { name: "Toggle review" }).click()
  await read(page)
}

async function read(page: Page) {
  const row = slot(page, "file-row").filter({ hasText: "ai-review.ts" })
  if ((await row.getAttribute("aria-expanded")) !== "true") await row.click()
  await slot(page, "snippet").click()
  await expect(line(page, "const verified = ctx.verify.get(raw.id)")).toBeVisible()
}

const toTop = (page: Page) => slot(page, "diff-scroll").evaluate((node) => node.scrollTo(0, 0))

/** Every row of the diff as it reads: the number beside it and its words. */
function rows(page: Page) {
  return page.locator(".vector-review-diff [data-code]").evaluate((code) => {
    const numbers = [...code.querySelectorAll("[data-gutter] [data-column-number]")]
    return [...code.querySelectorAll("[data-content] [data-line]")].map((row, index) => {
      const kind = row.getAttribute("data-line-type")
      const sign = kind === "change-addition" ? "+" : kind === "change-deletion" ? "−" : " "
      return `${numbers[index]?.textContent ?? ""} ${sign} ${row.textContent?.replace(/\n$/, "")}`
    })
  })
}

test("flag on: the diff reads line by line as the board's", async ({ page }) => {
  await open(page, true)
  await expect(folds(page)).toHaveText(["141 unmodified lines", "38 unmodified lines"])
  expect(await rows(page)).toEqual([
    "142     const verified = ctx.verify.get(raw.id)",
    '143 −   const evidence = verified ? "checked" : "missing"',
    "143 +   const evidence = !verified",
    '144 +     ? "missing"',
    "145 +     : verified.at < ctx.head.committedAt",
    '146 +       ? "stale"',
    '147 +       : "checked"',
    "148     return {",
    "149       id: raw.id,",
    "150       severity: raw.severity,",
    "151 +     evidence,",
    "152 +     evidenceAt: verified?.at,",
    "153       title: raw.title,",
    "192   export function summarize(findings: Finding[]) {",
    "187 −   const checked = findings.filter((f) => f.verified).length",
    '193 +   const checked = findings.filter((f) => f.evidence === "checked").length',
    '194 +   const stale = findings.filter((f) => f.evidence === "stale").length',
    "195     return { checked, stale, total: findings.length }",
  ])
  await expect(page.locator('[data-comment-id="cmt_line_145"]')).toContainText(
    "Compare with the head commit time, not the branch’s first commit.",
  )
  await expect(slot(page, "next-label")).toHaveText("Next in Changes")
})

// The bars are slotted in the order they are drawn, not the order they stand: each is found by its words.
const bar = (page: Page, count: number) => slot(page, "fold").filter({ hasText: `${count} unmodified lines` })

test("flag on: a fold bar opens on both sides, by mouse and by keyboard", async ({ page }) => {
  await open(page, true)
  await expect(bar(page, 141)).toHaveAttribute("title", "Show lines 1–20, 122–141")
  await bar(page, 141).click()
  // The diff draws only what is near the view: read its top, then each place again.
  await toTop(page)
  await expect(bar(page, 101)).toBeVisible()
  await expect.poll(async () => (await rows(page)).filter((row) => /^(1|20|122|141) /.test(row)).length).toBe(4)

  // The last bar hides less than one click opens: it opens whole and goes.
  await bar(page, 38).focus()
  await page.keyboard.press("Enter")
  await expect(folds(page)).toHaveText(["101 unmodified lines"])

  // The keyboard stays on a bar that is drawn again.
  await toTop(page)
  await bar(page, 101).focus()
  await page.keyboard.press("Space")
  await expect(bar(page, 61)).toBeFocused()
})

test("flag on: Show full file, the change keys and the file keys", async ({ page }) => {
  await open(page, true)
  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitemcheckbox", { name: "Show full file" }).click()
  await expect(folds(page)).toHaveCount(0)
  // The choice closes the menu, and the focus is back on its button.
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "More actions" })).toBeFocused()
  await toTop(page)
  await expect.poll(async () => (await rows(page))[0]).toMatch(/^1 /)

  // A key may page through the file on the way to a change: wait for the change itself, a row of which then
  // stands near the top of the view.
  const seek = async (key: string, words: string) => {
    await page.keyboard.press(key)
    await expect
      .poll(async () => {
        const row = await line(page, words)
          .first()
          .boundingBox({ timeout: 100 })
          .catch(() => null)
        const view = await slot(page, "diff-scroll").boundingBox()
        return !!row && !!view && row.y >= view.y && row.y < view.y + 120
      })
      .toBe(true)
  }
  await seek("]", "const evidence = verified")
  await seek("]", "evidenceAt: verified?.at,")
  await seek("[", "const evidence = verified")

  await expect(slot(page, "file-position")).toHaveAttribute("aria-label", "File 1 of 6")
  await page.keyboard.press(">")
  await expect(slot(page, "file-name").last()).toHaveText("pull-requests.tsx")
  await page.keyboard.press("<")
  await expect(slot(page, "file-position")).toHaveText("1/6")
})

test("flag on: a comment on a line that shows only after unfolding stays in sight", async ({ page }) => {
  await open(page, true)
  await bar(page, 38).click()
  await expect(folds(page)).toHaveText(["141 unmodified lines"])
  await page.locator('[data-column-number="170"]').click()
  await page.getByPlaceholder("Add context for this change").fill("Keep this line.")
  await page.locator('[data-component="button-v2"]', { hasText: "Comment" }).click()
  await expect(page.locator('[data-slot="line-comment-v2-text"]', { hasText: "Keep this line." })).toBeVisible()

  // Read again, the reader folds as before, but not over a comment.
  await slot(page, "back").click()
  await read(page)
  await expect(page.locator('[data-slot="line-comment-v2-text"]', { hasText: "Keep this line." })).toBeAttached()
  await expect(page.locator('[data-column-number="170"]')).toBeAttached()
})

test("flag on: the keyboard alone comments on a line, and stands on that line afterwards", async ({ page }) => {
  await open(page, true)
  const on = (number: number) => page.getByRole("button", { name: `Comment on line ${number}`, exact: true })
  // Down to line 142 from the fold bar above it: the diff has one stop for Tab.
  await bar(page, 141).focus()
  await expect
    .poll(async () => {
      await page.keyboard.press("Tab")
      return page.evaluate(() => document.activeElement?.shadowRoot?.activeElement?.getAttribute("aria-label") ?? "")
    })
    .toMatch(/^Comment on line 14\d$/)
  await page.keyboard.press("ArrowUp")
  await page.keyboard.press("ArrowUp")
  await expect(on(142)).toBeFocused()
  await expect(on(142)).toHaveCSS("outline-style", "solid")
  const field = page.getByPlaceholder("Add context for this change")
  for (const key of ["Enter", "Space"]) {
    await page.keyboard.press(key)
    await expect(field).toBeFocused()
    await expect(field).toHaveValue("")
    await page.keyboard.press("Escape")
    await expect(field).toHaveCount(0)
    await expect(on(142)).toBeFocused()
  }
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(field).toBeFocused()
  await page.keyboard.type("Say why.")
  await page.keyboard.press("ControlOrMeta+Enter")
  await expect(field).toHaveCount(0)
  await expect(page.locator('[data-slot="line-comment-v2-text"]', { hasText: "Say why." })).toBeVisible()
  await expect(on(143).first()).toBeFocused()
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("flag on: the arrow keys walk on through the lines a fold bar opened, and stay in sight", async ({ page }) => {
  await open(page, true)
  await bar(page, 141).click()
  await expect(bar(page, 141)).toHaveCount(0)
  const on = (number: number) => page.getByRole("button", { name: `Comment on line ${number}`, exact: true })
  await on(142).focus()
  for (const number of Array.from({ length: 19 }, (_, index) => 141 - index)) {
    await page.keyboard.press("ArrowUp")
    await expect(on(number)).toBeFocused()
  }
  await expect(on(123)).toBeInViewport({ ratio: 1 })
  // Nothing of it reaches the message box, and one line of the diff is the stop for Tab.
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
  await expect(page.locator('.vector-review-diff [data-column-number][tabindex="0"]')).toHaveCount(1)
})

test("flag on: a line keeps the keyboard while a long file is drawn anew under it, and gives it up once left", async ({
  page,
}) => {
  await open(page, true)
  await page.getByRole("button", { name: "More actions" }).click()
  await page.getByRole("menuitemcheckbox", { name: "Show full file" }).click()
  await expect(folds(page)).toHaveCount(0)
  const on = (number: number) => page.getByRole("button", { name: `Comment on line ${number}`, exact: true })
  await toTop(page)
  // A marked row that is gone was drawn anew.
  const mark = (number: number) => on(number).evaluate((row) => row.setAttribute("data-marked", ""))
  const drawnAnew = () => expect(page.locator("[data-marked]")).toHaveCount(0)
  await on(1).focus()
  await mark(1)
  for (const number of Array.from({ length: 80 }, (_, index) => index + 2)) {
    await page.keyboard.press("ArrowDown")
    await expect(on(number)).toBeFocused()
  }
  await drawnAnew()

  // Left for nothing in particular, the line does not take the keyboard back when it is drawn anew.
  await page.evaluate(() => {
    const inner = document.activeElement?.shadowRoot?.activeElement
    if (inner instanceof HTMLElement) inner.blur()
  })
  await mark(81)
  const scroll = slot(page, "diff-scroll")
  await scroll.evaluate((node) => node.scrollTo(0, node.scrollHeight))
  await drawnAnew()
  await scroll.evaluate((node) => node.scrollTo(0, 80 * 20 - 200))
  await expect(on(81)).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
})

test("flag on: in a split diff, left and right go to the other side, and the comment is on the side shown", async ({
  page,
}) => {
  await open(page, true)
  await page.setViewportSize({ width: 2400, height: 900 })
  const handle = page.getByRole("separator", { name: "Resize the chat column" })
  await handle.focus()
  await page.keyboard.press("Home")
  await page.getByRole("button", { name: "More actions" }).last().click()
  await page.getByRole("menuitemcheckbox", { name: "Split view" }).click()
  const side = (name: string, number: number) =>
    page.locator(`.vector-review-diff [data-code][data-${name}] [data-column-number="${number}"]`)
  // The choice closes the menu, and the focus is back on its button first.
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "More actions" }).last()).toBeFocused()
  await side("deletions", 143).focus()
  await page.keyboard.press("ArrowLeft")
  await expect(side("deletions", 143)).toBeFocused()
  await page.keyboard.press("ArrowRight")
  await expect(side("additions", 143)).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await page.keyboard.press("Enter")
  const field = page.getByPlaceholder("Add context for this change")
  await expect(field).toBeFocused()
  await expect(page.locator('[slot="annotation-deletions-143"]').filter({ has: field })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(side("deletions", 143)).toBeFocused()
})

test("flag off: today's reader keeps its line numbers as they are", async ({ page }) => {
  await open(page, false)
  await expect(page.locator(".vector-review-diff [data-column-number]").first()).toBeVisible()
  await expect(page.locator(".vector-review-diff [data-column-number][role]")).toHaveCount(0)
})

test("flag on: the open file has a chip beside Changes", async ({ page }) => {
  await open(page, true)
  await expect(chip(page)).toBeVisible()
  await expect(chip(page)).toHaveAttribute("aria-current", "page")
  await page.getByRole("button", { name: "Close ai-review.ts" }).click()
  await expect(slot(page, "list")).toBeVisible()
  await expect(chip(page)).toHaveCount(0)

  await read(page)
  await page.getByRole("tab", { name: /^Changes/ }).click()
  await expect(slot(page, "list")).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
})

test("flag on: walking the strip with arrows keeps the reader open", async ({ page }) => {
  await open(page, true)
  await page.getByRole("tab", { name: /^Changes/ }).focus()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("ArrowLeft")
  await expect(chip(page)).toBeVisible()
  await expect(slot(page, "diff-scroll")).toBeVisible()
})

// The board's file ends one line after its last change, so this one reads a longer copy of it.
test("flag on: the bar after the last change opens what its tooltip says", async ({ page }) => {
  await open(page, true, 60)
  const toEnd = () => slot(page, "diff-scroll").evaluate((node) => node.scrollTo(0, node.scrollHeight))
  await toEnd()
  await expect(bar(page, 60)).toHaveAttribute("title", "Show lines 196–235")
  await bar(page, 60).click()
  await toEnd()
  await bar(page, 20).click()
  await expect(bar(page, 20)).toHaveCount(0)
  await toEnd()
  await expect.poll(async () => (await rows(page)).at(-1)?.startsWith("255 ")).toBe(true)
})

test("flag on: Open in editor shows the file in a tab of its own", async ({ page }) => {
  await open(page, true)
  await page.getByRole("button", { name: "Open in editor" }).press("Enter")
  await expect(
    page.locator('[data-component="file"], [data-mode]').filter({ hasText: AI_REVIEW }).first(),
  ).toBeVisible()
  // The button went with the reader: the keyboard goes on in the file.
  await expect(page.locator('#review-panel [role="tabpanel"] [role="region"]:focus')).toBeVisible()
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
})

/** The violet mark beside a line's number, which says that the line has a comment. */
const marked = (page: Page) =>
  page
    .locator(".vector-review-diff [data-code]")
    .evaluate((code) =>
      [...code.querySelectorAll("[data-column-number]")]
        .filter((cell) => getComputedStyle(cell).boxShadow.includes("146, 116, 236"))
        .map((cell) => cell.textContent?.trim()),
    )

test("flag on: a change has its Undo and Ask to redo, and only a comment has the violet mark", async ({ page }) => {
  await open(page, true)
  const undos: unknown[] = []
  await page.route(/\/file\/undo(?:\?|$)/, async (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    undos.push(route.request().postDataJSON())
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ id: "undo_1", file: AI_REVIEW, change: "block" }),
    })
  })
  const block = page.getByRole("group", { name: "Changed block, lines 143-147" })
  await expect(block).toHaveCSS("opacity", "0")
  expect(await marked(page)).toEqual(["145"])

  // Drawn again on a fold, the marks stay right.
  await bar(page, 38).click()
  await expect(folds(page)).toHaveText(["141 unmodified lines"])
  expect(await marked(page)).toEqual(["145"])

  await line(page, "const evidence = !verified").hover()
  await expect(block).toHaveCSS("opacity", "1")
  await expect(block.getByRole("button", { name: "Ask to redo" })).toBeVisible()
  // An agent works in the folder, so the button says why it waits; pressed all the same, it asks the engine.
  await block.getByRole("button", { name: "Undo block" }).click({ force: true })
  await expect(page.getByText("Block undone")).toBeVisible()
  expect(undos).toMatchObject([{ file: AI_REVIEW, source: "git", block: { line: 143 } }])
})

test("flag on: the mode control has the board's tooltip and menu width", async ({ page }) => {
  await open(page, true)
  await slot(page, "back").click()
  await expect(slot(page, "summary-label")).toHaveAttribute("title", "Choose which changes to show")
  await page.locator(".session-review-v2-mode").click()
  await expect.poll(async () => (await page.locator('[data-slot="select-v2-content"]').boundingBox())?.width).toBe(220)
  const check = (name: string) => page.getByRole("option", { name }).locator('[data-slot="menu-v2-item-indicator"] svg')
  await expect(check("Git changes")).toBeVisible()
  await expect(check("Last turn changes")).toBeHidden()

  // The chip counts the files listed, the header and the Panels menu those of the working tree.
  const badge = page.locator('[data-vxs-part="pane-badge"]')
  await expect(badge.first()).toHaveText("6")
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await expect(slot(page, "summary-label")).toContainText("1 file changed last turn")
  await expect(badge.first()).toHaveText("1")
  await expect(page.locator('[data-vxs-tool="changes"]')).toContainText("6")
  await page.locator('[data-vxs-tool="panels"]').click()
  const row = page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Changes" })
  await expect(row.locator('[data-slot="count"]')).toHaveText("6")
})

test("flag on: an edited comment is saved with Comment, as on the board", async ({ page }) => {
  await open(page, true)
  await page.getByRole("button", { name: "Comment actions" }).click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  await page.locator('[data-slot="line-comment-v2-textarea"]').fill("Use the head commit's time.")
  await page.locator('[data-slot="line-comment-v2-footer-actions"]').getByRole("button", { name: "Comment" }).click()
  await expect(page.locator('[data-slot="line-comment-v2-text"]')).toHaveText("Use the head commit's time.")
  // Neither writing a comment nor pointing at one leaves its line lit.
  await page.locator('[data-slot="line-comment-v2-text"]').hover()
  await expect(page.locator("[data-selected-line]")).toHaveCount(0)
})

test("flag on: Commit asks in the board's dialog and says only that it is done", async ({ page }) => {
  await open(page, true)
  await slot(page, "back").click()
  const sent: string[] = []
  await page.route(/\/memory\/posting-check(?:\?|$)/, (route) =>
    route.request().method() === "POST" ? route.fulfill({ json: { status: "clean" } }) : route.fallback(),
  )
  await page.route(/\/vcs\/commit(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    sent.push(route.request().postDataJSON().message)
    return route.fulfill({ json: { committed: true, sha: "0123456789" } })
  })
  await page.getByRole("button", { name: "Commit to scope-evidence", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Commit to scope-evidence" })
  await expect(dialog.getByRole("textbox", { name: "Commit message" })).toBeFocused()
  await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(440)
  await expect(dialog.getByRole("button")).toHaveText(["Cancel", "Commit to scope-evidence"])
  await dialog.getByRole("button", { name: "Commit to scope-evidence" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText("Committed to scope-evidence", { exact: true })).toBeVisible()
  await expect(page.getByText("Reversible with git reset")).toHaveCount(0)
  expect(sent).toEqual(["Update 6 files"])
})

test("flag off: today's reader keeps four lines of context, its own bars and no chip", async ({ page }) => {
  await open(page, false)
  await expect(page.locator("[data-unmodified-lines]").first()).toHaveText("138 unmodified lines")
  await expect(slot(page, "fold")).toHaveCount(0)
  await expect(slot(page, "file-position")).not.toHaveAttribute("aria-label")
  await expect(page.getByRole("button", { name: "Close ai-review.ts" })).toHaveCount(0)
  // Each change has its Undo and Redo here.
  await expect(page.locator('[data-component="review-block-actions"]').first()).toBeAttached()
})

const draft = (page: Page) => page.getByPlaceholder("Add context for this change")

/** Scrolls the reader, and nothing around it, until the comment being typed is just below its top edge. */
async function toEdge(page: Page) {
  const reader = slot(page, "diff-scroll")
  const [box, view] = [await draft(page).boundingBox(), await reader.boundingBox()]
  await reader.evaluate((node, by) => node.scrollBy(0, by), box!.y - view!.y - 10)
}

/** The reader with a server that says when a file was written: another file grows, or the open one does. */
async function openWritten(
  page: Page,
  on: boolean,
  { tail, change = (patch) => patch }: { tail?: number; change?: (patch: string) => string } = {},
) {
  const events: { send: (event: unknown) => Promise<unknown> }[] = []
  const written: { other: number; own?: string } = { other: 0 }
  const answers = { count: 0 }
  const diffs = (scenario({ tail }).mock.vcsDiff as { file: string; patch: string; additions: number }[]).map((diff) =>
    diff.file === AI_REVIEW ? { ...diff, patch: change(diff.patch) } : diff,
  )
  await open(page, on, tail, async () => {
    events.push(
      await installSseTransport<unknown>(page, {
        server: "http://127.0.0.1:4096",
        path: "/global/event",
        connected: true,
      }),
    )
    await page.route(/\/vcs\/diff(?:\?|$)/, async (route) => {
      if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(
          diffs.map((diff) => {
            if (diff.file !== AI_REVIEW) return { ...diff, additions: diff.additions + written.other }
            if (!written.own) return diff
            return { ...diff, patch: diff.patch.replace("severity: raw.severity,", written.own) }
          }),
        ),
      })
      answers.count += 1
    })
  })
  return {
    /** Vector writes a file; the reader has asked for the changes again and drawn the answer. */
    write: async (own?: string) => {
      const before = answers.count
      written.other += 1
      written.own = own
      await events[0]!.send({
        directory: projects[0]!.directory,
        payload: { type: "file.watcher.updated", properties: { file: own ? AI_REVIEW : "README.md", event: "change" } },
      })
      await expect.poll(() => answers.count).toBeGreaterThan(before)
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    },
  }
}

test("flag on: a file written elsewhere leaves the folds and a half-typed comment alone", async ({ page }) => {
  const server = await openWritten(page, true)
  await bar(page, 38).click()
  await expect(folds(page)).toHaveText(["141 unmodified lines"])
  await page.locator('[data-column-number="152"]').click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  await server.write()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("comment")
  await server.write()
  await page.keyboard.type(" and more")
  await expect(draft(page)).toHaveValue("Half a comment and more")
  await expect(folds(page)).toHaveText(["141 unmodified lines"])
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("flag on: folds stay open while the agent makes many edits of its own", async ({ page }) => {
  const server = await openWritten(page, true)
  await bar(page, 38).click()
  await expect(folds(page)).toHaveText(["141 unmodified lines"])
  // The chat's edits are parsed into the same small store, which drops the open file's diff.
  const kept = await page.evaluate(
    async ({ module, file }) => {
      // The test build hands it out (e2e/vite.config.ts).
      const built = (globalThis as unknown as { __sessionDiff?: typeof import("@vectordevai/session-ui/session-diff") })
        .__sessionDiff
      const store = built ?? ((await import(module)) as typeof import("@vectordevai/session-ui/session-diff"))
      const parse = (name: string) =>
        store.resolveFileDiff({ file: name, patch: `--- a/${name}\n+++ b/${name}\n@@ -0,0 +1 @@\n+Note\n` })
      const first = parse(file)
      Array.from({ length: 20 }, (_, index) => parse(`notes/${index}.md`))
      return parse(file) === first
    },
    {
      // On Windows the path has no slash of its own before the drive.
      module: `/@fs${pathToFileURL(path.resolve("../session-ui/src/components/session-diff.ts")).pathname}`,
      file: "notes/first.md",
    },
  )
  expect(kept).toBe(false)
  await server.write()
  await expect(folds(page)).toHaveText(["141 unmodified lines"])
})

test("flag off: a file written elsewhere leaves a half-typed comment alone", async ({ page }) => {
  const server = await openWritten(page, false)
  await page.locator('[data-column-number="152"]').last().click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  await server.write()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("comment")
  await server.write()
  await page.keyboard.type(" and more")
  await expect(draft(page)).toHaveValue("Half a comment and more")
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("flag on: a comment typed on a line that a bar had hidden stays when the open file is written", async ({
  page,
}) => {
  const server = await openWritten(page, true)
  await bar(page, 38).click()
  await page.locator('[data-column-number="170"]').click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  await server.write("severity: raw.level,")
  await expect(line(page, "severity: raw.level,")).toBeVisible()
  await expect(draft(page)).toBeVisible()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("comment")
  await expect(draft(page)).toHaveValue("Half a comment")
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("flag off: a half-typed comment keeps the keyboard when the open file itself is written", async ({ page }) => {
  const server = await openWritten(page, false)
  await page.locator('[data-column-number="152"]').last().click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  await server.write("severity: raw.level,")
  await expect(line(page, "severity: raw.level,").first()).toBeVisible()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("comment")
  await expect(draft(page)).toHaveValue("Half a comment")
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("flag on: a comment beside a long fold stays where it is when the open file is written", async ({ page }) => {
  const server = await openWritten(page, true)
  await bar(page, 141).click()
  await toTop(page)
  await page.locator('[data-column-number="125"]').click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  const before = await draft(page).boundingBox()
  await server.write("severity: raw.level,")
  // A bar opened by hand is as far open as it was.
  await expect(bar(page, 101)).toBeVisible()
  await expect(folds(page)).toHaveCount(2)
  await expect(draft(page)).toBeFocused()
  expect((await draft(page).boundingBox())?.y).toBeCloseTo(before!.y, 0)
  await page.keyboard.type("comment")
  await expect(draft(page)).toHaveValue("Half a comment")
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("flag on: a comment that a write moved just above the view is followed", async ({ page }) => {
  const server = await openWritten(page, true, { tail: 200 })
  // Two steps open, of which the comment needs one: the other step closes above it.
  for (const lines of [141, 101]) {
    await toTop(page)
    await bar(page, lines).click()
  }
  await expect(bar(page, 61)).toBeVisible()
  await slot(page, "diff-scroll").evaluate((node) => node.scrollTo(0, 700))
  await page.locator('[data-column-number="125"]').click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  // Close to the top edge, where a few pixels too far would hide it.
  await toEdge(page)
  const before = await draft(page).boundingBox()
  await server.write("severity: raw.level,")
  await expect(bar(page, 101)).toBeAttached()
  await expect(draft(page)).toBeFocused()
  await expect.poll(async () => Math.round((await draft(page).boundingBox())!.y)).toBe(Math.round(before!.y))
  await page.keyboard.type("comment")
  await expect(draft(page)).toHaveValue("Half a comment")
})

test("flag on: the reader stays where the person scrolls it right after a write", async ({ page }) => {
  const server = await openWritten(page, true, { tail: 200 })
  await bar(page, 141).click()
  await slot(page, "diff-scroll").evaluate((node) => node.scrollTo(0, 400))
  await page.locator('[data-column-number="135"]').click()
  await expect(draft(page)).toBeFocused()
  await toEdge(page)
  // The wheel turns in the moment in which the editor has the keyboard back.
  const place = slot(page, "diff-scroll").evaluate(
    (reader) =>
      new Promise<{ scrolled: number; after: number }>((done) => {
        const wait = (frames: number, then: () => void) =>
          requestAnimationFrame(() => (frames ? wait(frames - 1, then) : then()))
        const back = (event: Event) => {
          if (!(event.target instanceof HTMLTextAreaElement)) return
          document.removeEventListener("focusin", back)
          wait(3, () => {
            reader.dispatchEvent(new WheelEvent("wheel", { deltaY: 60, bubbles: true }))
            reader.scrollBy(0, 60)
            const scrolled = reader.scrollTop
            wait(40, () => done({ scrolled, after: reader.scrollTop }))
          })
        }
        document.addEventListener("focusin", back)
      }),
  )
  await server.write("severity: raw.level,")
  const { scrolled, after } = await place
  expect(after).toBe(scrolled)
})

test("flag off: a write that folds a comment's line away does not move the reader", async ({ page }) => {
  const server = await openWritten(page, false, { tail: 300 })
  const place = () =>
    slot(page, "diff-scroll").evaluate((node) => ({ top: node.scrollTop, end: node.scrollHeight - node.clientHeight }))
  await page.locator("[data-expand-button]").first().click()
  await page.locator('[data-column-number="130"]').last().click()
  await expect(draft(page)).toBeFocused()
  // Scrolled down, so that a move back up to the closed fold would show.
  await toEdge(page)
  const before = await place()
  expect(before.top).toBeGreaterThan(100)
  await server.write("severity: raw.level,")
  await expect(draft(page)).toBeHidden()
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const wait = (frames: number) => (frames ? requestAnimationFrame(() => wait(frames - 1)) : done())
        wait(60)
      }),
  )
  // Without the fold's lines the file can end above the old place.
  const after = await place()
  expect(after.top).toBeCloseTo(Math.min(before.top, after.end), 0)
})

test("flag on: a comment that a write moved far out of view is brought back", async ({ page }) => {
  // A third change of 200 lines far below, so that the reader does not get short when the folds above close.
  const server = await openWritten(page, true, {
    tail: 500,
    change: (patch) =>
      patch
        .replace(/@@ -1,(\d+) \+1,(\d+) @@/, (_, old, next) => `@@ -1,${old} +1,${Number(next) + 200} @@`)
        .replace(" // line 400\n", (line) => line + Array.from({ length: 200 }, (_, i) => `+// new ${i}\n`).join("")),
  })
  // The fold at the top opens whole: 141 lines above the comment that will be gone.
  for (const lines of [141, 101, 61, 21]) {
    await toTop(page)
    await bar(page, lines).click()
  }
  const reader = slot(page, "diff-scroll")
  const target = page.locator('[data-column-number="395"]')
  await expect(async () => {
    const more = page.locator("[data-column-number]").last()
    await more.scrollIntoViewIfNeeded()
    const fold = folds(page).filter({ hasText: /^20\d unmodified/ })
    if (await fold.count()) await fold.click({ timeout: 1000 })
    await expect(target).toBeVisible({ timeout: 500 })
  }).toPass()
  await target.click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  await reader.evaluate((node) => node.scrollBy(0, 100))
  await server.write("severity: raw.level,")
  await expect(draft(page)).toBeFocused()
  await expect(draft(page)).toBeInViewport()
  await page.keyboard.type("comment")
  await expect(draft(page)).toHaveValue("Half a comment")
  await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
})

test("a change to the open file itself is drawn, with its comments", async ({ page }) => {
  const server = await openWritten(page, true)
  await expect(page.locator('[data-comment-id="cmt_line_145"]')).toBeVisible()
  await server.write("severity: raw.level,")
  await expect(line(page, "severity: raw.level,")).toBeVisible()
  await expect(page.locator('[data-comment-id="cmt_line_145"]')).toBeVisible()

  // It is drawn anew while a comment is typed: the keyboard comes back to the comment.
  await page.locator('[data-column-number="152"]').click()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("Half a ")
  await server.write("severity: raw.rank,")
  await expect(line(page, "severity: raw.rank,")).toBeVisible()
  await expect(draft(page)).toBeFocused()
  await page.keyboard.type("comment")
  await expect(draft(page)).toHaveValue("Half a comment")
})

test("flag on: a comment's chip shows the comment when the list on show does not hold its file", async ({ page }) => {
  await open(page, true)
  await slot(page, "back").click()
  await slot(page, "file-row").filter({ hasText: "config.ts" }).click()
  await page.getByRole("button", { name: "Open the diff of config.ts" }).click()
  await expect(slot(page, "file-name").last()).toHaveText("config.ts")
  const add = page.locator("#review-panel").getByRole("button", { name: "Comment", exact: true })
  await expect(async () => {
    await page.locator("#review-panel [data-line]").first().hover()
    await page.locator("#review-panel [data-line]").nth(1).hover()
    await add.click({ timeout: 1_000 })
  }).toPass()
  await page.locator('[data-slot="line-comment-v2-textarea"]').fill("Name the unit.")
  await page.locator('[data-slot="line-comment-v2-footer-actions"]').getByRole("button", { name: "Comment" }).click()
  await slot(page, "back").click()
  await page.locator(".session-review-v2-mode").click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await expect(slot(page, "file-row")).toHaveCount(1)

  await page.getByRole("button", { name: "Go to comment in config.ts" }).click()
  await expect(slot(page, "file-name").last()).toHaveText("config.ts")
  await expect(page.locator('[data-slot="line-comment-v2-text"]', { hasText: "Name the unit." })).toBeInViewport()
})

test("flag on: changes that could not be read are not called none, and can be read again", async ({ page }) => {
  const git = { fails: true }
  await page.setViewportSize({ width: 1520, height: 900 })
  const setup = scenario({})
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.route(/\/vcs\/diff(?:\?|$)/, (route) =>
    git.fails ? route.fulfill({ status: 500, json: { message: "git is missing" } }) : route.fallback(),
  )
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator('[data-vxs-tool="changes"]').click()
  const list = slot(page, "list")
  await expect(list.getByText("Vector could not read the changes")).toBeVisible({ timeout: 30_000 })
  await expect(list.getByText("No file changes yet")).toHaveCount(0)
  await expect(list.getByText("0 files changed")).toHaveCount(0)
  git.fails = false
  await list.getByRole("button", { name: "Try again" }).click()
  await expect(slot(page, "file-row")).toHaveCount(6)
  await expect(slot(page, "file-row").first()).toBeFocused()
})
