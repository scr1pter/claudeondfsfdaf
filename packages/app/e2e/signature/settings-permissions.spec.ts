// Settings › Permissions (U56.5): the Allow always answers with Remove, and each tool's rule. Needs a development
// server, like settings.spec.ts: F9 opens the page.
// Run: bunx playwright test e2e/signature/settings-permissions.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario, projects, WARN_ID } from "../tools/signature-scenarios/base"
import scenario, { permissionsServer, type PermissionsServer } from "../tools/signature-scenarios/settings-permissions"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  server: PermissionsServer,
  input: {
    folder?: boolean
    modes?: boolean
    width?: number
    route?: string
    ready?: Locator
    before?: () => Promise<void>
  } = {},
) {
  const setup = scenario({ server, folder: input.folder, modes: input.modes })
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    storage: {
      ...setup.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 300 }),
    },
  })
  await page.goto(input.route ?? (input.folder === false ? setup.paths.home : setup.paths.session))
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor({ state: "attached" })
  await input.ready?.waitFor()
  await input.before?.()
  await page.keyboard.press("F9")
  await expect(content(page).getByRole("heading", { level: 1 })).toHaveText("Permissions")
}

const content = (page: Page) => page.locator('[data-vxs-settings="content"]')
const approved = (page: Page) => content(page).getByRole("region", { name: "Allowed always" })
const tools = (page: Page) => content(page).getByRole("region", { name: "Tools" })
const rows = (page: Page) => approved(page).getByRole("listitem")
const removes = (page: Page) => approved(page).getByRole("button")
const tool = (page: Page, name: string) => tools(page).locator(`[data-vxs-setting="permissions.${name}"]`)
const box = (locator: Locator) =>
  locator.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })

function gate() {
  const open = { release: () => {} }
  return { wait: new Promise<void>((resolve) => (open.release = resolve)), release: () => open.release() }
}

const repository = projects[0]!.directory
const isolated = `${repository}/isolated`

/** A repository with one agent workspace. What its list does can be changed later (`setWorkspaces`). */
async function agentWorkspace(page: Page, start: "answer" | "hold" | "fail", parent = WARN_ID) {
  await page.addInitScript(
    ({ workspace, start }) => {
      const read = async () => {
        const mode = () => (window as { workspaces?: string }).workspaces ?? start
        while (mode() === "hold") await new Promise((resolve) => setTimeout(resolve, 50))
        if (mode() === "fail") throw new Error("The workspaces could not be read")
        return structuredClone(workspace)
      }
      const api = {
        list: async () => {
          const counted = window as { workspaceLists?: number }
          counted.workspaceLists = (counted.workspaceLists ?? 0) + 1
          return [await read()]
        },
        // The workspace's own view reads it by itself too.
        refresh: read,
        stop: async () => structuredClone(workspace),
      }
      Object.defineProperty(window, "api", { configurable: true, value: { parallelWorkspaces: api } })
    },
    {
      start,
      workspace: {
        id: "workspace-one",
        name: "Fix the search types",
        taskPrompt: "Fix the search types",
        runtime: "claude-code",
        provider: "External agent",
        model: "Runtime default",
        sourcePath: repository,
        parentSessionId: parent,
        isolatedPath: isolated,
        isolation: "git-worktree",
        gitBranch: "vector-parallel/one",
        status: "needs review",
        progress: 100,
        lastAction: "",
        createdAt: "2026-10-23T10:00:00.000Z",
        lastActivityAt: "2026-10-23T10:01:00.000Z",
        changedFilesCount: 0,
        riskLevel: "low",
        estimatedCost: "",
        mergeState: "none",
        logs: [],
        terminalOutput: [],
        browserResults: [],
        changedFiles: [],
        diff: "",
        turns: [],
      },
    },
  )
}
const setWorkspaces = (page: Page, mode: "answer" | "fail") =>
  page.evaluate((value) => void ((window as { workspaces?: string }).workspaces = value), mode)
