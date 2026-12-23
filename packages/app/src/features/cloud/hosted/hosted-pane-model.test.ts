import { describe, expect, test } from "bun:test"
import type { HostedSession } from "./hosted-model"
import {
  CONNECTING,
  covered,
  hoursUsedLine,
  paneContent,
  retryDelay,
  runAge,
  STOPPED_TITLE,
  VIEW_CLOSED,
} from "./hosted-pane-model"

const NOW = 1_800_000_000_000
const session = (patch: Partial<HostedSession> = {}): HostedSession => ({
  id: `hs_${"a".repeat(26)}`,
  state: "running",
  computer: 1,
  size: "standard",
  createdAt: NOW - 5 * 60_000,
  runningAt: NOW - 4 * 60_000,
  deadline: NOW + 3_600_000,
  ...patch,
})
const offline = { message: "Vector could not reach vectordev.ai. Check your connection and try again." }
const signIn = { status: 401, code: "SIGN_IN", message: "Sign in to Vector to use your cloud computer." }
const local = {
  code: "LOCAL_OFF",
  message: "Vector Local keeps the cloud computer off on this computer. Allow it in Settings → Vector Local.",
}

describe("paneContent", () => {
  test("Vector drives: the screen, to watch", () => {
    expect(paneContent({ session: session(), phase: "live", tries: 0 })).toEqual({ kind: "screen", mode: "view" })
  })

  test("the person drives: the screen, in control", () => {
    expect(paneContent({ session: session({ state: "takeover" }), phase: "live", tries: 0 })).toEqual({
      kind: "screen",
      mode: "control",
    })
  })

  test("stopped: why, in the run's own words", () => {
    expect(paneContent({ session: session({ state: "ended", reason: "stopped" }), phase: "live", tries: 0 })).toEqual({
      kind: "message",
      title: STOPPED_TITLE,
      detail: "You stopped it.",
    })
    expect(paneContent({ session: session({ state: "ended", reason: "hours" }), tries: 0 })).toEqual({
      kind: "message",
      title: STOPPED_TITLE,
      detail: "This month's cloud computer hours ran out.",
    })
  })

  test("stopped: no reason is made up", () => {
    const stopped = { kind: "message" as const, title: STOPPED_TITLE }
    expect(paneContent({ session: session({ state: "ended", reason: "new-reason" }), tries: 0 })).toEqual(stopped)
    expect(paneContent({ gone: true, tries: 0 })).toEqual(stopped)
    // The viewer hears of the end before the next status read.
    expect(paneContent({ session: session(), phase: "ended", tries: 0 })).toEqual(stopped)
  })

  test("starting, wrapping and stopping say so", () => {
    expect(paneContent({ session: session({ state: "starting" }), tries: 0 })).toEqual({
      kind: "message",
      title: "Starting the computer",
    })
    expect(paneContent({ session: session({ state: "wrapping" }), tries: 0 })).toEqual({
      kind: "message",
      title: "Saving its work before it stops",
    })
    // Nothing still shows as live while the computer goes away.
    expect(paneContent({ session: session({ state: "stopping" }), phase: "live", tries: 0 })).toEqual({
      kind: "message",
      title: "Stopping",
    })
  })

  test("connecting, before the first answer and between quiet retries", () => {
    const connecting = { kind: "message" as const, title: CONNECTING }
    expect(paneContent({ tries: 0 })).toEqual(connecting)
    expect(paneContent({ session: session(), phase: "connecting", tries: 0 })).toEqual(connecting)
    expect(paneContent({ session: session(), phase: "handed-back", tries: 0 })).toEqual(connecting)
    expect([0, 1, 2].map((tries) => paneContent({ session: session(), phase: "lost", tries }))).toEqual([
      connecting,
      connecting,
      connecting,
    ])
  })

  test("the connection is lost for good: the person decides", () => {
    const closed = { kind: "message" as const, title: VIEW_CLOSED, retry: true }
    expect(paneContent({ session: session(), phase: "lost", tries: 3 })).toEqual(closed)
    expect(paneContent({ session: session(), phase: "expired", tries: 3 })).toEqual(closed)
    expect(
      paneContent({ session: session(), phase: "lost", refused: { status: 429, message: "Too many." }, tries: 3 }),
    ).toEqual({ ...closed, detail: "Too many." })
  })

  test("offline: the sentence and Try again, unless the screen is live", () => {
    expect(paneContent({ unread: offline, tries: 0 })).toEqual({ kind: "message", title: offline.message, retry: true })
    expect(paneContent({ session: session(), phase: "lost", unread: offline, tries: 3 })).toEqual({
      kind: "message",
      title: offline.message,
      retry: true,
    })
    expect(paneContent({ session: session(), phase: "live", unread: offline, tries: 0 })).toEqual({
      kind: "screen",
      mode: "view",
    })
  })

  test("signed out and Vector Local: the sentence, and nothing to try again", () => {
    expect(paneContent({ unread: signIn, tries: 0 })).toEqual({ kind: "message", title: signIn.message })
    for (const unread of [signIn, local]) {
      const seen = paneContent({ session: session(), phase: "live", unread, tries: 0 })
      expect(seen).toEqual({ kind: "message", title: unread.message })
      expect(paneContent({ gone: true, phase: "live", unread, tries: 0 })).toEqual(seen)
    }
    expect(paneContent({ session: session(), phase: "lost", refused: local, tries: 0 })).toEqual({
      kind: "message",
      title: local.message,
    })
  })
})

test("three quiet retries, then none", () => {
  expect([0, 1, 2, 3, 4].map(retryDelay)).toEqual([1_000, 2_000, 5_000, undefined, undefined])
})

describe("covered", () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  const frame = box(100, 100, 700, 475)

  test("only an overlap covers it", () => {
    expect(covered(frame, [])).toBe(false)
    expect(covered(frame, [box(0, 0, 100, 900), box(700, 0, 900, 900), box(0, 0, 900, 100)])).toBe(false)
    expect(covered(frame, [box(0, 0, 10, 10), box(690, 90, 940, 300)])).toBe(true)
    expect(covered(frame, [box(200, 200, 210, 210)])).toBe(true)
  })

  test("a layer with no size covers nothing", () => {
    expect(covered(frame, [box(200, 200, 200, 200), box(200, 200, 300, 200)])).toBe(false)
  })
})

test("the hours used show only when the server sent them", () => {
  const status = { available: true, access: "start" as const, onHold: false, sessions: [] }
  expect(hoursUsedLine(undefined)).toBeUndefined()
  expect(hoursUsedLine(status)).toBeUndefined()
  expect(hoursUsedLine({ ...status, hoursUsed: 0.031 })).toBe("3% of this month’s cloud computer hours used")
  expect(hoursUsedLine({ ...status, hoursUsed: 0 })).toBe("0% of this month’s cloud computer hours used")
})

test("the age counts from the computer's start and stands still once the run ended", () => {
  expect(runAge(session(), NOW)).toBe("4m")
  expect(runAge(session({ runningAt: undefined }), NOW)).toBe("5m")
  expect(runAge(session({ state: "ended", endedAt: NOW - 60_000 }), NOW + 3_600_000)).toBe("3m")
})
