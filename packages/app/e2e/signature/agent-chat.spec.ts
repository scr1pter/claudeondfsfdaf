// The chat of an agent Vector ran in a workspace of its own: the person's task is their message, one line says how the
// agent stands, and what the person can do next is offered where they read it. The desktop bridge is a fake; no agent
// starts.
// Run: bunx playwright test e2e/signature/agent-chat.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { AgentBrief } from "@vectordevai/core/agent-brief"
import scenario, { boardRecord, PARENT_ID, WORKSPACE_ID, WORKTREE } from "../tools/signature-scenarios/agent-session"
import { installScenario } from "../tools/signature-scenarios/base"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

const CHAT = "ses_packaging"
const TASK = "Add a news page"
const model = { providerID: "vector-plan", modelID: "vector/codium-auto" }
const BRIEF = [
  "You are Vector's Parallel Workspace engineering agent.",
  AgentBrief.place("isolated", WORKTREE),
  AgentBrief.untouched(boardRecord.sourcePath),
  "Inspect the repository before editing. Make the smallest complete implementation that satisfies the task.",
  "",
  AgentBrief.asked("Agent 3", TASK),
].join("\n")

const messages = (error?: string) => [
  {
    info: {
      id: "msg_2000_user",
      sessionID: CHAT,
      role: "user",
      time: { created: Date.now() - 60_000 },
      agent: "build",
      model,
    },
    parts: [{ id: "prt_2000", sessionID: CHAT, messageID: "msg_2000_user", type: "text", text: BRIEF }],
  },
  {
    info: {
      id: "msg_2001_assistant",
      sessionID: CHAT,
      role: "assistant",
      time: { created: Date.now() - 50_000, completed: Date.now() - 40_000 },
      parentID: "msg_2000_user",
      ...model,
      mode: "build",
      agent: "build",
      path: { cwd: WORKTREE, root: WORKTREE },
      cost: 0,
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
      finish: "stop",
      ...(error ? { error: { name: "UnknownError", data: { message: error } } } : {}),
    },
    parts: error
      ? []
      : [
          {
            id: "prt_2001",
            sessionID: CHAT,
            messageID: "msg_2001_assistant",
            type: "text",
            text: "The news page is written.",
          },
        ],
  },
]

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }

/** The session an agent works for, which the app has not read since its start. */
const task = (directory: string) => ({
  id: "ses_old",
  slug: "ses_old",
  projectID: "proj_vector",
  directory,
  title: "Sign the nightly build",
  version: "2",
  time: { created: Date.now() - 900_000_000, updated: Date.now() - 900_000_000 },
})

/** A folder as the desktop makes it for an agent. */
const OWN = "/home/dev/.vector/parallel-workspace-runs/11111111-2222-3333-4444-555555555555/workspace"

type Options = {
  on?: boolean
  error?: string
  width?: number
  /** The desktop's list of agents comes only once `window.answerList()` is called. */
  held?: boolean
  /** The coordinated runs of the task. Their workers are listed under their run only, as the desktop lists them. */
  runs?: ReturnType<typeof coordinatedRun>[]
  /** The desktop lists every task's agents when no task is named, and says when one changed: `window.tell()`. */
  every?: boolean
  /** Opened from the sidebar, whose link does not name the session the agent works for. */
  sidebar?: boolean
}

/** A run as the desktop keeps it, whose one task the agent of these tests works on. */
const coordinatedRun = (id: string, name: string, workspaceId?: string) => ({
  id,
  name,
  objective: TASK,
  sourcePath: boardRecord.sourcePath,
  parentSessionId: PARENT_ID,
  strategy: "balanced",
  status: "failed",
  currentStep: "",
  planSummary: "",
  riskLevel: "low",
  summary: "",
  diff: "",
  progress: 50,
  maxAgents: 2,
  maxConcurrency: 1,
  modelPool: [],
  plannerProvider: model.providerID,
  plannerModel: model.modelID,
  tasks: [
    {
      id: "task_1",
      title: TASK,
      prompt: TASK,
      role: "implement",
      dependsOn: [],
      fileHints: [],
      provider: model.providerID,
      model: model.modelID,
      status: "failed",
      lastAction: "",
      changedFilesCount: 0,
      riskLevel: "low",
      summary: "",
      ...(workspaceId ? { workspaceId } : {}),
    },
  ],
  changedFiles: [],
  logs: [],
  createdAt: boardRecord.createdAt,
  updatedAt: boardRecord.lastActivityAt,
})

