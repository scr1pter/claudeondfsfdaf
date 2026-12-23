// Today's code editor, with the switch off, loses no text: one test per fault it had. The saving itself
// (pages/session/file-saver.ts) is shared with the Signature editor, whose tests are in session-tools.spec.ts.
// Run: bunx playwright test e2e/signature/editor-saving.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/session-tools"
import { seedSignature } from "./flag"

const editor = (page: Page) => page.locator("[data-vector-codespace]")
const text = (page: Page) => editor(page).locator(".monaco-editor .view-lines").first()

/** Opens README.md in today's editor, its text replaced by `content`. */
async function open(page: Page, content = "hello") {
  const setup = scenario({ status: "idle" })
  const events: unknown[] = []
  const before = setup.mock.events
  setup.mock.events = () => [...(before?.() ?? []), ...events.splice(0)]
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: false, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const outside = async (path: string, next: string) => {
    await page.evaluate(
      (body) => fetch("http://127.0.0.1:4096/file/write", { method: "POST", body: JSON.stringify(body) }),
      { path, content: next },
    )
    events.push({
      directory: setup.directory,
      payload: { type: "file.watcher.updated", properties: { file: path, event: "change" } },
    })
  }
  await outside("README.md", content)
  await page.locator('button:has-text("Editor")').first().click()
  await show(page, "README.md")
  await expect(text(page)).toHaveText(content)
  // Everything the editor writes from here on.
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() !== "POST" || !/\/file\/write(\?|$)/.test(request.url())) return
    const body = request.postDataJSON()
    sent.push(`${body.path}: ${body.content}`)
  })
  return { sent, outside }
}

const show = (page: Page, name: string) => editor(page).getByText(name, { exact: true }).first().click()

async function caretAtEnd(page: Page) {
  await text(page).locator(".view-line").first().click()
  await page.keyboard.press("End")
}

test("flag off: keys pressed in the code stay in the code", async ({ page }) => {
  await open(page)
  // Each click alone, and no key before the letters: only the first key after the code got the focus went astray.
  await text(page).locator(".view-line").first().click()
  await page.keyboard.type("you")
  await expect(text(page)).toContainText("you")
  await expect(page.getByRole("textbox").filter({ hasText: "you" })).toHaveCount(0)
})

test("flag off: moving the caret writes nothing over another program's change", async ({ page }) => {
  const { sent, outside } = await open(page)
  await caretAtEnd(page)
  await page.waitForTimeout(1000)
  sent.length = 0
  await outside("README.md", "agent")
  await page.waitForTimeout(1500)
  await page.keyboard.press("ArrowLeft")
  await page.waitForTimeout(1200)
  expect(sent).toEqual(["README.md: agent"])
  await expect(text(page)).toHaveText("agent")
})

test("flag off: an edit made just before the editor closes is saved", async ({ page }) => {
  const { sent } = await open(page)
  await caretAtEnd(page)
  // Closed from inside the page: a click of the test's own could come after the save's delay.
  const back = await editor(page).getByText("Agent", { exact: true }).first().elementHandle()
  await page.keyboard.type("!")
  await back!.evaluate((node) => (node as HTMLElement).click())
  await expect(editor(page)).toHaveCount(0)
  await expect.poll(() => sent.at(-1)).toBe("README.md: hello!")
})

test("flag off: an edit is saved when another file is typed in right after", async ({ page }) => {
  const { sent, outside } = await open(page)
  await outside("package.json", "{}")
  await show(page, "package.json")
  await expect(text(page)).toHaveText("{}")
  await show(page, "README.md")
  await expect(text(page)).toHaveText("hello")
  await caretAtEnd(page)
  await page.keyboard.type("!")
  await show(page, "package.json")
  await expect(text(page)).toHaveText("{}")
  await caretAtEnd(page)
  await page.keyboard.type("?")
  await expect.poll(() => sent).toEqual(expect.arrayContaining(["README.md: hello!", "package.json: {}?"]))
})

test("flag off: the editor's own saves are not called someone else's change", async ({ page }) => {
  const { sent } = await open(page)
  await caretAtEnd(page)
  // Any time the notice shows counts, also one that has gone again by the end.
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.body.textContent?.includes("Workspace file changed")) document.body.dataset.noticed = "true"
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  await page.keyboard.type(" and on", { delay: 400 })
  await expect.poll(() => sent.at(-1)).toBe("README.md: hello and on")
  await page.waitForTimeout(1500)
  await expect(page.locator("body")).not.toHaveAttribute("data-noticed")
  await expect(text(page)).toHaveText("hello and on")
})

for (const on of [false, true]) {
  test(`flag ${on ? "on" : "off"}: a file that is not text cannot be typed in, and says so`, async ({ page }) => {
    const setup = scenario({ status: "idle" })
    await page.setViewportSize({ width: 1520, height: 900 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await page.route(/\/file\/content\?.*README\.md/, (route) =>
      route.fulfill({
        json: { type: "binary", content: "aGVsbG8=", encoding: "base64" },
        headers: { "access-control-allow-origin": "*" },
      }),
    )
    await seedSignature(page, { on, storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await page
      .locator(on ? '[data-vxs-part="sidebar-chrome"] button[aria-label="Editor"]' : 'button:has-text("Editor")')
      .first()
      .click()
    const area = page.locator(on ? "[data-vxs-code-editor]" : "[data-vector-codespace]")
    await area
      .getByRole(on ? "treeitem" : "button", { name: /README\.md/ })
      .first()
      .click()
    const lines = area.locator(".monaco-editor .view-lines").first()
    await expect(lines).toHaveText("aGVsbG8=")
    await lines.locator(".view-line").first().click()
    await page.keyboard.type("x")
    await expect(page.getByRole("paragraph").filter({ hasText: "Cannot edit in read-only editor" })).toBeVisible()
    await expect(lines).toHaveText("aGVsbG8=")
  })
}
