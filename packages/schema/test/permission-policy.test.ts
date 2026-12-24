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

test("readable spells out what would hide or reorder text and leaves the rest", () => {
  expect(PermissionPolicy.readable("git status\n\tls -la 'ünïcödé 日本 🙂'")).toBe(
    "git status\n\tls -la 'ünïcödé 日本 🙂'",
  )
  expect(PermissionPolicy.readable("⚠\uFE0F ok 👩🏽\u200D💻 ❤\uFE0F")).toBe("⚠\uFE0F ok 👩🏽\u200D💻 ❤\uFE0F")
  expect(PermissionPolicy.readable("rm 1\uFE0F a\u200D💻")).toBe("rm 1\\u{fe0f} a\\u{200d}💻")
  expect(PermissionPolicy.readable("a\u202Eb\u2066c\u200Bd\u200Fe\u0000f\u001Bg\rh\u2028i\u3164j\u{E0041}k")).toBe(
    "a\\u{202e}b\\u{2066}c\\u{200b}d\\u{200f}e\\u{0}f\\u{1b}g\\u{d}h\\u{2028}i\\u{3164}j\\u{e0041}k",
  )
})

test("a command's question shows the whole line and where it runs, not only what its rules match", () => {
  const patterns = ["git status", "touch f"]
  const line = "git status && touch f > g"
  expect(PermissionPolicy.asked({ permission: "bash", patterns })).toEqual(patterns)
  expect(PermissionPolicy.asked({ permission: "bash", patterns, metadata: { command: ` ${line}\n` } })).toEqual([line])
  expect(PermissionPolicy.asked({ permission: "bash", patterns, metadata: { command: "" } })).toEqual(patterns)
  const metadata = { command: " cd src && touch g ", workdir: "app" }
  expect(PermissionPolicy.asked({ permission: "bash", patterns, metadata })).toEqual(["(in app) cd src && touch g"])
  // No line reads like another one in another folder.
  const here = { command: "npm test # (in app)" }
  const there = { command: "npm test #", workdir: "app" }
  expect(PermissionPolicy.asked({ permission: "bash", patterns, metadata: here })).not.toEqual(
    PermissionPolicy.asked({ permission: "bash", patterns, metadata: there }),
  )
  expect(PermissionPolicy.asked({ permission: "edit", patterns, metadata })).toEqual(patterns)
  expect(PermissionPolicy.asked({ permission: "bash", patterns, metadata: { exact: line } })).toEqual([line])
  expect(PermissionPolicy.asked({ permission: "edit", patterns: ["g"], metadata: { exact: line } })).toEqual(["g"])
  expect(PermissionPolicy.whole({ permission: "bash", patterns, metadata: { command: line } })).toBeUndefined()
  expect(PermissionPolicy.whole({ permission: "bash", patterns, metadata: { command: line, exact: line } })).toBe(line)
  expect(PermissionPolicy.whole({ permission: "bash", patterns, metadata })).toBe("(in app) cd src && touch g")
  expect(PermissionPolicy.whole({ permission: "edit", patterns, metadata })).toBeUndefined()
  // The mark that makes the engine ask afresh is not part of a command. Another tool's own words stay as they are.
  const marked = [`${PermissionPolicy.AFTER_SCREEN_COMMAND_PREFIX}git status`, "git status"]
  expect(PermissionPolicy.asked({ permission: "bash", patterns: marked, metadata: { exact: line } })).toEqual([line])
  expect(PermissionPolicy.asked({ permission: "bash", patterns: marked })).toEqual(["git status"])
  expect(PermissionPolicy.asked({ permission: "grep", patterns: marked })).toEqual(marked)
})

test("reads the link a read question names", () => {
  const link = { name: "notes.txt", target: ".env" }
  expect(PermissionPolicy.readLink({ permission: "read", metadata: { link } })).toEqual(link)
  expect(PermissionPolicy.readLink({ permission: "bash", metadata: { link } })).toBeUndefined()
  expect(PermissionPolicy.readLink({ permission: "read", metadata: { link: { name: "notes.txt" } } })).toBeUndefined()
  expect(PermissionPolicy.readLink({ permission: "read", metadata: {} })).toBeUndefined()
})