const workspaceRoute = `/parallel-workspaces/workspace-one?${new URLSearchParams({ project: repository, parentSession: WARN_ID })}`

test("lists the folder's answers and each tool's rule, in the recipe's sizes", async ({ page }) => {
  const server = permissionsServer()
  // The same answer given twice is one row: removing it takes both.
  server.approved.push(server.approved[0]!)
  await open(page, server)
  await expect(content(page)).toContainText("Each tool’s rule for the build agent in this folder")
  await expect(approved(page)).toContainText("It stays allowed until Vector quits.")
  await expect(rows(page)).toHaveText(["Bashgit status *Remove", "Editsrc/**Remove", "github_create_issue*Remove"])
  expect(server.listed).toEqual([projects[0]!.directory])

  await expect(tools(page).locator('[data-vxs-settings="row"]')).toHaveCount(14)
  await expect(tool(page, "read")).toContainText("Exceptions: *.env: Ask")
  await expect(tool(page, "read").locator("[data-action]")).toHaveText("Allow")
  await expect(tool(page, "bash")).toContainText("Exceptions: git log *: Allow, rm *: Deny")
  await expect(tool(page, "bash").locator("[data-action]")).toHaveText("Ask")
  await expect(tool(page, "websearch").locator("[data-action]")).toHaveText("Deny")
  await expect(tool(page, "edit")).not.toContainText("Exceptions")
  // Read-only: nothing to press.
  await expect(tools(page).locator("button, input, [role=switch]")).toHaveCount(0)

  expect((await box(content(page).locator('[data-part="column"]'))).width).toBe(720)
  expect((await box(tool(page, "edit"))).height).toBeGreaterThanOrEqual(56)
  expect(await tool(page, "edit").evaluate((node) => getComputedStyle(node).minHeight)).toBe("56px")
  expect((await box(rows(page).first())).height).toBeGreaterThanOrEqual(52)
  expect((await box(removes(page).first())).height).toBe(24)
  const card = approved(page).getByRole("list")
  expect(await card.evaluate((node) => getComputedStyle(node).borderRadius)).toBe("10px")
})

test("says what Manual and Full access do", async ({ page }) => {
  await open(page, permissionsServer())
  await expect(tools(page)).toContainText("In Manual, Vector also asks before every edit and command")
  await expect(tools(page)).toContainText("In Full access, Vector answers most of these questions for you.")
  await expect(approved(page)).toContainText("Remove one, and Manual asks again.")
})

test("on a server without modes it says that Manual asks by the rules", async ({ page }) => {
  await open(page, permissionsServer(), { modes: false })
  await expect(tools(page)).toContainText("On this server, Manual asks only where these rules say so.")
  await expect(approved(page)).toContainText("Remove one, and the tool’s rule counts again.")
  await expect(content(page)).not.toContainText("In Manual, Vector also asks")
})

test("Remove sends the permission and the pattern, and the row goes", async ({ page }) => {
  const server = permissionsServer()
  await open(page, server)
  await approved(page).getByRole("button", { name: "Remove Edit: src/**", exact: true }).click()
  await expect(rows(page)).toHaveCount(2)
  await expect(approved(page)).not.toContainText("src/**")
  expect(server.forgotten).toEqual([
    { directory: projects[0]!.directory, body: { permission: "edit", pattern: "src/**" } },
  ])
})

