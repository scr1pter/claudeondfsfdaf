import type { Page } from "@playwright/test"
import {
  expect,
  messagesOf,
  type ModelServer,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  textOf,
  waitForReply,
} from "../helpers"
import {
  answerAskOf,
  openSessionID,
  QUESTION,
  QUOTE_1,
  researchDetail,
  researchRuns,
  researchTurns,
  startResearchBridge,
  startWeb,
  SUBQUESTIONS,
  type ResearchBridge,
  type Web,
} from "./support"

// Feature 48: research the build agent hands off. The build agent calls its `research` tool; a research lead runs as
// its subagent (plan approved on its own, search, reads, notes, report) and its answer comes back as the tool's result.
// The same stand-ins as deep-research.spec.ts: the desktop's research search, and the fake web the engine reads under
// its test-only strict egress mode.

const state: { web?: Web; bridge?: ResearchBridge } = {}

test.beforeAll(async () => {
  state.web = await startWeb()
  state.bridge = await startResearchBridge(state.web)
  await restartEngine({
    env: {
      VECTOR_BROWSER_BRIDGE_URL: state.bridge.url,
      VECTOR_BROWSER_BRIDGE_TOKEN: state.bridge.token,
      VECTOR_TEST_EGRESS: "strict",
      VECTOR_TEST_EGRESS_NAMES: "web.test",
    },
  })
})

test.afterAll(async () => {
  await restartEngine()
  await state.bridge?.close()
  await state.web?.close()
})

// The lead's prompt, as the research tool writes it (engine src/tool/research.ts): its turns answer only that.
const LEAD = "Plan the run with research_plan"
const ASK = "Find out how much heat pumps cut heating bills in cold climates, then tell me for the README"

async function delegate(page: Page, model: ModelServer) {
  const project = await newProject("research-handoff")
  await model.queue(
    { match: ASK, tools: [{ name: "research", input: { question: QUESTION, background: false } }] },
    {
      match: LEAD,
      tools: [
        {
          name: "research_plan",
          input: { question: QUESTION, subquestions: SUBQUESTIONS, scope: "web", depth: "focused" },
        },
      ],
    },
    ...researchTurns(state.web!, SUBQUESTIONS, LEAD),
    { match: LEAD, text: "Heating bills fell by 30 to 45 percent in Nordic field trials [N2]." },
    // The build's turn after the research tool returns. Its last user message may be the engine's quiet note that the
    // lead waited for the user's answer (task/attention.ts), so this reply matches no prompt: the lead's turns take
    // the LEAD replies queued before it.
    { text: "Research says heat pumps cut heating bills by 30 to 45 percent." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, ASK)
  const sessionID = await openSessionID(page)
  // The lead's reads ask once, from its own session, in the build session's dock.
  await answerAskOf(page, project, "research_read", "once")
  await waitForReply(page, "Research says heat pumps cut heating bills by 30 to 45 percent.")
  return { project, sessionID }
}

test("the build agent's research tool runs a research lead and gets its cited answer back", async ({ page, model }) => {
  const { project, sessionID } = await delegate(page, model)

  // The lead ran as the build session's subagent, with no plan card: its plan was approved on its own.
  const lead = (await model.hits()).filter((hit) => hit.kind === "chat" && hit.parent === sessionID)
  expect(lead.length).toBeGreaterThanOrEqual(7)
  await expect(page.locator('[data-component="research-plan-card"]')).toHaveCount(0)

  // The run is stored under the lead's session, with what it read and noted.
  const runs = await researchRuns(project)
  expect(runs.map((item) => item.session_id), "the sessions of the project's stored research runs").toContain(
    lead[0].session,
  )
  const run = runs.find((item) => item.session_id === lead[0].session)!
  const detail = await researchDetail(project, run.id)
  expect(detail.run).toMatchObject({ question: QUESTION, depth: "focused" })
  expect(detail.sources.map((source) => source.status)).toEqual(["read", "read"])
  expect(detail.notes.map((note) => note.quote)[0]).toBe(QUOTE_1)
  expect(detail.report).toContain("Heat pump savings in cold climates")
  expect(state.bridge!.searches().length).toBeGreaterThan(0)

  // The build agent got the lead's answer, with the note it rests on, as the research tool's result.
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  const results = messagesOf(chats[1].body).filter((message) => message.role === "tool")
  expect(results.map((message) => textOf(message)).join("\n")).toContain(
    "Heating bills fell by 30 to 45 percent in Nordic field trials [N2].",
  )
})

test("the build session offers the Sources tab for the research it delegated", async ({ page, model }) => {
  test.fail(
    true,
    "known: research#Sources tab for research the build agent delegated. Repro: a build session whose research tool " +
      "ran a research lead; open the side panel (the header's Changes button): no Sources tab, since hasResearch in " +
      "session-side-panel.tsx counts only the session's own research_* parts and the build session holds only the " +
      "`research` tool part.",
  )
  await delegate(page, model)
  await page.getByRole("button", { name: "Toggle review" }).filter({ visible: true }).first().click()
  await expect(page.getByRole("button", { name: "Close review panel" })).toBeVisible()
  await expect(page.getByRole("tab", { name: /Sources/ })).toBeVisible()
})
