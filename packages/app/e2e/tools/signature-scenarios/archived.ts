// A server that keeps its sessions, for archiving and unarchiving (U56.4): it lists archived sessions when asked, takes
// `PATCH /session/:id` and tells every window that is open on it, as the engine does. One server, any number of pages.
import type { Page, Route } from "@playwright/test"
import { WARN_ID, installScenario, minutes, projects, type Scenario } from "./base"
import treeScenario from "./sidebar"

type Info = {
  id: string
  title: string
  directory: string
  parentID?: string
  time: { created: number; updated: number; archived?: number }
}
/** The engine resolves the folder it is asked for, so a last slash makes no difference to it. */
const folder = (path: string) => path.replace(/\/+$/, "")

type Event = { directory: string; payload: { type: string; properties: object } }

const archivedSession = (id: string, title: string, days: number, project = projects[0]!): Info => {
  const at = minutes(days * 24 * 60)
  return Object.assign(
    { id, title, directory: project.directory, time: { created: at, updated: at, archived: at + 60_000 } },
    { slug: id, projectID: project.id, version: "dev" },
  )
}
export const RELEASE = { id: "ses_rel113", title: "Release 1.99.113" }
export const LOGS = { id: "ses_logs", title: "Trim the update logs" }
export const SITE = { id: "ses_banner", title: "Drop the old banner" }

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const request = (route: Route) => ["fetch", "xhr"].includes(route.request().resourceType())

