import { describe, expect, test } from "bun:test"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { permissionInfo } from "@/cli/cmd/run/permission.shared"

function req(input: Partial<PermissionRequest> = {}): PermissionRequest {
  return {
    id: "perm-1",
    sessionID: "session-1",
    permission: "read",
    patterns: [],
    metadata: {},
    always: [],
    ...input,
  }
}

// CW-07: the engine publishes an ask that a 1.99.111 or 1.99.112 client's own policy does not know with
// `after-web <permission>` as its last pattern. The run prompt lists the request's own patterns.
describe("run permission prompt and the old-client marker", () => {
  test("a shell ask after the screen was read lists its own patterns, never the marker", () => {
    const own = ["git status", `${PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX}git status`]
    const patterns = PermissionPolicy.publishedPatterns("bash", own)
    expect(patterns).toEqual([...own, "after-web bash"])
    expect(permissionInfo(req({ permission: "bash", patterns }))).toMatchObject({
      title: "Shell command",
      lines: ["- git status", "- #after-screen git status"],
    })
  })

  test("an ask the engine never marks keeps a last pattern that only reads like the marker", () => {
    expect(permissionInfo(req({ permission: "bash", patterns: ["ls", "after-web bash"] }))).toMatchObject({
      lines: ["- ls", "- after-web bash"],
    })
  })
})
