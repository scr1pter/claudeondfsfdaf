import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  advanceSchedule,
  createScheduledAgents,
  describeCatchUp,
  pausedStatus,
  scheduledAgentTargets,
  ZDR_UNKNOWN,
  type ScheduledAgentEngine,
  type ScheduledAgentRecord,
} from "./scheduled-agents"
import { createSpendLedger, type SpendAllowance, type SpendLedger, type SpendPolicy } from "./spend-limits"
import { Identifier } from "@vectordevai/core/id/id"
import { ReviewSessionAdmission } from "@vectordevai/core/review/session-admission"

const once = { kind: "once", at: "2026-08-20T10:00:00.000Z" } as const
const daily = { kind: "daily", time: "09:00" } as const
const weekdays = { kind: "weekdays", time: "09:00" } as const
const mondays = { kind: "weekly", weekday: 1, time: "09:00" } as const

// The recurrence arithmetic runs in the process's local zone, so a real DST
// assertion needs a process pinned to a zone that observes one. Bun fixes the
// zone the first time a Date is built — which a sibling test file may already
// have done — so this runs in a fresh process rather than hoping a late
// process.env.TZ still takes.
const inNewYork = (script: string) => inZone("America/New_York", script)

function inZone(zone: string, script: string): unknown {
  const result = Bun.spawnSync({
    cmd: [
      process.execPath,
      "-e",
      [
        `const { advanceSchedule, createScheduledAgents } = await import(${JSON.stringify(`${import.meta.dir}/scheduled-agents.ts`)})`,
        `console.log(JSON.stringify(await (async () => {${script}})()))`,
      ].join("\n"),
    ],
    cwd: import.meta.dir,
    env: { ...process.env, TZ: zone },
  })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  const report = result.stdout
    .toString()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .findLast((line) => line.startsWith("{") || line.startsWith("["))
  if (!report) throw new Error(`The time-zone subprocess returned no JSON.\n${result.stdout.toString()}`)
  return JSON.parse(report)
}

describe("pausedStatus — pausing", () => {
  test("parks a pending run", () => {
    expect(pausedStatus({ status: "scheduled", recurrence: once }, true)).toBe("canceled")
  })

  test("leaves every other state untouched", () => {
    for (const status of ["running", "completed", "failed", "canceled"] as const) {
      expect(pausedStatus({ status, recurrence: once }, true)).toBe(status)
    }
  })
})

describe("pausedStatus — resuming", () => {
  test("re-arms a run that pausing had parked", () => {
    expect(pausedStatus({ status: "canceled", recurrence: once }, false)).toBe("scheduled")
  })

  test("does NOT resurrect a finished one-shot run", () => {
    // The bug this guards: resuming used to force "scheduled" unconditionally,
    // so a completed or failed one-shot task ran a second time.
    expect(pausedStatus({ status: "completed", recurrence: once }, false)).toBe("completed")
    expect(pausedStatus({ status: "failed", recurrence: once }, false)).toBe("failed")
  })

  test("does not disturb a run that is currently executing", () => {
    expect(pausedStatus({ status: "running", recurrence: once }, false)).toBe("running")
    expect(pausedStatus({ status: "running", recurrence: daily }, false)).toBe("running")
  })

  test("a one-shot task with no recurrence behaves like an explicit once", () => {
    expect(pausedStatus({ status: "completed", recurrence: undefined }, false)).toBe("completed")
    expect(pausedStatus({ status: "canceled", recurrence: undefined }, false)).toBe("scheduled")
  })

  test("re-arms a recurring task even from a terminal state", () => {
    // A pause straddling a run leaves a recurring task "completed" (the
    // completion handler only reschedules when !paused), so resuming has to
    // put it back on the schedule or the task is silently dead forever.
    expect(pausedStatus({ status: "completed", recurrence: daily }, false)).toBe("scheduled")
    expect(pausedStatus({ status: "failed", recurrence: daily }, false)).toBe("scheduled")
    expect(pausedStatus({ status: "canceled", recurrence: daily }, false)).toBe("scheduled")
  })
})

describe("advanceSchedule — recurrence arithmetic", () => {
  test("daily keeps the same wall-clock time across spring forward", () => {
    // Clocks jump forward at 02:00 on 2026-03-08 in New York, so 09:00 the next
    // morning is only 23 real hours away — the proof this is wall-clock
    // arithmetic and not "the last run plus 24 hours".
    const report = inNewYork(`
      const slot = new Date(2026, 2, 7, 9, 0, 0, 0)
      const advanced = advanceSchedule({ kind: "daily", time: "09:00" }, slot, slot)
      return {
        day: advanced.next.getDate(),
        hours: advanced.next.getHours(),
        minutes: advanced.next.getMinutes(),
        elapsedHours: (advanced.next.getTime() - slot.getTime()) / 3600000,
      }
    `)
    expect(report).toEqual({ day: 8, hours: 9, minutes: 0, elapsedHours: 23 })
  })

  test("daily keeps the same wall-clock time across fall back", () => {
    // Clocks go back at 02:00 on 2026-11-01 in New York: a 25-hour day.
    const report = inNewYork(`
      const slot = new Date(2026, 9, 31, 9, 0, 0, 0)
      const advanced = advanceSchedule({ kind: "daily", time: "09:00" }, slot, slot)
      return {
        month: advanced.next.getMonth(),
        day: advanced.next.getDate(),
        hours: advanced.next.getHours(),
        minutes: advanced.next.getMinutes(),
        elapsedHours: (advanced.next.getTime() - slot.getTime()) / 3600000,
      }
    `)
    expect(report).toEqual({ month: 10, day: 1, hours: 9, minutes: 0, elapsedHours: 25 })
  })

  test("a weekly task still lands on its weekday across the same boundary", () => {
    const report = inNewYork(`
      const slot = new Date(2026, 9, 26, 9, 0, 0, 0)
      const advanced = advanceSchedule({ kind: "weekly", weekday: 1, time: "09:00" }, slot, slot)
      return {
        weekday: advanced.next.getDay(),
        month: advanced.next.getMonth(),
        day: advanced.next.getDate(),
        hours: advanced.next.getHours(),
      }
    `)
    expect(report).toEqual({ weekday: 1, month: 10, day: 2, hours: 9 })
  })

  test("daily moves on exactly one calendar day near midnight across both clock changes", () => {
    // The days around a change are 23 or 25 hours long. Stepping 24 hours from
    // 00:30 on the fall-back day landed on the same slot again, so the task
    // re-ran forever; from 23:30 before spring forward it skipped a day.
    const times = ["00:00", "00:30", "00:59", "09:00", "23:00", "23:59"]
    const report = inNewYork(`
      const local = (date) => date && new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      return [[2, 7], [2, 8], [9, 31], [10, 1]].flatMap(([month, day]) =>
        ${JSON.stringify(times)}.map((time) => {
          const slot = new Date(2026, month, day, Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0)
          const advanced = advanceSchedule({ kind: "daily", time }, slot, new Date(slot.getTime() + 600000))
          return local(slot) + " -> " + local(advanced?.next) + " skipped " + advanced?.skipped
        }),
      )
    `)
    expect(report).toEqual(
      [
        ["2026-03-07", "2026-03-08"],
        ["2026-03-08", "2026-03-09"],
        ["2026-10-31", "2026-11-01"],
        ["2026-11-01", "2026-11-02"],
      ].flatMap(([day, next]) => times.map((time) => `${day}T${time} -> ${next}T${time} skipped 0`)),
    )
  })

  test("weekly and weekdays near midnight still find their day across a clock change", () => {
    // A week that crosses a change is 167 or 169 hours, so 24-hour steps missed
    // the target day; a weekly task then got no next run and silently stopped.
    const report = inNewYork(`
      const local = (date) => date && new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      return [
        [{ kind: "weekly", weekday: 0, time: "23:30" }, new Date(2026, 2, 1, 23, 30)],
        [{ kind: "weekly", weekday: 0, time: "00:30" }, new Date(2026, 10, 1, 0, 30)],
        [{ kind: "weekly", weekday: 6, time: "00:30" }, new Date(2026, 9, 31, 0, 30)],
        [{ kind: "weekly", weekday: 1, time: "00:30" }, new Date(2026, 9, 26, 0, 30)],
        [{ kind: "weekdays", time: "23:30" }, new Date(2026, 2, 6, 23, 30)],
        [{ kind: "weekdays", time: "00:30" }, new Date(2026, 9, 30, 0, 30)],
      ].map(([recurrence, slot]) => local(advanceSchedule(recurrence, slot, slot)?.next) ?? "none")
    `)
    expect(report).toEqual([
      "2026-03-08T23:30",
      "2026-11-08T00:30",
      "2026-11-07T00:30",
      "2026-11-02T00:30",
      "2026-03-09T23:30",
      "2026-11-02T00:30",
    ])
  })

  test("weekly picks the right weekday, a whole week on", () => {
    const slot = new Date(2026, 7, 17, 9, 0, 0, 0)
    expect(slot.getDay()).toBe(1)
    const advanced = advanceSchedule(mondays, slot, slot)
    expect(advanced?.next.getDay()).toBe(1)
    expect(advanced?.next.getDate()).toBe(24)
    expect(advanced?.next.getHours()).toBe(9)
  })

  test("weekly from a mid-week slot lands on the next Monday, not seven days out", () => {
    const advanced = advanceSchedule(mondays, new Date(2026, 7, 19, 9, 0, 0, 0), new Date(2026, 7, 19, 9, 0, 0, 0))
    expect(advanced?.next.getDay()).toBe(1)
    expect(advanced?.next.getDate()).toBe(24)
  })

  test("weekdays steps over the weekend", () => {
    const friday = new Date(2026, 7, 21, 9, 0, 0, 0)
    expect(friday.getDay()).toBe(5)
    const advanced = advanceSchedule(weekdays, friday, friday)
    expect(advanced?.next.getDay()).toBe(1)
    expect(advanced?.next.getDate()).toBe(24)
  })

  test("a late or long run does not drag the schedule later", () => {
    // Ran at 09:00, finished at 16:42. Anchoring on the slot instead of the
    // clock is what keeps tomorrow at 09:00 rather than 16:42.
    const advanced = advanceSchedule(daily, new Date(2026, 7, 19, 9, 0, 0, 0), new Date(2026, 7, 19, 16, 42, 0, 0))
    expect(advanced?.next.getDate()).toBe(20)
    expect(advanced?.next.getHours()).toBe(9)
    expect(advanced?.next.getMinutes()).toBe(0)
    expect(advanced?.skipped).toBe(0)
  })

  test("a window missed while the app was closed collapses into one occurrence", () => {
    const advanced = advanceSchedule(daily, new Date(2026, 7, 14, 9, 0, 0, 0), new Date(2026, 7, 19, 10, 0, 0, 0))
    expect(advanced?.next.getDate()).toBe(20)
    expect(advanced?.next.getHours()).toBe(9)
    // 15th, 16th, 17th, 18th and this morning's 19th all elapsed unrun.
    expect(advanced?.skipped).toBe(5)
  })

  test("a one-shot never advances", () => {
    expect(advanceSchedule(once, new Date(once.at), new Date(once.at))).toBeUndefined()
  })
})

