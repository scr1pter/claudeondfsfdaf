// The Research board's session (U33): "Draft the Codium FAQ" in the vectordev.ai project, on top of the sidebar's data.
// `phase` is the board's `view`: a plan that waits for its answer, a run with three researchers at work, or a finished
// report. The engine's shapes are the ones recorded in e2e/regression/deep-research.spec.ts; the words are the board's.
// The files this wraps stay as they are.

import type { Page, Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { minutes, NOW, projects, type Scenario, type ScenarioOptions } from "./base"
import sidebar from "./sidebar"

export type ResearchPhase = "plan" | "running" | "report"
export type ResearchOptions = ScenarioOptions & {
  phase?: ResearchPhase
  /** The desktop's research browsers. Default true while the run works. */
  browsers?: boolean
  /** The lead has a browser of its own too, before the researchers' three. */
  leadBrowser?: boolean
  /** Someone the repository does not belong to. */
  guest?: boolean
  /** The turn was stopped. The store goes on calling the run `running`, as the engine's does. */
  stopped?: boolean
  /** The turn broke before a report. The store goes on calling the run `running` here too. */
  broken?: boolean
  /**
   * What works after the turn above: a fourth researcher, the judge that reads a finished report, or another question.
   * With "judged" that judge is done.
   */
  after?: "researcher" | "judge" | "judged" | "question"
  /** Vector did the run itself, without researchers. */
  alone?: boolean
  /** The lead ended its turn with its researchers in the background: still at work, or all back. */
  background?: "working" | "back"
  /** `research_report` was called with no run to save it to. */
  unsaved?: boolean
  /** Holds events the test sends while the page is open; each is taken once. */
  feed?: unknown[]
  /** The report is kept in the brain. Default true. */
  kept?: boolean
  /** The plan as the engine proposes it, over the board's. */
  plan?: Record<string, unknown>
  /** What the plan's card says about search, cost and preferences. */
  card?: Record<string, unknown>
  estimate?: string
  /** A title for the first source, for text that must never be read as markup. */
  sourceTitle?: string
  /** No Deep judge took part. */
  judge?: boolean
  /** Turns of the chat, sent as messages after the board's. */
  answer?: "cancel"
  /** What the person wrote back to a first plan; the one that waits is the second. */
  note?: string
}

export const RESEARCH_ID = "ses_faq"
export const RESEARCH_TITLE = "Draft the Codium FAQ"
export const RUN_ID = "run_codiumfaq1"
export const QUESTION = "What do people ask before choosing a Codium plan?"
export const PLAN_REQUEST = "que_research_plan"
export const researcherID = (number: number) => `ses_researcher${number}`

const site = projects.find((item) => item.id === "proj_site")!
const SUBS = ["Which limits confuse people most?", "What do they compare plans on?", "What do they ask after buying?"]
const PLAN = {
  question: QUESTION,
  subquestions: SUBS,
  scope: "web+brain",
  depth: "deep",
  prefer_domains: ["vectordev.ai", "github.com"],
  time_window: "Since 2025",
}
const CARD = {
  deep: false,
  search: { provider: "browser" },
  preferences: { prefer: [], avoid: [] },
  offline: false,
}
// The board's clock reads 11:14 when the plan starts and 11:23 when the report is written.
const clock = (time: string) => Date.parse(`2026-12-08T${time}:00.000Z`)

const SOURCES = [
  { title: "Does unused Codium carry over to next month?", site: "github.com", notes: ["Asks whether a share left on renewal day moves to the next month.", "Replies ask where to see what is left before renewal."] },
  { title: "Codium plans", site: "vectordev.ai", notes: ["Lists the models included in each plan.", "Says the percentage renews on the plan date."] },
  { title: "What does the Codium percentage count?", site: "github.com", notes: ["Reads “64% left” as 64 requests left.", "Asks what one percent covers on a long run."] },
  { title: "Choosing a Codium plan", site: "vectordev.ai", notes: ["Compares plans by the models they include first."] },
  { title: "Ran out of Codium a week before renewal", site: "github.com", notes: ["Ran out in the last week before renewal.", "Asks whether Vector warns before it runs out."] },
  { title: "Max and Ultra: what is the difference?", site: "github.com", notes: ["Asks whether Ultra adds models or only a larger share.", "A reply asks the same about Max."] },
  { title: "Codium runs out faster on long runs", site: "github.com", notes: ["Long runs with many tool calls use more of the month."] },
  { title: "Switching plans in the middle of a month", site: "github.com", notes: ["Asks what happens to the share left when switching plans."] },
  { title: "Where to see what is left", site: "vectordev.ai", notes: ["Shows where Settings › Usage lists what is left."] },
  { title: "Codium in the changelog", site: "vectordev.ai", notes: ["Notes when Codium plans and percentages shipped."] },
  { title: "Plan limits, explained", site: "vectordev.ai", notes: ["Explains that the percentage is a share of the month."] },
  { title: "Which models are in Plus?", site: "github.com", notes: ["Asks which models are in Plus.", "Asks whether free models count against Codium."] },
]
const address = (index: number) => `https://${SOURCES[index]!.site}/page-${index + 1}`

const NOTES = SOURCES.flatMap((source, index) => source.notes.map((claim) => ({ claim, source: `S${index + 1}` }))).map(
  (item, index) => ({
    id: `N${index + 1}`,
    subquestion: "1",
    claim: item.claim,
    source: item.source,
    quote: item.claim,
    stance: "supports",
    support: true,
    verdict: "supported",
    created_at: clock("11:20"),
  }),
)
const cite = (...sources: number[]) =>
  sources.map((number) => `\\[S${number}\\][^${NOTES.find((note) => note.source === `S${number}`)!.id}]`).join(" ")

export const reportText = [
  "# What people ask about Codium",
  `Before choosing a plan, people mostly ask what the monthly percentage means, which models each plan includes, and what happens when Codium runs out. ${cite(2, 3)}`,
  "## Which limits confuse people most?",
  "Confidence: High (Vector's estimate)",
  `People often read the percentage as a count of requests rather than a share of the month. Questions about running out gather in the last week before renewal. ${cite(3, 5, 11)}`,
  "## What do they compare plans on?",
  "Confidence: Medium (Vector's estimate)",
  `Which models each plan includes comes first, then whether Max and Ultra differ beyond a larger share of the month. ${cite(2, 4, 6)}`,
  "## What do they ask after buying?",
  "Confidence: Medium (Vector's estimate)",
  `Whether unused Codium carries over, what happens when they switch plans mid-month, and where to see what is left. ${cite(1, 8, 9)}`,
  "## Sources",
  `| | Source | Site | Status | Signals |\n|---|---|---|---|---|\n${SOURCES.map((source, index) => `| S${index + 1} | [${source.title}](${address(index)}) | ${source.site} | Read | |`).join("\n")}`,
  NOTES.map((note) => `[^${note.id}]: "${note.quote}" (${note.source})`).join("\n"),
].join("\n\n")

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

export function withResearch(inner: Scenario, options: ResearchOptions = {}): Scenario {
  const phase = options.phase ?? "running"
  const working = phase === "running" && !options.stopped && !options.broken
  // The finished run is today's: the report's pane names the time alone, as the board does.
  const at = (time: string) => clock(time) + (phase === "report" ? 24 * 60 * 60_000 : 0)
  const plan = { ...PLAN, ...options.plan }
  const model = { providerID: "vector-plan", modelID: "vector/codium-auto", variant: "medium" }
  const row = (id: string, title: string, rest: Record<string, unknown> = {}) => ({
    id,
    slug: id.replace("ses_", ""),
    projectID: site.id,
    directory: site.directory,
    title,
    version: "dev",
    codiumSteps: 1,
    unpricedSteps: 1,
    tokensOwnOnly: true,
    subagentTokensOwnOnly: true,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: minutes(7), updated: minutes(phase === "report" ? 0 : phase === "plan" ? 1 : 6) },
    ...rest,
  })
  const children =
    phase === "plan"
      ? []
      : [...SUBS, ...(options.after === "researcher" ? ["What about refunds?"] : [])].map((title, index) =>
          row(researcherID(index + 1), title, { parentID: RESEARCH_ID }),
        )
  const sessions = [...inner.mock.sessions, row(RESEARCH_ID, RESEARCH_TITLE), ...children]

  const info = (sessionID: string, id: string, role: "user" | "assistant", rest: Record<string, unknown> = {}) => ({
    id,
    sessionID,
    role,
    agent: "research",
    ...(role === "user"
      ? { time: { created: at("11:12") }, summary: { diffs: [] }, model }
      : {
          time: { created: working ? NOW - 6 * 60_000 : at("11:14"), ...(working || phase === "plan" ? {} : { completed: at("11:23") }) },
          parentID: "msg_3000_user",
          modelID: model.modelID,
          providerID: model.providerID,
          mode: "research",
          path: { cwd: site.directory, root: site.directory },
          cost: 0,
          tokens: { input: 75_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
        }),
    ...rest,
  })
  const text = (sessionID: string, messageID: string, id: string, value: string) => ({
    id,
    sessionID,
    messageID,
    type: "text",
    text: value,
  })
  const tool = (sessionID: string, messageID: string, id: string, name: string, state: Record<string, unknown>) => ({
    id,
    sessionID,
    messageID,
    type: "tool",
    callID: `call_${id}`,
    tool: name,
    state: { input: {}, title: name, output: "", metadata: {}, time: { start: at("11:14"), end: at("11:14") }, ...state },
  })
  const ANSWER = "msg_3001_assistant"
  const lead = (id: string, name: string, state: Record<string, unknown>) => tool(RESEARCH_ID, ANSWER, id, name, state)
  const planPart = lead("prt_faq_2plan", "research_plan", {
    input: plan,
    ...(options.answer === "cancel"
      ? { status: "completed", metadata: { plan, approved: false, answer: "cancel" } }
      : phase === "plan"
        ? {
            status: "running",
            metadata: { plan, estimate: options.estimate, card: { ...CARD, ...options.card } },
            time: { start: at("11:14") },
          }
        : { status: "completed", metadata: { runID: RUN_ID, plan, approved: true, answer: "start" } }),
  })
  const task = (id: string, agent: string, sessionId: string, description: string, ended: boolean) =>
    lead(id, "task", {
      status: ended ? "completed" : "running",
      input: { subagent_type: agent, description, prompt: description },
      metadata: { sessionId, status: ended ? "completed" : "running", ...(options.background ? { background: true } : {}) },
      time: { start: at("11:14"), ...(ended ? { end: at("11:22") } : {}) },
    })
  const finished = phase === "report"
  const ended = options.background
    ? { time: { created: at("11:14"), completed: at("11:15") } }
    : options.stopped
    ? { error: { name: "MessageAbortedError", data: { message: "Aborted" } } }
    : options.broken
      ? { error: { name: "APIError", data: { message: "The provider answered 500", isRetryable: false } } }
      : {}
  const transcript = [
    {
      info: info(RESEARCH_ID, "msg_3000_user", "user"),
      parts: [
        text(RESEARCH_ID, "msg_3000_user", "prt_faq_0user", "Draft the Codium FAQ for vectordev.ai. Start from what people actually ask before they choose a plan."),
      ],
    },
    {
      info: info(RESEARCH_ID, ANSWER, "assistant", ended),
      parts: [
        text(RESEARCH_ID, ANSWER, "prt_faq_1text", "I’ll research what people ask first, then draft the FAQ from the report. Here’s the plan. Change anything before I start."),
        ...(options.note
          ? [
              lead("prt_faq_1zplan", "research_plan", {
                status: "completed",
                input: plan,
                output: `The user replied to the plan instead of starting it: "${options.note}". Nothing was searched or read. Revise the plan with research_plan.`,
                metadata: { plan, approved: false, answer: "steer" },
              }),
            ]
          : []),
        planPart,
        ...(phase === "plan" || options.alone ? [] : SUBS.map((sub, index) => task(`prt_faq_3task${index}`, "researcher", researcherID(index + 1), sub, finished || !working || options.background === "back"))),
        ...(finished && options.judge !== false ? [task("prt_faq_4judge", "research-judge", "ses_judge", "Check the notes", true)] : []),
        ...(finished
          ? [
              lead("prt_faq_5report", "research_report", {
                status: "completed",
                title: "What people ask about Codium",
                input: {
                  title: "What people ask about Codium",
                  answer: "Most questions are about what the monthly percentage means, which models each plan includes, and what happens when Codium runs out [N3].",
                  sections: [],
                  open_questions: [],
                },
                output: "Saved the report (version 1) with its citations, sources and method.",
                metadata: { runID: RUN_ID, document: "dk3m9q2xa", version: 1, uncited: [], removed: [] },
                time: { start: at("11:23"), end: at("11:23") },
              }),
              text(RESEARCH_ID, ANSWER, "prt_faq_6text", "The report is in Artifacts and kept in your brain. Next I can draft the FAQ page from it."),
            ]
          : []),
        ...(options.unsaved
          ? [lead("prt_faq_7unsaved", "research_report", { status: "completed", title: "Not saved", metadata: {} })]
          : []),
      ],
    },
    ...(options.after
      ? [
          {
            info: info(RESEARCH_ID, "msg_4000_user", "user", { time: { created: at("11:30") } }),
            parts: [text(RESEARCH_ID, "msg_4000_user", "prt_faq_8user", options.after === "question" ? "What is 2+2?" : "Go on")],
          },
          {
            info: info(RESEARCH_ID, "msg_4001_assistant", "assistant", {
              parentID: "msg_4000_user",
              time: { created: NOW - 60_000 },
            }),
            parts: options.after === "question" ? [] : [
              {
                ...task(
                  "prt_faq_9after",
                  options.after === "researcher" ? "researcher" : "research-judge",
                  options.after === "researcher" ? researcherID(4) : "ses_judge",
                  options.after === "researcher" ? "What about refunds?" : "Check the notes",
                  options.after === "judged",
                ),
                messageID: "msg_4001_assistant",
              },
            ],
          },
        ]
      : []),
  ]
  // What each researcher has read: five, four and three of the twelve, and the two pages still open.
  const reads = [[0, 2, 4, 5, 6], [1, 3, 8, 9], [7, 0, 2]]
  const child = (number: number) => {
    if (number > SUBS.length) return []
    const id = researcherID(number)
    const message = `msg_r${number}_assistant`
    const late = number === 1 ? 11 : number === 2 ? 10 : undefined
    return [
      { info: info(id, `msg_r${number}_a_user`, "user"), parts: [text(id, `msg_r${number}_a_user`, `prt_r${number}_0`, SUBS[number - 1]!)] },
      {
        info: info(id, message, "assistant", {
          parentID: `msg_r${number}_a_user`,
          ...(options.stopped ? { error: { name: "MessageAbortedError", data: { message: "Aborted" } } } : {}),
        }),
        parts: [
          tool(id, message, `prt_r${number}_1search`, "research_search", {
            status: "completed",
            metadata: { runID: RUN_ID, query: SUBS[number - 1], results: SOURCES.map((source, index) => ({ url: address(index), title: source.title })) },
          }),
          ...reads[number - 1]!.map((source, index) =>
            tool(id, message, `prt_r${number}_2read${index}`, "research_read", {
              status: "completed",
              input: { url: address(source) },
              metadata: { runID: RUN_ID, source: `S${source + 1}`, url: address(source), status: "read" },
            }),
          ),
          ...(finished
            ? []
            : [
                late === undefined
                  ? tool(id, message, `prt_r${number}_3search`, "research_search", { status: "running", input: { query: "after buying" }, time: { start: NOW } })
                  : tool(id, message, `prt_r${number}_3read`, "research_read", {
                      status: "running",
                      input: { url: address(late) },
                      metadata: { runID: RUN_ID, url: address(late) },
                      time: { start: NOW },
                    }),
              ]),
        ],
      },
    ]
  }
  const run = {
    id: RUN_ID,
    session_id: RESEARCH_ID,
    question: QUESTION,
    plan,
    depth: "deep",
    scope: "web+brain",
    status: finished ? "done" : "running",
    ...(finished ? { report_document_id: "dk3m9q2xa" } : {}),
    pages: 12,
    searches: finished ? 11 : 9,
    steps: 40,
    cost_usd: 0,
    kept: finished && options.kept !== false,
    created_at: Date.UTC(2026, 10, 20, 11, 14),
    updated_at: Date.UTC(2026, 10, 20, 11, 23),
  }
  const detail = {
    run,
    sources: SOURCES.slice(0, finished ? 12 : 10).map((source, index) => ({
      id: `S${index + 1}`,
      url: address(index),
      canonical_url: address(index),
      title: index === 0 && options.sourceTitle ? options.sourceTitle : source.title,
      site: source.site,
      status: "read",
    })),
    notes: NOTES.filter((note) => finished || Number(note.source.slice(1)) <= 10).map((note) =>
      options.judge === false ? { ...note, verdict: undefined } : note,
    ),
    queries: Array.from({ length: run.searches }, (_, index) => `search ${index + 1}`),
    ...(finished ? { report: reportText } : {}),
    bytes: 4200,
    guest: false,
  }
  const status = (inner.mock.sessionStatus ?? {}) as Record<string, unknown>
  const messages = inner.mock.pageMessages
  return {
    ...inner,
    directory: site.directory,
    sessionID: RESEARCH_ID,
    paths: { ...inner.paths, session: `/${base64Encode(site.directory)}/session/${RESEARCH_ID}` },
    mock: {
      ...inner.mock,
      directory: site.directory,
      sessions,
      sessionStatus: {
        ...status,
        ...((working && !options.background) || options.after || (phase === "plan" && options.answer !== "cancel") ? { [RESEARCH_ID]: { type: "busy" } } : {}),
        ...(working && options.background !== "back" ? Object.fromEntries(children.map((item) => [item.id, { type: "busy" }])) : {}),
        ...(options.after === "researcher" ? { [researcherID(4)]: { type: "busy" } } : {}),
      },
      pageMessages: (id, limit, before) => {
        if (id === RESEARCH_ID) return { items: transcript }
        const number = children.findIndex((item) => item.id === id) + 1
        return number > 0 ? { items: child(number) } : messages(id, limit, before)
      },
      questions:
        phase === "plan" && options.answer !== "cancel"
          ? [
              {
                id: PLAN_REQUEST,
                sessionID: RESEARCH_ID,
                questions: [{ question: "Research plan", header: "Research plan", options: [{ label: "Start", description: "" }, { label: "Cancel", description: "" }], custom: true }],
                tool: { messageID: ANSWER, callID: planPart.callID },
              },
            ]
          : [],
      ...(options.feed ? { eventRetry: 200 } : {}),
      events: () => [
        ...(inner.mock.events?.() ?? []),
        ...(options.feed?.splice(0) ?? []),
        ...children.map((item) => ({
          directory: site.directory,
          payload: { type: "session.created", properties: { info: item } },
        })),
      ],
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      if (working && options.browsers !== false) await researchBrowsers(page, options.leadBrowser)
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        const roots = sessions.filter((item) => !("parentID" in item))
        return json(route, directory ? roots.filter((item) => item.directory === directory) : roots)
      })
      const owner = (body: unknown) => (route: Route) => {
        if (route.request().method() !== "GET") return route.fallback()
        return options.guest
          ? json(route, { name: "Forbidden", data: { message: "The repository owner only" } }, 403)
          : json(route, body)
      }
      await page.route(
        /\/memory\/research(?:\?|$)/,
        owner({ runs: phase === "plan" ? [] : [{ run, sources: detail.sources.length, notes: detail.notes.length, bytes: 4200 }], bytes: 4200, limit: 1e9, retain: 30 }),
      )
      await page.route(new RegExp(`/memory/research/${RUN_ID}(?:\\?|$)`), owner(detail))
    },
  }
}

