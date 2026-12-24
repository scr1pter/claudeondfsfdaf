import { expect, test, type Locator, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/EditorProviderRegression"
const sessionID = "ses_editor_provider_regression"

/** Opens the session and turns the sidebar's switch to the Editor. `files` is what the engine has on disk. */
async function openEditor(page: Page) {
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message))

  // The disk: what the editor saves is what it reads back.
  const files = new Map([["README.md", "# Vector Editor\n"]])
  await mockVectorServer(page, {
    directory,
    project: { id: "project-editor-provider", worktree: directory, vcs: "git", name: "Editor Provider" },
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          models: {
            "editor-model": {
              id: "editor-model",
              name: "Editor Model",
              limit: { context: 200_000 },
            },
          },
        },
      ],
      connected: ["anthropic"],
      default: { providerID: "anthropic", modelID: "editor-model" },
    },
    sessions: [
      {
        id: sessionID,
        title: "Editor provider regression",
        directory,
        projectID: "project-editor-provider",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    fileList: (path) =>
      path
        ? []
        : [
            {
              name: "README.md",
              path: "README.md",
              absolute: `${directory}/README.md`,
              type: "file",
              ignored: false,
            },
          ],
    fileContent: (path) => ({ type: "text", content: files.get(path) ?? "" }),
  })
  await page.route(/\/file\/write(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const saved: { path: string; content: string } = route.request().postDataJSON()
    files.set(saved.path, saved.content)
    await route.fulfill({ json: true, headers: { "access-control-allow-origin": "*" } })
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
  await expectSessionTitle(page, "Editor provider regression")
  await page.locator("[data-vector-mode-switch]").getByRole("button", { name: "editor" }).click()
  return { errors, files }
}

/** Opens README.md from the files `editor` lists as `row`. */
async function openReadme(editor: Locator, row: Locator) {
  await expect(row).toBeVisible()
  await row.click()
  await expect(editor.locator(".monaco-editor")).toBeVisible()
}

/** Asks for an inline edit of the open file, which the helper answers with `answer`, once `ready` when it is given. */
async function askInline(
  page: Page,
  editor: Locator,
  answer: { info?: unknown; parts: unknown[] },
  ready?: Promise<void>,
) {
  // Inline edits use a hidden text helper. It must not be able to edit files with apply_patch/bash or strand a
  // permission/question request in a conversation the user cannot open.
  const helper: { created?: Record<string, unknown>; prompted?: Record<string, unknown> } = {}
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    helper.created = route.request().postDataJSON()
    await route.fulfill({ json: { id: "ses_inline_helper", ...helper.created } })
  })
  await page.route(/\/session\/ses_inline_helper\/message(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    helper.prompted = route.request().postDataJSON()
    await ready
    // Nobody waits for an answer to a stopped edit.
    await route.fulfill({ json: answer }).catch(() => undefined)
  })
  await editor.locator(".monaco-editor").click()
  // Monaco chooses its modifier from the browser user agent (the Desktop Chrome fixture emulates Windows).
  const modifier = await page.evaluate(() => (/Macintosh/.test(navigator.userAgent) ? "Meta" : "Control"))
  await page.keyboard.press(`${modifier}+k`)
  const instruction = editor.getByPlaceholder(/Describe how to change/)
  await expect(instruction).toBeVisible()
  await instruction.fill("Update the heading")
  await instruction.press("Enter")
  await expect.poll(() => helper.prompted).toBeDefined()
  expect(helper.created).toMatchObject({ internal: "codespace.edit", parentID: sessionID })
  expect(helper.prompted?.tools).toEqual({ "*": false })
}

/** Escape while an inline edit runs: the edit stops, and the field keeps its words and the keyboard. */
async function stopInline(page: Page, editor: Locator, files: Map<string, string>) {
  const stopped: string[] = []
  await page.route(/\/session\/ses_inline_helper\/abort(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    stopped.push(route.request().url())
    await route.fulfill({ json: true })
  })
  const answer = Promise.withResolvers<void>()
  await askInline(page, editor, { parts: [{ type: "text", text: "# Too late\n" }] }, answer.promise)
  const field = editor.getByPlaceholder(/Describe how to change/)
  await expect(editor.getByRole("button", { name: "Editing…" })).toBeDisabled()
  await expect(field).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(editor.getByRole("button", { name: /^Edit( ↵)?$/ })).toBeEnabled()
  expect(stopped).toHaveLength(1)
  await expect(field).toBeFocused()
  await expect(field).toHaveValue("Update the heading")
  answer.resolve()
  await page.keyboard.type(" again")
  await expect(field).toHaveValue("Update the heading again")
  // With no edit running, Escape closes the box and leaves the editor open.
  await page.keyboard.press("Escape")
  await expect(field).toHaveCount(0)
  await expect(editor.locator(".monaco-editor .view-lines")).toContainText("Vector Editor")
  expect(files.get("README.md")).toBe("# Vector Editor\n")
}