describe("describeCatchUp", () => {
  test("stays quiet when nothing was missed", () => {
    expect(describeCatchUp({ missedRuns: undefined })).toBeUndefined()
    expect(describeCatchUp({ missedRuns: 0 })).toBeUndefined()
  })

  test("says how many runs were skipped", () => {
    expect(describeCatchUp({ missedRuns: 4 })).toContain("4 earlier runs were missed")
    expect(describeCatchUp({ missedRuns: 1 })).toContain("1 earlier run was")
  })
})

describe("scheduledAgentTargets", () => {
  test("reads a legacy single-directory record as one target", () => {
    expect(scheduledAgentTargets({ directory: "/repos/alpha" })).toEqual([{ directory: "/repos/alpha" }])
  })

  test("ignores an empty targets array rather than running nowhere", () => {
    expect(scheduledAgentTargets({ directory: "/repos/alpha", targets: [] })).toEqual([{ directory: "/repos/alpha" }])
  })
})

// --- Engine-level harness -------------------------------------------------
// Everything below drives the real scheduler with an injected clock, store and
// engine transport. Nothing sleeps: the injected delay advances the clock,
// which is also what settles the engine's active-session registry.

const ENGINE: ScheduledAgentEngine = { url: "http://127.0.0.1:4096", username: null, password: null }

const started: Array<{ stop: () => void }> = []
afterEach(() => started.splice(0).forEach((runtime) => runtime.stop()))

function harness(options: {
  at: Date
  records?: ScheduledAgentRecord[]
  failing?: string[]
  sessions?: Record<string, string>
  // Awaited while the run is still active, so a check made here sees every hold the run took.
  onActivePoll?: () => void | Promise<void>
  legacyShape?: boolean
  staleAssistantPolls?: number
  ids?: { prompt: string; stale: string; answer: string }
  incompleteAssistantPolls?: number
  allowance?: {
    allowed: boolean
    state: "ok" | "warn" | "blocked"
    reason?: string
    remainingUsd?: number
    budgetUsd?: number
  }
  // `prompted` says whether this session has been prompted in this harness,
  // so a reading can differ before and after the run. `budget` is the cap its
  // prompt armed, if any.
  spend?: (sessionId: string, prompted: boolean, budget?: { usd: number }) => unknown
  sessionModel?: { providerID: string; id: string }
  // The owner's concurrent edit: every read of the session after the first reports this model instead.
  switchedModel?: { providerID: string; id: string }
  // A real ledger in place of the fake allowance, so its holds and headroom are the ones under test.
  ledger?: SpendLedger
  sessionUsage?: (completed: boolean) => Record<string, unknown>
  promptFailure?: string
  // What the engine says of zero data retention: off, unless set. "unread": it does not say.
  zeroDataRetention?: boolean | "unread"
  // How the turn's last assistant message finished, "stop" unless set.
  finish?: string
  // The error on the turn's last assistant message, as the engine recorded it.
  assistantError?: { message: string } | string
}) {
  const clock = { at: options.at }
  const persisted = { value: JSON.parse(JSON.stringify(options.records ?? [])) as unknown }
  const calls: string[] = []
  const aborted: string[] = []
  const sessionDirectory = new Map(Object.entries(options.sessions ?? {}))
  const promptedAt = new Map<string, number>()
  const created: string[] = []
  const createdModels: unknown[] = []
  const createdTitles: unknown[] = []
  const spendChecks: Array<{ runId: string; source: string; reserve?: boolean; billing?: "codium" }> = []
  const reserved = new Map<string, number>()
  const released: string[] = []
  const prompts: unknown[] = []
  const armed = new Map<string, { usd: number }>()
  const spendRecords: Array<{
    projectPath: string
    runId: string
    provider: string
    model: string
    source: string
    totalCostUsd?: number
    totalTokens?: number
    billing?: "codium"
  }> = []
  let contextPolls = 0
  let sessionReads = 0
  const ledger = options.ledger

  const runtime = createScheduledAgents({
    // Round-trips through JSON exactly as electron-store does, so a field this
    // module sets to undefined really does vanish from the stored record.
    store: {
      get: () => JSON.parse(JSON.stringify(persisted.value)),
      set: (_key, value) => {
        persisted.value = JSON.parse(JSON.stringify(value))
      },
    },
    now: () => new Date(clock.at),
    delay: async (milliseconds) => {
      clock.at = new Date(clock.at.getTime() + milliseconds)
    },
    spend: async () => ({
      checkAllowance: async (input) => {
        spendChecks.push(input)
        if (ledger) return ledger.checkAllowance(input)
        if (input.billing === "codium") return { allowed: true, state: "ok", unmeasuredRuns: 0 }
        const allowance = {
          unmeasuredRuns: 0,
          ...(options.allowance ?? { allowed: true, state: "ok" as const }),
        }
        // The real ledger's budget is its remaining headroom under a per-run cap.
        const budgetUsd = allowance.budgetUsd ?? allowance.remainingUsd
        if (input.reserve && allowance.allowed && budgetUsd !== undefined) reserved.set(input.runId, budgetUsd)
        return { ...allowance, budgetUsd }
      },
      recordRunCost: async (input) => {
        spendRecords.push(input)
        return ledger?.recordRunCost(input)
      },
      release: (runId) => {
        released.push(runId)
        ledger?.release(runId)
      },
    }),
    request: async (_engine, path, init) => {
      if (path === "/global/zdr" && options.zeroDataRetention === "unread") throw new Error("The engine is busy.")
      if (path === "/global/zdr") return { enabled: options.zeroDataRetention ?? false }
      calls.push(`${init?.method ?? "GET"} ${path}`)
      if (path === "/api/session") {
        const id = `ses_new_${created.length + 1}`
        created.push(id)
        const body = init?.body as
          | {
              location?: { directory?: string }
              model?: { providerID?: string; id?: string; variant?: string }
              title?: string
            }
          | undefined
        sessionDirectory.set(id, body?.location?.directory ?? "")
        createdModels.push(body?.model)
        createdTitles.push(body?.title)
        return { data: { id } }
      }
      if (path === "/api/session/active") {
        await options.onActivePoll?.()
        // A prompted session stays in the registry until the clock moves, which
        // it only does inside the injected delay — so every run is observed
        // active exactly once and then settles.
        return {
          data: Object.fromEntries(
            [...promptedAt].filter(([, at]) => clock.at.getTime() <= at).map(([id]) => [id, {}]),
          ),
        }
      }
      const session = /^\/api\/session\/([^/]+)$/.exec(path)
      if (session) {
        const sessionId = decodeURIComponent(session[1] ?? "")
        const completed = promptedAt.has(sessionId)
        sessionReads += 1
        const switched = sessionReads > 1 ? options.switchedModel : undefined
        return {
          data: {
            cost: completed ? 0.25 : 0,
            // The default transport represents a modern engine with separated own-token aggregates.
            tokensOwnOnly: true,
            subagentTokensOwnOnly: true,
            tokens: {
              input: completed ? 10 : 0,
              output: completed ? 5 : 0,
              reasoning: 0,
              cache: { read: 0, write: 0 },
            },
            model: switched ?? options.sessionModel ?? { providerID: "provider-test", id: "model-test" },
            ...options.sessionUsage?.(completed),
          },
        }
      }
      const match = /^\/api\/session\/([^/]+)\/([a-z]+)/.exec(path)
      const sessionId = decodeURIComponent(match?.[1] ?? "")
      if (match?.[2] === "spend")
        return options.spend?.(sessionId, promptedAt.has(sessionId), armed.get(sessionId)) ?? {}
      if (match?.[2] === "prompt") {
        prompts.push(init?.body)
        const budget = (init?.body as { budget?: { usd: number } } | undefined)?.budget
        if (budget) armed.set(sessionId, budget)
        if (options.promptFailure) throw new Error(options.promptFailure)
        promptedAt.set(sessionId, clock.at.getTime())
        return { data: { id: options.ids?.prompt ?? "msg_0001" } }
      }
      if (match?.[2] === "interrupt") {
        aborted.push(sessionId)
        promptedAt.delete(sessionId)
        return undefined
      }
      const failed = options.failing?.includes(sessionDirectory.get(sessionId) ?? "")
      const error = failed ? { message: `boom in ${sessionDirectory.get(sessionId)}` } : options.assistantError
      contextPolls += 1
      if (contextPolls <= (options.staleAssistantPolls ?? 0)) {
        return { data: [{ id: options.ids?.stale ?? "msg_0000", type: "assistant", finish: "stop" }] }
      }
      if (contextPolls <= (options.staleAssistantPolls ?? 0) + (options.incompleteAssistantPolls ?? 0)) {
        return { data: [{ id: "msg_0002", type: "assistant" }] }
      }
      // The shape the v2 route this module calls actually returns: a flat
      // message, no `info` envelope. The fixture used to return the legacy
      // envelope, which is precisely why every run being recorded as failed
      // went unnoticed here while failing against a real engine.
      if (options.legacyShape) return { data: [{ info: { id: "msg_0002", role: "assistant", error } }] }
      return {
        data: [{ id: options.ids?.answer ?? "msg_0002", type: "assistant", finish: options.finish ?? "stop", error }],
      }
    },
  })

  runtime.start(async () => ENGINE)
  started.push(runtime)
  return {
    runtime,
    clock,
    calls,
    aborted,
    created,
    createdModels,
    createdTitles,
    spendChecks,
    spendRecords,
    reserved,
    released,
    prompts,
    contextPolls: () => contextPolls,
    record: (id = "task-1") => runtime.list().find((item) => item.id === id),
  }
}

