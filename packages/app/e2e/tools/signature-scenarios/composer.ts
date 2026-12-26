// The composer's data on top of the header sample (U12), for the states where the agent works. The Chat board writes
// its work line "1m 12s · Codium · 1 running task · Double-checking 1 finding" and counts 2 helpers in the stop menu,
// so here the turn started 72 seconds ago, the snapshot task reports that step, and a second helper waits in the
// queue behind it (queued helpers stop with "Stop including helpers" but are not running tasks). base.ts and
// header.ts stay as they are; this file wraps them.

import baseScenario, { NOW, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"

const STARTED = NOW - 72_000
const STEP = "Double-checking 1 finding"

type Message = { info: { role?: string; time: Record<string, number> } & Record<string, unknown>; parts: unknown[] }
type Task = { id: string; sessionID: string; title: string; status: string } & Record<string, unknown>

/** Adds the composer's data to a scenario built by header.ts (or by a file that wraps it). */
export function withComposer(scenario: Scenario, options: ScenarioOptions = {}): Scenario {
  if (options.status !== "busy") return scenario
  const messages = scenario.mock.pageMessages
  const tasks = scenario.mock.taskList
  return {
    ...scenario,
    mock: {
      ...scenario.mock,
      // The running turn is the assistant message with no end: the work line counts from when it was made.
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Message[]; cursor?: string }
        if (id !== WARN_ID) return page
        return {
          ...page,
          items: page.items.map((item) => ({
            ...item,
            info: {
              ...item.info,
              time: { ...item.info.time, created: item.info.role === "assistant" ? STARTED : STARTED - 500 },
            },
          })),
        }
      },
      taskList: (input) => {
        const list = tasks?.(input) as { tasks: Task[]; truncated: boolean } | undefined
        const first = list?.tasks[0]
        if (!list || !first) return list
        return {
          ...list,
          tasks: [
            { ...first, currentStep: STEP },
            ...list.tasks.slice(1),
            {
              ...first,
              id: "ses_snapshot_check",
              sessionID: "ses_snapshot_check",
              title: "Check the snapshot against the diff",
              status: "queued",
              elapsedMs: 0,
            },
          ],
        }
      },
    },
  }
}

export default function scenario(options: ScenarioOptions = {}): Scenario {
  return withComposer(withHeader(baseScenario(options), options), options)
}
