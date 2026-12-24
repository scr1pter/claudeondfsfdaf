import {
  expect,
  messagesOf,
  newProject,
  newSession,
  openProject,
  restartEngine,
  test,
  textOf,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import {
  answerAskOf,
  engineJSON,
  openSessionID,
  pickMode,
  PROMPT,
  QUESTION,
  QUOTE_1,
  QUOTE_2,
  researchDetail,
  researchRuns,
  researchTurns,
  sendResearch,
  startResearchBridge,
  startWeb,
  SUBQUESTIONS,
  type ResearchBridge,
  type Web,
} from "./support"

// Feature 47: Deep research in the app, from the composer's mode and chips to the plan card, the reads, the cited
// report, the Sources tab, the citation judge and "Keep this format". The research browsers' search is the desktop's,
// stood in for by startResearchBridge, whose results are the fake web's pages on *.web.test. The engine reads those
// pages itself over HTTP: its test-only strict egress mode (VECTOR_TEST_EGRESS, read only in a source checkout) pins
// web.test to 127.0.0.1 and treats it as public, as the engine's own research tests do, and refuses every other host.

const state: { web?: Web; bridge?: ResearchBridge } = {}
const web = () => state.web!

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

const plan = (input: Record<string, unknown> = {}) => ({
  tools: [
    {
      name: "research_plan",
      input: { question: QUESTION, subquestions: SUBQUESTIONS, scope: "web", depth: "focused", ...input },
    },
  ],
})

test("a Focused run: chips, the plan card's edit, the reads, the cited report, Sources and Keep this format", async ({
  page,
  model,
}) => {
  const edited = "How large were the savings in Nordic homes?"
  const project = await newProject("research-focused")
  await model.queue(plan({ format: "brief" }), ...researchTurns(web(), [SUBQUESTIONS[0], edited]), {
    text: "The report is saved: Nordic bills fell by 30 to 45 percent [N2].",
  })
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Deep research")
  await expect(page.getByText("What should Vector research?").filter({ visible: true }).first()).toBeVisible()
  const chips = page.locator('[data-component="research-chips"]').filter({ visible: true }).first()
  await chips.getByRole("button", { name: /^Depth/ }).click()
  await page.getByRole("group", { name: "Depth", exact: true }).getByRole("button", { name: /^Focused/ }).click()
  await chips.getByRole("button", { name: /^Sources/ }).click()
  await page.getByRole("group", { name: "Sources", exact: true }).getByRole("button", { name: "Web only" }).click()
  await expect(chips).toContainText("Focused")
  await expect(chips).toContainText("Web only")
  // The scripted model is served from this computer with no price, so the run's cap is research's step cap.
  await expect(chips).toContainText("Local · 80 steps")
  await sendResearch(page, PROMPT)
  const sessionID = await openSessionID(page)

  // The plan card shows the plan as Vector will run it; the user rewrites a sub-question and starts.
  const card = page.locator('[data-component="research-plan-card"]')
  await expect(card).toBeVisible()
  await expect(card.getByLabel("Question", { exact: true })).toHaveValue(QUESTION)
  await expect(card.getByLabel("Sub-question 2", { exact: true })).toHaveValue(SUBQUESTIONS[1])
  await card.getByLabel("Sub-question 2", { exact: true }).fill(edited)
  // Nothing was searched or read before the plan was approved.
  expect(state.bridge!.searches()).toEqual([])
  await card.getByRole("button", { name: "Start", exact: true }).click()

  // Reading the web asks once for the run.
  const read = await answerAskOf(page, project, "research_read", "once")
  await waitForReply(page, "The report is saved: Nordic bills fell by 30 to 45 percent")

  // The report card: its title, and citations that name their source and carry the quote.
  const report = page.locator('[data-component="research-report"]')
  await expect(report).toBeVisible()
  await expect(report).toContainText("Heat pump savings in cold climates")
  const n1 = report.locator('[data-component="research-citation"][data-note="N1"]').first()
  await expect(n1).toContainText("S1")
  await expect(n1).toHaveAttribute("title", new RegExp(QUOTE_1.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))

  // The run as the engine stored it: the edited plan, the two pages read, the two quoted notes and the report.
  const runs = await researchRuns(project)
  expect(runs.map((item) => item.session_id), "the sessions of the project's stored research runs").toContain(sessionID)
  const run = runs.find((item) => item.session_id === sessionID)!
  expect(read.patterns).toEqual([run.id])
  const detail = await researchDetail(project, run.id)
  expect(detail.run).toMatchObject({ question: QUESTION, depth: "focused", scope: "web", searches: 1 })
  expect(detail.run.plan?.subquestions).toEqual([SUBQUESTIONS[0], edited])
  expect(detail.sources.map((source) => [source.id, source.status, source.title])).toEqual([
    ["S1", "read", "How heat pumps cut heating bills in cold climates"],
    ["S2", "read", "Nordic field trials of heat pumps"],
  ])
  expect(detail.notes.map((note) => [note.id, note.source, note.quote])).toEqual([
    ["N1", "S1", QUOTE_1],
    ["N2", "S2", QUOTE_2],
  ])
  expect(detail.report).toContain("Heat pump savings in cold climates")

  // The search went to the desktop's research browser; the engine itself fetched both pages from the fake web.
  expect(state.bridge!.searches().map((call) => call.body.query)).toEqual([
    "heat pump heating bills cold climate field study",
  ])
  const fetched = web().hits().filter((hit) => hit.site === "article" || hit.site === "journal")
  expect(fetched.map((hit) => `${hit.method} ${hit.site}${hit.path}`)).toEqual(
    expect.arrayContaining(["GET article/", "GET journal/heat-pumps"]),
  )
  // The model read the page's words in the first read's result.
  const chats = await model.chats()
  const afterRead = chats.find((chat) => textOf(messagesOf(chat.body).at(-1)).includes("412 homes"))
  expect(afterRead).toBeDefined()

  // The Sources tab lists the search and each source with the note it backs.
  await report.getByRole("button", { name: "Sources", exact: true }).click()
  const sources = page.locator('[data-component="research-sources"]')
  await expect(sources).toBeVisible()
  await expect(sources).toContainText("1 search so far")
  const row = sources.locator('[data-slot="research-source"]', { hasText: "How heat pumps cut heating bills" })
  await expect(row).toContainText("read")
  await expect(row).toContainText(`N1: ${QUOTE_1}`)
  await expect(sources.locator('[data-slot="research-source"]', { hasText: "Nordic field trials" })).toBeVisible()

  // Keep this format saves the run's format as a personal preference.
  await report.getByRole("button", { name: "Keep this format", exact: true }).click()
  await expect(page.getByText("Vector will keep this format for research").first()).toBeVisible()
  const kept = await engineJSON<{ entries: { kind: string; text: string; status: string }[] }>("/memory", {
    directory: project,
    scope: "personal",
    filter: "active",
  })
  expect(kept.entries.filter((entry) => entry.text === "Always write research reports as a brief")).toHaveLength(1)

  // The next plan carries it, marked as the user's preference.
  await model.queue(plan(), { text: "Stopped as you asked." })
  // A repository remembers Deep research as its last mode, so its next new session opens ready to research, without
  // picking it again (and without the "Ask anything" composer newSession waits for).
  await openProject(page, project)
  await page.getByRole("region", { name: "Recent sessions" }).getByRole("button", { name: "New session" }).click()
  await expect(page.getByText("What should Vector research?").filter({ visible: true }).first()).toBeVisible()
  await sendResearch(page, "Research what heat pumps cost to run in Norway.")
  const next = page.locator('[data-component="research-plan-card"]')
  await expect(next).toBeVisible()
  const format = next.locator('[data-slot="research-field"]', {
    has: page.getByRole("group", { name: "Format", exact: true }),
  })
  await expect(format.getByRole("button", { name: "Brief", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(format).toContainText("From your preferences")
  await next.getByRole("button", { name: "Cancel", exact: true }).click()
  await waitForIdle(page)
})

test("a Deep run asks the citation judge, which checks each cited note", async ({ page, model }) => {
  const project = await newProject("research-deep")
  // The judge offers no tools, so the model server answers it with the helper reply.
  await model.setHelper({ text: "N1: supported: the quote states it.\nN2: supported: the quote states it." })
  await model.queue(plan({ depth: "deep" }), ...researchTurns(web(), SUBQUESTIONS), {
    text: "The report is saved: bills fell by 30 to 45 percent [N2].",
  })
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Deep research")
  const chips = page.locator('[data-component="research-chips"]').filter({ visible: true }).first()
  await chips.getByRole("button", { name: /^Depth/ }).click()
  await page.getByRole("group", { name: "Depth", exact: true }).getByRole("button", { name: /^Deep/ }).click()
  await expect(chips).toContainText("Local · 240 steps")
  await chips.getByRole("button", { name: /^Sources/ }).click()
  await page.getByRole("group", { name: "Sources", exact: true }).getByRole("button", { name: "Web only" }).click()
  await sendResearch(page, PROMPT)
  const sessionID = await openSessionID(page)

  const card = page.locator('[data-component="research-plan-card"]')
  await expect(card).toBeVisible()
  await card.getByRole("button", { name: "Start", exact: true }).click()
  await answerAskOf(page, project, "research_read", "once")
  await waitForReply(page, "The report is saved: bills fell by 30 to 45 percent")

  // The judge ran as a subagent of the run's session and its verdicts are saved on the notes.
  await expect(transcript(page).getByText("Check the citations").first()).toBeVisible()
  const runs = await researchRuns(project)
  expect(runs.map((item) => item.session_id), "the sessions of the project's stored research runs").toContain(sessionID)
  const run = runs.find((item) => item.session_id === sessionID)!
  await expect
    .poll(async () => (await researchDetail(project, run.id)).notes.map((note) => [note.id, note.verdict]))
    .toEqual([
      ["N1", "supported"],
      ["N2", "supported"],
    ])
  expect((await researchDetail(project, run.id)).run.depth).toBe("deep")
  const briefs = (await model.hits()).filter((hit) => hit.kind === "helper" && hit.parent === sessionID)
  expect(briefs.length).toBeGreaterThan(0)
  expect(JSON.stringify(briefs[0].body.messages)).toContain(QUOTE_1)
  await waitForIdle(page)
})