function scheduledRecord(overrides: Partial<ScheduledAgentRecord>): ScheduledAgentRecord {
  return {
    id: "task-1",
    prompt: "Summarise what changed overnight.",
    model: { providerID: "provider-current", id: "model-current", variant: "balanced" },
    directory: "/repos/alpha",
    runAt: new Date(2026, 7, 19, 9, 0, 0, 0).toISOString(),
    status: "scheduled",
    createdAt: new Date(2026, 7, 1, 9, 0, 0, 0).toISOString(),
    ...overrides,
  }
}

describe("catching up after the app was closed", () => {
  test("runs once for the whole missed window and says how much it skipped", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10, 0, 0, 0),
      // Last fired five days ago; the machine was asleep since.
      records: [scheduledRecord({ recurrence: daily, runAt: new Date(2026, 7, 14, 9, 0, 0, 0).toISOString() })],
    })

    await harnessed.runtime.tick()

    expect(harnessed.calls.filter((call) => call === "POST /api/session")).toHaveLength(1)
    expect(harnessed.calls.filter((call) => call.endsWith("/prompt"))).toHaveLength(1)

    const record = harnessed.record()
    expect(record?.status).toBe("scheduled")
    expect(record?.missedRuns).toBe(5)
    expect(describeCatchUp(record ?? {})).toContain("5 earlier runs were missed")
    const next = new Date(record?.runAt ?? 0)
    expect(next.getDate()).toBe(20)
    expect(next.getHours()).toBe(9)
  })

  test("a second tick right afterwards does not fire the backlog again", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily, runAt: new Date(2026, 7, 14, 9, 0, 0, 0).toISOString() })],
    })

    await harnessed.runtime.tick()
    await harnessed.runtime.tick()
    await harnessed.runtime.tick()

    expect(harnessed.calls.filter((call) => call === "POST /api/session")).toHaveLength(1)
  })

  test("four late runs in a row never drag the daily time off 09:00", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
    })

    const landed: number[] = []
    for (const _day of [1, 2, 3, 4]) {
      // Ticks are 20s apart and a run takes minutes, so every real run starts
      // late. "now + interval" scheduling would walk the time forward daily.
      harnessed.clock.at = new Date(Date.parse(harnessed.record()?.runAt ?? "") + 37 * 60_000)
      await harnessed.runtime.tick()
      landed.push(new Date(harnessed.record()?.runAt ?? 0).getHours())
    }

    expect(landed).toEqual([9, 9, 9, 9])
    expect(new Date(harnessed.record()?.runAt ?? 0).getMinutes()).toBe(0)
    expect(harnessed.record()?.missedRuns).toBeUndefined()
  })
})

describe("running across repositories", () => {
  const multiRepo = scheduledRecord({
    directory: "/repos/alpha",
    targets: [{ directory: "/repos/alpha" }, { directory: "/repos/beta" }, { directory: "/repos/gamma" }],
    recurrence: daily,
  })

  test("records one result per repository and one failure does not fail the rest", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [multiRepo],
      failing: ["/repos/beta"],
    })

    await harnessed.runtime.tick()

    const record = harnessed.record()
    expect(record?.results?.map((result) => [result.directory, result.status])).toEqual([
      ["/repos/alpha", "completed"],
      ["/repos/beta", "failed"],
      ["/repos/gamma", "completed"],
    ])
    // The whole task is not condemned by one repository, but the failure is
    // still on the record for the tray and the panel to show.
    expect(record?.status).toBe("scheduled")
    expect(record?.error).toBe("/repos/beta: boom in /repos/beta")
    expect(record?.results?.[1]?.error).toBe("boom in /repos/beta")
  })

  test("the healthy repositories are not blocked by the failing one", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [multiRepo],
      failing: ["/repos/alpha"],
    })

    await harnessed.runtime.tick()

    expect(harnessed.created).toHaveLength(3)
    expect(harnessed.calls.filter((call) => call.endsWith("/prompt"))).toHaveLength(3)
    expect(harnessed.record()?.results?.filter((result) => result.status === "completed")).toHaveLength(2)
  })

  test("every repository failing still keeps the schedule, carrying the error", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [multiRepo],
      failing: ["/repos/alpha", "/repos/beta", "/repos/gamma"],
    })

    await harnessed.runtime.tick()

    const record = harnessed.record()
    // A daily task that dies on one bad morning is not a schedule, so it goes
    // back to "scheduled" carrying the error rather than ending as "failed".
    expect(record?.status).toBe("scheduled")
    expect(record?.error).toContain("/repos/gamma: boom in /repos/gamma")
    expect(new Date(record?.runAt ?? 0).getDate()).toBe(20)
  })

  test("a one-shot fan-out that fails everywhere ends failed", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ ...multiRepo, recurrence: undefined })],
      failing: ["/repos/alpha", "/repos/beta", "/repos/gamma"],
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("failed")
  })

  test("shows up under every repository it targets", () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0), records: [multiRepo] })

    expect(harnessed.runtime.list({ directory: "/repos/gamma" })).toHaveLength(1)
    expect(harnessed.runtime.list({ directory: "/repos/delta" })).toHaveLength(0)
  })
})