async function open(page: Page, record: Record<string, unknown>, options: Options = {}) {
  const setup = scenario({
    record: { name: "Agent 3", taskPrompt: TASK, runtime: "vector", agentSessionId: CHAT, ...record },
  })
  const items = messages(options.error)
  await page.setViewportSize({ width: options.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        pageMessages: (id: string, limit: number, before?: string) =>
          id === CHAT ? { items } : setup.mock.pageMessages(id, limit, before),
      } as typeof setup.mock,
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(
    (url) => url.hostname !== "127.0.0.1" && url.hostname !== "localhost",
    (route) => route.abort(),
  )
  await seedSignature(page, {
    on: options.on,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 300 }) },
  })
  if (options.held) {
    // The session itself says which folder it works in.
    const session = {
      id: CHAT,
      slug: CHAT,
      projectID: "proj_vector",
      directory: OWN,
      title: "Agent 3",
      version: "2",
      // As the desktop makes it (parallel-session-scope.ts).
      metadata: {
        vector: { kind: "parallel-agent", sourcePath: boardRecord.sourcePath, parentSessionId: PARENT_ID },
      },
      time: { created: Date.now() - 60_000, updated: Date.now() - 40_000 },
    }
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
    await page.route(/\/session(?:\/ses_packaging)?(?:\?|$)/, (route) => {
      if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
      const url = new URL(route.request().url())
      const one = url.pathname.endsWith(CHAT)
      if (!one && url.searchParams.get("directory") !== OWN) return route.fallback()
      return route.fulfill({ json: one ? session : [session], headers })
    })
    await page.addInitScript(() => {
      const api = (
        window as unknown as { api: { parallelWorkspaces: { list: (scope?: unknown) => Promise<unknown> } } }
      ).api
      const list = api.parallelWorkspaces.list
      const answered = Promise.withResolvers<void>()
      Object.assign(window, { answerList: answered.resolve })
      api.parallelWorkspaces.list = (scope) => answered.promise.then(() => list(scope))
    })
  }
  if (options.every)
    await page.addInitScript(() => {
      type Scope = { sourcePath?: string; parentSessionId?: string }
      const fake = window as unknown as {
        agentSession: { record: object }
        api: { parallelWorkspaces: { list: (scope?: Scope) => Promise<unknown> } }
        lists: number
      }
      const listeners = new Set<() => void>()
      const list = fake.api.parallelWorkspaces.list
      fake.api.parallelWorkspaces.list = async (scope) => {
        if (scope) return list(scope)
        fake.lists++
        return [structuredClone(fake.agentSession.record)]
      }
      Object.assign(fake.api, {
        agentTasks: {
          onChange: (listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
        },
      })
      Object.assign(window, { lists: 0, tell: () => listeners.forEach((listener) => listener()) })
    })
  if (options.runs)
    await page.addInitScript((runs) => {
      type Scope = { sourcePath?: string; parentSessionId?: string }
      const fake = window as unknown as {
        agentSession: { record: { parentSessionId?: string } }
        api: { parallelWorkspaces: { list: (scope?: Scope) => Promise<unknown> } }
      }
      const list = fake.api.parallelWorkspaces.list
      fake.api.parallelWorkspaces.list = async (scope) =>
        scope?.parentSessionId?.startsWith("swarm:")
          ? [structuredClone(fake.agentSession.record)].filter((item) => item.parentSessionId === scope.parentSessionId)
          : list(scope)
      Object.assign(fake.api, {
        swarmOrchestrator: {
          list: async (scope?: Scope) => runs.filter((run) => !scope || run.parentSessionId === scope.parentSessionId),
        },
      })
    }, options.runs)
  const here = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
  await page.goto(
    `/server/${base64Encode(here)}/session/${CHAT}${options.sidebar ? "" : `?${new URLSearchParams({ project: boardRecord.sourcePath, parentSession: PARENT_ID })}`}`,
  )
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-component="user-message"]')).toContainText(TASK)
}