/** The desktop's watch bridge, standing in for the app's own: three browsers, two with a page and one without, and the lead's if asked. */
export async function researchBrowsers(page: Page, lead = false) {
  await page.addInitScript(
    (input) => {
      const state = { stopped: [] as string[], listeners: [] as (() => void)[], snapshots: 0 }
      const researchers = [
        { host: "github.com", state: "reading" },
        { host: "vectordev.ai", state: "reading" },
        { host: "", state: "searching" },
      ].map((item, index) => ({
        ...item,
        id: `${input.runID}:ses_researcher${index + 1}`,
        runID: input.runID,
        sessionID: `ses_researcher${index + 1}`,
        label: `Researcher ${index + 1}`,
      }))
      const own = {
        host: "vectordev.ai",
        state: "reading",
        id: `${input.runID}:${input.lead}`,
        runID: input.runID,
        sessionID: input.lead,
        label: "Research lead",
      }
      const chips = input.withLead ? [own, ...researchers] : researchers
      Object.assign(window, {
        __researchWatch: state,
        api: {
          researchWatch: {
            list: async () => chips.filter((chip) => !state.stopped.includes(chip.id)),
            snapshot: async (id: string) => {
              state.snapshots += 1
              return id.endsWith("3")
                ? undefined
                : "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
            },
            stop: async (id: string) => {
              state.stopped.push(id)
              state.listeners.forEach((listener) => listener())
              return true
            },
            onChange: (listener: () => void) => {
              state.listeners.push(listener)
              return () => undefined
            },
          },
        },
      })
    },
    { runID: RUN_ID, lead: RESEARCH_ID, withLead: lead },
  )
}

export default function scenario(options: ResearchOptions = {}): Scenario {
  return withResearch(sidebar({}), options)
}