// The local day and hour of every run of "every day at 9:00 AM" while Vector stays open, ticking on every hour. `first`
// runs before that; `then` runs before the tick of that hour, and `during` while a run is at work. The computer's zone
// is changed by `process.env.TZ`.
const openFor = (input: {
  from: string
  hours: number
  record?: { runAt: string; slotOffset?: number }
  first?: string
  then?: Record<number, string>
  during?: string
}) => `
  const recurrence = { kind: "daily", time: "09:00" }
  const task = { prompt: "Brief me.", model: { providerID: "p", id: "m" }, directory: "/repos/alpha", recurrence }
  const store = { value: ${JSON.stringify(input.record ? [input.record] : [])}.map((record) => (
    { id: "task-1", status: "scheduled", createdAt: "2026-10-01T00:00:00.000Z", ...task, ...record }
  )) }
  const clock = { at: new Date(${JSON.stringify(input.from)}) }
  const ran = []
  const runtime = createScheduledAgents({
    store: { get: () => structuredClone(store.value), set: (_, value) => { store.value = structuredClone(value) } },
    now: () => new Date(clock.at),
    delay: async (ms) => { clock.at = new Date(clock.at.getTime() + ms) },
    spend: async () => ({
      checkAllowance: async () => ({ allowed: true, state: "ok", unmeasuredRuns: 0 }),
      recordRunCost: async () => undefined, release: () => undefined,
    }),
    request: async (_, path) => {
      if (path === "/global/zdr") return { enabled: false }
      if (path === "/api/session") return { data: { id: "ses_1" } }
      if (path === "/api/session/active") { ${input.during ?? ""}; return { data: {} } }
      if (path.endsWith("/prompt")) ran.push([clock.at.getDate(), clock.at.getHours()])
      if (path.endsWith("/context")) return { data: [{ type: "assistant", finish: "stop" }] }
      return {}
    },
  })
  runtime.start(async () => ({ url: "http://127.0.0.1:1", username: null, password: null }))
  ${input.first ?? ""}
  const then = { ${Object.entries(input.then ?? {})
    .map(([hour, code]) => `${hour}: () => { ${code} }`)
    .join(", ")} }
  const start = clock.at.getTime()
  for (const hour of Array(${input.hours}).keys()) {
    clock.at = new Date(start + hour * 3_600_000)
    then[hour]?.()
    await runtime.tick()
  }
  runtime.stop()
  return ran
`
const nine = (...days: number[]) => days.map((day) => [day, 9])

describe("a computer that travels", () => {
  // 9:00 AM on Dec 24 in New York: 6:00 AM in Los Angeles, 3:00 PM in Berlin.
  const saved = { runAt: "2026-12-24T14:00:00.000Z", slotOffset: 300 }

  test("a daily task saved elsewhere runs once a day, at its time here", () => {
    const west = openFor({ from: "2026-12-24T08:00:00.000Z", hours: 72, record: saved })
    expect(inZone("America/Los_Angeles", west)).toEqual(nine(24, 25, 26))
    const east = openFor({ from: "2026-12-23T23:00:00.000Z", hours: 72, record: saved })
    expect(inZone("Europe/Berlin", east)).toEqual(nine(24, 25, 26))
  })

  test("so does one saved before the offset was kept, with Vector open on the way", () => {
    const flight = { 5: `process.env.TZ = "America/Los_Angeles"` }
    const from = "2026-12-24T05:00:00.000Z"
    expect(inNewYork(openFor({ from, hours: 75, record: { runAt: saved.runAt }, then: flight }))).toEqual(
      nine(24, 25, 26),
    )
  })

  test("a run that is at work on the way does not come a second time that day", () => {
    const during = `process.env.TZ = "America/Los_Angeles"`
    expect(inNewYork(openFor({ from: "2026-12-24T05:00:00.000Z", hours: 75, record: saved, during }))).toEqual(
      nine(24, 25, 26),
    )
  })

  // New York's clocks go back in the night to Nov 1, so what counts is the offset on the day of the run.
  test("a clock change at home is no journey", () => {
    const from = "2026-10-31T14:00:00.000Z"
    const next = "2026-11-01T14:00:00.000Z"
    const create = `runtime.create({ ...task, runAt: "${next}" })`
    expect(inNewYork(openFor({ from, hours: 75, first: create }))).toEqual(nine(1, 2, 3))
    const paused = `runtime.setPaused("task-1", true); runtime.setPaused("task-1", false)`
    const old = { runAt: "2026-10-31T13:00:00.000Z", slotOffset: 240 }
    expect(inNewYork(openFor({ from, hours: 75, record: old, first: paused }))).toEqual(nine(1, 2, 3))
    expect(inNewYork(openFor({ from: "2026-10-31T12:00:00.000Z", hours: 75, record: old }))).toEqual(nine(31, 1, 2, 3))
  })

  test("the offset is kept for repeating tasks only", () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0) })
    const at = new Date(2026, 7, 19, 9, 0, 0, 0)
    const input = { prompt: "Go.", model: { providerID: "p", id: "m" }, directory: "/repos/alpha" }
    const offsets = [daily, { kind: "once", at: at.toISOString() } as const].map(
      (recurrence) => harnessed.runtime.create({ ...input, recurrence, runAt: at.toISOString() }).slotOffset,
    )
    expect(offsets).toEqual([at.getTimezoneOffset(), undefined])
  })
})

describe("a prompt the engine refuses", () => {
  test("opens no session for a run that zero data retention would refuse", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      zeroDataRetention: true,
      records: [
        scheduledRecord({
          recurrence: daily,
          targets: [{ directory: "/repos/alpha" }, { directory: "/repos/beta", sessionId: "ses_old" }],
        }),
      ],
    })
    await harnessed.runtime.tick()

    expect(harnessed.created).toEqual([])
    expect(harnessed.record()?.results?.[0]).toMatchObject({
      status: "failed",
      error: ReviewSessionAdmission.GLOBAL_REFUSAL,
    })
    expect(harnessed.record()?.results?.[0]?.sessionId).toBeUndefined()
    // A session that is there already is asked, and the engine's own answer counts.
    expect(harnessed.prompts).toHaveLength(1)
  })

  test("opens no session for a run while nothing says whether zero data retention is on", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      zeroDataRetention: "unread",
      records: [scheduledRecord({ recurrence: daily, targets: [{ directory: "/repos/alpha" }] })],
    })
    await harnessed.runtime.tick()

    expect(harnessed.created).toEqual([])
    expect(harnessed.prompts).toEqual([])
    expect(harnessed.record()).toMatchObject({
      status: "scheduled",
      results: [{ status: "failed", error: ZDR_UNKNOWN }],
    })
  })

  test("shows the engine's own 403 message in the run status", async () => {
    // The engine's V2 session API answers 403 while zero data retention is on, before anything is sent. The scheduler
    // runs on its own transport here, against an engine on this computer.
    const engine = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname
        if (path === "/global/zdr") return Response.json({ enabled: false })
        if (request.method === "POST" && path === "/api/session") return Response.json({ data: { id: "ses_held" } })
        if (path === "/api/session/ses_held/prompt")
          return Response.json(
            { _tag: "ForbiddenError", message: ReviewSessionAdmission.GLOBAL_REFUSAL },
            { status: 403 },
          )
        return Response.json({})
      },
    })
    const persisted = { value: [scheduledRecord({})] as unknown }
    const clock = { at: new Date(2026, 7, 19, 9, 0, 0, 0) }
    const runtime = createScheduledAgents({
      store: {
        get: () => JSON.parse(JSON.stringify(persisted.value)),
        set: (_key, value) => {
          persisted.value = JSON.parse(JSON.stringify(value))
        },
      },
      now: () => new Date(clock.at),
      delay: async (milliseconds) => {
        clock.at = new Date(clock.at.getTime() + milliseconds)
      },
      spend: async () => ({
        checkAllowance: async () => ({ allowed: true, state: "ok", unmeasuredRuns: 0 }),
        recordRunCost: async () => undefined,
        release: () => undefined,
      }),
    })
    runtime.start(async () => ({ url: `http://127.0.0.1:${engine.port}`, username: null, password: null }))
    started.push(runtime, { stop: () => engine.stop(true) })

    await runtime.tick()

    const record = runtime.list().find((item) => item.id === "task-1")
    expect(record?.results?.[0]).toMatchObject({ status: "failed", error: ReviewSessionAdmission.GLOBAL_REFUSAL })
    expect(record?.error).toContain(ReviewSessionAdmission.GLOBAL_REFUSAL)
  })
})

