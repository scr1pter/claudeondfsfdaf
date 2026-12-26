// What the Chat board shows behind its header's three buttons (Chat.dc.html: `FILES`, `finBase`, `term`): its own six
// changed files with their hunks, the three finished tasks, and the terminal an agent opened. conversation.ts has the
// chat itself; this file wraps it. The Changes, Tasks and SessionTools boards have samples of their own.

import type { Page, Route } from "@playwright/test"
import { minutes, projects, WARN_ID, type Scenario } from "./base"
import { patch, type Hunk } from "./changes"
import conversation, { AI_REVIEW, FEATURE, PULL_REQUESTS, type Item } from "./conversation"
import { terminals, type SampleTerminal } from "./session-tools"

const directory = projects[0]!.directory
const PACKAGING_ID = "ses_packaging"
const context = (count: number) => Array.from({ length: count }, (_, index) => ` // line ${index + 1}`)
/** A later hunk a row only counts ("⋯ 2 more hunks"). */
const later = (count: number): Hunk[] =>
  Array.from({ length: count }, (_, index) => ({
    old: 500 + index * 40,
    new: 520 + index * 40,
    lines: [`+// ${index}`],
  }))

const SHOWN = "export function evidenceState(finding: Finding, ctx: ReviewContext)"

const CHANGED = [
  {
    file: AI_REVIEW,
    additions: 93,
    deletions: 14,
    status: "modified",
    patch: patch(AI_REVIEW, [
      {
        old: 144,
        new: 144,
        context: SHOWN,
        lines: [
          "   const verified = finding.modelEvidence",
          '   if (!verified) return "missing"',
          '-  return "checked"',
          "+  return verified.ok === false",
          '+    ? "missing"',
          '+    : verified.at < ctx.head.committedAt ? "stale" : "checked"',
          ...context(3),
        ],
      },
      ...later(3),
    ]),
  },
  {
    file: PULL_REQUESTS,
    additions: 41,
    deletions: 6,
    status: "modified",
    patch: patch(PULL_REQUESTS, [
      {
        old: 312,
        new: 312,
        context: "function FindingRow(props: FindingRowProps)",
        lines: [
          "   <FindingLocation finding={props.finding} />",
          "   <FindingBody finding={props.finding} />",
          '+  <Show when={props.finding.evidence !== "checked"}>',
          "+    <EvidenceNote state={props.finding.evidence} />",
          "+  </Show>",
          "+",
          ...context(4),
        ],
      },
      ...later(2),
    ]),
  },
  {
    file: `${FEATURE}/evidence-state.ts`,
    additions: 62,
    deletions: 0,
    status: "added",
    patch: patch(`${FEATURE}/evidence-state.ts`, [
      {
        old: 0,
        new: 1,
        lines: [
          '+export type EvidenceState = "checked" | "missing" | "stale"',
          "+",
          "+export const evidenceLabel: Record<EvidenceState, string> = {",
          '+  checked: "Evidence checked",',
          '+  missing: "Evidence missing",',
          '+  stale: "Evidence may be stale",',
          "+}",
          ...Array.from({ length: 55 }, (_, index) => `+// line ${index + 8}`),
        ],
      },
    ]),
  },
  {
    file: `${FEATURE}/ai-review.test.ts`,
    additions: 71,
    deletions: 4,
    status: "modified",
    patch: patch(`${FEATURE}/ai-review.test.ts`, [
      {
        old: 88,
        new: 88,
        context: 'describe("evidenceState", () => {',
        lines: [
          '   describe("evidenceState", () => {',
          '-    it("marks findings with evidence as checked", () => {',
          '+    it("marks evidence older than the head commit as stale", () => {',
          "+      const ctx = reviewContext({ headCommittedAt: 200 })",
          '+      expect(evidenceState(finding({ at: 100 }), ctx)).toBe("stale")',
          "+    })",
          "+",
          '+    it("marks a finding without evidence as missing", () => {',
          ...context(4),
        ],
      },
      ...later(4),
    ]),
  },
  {
    file: "packages/core/src/review/model-evidence.ts",
    additions: 38,
    deletions: 6,
    status: "modified",
    patch: patch("packages/core/src/review/model-evidence.ts", [
      {
        old: 12,
        new: 12,
        context: "export interface ModelEvidence {",
        lines: [
          "   export interface ModelEvidence {",
          "     ok: boolean",
          "-    checkedAt?: number",
          "+    at: number",
          "+    model: string",
          "+    source: string",
          ...context(3),
        ],
      },
      ...later(2),
    ]),
  },
  {
    file: "packages/app/src/i18n/en.ts",
    additions: 13,
    deletions: 2,
    status: "modified",
    patch: patch("packages/app/src/i18n/en.ts", [
      {
        old: 402,
        new: 402,
        lines: [
          '     "review.finding.dismiss": "Dismiss",',
          '+    "review.evidence.missing": "Evidence missing",',
          '+    "review.evidence.stale": "Evidence may be stale",',
          ...context(5),
        ],
      },
      ...later(1),
    ]),
  },
]

