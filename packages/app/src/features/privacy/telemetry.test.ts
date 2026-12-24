import { describe, expect, test } from "bun:test"
import {
  diagnosticReportingAvailable,
  observeTelemetryPreference,
  scrubDiagnosticEvent,
  setTelemetryEnabled,
  telemetryEnabled,
  telemetryPreferenceChanged,
} from "./telemetry"

function storage(initial?: string) {
  const values = new Map<string, string>()
  if (initial) values.set("vector.privacy.crash-diagnostics", initial)
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
}

describe("crash diagnostics preference", () => {
  test("is disabled by default and only enables through explicit consent", () => {
    const preferences = storage()
    expect(telemetryEnabled(preferences)).toBe(false)
    expect(setTelemetryEnabled(true, preferences)).toBe(true)
    expect(telemetryEnabled(preferences)).toBe(true)
  })

  test("persists an explicit disabled state", () => {
    const preferences = storage("enabled")
    expect(setTelemetryEnabled(false, preferences)).toBe(true)
    expect(telemetryEnabled(preferences)).toBe(false)
  })

  test("fails closed when browser storage is unavailable", () => {
    const unavailable = {
      getItem: () => {
        throw new Error("storage denied")
      },
      setItem: () => {
        throw new Error("storage denied")
      },
    }
    expect(telemetryEnabled(unavailable)).toBe(false)
    expect(setTelemetryEnabled(true, unavailable)).toBe(false)
  })

  test("propagates preference changes from this window and other windows", () => {
    const preferences = storage()
    const target = new EventTarget()
    const observed: boolean[] = []
    const stop = observeTelemetryPreference((enabled) => observed.push(enabled), {
      storage: preferences,
      target,
    })

    preferences.setItem("vector.privacy.crash-diagnostics", "enabled")
    target.dispatchEvent(new CustomEvent(telemetryPreferenceChanged))

    preferences.setItem("vector.privacy.crash-diagnostics", "disabled")
    const storageEvent = new Event("storage")
    Object.defineProperty(storageEvent, "key", { value: "vector.privacy.crash-diagnostics" })
    target.dispatchEvent(storageEvent)

    preferences.setItem("vector.privacy.crash-diagnostics", "enabled")
    const unrelatedStorageEvent = new Event("storage")
    Object.defineProperty(unrelatedStorageEvent, "key", { value: "another.preference" })
    target.dispatchEvent(unrelatedStorageEvent)
    stop()
    target.dispatchEvent(new CustomEvent(telemetryPreferenceChanged))

    expect(observed).toEqual([true, false])
  })

  test("only offers reporting when consent and the diagnostics client are both active", () => {
    expect(diagnosticReportingAvailable(true, true)).toBe(true)
    expect(diagnosticReportingAvailable(false, true)).toBe(false)
    expect(diagnosticReportingAvailable(true, false)).toBe(false)
  })

  test("removes request, identity, breadcrumb, and extra payloads before transmission", () => {
    expect(
      scrubDiagnosticEvent({
        message: "render failed",
        request: { url: "http://localhost:3000/?token=secret" },
        user: { email: "developer@example.com" },
        breadcrumbs: [{ category: "console", message: "prompt contents" }],
        extra: { repository: "/Users/developer/private-project" },
      }),
    ).toEqual({ message: "render failed" })
  })

  // Built from pieces, so nothing in this file looks like a key or an address.
  const key = ["sk", "ant", "abcdefghijklmnopqrstuvwx"].join("-")
  const mail = ["someone", "localhost.test"].join("@")
  const words = `Refused ${key} at https://localhost/a?token=hunter2 for ${mail} in /Users/someone/vector/a.ts:12:3`
  const clean =
    "Refused [redacted] at https://localhost/a?token=[redacted] for [redacted] in /Users/[redacted]/vector/a.ts:12:3"

  test("cleans the error's words wherever they are, and keeps what the report is for", () => {
    const own = {
      event_id: "0123456789abcdef0123456789abcdef",
      timestamp: 1,
      level: "error",
      platform: "javascript",
      release: "desktop@2.0.0",
      environment: "production",
      sdk: { name: "sentry.javascript.solid" },
    }
    const frame = { function: "App", lineno: 12, colno: 3, in_app: true }
    const event = {
      user: undefined,
      ...own,
      message: words,
      logentry: { message: words, params: [words] },
      transaction: words,
      fingerprint: [words],
      tags: { platform: "desktop", place: words },
      contexts: { app: { text: words, password: "hunter2" } },
      exception: {
        values: [
          {
            type: words,
            value: words,
            mechanism: { type: "generic", handled: true, data: { text: words } },
            stacktrace: {
              frames: [
                {
                  ...frame,
                  filename: "file:///home/someone/vector/a.js",
                  abs_path: String.raw`C:\Users\someone\a.js`,
                  context_line: words,
                  pre_context: [words],
                  post_context: [words],
                  vars: { token: "hunter2" },
                },
              ],
            },
          },
        ],
      },
    }
    expect(scrubDiagnosticEvent(event)).toEqual({
      ...own,
      message: clean,
      logentry: { message: clean, params: [clean] },
      transaction: clean,
      fingerprint: [clean],
      tags: { platform: "desktop", place: clean },
      contexts: { app: { text: clean, password: "[redacted]" } },
      exception: {
        values: [
          {
            type: clean,
            value: clean,
            mechanism: { type: "generic", handled: true, data: { text: clean } },
            stacktrace: {
              frames: [
                {
                  ...frame,
                  filename: "file:///home/[redacted]/vector/a.js",
                  abs_path: String.raw`C:\Users\[redacted]\a.js`,
                  context_line: clean,
                  pre_context: [clean],
                  post_context: [clean],
                  vars: { token: "[redacted]" },
                },
              ],
            },
          },
        ],
      },
    })
  })

  test("text that cannot be cleaned is left out, and nothing throws", () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const value: { type: string; value?: string } = {
      type: "Error",
      get value(): string {
        throw new Error(words)
      },
    }
    const event = { user: undefined, level: "error", contexts: proxy, exception: { values: [value] } }
    const scrubbed: object = scrubDiagnosticEvent(event)
    expect(scrubbed).toEqual({ level: "error", exception: { values: [{ type: "Error" }] } })
    expect(scrubDiagnosticEvent(proxy)).toEqual({})
  })
})
