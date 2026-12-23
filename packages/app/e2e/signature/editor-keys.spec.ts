// Keys in the code editor and in a file's Find, in the new design and in the old one. The code editor (Monaco) types
// through an edit context: its field is a plain element with role="textbox", which the chat's "type anywhere" and the
// plain-key shortcuts once took for no field at all, so what was typed went to the message box.
// Run: bunx playwright test e2e/signature/editor-keys.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/header"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

async function open(page: Page, signature: boolean) {
  const base = scenario()
  const file = {
    name: "README.md",
    path: "README.md",
    absolute: `${base.directory}/README.md`,
    type: "file",
    ignored: false,
  }
  const setup = {
    ...base,
    mock: {
      ...base.mock,
      fileList: (path: string) => (path ? [] : [file]),
      fileContent: () => ({ type: "text", content: "# Hello\n" }),
    },
  }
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

const chatSearch = (page: Page) => page.getByPlaceholder("Search chat")

for (const signature of [true, false]) {
  const look = `flag ${signature ? "on" : "off"}`

  test(`${look}: letters typed in the code editor stay in the file`, async ({ page }) => {
    await open(page, signature)
    await page.locator('[data-component="prompt-input"]').click()
    await page.keyboard.type("/codespace")
    await expect(page.getByText("/codespace", { exact: true }).last()).toBeVisible()
    await page.keyboard.press("Enter")
    const editor = page.locator(signature ? "[data-vxs-code-editor]" : "[data-vector-codespace]")
    await editor
      .getByRole(signature ? "treeitem" : "button", { name: /README\.md/ })
      .first()
      .click()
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
