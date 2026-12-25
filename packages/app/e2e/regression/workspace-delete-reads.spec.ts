import { expect, test } from "../utils/test"
import { signature } from "../utils/app"
import { mockVectorServer } from "../utils/mock-server"

const directory = "/home/dev/shop"
const workspace = "/home/dev/.vector/worktree/shop/calm-river"
const server = `http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
const draft = { type: "draft", draftID: "delete-reads", server, directory, worktree: workspace }

// The engine loads a folder that is asked about. While it deletes one, that load fails, or makes the folder's state anew.
test("a workspace that is being deleted is not read when the engine tells of its changes, only once it stays after all", async ({
  page,
}) => {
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
  const deleting = Promise.withResolvers<void>()
  const deleted = Promise.withResolvers<void>()
  await page.route("**/experimental/worktree?**", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    deleting.resolve()
    await deleted.promise
    return route.fulfill({ status: 500, json: { message: "The folder is in use" } })
  })
  await page.addInitScript((input) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: input.directory, expanded: true }] },
        lastProject: { local: input.directory },
      }),
    )
    localStorage.setItem("vector.window.browser.dat:tabs", JSON.stringify([input]))
  }, draft)
  await page.goto(`/new-session?draftId=${draft.draftID}`)

  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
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

  const reads: { path: string; of: string | null }[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (["/api/reference", "/lsp", "/mcp", "/command", "/vcs"].includes(url.pathname))
      reads.push({ path: url.pathname, of: url.searchParams.get("directory") })
  })
  // The repository's own events come last: once they are answered, the workspace's have been read too.
  events.push(
    ...[workspace, directory].flatMap((folder) =>
      ["lsp.updated", "mcp.tools.changed", "reference.updated"].map((type) => ({
        directory: folder,
        payload: { type, properties: { server: "docs" } },
      })),
    ),
  )
  await expect.poll(() => reads).toContainEqual({ path: "/api/reference", of: directory })
  expect(reads.filter((read) => read.of === workspace)).toEqual([])
  // The deletion failed, so the folder is loaded again.
  deleted.resolve()
  await expect.poll(() => reads).toContainEqual({ path: "/vcs", of: workspace })
})
