// The sidebar tree's data on top of the base sample (U09), as the More and Chat boards draw it: the vector sessions
// in the order they were started, what each has changed, one pinned session, the repositories' branches, the unread
// and the failed session (the app learns both from notifications), and a Mac for the host's name ("This Mac").
// base.ts and header.ts stay as they are; this file wraps them. The Cloud computer's own sessions have no feed in a
// web build: the states seed them through the dev sample (signature-states/More.ts).

import type { Route } from "@playwright/test"
import baseScenario, { minutes, projects, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"

type Options = ScenarioOptions & {
  /** Also the header's data (Chat board states). */
  header?: boolean
  /** `false`: Vector ignores the open repository's own settings, so its menu offers "Trust this repository…". */
  trusted?: boolean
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
export const SIM_ID = "ses_sim"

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

export default function scenario(options: Options = {}): Scenario {
  const open = projects[0]!
  const base = baseScenario(options)
  const inner = options.header ? withHeader(base, options) : base
  type Row = (typeof inner.mock.sessions)[number] & { directory?: string; parentID?: string }
  const rows: Row[] = [
    {
      id: SIM_ID,
      slug: "sim",
      projectID: open.id,
      directory: open.directory,
      title: "Check Remote’s Sessions screen on iPhone",
      version: "dev",
      time: { created: minutes(61), updated: minutes(60) },
    },
    ...inner.mock.sessions,
  ]
  const sessions = rows.map((row) => ({
    ...row,
    ...(row.id === PINNED_ID ? { title: "Release 1.99.114 checklist" } : {}),
    ...(READY.test(row.id) ? { summary: { additions: 0, deletions: 0, files: 1 } } : {}),
    ...(STARTED[row.id] ? { time: { ...(row.time as object), created: minutes(STARTED[row.id]!) } } : {}),
  }))
  // A server lists a repository's root sessions; the sessions an agent started under one reach the app as events.
  const roots = sessions.filter((row) => !row.parentID)
  const started = sessions
    .filter((row) => row.parentID)
    .map((info) => ({ directory: info.directory, payload: { type: "session.created", properties: { info } } }))

  return {
    ...inner,
    mock: {
      ...inner.mock,
      sessions,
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
        ? { "vector.global.dat:project-trust": JSON.stringify({ answers: { [`local\u0000${open.directory}`]: "dismissed" } }) }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "platform", { get: () => "MacIntel" })
      })
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? roots.filter((row) => row.directory === directory) : roots)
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
      await page.route(/\/project(?:\?|$)/, (route) => (data(route) ? json(route, projects.map(record)) : route.fallback()))
      await page.route(/\/project\/current(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        const item = projects.find((project) => project.directory === directory)
        return item ? json(route, record(item)) : route.fallback()
      })
      // Each repository's own branch. With the header's data the open one keeps the branch the header draws.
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
