import { describe, expect, test } from "bun:test"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { permissionView } from "./model"

// CW-07: the engine publishes an ask that a 1.99.111 or 1.99.112 client's own policy does not know with
// `after-web <permission>` as its last pattern, so that client asks every time. The phone shows the request's own
// patterns, as the desktop dock does.
describe("an ask published with the old-client marker, on the phone", () => {
  const view = (permission: string, patterns: string[], metadata: Record<string, unknown> = {}) =>
    permissionView({ id: "per_1", sessionID: "ses_1", permission, patterns, metadata }, "/repo")

  test("connect_cloud and a connect_write that is not the hub's list their own patterns, never the marker", () => {
    const cloud = PermissionPolicy.publishedPatterns("connect_cloud", ["hosted.review"])
    expect(cloud).toEqual(["hosted.review", "after-web connect_cloud"])
    // connect_cloud's presentation stays held (CN-14), so its detail is its patterns.
    expect(view("connect_cloud", cloud, { runID: "cr_01", description: "Send to Vector's cloud." })).toMatchObject({
      title: "Use connect_cloud",
      detail: "hosted.review",
    })
    // With no run it is not the hub's ask, so its patterns are shown, never a description.
    const write = PermissionPolicy.publishedPatterns("connect_write", ["src/a.ts", "src/b.ts"])
    expect(view("connect_write", write)).toMatchObject({ detail: "src/a.ts\nsrc/b.ts" })
  })

  test("a terminal the agent did not open and a kept research run list their own patterns", () => {
    const other = PermissionPolicy.publishedPatterns("terminal", ["other:pty_1"])
    expect(other).toEqual(["other:pty_1", "after-web terminal"])
    expect(view("terminal", other, { action: "read", id: "pty_1", title: "zsh" })).toMatchObject({
      detail: "other:pty_1",
    })
    const kept = PermissionPolicy.publishedPatterns("research_keep", ["run_1"])
    expect(view("research_keep", kept, { runID: "run_1", question: "Which cache?" })).toMatchObject({ detail: "run_1" })
  })

  test("an ask the engine never marks keeps every pattern, one that reads like the marker included", () => {
    expect(view("edit", ["src/a.ts", "after-web edit"])).toMatchObject({ detail: "src/a.ts\nafter-web edit" })
    expect(view("terminal", ["own:pty_1", "after-web terminal"])).toMatchObject({
      detail: "own:pty_1\nafter-web terminal",
    })
    expect(view("connect", ["vectorscope.review", "after-web connect"])).toMatchObject({
      detail: "vectorscope.review\nafter-web connect",
    })
  })
})
