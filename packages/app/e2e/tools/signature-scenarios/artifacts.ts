// The Artifacts board's project and its artifacts (Artifacts.dc.html 1127-1140) on top of the sidebar's data (U45):
// three sessions in vectordev.ai, and in them the real tool calls the pane's rows are made from: browser screenshots
// of the Codium page, a written diagram, written notes and a research report. base.ts, header.ts, panels.ts and
// sidebar.ts stay as they are; this file wraps them.
//
// The engine's answer to GET /artifact is worked out from the same calls with core's own rules
// (`SessionArtifacts.collect`), so the ids, titles and times here are the ones the app finds in the open session.
//
// The clock. The board's rows read up to 11:59 and base.ts stops the clock at 10:00, so this scenario stops it at
// 12:00 (UTC, the gate browser's zone) and moves every time the wrapped files gave along with it: "12m" stays "12m".

import { readFileSync } from "node:fs"
import type { Route } from "@playwright/test"
import { ResearchReport } from "@vectordevai/core/research/report"
import { SessionArtifacts } from "@vectordevai/core/session/artifacts"
import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import type { Artifact } from "@vectordevai/schema/artifact"
import type { MemoryResearchDetail, Session } from "@vectordevai/sdk/v2/client"
import baseScenario, { NOW, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"
import { withPanels } from "./panels"
import { withSidebar } from "./sidebar"

type Options = ScenarioOptions & {
  /** The open session has only just started and no session made anything (board view=empty). */
  empty?: boolean
  /** `missing`: an engine from before the list route, which answers it with 404. */
  route?: "missing"
}

type Item = { info: Record<string, unknown> & { id: string; sessionID: string }; parts: Part[] }
type Part = Record<string, unknown> & { id: string; messageID: string; sessionID: string }
type Call = {
  input: Record<string, unknown>
  title: string
  metadata: Record<string, unknown>
  output?: string
  /** A fixture picture, attached the way the browser tool attaches a screenshot. */
  image?: string
}

export const STACK_ID = "ses_codium_stack"
export const TABLET_ID = "ses_codium_tablet"
export const FAQ_ID = "ses_codium_faq"
export const RESEARCH_ID = "run_codium_faq"
const PAGE_SHOT = "prt_stack_d_page"
const PAGE_URL = "http://localhost:4321/codium"

const site = projects.find((item) => item.id === "proj_site")!
/** The project the artifacts belong to; the app keeps the pane's own state under it. */
export const ARTIFACTS_DIRECTORY = site.directory

const DAY = "2026-12-09"
const at = (clock: string, day = DAY) => Date.parse(`${day}T${clock}:00.000Z`)
export const ARTIFACTS_NOW = at("12:00")
const YESTERDAY = at("10:40", "2026-12-08")

/**
 * What the person did to the list, which the pane keeps in the browser. The page's own title is its newest
 * screenshot's ("Codium · Vector") and a diagram's is its file name; the board shows both with a name of their own.
 * Two entries a real session also makes are not on the board, so the person removed them: the screenshot that keeps
 * the page's row at 11:58, and the page the tablet session looked at.
 */
export const RENAMES = {
  [`page:${STACK_ID}:${PAGE_URL}`]: "Plan cards, phone layout",
  [`file:${STACK_ID}:codium-breakpoints.svg`]: "Card breakpoints",
}
export const HIDDEN = [`shot:${PAGE_SHOT}`, `page:${TABLET_ID}:${PAGE_URL}`]

/**
 * The localStorage entry of `Persist.serverWorkspace(<local>, ARTIFACTS_DIRECTORY, "artifacts")` in a web build
 * (utils/persist.ts, workspaceStorage): `vector.workspace.<first 12 characters>.<checksum>.dat:workspace:artifacts`.
 * The value is the store as plain JSON.
 */
export const ARTIFACTS_KEY = `vector.workspace.${ARTIFACTS_DIRECTORY.slice(0, 12).replace(/[^a-zA-Z0-9._-]/g, "-")}.${checksum(ARTIFACTS_DIRECTORY)}.dat:workspace:artifacts`

const fixture = (name: string) => readFileSync(new URL(`./artifacts/${name}`, import.meta.url))
const TEXT_FILES = ["codium-breakpoints.svg", "tablet-check-notes.md"]
const PICTURES = ["before.png", "after.png", "codium-768.png"]

const CHANGED = {
  file: "src/components/plan-card.ts",
  additions: 14,
  deletions: 6,
  status: "modified",
  patch: [
    "--- a/src/components/plan-card.ts",
    "+++ b/src/components/plan-card.ts",
    "@@ -8,12 +8,20 @@",
    " export const planCards = css`",
    "-  .plans {",
    "-    display: flex;",
    "-    flex-direction: row;",
    "-    gap: 6px;",
    "-  }",
    "-  .plan-badge { display: block; }",
    "+  .plans {",
    "+    display: flex;",
    "+    flex-direction: column;",
    "+    gap: 12px;",
    "+  }",
    "+  .plan-title {",
    "+    display: flex;",
    "+    align-items: center;",
    "+    gap: 8px;",
    "+  }",
    "+  .plan-badge {",
    "+    display: inline-flex;",
    "+    white-space: nowrap;",
    "+  }",
    "   .plan-lines { display: flex; }",
    "   .plan-lines { flex-direction: column; }",
    "   .plan-lines { gap: 6px; }",
    "   .plan-button { height: 28px; }",
    " `",
    "",
  ].join("\n"),
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

/** The same value with every time in it (a number around base.ts's clock) moved to this scenario's clock. */
function moved<T>(value: T): T
function moved(value: unknown): unknown {
  if (typeof value === "number")
    return Math.abs(value - NOW) < 90 * 24 * 60 * 60_000 ? value + ARTIFACTS_NOW - NOW : value
  if (Array.isArray(value)) return value.map((item) => moved(item))
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, moved(item)]))
}

