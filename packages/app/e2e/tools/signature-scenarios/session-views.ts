// SessionTools view=notfound and view=child (U34A): the same sample, opened on a session the server does not have, or
// on the subagent "Swarm worker 2". It wraps the sidebar scenario; the sample itself stays as it is.
import { NOW, type Scenario } from "./base"
import { replyParts } from "./conversation"
import sidebarScenario from "./sidebar"

export const MISSING_ID = "ses_2f91c4a07ffeK8mTq3VbXwR6nD"
export const CHILD_ID = "ses_swarm2"
const MENU = "packages/app/src/components/menu.tsx"

type Options = NonNullable<Parameters<typeof sidebarScenario>[0]> & { view?: "missing" | "child" }

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario({ ...options, header: true })
  const id = options.view === "missing" ? MISSING_ID : CHILD_ID
  const messages = inner.mock.pageMessages
  return {
    ...inner,
    sessionID: id,
    mock: {
      ...inner.mock,
      pageMessages: (sessionID, limit, before) =>
        sessionID === CHILD_ID
          ? { items: work(messages(inner.sessionID, limit, before) as { items: Item[] }, inner.directory) }
          : messages(sessionID, limit, before),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/vcs(?:\?|$)/, (route) =>
        ["fetch", "xhr"].includes(route.request().resourceType())
          ? route.fulfill({
              status: 200,
              contentType: "application/json",
              headers: { "access-control-allow-origin": "*" },
              body: JSON.stringify({ branch: "main", default_branch: "main" }),
            })
          : route.fallback(),
      )
      await page.route(new RegExp(`/session/${MISSING_ID}(?:\\?|$)`), (route) => {
        if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
        return route.fulfill({
          status: 404,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({
            _tag: "SessionNotFoundError",
            sessionID: MISSING_ID,
            message: `Session not found: ${MISSING_ID}`,
          }),
        })
      })
    },
    paths: { ...inner.paths, session: inner.paths.session!.replace(inner.sessionID, id) },
  }
}

type Item = { info: Record<string, unknown> & { id: string }; parts: Record<string, unknown>[] }

/** The subagent's own turn: what it was asked, and the edit it makes. */
function work(page: { items: Item[] }, directory: string) {
  const [user, reply] = page.items
  if (!user || !reply) return page.items
  const start = NOW - 120_000
  const make = replyParts(reply.info.id, directory)
  const own = (parts: object[]) => parts.map((part) => ({ ...part, sessionID: CHILD_ID }))
  return [
    {
      info: { ...user.info, sessionID: CHILD_ID, time: { created: start }, summary: { diffs: [] } },
      parts: own([
        { id: "prt_child_ask", messageID: user.info.id, type: "text", text: "Read menus twice only when they change." },
      ]),
    },
    {
      info: { ...reply.info, sessionID: CHILD_ID, time: { created: start } },
      parts: own([
        make.text("The menu reads its rows again on every key. I’ll keep the focus where it was.", start + 1_000),
        make.edit(MENU, start + 2_000, 142, 18),
      ]),
    },
  ]
}