describe("targeting an existing session", () => {
  test("continues the thread instead of opening a new session", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [
        scheduledRecord({
          recurrence: daily,
          targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }],
        }),
      ],
    })

    await harnessed.runtime.tick()

    expect(harnessed.created).toHaveLength(0)
    expect(harnessed.calls).not.toContain("POST /api/session")
    expect(harnessed.calls).toContain("POST /api/session/ses_established/prompt")
    expect(harnessed.record()?.results?.[0]?.sessionId).toBe("ses_established")
    expect(harnessed.record()?.sessionId).toBe("ses_established")
  })

  test("mixes an established thread with a fresh session in another repository", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [
        scheduledRecord({
          targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }, { directory: "/repos/beta" }],
        }),
      ],
    })

    await harnessed.runtime.tick()

    expect(harnessed.created).toEqual(["ses_new_1"])
    expect(harnessed.record()?.results?.map((result) => result.sessionId)).toEqual(["ses_established", "ses_new_1"])
  })

  test("create() keeps the session pin on a single-target task", () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0) })

    const record = harnessed.runtime.create({
      prompt: "Keep the release notes up to date.",
      targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }],
      runAt: new Date(2026, 7, 19, 9, 0, 0, 0).toISOString(),
      recurrence: daily,
    })

    expect(record.directory).toBe("/repos/alpha")
    expect(record.targets).toEqual([{ directory: "/repos/alpha", sessionId: "ses_established" }])
  })

  test("create() rejects a fresh unattended session without a pinned model", () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0) })
    expect(() =>
      harnessed.runtime.create({
        prompt: "Check the release.",
        directory: "/repos/alpha",
        runAt: new Date(2026, 7, 19, 9, 0, 0, 0).toISOString(),
      }),
    ).toThrow("Choose a model")
  })
})

describe("engine message shapes", () => {
  test("pins the saved model when opening an unattended session", async () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 9, 0, 0, 0), records: [scheduledRecord({})] })
    await harnessed.runtime.tick()
    expect(harnessed.createdModels).toEqual([
      { providerID: "provider-current", id: "model-current", variant: "balanced" },
    ])
  })

  test("names an unattended session after the task", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ title: "Overnight summary" }), scheduledRecord({ id: "task-2" })],
    })
    await harnessed.runtime.tick()
    // A record saved without a title, from before titles existed, leaves the engine's own default.
    expect(harnessed.createdTitles).toHaveLength(2)
    expect(harnessed.createdTitles).toContain("Overnight summary")
    expect(harnessed.createdTitles).toContain(undefined)
  })

  test("create() titles a task's session with its first prompt line when it has no title", async () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0) })
    harnessed.runtime.create({
      prompt: "Check the release notes.\nThen open a pull request.",
      directory: "/repos/alpha",
      model: { providerID: "provider-current", id: "model-current" },
      runAt: new Date(2026, 7, 19, 8, 0, 0, 0).toISOString(),
    })
    await harnessed.runtime.tick()
    expect(harnessed.createdTitles).toEqual(["Check the release notes."])
  })

  test("a v2 flat assistant message settles the run as completed", async () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 9, 0, 0, 0), records: [scheduledRecord({})] })
    await harnessed.runtime.tick()
    expect(harnessed.record()?.status).toBe("completed")
    expect(harnessed.calls).toContain("GET /api/session/ses_new_1/context")
    expect(harnessed.calls.some((call) => call.includes("/message?limit="))).toBe(false)
  })

  test("a v2 flat assistant error settles the run as failed", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      failing: ["/repos/alpha"],
    })
    await harnessed.runtime.tick()
    expect(harnessed.record()?.status).toBe("failed")
    expect(harnessed.record()?.error).toContain("boom in /repos/alpha")
  })

  // A failed step is a failure whether or not the engine could say why.
  test("a failed turn without a reason fails the run instead of completing it", async () => {
    for (const turn of [
      { finish: "error", assistantError: { message: "" } },
      { finish: "error", assistantError: "" },
      { finish: "error" },
      { legacyShape: true, assistantError: { message: "" } },
    ]) {
      const harnessed = harness({ at: new Date(2026, 7, 19, 9, 0, 0, 0), records: [scheduledRecord({})], ...turn })
      await harnessed.runtime.tick()
      expect(harnessed.record()).toMatchObject({
        status: "failed",
        results: [{ status: "failed", error: "The scheduled agent failed." }],
      })
    }
  })

  test("does not mistake an older assistant turn for the scheduled response", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
      staleAssistantPolls: 1,
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("completed")
    expect(harnessed.contextPolls()).toBe(2)
  })

  test("does not mistake an answer from before the ids started over for the scheduled response", async () => {
    // The time in an id started over on 14 August 2026, so the answer of July has the higher id.
    const harnessed = harness({
      at: new Date(2026, 11, 20, 9, 0, 0, 0),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
      staleAssistantPolls: 1,
      ids: {
        prompt: Identifier.create("msg", "ascending", Date.UTC(2026, 11, 20, 9)),
        stale: Identifier.create("msg", "ascending", Date.UTC(2026, 6, 20, 9)),
        answer: Identifier.create("msg", "ascending", Date.UTC(2026, 11, 20, 9, 1)),
      },
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("completed")
    expect(harnessed.contextPolls()).toBe(2)
  })

  test("waits for a V2 assistant finish reason instead of accepting a projected partial turn", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      incompleteAssistantPolls: 1,
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("completed")
    expect(harnessed.contextPolls()).toBe(2)
  })

  test("a turn that ended without an answer fails the run instead of holding it for hours", async () => {
    const at = new Date(2026, 7, 19, 9, 0, 0, 0)
    const harnessed = harness({
      at,
      records: [scheduledRecord({ recurrence: { kind: "daily", time: "09:00" } })],
      incompleteAssistantPolls: Number.POSITIVE_INFINITY,
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()).toMatchObject({
      status: "scheduled",
      results: [{ status: "failed", error: expect.stringContaining("stopped before it answered") }],
    })
    expect(harnessed.clock.at.getTime() - at.getTime()).toBeLessThan(60_000)
    expect(harnessed.runtime.workState().inFlightRuns).toBe(0)
  })

  // The legacy envelope is still accepted so a future route change cannot
  // silently strand the poller the way calling v2 did.
  test("a legacy { info: { role } } assistant message still settles the run", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      legacyShape: true,
    })
    await harnessed.runtime.tick()
    expect(harnessed.record()?.status).toBe("completed")
  })
})

