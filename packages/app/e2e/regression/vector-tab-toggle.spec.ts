import { expect, test, type Locator, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/VectorTabToggle"
const sessionID = "ses_vector_tab_toggle"

// Settings has no Editor page, so the editor is where Vector Tab is switched on and off: in its status bar in the old
// design, in its header in the new one.

/** Opens the editor of a session of someone who has turned Vector Tab off. */
async function openEditor(page: Page) {
  await mockVectorServer(page, {
    directory,
    project: { id: "project-vector-tab", worktree: directory, vcs: "git", name: "Vector Tab" },
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          models: { tab: { id: "tab", name: "Tab", limit: { context: 200_000 } } },
        },
      ],
      connected: ["anthropic"],
      default: { providerID: "anthropic", modelID: "tab" },
    },
    sessions: [
      {
        id: sessionID,
        title: "Vector Tab toggle",
        directory,
        projectID: "project-vector-tab",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    fileList: (path) =>
      path
        ? []
        : [{ name: "README.md", path: "README.md", absolute: `${directory}/README.md`, type: "file", ignored: false }],
    fileContent: (path) => ({ type: "text", content: path === "README.md" ? "# Vector Tab\n" : "" }),
  })
  await page.route("**/lsp/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "[]",
    }),
  )
  await page.addInitScript((projectDirectory) => {
    if (sessionStorage.getItem("seeded")) return
    sessionStorage.setItem("seeded", "1")
    localStorage.setItem(
      "settings.v3",
      JSON.stringify({ general: { newLayoutDesigns: true }, editor: { aiAutocomplete: false } }),
    )
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, directory)

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, "Vector Tab toggle")
  await page.locator("[data-vector-mode-switch]").getByRole("button", { name: "editor" }).click()
}

/** Opens README.md from the files `editor` lists as `row`. */
async function openReadme(editor: Locator, row: Locator) {
  await row.click()
  await expect(editor.locator(".monaco-editor")).toBeVisible()
}

const saved = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("settings.v3") ?? "{}").editor?.aiAutocomplete as boolean | undefined,
  )

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("Vector Tab keeps a saved off and switches from the editor's status bar", async ({ page }) => {
    const editor = page.locator("[data-vector-codespace]")
    const readme = editor.getByRole("button", { name: /README\.md/ }).first()
    const toggle = editor.getByRole("button", { name: "Vector Tab", exact: true })
    await openEditor(page)
    await openReadme(editor, readme)
    // A saved off is honoured: suggestions spend the selected model's tokens.
    await expect(toggle).toHaveText("Vector Tab off")
    await expect(toggle).toHaveAttribute("aria-pressed", "false")

    await toggle.click()
    await expect(toggle).toHaveText("Vector Tab on")
    await expect(toggle).toHaveAttribute("aria-pressed", "true")
    await expect.poll(() => saved(page)).toBe(true)

    await toggle.focus()
    await page.keyboard.press("Enter")
    await expect(toggle).toHaveText("Vector Tab off")
    await expect.poll(() => saved(page)).toBe(false)

    // The editor comes back on its own after a reload; the file is opened again.
    await page.reload()
    await openReadme(editor, readme)
    await expect(toggle).toHaveText("Vector Tab off")
    await expect(toggle).toHaveAttribute("aria-pressed", "false")
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("Vector Tab keeps a saved off and switches from the editor's header", async ({ page }) => {
    const editor = page.locator("[data-vxs-code-editor]")
    const readme = editor.getByRole("treeitem", { name: /README\.md/ })
    const toggle = page.getByRole("switch", { name: "Vector Tab", exact: true })
    await openEditor(page)
    await openReadme(editor, readme)
    // A saved off is honoured: suggestions spend the selected model's tokens.
    await expect(toggle).toHaveAttribute("aria-checked", "false")
    await expect(toggle).toHaveAttribute("title", /^Turn on Vector Tab/)

    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-checked", "true")
    await expect(toggle).toHaveAttribute("title", /^Turn off Vector Tab/)
    await expect.poll(() => saved(page)).toBe(true)

    await toggle.focus()
    await page.keyboard.press("Enter")
    await expect(toggle).toHaveAttribute("aria-checked", "false")
    await expect.poll(() => saved(page)).toBe(false)

    // The editor comes back on its own after a reload; the file is opened again.
    await page.reload()
    await openReadme(editor, readme)
    await expect(toggle).toHaveAttribute("aria-checked", "false")
    await expect(toggle).toHaveAttribute("title", /^Turn on Vector Tab/)
  })
})
