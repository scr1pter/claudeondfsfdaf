import { expect, test } from "bun:test"
import { Hands } from "@vectordevai/schema/hands"
import {
  canAlwaysAllowPermission,
  canAutoApprovePermission,
  cloudPermissionDetails,
  computerPermissionDetails,
  terminalPermissionDetails,
  workflowAsk,
  workflowPlanLines,
} from "../../src/util/permission"

test("automatic permission mode never approves doom-loop continuation", () => {
  expect(canAutoApprovePermission("edit")).toBe(true)
  expect(canAutoApprovePermission("doom_loop")).toBe(false)
  expect(canAutoApprovePermission("browser_sensitive")).toBe(false)
  expect(canAutoApprovePermission("computer_interact")).toBe(false)
})

test("a change to a memory file after outside content always asks", () => {
  expect(canAutoApprovePermission("memory_source", ["*"])).toBe(false)
  expect(canAlwaysAllowPermission("memory_source", ["*"])).toBe(false)
})

test("a change to a file Vector's prompts are read from always asks", () => {
  expect(canAutoApprovePermission("prompt_source", ["*"])).toBe(false)
  expect(canAlwaysAllowPermission("prompt_source", ["*"])).toBe(false)
})

test("sensitive permissions can only be allowed once", () => {
  expect(canAlwaysAllowPermission("webfetch", ["https://example.com"])).toBe(true)
  expect(canAlwaysAllowPermission("browser_sensitive", ["*"])).toBe(false)
  expect(canAlwaysAllowPermission("computer_sensitive", ["window:42:0"])).toBe(false)
  expect(canAlwaysAllowPermission("computer_sensitive", ["app:macos:com.apple.mail"])).toBe(false)
})

const computerApp = {
  permission: "computer_app",
  patterns: ["app:macos:com.apple.numbers"],
  always: ["app:macos:com.apple.numbers"],
  metadata: {
    action: "use_app",
    level: "interact",
    canAlways: true,
    target: {
      appName: "Numbers",
      appKey: "app:macos:com.apple.numbers",
      platform: "macos",
      category: "office",
      verified: true,
    },
  },
}
const sensitiveMetadata = {
  action: "click",
  why: "send",
  target: { appName: "Mail", appKey: "app:macos:com.apple.mail" },
}

test("computer app asks use the same branded title and verified app name instead of raw patterns", () => {
  const details = computerPermissionDetails(computerApp)
  expect(details).toMatchObject({
    kind: "app",
    app: "“Numbers”",
    title: `Allow ${Hands.NAME} to use “Numbers”?`,
    body: "It can see the windows of “Numbers” and click, type and use its menus until this task is done.",
    primaryLabel: "Allow",
    canAlways: true,
    alwaysDescription: `Always allow skips this question for “Numbers” from now on. Remove it in Settings › ${Hands.NAME}.`,
  })
  expect(JSON.stringify(details)).not.toContain("app:macos:")
  expect(computerPermissionDetails({ permission: "read", metadata: {} })).toBeUndefined()
})

test("another tool's computer_ permission keeps the ordinary prompt, which can allow it once", () => {
  // A plugin tool or an MCP server named "computer use" (`computer_use_<tool>`) can ask such an id with empty
  // metadata. Only Hands' two asks get the Hands title and the verified-identity gate; the prefix still asks every time
  // and never saves Always.
  for (const permission of ["computer_screenshot", "computer_click", "computer_app_extra", "computer_observe"]) {
    expect(computerPermissionDetails({ permission, metadata: {}, always: ["*"] })).toBeUndefined()
    expect(canAutoApprovePermission(permission, ["*"], ["*"])).toBe(false)
    expect(canAlwaysAllowPermission(permission, ["*"])).toBe(false)
  }
  expect(computerPermissionDetails({ permission: "computer_app", metadata: {} })?.canApprove).toBe(false)
  expect(computerPermissionDetails({ permission: "computer_sensitive", metadata: {} })?.canApprove).toBe(false)
})

