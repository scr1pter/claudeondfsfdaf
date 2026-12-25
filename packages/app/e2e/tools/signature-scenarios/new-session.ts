// New session's data (U14). Chat view=new: the sidebar sample with the open repository on `main`, which is what the
// board's branch chip and tree draw on this screen. Onboarding step=welcome: `first`, a computer with no project and
// no model yet. The states no board draws have an option each: an engine that stopped answering, and a project with a
// very long name.

import type { Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { NOW, projects, type Scenario, type ScenarioOptions } from "./base"
import sidebarScenario from "./sidebar"
import { SIM_ID } from "./simulator"

export const HOME = "/Users/you"
export const LONG = "the-quarterly-reporting-pipeline-and-everything-that-hangs-off-it"

export type NewSessionOptions = ScenarioOptions & {
  /** Nothing connected and no project: the first run. */
  first?: boolean
  /** The first run with a model connected and a project open: the third step is next. */
  setup?: boolean
  /** Projects are known, but the draft is in the home folder, so none is chosen. */
  home?: boolean
  /** A folder inside vector can be opened as well; the engine names the repository it is in. */
  inside?: boolean
  /** The repositories are on no branch, as after checking out a commit. */
  detached?: boolean
  /** The engine answers nothing about its health. */
  offline?: boolean
  /** The engine has no research agent in vector-codium, so Deep research cannot run there. */
  noResearch?: boolean
  /** The engine cannot say which models vector-codium has. */
  unread?: boolean
  /** The second server of the startup fixture (127.0.0.1:4097): it refuses, or it never answers. */
  other?: "down" | "silent"
  /** The open project has a very long name, and five more follow it. */
  long?: boolean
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
/** Getting started opens over this screen on a first start; here it was closed. */
const CLOSED = JSON.stringify({ tour: true })
const folder = (route: Route) => new URL(route.request().url()).searchParams.get("directory")

export default function scenario(options: NewSessionOptions = {}): Scenario {
  const inner = sidebarScenario({ ...options, header: true, without: [SIM_ID] })
  const open = projects[0]!
  const long = `${HOME}/${LONG}`
  const directory = options.first || options.home ? HOME : options.long ? long : open.directory
  const list = options.first
    ? []
    : options.long
      ? [long, ...projects.map((item) => item.directory), `${HOME}/notes`]
      : [...(options.inside ? [`${HOME}/vector/packages/app`] : []), ...projects.map((item) => item.directory)]
  return {
    ...inner,
    directory,
    mock: {
      ...inner.mock,
      directory,
      ...(options.first
        ? {
            provider: { all: [], connected: [], default: {} },
            sessions: [],
            sessionStatus: {},
            permissions: [],
            events: () => [],
          }
        : {}),
    },
    storage: {
      ...inner.storage,
      "vector.global.dat:server": JSON.stringify({
        projects: { local: list.map((worktree, index) => ({ worktree, expanded: index < 2 })) },
        lastProject: list[0] ? { local: list[0] } : {},
      }),
      ...(options.setup ? { "vector.onboarding.v1": CLOSED } : {}),
      ...(options.first
        ? {
            // A first run: nothing done yet, no model picked before, no plan.
            "vector.onboarding.v1": CLOSED,
            "vector.global.dat:model": JSON.stringify({ user: [], recent: [], variant: {} }),
            "vector.global.dat:notification": JSON.stringify({ list: [] }),
            "vector.global.dat:shell.pinned": JSON.stringify({ keys: [] }),
            "vector.signature.fake.codium.v1": "",
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      const branch = (route: Route) => projects.find((item) => item.directory === folder(route))?.branch ?? "main"
      await page.route(/\/vcs(?:\?|$)/, (route) =>
        data(route)
          ? json(route, { ...(options.detached ? {} : { branch: branch(route) }), default_branch: "main" })
          : route.fallback(),
      )
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        data(route)
          ? json(route, {
              branches: ["main", "scope-evidence", "codium", "hands"].map((name) => ({
                name,
                current: name === branch(route),
              })),
            })
          : route.fallback(),
      )
      // The engine answers for the folder it is asked about; without one it answers for its own.
      await page.route(/\/path(?:\?|$)/, (route) => {
        const asked = folder(route) ?? directory
        return data(route)
          ? json(route, { state: asked, config: asked, worktree: asked, directory: asked, home: HOME })
          : route.fallback()
      })
      // The folder dialog's search: the engine answers a list, here an empty one.
      await page.route(/\/find\/file(?:\?|$)/, (route) => (data(route) ? json(route, []) : route.fallback()))
      // The same for one folder's list, which the Signature folder dialog asks for instead.
      await page.route(/\/file(?:\?|$)/, (route) => (data(route) ? json(route, []) : route.fallback()))
      if (options.long) {
        const record = (worktree: string, id: string) => ({
          id,
          worktree,
          vcs: "git",
          time: { created: NOW, updated: NOW },
          sandboxes: [],
        })
        const others = [record(long, "proj_long"), record(`${HOME}/notes`, "proj_notes")]
        await page.route(/\/project\/current(?:\?|$)/, (route) => {
          const item = others.find((project) => project.worktree === folder(route))
          return data(route) && item ? json(route, item) : route.fallback()
        })
        await page.route(/\/project(?:\?|$)/, (route) =>
          data(route)
            ? json(route, [...projects.map((item) => record(item.directory, item.id)), ...others])
            : route.fallback(),
        )
      }
      if (options.first) {
        await page.route(/\/project(?:\?|$)/, (route) => (data(route) ? json(route, []) : route.fallback()))
        await page.route(/\/session(?:\?|$)/, (route) => (data(route) ? json(route, []) : route.fallback()))
      }
      // The home folder is no repository: the engine keeps it in its "global" project, whose own folder is "/".
      if (options.inside)
        await page.route(/\/project\/current(?:\?|$)/, (route) => {
          const top = projects.find((item) => folder(route)?.startsWith(`${item.directory}/`))
          return data(route) && top
            ? json(route, {
                id: top.id,
                worktree: top.directory,
                vcs: "git",
                time: { created: NOW, updated: NOW },
                sandboxes: [],
              })
            : route.fallback()
        })
      if (options.home) {
        const record = (item: { id: string; directory: string }) => ({
          id: item.id,
          worktree: item.directory,
          vcs: "git",
          time: { created: NOW, updated: NOW },
          sandboxes: [],
        })
        const all = [record({ id: "global", directory: "/" }), ...projects.map(record)].toSorted((a, b) =>
          a.id.localeCompare(b.id),
        )
        await page.route(/\/project(?:\?|$)/, (route) => (data(route) ? json(route, all) : route.fallback()))
        await page.route(/\/project\/current(?:\?|$)/, (route) =>
          data(route)
            ? json(
                route,
                all.find((item) => item.worktree === folder(route)) ?? all.find((item) => item.id === "global"),
              )
            : route.fallback(),
        )
      }
      if (options.unread)
        await page.route(/\/provider(?:\?|$)/, (route) =>
          data(route) && folder(route)?.endsWith("vector-codium")
            ? json(route, { name: "UnknownError", data: { message: "No" } }, 500)
            : route.fallback(),
        )
      if (options.noResearch)
        await page.route(/\/agent(?:\?|$)/, (route) =>
          data(route) && folder(route)?.endsWith("vector-codium")
            ? json(route, [{ name: "build", mode: "primary" }])
            : route.fallback(),
        )
      if (options.offline)
        await page.route(/\/global\/health(?:\?|$)/, (route) => (data(route) ? json(route, {}, 503) : route.fallback()))
      if (options.other) {
        await page.route(/127\.0\.0\.1:4097\//, (route) => (options.other === "down" ? route.abort() : undefined))
        // The start check asks for ten seconds and keeps an answer for a moment, so it needs a clock that runs.
        await page.clock.setSystemTime(new Date(NOW))
      }
    },
    paths: { ...inner.paths, home: "/", "new-session": options.first ? "/" : `/${base64Encode(directory)}/session` },
  }
}
