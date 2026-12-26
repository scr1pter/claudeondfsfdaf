// The Search board's files and sessions on top of the tree's data (U23). The mock server has no file search, so this
// answers /find/file as the engine does: paths that contain what was typed. Fakes only.

import type { Route } from "@playwright/test"
import { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import commandsScenario from "./commands"

export const FILES = [
  "packages/engine/src/cli/cmd/review.render.ts",
  "packages/app/src/features/pull-requests/ai-review.ts",
  "packages/core/src/review/model-evidence.ts",
  "packages/core/test/review/model-evidence.test.ts",
  "packages/app/src/components/settings-v2/models.tsx",
  "packages/app/src/features/pull-requests/pull-requests.tsx",
  "packages/app/src/components/dialog-select-file.tsx",
  "packages/ui/src/components/icon.tsx",
]

/** The engine's search is loose: it also answers paths that only resemble what was typed. */
const FUZZY: Record<string, string[]> = { models: ["packages/core/src/modal-stack.ts"] }

type Options = ScenarioOptions & Parameters<typeof commandsScenario>[0] & {
  /** The server answers no list of sessions for the second repository. */
  brokenList?: boolean
  /** Milliseconds the file search takes for a query. */
  delay?: Record<string, number>
  /** Milliseconds every list of sessions takes. */
  slowList?: number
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

export default function scenario(options: Options = {}): Scenario {
  const inner = commandsScenario(options)
  const second = projects[1]!
  const session = (id: string, title: string, project: (typeof projects)[number], ago: number, rest: object = {}) => ({
    id,
    slug: id,
    projectID: project.id,
    directory: project.directory,
    title,
    version: "dev",
    time: { created: minutes(ago), updated: minutes(ago), ...rest },
  })
  // The board's times: this one ended two hours ago.
  const listed = (inner.mock.sessions as { id: string; time: object }[]).map((row) =>
    row.id === WARN_ID ? { ...row, time: { created: minutes(150), updated: minutes(120) } } : row,
  )
  const extra = [
    session("ses_default_model", "Pick a default model for subagents", second, 3 * 24 * 60),
    session("ses_rename_tabs", "Rename review panel tabs", projects[0]!, 21 * 24 * 60, { archived: minutes(60) }),
  ]
  return {
    ...inner,
    mock: {
      ...inner.mock,
      sessions: listed,
      fileContent: (path: string) => ({ type: "text", content: `// ${path}\n` }),
      // The top of the repository: the palette's file list while nothing is typed.
      fileList: (path?: string) =>
        path
          ? []
          : ["README.md", "package.json"].map((name) => ({
              name,
              path: name,
              absolute: `${projects[0]!.directory}/${name}`,
              type: "file",
              ignored: false,
            })),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/find\/file(?:\?|$)/, async (route) => {
        if (!data(route)) return route.fallback()
        const query = new URL(route.request().url()).searchParams.get("query") ?? ""
        const wait = options.delay?.[query]
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
        return json(route, FILES.filter((path) => path.toLowerCase().includes(query.toLowerCase())).concat(FUZZY[query] ?? []))
      })
      const rows = [...listed, ...extra] as { directory?: string; parentID?: string }[]
      await page.route(/\/session(?:\?|$)/, async (route) => {
        if (!data(route)) return route.fallback()
        if (options.slowList) await new Promise((resolve) => setTimeout(resolve, options.slowList))
        const directory = new URL(route.request().url()).searchParams.get("directory")
        if (options.brokenList && directory === second.directory) return json(route, { message: "no" }, 500)
        return json(
          route,
          rows.filter((row) => !row.parentID && (!directory || row.directory === directory)),
        )
      })
    },
  }
}
