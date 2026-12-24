// The sidebar tree's data on top of the base sample (U09), as the More, Simulator and Chat boards draw it: the vector
// sessions in the order they were started, what each has changed, one pinned session, the repositories' branches, the
// unread and the failed session (the app learns both from notifications), and a Mac for the host's name ("This Mac").
// base.ts, header.ts and panels.ts stay as they are; `withSidebar` wraps what they build. The Cloud computer's own
// sessions and a Vectorscope review have no feed in a web build: the states seed them through the dev sample (the
// `tree.hosts` and `live` lists in signature-states/More.ts).

import type { Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import baseScenario, { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withComposer } from "./composer"
import { withHeader } from "./header"
import { withPanels } from "./panels"
import { SIM_ID, SIM_TITLE, withSimulator } from "./simulator"

type Options = ScenarioOptions & {
  /** What the browser calls its system; the boards show a Mac. */
  platform?: string
  /** Also the header's data (Chat board states). */
  header?: boolean
  /** Also the composer's data while the agent works (Chat board view=running and view=permission). */
  composer?: boolean
  /** Also the header's and the side panel's data (Simulator board states). */
  panels?: boolean
  /**
   * `sim`: the route opens the simulator session in place of the Warn session, as the Simulator board has it. `status`
   * is then that session's: busy draws its row running, started a minute ago, and Warn stays ready to review.
   */
  open?: "warn" | "sim"
  /**
   * Minutes since a session was started, by id, over the ones below. Live lists the oldest first inside a group: the
   * Chat board has the open session start last, the More board (whose tree order these are) before the others.
   */
  started?: Record<string, number>
  /** Sessions left out, by id: the Chat board does not list the simulator session. */
  without?: string[]
  /** `false`: Vector ignores the open repository's own settings, so its menu offers "Trust this repository…". */
  trusted?: boolean
  /** The open repository has the More board's two archived sessions; the tree reads them for "Show archived". */
  archived?: boolean
}

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

export const PINNED_ID = "ses_older_0"

/** Minutes since each vector session was started. The tree lists a repository's sessions newest first. */
const STARTED: Record<string, number> = {
  [SIM_ID]: 61,
  ses_recheck: 180,
  ses_hands_review: 160,
  ses_swarm2: 170,
  ses_warn: 240,
  ses_packaging: 300,
  ses_installer: 360,
}
/** Finished sessions that changed files, so they read Ready to review; the board shows no counts on them. */
const READY = /^ses_(sim|hands_review|hands_\d|site_\d)$/

const notice = (session: string, directory: string, ago: number, rest: Record<string, unknown>) => ({
  directory,
  session,
  time: minutes(ago),
  viewed: false,
  ...rest,
})

/** Adds the tree's data to a scenario built by base.ts (or by a file that wraps it). */
export function withSidebar(inner: Scenario, options: Options = {}): Scenario {
  const open = projects[0]!
  const since: Record<string, number> = { ...STARTED, ...options.started }
  const sim = options.open === "sim"
  const busy = options.status === "busy"
  type Row = (typeof inner.mock.sessions)[number] & { directory?: string; parentID?: string }
  const rows: Row[] = [
    {
      id: SIM_ID,
      slug: "sim",
      projectID: open.id,
      directory: open.directory,
      title: SIM_TITLE,
      version: "dev",
      // simulator.ts already has this session, with its usage; the tree adds when it was started.
      ...inner.mock.sessions.find((row) => row.id === SIM_ID),
      time: { created: minutes(61), updated: minutes(sim && busy ? 1 : 60) },
    },
    ...inner.mock.sessions.filter((row) => row.id !== SIM_ID),
  ].filter((row) => !options.without?.includes(row.id))
  const sessions = rows.map((row) => ({
    ...row,
    ...(row.id === PINNED_ID ? { title: "Release 1.99.114 checklist" } : {}),
    ...(READY.test(row.id) ? { summary: { additions: 0, deletions: 0, files: 1 } } : {}),
    ...(since[row.id] ? { time: { ...(row.time as object), created: minutes(since[row.id]!) } } : {}),
  }))
  // A server lists a repository's root sessions; the sessions an agent started under one reach the app as events.
  const roots = sessions.filter((row) => !row.parentID)
  const started = sessions
    .filter((row) => row.parentID)
    .map((info) => ({ directory: info.directory, payload: { type: "session.created", properties: { info } } }))
  // The More board's two, which View, Show archived lists.
  const archivedRows = [
    { id: "ses_rel113", title: "Release 1.99.113 checklist", days: 6 },
    { id: "ses_pairing", title: "Fix Remote pairing timeout", days: 7 },
  ].map((row) => {
    const at = minutes(row.days * 24 * 60)
    return {
      id: row.id,
      slug: row.id,
      projectID: open.id,
      directory: open.directory,
      title: row.title,
      version: "dev",
      time: { created: at, updated: at, archived: at + 60_000 },
    }
  })
  // Which sessions work: the base's, and with `open: "sim"` the simulator session in place of the Warn session.
  const working = Object.fromEntries(
    Object.entries((inner.mock.sessionStatus ?? {}) as Record<string, unknown>).filter(
      ([id]) => !(sim && id === WARN_ID),
    ),
  )

  return {
    ...inner,
    sessionID: sim ? SIM_ID : inner.sessionID,
    paths: sim ? { ...inner.paths, session: `/${base64Encode(open.directory)}/session/${SIM_ID}` } : inner.paths,
    mock: {
      ...inner.mock,
      sessions,
      sessionStatus: { ...working, ...(sim && busy ? { [SIM_ID]: { type: "busy" } } : {}) },
      eventRetry: 200,
      events: () => [...(inner.mock.events?.() ?? []), ...started],
    },
    storage: {
      ...inner.storage,
      "vector.global.dat:shell.pinned": JSON.stringify({ keys: [`local::${PINNED_ID}`] }),
      "vector.global.dat:notification": JSON.stringify({
        list: [
          notice("ses_installer", open.directory, 180, { type: "turn-complete" }),
          notice("ses_packaging", open.directory, 120, {
            type: "error",
            error: { name: "UnknownError", data: { message: "Checks failed · 3" } },
          }),
        ],
      }),
      // The repository was asked about once and left as it is, so the question does not open on its own.
      ...(options.trusted === false
        ? {
            "vector.global.dat:project-trust": JSON.stringify({
              answers: { [`local\u0000${open.directory}`]: "dismissed" },
            }),
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.addInitScript((platform) => {
        Object.defineProperty(navigator, "platform", { get: () => platform })
      }, options.platform ?? "MacIntel")
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const query = new URL(route.request().url()).searchParams
        const directory = query.get("directory")
        const list = options.archived && query.get("archived") === "true" ? [...roots, ...archivedRows] : roots
        return json(route, directory ? list.filter((row) => row.directory === directory) : list)
      })
      // The mock answers the open repository for every folder; the tree names each repository by its own. The open
      // one has a startup script, which Edit repository shows.
      const record = (item: (typeof projects)[number]) => ({
        id: item.id,
        worktree: item.directory,
        vcs: "git",
        name: item.name,
        time: { created: minutes(10_000), updated: minutes(10_000) },
        sandboxes: [],
        ...(item === open ? { commands: { start: "bun install" } } : {}),
      })
      await page.route(/\/project(?:\?|$)/, (route) =>
        data(route) ? json(route, projects.map(record)) : route.fallback(),
      )
      await page.route(/\/project\/current(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        const item = projects.find((project) => project.directory === directory)
        return item ? json(route, record(item)) : route.fallback()
      })
      // Each repository's own branch. The Chat board's header draws the open one on a branch of its own, so with
      // `header` it keeps header.ts's answer; the Simulator board draws it on main in the header and in the tree.
      await page.route(/\/vcs(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        const project = projects.find((item) => item.directory === directory)
        if (options.header && (!project || project === open)) return route.fallback()
        return json(route, { branch: project?.branch ?? "main", default_branch: "main" })
      })
      if (options.trusted === false)
        await page.route(/\/config\/trust(?:\?|$)/, (route) => {
          if (!data(route)) return route.fallback()
          const directory = new URL(route.request().url()).searchParams.get("directory") ?? open.directory
          return json(route, {
            workspace: directory,
            trusted: directory !== open.directory,
            ignored: directory === open.directory,
            settings: directory === open.directory,
            approvable: true,
          })
        })
    },
  }
}

export default function scenario(options: Options = {}): Scenario {
  const base = baseScenario(options)
  if (options.panels) {
    const panels = withPanels(withHeader(base, options))
    // The simulator session brings its own transcript, a clean checkout on main and no task (simulator.ts).
    return withSidebar(options.open === "sim" ? withSimulator(panels, options) : panels, options)
  }
  if (options.header) {
    const header = withHeader(base, options)
    return withSidebar(options.composer ? withComposer(header, options) : header, options)
  }
  return withSidebar(base, options)
}