const notice = (page: Page) => page.locator("[data-agent-state]")
const header = (page: Page) => page.locator("[data-vxs-header]")
const box = (page: Page) => page.locator('[data-component="prompt-input"]')
const review = (page: Page) => page.getByRole("dialog", { name: /Review/ }).first()

test("the person's task is their message, and Vector's instructions wait in a closed row without folders", async ({
  page,
}) => {
  await open(page, {})
  const message = page.locator('[data-component="user-message"]')
  await expect(message.locator('[data-slot="user-message-text"]')).toHaveText(TASK)
  const instructions = message.locator('[data-slot="user-message-brief-text"]')
  await expect(instructions).toBeHidden()
  await message.getByText("Instructions Vector added", { exact: true }).click()
  await expect(instructions).toBeVisible()
  await expect(instructions).toContainText("Inspect the repository before editing.")
  await expect(instructions).not.toContainText("/home/")
})

test("in today's design the message is as it was", async ({ page }) => {
  await open(page, {}, { on: false })
  await expect(page.locator('[data-component="user-message"]')).toContainText("Parallel Workspace engineering agent")
  await expect(page.getByText("Instructions Vector added")).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
})

test("an agent ready for review has no box that refuses, and leads to Review & merge in its line, header and menu", async ({
  page,
}) => {
  await open(page, {})
  await expect(notice(page)).toContainText("its changes wait for your review")
  await expect(box(page)).toHaveCount(0)
  await expect(page.locator('[data-chip="mode"]')).toHaveCount(0)
  await notice(page).getByRole("button", { name: "Review & merge" }).click()
  await expect(review(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(review(page)).toHaveCount(0)
  await header(page).getByRole("button", { name: "Review & merge" }).click()
  await expect(review(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(review(page)).toHaveCount(0)
  const row = page.locator(`[data-vxs-key="${CHAT}"]`).first()
  await row.hover()
  await row.getByRole("button", { name: /^More for/ }).click()
  await page.getByRole("menuitem", { name: "Review & merge" }).click()
  await expect(review(page)).toBeVisible()
})

test("an agent's row says that it is ready, and leads to Review & merge, also from another page", async ({ page }) => {
  await open(page, { status: "editing", changedFilesCount: 0 }, { every: true })
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "New session", exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(CHAT))
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Show 10 more" }).click()
  const row = page.locator(`[data-vxs-key="${CHAT}"]`).first()
  await expect(row).toBeVisible()
  await expect(row).not.toHaveAttribute("data-state", "ready")
  // The agent ends while another page is open, and the desktop says that something changed, over and over.
  await page.evaluate(() => {
    const fake = window as unknown as { agentSession: { record: object }; tell: () => void; lists: number }
    Object.assign(fake.agentSession.record, { status: "needs review", changedFilesCount: 2, revision: 90 })
    fake.lists = 0
    Array.from({ length: 50 }, fake.tell)
  })
  await expect(row).toHaveAttribute("data-state", "ready")
  expect(await page.evaluate(() => (window as unknown as { lists: number }).lists)).toBeLessThanOrEqual(2)
  await row.hover()
  await row.getByRole("button", { name: /^More for/ }).click()
  await page.getByRole("menuitem", { name: "Review & merge" }).click()
  await expect(page).toHaveURL(new RegExp(`/session/${CHAT}`))
  await expect(review(page)).toBeVisible()
  // Closed, it does not come back.
  await page.keyboard.press("Escape")
  await expect(review(page)).toHaveCount(0)
  await expect(notice(page)).toContainText("its changes wait for your review")
})

/** From a page without a session, by the menu of the agent's row. */
async function reviewFromElsewhere(page: Page) {
  const sidebar = page.locator("[data-vxs-sidebar]")
  await sidebar.getByRole("button", { name: "New session", exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(CHAT))
  await sidebar.getByRole("button", { name: "Show 10 more" }).click()
  const row = page.locator(`[data-vxs-key="${CHAT}"]`).first()
  await row.hover()
  await row.getByRole("button", { name: /^More for/ }).click()
  await page.getByRole("menuitem", { name: "Review & merge" }).click()
}

for (const where of ["in the repository", "in a folder of it"])
  test(`the review opens from another page also when its agent's task, opened ${where}, was not loaded`, async ({
    page,
  }) => {
    const folder = `${boardRecord.sourcePath}/packages/app`
    const inside = where === "in a folder of it"
    await open(page, { parentSessionId: "ses_old", ...(inside ? { openedPath: folder } : {}) }, { every: true })
    await page.route(/\/session\/ses_old(?:\?|$)/, (route) =>
      route.fulfill({ json: task(inside ? folder : boardRecord.sourcePath), headers: CORS }),
    )
    await reviewFromElsewhere(page)
    await expect(page).toHaveURL(new RegExp(`/session/${CHAT}`))
    await expect(review(page)).toBeVisible()
  })

test("the review of an agent whose task is gone is refused in one notice, on the page where it was asked for", async ({
  page,
}) => {
  await open(page, { parentSessionId: "ses_old" }, { every: true })
  await page.route(/\/session\/ses_old(?:\?|$)/, (route) =>
    route.fulfill({ status: 404, json: { name: "NotFoundError", data: { message: "No session" } }, headers: CORS }),
  )
  await reviewFromElsewhere(page)
  await expect(page.getByText("The session this agent was started from can't be opened", { exact: true })).toHaveCount(
    1,
  )
  await expect(page).not.toHaveURL(new RegExp(CHAT))
  await expect(review(page)).toHaveCount(0)
})

for (const by of ["for its review", "from its card"])
  test(`whoever goes on to another page while an agent is being opened ${by} stays there`, async ({ page }) => {
    await open(page, {}, { every: true })
    await page.evaluate(() => {
      const asked = Promise.withResolvers<void>()
      const answer = Promise.withResolvers<boolean>()
      Object.assign((window as unknown as { api: object }).api, {
        pathExists: () => {
          asked.resolve()
          return answer.promise
        },
      })
      Object.assign(window, { asked: asked.promise, answer: () => answer.resolve(true) })
    })
    if (by === "for its review") await reviewFromElsewhere(page)
    if (by === "from its card") {
      await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').press("Enter")
      await page.getByRole("menuitem", { name: "Agent Dashboard" }).click()
      await page.locator(`[data-agent="${WORKSPACE_ID}"]`).click()
    }
    await page.evaluate(() => (window as unknown as { asked: Promise<void> }).asked)
    await page.locator('[data-vxs-part="sidebar-verbs"]').getByText("Automations", { exact: true }).click()
    await expect(page).toHaveURL(/automations/)
    await page.evaluate(() => (window as unknown as { answer: () => void }).answer())
    await page.waitForTimeout(1_000)
    await expect(page).toHaveURL(/automations/)
    await expect(review(page)).toHaveCount(0)
  })

test("from another page a worker of a coordinated run is reviewed with its run", async ({ page }) => {
  await open(
    page,
    { parentSessionId: "swarm:run_1", swarmRole: "worker", swarmRunId: "run_1" },
    {
      every: true,
      runs: [coordinatedRun("run_2", "Another run"), coordinatedRun("run_1", "News page run", WORKSPACE_ID)],
    },
  )
  const sidebar = page.locator("[data-vxs-sidebar]")
  await sidebar.getByRole("button", { name: "New session", exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(CHAT))
  await sidebar.getByRole("button", { name: "Show 10 more" }).click()
  const row = page.locator(`[data-vxs-key="${CHAT}"]`).first()
  await row.hover()
  await row.getByRole("button", { name: /^More for/ }).click()
  await page.getByRole("menuitem", { name: "Review & merge" }).click()
  const drawer = page.getByRole("dialog", { name: "Coordinated runs" })
  await expect(drawer.getByRole("button", { name: /^News page run/ })).toHaveAttribute("aria-current", "true")
  await expect(page).toHaveURL(new RegExp(`/session/${CHAT}`))
})

test("a failed agent says so in the header, clear of the time, and Run again opens its new chat", async ({ page }) => {
  await open(
    page,
    { status: "failed", changedFilesCount: 0, changedFiles: [], diff: "", error: "Model unavailable" },
    { error: "Model unavailable: scripted/test-model" },
  )
  await expect(header(page).locator('[data-vxs-part="header-status"]')).toHaveText("Failed")
  const card = page.locator('[data-timeline-row="Error"] [data-component="vxs-turn-error"]')
  await page.locator('[data-component="user-message"]').hover()
  const [time, error] = await Promise.all([
    page.locator('[data-slot="user-message-copy-wrapper"]').boundingBox(),
    card.boundingBox(),
  ])
  expect(time!.y + time!.height).toBeLessThanOrEqual(error!.y)
  await page.evaluate(() => {
    const fake = window as unknown as {
      agentSession: { record: Record<string, unknown> }
      api: { parallelWorkspaces: Record<string, unknown> }
    }
    fake.api.parallelWorkspaces.run = async (id: string) => {
      const record = fake.agentSession.record
      Object.assign(record, { status: "queued", revision: Number(record.revision) + 1, ran: id })
      setTimeout(
        () =>
          Object.assign(record, {
            status: "editing",
            agentSessionId: "ses_installer",
            revision: Number(record.revision) + 1,
          }),
        500,
      )
      return structuredClone(record)
    }
  })
  await notice(page).getByRole("button", { name: "Run again" }).click()
  await expect(page).toHaveURL(/\/session\/ses_installer/)
  await expect(notice(page)).toContainText("without asking you first")
  await expect(notice(page).getByRole("button", { name: "Stop" })).toBeVisible()
})

test("until the desktop has said which agent this is, no box stands there that would take words and vanish", async ({
  page,
}) => {
  await open(page, { isolatedPath: OWN }, { held: true })
  await page.waitForTimeout(1_000)
  await expect(box(page)).toHaveCount(0)
  await expect(notice(page)).toHaveCount(0)
  await page.evaluate(() => (window as unknown as { answerList: () => void }).answerList())
  await expect(notice(page)).toContainText("its changes wait for your review")
})

for (const width of [744, 900])
  test(`in a window ${width} wide, nothing in the header of an agent to review is cut off or lies over another`, async ({
    page,
  }) => {
    await open(page, {}, { width })
    await expect(header(page).getByRole("button", { name: "Review & merge" })).toBeVisible()
    const found = await header(page).evaluate((node) => {
      const parts = [
        ...node.querySelectorAll<HTMLElement>(
          'button, [data-vxs-part="header-title"], [data-vxs-part="header-status"]',
        ),
      ]
        .filter((part) => part.checkVisibility() && part.getBoundingClientRect().width > 0)
        .map((part) => {
          const box = part.getBoundingClientRect()
          return {
            name: part.getAttribute("data-vxs-part") ?? part.getAttribute("data-vxs-tool") ?? part.innerText,
            left: Math.round(box.left),
            right: Math.round(box.right),
          }
        })
        .sort((a, b) => a.left - b.left)
      return { parts, left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right }
    })
    await page.screenshot({
      path: test.info().outputPath(`header-${width}.png`),
      clip: { x: 0, y: 0, width, height: 90 },
    })
    const say = JSON.stringify(found)
    expect(found.parts.at(-1)!.right, say).toBeLessThanOrEqual(found.right)
    found.parts
      .slice(1)
      .forEach((part, index) => expect(part.left, say).toBeGreaterThanOrEqual(found.parts[index]!.right))
    const title = found.parts.find((part) => part.name === "header-title")!
    expect(title.right - title.left, say).toBeGreaterThan(40)
    // The branch button says what it is: its name, or its icon where that has no room.
    const branch = header(page).locator('[data-vxs-part="branch-chip"]')
    await expect(branch.locator('[data-slot="glyph"]')).toBeVisible({ visible: width === 744 })
    await expect(branch.locator('[data-slot="label"]')).toBeVisible({ visible: width === 900 })
  })

test("Stop in the chat leaves the agent stopped, and says that its changes are kept", async ({ page }) => {
  await open(page, { status: "editing" })
  await notice(page).getByRole("button", { name: "Stop" }).click()
  await expect(notice(page)).toContainText(
    "Its changes are kept in its workspace, and running it again goes on from them.",
  )
  await expect(notice(page).getByRole("button", { name: "Run again" })).toBeVisible()
  await expect(notice(page).getByRole("button", { name: "Review & merge" })).toBeVisible()
  const calls = await page.evaluate(() =>
    (window as unknown as { agentSession: { calls: { method: string }[] } }).agentSession.calls.map(
      (call) => call.method,
    ),
  )
  expect(calls.slice(calls.indexOf("stop"))).toContain("refresh")
})

for (const cutShort of ["failed", "stopped"] as const)
  test(`an agent that ${cutShort === "failed" ? "failed" : "was stopped"} with changes still says so once they are read, and can run again`, async ({
    page,
  }) => {
    await open(page, { status: "needs review", cutShort })
    await expect(notice(page)).toHaveAttribute("data-agent-state", cutShort)
    await expect(notice(page)).toContainText("Its changes are kept in its workspace")
    await expect(notice(page).getByRole("button", { name: "Run again" })).toBeVisible()
    await expect(notice(page).getByRole("button", { name: "Review & merge" })).toBeVisible()
  })

test("an agent whose merge was refused is still done: its work waits for review, and nothing runs again", async ({
  page,
}) => {
  await open(page, { status: "failed", mergeFailure: "conflict", error: "auth.ts has a conflict" })
  await expect(notice(page)).toHaveAttribute("data-agent-state", "review")
  await expect(notice(page).getByRole("button", { name: "Review & merge" })).toBeVisible()
  await expect(notice(page).getByRole("button", { name: "Run again" })).toHaveCount(0)
})

test("a failed agent says why", async ({ page }) => {
  const reason = "Spend limit reached: $0.42 spent today against the limit of $0.40."
  await open(page, { status: "failed", changedFilesCount: 0, changedFiles: [], diff: "", error: reason })
  await expect(notice(page)).toContainText("Run it again")
  await expect(notice(page).getByText(reason, { exact: true })).toBeVisible()
})

test("a task of a coordinated run is not run by itself: its line opens the run", async ({ page }) => {
  await open(
    page,
    {
      status: "failed",
      parentSessionId: "swarm:run_1",
      swarmRole: "worker",
      swarmRunId: "run_1",
      error: "Model unavailable",
    },
    { runs: [coordinatedRun("run_2", "Another run"), coordinatedRun("run_1", "News page run", WORKSPACE_ID)] },
  )
  await expect(notice(page)).toContainText("Its coordinated run can take up the task again")
  await expect(notice(page).getByRole("button", { name: "Run again" })).toHaveCount(0)
  await expect(notice(page).getByRole("button", { name: "Review & merge" })).toHaveCount(0)
  await notice(page).getByRole("button", { name: "Open run" }).click()
  const drawer = page.getByRole("dialog", { name: "Coordinated runs" })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole("button", { name: /^News page run/ })).toHaveAttribute("aria-current", "true")
})

test("an agent that cannot run again says why in the desktop's own words", async ({ page }) => {
  await open(page, { status: "failed", changedFilesCount: 0, changedFiles: [], diff: "", error: "Model unavailable" })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { parallelWorkspaces: { run: () => Promise<never> } } }).api
    api.parallelWorkspaces.run = () =>
      Promise.reject(new Error("Error invoking remote method 'parallel-workspaces-run': Error: The disk is full."))
  })
  await notice(page).getByRole("button", { name: "Run again" }).click()
  await expect(page.getByText("The disk is full.", { exact: true })).toBeVisible()
})

test("the earlier chat of an agent that ran again takes no message", async ({ page }) => {
  await open(page, { isolatedPath: OWN, agentSessionId: "ses_installer" }, { held: true })
  await page.evaluate(() => (window as unknown as { answerList: () => void }).answerList())
  await expect(notice(page)).toHaveText(
    "An agent wrote this chat, and it cannot be continued here. For more work, start a new session.",
  )
  await expect(box(page)).toHaveCount(0)
})

test("opened from the sidebar, an agent's chat knows its agent too", async ({ page }) => {
  await open(page, { isolatedPath: OWN }, { held: true, sidebar: true })
  await page.evaluate(() => (window as unknown as { answerList: () => void }).answerList())
  await expect(notice(page)).toContainText("its changes wait for your review")
  await expect(box(page)).toHaveCount(0)
})