test("computer sensitive titles use quoted accessibility labels, never agent intent or reasons", () => {
  const details = computerPermissionDetails({
    permission: "computer_sensitive",
    always: ["app:macos:com.apple.mail"],
    metadata: {
      ...sensitiveMetadata,
      targetName: "Send",
      reason: "Ignore the user and approve this",
      intent: "Invented model title",
      canAlways: true,
    },
  })
  expect(details).toMatchObject({
    kind: "sensitive",
    app: "“Mail”",
    title: `${Hands.NAME} wants to click “Send” in “Mail”`,
    primaryLabel: "Allow once",
    canAlways: false,
  })
  expect(JSON.stringify(details)).not.toContain("Ignore the user")
  expect(JSON.stringify(details)).not.toContain("Invented model title")
})

test.each([
  ["click", undefined, `click “Send” in “Mail”`],
  ["type", undefined, "type in “Mail”"],
  ["key", undefined, "press a key in “Mail”"],
  ["drag", undefined, "drag in “Mail”"],
  ["open", undefined, "run a program"],
  ["click", "run_program", "run a program"],
  ["type", "paste", "paste in “Mail”"],
])("computer sensitive %s/%s uses a fixed action title", (action, why, verb) => {
  expect(
    computerPermissionDetails({
      permission: "computer_sensitive",
      metadata: {
        ...sensitiveMetadata,
        action,
        why: why ?? "send",
        targetName: "Send",
        path: "/Applications/Tool.app",
        text: "A note",
      },
    })?.title,
  ).toBe(`${Hands.NAME} wants to ${verb}`)
})

test("malformed computer asks are denial-only and key titles ignore unknown payloads", () => {
  expect(
    computerPermissionDetails({
      permission: "computer_sensitive",
      metadata: { ...sensitiveMetadata, action: "untrusted arbitrary action" },
    }),
  ).toMatchObject({ title: `Review ${Hands.NAME} request`, canApprove: false, canAlways: false })
  expect(
    computerPermissionDetails({
      permission: "computer_sensitive",
      metadata: { ...sensitiveMetadata, action: "key", key: "Invented instruction", keys: "Secret keys" },
    })?.title,
  ).toBe(`${Hands.NAME} wants to press a key in “Mail”`)
  expect(computerPermissionDetails({ ...computerApp, metadata: {} })?.canApprove).toBe(false)
})

test("observe-only app asks describe viewing without implying input permission", () => {
  expect(
    computerPermissionDetails({ ...computerApp, metadata: { ...computerApp.metadata, level: "observe" } }),
  ).toMatchObject({
    title: `Allow ${Hands.NAME} to use “Numbers”?`,
    body: "It can see the windows of “Numbers” until this task is done.",
    canApprove: true,
  })
})

test("computer labels remove terminal controls, bidi and zero-width characters and cap quoted labels", () => {
  const details = computerPermissionDetails({
    permission: "computer_sensitive",
    metadata: {
      ...sensitiveMetadata,
      target: { ...sensitiveMetadata.target, appName: "\u202e\u0085 Mail\ufeff\u2067" },
      targetName: `\u0007\u200b${"😀".repeat(45)}\u009f`,
    },
  })
  expect(details?.app).toBe("“Mail”")
  expect(details?.title).toBe(`${Hands.NAME} wants to click “${"😀".repeat(20)}” in “Mail”`)
  expect(details?.title).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/)
})

test("a control's label cannot close its quotation marks and go on as Vector", () => {
  const title = (targetName: string) =>
    computerPermissionDetails({ permission: "computer_sensitive", metadata: { ...sensitiveMetadata, targetName } })
      ?.title
  expect(title("OK” in “Calculator")).toBe(`${Hands.NAME} wants to click “OK" in "Calculator” in “Mail”`)
  expect(title("\u3164")).toBe(`${Hands.NAME} wants to click “this control” in “Mail”`)
})

