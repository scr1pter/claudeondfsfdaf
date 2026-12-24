// Keys in the code editor and in a file's Find, in the new design and in the old one. The code editor (Monaco) types
// through an edit context: its field is a plain element with role="textbox", which the chat's "type anywhere" and the
// plain-key shortcuts once took for no field at all, so what was typed went to the message box.
// Run: bunx playwright test e2e/signature/editor-keys.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/header"
import { installScenario } from "../tools/signature-scenarios/base"
import { openEditor, withReadme } from "./editor"
import { seedSignature } from "./flag"

async function open(page: Page, signature: boolean) {
  const setup = withReadme(scenario())
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const answer = (pattern: RegExp, body: unknown) =>
    page.route(pattern, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body),
      }),
    )
  await answer(/\/lsp\//, [])
  await answer(/\/find\/file/, ["README.md"])
  // Someone who put a command on a plain letter still types that letter in a file.
  await seedSignature(page, {
    on: signature,
    storage: setup.storage,
    settings: { keybinds: { "sidebar.toggle": "j" } },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

// Today's bar and the new design's have names of their own.
const chatSearch = (page: Page) =>
  page.getByPlaceholder("Search chat").or(page.getByRole("search", { name: "Find in chat" }).getByRole("searchbox"))

for (const signature of [true, false]) {
  const look = `flag ${signature ? "on" : "off"}`

  test(`${look}: letters typed in the code editor stay in the file`, async ({ page }) => {
    await open(page, signature)
    const editor = await openEditor(page)
    await editor.locator(".view-line", { hasText: "Hello" }).click()
    await expect(editor.locator(".native-edit-context")).toBeFocused()
    await page.keyboard.press("End")
    await page.keyboard.type(" abjc")
    await expect(editor.locator(".view-line").first()).toHaveText(/^#\sHello\sabjc$/)
    for (const box of await page.locator('[data-component="prompt-input"]').all()) await expect(box).toHaveText("")
  })

  test(`${look}: Find does not open in a file under an open dialog`, async ({ page }) => {
    await open(page, signature)
    await page.keyboard.press("Control+k")
    const palette = page.getByRole("dialog")
    await expect(palette).toBeVisible()
    await page.keyboard.type("README")
    await palette.getByText("README.md").first().click()
    await expect(palette).toHaveCount(0)
    const find = page.locator('[data-component="file-search"]')
    // The file listens once it has loaded.
    await expect(async () => {
      await page.keyboard.press("Control+f")
      await expect(find).toBeVisible({ timeout: 500 })
    }).toPass({ timeout: 10_000 })
    // One press opens one search: the file's, not the chat's beside it.
    await expect(chatSearch(page)).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(find).toHaveCount(0)
    await page.keyboard.press("Control+k")
    await expect(palette).toBeVisible()
    await page.keyboard.press("Control+f")
    // Long enough for a Find that was asked for to have opened.
    await page.waitForTimeout(500)
    await expect(find).toHaveCount(0)
    // With the focus on the dialog and not in its field, a file viewer's own shortcut listens too.
    await palette.evaluate((element: HTMLElement) => {
      element.tabIndex = -1
      element.focus()
    })
    await expect(palette).toBeFocused()
    await page.keyboard.press("Control+f")
    await page.waitForTimeout(500)
    await expect(find).toHaveCount(0)
    await expect(chatSearch(page)).toHaveCount(0)
    await expect(palette).toBeVisible()
  })

  test(`${look}: the chat's search opens in a chat, and not behind a dialog`, async ({ page }) => {
    await open(page, signature)
    await page.keyboard.press("Control+k")
    await expect(page.getByRole("dialog")).toBeVisible()
    await page.keyboard.press("Control+f")
    await page.waitForTimeout(500)
    await expect(chatSearch(page)).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await page.keyboard.press("Control+f")
    await expect(chatSearch(page)).toBeFocused()
  })
}

test("flag off: the Help menu covers nothing, so the chat's search still opens beside it", async ({ page }) => {
  await open(page, false)
  await page.getByRole("button", { name: /help/i }).first().click()
  await expect(page.getByRole("dialog", { name: "Vector help" })).toBeVisible()
  await page.keyboard.press("Control+f")
  await expect(chatSearch(page)).toBeFocused()
})

test("flag on: neither search opens behind Edit repository, a dialog of the sidebar's own", async ({ page }) => {
  await open(page, true)
  const row = page.locator('[data-vxs-part="tree-project"]').first()
  await row.locator('[data-component="vxs-tree-project"]').focus()
  await row.locator("[aria-haspopup]").focus()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Edit repository…" }).click()
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  await expect(dialog.getByLabel("Name")).toBeVisible()
  await page.keyboard.press("Control+f")
  await page.waitForTimeout(500)
  await expect(chatSearch(page)).toHaveCount(0)
  await expect(page.locator('[data-component="file-search"]')).toHaveCount(0)
})