export function archiveServer() {
  const setup: Scenario = treeScenario()
  const sessions = new Map<string, Info>(
    [
      ...(setup.mock.sessions as unknown as Info[]).filter((row) => !row.parentID),
      archivedSession(RELEASE.id, RELEASE.title, 6),
      archivedSession(LOGS.id, LOGS.title, 9),
      archivedSession(SITE.id, SITE.title, 20, projects[3]),
    ].map((row) => [row.id, row]),
  )
  // The helpers reach the app as events.
  const log = [...(setup.mock.events?.() ?? [])] as Event[]
  /** What the windows sent: `archive` or `unarchive`, and the session. */
  const writes: string[] = []
  const held: (() => void)[] = []
  // The open questions of vector's sessions, for a window that is opened or reloaded.
  const questions: { sessionID: string }[] = []
  const state = {
    fail: false,
    hold: false,
    holdList: false,
    /** Keeps the app's own list back: the recent sessions, without the archived ones. */
    holdRecent: false,
    failList: false,
    quiet: false,
    missing: "",
    /** The engine says this folder is not there, as of a worktree deleted outside the app. */
    away: "",
    /** How often reading a helper is refused. */
    refuse: 0,
  }
  /** The folders whose archived sessions were asked for. */
  const reads: string[] = []
  /** The vector repository's extra worktree folders. */
  const worktrees: string[] = []
  const send = (type: string, directory: string, properties: object) =>
    log.push({ directory, payload: { type, properties } })

  const setArchived = (id: string, archived: number | null) => {
    const before = sessions.get(id)!
    const info = { ...before, time: { ...before.time, archived: archived ?? undefined } }
    sessions.set(id, info)
    if (!state.quiet)
      send("session.updated", info.directory, {
        sessionID: id,
        info,
        ...(archived === null && before.time.archived ? { unarchived: true } : {}),
      })
    return info
  }
  const wait = () => new Promise<void>((resolve) => held.push(resolve))

  return {
    setup,
    sessions,
    writes,
    reads,
    worktrees,
    state,
    /** Lets the answers go that `hold` and `holdList` keep back. */
    release: () => held.splice(0).forEach((go) => go()),
    waiting: () => held.length,
    /** Another client of the same server, which may run where the clock is behind. */
    archive: (id: string, at = minutes(0)) => setArchived(id, at),
    unarchive: (id: string) => setArchived(id, null),
    /** Its agent works on: an update that has nothing to do with the archive. */
    update: (id: string) => {
      const info = sessions.get(id)!
      send("session.updated", info.directory, { sessionID: id, info: { ...info } })
    },
    /** Its agent's update from just before it was archived, told only now. */
    late: (id: string) => {
      const info = sessions.get(id)!
      send("session.updated", info.directory, {
        sessionID: id,
        info: { ...info, time: { ...info.time, archived: undefined } },
      })
    },
    /** What an agent of the vector repository says: its status, an approval or a question. Helpers are told of only here. */
    tell: (type: string, properties: { sessionID: string } & Record<string, unknown>) => {
      if (type === "question.asked") questions.push(properties)
      if (type === "session.status")
        Object.assign(setup.mock.sessionStatus ?? {}, { [properties.sessionID]: properties.status })
      if (!state.quiet) send(type, projects[0]!.directory, properties)
    },
    /** A helper says something of itself, which puts it in the app's list. */
    helper: (id: string) => {
      const info = (setup.mock.sessions as unknown as Info[]).find((row) => row.id === id)!
      send("session.updated", info.directory, { sessionID: id, info: { ...info, time: { ...info.time } } })
    },
    forget: (id: string) => sessions.delete(id),
    /** Another client starts a session. */
    create: (id: string, title: string, directory?: string) => {
      const info = Object.assign(archivedSession(id, title, 0), {
        time: { created: minutes(0), updated: minutes(0) },
        ...(directory ? { directory } : {}),
      })
      sessions.set(id, info)
      send("session.created", info.directory, { sessionID: id, info })
    },
    /** Another client deletes one. */
    remove: (id: string) => {
      const info = sessions.get(id)!
      sessions.delete(id)
      send("session.deleted", info.directory, { sessionID: id, info })
    },
    /** More sessions than the app's own list asks for, started long ago. */
    fill: (count: number) =>
      Array.from({ length: count }, (_, index) => `ses_fill_${index}`).forEach((id, index) => {
        const at = minutes((60 + index) * 24 * 60)
        sessions.set(
          id,
          Object.assign(archivedSession(id, `Old work ${index}`, 0), { time: { created: at, updated: at } }),
        )
      }),
    reconnected: () => send("server.connected", "global", {}),
    async install(page: Page, baseURL: string) {
      let told = 0
      // The engine greets each window that connects; only a second greeting is a reconnect. A window connects before it has
      // loaded, and the fake server reads the events once before there is one.
      let greet = false
      page.on("request", (request) => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) greet = true
      })
      const events = () => {
        const greeting = greet ? [{ directory: "global", payload: { type: "server.connected", properties: {} } }] : []
        greet = false
        return [...greeting, ...log.slice(told, (told = log.length))]
      }
      await installScenario(page, { ...setup, mock: { ...setup.mock, events } }, baseURL)
      await page.route(/\/session(?:\?|$)/, (route) => {
        const url = new URL(route.request().url())
        if (!request(route) || route.request().method() !== "GET") return route.fallback()
        const directory = url.searchParams.get("directory")
        const archived = url.pathname.endsWith("/experimental/session") && url.searchParams.get("archived") === "true"
        if (directory && archived) reads.push(directory)
        // The session list sends archived sessions too; the app leaves them out.
        const rows = [...sessions.values()].filter((row) => !directory || folder(row.directory) === folder(directory))
        if (!url.pathname.endsWith("/experimental/session")) {
          const recent = rows
            .toSorted((a, b) => b.time.updated - a.time.updated)
            .slice(0, Number(url.searchParams.get("limit") ?? rows.length))
          return state.holdRecent ? wait().then(() => json(route, recent)) : json(route, recent)
        }
        if (state.failList || (directory && directory === state.missing)) return json(route, { message: "No" }, 500)
        const cursor = Number(url.searchParams.get("cursor") ?? Infinity)
        const body = rows
          .filter((row) => url.searchParams.get("archived") === "true" || !row.time.archived)
          .filter((row) => row.time.updated < cursor)
          .sort((a, b) => b.time.updated - a.time.updated)
          .slice(0, Number(url.searchParams.get("limit") ?? 100))
        return state.holdList ? wait().then(() => json(route, body)) : json(route, body)
      })
      await page.route(/\/project(?:\?|$)/, (route) => {
        if (!request(route) || !worktrees.length) return route.fallback()
        const time = { created: minutes(10_000), updated: minutes(10_000) }
        return json(
          route,
          projects.map((item, index) => ({
            id: item.id,
            worktree: item.directory,
            vcs: "git",
            name: item.name,
            time,
            sandboxes: index ? [] : worktrees,
          })),
        )
      })
      await page.route(/\/question(?:\?|$)/, (route) => {
        if (!request(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, !directory || directory === projects[0]!.directory ? questions : [])
      })
      await page.route(
        (url) => !!state.away && url.searchParams.get("directory") === state.away,
        (route) => {
          const url = new URL(route.request().url())
          if (url.pathname.endsWith("/experimental/session")) reads.push(state.away)
          return json(
            route,
            { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } },
            500,
          )
        },
      )
      // The palette also searches files, which the mock does not know.
      await page.route(/\/find\/file(?:\?|$)/, (route) => (request(route) ? json(route, []) : route.fallback()))
      await page.route(/\/session\/ses_[^/?]+(?:\?|$)/, async (route) => {
        if (!request(route)) return route.fallback()
        const id = new URL(route.request().url()).pathname.split("/").pop()!
        const helper = (setup.mock.sessions as unknown as Info[]).find((row) => row.id === id && row.parentID)
        if (helper && route.request().method() === "GET" && state.refuse > 0) {
          state.refuse--
          return json(route, { message: "Busy" }, 503)
        }
        if (helper && route.request().method() === "GET") return json(route, helper)
        if (!sessions.has(id))
          return json(route, { name: "NotFoundError", data: { message: "Session not found" } }, 404)
        if (route.request().method() !== "PATCH") return json(route, sessions.get(id))
        const { time } = route.request().postDataJSON() as { time: { archived: number | null } }
        writes.push(`${time.archived === null ? "unarchive" : "archive"} ${id}`)
        if (state.fail) return json(route, { name: "UnknownError", data: { message: "Disk full" } }, 500)
        const info = setArchived(id, time.archived)
        if (state.hold) await wait()
        return json(route, info)
      })
    },
  }
}

export { WARN_ID }
export default () => archiveServer().setup