const session = (id: string, title: string, created: number, updated: number, more: Partial<Session> = {}) => ({
  id,
  slug: id.replace("ses_", ""),
  projectID: site.id,
  directory: site.directory,
  title,
  version: "dev",
  time: { created, updated },
  // A Codium session, as header.ts marks the Warn session (row 2's pill reads Codium).
  codiumSteps: 1,
  unpricedSteps: 1,
  tokensOwnOnly: true,
  subagentTokensOwnOnly: true,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  ...more,
})

const text = (sessionID: string, messageID: string, id: string, value: string): Part => ({
  id,
  sessionID,
  messageID,
  type: "text",
  text: value,
})

const tool = (sessionID: string, messageID: string, id: string, name: string, end: number, call: Call): Part => ({
  id,
  sessionID,
  messageID,
  type: "tool",
  callID: id.replace("prt_", "call_"),
  tool: name,
  state: {
    status: "completed",
    input: call.input,
    output: call.output ?? "",
    title: call.title,
    metadata: call.metadata,
    time: { start: end - 2000, end },
    ...(call.image
      ? {
          attachments: [
            {
              id: `${id}_image`,
              sessionID,
              messageID,
              type: "file",
              mime: "image/png",
              filename: call.image,
              url: `data:image/png;base64,${fixture(call.image).toString("base64")}`,
            },
          ],
        }
      : {}),
  },
})

const shot = (title: string, image: string, url = PAGE_URL): Call => ({
  input: { action: "screenshot" },
  title: `screenshot — ${title}`,
  metadata: { url, action: "screenshot" },
  image,
})
const write = (name: string): Call => ({
  input: { filePath: `${site.directory}/${name}`, content: fixture(name).toString("utf8") },
  title: name,
  metadata: { filepath: `${site.directory}/${name}`, exists: false, diagnostics: {} },
  output: "Wrote file successfully.",
})

