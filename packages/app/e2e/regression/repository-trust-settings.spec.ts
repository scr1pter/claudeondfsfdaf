import { expect, test, type Page, type Request } from "../utils/test"
import { openSettings, signature } from "../utils/app"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const repository = "C:/Vector/TrustRepository"
// An agent workspace is its own folder, so the engine keeps a separate trust for it.
const workspace = "C:/Vector/.vector/workspaces/agent-1/TrustRepository"
const parentID = "ses_trust_settings_parent"
const agentID = "ses_trust_settings_agent"
const trusted = { trusted: true, ignored: false, settings: true }

type TrustStatus = { trusted: boolean; ignored: boolean; settings: boolean }

// Opens the agent workspace's session the way the app does: its own folder, scoped to the task in the repository it
// came from. The engine lists the workspace among the repository's sandboxes, as it does for every other worktree.
async function openAgentWorkspace(page: Page, statuses: Record<string, TrustStatus>) {
  await mockVectorServer(page, {
    directory: repository,
    project: {
      id: "project-trust-settings",
      worktree: repository,
      vcs: "git",
      name: "Trust Repository",
      sandboxes: [workspace],
    },
    provider: { all: [], connected: [], default: {} },
    // As from the engine, which always sends the rules.
    agents: [{ name: "build", mode: "primary", permission: [{ permission: "*", pattern: "*", action: "ask" }] }],
    sessions: [
      {
        id: parentID,
        title: "Repository task",
        directory: repository,
        projectID: "project-trust-settings",
        time: { created: 1, updated: 1 },
      },
      {
        id: agentID,
        title: "Agent workspace task",
        directory: workspace,
        projectID: "project-trust-settings",
        time: { created: 2, updated: 2 },
      },
    ],
    pageMessages: () => ({ items: [] }),
  })
  const approvals: string[] = []
  await page.route(
    (url) => url.pathname === "/config/trust",
    (route) => {
      const directory = folderOf(route.request())
      if (route.request().method() === "POST") {
        approvals.push(directory)
        statuses[directory] = { ...statuses[directory]!, trusted: true, ignored: false }
      }
      return route.fulfill({ json: { workspace: directory, ...statuses[directory] } })
    },
  )
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, repository)

  const server = base64Encode(`http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`)
  await page.goto(
    `/server/${server}/session/${agentID}?project=${encodeURIComponent(repository)}&parentSession=${parentID}`,
  )
  await expectSessionTitle(page, "Agent workspace task")
  return approvals
}

/** The folder a request of the app is about. */
function folderOf(request: Request) {
  return (
    new URL(request.url()).searchParams.get("directory") ??
    decodeURIComponent(request.headers()["x-vector-directory"] ?? "")
  )
}

test("Repository trust checks the folder an agent workspace session runs in, then its repository", async ({ page }) => {
  // The repository was trusted earlier; the agent workspace never was, and holds back the user's own tools.
  const approvals = await openAgentWorkspace(page, {
    [repository]: { trusted: true, ignored: false, settings: true },
    [workspace]: { trusted: false, ignored: true, settings: false },
  })
  const settings = await openSettings(page, "Repository trust")

  const shell = await signature(page)
  const cards = settings.locator(shell ? "[data-workspace]" : '[data-component="settings-project-trust"]')
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0)).toContainText(shell ? "This session’s folder" : "This session's folder")
  // The new design writes the home folder as ~.
  const shown = (folder: string) => (shell ? folder.replace("C:/Vector/", "~/") : folder)
  await expect(cards.nth(0)).toContainText(shown(workspace))
  await expect(cards.nth(0)).toContainText("Not trusted")
  await expect(cards.nth(1)).toContainText("Repository")
  await expect(cards.nth(1)).toContainText(shown(repository))
  await expect(cards.nth(1)).toContainText("Trusted")

  await cards
    .nth(0)
    .getByRole("button", { name: /^Trust this repository/ })
    .click()
  await expect(cards.nth(0)).toContainText("Trusted")
  expect(approvals).toEqual([workspace])
})

