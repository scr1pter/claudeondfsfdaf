import { describe, expect, test } from "bun:test"
import { claimUsageAlert, releaseUsageAlert } from "./usage-alerts"

function store(values = new Map<string, unknown>()) {
  return {
    values,
    get: (key: string) => values.get(key),
    set: (key: string, value: unknown) => void values.set(key, structuredClone(value)),
  }
}

const key = "someone@example.com:vector-50:1800000000000"

describe("which usage alerts this computer sent", () => {
  test("one window gets the alert, and none does again after a restart", () => {
    const first = store()
    expect(claimUsageAlert(first, key)).toBe(true)
    expect(claimUsageAlert(first, key)).toBe(false)
    expect(claimUsageAlert(first, "someone@example.com:vector-50:1802592000000")).toBe(true)
    // A restart reads the same file.
    const restarted = store(new Map(JSON.parse(JSON.stringify([...first.values]))))
    expect(claimUsageAlert(restarted, key)).toBe(false)
  })

  test("an alert that did not go can be claimed again, and only that one", () => {
    const alerts = store()
    claimUsageAlert(alerts, key)
    claimUsageAlert(alerts, `phone:${key}`)
    releaseUsageAlert(alerts, key)
    expect(claimUsageAlert(alerts, `phone:${key}`)).toBe(false)
    expect(claimUsageAlert(alerts, key)).toBe(true)
  })

  test("the file holds no email address, and does not grow without end", () => {
    const alerts = store()
    for (const index of Array(250).keys()) claimUsageAlert(alerts, `${key}${index}`)
    expect(JSON.stringify([...alerts.values])).not.toContain("example.com")
    expect(alerts.values.get("sent")).toHaveLength(100)
    expect(claimUsageAlert(alerts, `${key}249`)).toBe(false)
  })

  test("what a window sends that is not a key claims nothing, and a damaged file is read as empty", () => {
    for (const value of [undefined, null, 1, "", {}, "x".repeat(1_001)])
      expect(claimUsageAlert(store(), value)).toBe(false)
    expect(claimUsageAlert(store(new Map([["sent", "not a list"]])), key)).toBe(true)
  })
})