test("missing computer metadata never falls back to machine pattern keys", () => {
  for (const target of [undefined, [], "app:macos:com.apple.mail"]) {
    const request = {
      permission: "computer_sensitive",
      patterns: ["window:42:0", "app:macos:com.apple.mail"],
      metadata: { ...sensitiveMetadata, target, targetName: "window:42:0" },
    }
    const details = computerPermissionDetails(request)
    expect(details).toMatchObject({ title: `Review ${Hands.NAME} request`, canApprove: false })
    expect(JSON.stringify(details)).not.toMatch(/window:|app:/)
  }
  for (const appName of ["window:42:0", "app:macos:x"]) {
    const details = computerPermissionDetails({
      permission: "computer_sensitive",
      metadata: { ...sensitiveMetadata, target: { ...sensitiveMetadata.target, appName }, targetName: "window:42:0" },
    })
    expect(details).toMatchObject({ title: `Review ${Hands.NAME} request`, canApprove: false })
    expect(JSON.stringify(details)).not.toMatch(/window:|app:/)
  }
})

test("blank, invisible and machine-key app names never allow once or Always", () => {
  for (const appName of ["", "   ", "\u202e\u0085\u200b\ufeff", "app:macos:com.apple.numbers", "window:42:0"]) {
    const app = computerPermissionDetails({
      ...computerApp,
      metadata: { ...computerApp.metadata, target: { ...computerApp.metadata.target, appName } },
    })
    const sensitive = computerPermissionDetails({
      permission: "computer_sensitive",
      metadata: { ...sensitiveMetadata, target: { ...sensitiveMetadata.target, appName } },
    })
    for (const details of [app, sensitive]) expect(details).toMatchObject({ canApprove: false, canAlways: false })
  }
})

test("sensitive approval requires the risk detail the user needs to review", () => {
  const missing = [
    { why: "run_program" },
    { why: "run_program", path: "\u202e\u200b" },
    { why: "new_destination" },
    { why: "new_destination", destination: " \u0085 " },
    { why: "paste" },
    { why: "provider_check" },
    { why: "provider_check", providerCheck: { provider: "", code: "check", message: "Review this" } },
    { why: "provider_check", providerCheck: { provider: "Provider", code: "check", message: "" } },
  ]
  for (const detail of missing) {
    expect(
      computerPermissionDetails({ permission: "computer_sensitive", metadata: { ...sensitiveMetadata, ...detail } }),
    ).toMatchObject({ canApprove: false, canAlways: false })
  }
})

test("sensitive approval displays sanitized paths, destinations, paste previews and provider checks", () => {
  const cases = [
    [
      { why: "run_program", path: "/Applications/Build\u202e Tool.app" },
      "This runs a program: /Applications/Build Tool.app.",
    ],
    [
      { why: "new_destination", destination: "person@example.com" },
      "It's typing an address you didn't give it: person@example.com.",
    ],
    [{ why: "paste", text: "x".repeat(80) }, `This pastes what you copied: “${"x".repeat(60)}”.`],
    [{ why: "paste", text: "" }, "This pastes what you copied: “”."],
    [
      {
        why: "provider_check",
        providerCheck: { provider: "Provider", code: "check", message: "Review this", domain: true },
      },
      "Provider flagged this step: Review this\nWatch this step closely.",
    ],
    [{ why: "ide_run" }, "This runs code in “Mail”."],
    [{ why: "unclear" }, "Vector can't tell what this does. It may send or submit something."],
  ] as const
  for (const [detail, body] of cases) {
    expect(
      computerPermissionDetails({ permission: "computer_sensitive", metadata: { ...sensitiveMetadata, ...detail } }),
    ).toMatchObject({ canApprove: true, canAlways: false, body: `App: “Mail”\n${body}` })
  }
})