describe("unattended spend limits", () => {
  test("checks the scheduled allowance before opening an engine session", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      allowance: { allowed: false, state: "blocked", reason: "Daily automation spend cap reached." },
    })

    await harnessed.runtime.tick()

    expect(harnessed.created).toHaveLength(0)
    expect(harnessed.calls).toHaveLength(0)
    expect(harnessed.record()?.status).toBe("failed")
    expect(harnessed.record()?.error).toContain("Daily automation spend cap reached")
    expect(harnessed.spendChecks).toHaveLength(1)
    expect(harnessed.spendChecks[0]?.source).toBe("scheduled")
  })

  test("records the session's cost and tokens against the scheduled run", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
    })

    await harnessed.runtime.tick()

    expect(harnessed.spendRecords).toHaveLength(1)
    expect(harnessed.spendRecords[0]).toMatchObject({
      projectPath: "/repos/alpha",
      provider: "provider-test",
      model: "model-test",
      source: "scheduled",
      totalCostUsd: 0.25,
      totalTokens: 15,
    })
  })

  test("still records usage when the provider finishes with an error", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      failing: ["/repos/alpha"],
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("failed")
    expect(harnessed.spendRecords).toHaveLength(1)
    expect(harnessed.spendRecords[0]?.totalCostUsd).toBe(0.25)
  })

  test("sends the remaining headroom as the run's live budget and holds it", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      allowance: { allowed: true, state: "ok", remainingUsd: 5 },
    })

    await harnessed.runtime.tick()

    expect(harnessed.prompts[0]).toMatchObject({ resume: true, budget: { usd: 5 } })
    // A priced run's reserved headroom is the owner's own budget, not one that only tightens.
    expect((harnessed.prompts[0] as { tightenBudget?: boolean }).tightenBudget).toBeUndefined()
    expect([...harnessed.reserved.values()]).toEqual([5])
    expect(harnessed.released).toEqual([...harnessed.reserved.keys()])
  })

  test("sends no budget when nothing is capped", async () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 9, 0, 0, 0), records: [scheduledRecord({})] })

    await harnessed.runtime.tick()

    expect(harnessed.prompts[0]).toMatchObject({ resume: true, budget: undefined })
    expect(harnessed.reserved.size).toBe(0)
  })

  const guardReading = (sessionId: string, message: string) => ({
    data: {
      sessionID: sessionId,
      state: "stopped",
      reason: "cap",
      message,
      budget: { usd: 5 },
      spentUsd: 5.02,
      steps: 12,
      unpricedSteps: 0,
      costKind: "priced",
    },
  })

  test("a run the spend guard cut short fails with the guard's message and records its measured cost", async () => {
    const message =
      "Spend cap reached: $5.02 spent against a $5.00 cap for this run. Vector stopped after the step that crossed it."
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      allowance: { allowed: true, state: "ok", remainingUsd: 5 },
      spend: (sessionId, prompted) => (prompted ? guardReading(sessionId, message) : {}),
      // The stopped turn's last step asked for another one.
      finish: "tool-calls",
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("failed")
    expect(harnessed.record()?.results?.[0]?.error).toBe(message)
    expect(harnessed.spendRecords[0]?.totalCostUsd).toBe(5.02)
  })

  test("a run whose final answer crossed the cap completes and records its measured cost", async () => {
    const message =
      "Spend cap reached: $5.02 spent against a $5.00 cap for this run, on a step that ended its turn. Its answer stands, and Vector starts no further step under this cap."
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({})],
      allowance: { allowed: true, state: "ok", remainingUsd: 5 },
      spend: (sessionId, prompted) => (prompted ? guardReading(sessionId, message) : {}),
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.status).toBe("completed")
    expect(harnessed.record()?.results?.[0]?.error).toBeUndefined()
    expect(harnessed.spendRecords[0]?.totalCostUsd).toBe(5.02)
  })

  // A recurring automation continues one session, whose spend route answers
  // with the last run it had: an earlier recurrence, or the user's own turn.
  const earlierRun = (sessionId: string) => ({
    data: {
      sessionID: sessionId,
      state: "stopped",
      reason: "cap",
      message: "Spend cap reached on an earlier run.",
      budget: { usd: 5 },
      spentUsd: 3,
      steps: 9,
      unpricedSteps: 0,
      costKind: "priced",
    },
  })

  test("a prompt the engine never admitted fails with its own error and records no earlier run's spend", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
      allowance: { allowed: true, state: "ok", remainingUsd: 5 },
      spend: earlierRun,
      promptFailure: "Vector engine request failed (503)",
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.results?.[0]?.status).toBe("failed")
    expect(harnessed.record()?.results?.[0]?.error).toContain("Vector engine request failed (503)")
    expect(harnessed.spendRecords[0]?.totalCostUsd).toBe(0)
    expect(harnessed.released).toEqual([...harnessed.reserved.keys()])
  })

  test("a spend reading that has not moved since before the prompt is not this run's", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
      allowance: { allowed: true, state: "ok", remainingUsd: 5 },
      spend: earlierRun,
    })

    await harnessed.runtime.tick()

    expect(harnessed.record()?.results?.[0]?.status).toBe("completed")
    expect(harnessed.spendRecords[0]?.totalCostUsd).toBe(0.25)
  })

  test("every target of one launch asks for its hold inside the check", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha" }, { directory: "/repos/beta" }] })],
      allowance: { allowed: true, state: "ok", remainingUsd: 5 },
    })

    await harnessed.runtime.tick()

    expect(harnessed.spendChecks.map((check) => check.reserve)).toEqual([true, true])
    expect(harnessed.prompts).toHaveLength(2)
  })
})

describe("legacy single-directory records", () => {
  const legacy: ScheduledAgentRecord = {
    id: "task-legacy",
    title: "Morning brief",
    prompt: "Summarise what changed overnight.",
    directory: "/repos/legacy",
    recurrence: daily,
    paused: false,
    runAt: new Date(2026, 7, 19, 9, 0, 0, 0).toISOString(),
    status: "scheduled",
    createdAt: "2026-08-01T12:00:00.000Z",
  }

  test("fails a model-less legacy run before opening a session", async () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 9, 0, 0, 0), records: [legacy] })

    expect(harnessed.runtime.list({ directory: "/repos/legacy" })).toHaveLength(1)
    await harnessed.runtime.tick()

    const record = harnessed.record("task-legacy")
    expect(harnessed.created).toEqual([])
    expect(record?.directory).toBe("/repos/legacy")
    expect(record?.results?.map((result) => [result.directory, result.status])).toEqual([["/repos/legacy", "failed"]])
    expect(record?.status).toBe("scheduled")
    expect(record?.results?.[0]?.error).toContain("saved without a model")
    expect(new Date(record?.runAt ?? 0).getDate()).toBe(20)
  })

  test("create() still writes the old shape for a plain one-directory task", () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0) })

    const record = harnessed.runtime.create({
      prompt: "Check the dependencies.",
      model: { providerID: "provider-current", id: "model-current" },
      directory: "/repos/legacy",
      runAt: new Date(2026, 7, 19, 9, 0, 0, 0).toISOString(),
    })

    expect(record.directory).toBe("/repos/legacy")
    expect(record.targets).toBeUndefined()
    expect(record.model).toEqual({ providerID: "provider-current", id: "model-current" })
  })

  test("a record left running by a crash is failed, and a recurring one is re-armed", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 12, 0, 0, 0),
      records: [{ ...legacy, status: "running", startedAt: legacy.runAt }],
    })

    const record = harnessed.runtime.list().at(0)
    expect(record?.error).toContain("Interrupted by app restart")
    expect(record?.status).toBe("scheduled")
    expect(new Date(record?.runAt ?? 0).getDate()).toBe(20)
  })
})

describe("Vector leaves while an automation is due or running", () => {
  const at = new Date(2026, 7, 19, 9, 0, 0, 0)

  test("a run that comes due then waits for the next start, which catches it up", async () => {
    for (const recurrence of [daily, once]) {
      const leaving = harness({ at, records: [scheduledRecord({ recurrence, runAt: at.toISOString() })] })
      leaving.runtime.stop()
      await leaving.runtime.tick()
      leaving.runtime.runNext()
      await leaving.runtime.tick()
      expect(leaving.calls).toEqual([])
      const waiting = leaving.record("task-1")
      expect(waiting).toMatchObject({ status: "scheduled", runAt: at.toISOString() })

      const next = harness({ at: new Date(2026, 7, 19, 9, 1, 0, 0), records: [waiting!] })
      await next.runtime.tick()
      expect(next.prompts).toHaveLength(1)
      expect(next.record("task-1")?.results).toMatchObject([{ status: "completed" }])
    }
  })

  test("a run its engine leaves is told as interrupted, not as the engine's failure", async () => {
    const leaving = harness({
      at,
      records: [scheduledRecord({ recurrence: once, runAt: at.toISOString() })],
      onActivePoll: () => {
        leaving.runtime.stop()
        throw new Error("fetch failed")
      },
    })
    const finished: string[] = []
    leaving.runtime.onRunFinished((record) => finished.push(record.status))
    await leaving.runtime.tick()
    expect(finished).toEqual([])
    expect(leaving.record("task-1")).toMatchObject({
      status: "failed",
      error: "Interrupted by app restart before the agent completed.",
      results: [{ status: "failed", error: "Interrupted by app restart before the agent completed." }],
    })
  })
})

