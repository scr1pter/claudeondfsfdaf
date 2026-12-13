// The side panel's data on top of the header sample (U15): the six changed files the Changes pane lists, so the
// strip's badge reads 6 as the Changes board draws it. base.ts and header.ts stay as they are; this file wraps them.
// The file contents (the rows, the hunks) belong to the Changes screen; this only gives the count and the totals.

import baseScenario, { type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"

// +318 −32 in all, the board's header line.
const CHANGED = [
  { file: "packages/app/src/vectorscope/ai-review.ts", additions: 96, deletions: 14 },
  { file: "packages/app/src/vectorscope/pull-requests.tsx", additions: 71, deletions: 9 },
  { file: "packages/app/src/vectorscope/evidence.ts", additions: 64, deletions: 0 },
  { file: "packages/app/src/vectorscope/evidence.test.ts", additions: 58, deletions: 0 },
  { file: "packages/app/src/i18n/en.ts", additions: 12, deletions: 3 },
  { file: "packages/core/src/vectorscope/finding.ts", additions: 17, deletions: 6 },
]

/** Adds the side panel's data to a scenario built by base.ts (or by a file that wraps it). */
export function withPanels(scenario: Scenario): Scenario {
  return {
    ...scenario,
    mock: {
      ...scenario.mock,
      vcsDiff: CHANGED.map((item) => ({ ...item, patch: "", status: "modified" })),
    },
  }
}

export default function scenario(options: ScenarioOptions = {}): Scenario {
  return withPanels(withHeader(baseScenario(options), options))
}
