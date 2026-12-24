import { describe, expect, test } from "bun:test"
import {
  clearQuitRequest,
  countRun,
  createWorkWatch,
  decideBackgroundMode,
  isQuitRequested,
  parseBackgroundModePreference,
  requestQuit,
  runsInProgress,
  watchWithoutWindows,
  workInProgress,
  type BackgroundModePreference,
  type BackgroundWorkState,
} from "./background-mode"

const NOW = Date.parse("2026-08-19T12:00:00.000Z")
const PLATFORMS: NodeJS.Platform[] = ["darwin", "win32", "linux"]

const decide = (input: {
  preference: BackgroundModePreference
  armedTasks: number
  inFlightRuns: number
  agents?: number
  agentsWaiting?: number
  everywhereWaiting?: boolean
  agentsWorking?: boolean
  settling?: string
  terminalAgents?: number
  noticeShown?: boolean
  platform: NodeJS.Platform
  quitRequested?: boolean
  nextRunAt?: number
}) => decideBackgroundMode({ quitRequested: false, now: NOW, ...input })

test("waiting for Everywhere jobs keeps auto mode resident until the owner quits or disables background mode", () => {
  const state = { armedTasks: 0, inFlightRuns: 0, everywhereWaiting: true, platform: "linux" } as const
  expect(decide({ ...state, preference: "auto" })).toEqual({
    keepAlive: true,
    reason: "Waiting for Vector everywhere jobs",
  })
  expect(decide({ ...state, preference: "never" }).keepAlive).toBe(false)
  expect(decide({ ...state, preference: "auto", quitRequested: true }).keepAlive).toBe(false)
})

// Every combination of preference, armed tasks, in-flight runs and platform,
// written out rather than derived, so the table is a spec and not a second copy
// of the implementation.
const TABLE: Array<[BackgroundModePreference, number, number, NodeJS.Platform, boolean]> = [
  ["auto", 0, 0, "darwin", true],
  ["auto", 0, 0, "win32", false],
  ["auto", 0, 0, "linux", false],
  ["auto", 0, 1, "darwin", true],
  ["auto", 0, 1, "win32", true],
  ["auto", 0, 1, "linux", true],
  ["auto", 2, 0, "darwin", true],
  ["auto", 2, 0, "win32", true],
  ["auto", 2, 0, "linux", true],
  ["auto", 2, 1, "darwin", true],
  ["auto", 2, 1, "win32", true],
  ["auto", 2, 1, "linux", true],
  ["always", 0, 0, "darwin", true],
  ["always", 0, 0, "win32", true],
  ["always", 0, 0, "linux", true],
  ["always", 0, 1, "darwin", true],
  ["always", 0, 1, "win32", true],
  ["always", 0, 1, "linux", true],
  ["always", 2, 0, "darwin", true],
  ["always", 2, 0, "win32", true],
  ["always", 2, 0, "linux", true],
  ["always", 2, 1, "darwin", true],
  ["always", 2, 1, "win32", true],
  ["always", 2, 1, "linux", true],
  ["never", 0, 0, "darwin", false],
  ["never", 0, 0, "win32", false],
  ["never", 0, 0, "linux", false],
  ["never", 0, 1, "darwin", true],
  ["never", 0, 1, "win32", true],
  ["never", 0, 1, "linux", true],
  ["never", 2, 0, "darwin", false],
  ["never", 2, 0, "win32", false],
  ["never", 2, 0, "linux", false],
  ["never", 2, 1, "darwin", true],
  ["never", 2, 1, "win32", true],
  ["never", 2, 1, "linux", true],
]

describe("decideBackgroundMode — the full table", () => {
  for (const [preference, armedTasks, inFlightRuns, platform, keepAlive] of TABLE) {
    test(`${preference} · ${armedTasks} armed · ${inFlightRuns} in flight · ${platform} → ${keepAlive ? "stays" : "quits"}`, () => {
      const decision = decide({ preference, armedTasks, inFlightRuns, platform })
      expect(decision.keepAlive).toBe(keepAlive)
      expect(decision.reason.length).toBeGreaterThan(0)
    })
  }

  test("an explicit quit intent overrides every other combination", () => {
    for (const [preference, armedTasks, inFlightRuns, platform] of TABLE) {
      const decision = decide({ preference, armedTasks, inFlightRuns, platform, quitRequested: true })
      expect(decision.keepAlive).toBe(false)
      expect(decision.reason).toBe("Quitting Vector")
    }
  })
})