/** One prompt and its answer, on the Warn session's own model and agent. */
function turn(
  sample: Item[],
  input: { id: string; started: number; ended?: number; prompt: string; parts: (messageID: string) => Part[] },
): Item[] {
  const name = input.id.replace("ses_codium_", "")
  const ids = { user: `msg_3000_${name}_user`, assistant: `msg_3001_${name}_assistant` }
  return [
    {
      info: { ...sample[0]!.info, id: ids.user, sessionID: input.id, time: { created: input.started } },
      parts: [text(input.id, ids.user, `prt_${name}_user`, input.prompt)],
    },
    {
      info: {
        ...sample[1]!.info,
        id: ids.assistant,
        sessionID: input.id,
        parentID: ids.user,
        path: { cwd: site.directory, root: site.directory },
        time: { created: input.started + 500, ...(input.ended ? { completed: input.ended } : {}) },
        // 36,000 of the model's 200,000 tokens: the ring reads 18%.
        tokens: { input: 35_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: input.parts(ids.assistant),
    },
  ]
}

const FIRST_LINE = "I’ll open the Codium page at phone width and check the cards."

function transcripts(sample: Item[], empty: boolean): Record<string, Item[]> {
  const prompt = "Make the Codium plan cards stack cleanly on a phone. The plan name wraps under its badge."
  if (empty)
    return {
      [STACK_ID]: turn(sample, {
        id: STACK_ID,
        started: ARTIFACTS_NOW - 8000,
        prompt,
        parts: (message) => [text(STACK_ID, message, "prt_stack_a_text", FIRST_LINE)],
      }),
    }
  return {
    // The calls stand in the board's order (both pictures before the edit), each with the time its row shows.
    [STACK_ID]: turn(sample, {
      id: STACK_ID,
      started: at("11:50"),
      ended: at("11:59") + 30_000,
      prompt,
      parts: (message) => [
        text(STACK_ID, message, "prt_stack_a_text", FIRST_LINE),
        tool(STACK_ID, message, "prt_stack_b_open", "browser", at("11:51"), {
          input: { action: "open", url: PAGE_URL },
          title: "open — Codium · Vector",
          metadata: { url: PAGE_URL, action: "open" },
        }),
        tool(STACK_ID, message, "prt_stack_c_before", "browser", at("11:52"), shot("Before: cards at 390 × 844", "before.png")),
        // A page's row has its newest picture's time. The board has the page at 11:58 and its last picture at 11:59,
        // so the 11:58 picture is a call of its own (in HIDDEN) and the last one came back without an address.
        tool(STACK_ID, message, PAGE_SHOT, "browser", at("11:58"), shot("Codium · Vector", "after.png")),
        tool(STACK_ID, message, "prt_stack_e_after", "browser", at("11:59"), shot("After: cards stacked", "after.png", "")),
        tool(STACK_ID, message, "prt_stack_f_edit", "edit", at("11:54"), {
          input: { filePath: `${site.directory}/${CHANGED.file}`, oldString: "", newString: "" },
          title: CHANGED.file,
          metadata: { filediff: { ...CHANGED, file: `${site.directory}/${CHANGED.file}` }, diagnostics: {} },
          output: "Edit applied successfully.",
        }),
        tool(STACK_ID, message, "prt_stack_g_write", "write", at("11:55"), write("codium-breakpoints.svg")),
        text(
          STACK_ID,
          message,
          "prt_stack_h_text",
          "The cards now stack in one column and the badge stays on one line. Before and after screenshots, the page and a breakpoint diagram are in Artifacts.",
        ),
      ],
    }),
    [TABLET_ID]: turn(sample, {
      id: TABLET_ID,
      started: at("11:41"),
      ended: at("11:45") + 30_000,
      prompt: "Check the Codium page at tablet width.",
      parts: (message) => [
        tool(TABLET_ID, message, "prt_tablet_a_shot", "browser", at("11:42"), shot("Codium page at 768 × 1024", "codium-768.png")),
        tool(TABLET_ID, message, "prt_tablet_b_write", "write", at("11:45"), write("tablet-check-notes.md")),
        text(TABLET_ID, message, "prt_tablet_c_text", "The page works at this width. Four findings are in the notes."),
      ],
    }),
    [FAQ_ID]: turn(sample, {
      id: FAQ_ID,
      started: YESTERDAY - 20 * 60_000,
      ended: YESTERDAY + 30_000,
      prompt: "Find out what people ask about Codium and draft the FAQ.",
      parts: (message) => [
        tool(FAQ_ID, message, "prt_faq_a_report", "research_report", YESTERDAY, {
          input: { title: research.title, answer: research.answer, sections: [], open_questions: [] },
          title: research.title,
          metadata: { runID: RESEARCH_ID, document: "doc_codium_faq", version: 1, uncited: [], removed: [] },
          output: "Saved the report (version 1).",
        }),
        text(FAQ_ID, message, "prt_faq_b_text", "The report is ready, with the questions people ask most."),
      ],
    }),
  }
}

const research = {
  title: "What people ask about Codium",
  // The board's words (Artifacts.dc.html 789-794), each point with its note.
  answer: [
    "Most questions are about which models each plan includes, what the percentage means, and what happens when it runs out.",
    "",
    "- Which models are in Plus and Pro [N1]",
    "- How the monthly percentage renews [N4]",
    "- Whether unused Codium carries over [N7]",
  ].join("\n"),
}

/** GET /memory/research/:runID for the FAQ session's report: twelve pages read, kept in the brain. */
function researchDetail(): MemoryResearchDetail {
  const question = "What do people ask about Codium?"
  const sources: MemoryResearchDetail["sources"] = Array.from({ length: 12 }, (_, index) => {
    const url = `https://forum.example/codium/${index + 1}`
    return {
      id: `S${index + 1}`,
      url,
      canonical_url: url,
      title: `Codium questions, page ${index + 1}`,
      site: "forum.example",
      status: "read",
      pages: 1,
      fetched_at: YESTERDAY - 10 * 60_000,
    }
  })
  const notes: MemoryResearchDetail["notes"] = [
    { id: "N1", source: "S1", claim: "People ask which models are in Plus and Pro." },
    { id: "N4", source: "S4", claim: "People ask how the monthly percentage renews." },
    { id: "N7", source: "S7", claim: "People ask whether unused Codium carries over." },
  ].map((note) => ({
    ...note,
    subquestion: question,
    quote: note.claim,
    stance: "supports",
    support: true,
    created_at: YESTERDAY - 5 * 60_000,
  }))
  return {
    run: {
      id: RESEARCH_ID,
      session_id: FAQ_ID,
      question,
      depth: "focused",
      scope: "web",
      status: "done",
      report_document_id: "doc_codium_faq",
      pages: sources.length,
      searches: 3,
      steps: 18,
      cost_usd: 0,
      kept: true,
      created_at: YESTERDAY - 20 * 60_000,
      updated_at: YESTERDAY,
    },
    sources,
    notes,
    queries: ["codium plans", "codium percentage", "codium carry over"],
    report: ResearchReport.render(
      { ...research, sections: [], open_questions: [] },
      { notes, sources, judged: false, method: { searches: 3, pages: sources.length } },
    ).markdown,
    bytes: 48_000,
    guest: false,
  }
}

/** What the engine lists: the calls through core's rules, and for a file whether it is there and how big. */
function listed(messages: Record<string, Item[]>, titles: Map<string, { title: string; updated: number }>): Artifact.List {
  const rows = Object.values(messages)
    .flat()
    .flatMap((item) => item.parts)
    .flatMap((part): SessionArtifacts.PartRow[] => {
      if (part.type !== "tool") return []
      const state = part.state as {
        input: Record<string, unknown>
        metadata: Record<string, unknown>
        title: string
        time: { end: number }
        attachments?: unknown[]
      }
      return [
        {
          id: part.id,
          messageID: part.messageID,
          sessionID: part.sessionID,
          tool: part.tool as string,
          input: state.input,
          metadata: state.metadata,
          title: state.title,
          at: state.time.end,
          image: !!state.attachments?.length,
        },
      ]
    })
    .toSorted((a, b) => a.at - b.at)
  const items = SessionArtifacts.collect(rows, { root: site.directory }).map((item) =>
    item.source.type === "file"
      ? { ...item, source: { ...item.source, exists: true, size: fixture(item.source.path).byteLength } }
      : item,
  )
  return {
    items,
    sessions: [...new Set(items.map((item) => item.sessionID))]
      .map((id) => ({ id, ...titles.get(id)! }))
      .toSorted((a, b) => b.updated - a.updated),
    more: false,
  }
}

/** Adds the Artifacts board's sessions to a scenario built on sidebar.ts and opens the route on the first. */
export function withArtifacts(inner: Scenario, options: Options = {}): Scenario {
  const empty = !!options.empty
  const sample = moved((inner.mock.pageMessages(WARN_ID, 100) as { items: Item[] }).items)
  const messages = transcripts(sample, empty)
  // The open repositories, as the board draws them: vector and vector-hands closed.
  const server = JSON.parse(inner.storage["vector.global.dat:server"]!) as object
  const own = [
    session(
      STACK_ID,
      "Stack the Codium plan cards on phones",
      empty ? ARTIFACTS_NOW - 8000 : at("11:30"),
      empty ? ARTIFACTS_NOW : at("11:59"),
      empty ? {} : { summary: { additions: 14, deletions: 6, files: 1 } },
    ),
    // Started after the open session, so the tree has it first; a finished session that changed a file is ready.
    session(TABLET_ID, "Check the Codium page at tablet width", at("11:40"), at("11:56"), {
      summary: { additions: 0, deletions: 0, files: 1 },
    }),
    // More than a day old, so the tree folds it under "Show 1 more"; still yesterday in the pane.
    session(FAQ_ID, "Draft the Codium FAQ", YESTERDAY - 20 * 60_000, YESTERDAY),
  ]
  const sessions = [...own, ...moved(inner.mock.sessions)] as typeof inner.mock.sessions
  const roots = sessions.filter((row) => !("parentID" in row && row.parentID))
  const list = listed(messages, new Map(own.map((row) => [row.id, { title: row.title, updated: row.time.updated }])))
  const detail = researchDetail()
  const changed = empty ? [] : [CHANGED]
  return {
    ...inner,
    directory: site.directory,
    sessionID: STACK_ID,
    mock: {
      ...inner.mock,
      directory: site.directory,
      sessions,
      sessionStatus: {
        ...(inner.mock.sessionStatus as Record<string, unknown>),
        ...(empty ? { [STACK_ID]: { type: "busy" } } : {}),
      },
      vcsDiff: changed,
      pageMessages: (id, limit, before) =>
        own.some((row) => row.id === id) ? { items: messages[id] ?? [] } : moved(inner.mock.pageMessages(id, limit, before)),
      events: () => [
        ...moved(inner.mock.events?.() ?? []),
        {
          directory: site.directory,
          payload: { type: "session.diff", properties: { sessionID: STACK_ID, diff: changed } },
        },
      ],
      fileList: (path) =>
        path && path !== "."
          ? []
          : (empty ? [] : TEXT_FILES).map((name) => ({
              name,
              path: name,
              absolute: `${site.directory}/${name}`,
              type: "file",
              ignored: false,
            })),
      // As the engine answers: text as it is, anything else as base64, and an empty text for a missing file.
      fileContent: (path) => {
        const name = path.replace(`${site.directory}/`, "")
        if (TEXT_FILES.includes(name)) return { type: "text", content: fixture(name).toString("utf8") }
        if (!PICTURES.includes(name)) return { type: "text", content: "" }
        return {
          type: "binary",
          content: fixture(name).toString("base64"),
          encoding: "base64",
          mimeType: "image/png",
        }
      },
    },
    storage: {
      ...inner.storage,
      "vector.global.dat:server": JSON.stringify({
        ...server,
        projects: {
          local: projects.map((item) => ({
            worktree: item.directory,
            expanded: item === site || item.id === "proj_codium",
          })),
        },
        lastProject: { local: site.directory },
      }),
      "vector.global.dat:notification": JSON.stringify(
        moved(JSON.parse(inner.storage["vector.global.dat:notification"]!)),
      ),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      // signature-shot.ts has set base.ts's clock by now; the last one set wins.
      await page.clock.setFixedTime(new Date(ARTIFACTS_NOW))
      // Registered after the wrapped files' routes for the same addresses, so these answers win.
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? roots.filter((row) => row.directory === directory) : roots)
      })
      await page.route(new RegExp(`/session/${STACK_ID}/diff(?:\\?|$)`), (route) =>
        data(route) ? json(route, changed) : route.fallback(),
      )
      // One message, which the pane reads for another session's screenshot.
      await page.route(/\/session\/[^/?]+\/message\/[^/?]+(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const [, sessionID, messageID] = new URL(route.request().url()).pathname.match(/\/session\/([^/]+)\/message\/([^/]+)$/)!
        const found = messages[sessionID!]?.find((item) => item.info.id === messageID)
        return found ? json(route, found) : json(route, { name: "NotFoundError", data: { message: "Message not found" } }, 404)
      })
      await page.route(/\/path(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory") ?? site.directory
        return json(route, {
          state: directory,
          config: directory,
          worktree: directory,
          directory,
          home: directory.split("/").slice(0, -1).join("/"),
        })
      })
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        data(route) ? json(route, { branches: [{ name: "main", current: true }] }) : route.fallback(),
      )
      await page.route(/\/artifact(?:\?|$)/, (route) => {
        // Each project has its own list, as in the engine; only this one made anything.
        const asked =
          new URL(route.request().url()).searchParams.get("directory") ??
          decodeURIComponent(route.request().headers()["x-vector-directory"] ?? ARTIFACTS_DIRECTORY)
        if (asked !== ARTIFACTS_DIRECTORY && options.route !== "missing")
          return route.fulfill({ json: { items: [], sessions: [], more: false } })
        if (!data(route)) return route.fallback()
        if (options.route === "missing") return json(route, { name: "NotFoundError", data: { message: "Not found" } }, 404)
        const wanted = new URL(route.request().url()).searchParams.get("sessionID")
        if (!wanted) return json(route, list)
        return json(route, {
          items: list.items.filter((item) => item.sessionID === wanted),
          sessions: list.sessions.filter((item) => item.id === wanted),
          more: false,
        } satisfies Artifact.List)
      })
      await page.route(/\/memory\/research(?:\/[^/?]+)?(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const run = new URL(route.request().url()).pathname.split("/memory/research/")[1]
        if (run === undefined)
          return json(route, {
            runs: empty
              ? []
              : [{ run: detail.run, sources: detail.sources.length, notes: detail.notes.length, bytes: detail.bytes }],
            bytes: empty ? 0 : detail.bytes,
            limit: 1_000_000_000,
            retain: 30,
          })
        if (run === RESEARCH_ID && !empty) return json(route, detail)
        return json(route, { name: "NotFoundError", data: { message: "Research not found" } }, 404)
      })
    },
    paths: {
      home: "/",
      session: `/${base64Encode(site.directory)}/session/${STACK_ID}`,
      "new-session": `/${base64Encode(site.directory)}/session`,
    },
  }
}

export default function scenario(options: Options = {}): Scenario {
  const panels = withPanels(withHeader(baseScenario(options), options))
  return withArtifacts(
    // The board's site repository holds its own three sessions only.
    withSidebar(panels, { ...options, panels: true, without: ["ses_site_0", "ses_site_1"] }),
    options,
  )
}