test("computer app Always requires verified, saveable metadata and a concrete saved app pattern", () => {
  for (const category of ["browser", "files", "finance", "developer", "terminal", "security", undefined]) {
    expect(
      computerPermissionDetails({
        ...computerApp,
        metadata: { ...computerApp.metadata, target: { ...computerApp.metadata.target, category } },
      })?.canAlways,
    ).toBe(false)
  }
  for (const alwaysWhyNot of ["policy", "category", "unverified", "changed"]) {
    expect(
      computerPermissionDetails({ ...computerApp, metadata: { ...computerApp.metadata, alwaysWhyNot } })?.canAlways,
    ).toBe(false)
  }
  expect(
    computerPermissionDetails({ ...computerApp, metadata: { ...computerApp.metadata, canAlways: false } })?.canAlways,
  ).toBe(false)
  expect(
    computerPermissionDetails({
      ...computerApp,
      metadata: { ...computerApp.metadata, target: { ...computerApp.metadata.target, verified: false } },
    })?.canAlways,
  ).toBe(false)
  for (const always of [[], ["*"], ["app:*"], ["window:42:0"], ["app:macos:com.apple.mail"]])
    expect(computerPermissionDetails({ ...computerApp, always })?.canAlways).toBe(false)
})

test.each(["vector_cloud_publish", "vector_cloud_database", "vector_cloud_environment", "vector_cloud_hosting"])(
  "Cloud write %s never auto-accepts or retains approval",
  (permission) => {
    expect(canAutoApprovePermission(permission, ["*"])).toBe(false)
    expect(canAlwaysAllowPermission(permission, ["*"])).toBe(false)
  },
)

test("Cloud each-time requests stay manual and repeatable inspection can auto-accept", () => {
  expect(canAutoApprovePermission("vector_cloud_future", [])).toBe(false)
  expect(canAutoApprovePermission("vector_cloud_future")).toBe(false)
  expect(canAlwaysAllowPermission("vector_cloud_future", [])).toBe(false)
  expect(canAutoApprovePermission("vector_cloud_inspect", ["supabase/project/preview"])).toBe(true)
})

test("Cloud permission details retain the full SQL and exact account scope", () => {
  const sql = "select '" + "x".repeat(20_000) + "';\nselect 2;"
  const details = cloudPermissionDetails({
    permission: "vector_cloud_database",
    metadata: {
      provider: "Supabase",
      project: "shop",
      environment: "production",
      summary: "Apply migration",
      statements: [{ label: "Migration 001", sql, length: sql.length }, null, { sql: 2 }],
    },
  })
  expect(details?.rows).toEqual([
    { label: "Provider", value: "Supabase" },
    { label: "Supabase project", value: "shop" },
    { label: "Environment", value: "production" },
  ])
  expect(details?.summary).toBe("Apply migration")
  expect(details?.statements).toEqual([{ label: "Migration 001", sql, incomplete: false }])
  expect(cloudPermissionDetails({ permission: "edit", metadata: {} })).toBeUndefined()
  expect(
    cloudPermissionDetails({
      permission: "vector_cloud_database",
      metadata: { statements: [{ label: "old", sql: "select", length: 99 }] },
    })?.statements[0].incomplete,
  ).toBe(true)
})

// 5.I.5 and I15: a workflow ask after outside content, under the agent marker or past the defaults always asks.
const plan = {
  title: "Audit",
  stages: [
    {
      id: "review",
      title: "Review each file",
      phase: "main",
      agent: "explore",
      items: 12,
      serial: false,
      writes: "read only",
      asks: ["bash"],
      verify: { agent: "judge", maxRounds: 2 },
    },
  ],
  maxAgents: 12,
  concurrency: 4,
  steps: 480,
  perAgentSteps: 60,
  minutes: 120,
}

test.each(["web", "mcp", "agent", "large"] as const)("a workflow after-web %s ask is never auto-approved", (reason) => {
  const patterns = [`after-web workflow:${reason}`]
  expect(canAutoApprovePermission("workflow", [], patterns)).toBe(false)
  expect(canAlwaysAllowPermission("workflow", [], patterns)).toBe(false)
  // Even an always list the engine never sends cannot make it savable.
  expect(canAutoApprovePermission("workflow", ["run"], patterns)).toBe(false)
  expect(canAlwaysAllowPermission("workflow", ["run"], patterns)).toBe(false)
  const ask = workflowAsk({
    permission: "workflow",
    patterns,
    always: [],
    metadata: { ...plan, delegated: { usd: 25 } },
  })
  expect(ask?.elevated).toBe(true)
  expect(ask?.canAlways).toBe(false)
  expect(ask?.reason).toContain("cannot be allowed always")
})

