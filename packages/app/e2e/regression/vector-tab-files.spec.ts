import { expect, test, type Page } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/VectorTabFiles"
const sessionID = "ses_vector_tab_files"
const files: Record<string, string> = {
  ".env": "VALUE=held-env\n",
  "server.key": "held-key\n",
  "notes.txt": "plain notes\n",
}

/** Opens the session's editor with Vector Tab on. Every text a suggestion is asked with goes into the answer. */
async function openEditor(page: Page) {
  const asked: string[] = []
  const disk = { ...files }
  await mockVectorServer(page, {
    directory,
    project: { id: "project-vector-tab-files", worktree: directory, vcs: "git", name: "Vector Tab files" },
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
        title: "Vector Tab files",
        directory,
        projectID: "project-vector-tab-files",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    fileList: (path) =>
      path
        ? []
        : Object.keys(files).map((name) => ({
            name,
            path: name,
            absolute: `${directory}/${name}`,
            type: "file",
            ignored: false,
          })),
    fileContent: (path) => ({ type: "text", content: disk[path] ?? "" }),
  })
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await route.fulfill({ json: { id: "ses_vector_tab_helper", ...route.request().postDataJSON() } })
  })
  await page.route(/\/session\/ses_vector_tab_helper\/message(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    asked.push(JSON.stringify(route.request().postDataJSON().parts))
    await route.fulfill({ json: { parts: [{ type: "text", text: "suggested" }] } })
  })
  // The editor saves by itself and reads the file again: were the old text still there, it would show that.
  await page.route("**/file/write*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const saved = route.request().postDataJSON()
    disk[saved.path] = saved.content
    await route.fulfill({ json: true, headers: { "access-control-allow-origin": "*" } })
  })
  await page.route("**/lsp/**", (route) => route.fulfill({ json: [], headers: { "access-control-allow-origin": "*" } }))
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem(
      "settings.v3",
      JSON.stringify({ general: { newLayoutDesigns: true }, editor: { aiAutocomplete: true } }),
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
  await expectSessionTitle(page, "Vector Tab files")
  await page.locator("[data-vector-mode-switch]").getByRole("button", { name: "editor" }).click()
  return asked
}

for (const design of ["old", "new"] as const)
  test.describe(`the ${design} design`, () => {
    test.use({ design })

    test("Vector Tab suggests in ordinary files, never in one that holds secrets by its name", async ({ page }) => {
      const asked = await openEditor(page)
      const editor = page.locator("[data-vxs-code-editor], [data-vector-codespace]")
      const type = async (name: string) => {
        const row = { name: new RegExp(name.replace(".", "\\.")) }
        await editor.getByRole("treeitem", row).or(editor.getByRole("button", row)).first().click()
        const lines = editor.locator(".monaco-editor .view-lines").first()
        await expect(lines).toContainText(files[name].trim().split(" ")[0])
        await lines.click()
        await page.keyboard.press("Control+End")
        await page.keyboard.type("ab", { delay: 60 })
        await expect(lines).toContainText("ab")
      }
      for (const name of [".env", "server.key"]) {
        await type(name)
        // A suggestion is asked for 400 ms after the last key.
        await page.waitForTimeout(1500)
      }
      expect(asked).toEqual([])
      await type("notes.txt")
      await expect.poll(() => asked.length).toBeGreaterThan(0)
      expect(asked.join("\n")).toContain("plain notes")
      expect(asked.join("\n")).not.toContain("held-")
    })
  })
