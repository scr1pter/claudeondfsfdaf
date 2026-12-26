// The Automations board's data: its automations in a stand-in for the desktop scheduler (`window.api.scheduledAgents`,
// which a web build does not have), and the board's clock, Wednesday, Nov 11 at 5:00 PM. Nothing here runs anything:
// the stand-in keeps a list and answers from it. It follows packages/desktop/src/main/scheduled-agents.ts in what a new
// record, a pause and a resume become; it never starts a run, and it does not work out a new time on a resume.
import type { Page } from "@playwright/test"
import type { AutomationRecord } from "../../../src/features/scheduled/schedule-model"
import baseScenario, { minutes, NOW, projects, type Scenario } from "./base"
import { withSidebar } from "./sidebar"

export const BOARD_NOW = Date.parse("2026-11-11T17:00:00.000Z")

const folder = (name: string) => projects.find((item) => item.name === name)!.directory
const created = "2026-11-02T09:00:00.000Z"

export const nightly: AutomationRecord = {
  id: "nightly",
  title: "Nightly branch review",
  prompt:
    "Review the scope-evidence branch against main with Vectorscope. List anything blocking and open the findings in this session.",
  recurrence: { kind: "daily", time: "02:00" },
  directory: folder("vector"),
  targets: [{ directory: folder("vector"), sessionId: "ses_warn" }],
  runAt: "2026-11-12T02:00:00.000Z",
  status: "scheduled",
  createdAt: created,
  // The board has Vectorscope's "not reviewed" here. The scheduler keeps no such state: a refused run is a failed one.
  results: [
    {
      directory: folder("vector"),
      status: "failed",
      startedAt: "2026-11-11T02:00:00.000Z",
      completedAt: "2026-11-11T02:00:00.000Z",
      error: "Vector Local was on, so cloud models were refused",
    },
  ],
}
export const morning: AutomationRecord = {
  id: "morning",
  title: "Morning repo brief",
  prompt: "Summarise what changed since yesterday and open issues for anything broken.",
  recurrence: { kind: "weekdays", time: "08:00" },
  directory: folder("vector"),
  targets: [{ directory: folder("vector") }, { directory: folder("vectordev.ai") }],
  runAt: "2026-11-12T08:00:00.000Z",
  status: "scheduled",
  createdAt: created,
  missedRuns: 2,
  results: [
    {
      directory: folder("vector"),
      sessionId: "ses_older_1",
      status: "completed",
      startedAt: "2026-11-11T08:00:00.000Z",
      completedAt: "2026-11-11T08:00:00.000Z",
    },
    {
      directory: folder("vectordev.ai"),
      sessionId: "ses_site_1",
      status: "failed",
      startedAt: "2026-11-11T08:00:00.000Z",
      completedAt: "2026-11-11T08:00:00.000Z",
    },
  ],
}
export const weekly: AutomationRecord = {
  id: "weekly",
  title: "Weekly review",
  prompt: "Write a short review of the week’s merged work and what is still open.",
  recurrence: { kind: "weekly", weekday: 5, time: "16:00" },
  directory: folder("vector"),
  targets: [{ directory: folder("vector"), sessionId: "ses_older_0" }],
  runAt: "2026-11-13T16:00:00.000Z",
  status: "canceled",
  paused: true,
  createdAt: created,
  results: [
    {
      directory: folder("vector"),
      sessionId: "ses_older_0",
      status: "completed",
      startedAt: "2026-11-06T16:00:00.000Z",
      completedAt: "2026-11-06T16:00:00.000Z",
    },
  ],
}

type Call = [name: string, ...args: unknown[]]
type FakeWindow = Window & {
  api?: Record<string, unknown>
  /** What the app asked of the stand-in, oldest first, `list` left out. */
  schedulerCalls?: Call[]
  /** The next call of this name fails with these words. */
  schedulerFails?: Record<string, string>
  /** Replaces the list, as a finished run would. */
  schedulerSet?: (records: AutomationRecord[]) => void
}