describe("pause, resume and cancel", () => {
  test("a paused task does not run, and resuming re-arms it in the future", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
    })

    expect(harnessed.runtime.setPaused("task-1", true).status).toBe("canceled")
    await harnessed.runtime.tick()
    expect(harnessed.calls).toHaveLength(0)
    expect(harnessed.runtime.workState().armedTasks).toBe(0)

    const resumed = harnessed.runtime.setPaused("task-1", false)
    expect(resumed.status).toBe("scheduled")
    // 09:00 today is already gone, so resuming must not park it in the past.
    expect(Date.parse(resumed.runAt)).toBeGreaterThan(harnessed.clock.at.getTime())
    await harnessed.runtime.tick()
    expect(harnessed.calls).toHaveLength(0)
    expect(harnessed.runtime.workState().armedTasks).toBe(1)
  })

  test("pausing and resuming an active recurring run does not skip its next occurrence", async () => {
    // Checked after the run: what throws inside it is taken for the run's own failure.
    const seen: string[] = []
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
      onActivePoll: () => {
        if (seen.length) return
        seen.push(harnessed.runtime.setPaused("task-1", true).status)
        seen.push(harnessed.runtime.setPaused("task-1", false).status)
      },
    })

    await harnessed.runtime.tick()

    expect(seen).toEqual(["running", "running"])
    const next = new Date(harnessed.record()?.runAt ?? 0)
    expect(next.getDate()).toBe(20)
    expect(next.getHours()).toBe(9)
  })

  test("a run paused and resumed at work is not started again by a restart", async () => {
    const stored = { value: undefined as ScheduledAgentRecord | undefined }
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
      onActivePoll: () => {
        if (stored.value) return
        harnessed.runtime.setPaused("task-1", true)
        harnessed.runtime.setPaused("task-1", false)
        stored.value = harnessed.runtime.list()[0]
      },
    })
    await harnessed.runtime.tick()

    // Vector was closed in the middle of the run, so this is what the next start reads.
    const restarted = harness({ at: new Date(2026, 7, 19, 9, 1, 0, 0), records: [stored.value!] })
    await restarted.runtime.tick()
    expect(restarted.prompts).toHaveLength(0)
    expect(new Date(restarted.record()?.runAt ?? 0).getDate()).toBe(20)
  })

  test("Resume all reaches a paused task that is at work", async () => {
    const seen: unknown[] = []
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
      onActivePoll: () => {
        if (seen.length) return
        harnessed.runtime.setPaused("task-1", true)
        seen.push(harnessed.runtime.workState().pausedTasks)
        seen.push(harnessed.runtime.setAllPaused(false).map((record) => [record.status, record.paused]))
      },
    })
    await harnessed.runtime.tick()

    expect(seen).toEqual([1, [["running", false]]])
    expect(harnessed.record()).toMatchObject({ status: "scheduled", paused: false })
  })

  test("Resume all does not start a one-time task whose moment has passed", async () => {
    const at = new Date(2026, 7, 20, 2, 0, 0, 0)
    const records = [
      scheduledRecord({ recurrence: { kind: "once", at: at.toISOString() }, runAt: at.toISOString() }),
      scheduledRecord({ id: "later", runAt: new Date(2026, 7, 25, 2, 0, 0, 0).toISOString() }),
    ]
    const harnessed = harness({ at: new Date(2026, 7, 19, 10, 0, 0, 0), records })
    harnessed.runtime.setAllPaused(true)
    harnessed.clock.at = new Date(2026, 7, 23, 10, 0, 0, 0)

    expect(harnessed.runtime.workState().pausedTasks).toBe(1)
    expect(harnessed.runtime.setAllPaused(false).map((record) => record.id)).toEqual(["later"])
    await harnessed.runtime.tick()
    expect(harnessed.prompts).toHaveLength(0)
    expect(harnessed.record()).toMatchObject({ status: "canceled", paused: true })

    // Its own button is the way to run it now.
    harnessed.runtime.setPaused("task-1", false)
    await harnessed.runtime.tick()
    expect(harnessed.prompts).toHaveLength(1)
  })

  test("cancelling a scheduled task stops it from ever running", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
    })

    expect((await harnessed.runtime.cancel("task-1"))?.status).toBe("canceled")
    await harnessed.runtime.tick()

    expect(harnessed.calls).toHaveLength(0)
  })

  test("cancelling mid-run aborts every repository's session and does not reschedule", async () => {
    const cancel = { fire: () => {} }
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [
        scheduledRecord({
          recurrence: daily,
          targets: [{ directory: "/repos/alpha" }, { directory: "/repos/beta" }],
        }),
      ],
      onActivePoll: () => cancel.fire(),
    })
    cancel.fire = () => void harnessed.runtime.cancel("task-1")

    await harnessed.runtime.tick()

    expect([...new Set(harnessed.aborted)].sort()).toEqual(["ses_new_1", "ses_new_2"])
    expect(harnessed.calls.some((call) => call.endsWith("/interrupt"))).toBe(true)
    expect(harnessed.calls.some((call) => call.endsWith("/abort"))).toBe(false)
    const record = harnessed.record()
    expect(record?.status).toBe("canceled")
    // Still the original slot: a cancelled run must not roll the task forward.
    expect(new Date(record?.runAt ?? 0).getDate()).toBe(19)
  })

  test("removing a task drops it from the store", () => {
    const harnessed = harness({ at: new Date(2026, 7, 19, 8, 0, 0, 0), records: [scheduledRecord({})] })

    expect(harnessed.runtime.remove("task-1")).toHaveLength(0)
    expect(harnessed.runtime.list()).toHaveLength(0)
  })
})

describe("manual runs and reporting", () => {
  test("running a task by hand does not shift its recurrence off 09:00", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 14, 30, 0, 0),
      records: [scheduledRecord({ recurrence: daily, runAt: new Date(2026, 7, 20, 9, 0, 0, 0).toISOString() })],
    })

    const pulled = harnessed.runtime.runNext()
    expect(pulled?.scheduledFor).toBe(new Date(2026, 7, 20, 9, 0, 0, 0).toISOString())
    await harnessed.runtime.tick()

    const next = new Date(harnessed.record()?.runAt ?? 0)
    expect(next.getHours()).toBe(9)
    expect(next.getMinutes()).toBe(0)
    // Tomorrow's occurrence is the one that was pulled forward, so the schedule
    // resumes the day after — never at 14:30.
    expect(next.getDate()).toBe(21)
    expect(harnessed.record()?.scheduledFor).toBeUndefined()
  })

  test("announces each finished run once, with the failure attached", async () => {
    const finished: Array<string | undefined> = []
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha" }, { directory: "/repos/beta" }] })],
      failing: ["/repos/beta"],
    })
    harnessed.runtime.onRunFinished((record) => finished.push(record.error))

    await harnessed.runtime.tick()

    expect(finished).toEqual(["/repos/beta: boom in /repos/beta"])
  })

  test("a notification listener failure cannot fail or advance the run again", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 9, 0, 0, 0),
      records: [scheduledRecord({ recurrence: daily })],
    })
    harnessed.runtime.onRunFinished(() => {
      throw new Error("desktop notifications are unavailable")
    })

    await harnessed.runtime.tick()

    const record = harnessed.record()
    expect(record?.error).toBeUndefined()
    expect(new Date(record?.runAt ?? 0).getDate()).toBe(20)
  })

  test("work state counts armed tasks and the soonest run", () => {
    const soon = new Date(2026, 7, 19, 9, 0, 0, 0)
    const harnessed = harness({
      at: new Date(2026, 7, 19, 8, 0, 0, 0),
      records: [
        scheduledRecord({ id: "task-1", runAt: new Date(2026, 7, 19, 11, 0, 0, 0).toISOString() }),
        scheduledRecord({ id: "task-2", runAt: soon.toISOString() }),
      ],
    })

    expect(harnessed.runtime.workState().armedTasks).toBe(2)
    expect(harnessed.runtime.workState().nextRunAt).toBe(soon.getTime())
    expect(harnessed.runtime.workState().inFlightRuns).toBe(0)
  })
})

test("a saved Codium schedule cannot bypass dollars when its existing session now uses an own key", async () => {
  const harnessed = harness({
    at: new Date(2026, 7, 19, 10, 0),
    records: [
      scheduledRecord({
        model: { providerID: "vector-plan", id: "codium-model" },
        targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }],
      }),
    ],
    sessionModel: { providerID: "provider-own", id: "own-model" },
    allowance: { allowed: false, state: "blocked", reason: "Own-key dollars exhausted" },
  })
  await harnessed.runtime.tick()
  expect(harnessed.spendChecks[0]?.billing).toBeUndefined()
  expect(harnessed.prompts).toEqual([])
  expect(harnessed.record()?.results?.[0]?.error).toContain("Own-key dollars exhausted")
})