/** What the last turn edited. */
const TURN = [
  {
    file: AI_REVIEW,
    additions: 9,
    deletions: 2,
    status: "modified",
    patch: patch(AI_REVIEW, [
      {
        old: 146,
        new: 146,
        context: SHOWN,
        lines: [
          "   return verified.ok === false",
          '     ? "missing"',
          '-    : "checked"',
          '+    : verified.at < ctx.head.committedAt ? "stale" : "checked"',
        ],
      },
      ...later(1),
    ]),
  },
]

const finished = (id: string, agent: string, title: string, ago: number, elapsed: number) => ({
  id,
  sessionID: id,
  parentSessionID: WARN_ID,
  source: "subagent",
  agent,
  title,
  status: "completed",
  startedAt: minutes(ago) - elapsed,
  completedAt: minutes(ago),
  elapsedMs: elapsed,
  billing: "codium",
  ownedPaths: [],
  dependsOn: [],
  resultAvailable: true,
  attempt: 1,
  background: false,
  model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
  controls: { inspect: true, message: false, stop: false },
})
const TASKS = [
  finished("ses_scope_fin", "review", "Vectorscope review", 27, 64_000),
  finished("ses_explore_fin", "explore", "Explore model evidence call sites", 28, 130_000),
]
const SHELL = {
  id: "sh_typecheck",
  title: "Typecheck @vector/app",
  command: "pnpm --filter @vector/app typecheck",
  status: "completed",
  startedAt: minutes(29) - 41_000,
  completedAt: minutes(29),
  exitCode: 0,
  outputPath: `${directory}/.vector/out/typecheck.log`,
  outputBytes: 2048,
}

const ESC = "\u001b["
const printed = [
  "$ pnpm --filter @vector/app typecheck",
  `${ESC}38;2;169;167;176m> @vector/app@1.99.114 typecheck ~/vector/packages/app`,
  "> tsc --noEmit -p tsconfig.json",
  `${ESC}38;2;101;199;142mDone in 41s${ESC}0m`,
]
const TERMINALS: SampleTerminal[] = [
  {
    id: "pty_user",
    title: "Terminal 1",
    status: "running",
    output: `${ESC}38;2;182;159;247m~/vector${ESC}38;2;149;146;156m  scope-evidence  ${ESC}0m${printed.join("\r\n")}`,
  },
  {
    id: "pty_typecheck",
    title: "typecheck",
    owner: { kind: "agent", sessionID: WARN_ID },
    status: "exited",
    exitCode: 0,
    output: printed.join("\r\n"),
  },
]

