import type { Page } from "@playwright/test"
import { openSidebarEntry, signature } from "../../utils/app"
import { expect, newProject, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"
import { engineJSON, rootSession, token, type SessionInfo } from "./support"

// Feature 29: the Agent Dashboard (sidebar, Repository tools; the More menu in the new design). It shows the desktop's
// Parallel workspace records and team conversations, which only the desktop shell keeps (window.api.parallelWorkspaces,
// window.api.agentTeams). The first test drives the web app as it ships: no desktop, so no agents. The second gives the
// page a stand-in for that desktop bridge, whose records point at real sessions of the real engine, to drive the
// dashboard's own grouping, conflict, search and open behaviour; the desktop's real records are covered by its own
// tests (see parallel.spec.ts).
// The dashboard sits in a task's sidebar, so each test opens a task first.

/** Opens the Agent Dashboard from the sidebar: a button in the old design, a row of the More menu in the new one. */
async function openDashboard(page: Page) {
  const entry = { name: "Agent Dashboard", exact: true }
  await openSidebarEntry(page, page.getByRole("button", entry).or(page.getByRole("menuitem", entry)))
  // A sheet over the task in the old design, a place of its own in the new one.
  const dashboard = page
    .getByRole("dialog", { name: "Agent Dashboard" })
    .or(page.getByRole("region", { name: "Agent Dashboard", exact: true }))
  await expect(dashboard).toBeVisible()
  return dashboard
}

test("in the browser the Agent Dashboard opens empty and closes", async ({ page, model }) => {
  const ask = token("task")
  await model.queue({ match: ask, text: "The task is open." })
  await openProject(page, await newProject("dashboard-empty"))
  await newSession(page)
  await sendPrompt(page, `${ask}: open a task`)
  await waitForReply(page, "The task is open.")
  const dashboard = await openDashboard(page)
  await expect(dashboard.getByRole("heading", { name: "Agent Dashboard", level: 1 })).toBeVisible()
  await expect(dashboard).toContainText("No agents yet")
  await expect(dashboard).toContainText("Start an isolated workspace and its live status will appear here.")
  // The new design counts agents only once there are some.
  if (!(await signature(page))) await expect(dashboard).toContainText("0 agents")
  await dashboard.getByRole("button", { name: "Close Agent Dashboard", exact: true }).click()
  await expect(dashboard).toBeHidden()
  // Escape closes it too.
  await openDashboard(page)
  await page.keyboard.press("Escape")
  await expect(dashboard).toBeHidden()
})

type Fake = { project: string; sessions: Record<string, string> }

test("with a desktop's workspace records the dashboard groups agents, flags a shared file, searches and opens one", async ({
  page,
  model,
}) => {
  const project = await newProject("dashboard-records")
  const ask = token("main")
  await model.queue({ match: ask, text: "The main task is open." })
  // Real sessions in the project, as the desktop starts one per workspace.
  const create = (title: string) =>
    engineJSON<SessionInfo>(`/session?directory=${encodeURIComponent(project)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title }),
    })
  const sessions = {
    lexer: (await create("Lexer workspace")).id,
    parser: (await create("Parser workspace")).id,
    docs: (await create("Docs workspace")).id,
  }
  const fake: Fake = { project, sessions }
  // The stand-in joins the page only once a task is open, as the desktop's records belong to a task: Home and Add
  // repository stay the browser's own.
  await page.addInitScript((input: Fake) => {
    if (!location.pathname.includes("/session/")) return
    const now = new Date().toISOString()
    const record = (id: string, name: string, extra: Record<string, unknown>) => ({
      id,
      name,
      runtime: "vector",
      provider: "scripted",
      model: "test-model",
      sourcePath: input.project,
      // Where the desktop would have made the agent's worktree; nothing reads it here.
      isolatedPath: `${input.project}-agents/${id}`,
      isolation: "git-worktree",
      createdAt: now,
      lastActivityAt: now,
      riskLevel: "low",
      estimatedCost: "$0.00",
      finalSummary: "",
      mergeState: "none",
      logs: [],
      terminalOutput: [],
      browserResults: [],
      diff: "",
      progress: 40,
      lastAction: "Working",
      ...extra,
    })
    const records = [
      record("pw-lexer", "Lexer agent", {
        taskPrompt: "Rewrite the lexer",
        status: "editing",
        agentSessionId: input.sessions.lexer,
        changedFiles: ["src/shared.ts", "src/lexer.ts"],
        changedFilesCount: 2,
        teamId: "team-parsers",
      }),
      record("pw-parser", "Parser agent", {
        taskPrompt: "Rewrite the parser",
        status: "needs review",
        agentSessionId: input.sessions.parser,
        changedFiles: ["src/shared.ts", "src/parser.ts"],
        changedFilesCount: 2,
        progress: 100,
        teamId: "team-parsers",
      }),
      record("pw-docs", "Docs agent", {
        taskPrompt: "Document the grammar",
        status: "failed",
        error: "The docs build failed.",
        agentSessionId: input.sessions.docs,
        changedFiles: ["docs/grammar.md"],
        changedFilesCount: 1,
      }),
    ]
    const team = {
      id: "team-parsers",
      name: "Parser team",
      topology: "mesh",
      sourcePath: input.project,
      members: ["pw-lexer", "pw-parser"],
      createdAt: now,
      messages: [
        {
          id: "m1",
          fromWorkspaceId: "pw-lexer",
          fromName: "Lexer agent",
          text: "I renamed Token to LexToken in src/shared.ts.",
          createdAt: now,
        },
        {
          id: "m2",
          fromWorkspaceId: "pw-parser",
          fromName: "Parser agent",
          toWorkspaceId: "pw-lexer",
          text: "Thanks, the parser uses LexToken now.",
          createdAt: now,
        },
      ],
    }
    const scoped = (scope?: { sourcePath?: string; parentSessionId?: string }) =>
      records.map((item) => ({ ...item, parentSessionId: scope?.parentSessionId }))
    const refused = () => Promise.reject(new Error("Not available in the acceptance stand-in"))
    Object.defineProperty(window, "api", {
      configurable: true,
      value: {
        parallelWorkspaces: {
          list: async (scope?: { sourcePath?: string; parentSessionId?: string }) => scoped(scope),
          refresh: async (id: string) => scoped().find((item) => item.id === id),
          create: refused,
          run: refused,
          followUp: refused,
          stop: refused,
          merge: refused,
          mainDiff: async () => "",
          pullRequest: refused,
          mergeSelection: refused,
          discard: refused,
          remove: refused,
        },
        agentTeams: {
          list: async () => [team],
          get: async () => team,
        },
      },
    })
  }, fake)

  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: open the main task`)
  await waitForReply(page, "The main task is open.")
  const root = await rootSession(model)
  // Reopened, the task's page has the stand-in, and the app loads the task's workspace records from it.
  await page.reload()
  await expect(page).toHaveURL(new RegExp(`/session/${root}`))
  const dashboard = await openDashboard(page)
  await expect(dashboard).toContainText("3 agents")

  // Grouped by where each stands. The new design names an agent by its task, and says its look rather than its state.
  const design = await signature(page)
  const lexer = design ? "Open Rewrite the lexer, Running" : "Open Lexer agent: Rewrite the lexer, Editing"
  const parser = design ? "Open Rewrite the parser, Needs you" : "Open Parser agent: Rewrite the parser, Needs Review"
  const docs = design ? "Open Document the grammar, Failed" : "Open Docs agent: Document the grammar, Failed"
  const agent = (name: string) => dashboard.getByRole("button", { name, exact: true })
  const column = (name: string) => dashboard.getByRole("region", { name })
  await expect(column("Running").getByRole("button", { name: lexer, exact: true })).toBeVisible()
  await expect(column("Needs you").getByRole("button", { name: parser, exact: true })).toBeVisible()
  await expect(column("Needs you").getByRole("button", { name: docs, exact: true })).toBeVisible()

  // Two live agents hold the same file.
  const conflicts = dashboard.getByRole("region", { name: "File conflicts" })
  await expect(conflicts).toContainText("Two agents are editing the same file")
  await expect(conflicts).toContainText("src/shared.ts · Lexer agent, Parser agent")

  // The team's agents messaged each other, and the dashboard shows the conversation: the new design opens it itself.
  const team = dashboard.getByText("Parser team")
  if (design) await expect(team).toBeVisible()
  else await team.click()
  await expect(dashboard).toContainText("I renamed Token to LexToken in src/shared.ts.")
  await expect(dashboard).toContainText("Thanks, the parser uses LexToken now.")

  // Search narrows the board.
  const search = dashboard.getByLabel("Search agents", { exact: true })
  await search.fill("grammar")
  await expect(agent(docs)).toBeVisible()
  await expect(agent(lexer)).toHaveCount(0)
  await search.fill("")
  await expect(agent(lexer)).toBeVisible()

  // Opening an agent closes the dashboard and shows its session.
  await agent(parser).click()
  await expect(dashboard).toBeHidden()
  await expect(page).toHaveURL(new RegExp(`/session/${sessions.parser}`))
})
