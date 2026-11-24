import { expect, test } from "bun:test"
import { PermissionPolicy } from "../src/permission-policy"

// An edit to a file Vector reads into a prompt asks every time: no saved "Always allow", rule or client auto-accept
// answers it, so `vector run --auto` refuses it too.
test("a change to a prompt source always asks and can never be approved for good", () => {
  expect(PermissionPolicy.PROMPT_SOURCE).toBe("prompt_source")
  expect(PermissionPolicy.requiresApproval(PermissionPolicy.PROMPT_SOURCE, [])).toBe(true)
  expect(PermissionPolicy.requiresApproval(PermissionPolicy.PROMPT_SOURCE, ["*"], ["agents/build.md"])).toBe(true)
  expect(PermissionPolicy.canAutoApprove(PermissionPolicy.PROMPT_SOURCE, ["*"])).toBe(false)
  expect(PermissionPolicy.canAlwaysApprove(PermissionPolicy.PROMPT_SOURCE, ["*"])).toBe(false)
})

test("an ordinary edit is unchanged", () => {
  expect(PermissionPolicy.requiresApproval("edit", ["*"], ["src/foo.ts"])).toBe(false)
  expect(PermissionPolicy.canAutoApprove("edit", ["*"], ["src/foo.ts"])).toBe(true)
  expect(PermissionPolicy.canAlwaysApprove("edit", ["*"], ["src/foo.ts"])).toBe(true)
})

// A command that drops the marker owner-only commands refuse under asks every time, so `--auto` never answers it.
test("a command that drops the agent marker always asks and can never be approved for good", () => {
  expect(
    PermissionPolicy.requiresApproval(PermissionPolicy.AGENT_MARKER, ["*"], ["env -i vector trust prompts approve"]),
  ).toBe(true)
  expect(PermissionPolicy.canAutoApprove(PermissionPolicy.AGENT_MARKER, ["*"])).toBe(false)
  expect(PermissionPolicy.canAlwaysApprove(PermissionPolicy.AGENT_MARKER, ["*"])).toBe(false)
})

test("ordinary workflow plans may use auto and Always approval", () => {
  expect(PermissionPolicy.workflowPattern()).toBe("run")
  expect(PermissionPolicy.canAutoApprove(PermissionPolicy.WORKFLOW, ["run"], ["run"])).toBe(true)
  expect(PermissionPolicy.canAlwaysApprove(PermissionPolicy.WORKFLOW, ["run"], ["run"])).toBe(true)
})

test("elevated workflow plans require a fresh answer in current and shipped clients", async () => {
  const legacy = await import("./fixtures/199111/permission-policy")
  for (const reason of ["web", "mcp", "agent", "large"] as const) {
    const patterns = [PermissionPolicy.workflowPattern(reason)]
    // A permissive caller cannot turn an elevated plan into an Always rule.
    for (const always of [[], ["run"], ["*"]]) {
      expect(PermissionPolicy.canAutoApprove("workflow", always, patterns)).toBe(false)
      expect(PermissionPolicy.canAlwaysApprove("workflow", always, patterns)).toBe(false)
      expect(legacy.canAutoApprove("workflow", always, patterns)).toBe(false)
      expect(legacy.canAlwaysApprove("workflow", always, patterns)).toBe(false)
    }
  }
})

test("an omitted or unknown workflow pattern cannot grant broad approval", () => {
  for (const patterns of [undefined, [], ["*"], ["run", "other"]]) {
    expect(PermissionPolicy.canAutoApprove("workflow", ["*"], patterns)).toBe(false)
    expect(PermissionPolicy.canAlwaysApprove("workflow", ["*"], patterns)).toBe(false)
  }
})