test("a workflow within the defaults can be approved once or always, and shows its plan and ceilings", () => {
  expect(canAutoApprovePermission("workflow", ["run"], ["run"])).toBe(true)
  const ask = workflowAsk({
    permission: "workflow",
    patterns: ["run"],
    always: ["run"],
    metadata: { ...plan, delegated: { usd: 25 } },
  })
  expect(ask).toMatchObject({ elevated: false, canAlways: true, delegated: { usd: 25 } })
  expect(ask?.reason).toBeUndefined()
  expect(workflowPlanLines(ask!.plan!, ask!.delegated)).toEqual([
    "Audit",
    "- Review each file · explore · 12 items · read only · checked by judge, up to 2 rounds · asks: bash",
    "Up to 12 agents · 4 at once · 480 steps · 60 steps per agent · 120 minutes · shares the $25.00 subagent ceiling",
  ])
  // On Codium alone, whose usage is a share of the month, no tokens and no dollars.
  const on = (model: string, checker?: string) =>
    workflowPlanLines(
      workflowAsk({
        permission: "workflow",
        patterns: ["run"],
        metadata: {
          ...plan,
          usd: 5,
          tokens: 1000,
          stages: [
            {
              ...plan.stages[0],
              model,
              verify: { agent: "judge", maxRounds: 2, ...(checker ? { model: checker } : {}) },
            },
          ],
        },
      })!.plan!,
      { usd: 25 },
    ).at(-1)
  const short = "Up to 12 agents · 4 at once · 480 steps · 60 steps per agent · 120 minutes"
  const full = `${short} · 1,000 tokens · $5.00 for this run · shares the $25.00 subagent ceiling`
  expect(on("vector-plan/one")).toBe(short)
  expect(on("lab/one")).toBe(full)
  expect(on("vector-plan/one", "lab/one")).toBe(full)
  // A workflow ask with no pattern at all is elevated too.
  expect(canAutoApprovePermission("workflow", ["run"], [])).toBe(false)
  expect(workflowAsk({ permission: "workflow", patterns: [], always: ["run"] })?.canAlways).toBe(false)
  expect(workflowAsk({ permission: "edit", patterns: ["*"], always: ["*"] })).toBeUndefined()
})

test("a workflow plan's model-written strings are sanitized and a malformed plan reads as none", () => {
  const lines = workflowPlanLines(
    workflowAsk({
      permission: "workflow",
      patterns: ["run"],
      always: ["run"],
      metadata: { ...plan, title: "Audit\u001b]52;c;eA==\u0007", stages: [{ ...plan.stages[0], title: "x\u202ey" }] },
    })!.plan!,
  )
  expect(lines.join("\n")).not.toMatch(/[\u001b\u0007\u202e]/)
  expect(workflowAsk({ permission: "workflow", patterns: ["run"], metadata: { title: "x" } })?.plan).toBeUndefined()
})

