// The side panel's data on top of the header sample (U15): the six changed files the Changes board lists (its `ALL`,
// Changes.dc.html 1119-1160), so the strip's badge reads 6 and the pane's totals read +318 −32 as drawn, and an empty
// file tree, so the panel's tree has an answer to draw. base.ts and header.ts stay as they are; this file wraps them.
// The file contents (the rows' hunks) belong to the Changes screen; this gives the names, the counts and the totals.

import baseScenario, { projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"

const CHANGED = [
  { file: "packages/app/src/features/pull-requests/ai-review.ts", additions: 93, deletions: 14, status: "modified" },
  { file: "packages/app/src/features/pull-requests/pull-requests.tsx", additions: 41, deletions: 6, status: "modified" },
  { file: "packages/core/src/review/model-evidence.ts", additions: 38, deletions: 9, status: "modified" },
  { file: "packages/core/src/review/config.ts", additions: 12, deletions: 3, status: "modified" },
  { file: "packages/app/src/i18n/en.ts", additions: 6, deletions: 0, status: "modified" },
  { file: "packages/core/test/review/model-evidence.test.ts", additions: 128, deletions: 0, status: "added" },
].map((item) => ({ ...item, patch: "" }))

/** Adds the side panel's data to a scenario built by base.ts (or by a file that wraps it). */
export function withPanels(scenario: Scenario): Scenario {
  return {
    ...scenario,
    mock: {
      ...scenario.mock,
      vcsDiff: CHANGED,
      // The panel's file tree lists the project's folder; with no answer the app reports a failed listing.
      fileList: () => [],
      // The session's own changes, announced the way header.ts does, with the board's files.
      events: () => [
        {
          directory: projects[0]!.directory,
          payload: { type: "session.diff", properties: { sessionID: WARN_ID, diff: CHANGED } },
        },
      ],
    },
    setup: async (page, baseURL) => {
      await scenario.setup?.(page, baseURL)
      // Registered after header.ts's route for the same address, so this answer wins.
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) =>
        route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
          ? route.fulfill({
              status: 200,
              contentType: "application/json",
              headers: { "access-control-allow-origin": "*" },
              body: JSON.stringify(CHANGED),
            })
          : route.fallback(),
      )
    },
  }
}

export default function scenario(options: ScenarioOptions = {}): Scenario {
  return withPanels(withHeader(baseScenario(options), options))
}