// The user's own terminals and other sessions' (an ssh session to production, say) are never answered by auto-accept
// or Full access, though the user may still allow one terminal always. The agent's own terminals are unchanged.
test("auto-accept never answers a terminal the agent did not open, nor a terminal outside the sandbox", () => {
  for (const permission of [PermissionPolicy.TERMINAL, PermissionPolicy.TERMINAL_INPUT]) {
    const other = [`${PermissionPolicy.TERMINAL_OTHER}pty_x`]
    expect(PermissionPolicy.canAutoApprove(permission, other, other)).toBe(false)
    expect(PermissionPolicy.canAlwaysApprove(permission, other, other)).toBe(true)
    const own = [`${PermissionPolicy.TERMINAL_OWN}pty_x`]
    expect(PermissionPolicy.canAutoApprove(permission, own, own)).toBe(true)
    expect(PermissionPolicy.canAlwaysApprove(permission, own, own)).toBe(true)
  }
  // An other: pattern means nothing for other permissions.
  expect(PermissionPolicy.canAutoApprove("bash", ["other:x"], ["other:x"])).toBe(true)
  const platform = [process.platform]
  expect(PermissionPolicy.canAutoApprove(PermissionPolicy.TERMINAL_UNSANDBOXED, platform, platform)).toBe(false)
  expect(PermissionPolicy.canAlwaysApprove(PermissionPolicy.TERMINAL_UNSANDBOXED, platform, platform)).toBe(false)
})

// Connected tools' cloud hand-off (CW-23): sending code or a screen to a Vector cloud service asks every time, so no
// saved "Always allow", rule or client auto-accept answers it, whatever `always` and the patterns say.
test("connect_cloud always asks and can never be approved for good", () => {
  expect(PermissionPolicy.requiresApproval("connect_cloud")).toBe(true)
  for (const always of [[], ["*"], ["hosted.review"]]) {
    expect(PermissionPolicy.requiresApproval("connect_cloud", always, ["hosted.review"])).toBe(true)
    expect(PermissionPolicy.canAutoApprove("connect_cloud", always, ["hosted.review"])).toBe(false)
    expect(PermissionPolicy.canAlwaysApprove("connect_cloud", always, ["hosted.review"])).toBe(false)
  }
  expect(PermissionPolicy.requiresApproval("connect_write", [], ["src/a.ts"])).toBe(true)
  for (const permission of ["connect", "connect_model"]) {
    expect(PermissionPolicy.requiresApproval(permission, ["vectorscope.review"], ["vectorscope.review"])).toBe(false)
    expect(PermissionPolicy.canAutoApprove(permission, ["vectorscope.review"], ["vectorscope.review"])).toBe(true)
    expect(PermissionPolicy.canAlwaysApprove(permission, ["vectorscope.review"], ["vectorscope.review"])).toBe(true)
  }
})

// CW-07: a 1.99.111 or 1.99.112 client attached to a newer engine decides with its own copy of this policy, which knows
// neither connect permission, so its auto-accept or "Always allow" would answer them. Both copies ask every time for
// any `after-web ` pattern, so the engine publishes these asks with `after-web <permission>` as their last pattern, and
// current clients show the request's own patterns.
test("connect_write and connect_cloud ask every time in the 1.99.111 and 1.99.112 clients once published", async () => {
  const legacy = [
    await import("./fixtures/199111/permission-policy"),
    await import("./fixtures/199112/permission-policy"),
  ]
  for (const permission of ["connect_write", "connect_cloud"]) {
    for (const pattern of ["src/a.ts", "hosted.review"]) {
      const published = PermissionPolicy.publishedPatterns(permission, [pattern])
      expect(published).toEqual([pattern, `after-web ${permission}`])
      expect(PermissionPolicy.oldClientMarker(permission)).toBe(`after-web ${permission}`)
      for (const always of [[], ["*"], [pattern]]) {
        for (const policy of legacy) {
          // The gap: on the request's own patterns, the old client's auto-accept answers it.
          expect(policy.canAutoApprove(permission, always, [pattern])).toBe(true)
          expect(policy.canAutoApprove(permission, always, published)).toBe(false)
          expect(policy.canAlwaysApprove(permission, always, published)).toBe(false)
        }
        expect(PermissionPolicy.canAutoApprove(permission, always, published)).toBe(false)
        expect(PermissionPolicy.canAlwaysApprove(permission, always, published)).toBe(false)
      }
      expect(PermissionPolicy.shownPatterns(permission, published)).toEqual([pattern])
    }
  }
  // Every other request is published and shown with its own patterns, a computer ask included.
  for (const [permission, patterns] of [
    ["edit", ["src/a.ts", "src/b.ts"]],
    ["connect", ["vectorscope.review"]],
    [PermissionPolicy.COMPUTER_APP, ["app:macos:com.apple.calculator"]],
  ] as const) {
    expect(PermissionPolicy.publishedPatterns(permission, patterns)).toEqual([...patterns])
    expect(PermissionPolicy.shownPatterns(permission, patterns)).toEqual([...patterns])
  }
})