/** The packaging session: its one request, and the error its turn ended with. */
const packaging = [
  {
    info: {
      id: "msg_2000_user",
      sessionID: PACKAGING_ID,
      role: "user",
      time: { created: minutes(125) },
      agent: "build",
      model: { providerID: "vector-plan", modelID: "vector/codium-auto", variant: "medium" },
    },
    parts: [
      {
        id: "prt_packaging_user",
        sessionID: PACKAGING_ID,
        messageID: "msg_2000_user",
        type: "text",
        text: "Give the packaging dry-run a Windows-sized limit.",
      },
    ],
  },
  {
    info: {
      id: "msg_2001_assistant",
      sessionID: PACKAGING_ID,
      role: "assistant",
      time: { created: minutes(124), completed: minutes(120) },
      parentID: "msg_2000_user",
      modelID: "vector/codium-auto",
      providerID: "vector-plan",
      mode: "build",
      agent: "build",
      path: { cwd: directory, root: directory },
      cost: 0,
      tokens: { input: 75_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      error: { name: "UnknownError", data: { message: "Checks failed · 3" } },
    },
    parts: [],
  },
]

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

/**
 * The browser's own speech engine, which heard the board's sentence and says so after Stop. Without the desktop's
 * bridge: with it the app records by itself and reads the words with a model.
 */
const speech = (page: Page) =>
  page.addInitScript((words) => {
    if (!("mediaDevices" in navigator)) return
    Reflect.deleteProperty(window, "api")
    MediaDevices.prototype.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
    Object.assign(window, {
      SpeechRecognition: undefined,
      webkitSpeechRecognition: class {
        onresult?: (event: unknown) => void
        onend?: () => void
        start() {}
        abort() {}
        stop() {
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript: words }], { isFinal: true })] })
            this.onend?.()
          })
        }
      },
    })
  }, "Also check that rebased branches show the stale note.")

/** `speech`: the browser can dictate. The chat then has no agent workspaces, which are the desktop's. */
export default function scenario(options: Parameters<typeof conversation>[0] & { speech?: boolean } = {}): Scenario {
  const inner = conversation(options)
  const messages = inner.mock.pageMessages
  return {
    ...inner,
    storage: {
      ...inner.storage,
      // The person's own shell is a stored tab; the agent's comes from the server's list.
      "vector.workspace.L1VzZXJzL3lv.7d0pb6.dat:workspace:terminal": JSON.stringify({
        active: "pty_user",
        all: [{ id: "pty_user", title: "Terminal 1", titleNumber: 1 }],
      }),
    },
    mock: {
      ...inner.mock,
      capabilities: { ...inner.mock.capabilities, backgroundShells: true, subagentLimits: true },
      vcsDiff: CHANGED,
      fileList: () => [],
      fileContent: (path: string) => ({ type: "text", content: `// ${path}\n` }),
      events: () => [
        ...(inner.mock.events?.() ?? []).filter(
          (event) => (event as { payload?: { type?: string } }).payload?.type !== "session.diff",
        ),
        {
          directory,
          payload: { type: "session.diff", properties: { sessionID: WARN_ID, diff: CHANGED } },
        },
      ],
      taskList: ({ sessionID }) =>
        sessionID === WARN_ID
          ? {
              tasks: TASKS,
              limits: { running: 0, queued: 0, maxRunning: 8, launched: 3, maxPerRequest: 12 },
              shells: [SHELL],
              truncated: false,
            }
          : { tasks: [], shells: [], truncated: false },
      // "Last turn changes" lists what the last message's summary holds.
      pageMessages: (id, limit, before) => {
        if (id === PACKAGING_ID) return { items: packaging }
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== WARN_ID) return page
        return {
          ...page,
          items: page.items.map((item) =>
            item.info.role === "user" ? { ...item, info: { ...item.info, summary: { diffs: TURN } } } : item,
          ),
        }
      },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await terminals(page, undefined, undefined, TERMINALS)
      if (options.speech) await speech(page)
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) =>
        route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
          ? json(route, CHANGED)
          : route.fallback(),
      )
    },
  }
}