describe("decideBackgroundMode — precedence", () => {
  test("a run in flight outranks the never preference, because quitting would destroy it", () => {
    for (const platform of PLATFORMS) {
      expect(decide({ preference: "never", armedTasks: 0, inFlightRuns: 1, platform }).keepAlive).toBe(true)
    }
  })

  test("never still parks an app whose only work is scheduled for later", () => {
    for (const platform of PLATFORMS) {
      const decision = decide({ preference: "never", armedTasks: 3, inFlightRuns: 0, platform })
      expect(decision.keepAlive).toBe(false)
      expect(decision.reason).toBe("Background mode is off")
    }
  })

  test("macOS keeps its conventional windowless idle, other platforms do not", () => {
    expect(decide({ preference: "auto", armedTasks: 0, inFlightRuns: 0, platform: "darwin" }).reason).toBe("Idle")
    expect(decide({ preference: "auto", armedTasks: 0, inFlightRuns: 0, platform: "win32" }).reason).toBe(
      "Nothing scheduled",
    )
  })

  test("always stays resident on every platform when there is nothing to do", () => {
    for (const platform of PLATFORMS) {
      const decision = decide({ preference: "always", armedTasks: 0, inFlightRuns: 0, platform })
      expect(decision.keepAlive).toBe(true)
      expect(decision.reason).toBe("Idle · staying resident")
    }
  })
})

describe("decideBackgroundMode — the status line", () => {
  test("counts armed tasks and the time to the next one", () => {
    expect(
      decide({
        preference: "auto",
        armedTasks: 2,
        inFlightRuns: 0,
        platform: "darwin",
        nextRunAt: NOW + 14 * 60_000,
      }).reason,
    ).toBe("2 scheduled tasks armed · next in 14m")
  })

  test("stays singular for one task", () => {
    expect(
      decide({ preference: "auto", armedTasks: 1, inFlightRuns: 0, platform: "linux", nextRunAt: NOW + 45_000 }).reason,
    ).toBe("1 scheduled task armed · next in 45s")
  })

  test("spells out hours and days", () => {
    expect(
      decide({
        preference: "auto",
        armedTasks: 1,
        inFlightRuns: 0,
        platform: "linux",
        nextRunAt: NOW + 125 * 60_000,
      }).reason,
    ).toBe("1 scheduled task armed · next in 2h 5m")
    expect(
      decide({ preference: "auto", armedTasks: 1, inFlightRuns: 0, platform: "linux", nextRunAt: NOW + 3 * 3_600_000 })
        .reason,
    ).toBe("1 scheduled task armed · next in 3h")
    expect(
      decide({
        preference: "auto",
        armedTasks: 1,
        inFlightRuns: 0,
        platform: "linux",
        nextRunAt: NOW + 2 * 86_400_000,
      }).reason,
    ).toBe("1 scheduled task armed · next in 2d")
  })

  test("says a task is due rather than counting backwards past its moment", () => {
    expect(
      decide({ preference: "auto", armedTasks: 1, inFlightRuns: 0, platform: "linux", nextRunAt: NOW - 60_000 }).reason,
    ).toBe("1 scheduled task armed · next run is due")
  })

  test("drops the suffix when no next run is known or the timestamp is unusable", () => {
    expect(decide({ preference: "auto", armedTasks: 1, inFlightRuns: 0, platform: "linux" }).reason).toBe(
      "1 scheduled task armed",
    )
    expect(
      decide({ preference: "auto", armedTasks: 1, inFlightRuns: 0, platform: "linux", nextRunAt: Number.NaN }).reason,
    ).toBe("1 scheduled task armed")
  })

  test("counts runs in flight", () => {
    expect(decide({ preference: "auto", armedTasks: 0, inFlightRuns: 1, platform: "darwin" }).reason).toBe(
      "1 background run in progress",
    )
    expect(decide({ preference: "auto", armedTasks: 4, inFlightRuns: 3, platform: "darwin" }).reason).toBe(
      "3 background runs in progress",
    )
  })
})

describe("quit intent", () => {
  test("starts clear, latches on request, and can be cleared for a cancelled quit", () => {
    clearQuitRequest()
    expect(isQuitRequested()).toBe(false)
    requestQuit()
    expect(isQuitRequested()).toBe(true)
    requestQuit()
    expect(isQuitRequested()).toBe(true)
    clearQuitRequest()
    expect(isQuitRequested()).toBe(false)
  })
})

describe("the preference Settings saves", () => {
  test("only the three choices pass; anything else a renderer sends is refused", () => {
    expect(parseBackgroundModePreference("auto")).toBe("auto")
    expect(parseBackgroundModePreference("always")).toBe("always")
    expect(parseBackgroundModePreference("never")).toBe("never")
    for (const value of ["ALWAYS", " never", "", "off", 1, true, null, undefined, {}, ["auto"]]) {
      expect(parseBackgroundModePreference(value)).toBeUndefined()
    }
  })
})