test("a continued Codium session uses its actual model despite an older own-key schedule", async () => {
  const harnessed = harness({
    at: new Date(2026, 7, 19, 10, 0),
    records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
    sessionModel: { providerID: "vector-plan", id: "codium-model" },
    allowance: { allowed: false, state: "blocked", reason: "Own-key dollars exhausted" },
  })
  await harnessed.runtime.tick()
  expect(harnessed.spendChecks[0]?.billing).toBe("codium")
  expect(harnessed.prompts).toHaveLength(1)
  expect(harnessed.reserved.size).toBe(0)
})

for (const mixed of [false, true]) {
  test(`${mixed ? "mixed" : "Codium-only"} scheduled usage passes separated own totals and Codium to the ledger`, async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10),
      records: [scheduledRecord({ model: { providerID: "vector-plan", id: "coding" } })],
      sessionModel: { providerID: "vector-plan", id: "coding" },
      sessionUsage: (completed) => ({
        cost: completed && mixed ? 0.12 : 0,
        tokens: { input: completed && mixed ? 80 : 0 },
        codiumSteps: completed ? 3 : 0,
      }),
    })
    await harnessed.runtime.tick()
    expect(harnessed.spendChecks[0]?.billing).toBe("codium")
    expect(harnessed.spendRecords[0]).toMatchObject({
      totalCostUsd: mixed ? 0.12 : 0,
      totalTokens: mixed ? 80 : 0,
      billing: "codium",
    })
    expect(harnessed.reserved.size).toBe(0)
  })
}

test("an own scheduled recurrence does not inherit Codium billing from earlier turns", async () => {
  const harnessed = harness({
    at: new Date(2026, 7, 19, 10),
    records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
    sessionUsage: () => ({ codiumSteps: 5 }),
  })
  await harnessed.runtime.tick()
  expect(harnessed.spendRecords[0]).toMatchObject({ totalCostUsd: 0.25, totalTokens: 15 })
  expect(harnessed.spendRecords[0]?.billing).toBeUndefined()
})

// The owner can switch a Codium session to a priced model between the model read and the prompt, or during the run.
// A Codium run therefore carries the ordinary dollar headroom as a cap the engine applies to priced steps only, and
// holds none of it. The cap is sent to tighten the run's limits only, so an agent's own default caps still hold.
describe("a Codium run's priced-only dollar fence", () => {
  const directories: string[] = []
  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
  })

  async function ledgerWith(unattended: SpendPolicy["unattended"]) {
    const directory = await mkdtemp(join(tmpdir(), "vector-scheduled-spend-"))
    directories.push(directory)
    const ledger = createSpendLedger({ userDataPath: directory })
    await ledger.setPolicy({ unattended })
    return ledger
  }

  const codiumModel = { providerID: "vector-plan", id: "codium-model" }
  const codiumRecord = () =>
    scheduledRecord({ model: codiumModel, targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })
  // A Codium turn spends no own dollars or tokens, only Codium steps.
  const codiumUsage = (completed: boolean) => ({
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    codiumSteps: completed ? 3 : 0,
  })

  test("sends no budget when no dollar limit is set", async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10),
      records: [codiumRecord()],
      sessionModel: codiumModel,
      sessionUsage: codiumUsage,
      ledger: await ledgerWith({}),
    })
    await harnessed.runtime.tick()
    expect(harnessed.spendChecks.map((check) => [check.billing, check.reserve])).toEqual([
      ["codium", true],
      [undefined, false],
    ])
    expect(harnessed.prompts[0]).toMatchObject({ resume: true, budget: undefined })
    expect((harnessed.prompts[0] as { tightenBudget?: boolean }).tightenBudget).toBeUndefined()
    expect(harnessed.record()?.results?.[0]?.status).toBe("completed")
  })

  test("carries the day's headroom as its cap and holds none of it", async () => {
    // Without a per-run limit a run is handed half the headroom, so a $10 day gives $5.
    const ledger = await ledgerWith({ perDay: { usd: 10 } })
    let beside: SpendAllowance | undefined
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10),
      records: [codiumRecord()],
      sessionModel: codiumModel,
      sessionUsage: codiumUsage,
      ledger,
      // A run checked while this one is going would be handed $2.50 if this one held its $5.
      onActivePoll: async () => {
        beside ??= await ledger.checkAllowance({ runId: "beside", source: "scheduled" })
      },
    })
    await harnessed.runtime.tick()
    expect(harnessed.prompts[0]).toMatchObject({ resume: true, budget: { usd: 5 }, tightenBudget: true })
    expect(beside?.budgetUsd).toBe(5)
    expect(harnessed.record()?.results?.[0]?.status).toBe("completed")
    expect(harnessed.spendRecords[0]).toMatchObject({ totalCostUsd: 0, billing: "codium" })
  })

  test("still runs when the day has no headroom, under the smallest positive cap", async () => {
    const ledger = await ledgerWith({ perDay: { usd: 10 } })
    // Another run still going holds the whole day.
    ledger.reserve("task-other:run:0", 10)
    expect((await ledger.checkAllowance({ runId: "probe", source: "scheduled" })).allowed).toBe(false)
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10),
      records: [codiumRecord()],
      sessionModel: codiumModel,
      sessionUsage: codiumUsage,
      ledger,
    })
    await harnessed.runtime.tick()
    expect(harnessed.prompts[0]).toMatchObject({ resume: true, budget: { usd: 0.01 }, tightenBudget: true })
    expect(harnessed.record()?.results?.[0]?.status).toBe("completed")
  })

  test("a switch to a priced model after the read is stopped by the fence and charged", async () => {
    const ledger = await ledgerWith({ perDay: { usd: 10 } })
    const message =
      "Spend cap reached: $5.02 spent against a $5.00 cap for this run. Vector stopped after the step that crossed it."
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10),
      records: [codiumRecord()],
      sessionModel: codiumModel,
      switchedModel: { providerID: "provider-own", id: "own-model" },
      ledger,
      // Like the engine's guard, the fake stops the switched model's priced steps only under a dollar cap.
      spend: (sessionId, prompted, budget) =>
        prompted && budget
          ? {
              data: {
                sessionID: sessionId,
                state: "stopped",
                reason: "cap",
                message,
                budget,
                spentUsd: 5.02,
                steps: 4,
                unpricedSteps: 0,
                costKind: "priced",
              },
            }
          : {},
      // The stopped turn's last step asked for another one.
      finish: "tool-calls",
    })
    await harnessed.runtime.tick()
    expect(harnessed.spendChecks[0]?.billing).toBe("codium")
    expect(harnessed.prompts[0]).toMatchObject({ resume: true, budget: { usd: 5 }, tightenBudget: true })
    expect(harnessed.record()?.results?.[0]).toMatchObject({ status: "failed", error: message })
    expect(harnessed.spendRecords[0]).toMatchObject({
      provider: "provider-own",
      model: "own-model",
      totalCostUsd: 5.02,
    })
    expect(harnessed.spendRecords[0]?.billing).toBeUndefined()
    expect((await ledger.recentEvents()).map((event) => [event.provider, event.costUsd])).toEqual([
      ["provider-own", 5.02],
    ])
  })
})

for (const proof of [undefined, false]) {
  test(`legacy scheduled totals with ${proof === undefined ? "missing" : "unknown"} provenance keep own dollars but hide tokens`, async () => {
    const harnessed = harness({
      at: new Date(2026, 7, 19, 10),
      records: [scheduledRecord({ targets: [{ directory: "/repos/alpha", sessionId: "ses_established" }] })],
      sessionUsage: (completed) => ({
        cost: completed ? 0.12 : 0,
        tokens: { input: completed ? 9_080 : 9_000 },
        tokensOwnOnly: proof,
        // Existing modern counts plus a new Codium turn still cannot prove the old aggregate is separated.
        codiumSteps: completed ? 8 : 5,
      }),
    })
    await harnessed.runtime.tick()
    expect(harnessed.record()?.status).toBe("completed")
    expect(harnessed.spendRecords).toHaveLength(1)
    expect(harnessed.spendRecords[0]).toMatchObject({
      totalCostUsd: 0.12,
      billing: "codium",
      provider: "provider-test",
    })
    expect(harnessed.spendRecords[0]?.totalTokens).toBeUndefined()
  })
}