/** Asks for an inline edit of the open file, and waits until it is saved. */
async function editInline(page: Page, editor: Locator, files: Map<string, string>) {
  await askInline(page, editor, { parts: [{ type: "text", text: "# Updated Vector Editor\n" }] })
  await expect(editor.locator(".monaco-editor .view-lines")).toContainText("Updated Vector Editor")
  await expect.poll(() => files.get("README.md")).toBe("# Updated Vector Editor\n")
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("Editor opens a project file beside the active Vector Agent", async ({ page }) => {
    const { errors, files } = await openEditor(page)
    const editor = page.locator("[data-vector-codespace]")
    await expect(editor).toBeVisible()
    await expect(editor.getByRole("button", { name: "Editor", exact: true })).toHaveAttribute("aria-pressed", "true")
    await openReadme(editor, editor.getByRole("button", { name: /README\.md/ }).first())
    await expect(editor.getByText("Vector Agent", { exact: true })).toBeVisible()
    const agentComposer = editor.locator(".vector-editor-agent-composer")
    await expect(agentComposer).toBeVisible()
    const inheritedControls = agentComposer.locator(
      '[data-component="prompt-agent-control"], [data-component="prompt-model-control"], [data-action="prompt-mode"], [data-component="prompt-variant-control"], [data-action="prompt-execution-mode"]',
    )
    expect(await inheritedControls.count()).toBeGreaterThan(0)
    for (const control of await inheritedControls.all()) await expect(control).toBeHidden()
    await editInline(page, editor, files)
    expect(errors).toEqual([])
  })

  test("Escape stops a running inline edit and keeps its words", async ({ page }) => {
    const { files } = await openEditor(page)
    const editor = page.locator("[data-vector-codespace]")
    await openReadme(editor, editor.getByRole("button", { name: /README\.md/ }).first())
    await stopInline(page, editor, files)
  })
})

// The new Editor has no second composer: the session's own conversation stays beside the file, message box and all.
test.describe("the new design", () => {
  test.use({ design: "new" })

  test("Editor opens a repository file beside the session's own conversation", async ({ page }) => {
    const { errors, files } = await openEditor(page)
    const editor = page.locator("[data-vxs-code-editor]")
    await expect(editor).toBeVisible()
    await expect(
      page.locator("[data-vector-mode-switch]").getByRole("button", { name: "Editor", exact: true }),
    ).toHaveAttribute("aria-pressed", "true")
    await openReadme(editor, editor.getByRole("treeitem", { name: /README\.md/ }))
    await expect(editor.getByRole("tab", { name: "README.md", exact: true })).toHaveAttribute("aria-selected", "true")

    await expect(page.getByRole("button", { name: "Hide Vector Agent", exact: true })).toBeVisible()
    const conversation = page.locator("[data-vector-session-conversation]")
    await expect(conversation.getByRole("textbox", { name: "Message Vector", exact: true })).toBeVisible()
    const code = (await editor.getByRole("region", { name: "Code editor", exact: true }).boundingBox())!
    const beside = (await conversation.boundingBox())!
    expect(beside.x).toBeGreaterThanOrEqual(code.x + code.width - 1)
    expect(beside.width).toBeGreaterThan(0)
    // One message box, and one of each of its chips, in the whole window.
    for (const control of [
      page.getByRole("textbox", { name: "Message Vector", exact: true }),
      page.getByRole("button", { name: "Model: Editor Model", exact: true }),
      page.getByRole("button", { name: "Mode: Manual", exact: true }),
    ])
      await expect(control).toHaveCount(1)
    await editInline(page, editor, files)
    expect(errors).toEqual([])
  })
  test("Escape stops a running inline edit and keeps its words", async ({ page }) => {
    const { files } = await openEditor(page)
    const editor = page.locator("[data-vxs-code-editor]")
    await openReadme(editor, editor.getByRole("treeitem", { name: /README\.md/ }))
    await stopInline(page, editor, files)
  })

  test("an inline edit writes the model's answer, not its thinking", async ({ page }) => {
    const { files } = await openEditor(page)
    const editor = page.locator("[data-vxs-code-editor]")
    await openReadme(editor, editor.getByRole("treeitem", { name: /README\.md/ }))
    await askInline(page, editor, {
      info: { finish: "stop" },
      parts: [
        { type: "reasoning", text: "The user wants a new heading." },
        { type: "text", text: "# Updated Vector Editor\n" },
      ],
    })
    await expect.poll(() => files.get("README.md")).not.toBe("# Vector Editor\n")
    expect(files.get("README.md")).toBe("# Updated Vector Editor\n")
  })

  for (const [name, info, reason] of [
    ["cut off", { finish: "length" }, "The model's answer was cut off. Nothing was replaced."],
    [
      "broken off by the provider",
      { finish: "stop", error: { name: "APIError", data: { message: "Overloaded" } } },
      "Overloaded",
    ],
  ] as const)
    test(`an inline edit whose answer was ${name} changes nothing and says so`, async ({ page }) => {
      const { files } = await openEditor(page)
      const editor = page.locator("[data-vxs-code-editor]")
      await openReadme(editor, editor.getByRole("treeitem", { name: /README\.md/ }))
      await askInline(page, editor, { info, parts: [{ type: "text", text: "# Upd" }] })
      await expect(page.getByText(reason, { exact: true })).toBeVisible()
      await expect(editor.locator(".monaco-editor .view-lines")).toContainText("Vector Editor")
      expect(files.get("README.md")).toBe("# Vector Editor\n")
    })
})