/** Puts the stand-in scheduler on the page. Call before page.goto. */
export async function fakeScheduler(page: Page, records: AutomationRecord[]) {
  await page.addInitScript((initial) => {
    const self = window as FakeWindow
    const store = { records: initial }
    self.schedulerCalls = []
    self.schedulerFails ??= {}
    self.schedulerSet = (next) => (store.records = next)
    const answer = async (name: string, args: unknown[], change: () => unknown) => {
      if (name !== "list") self.schedulerCalls!.push([name, ...args])
      const fails = self.schedulerFails![name]
      if (fails) throw new Error(fails)
      return structuredClone(change())
    }
    const edit = (id: string, patch: Partial<AutomationRecord>) => {
      store.records = store.records.map((record) => (record.id === id ? { ...record, ...patch } : record))
      return store.records.find((record) => record.id === id)
    }
    self.api = {
      ...self.api,
      scheduledAgents: {
        list: (...args: unknown[]) => answer("list", args, () => store.records),
        create: (input: AutomationRecord) =>
          answer("create", [input], () => {
            const record: AutomationRecord = {
              ...input,
              // A time that has gone by runs at once.
              runAt: new Date(Math.max(Date.parse(input.runAt), Date.now())).toISOString(),
              id: `made-${store.records.length + 1}`,
              status: "scheduled",
              createdAt: new Date().toISOString(),
            }
            store.records = [...store.records, record]
            return record
          }),
        setPaused: (id: string, paused: boolean) =>
          answer("setPaused", [id, paused], () => {
            const record = store.records.find((item) => item.id === id)!
            const again = record.recurrence && record.recurrence.kind !== "once"
            if (paused) return edit(id, { paused, status: record.status === "scheduled" ? "canceled" : record.status })
            if (record.status === "running") return edit(id, { paused })
            return edit(id, { paused, status: again || record.status === "canceled" ? "scheduled" : record.status })
          }),
        cancel: (id: string) => answer("cancel", [id], () => edit(id, { paused: true, status: "canceled" })),
        remove: (id: string) =>
          answer("remove", [id], () => (store.records = store.records.filter((record) => record.id !== id))),
      },
    }
  }, records)
}

type Options = { view?: "list" | "create" | "created" | "empty" }
const RECORDS = { list: [nightly, morning, weekly], create: [morning, weekly], created: [morning, weekly], empty: [] }

export default function scenario(options: Options = {}): Scenario {
  const base = baseScenario()
  const codium = projects.find((item) => item.name === "vector-codium")!
  // The board counts four sessions in vector-codium; the base sample has one.
  const more = ["Codium ring tooltip wording", "Show the reset date", "Tidy the plan page"].map((title, index) => ({
    id: `ses_codium_${index}`,
    slug: `codium_${index}`,
    projectID: codium.id,
    directory: codium.directory,
    title,
    version: "dev",
    time: { created: minutes(2600 + index * 60), updated: minutes(2600 + index * 60) },
  }))
  const built = withSidebar({ ...base, mock: { ...base.mock, sessions: [...base.mock.sessions, ...more] } })
  // The other boards' sessions are timed from their clock: moved back by as much as this board's clock is earlier. In
  // place, as the sidebar's routes answer with these same rows.
  built.mock.sessions.forEach((row) => {
    const time = (row as { time?: Record<string, number> }).time
    if (time) Object.keys(time).forEach((key) => (time[key]! += BOARD_NOW - NOW))
  })
  return {
    ...built,
    setup: async (page, baseURL) => {
      await built.setup?.(page, baseURL)
      // A server answers for the folder it is asked about. The base sample names the open repository every time, and the
      // app then takes the other repositories' sessions for strays.
      await page.route(/\/path(?:\?|$)/, (route) => {
        const directory = new URL(route.request().url()).searchParams.get("directory")
        if (!directory || !["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({
            state: directory,
            config: directory,
            worktree: directory,
            directory,
            home: "/Users/you",
          }),
        })
      })
      await page.clock.setFixedTime(BOARD_NOW)
      await fakeScheduler(page, RECORDS[options.view ?? "list"])
    },
  }
}