describe("work that no scheduled task started", () => {
  const none = { armedTasks: 0, inFlightRuns: 0 } as const

  test("a turn, a workspace's run or an accepted job keeps Vector until it ends, under every preference", () => {
    for (const platform of PLATFORMS)
      for (const preference of ["auto", "always", "never"] as const)
        expect(decide({ ...none, preference, platform, agentsWorking: true })).toEqual({
          keepAlive: true,
          reason: "An agent is working",
        })
    // An accepted Vector everywhere job finishes under Never; waiting for the next one does not hold Vector there.
    const taking = { ...none, preference: "never", platform: "linux", everywhereWaiting: true } as const
    expect(decide({ ...taking, agentsWorking: true }).keepAlive).toBe(true)
    expect(decide({ ...taking, agentsWorking: false }).keepAlive).toBe(false)
    expect(
      decide({ ...none, preference: "auto", platform: "linux", agentsWorking: true, quitRequested: true }),
    ).toEqual({ keepAlive: false, reason: "Quitting Vector" })
  })

  test("a finished task's notification holds a Vector that would quit, and changes no other reason", () => {
    const shown = { ...none, noticeShown: true, platform: "linux" } as const
    for (const preference of ["auto", "never"] as const)
      expect(decide({ ...shown, preference })).toEqual({ keepAlive: true, reason: "A scheduled task just finished" })
    expect(decide({ ...shown, preference: "always" }).reason).toBe("Idle · staying resident")
    expect(decide({ ...shown, preference: "auto", armedTasks: 1 }).reason).toBe("1 scheduled task armed")
    expect(decide({ ...shown, preference: "auto", quitRequested: true }).keepAlive).toBe(false)
  })

  test("a counted run is in progress until it ends, however it ends", async () => {
    const [finishes, fails] = [Promise.withResolvers<string>(), Promise.withResolvers<string>()]
    const [first, second] = [countRun(finishes.promise), countRun(fails.promise)]
    expect(runsInProgress()).toBe(true)
    finishes.resolve("done")
    expect(await first).toBe("done")
    expect(runsInProgress()).toBe(true)
    fails.reject(new Error("the run failed"))
    await expect(second).rejects.toThrow("the run failed")
    expect(runsInProgress()).toBe(false)
  })
})

describe("with no window open", () => {
  // `at` answers the n-th question about the work under way in place of `state`.
  function resident(
    state: Partial<BackgroundWorkState>,
    preference: BackgroundModePreference = "never",
    at?: (look: number) => Partial<BackgroundWorkState>,
  ) {
    const app = {
      state: { armedTasks: 0, inFlightRuns: 0, ...state } as BackgroundWorkState,
      windowless: true,
      quits: 0,
      reasons: [] as string[],
      looks: 0,
    }
    const watch = watchWithoutWindows({
      windowless: () => app.windowless,
      state: () => {
        app.looks++
        return { ...app.state, ...at?.(app.looks) }
      },
      quit: () => void app.quits++,
      decided: (status) => void app.reasons.push(status.reason),
      decide: async (work) => decide({ ...work, preference, platform: "linux" }),
      everyMs: 5,
    })
    const looked = async (times: number) => {
      const target = app.looks + times
      while (app.looks < target) await Bun.sleep(1)
    }
    return { app, watch, looked }
  }

  test("nothing at work quits at once", async () => {
    const { app, watch } = resident({})
    await watch.settle()
    expect(app.quits).toBe(1)
  })

  test("a turn holds Vector until it ends, and it quits after two quiet looks", async () => {
    const { app, watch, looked } = resident({ agentsWorking: true })
    await watch.settle()
    await looked(5)
    expect(app.quits).toBe(0)
    app.state = { ...app.state, agentsWorking: false }
    while (!app.quits) await Bun.sleep(1)
    expect(app.reasons).toEqual(["An agent is working", "Background mode is off"])
    // It looks no more once it decided.
    const looks = app.looks
    await Bun.sleep(30)
    expect(app.looks).toBe(looks)
    expect(app.quits).toBe(1)
  })

  test("the gap between one turn and the next does not quit", async () => {
    // Two questions while it decides, then every other look finds the session idle.
    const { app, watch, looked } = resident({}, "never", (look) => ({ agentsWorking: look < 3 || look % 2 === 0 }))
    await watch.settle()
    await looked(8)
    expect(app.quits).toBe(0)
    watch.stop()
  })

  test("a turn that ends with a task armed leaves Vector resident", async () => {
    const { app, watch } = resident({ agentsWorking: true, armedTasks: 1 }, "auto")
    await watch.settle()
    app.state = { ...app.state, agentsWorking: false }
    while (app.reasons.length < 2) await Bun.sleep(1)
    expect(app.reasons[1]).toBe("1 scheduled task armed")
    expect(app.quits).toBe(0)
  })

  test("a window opened again ends the watch, and one opened while it decides keeps Vector", async () => {
    const { app, watch } = resident({ agentsWorking: true })
    await watch.settle()
    app.windowless = false
    app.state = { ...app.state, agentsWorking: false }
    await Bun.sleep(40)
    expect(app.quits).toBe(0)
    app.windowless = true
    const deciding = watch.settle()
    app.windowless = false
    await deciding
    expect(app.quits).toBe(0)
  })

  test("what keeps Vector without any work, such as Always, is not watched", async () => {
    const { app, watch } = resident({}, "always")
    await watch.settle()
    const looks = app.looks
    await Bun.sleep(30)
    expect(app.looks).toBe(looks)
    expect(app.quits).toBe(0)
  })
})

