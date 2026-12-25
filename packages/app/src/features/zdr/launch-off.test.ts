import { expect, test } from "bun:test"
import { LAUNCH_OFF_IN_ZDR, launchOffInZdr } from "./launch-off"

test("the launcher starts nothing while zero data retention is on, nor for a conversation that began under it", () => {
  expect(launchOffInZdr({ enabled: true, started: false })).toBe(LAUNCH_OFF_IN_ZDR.on)
  expect(launchOffInZdr({ enabled: true, started: true })).toBe(LAUNCH_OFF_IN_ZDR.on)
  expect(launchOffInZdr({ enabled: false, started: true })).toBe(LAUNCH_OFF_IN_ZDR.started)
  // An engine without the setting, or one that has not said yet: it decides at the start.
  expect(launchOffInZdr({ enabled: undefined, started: false })).toBeUndefined()
  expect(launchOffInZdr({ enabled: false, started: false })).toBeUndefined()
})
