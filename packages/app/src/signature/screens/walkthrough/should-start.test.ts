import { afterEach, expect, test } from "bun:test"
import { setOnboardingFlag } from "@/features/onboarding/onboarding-progress"
import { markTourSeen, tourSeen } from "./seen"
import { shouldStart } from "./should-start"

afterEach(() => localStorage.clear())

const ready = {
  wasWorking: true,
  working: false,
  succeeded: true,
  seen: false,
  child: false,
  busy: false,
  draft: false,
  visible: true,
  viewport: { width: 1520, height: 900 },
}

test("starts after a finished reply", () => {
  expect(shouldStart(ready)).toBe(true)
  expect(shouldStart({ ...ready, viewport: { width: 768, height: 480 } })).toBe(true)
})

const never: [string, Partial<typeof ready>][] = [
  ["on load, before any reply", { wasWorking: false }],
  ["while the next turn runs", { working: true }],
  ["after a reply that failed or was stopped", { succeeded: false }],
  ["once finished or skipped", { seen: true }],
  ["in a subagent's session", { child: true }],
  ["over a dialog, or a question that waits", { busy: true }],
  ["while the person types", { draft: true }],
  ["in a window that is not on screen", { visible: false }],
  ["in a narrow window", { viewport: { width: 767, height: 900 } }],
  ["in a low window", { viewport: { width: 1520, height: 479 } }],
]
never.forEach(([when, patch]) =>
  test(`does not start ${when}`, () => expect(shouldStart({ ...ready, ...patch })).toBe(false)),
)

test("people who already use Vector have not seen it; Done or Skip is remembered, also when storage forgets", () => {
  setOnboardingFlag("taskCompleted")
  setOnboardingFlag("tour")
  expect(tourSeen()).toBe(false)
  markTourSeen()
  expect(JSON.parse(localStorage.getItem("vector.onboarding.v1")!)["tour-signature"]).toBe(true)
  localStorage.clear()
  expect(tourSeen()).toBe(true)
})