describe("agents at work", () => {
  test("closing the last window never stops one, on any platform and with every preference", () => {
    for (const platform of PLATFORMS)
      for (const preference of ["auto", "always", "never"] as const)
        for (const agentsWaiting of [0, 1])
          expect(
            decide({ preference, armedTasks: 0, inFlightRuns: 0, agents: 1, agentsWaiting, platform }).keepAlive,
          ).toBe(true)
    expect(
      decide({ preference: "auto", armedTasks: 0, inFlightRuns: 0, agents: 1, platform: "linux", quitRequested: true })
        .keepAlive,
    ).toBe(false)
  })

  test("says how many work and how many wait, and counts a scheduled run once", () => {
    const line = (agents: number, agentsWaiting = 0, inFlightRuns = 0) =>
      workInProgress({ armedTasks: 0, inFlightRuns, agents, agentsWaiting })
    expect(line(0)).toBeUndefined()
    expect(line(1)).toBe("1 agent working")
    expect(line(3, 1)).toBe("3 agents working, 1 waiting for an answer")
    expect(line(1, 1)).toBe("1 agent waiting for an answer")
    expect(line(1, 0, 1)).toBe("1 background run in progress")
    expect(line(2, 0, 1)).toBe("2 agents working")
  })

  test("a merge being written and an agent open in a terminal keep Vector, and quitting asks about them", () => {
    const merging = { settling: "An agent's work is being merged" }
    for (const [state, reason] of [
      [merging, "An agent's work is being merged"],
      [{ terminalAgents: 1 }, "1 agent open in a terminal"],
      [{ terminalAgents: 2 }, "2 agents open in a terminal"],
      [{ ...merging, terminalAgents: 2 }, "An agent's work is being merged"],
      [{ ...merging, agents: 1 }, "1 agent working"],
    ] as const) {
      const work = { armedTasks: 0, inFlightRuns: 0, ...state }
      expect(workInProgress(work)).toBe(reason)
      for (const platform of PLATFORMS)
        expect(decide({ ...work, preference: "never", platform })).toEqual({ keepAlive: true, reason })
    }
    expect(workInProgress({ armedTasks: 0, inFlightRuns: 0, terminalAgents: 0 })).toBeUndefined()
  })

  test("without a window it decides again only after a pause, and never while a window is open", async () => {
    const seen = { windows: 0, settled: 0 }
    const watch = createWorkWatch({ windows: () => seen.windows, settle: () => seen.settled++, pauseMs: 40 })
    watch.changed()
    await Bun.sleep(20)
    watch.changed()
    await Bun.sleep(25)
    expect(seen.settled).toBe(0)
    await Bun.sleep(40)
    expect(seen.settled).toBe(1)
    watch.changed()
    seen.windows = 1
    await Bun.sleep(60)
    watch.changed()
    await Bun.sleep(60)
    expect(seen.settled).toBe(1)
  })

  test("closing the last window decides at once, but gives work that ended just now the pause", async () => {
    const seen = { settled: 0 }
    const watch = createWorkWatch({ windows: () => 0, settle: () => seen.settled++, pauseMs: 40 })
    watch.closed()
    expect(seen.settled).toBe(1)
    watch.changed()
    watch.closed()
    expect(seen.settled).toBe(1)
    await Bun.sleep(80)
    expect(seen.settled).toBe(2)
  })
})