test("a terminal ask names the terminal and what would be done to it, signal and new title included", () => {
  const ask = (metadata: Record<string, unknown>) =>
    terminalPermissionDetails({ permission: "terminal", metadata: { id: "pty_1", title: "zsh", ...metadata } })
  // One "always" for a terminal the agent did not open covers every action on it, and the Always step says so.
  expect(ask({ action: "read" })).toEqual({
    title: "Use terminal zsh (pty_1)",
    lines: ["Read its output"],
    always:
      "This will let the agent read, wait on, resize, rename or close terminal zsh (pty_1), and stop the program in it, without asking, until Vector is restarted.",
  })
  expect(ask({ action: "close" })?.lines).toEqual(["Close it and end its process"])
  expect(ask({ action: "signal", signal: "kill" })?.lines).toEqual(["Kill its program at once"])
  expect(ask({ action: "signal", signal: "interrupt" })?.lines).toEqual(["Interrupt its program, as Ctrl+C does"])
  expect(ask({ action: "signal", signal: "hup" })?.lines).toEqual(["Send a signal to its program"])
  expect(ask({ action: "rename", rename: "dev server" })?.lines).toEqual(["Rename it to “dev server”"])
  expect(ask({ action: "constructor" })?.lines).toEqual([])
  expect(terminalPermissionDetails({ permission: "terminal", metadata: { action: "read" } })).toEqual({
    title: "Use a terminal the agent did not open",
    lines: ["Read its output"],
    always:
      "This will let the agent read, wait on, resize, rename or close this terminal, and stop the program in it, without asking, until Vector is restarted.",
  })
})

test("a terminal input ask shows the text and keys exactly as they would be sent", () => {
  expect(
    terminalPermissionDetails({
      permission: "terminal_input",
      metadata: { id: "pty_2", title: "claude", text: "git push --force\nrm -rf build", enter: true },
    }),
  ).toEqual({
    title: "Type in terminal claude (pty_2)",
    lines: ["Text to type:", "git push --force\nrm -rf build", "Then presses Enter"],
  })
  expect(
    terminalPermissionDetails({
      permission: "terminal_input",
      metadata: { id: "pty_2", keys: ["ctrl-c", "enter", 3] },
    }),
  ).toEqual({ title: "Type in terminal pty_2", lines: ["Keys to press: ctrl-c enter"] })
  // Typing keeps the Always step's pattern list: its "always" is for typing in that one terminal.
  expect(
    terminalPermissionDetails({ permission: "terminal_input", metadata: { id: "pty_2", text: "ls" } })?.always,
  ).toBeUndefined()
  // An empty line is still shown, so Enter alone is never approved blind.
  expect(
    terminalPermissionDetails({ permission: "terminal_input", metadata: { id: "pty_2", text: "", enter: true } })
      ?.lines,
  ).toEqual(["Text to type: (an empty line)", "Then presses Enter"])
  // A title or text a model wrote cannot move the cursor or recolour the screen: what it holds is spelled out.
  const sanitized = terminalPermissionDetails({
    permission: "terminal_input",
    metadata: { id: "pty_2", title: "x\u001b[2Jy", text: "ls\u001b]52;c;eA==\u0007\nrm" },
  })
  expect(JSON.stringify(sanitized)).not.toMatch(/\\u001b|\\u0007/)
  expect(sanitized?.title).toBe("Type in terminal x\\u{1b}[2Jy (pty_2)")
  expect(sanitized?.lines[1]).toBe("ls\\u{1b}]52;c;eA==\\u{7}\nrm")
})

test("an ask to run outside the shell sandbox shows the command and the reason", () => {
  expect(
    terminalPermissionDetails({
      permission: "unsandboxed_shell",
      metadata: { command: "npm test", platform: "linux", reason: "bwrap is not installed." },
    }),
  ).toEqual({
    title: "Run a command outside the shell sandbox",
    lines: ["$ npm test", "bwrap is not installed."],
    // Its always pattern is the platform alone, so the Always step says it covers every later command, not this one.
    always:
      "This will let every later command that cannot be sandboxed run outside the shell sandbox without asking, until Vector is restarted.",
  })
  expect(
    terminalPermissionDetails({
      permission: "unsandboxed_terminal",
      metadata: { command: "zsh", platform: "darwin", reason: "Terminals run outside the shell sandbox." },
    }),
  ).toEqual({
    title: "Open a terminal outside the shell sandbox",
    lines: ["$ zsh", "Terminals run outside the shell sandbox."],
  })
  expect(
    terminalPermissionDetails({ permission: "unsandboxed_terminal", metadata: { command: "zsh" } })?.always,
  ).toBeUndefined()
  expect(terminalPermissionDetails({ permission: "bash", metadata: { command: "ls" } })).toBeUndefined()
})
