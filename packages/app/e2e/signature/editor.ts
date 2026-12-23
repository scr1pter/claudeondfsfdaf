// The code editor in a scenario: one file it can open, and the way into it. Its message box shows only beside a file.
import { expect, type Page } from "@playwright/test"
import type { Scenario } from "../tools/signature-scenarios/base"

/** The scenario with one readable file, README.md. */
export function withReadme<T extends Scenario>(setup: T): T {
  const file = { name: "README.md", path: "README.md", absolute: `${setup.directory}/README.md`, type: "file", ignored: false }
  return {
    ...setup,
    mock: {
      ...setup.mock,
      fileList: (path: string) => (path ? [] : [file]),
      fileContent: () => ({ type: "text", content: "# Hello\n" }),
    },
  }
}

/** Opens the editor from the message box with README.md in it, and returns it. */
export async function openEditor(page: Page) {
  // No language server here: its lists are empty.
  await page.route(/\/lsp\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "[]",
    }),
  )
  await page.locator('[data-component="prompt-input"]').first().click()
  await page.keyboard.type("/codespace")
  await expect(page.getByText("/codespace", { exact: true }).last()).toBeVisible()
  await page.keyboard.press("Enter")
  const editor = page.locator("[data-vector-codespace]")
  await editor
    .getByRole("button", { name: /README\.md/ })
    .first()
    .click()
  await expect(editor.locator(".view-line", { hasText: "Hello" })).toBeVisible()
  return editor
}
