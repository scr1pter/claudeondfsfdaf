// The Simulator board's session on top of the header and panel samples (U10B): "Check Remote’s Sessions screen on
// iPhone" (Simulator.dc.html 915) in the vector project, on `main`, with its first prompt and answer, no changed file
// and no background task. Header row 1 then reads as the board's: the title, `main`, and no count badge on Tasks or
// Changes (the boards that drive their header from data draw the Changes badge only when files changed, Plan 1076).
// base.ts, header.ts and panels.ts stay as they are; this file wraps them.

import type { Route } from "@playwright/test"
import baseScenario, { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"
import { withPanels } from "./panels"

export const SIM_ID = "ses_sim"
export const SIM_TITLE = "Check Remote’s Sessions screen on iPhone"
export const SIM_BRANCH = "main"

type Item = { info: Record<string, unknown>; parts: unknown[] }

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

/** Adds the Simulator board's session to a scenario built on header.ts and opens the route on it. */
export function withSimulator(scenario: Scenario, options: ScenarioOptions = {}): Scenario {
  const open = projects[0]!
  const messages = scenario.mock.pageMessages
  const sessions = [
    ...scenario.mock.sessions,
    {
      id: SIM_ID,
      slug: "sim",
      projectID: open.id,
      directory: open.directory,
      title: SIM_TITLE,
      version: "dev",
      // A Codium session, as header.ts marks the Warn session (row 2's pill reads Codium).
      codiumSteps: 1,
      unpricedSteps: 1,
      tokensOwnOnly: true,
      subagentTokensOwnOnly: true,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: minutes(2), updated: minutes(1) },
    },
  ]
  // The Warn session's two messages give the model, the agent and the times; the words are the board's (352, 359).
  const transcript = () => {
    const [user, assistant] = (messages(WARN_ID, 100) as { items: Item[] }).items
    const text = (id: string, messageID: string, value: string) => ({
      id,
      sessionID: SIM_ID,
      messageID,
      type: "text",
      text: value,
    })
    return [
      {
        info: { ...user!.info, id: "msg_2000_user", sessionID: SIM_ID },
        parts: [
          text(
            "prt_sim_user",
            "msg_2000_user",
            "Check Remote’s Sessions screen on iPhone. The Done tab looks empty even when sessions finished today.",
          ),
        ],
      },
      {
        info: { ...assistant!.info, id: "msg_2001_assistant", sessionID: SIM_ID, parentID: "msg_2000_user" },
        parts: [
          text(
            "prt_sim_answer",
            "msg_2001_assistant",
            "I’ll build Remote, open Sessions in the simulator and tap through the tabs.",
          ),
        ],
      },
    ]
  }
  return {
    ...scenario,
    sessionID: SIM_ID,
    mock: {
      ...scenario.mock,
      sessions,
      // The checkout is clean on `main`: the Changes pane, brought forward on this session, lists no file either.
      vcsDiff: [],
      sessionStatus: {
        ...(scenario.mock.sessionStatus as Record<string, unknown>),
        // The Warn session rests on this board; the Simulator session is the one at work.
        [WARN_ID]: { type: "idle" },
        ...(options.status === "busy" ? { [SIM_ID]: { type: "busy" } } : {}),
      },
      pageMessages: (id, limit, before) => (id === SIM_ID ? { items: transcript() } : messages(id, limit, before)),
    },
    setup: async (page, baseURL) => {
      await scenario.setup?.(page, baseURL)
      // Registered after header.ts's routes for the same addresses, so these answers win.
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? sessions.filter((row) => row.directory === directory) : sessions)
      })
      await page.route(/\/vcs(?:\?|$)/, (route) =>
        data(route) ? json(route, { branch: SIM_BRANCH, default_branch: SIM_BRANCH }) : route.fallback(),
      )
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        data(route)
          ? json(route, {
              branches: [SIM_BRANCH, "scope-evidence", "codium", "hands"].map((name) => ({
                name,
                current: name === SIM_BRANCH,
              })),
            })
          : route.fallback(),
      )
    },
    paths: { ...scenario.paths, session: scenario.paths.session.replace(WARN_ID, SIM_ID) },
  }
}

export default function scenario(options: ScenarioOptions = {}): Scenario {
  return withSimulator(withPanels(withHeader(baseScenario(options), options)), options)
}
