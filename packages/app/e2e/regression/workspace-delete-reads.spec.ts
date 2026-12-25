import { expect, test, type Page } from "../utils/test"
import { signature } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"

const directory = "/home/dev/shop"
const workspace = "/home/dev/.vector/worktree/shop/calm-river"

/** Opens a new session as `draft` says. `tell` sends what the engine tells of a workspace's changes. */
async function open(page: Page, draft: { directory: string; worktree?: string }) {
  const events: unknown[] = []
  await mockVectorServer(page, {
    directory,
    project: { id: "shop", worktree: directory, vcs: "git", name: "shop", sandboxes: [workspace] },
    provider: { all: [], connected: [], default: {} },
    sessions: [],
    pageMessages: () => ({ items: [] }),
    events: () => events.splice(0),
    eventRetry: 50,
  })
  await page.addInitScript(
    (input) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: input.directory, expanded: true }] },
          lastProject: { local: input.directory },
        }),
      )
      localStorage.setItem("vector.window.browser.dat:tabs", JSON.stringify([input.draft]))
    },
    {
      directory,
      draft: {
        ...draft,
        type: "draft",
        draftID: "reads",
        server: `http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`,
      },
    },
  )
  await page.goto("/new-session?draftId=reads")
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()

  const reads: { path: string; of: string | null }[] = []
  return {
    reads,
    /** Tells of the workspace's changes, then has the repository loaded again: that is answered last. */
    async tell() {
      page.on("request", (request) => {
        const url = new URL(request.url())
        if (["/api/reference", "/lsp", "/mcp", "/command", "/vcs"].includes(url.pathname))
          reads.push({ path: url.pathname, of: url.searchParams.get("directory") })
      })
      events.push(
        ...["lsp.updated", "mcp.tools.changed", "reference.updated"].map((type) => ({
          directory: workspace,
          payload: { type, properties: { server: "docs" } },
        })),
        { directory, payload: { type: "server.instance.disposed", properties: { directory } } },
      )
      await expect.poll(() => reads).toContainEqual({ path: "/vcs", of: directory })
    },
  }
}

// The engine loads a folder that is asked about, and tells of its references and language servers as it does.
test("a workspace whose references and language servers nothing shows is not asked for them", async ({ page }) => {
  const app = await open(page, { directory, worktree: workspace })
  await app.tell()
  expect(app.reads.filter((read) => read.of === workspace)).toEqual([])
})

// While the engine deletes a folder, its load fails, or makes the folder's state anew.
test("a workspace that is being deleted is not read again, only once it stays after all", async ({ page }) => {
  const app = await open(page, { directory: workspace })
  const deleting = Promise.withResolvers<void>()
  const deleted = Promise.withResolvers<void>()
  await page.route("**/experimental/worktree?**", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    deleting.resolve()
    await deleted.promise
    return route.fulfill({ status: 500, json: { message: "The folder is in use" } })
  })
  const design = await signature(page)
  if (design) await page.locator('[data-chip="branch"]').click()
  if (!design) {
    await page.getByRole("button", { name: "calm-river", exact: true }).click()
    await page.getByRole("menuitem", { name: "Workspace…" }).hover()
  }
  await page
    .getByRole(design ? "menuitemradio" : "menuitem", { name: "calm-river", exact: true })
    .click({ button: "right" })
  await page.getByRole("menuitem", { name: "Delete workspace", exact: true }).click()
  await page
    .getByRole("dialog")
    .or(page.getByRole("alertdialog"))
    .getByRole("button", { name: "Delete workspace", exact: true })
    .click()
  await deleting.promise

  await app.tell()
  expect(app.reads.filter((read) => read.of === workspace)).toEqual([])
  // The deletion failed, so the folder is loaded again.
  deleted.resolve()
  await expect.poll(() => app.reads).toContainEqual({ path: "/api/reference", of: workspace })
})