test("asks about an agent workspace's own settings as a workspace and points only to Settings", async ({ page }) => {
  // The repository's menu on Home trusts the repository, never this folder, so the question must not send the user
  // there, and it must say which repository the workspace belongs to instead of repeating the folder's bare name.
  const approvals = await openAgentWorkspace(page, {
    [repository]: { trusted: true, ignored: false, settings: true },
    [workspace]: { trusted: false, ignored: true, settings: true },
  })

  const dialog = page.getByRole("dialog", { name: "Trust this workspace?" })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText("This workspace of Trust Repository")
  await expect(dialog).toContainText(workspace)
  await expect(dialog).toContainText("in Settings, under Repository trust")
  await expect(dialog).not.toContainText("Home")

  await dialog.getByRole("button", { name: "Trust this workspace" }).click()
  await expect(dialog).toHaveCount(0)
  expect(approvals).toEqual([workspace])
})

test("Permissions lists and removes the answers of the agent workspace, not of its repository", async ({ page }) => {
  const approved: Record<string, { permission: string; pattern: string; action: "allow" }[]> = {
    [repository]: [{ permission: "bash", pattern: "git push *", action: "allow" }],
    [workspace]: [{ permission: "bash", pattern: "bun test *", action: "allow" }],
  }
  const removed: { folder: string; rule: unknown }[] = []
  await openAgentWorkspace(page, { [repository]: trusted, [workspace]: trusted })
  await page.route(
    (url) => url.pathname.startsWith("/permission/approved"),
    (route) => {
      const folder = folderOf(route.request())
      if (route.request().method() === "GET") return route.fulfill({ json: approved[folder] ?? [] })
      removed.push({ folder, rule: route.request().postDataJSON() })
      approved[folder] = []
      return route.fulfill({ json: true })
    },
  )
  const settings = await openSettings(page, "Permissions")

  await expect(settings.getByText("bun test *", { exact: true })).toBeVisible()
  await expect(settings.getByText("git push *", { exact: true })).toHaveCount(0)

  await settings.getByRole("button", { name: /^Remove/ }).click()
  await expect(settings.getByText("bun test *", { exact: true })).toHaveCount(0)
  expect(removed).toEqual([{ folder: workspace, rule: { permission: "bash", pattern: "bun test *" } }])
})

test("Memory shows and changes what one folder remembers, never another's", async ({ page }) => {
  const asked: string[] = []
  const changed: { folder: string; body: unknown }[] = []
  await openAgentWorkspace(page, { [repository]: trusted, [workspace]: trusted })
  await page.route(
    (url) => url.pathname === "/memory",
    (route) => {
      const folder = folderOf(route.request())
      asked.push(folder)
      const learned = new URL(route.request().url()).searchParams.get("filter") === "learned"
      return route.fulfill({
        json: {
          entries: learned
            ? []
            : [memory(`${folder === workspace ? "The agent" : "The repository"} runs on port 4100.`)],
          stats: { active: 1, review: 0, archived: 0, rules: 0, learned: 0, digestTokens: 0, learning: true },
          files: { memory: "", rules: "", repository: [] },
          held: false,
        },
      })
    },
  )
  await page.route(
    (url) => url.pathname === "/memory/settings",
    (route) => route.fulfill({ json: { learning: true, repositoryDocs: true, keepOriginals: false } }),
  )
  await page.route(
    (url) => url.pathname === "/memory/mport",
    (route) => {
      changed.push({ folder: folderOf(route.request()), body: route.request().postDataJSON() })
      return route.fulfill({ json: true })
    },
  )
  // A repository's worktrees share its memory. The old design asks for it with the agent workspace's folder, the new one
  // with the repository's (signature/settings/page-data.ts).
  const shell = await signature(page)
  const settings = await openSettings(page, "Memory")

  const texts = ["The agent runs on port 4100.", "The repository runs on port 4100."]
  await expect(settings.getByText(texts[shell ? 1 : 0], { exact: true })).toBeVisible()
  await expect(settings.getByText(texts[shell ? 0 : 1], { exact: true })).toHaveCount(0)

  if (shell) {
    await settings.getByRole("button", { name: "More actions for this entry" }).click()
    await page.getByRole("menuitem", { name: /^Pin/ }).click()
  } else await settings.getByRole("button", { name: "Pin", exact: true }).click()
  await expect(page.getByText("Pinned: it now goes with every request.", { exact: true }).first()).toBeVisible()
  const folder = shell ? repository : workspace
  expect(changed).toEqual([{ folder, body: { pinned: true } }])
  expect(new Set(asked)).toEqual(new Set([folder]))
})

function memory(text: string) {
  return {
    id: "mport",
    scope: "repository",
    kind: "fact",
    text,
    status: "active",
    origin: "user",
    pinned: false,
    private: false,
    stale: false,
    paths: [],
    uses: 0,
    createdAt: 1,
    updatedAt: 1,
  }
}
