import { expect, test } from "bun:test"
import { mcpIssue, statusDotColor } from "./status-dot"

const colors = (state: Partial<Parameters<typeof statusDotColor>[0]>) =>
  Object.entries(statusDotColor({ ready: true, healthy: false, serverHealth: true, ...state })).flatMap(
    ([color, on]) => (on ? [color] : []),
  )

test("the dot has one color, and it says how the server is", () => {
  expect(colors({ healthy: true })).toEqual(["bg-icon-success-base"])
  expect(colors({ issue: "warning" })).toEqual(["bg-icon-warning-base"])
  expect(colors({ issue: "critical" })).toEqual(["bg-icon-critical-base"])
  // Not loaded yet, or not heard from: neither good nor bad.
  expect(colors({ ready: false, healthy: true })).toEqual(["bg-border-weak-base"])
  expect(colors({ ready: false, serverHealth: undefined })).toEqual(["bg-border-weak-base"])
  expect(colors({ serverHealth: undefined })).toEqual(["bg-border-weak-base"])
  // Unreachable: critical whatever else was known before.
  expect(colors({ serverHealth: false })).toEqual(["bg-icon-critical-base"])
  expect(colors({ serverHealth: false, ready: false, issue: "warning" })).toEqual(["bg-icon-critical-base"])
})

test("an MCP server that failed counts more than one that waits for a sign-in", () => {
  expect(mcpIssue(undefined)).toBeUndefined()
  expect(mcpIssue({ a: { status: "connected" }, b: { status: "disabled" } })).toBeUndefined()
  expect(mcpIssue({ a: { status: "connected" }, b: { status: "needs_auth" } })).toBe("warning")
  expect(mcpIssue({ a: { status: "needs_auth" }, b: { status: "failed", error: "no" } })).toBe("critical")
  expect(mcpIssue({ a: { status: "needs_client_registration", error: "no" } })).toBe("critical")
})
