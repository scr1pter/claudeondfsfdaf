// The code editor in a scenario: one file it can open, and the way into it. Its message box shows only beside a file.
import { expect, type Page } from "@playwright/test"
import type { Scenario } from "../tools/signature-scenarios/base"

/** The scenario with one readable file, README.md. */
export function withReadme<T extends Scenario>(setup: T): T {
  const file = {
    name: "README.md",
    path: "README.md",
    absolute: `${setup.directory}/README.md`,
    type: "file",
    ignored: false,
  }
  return {
    ...setup,
    mock: {
      ...setup.mock,
      fileList: (path: string) => (path ? [] : [file]),
      fileContent: () => ({ type: "text", content: "# Hello\n" }),
    },
  }
}

/**
 * Opens the editor with README.md in it, and returns it, in either design: from the message box, or from the
 * sidebar's switch where the chat has no box, as in a helper's session.
 */
export async function openEditor(page: Page, from: "box" | "sidebar" = "box") {
  // No language server here: its lists are empty.
  await page.route(/\/lsp\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "[]",
    }),
  )
  if (from === "sidebar") {
    await page.getByRole("group", { name: "Agent or Editor" }).getByRole("button", { name: "Editor" }).click()
  }
  if (from === "box") {
    await page.locator('[data-component="prompt-input"]').first().click()
    await page.keyboard.type("/codespace")
    await expect(page.getByText("/codespace", { exact: true }).last()).toBeVisible()
    await page.keyboard.press("Enter")
  }
  const editor = page.locator("[data-vxs-code-editor], [data-vector-codespace]")
  const file = { name: /README\.md/ }
  await editor.getByRole("treeitem", file).or(editor.getByRole("button", file)).first().click()
  await expect(editor.locator(".view-line", { hasText: "Hello" })).toBeVisible()
  return editor
}

/** The message box beside the code: the session's own conversation, not a second one (new design). */
export const editorBox = (page: Page) =>
  page.locator('[data-vector-session-conversation] [data-component="prompt-input"]')