test("while one is removed the others wait, and the focus stays in the list", async ({ page }) => {
  const server = permissionsServer()
  const hold = gate()
  server.hold.forget = hold.wait
  await open(page, server)
  await removes(page).nth(1).focus()
  await page.keyboard.press("Enter")
  await expect(removes(page).nth(0)).toBeDisabled()
  await expect(removes(page).nth(2)).toBeDisabled()
  await expect(removes(page).nth(1)).toBeFocused()
  await expect(removes(page).nth(1)).toHaveAttribute("aria-busy", "true")
  await page.keyboard.press("Enter")
  hold.release()
  await expect(rows(page)).toHaveCount(2)
  expect(server.forgotten).toHaveLength(1)

  // The next row's button, then the last row's, then the heading of the empty list.
  await expect(approved(page).getByRole("button", { name: "Remove github_create_issue: *" })).toBeFocused()
  await page.keyboard.press("Space")
  await expect(approved(page).getByRole("button", { name: "Remove Bash: git status *" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(approved(page)).toContainText("Nothing is allowed always in this folder yet.")
  await expect(approved(page).getByRole("heading", { name: "Allowed always" })).toBeFocused()
})

test("a double click or a held Enter on Remove takes that one answer away, not the next one too", async ({ page }) => {
  const server = permissionsServer()
  await open(page, server)
  const spot = (await removes(page).first().boundingBox())!
  await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  // The next row stands under the pointer now.
  await expect(rows(page)).toHaveCount(2)
  await expect(removes(page).first()).toBeEnabled()
  await page.mouse.down({ clickCount: 2 })
  await page.mouse.up({ clickCount: 2 })
  await page.waitForTimeout(300)
  await expect(rows(page)).toHaveCount(2)
  expect(server.forgotten).toHaveLength(1)

  await removes(page).first().focus()
  await page.keyboard.down("Enter")
  await expect(rows(page)).toHaveCount(1)
  await expect(removes(page).first()).toBeFocused()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await page.waitForTimeout(300)
  await expect(rows(page)).toHaveCount(1)
  expect(server.forgotten).toHaveLength(2)
  // A press of its own counts again.
  await page.keyboard.press("Enter")
  await expect(rows(page)).toHaveCount(0)
})

test("a removal that fails says so, keeps the row and the focus, and can be tried again", async ({ page }) => {
  const server = permissionsServer()
  server.fail.forget = true
  await open(page, server)
  await removes(page).first().focus()
  await page.keyboard.press("Enter")
  await expect(approved(page).getByRole("alert")).toHaveText("Could not remove it. Try again.")
  await expect(rows(page)).toHaveCount(3)
  await expect(removes(page).nth(1)).toBeEnabled()
  await expect(removes(page).first()).toBeFocused()

  server.fail.forget = false
  await page.keyboard.press("Enter")
  await expect(rows(page)).toHaveCount(2)
  await expect(approved(page).getByRole("alert")).toHaveCount(0)
})

test("loading, then an empty folder", async ({ page }) => {
  const server = permissionsServer()
  const hold = gate()
  server.approved = []
  server.hold.list = hold.wait
  await open(page, server)
  await expect(approved(page).getByRole("status")).toHaveText("Loading…")
  // One list that is slow does not hold back the other.
  await expect(tool(page, "bash")).toBeVisible()
  hold.release()
  await expect(approved(page)).toContainText("Nothing is allowed always in this folder yet.")
  await expect(approved(page).getByRole("status")).toHaveCount(0)
  await expect(removes(page)).toHaveCount(0)
})

test("with no repository the page asks for one", async ({ page }) => {
  const server = permissionsServer()
  // By its address: Home opens a draft, and a draft has a folder.
  await open(page, server, { folder: false, route: "/place/settings/permissions" })
  await expect(content(page)).toContainText("Open a repository to see its permissions.")
  await expect(content(page).getByRole("region")).toHaveCount(0)
  expect(server.listed).toEqual([])
})

test("opened from an agent's own workspace, it is about that workspace's folder", async ({ page }) => {
  const server = permissionsServer()
  await agentWorkspace(page, "answer")
  await open(page, server, { route: workspaceRoute, ready: page.locator('[data-workspace-id="workspace-one"]') })
  await expect(content(page).locator('[data-vxs-permissions="folder"]')).toHaveText(isolated)
  await removes(page).first().click()
  await expect(rows(page)).toHaveCount(2)
  await expect.poll(() => [...new Set(server.listed)]).toEqual([isolated])
  expect(server.forgotten.map((sent) => sent.directory)).toEqual([isolated])
})

test("opened before the agent's workspace is known, it waits and never shows another folder", async ({ page }) => {
  const server = permissionsServer()
  await agentWorkspace(page, "hold")
  await open(page, server, { route: workspaceRoute })
  await expect(content(page).getByRole("status")).toHaveText("Loading…")
  await expect(removes(page)).toHaveCount(0)
  expect(server.listed).toEqual([])
  await setWorkspaces(page, "answer")
  await expect(content(page).locator('[data-vxs-permissions="folder"]')).toHaveText(isolated)
  await expect.poll(() => [...new Set(server.listed)]).toEqual([isolated])
})

test("an agent's workspace whose own session is gone settles on its folder, and is not read for ever", async ({
  page,
}) => {
  const server = permissionsServer()
  await agentWorkspace(page, "hold", "ses_gone")
  const search = new URLSearchParams({ project: repository, parentSession: "ses_gone" })
  await open(page, server, { route: `/parallel-workspaces/workspace-one?${search}` })
  await expect(content(page).getByRole("status")).toHaveText("Loading…")
  await setWorkspaces(page, "answer")
  const folder = content(page).locator('[data-vxs-permissions="folder"]')
  await expect(folder).toHaveText(isolated)
  const lists = () => page.evaluate(() => (window as { workspaceLists?: number }).workspaceLists ?? 0)
  await page.waitForTimeout(1000)
  const settled = await lists()
  await page.waitForTimeout(2000)
  expect(await lists()).toBe(settled)
  await expect(folder).toHaveText(isolated)
})

test("an agent's workspace that cannot be read says so, without another folder", async ({ page }) => {
  const server = permissionsServer()
  await agentWorkspace(page, "fail")
  await open(page, server, { route: workspaceRoute })
  await expect(content(page).getByRole("alert")).toBeVisible()
  await expect(removes(page)).toHaveCount(0)
  expect(server.listed).toEqual([])
})

test("an agent's workspace that was read once stays the page's folder when the list fails", async ({ page }) => {
  const server = permissionsServer()
  await agentWorkspace(page, "answer")
  await open(page, server, {
    route: workspaceRoute,
    ready: page.locator('[data-workspace-id="workspace-one"]'),
    before: async () => {
      await setWorkspaces(page, "fail")
      // Longer than the workspace's own view waits between two reads.
      await page.waitForTimeout(2500)
    },
  })
  await expect(content(page).locator('[data-vxs-permissions="folder"]')).toHaveText(isolated)
  await expect.poll(() => [...new Set(server.listed)]).toEqual([isolated])
})

test("answers that cannot be read say so, and the tools still show", async ({ page }) => {
  const server = permissionsServer()
  server.fail.list = true
  await open(page, server)
  await expect(approved(page).getByRole("alert")).toHaveText("Could not read the permissions for this folder.")
  await expect(tool(page, "bash")).toBeVisible()
})

test("rules that cannot be read say so, and the answers still show", async ({ page }) => {
  const server = permissionsServer()
  server.fail.agents = true
  await open(page, server)
  await expect(tools(page).getByRole("alert")).toHaveText("Could not read the permissions for this folder.")
  await expect(rows(page)).toHaveCount(3)
})

test("a long pattern wraps, and Escape closes Settings", async ({ page }) => {
  const server = permissionsServer()
  server.approved = [
    { permission: "external_directory", pattern: `/srv/${"deep-folder/".repeat(30)}*`, action: "allow" },
  ]
  await open(page, server, { width: 760 })
  await expect(rows(page)).toHaveCount(1)
  expect(await content(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await removes(page).focus()
  await page.keyboard.press("Escape")
  await expect(content(page)).toHaveCount(0)
})
