// The Plan board's session (U44) on top of the sidebar's data: "Warn on review model evidence" asked in Plan mode, its
// plan of five steps, and as much of the run as each state of the board shows. Everything is what the engine would
// have stored: `plan_write` and `plan_step` parts, edits, and the plan markers on the person's messages. The app works
// the state out itself, so a state here is only where the conversation ends.

import type { Page, Route } from "@playwright/test"
import { Plan } from "@vectordevai/core/session/plan"
import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import baseScenario, { minutes, NOW, projects, WARN_ID, WARN_TITLE, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"
import { withSidebar } from "./sidebar"
import { SIM_ID } from "./simulator"

export type PlanState = "ready" | "drafting" | "running" | "done" | "stopped" | "empty"
export type PlanOptions = ScenarioOptions & {
  state?: PlanState
  /** Comments waiting in the message box, by step id. The board has one, on step 3, while the plan is ready. */
  comments?: Record<string, string>
  /** Another plan in place of the board's. */
  plan?: SessionPlan.Plan
  /** How many steps are finished while the plan is drafted. The board has three. */
  drafted?: number
  /** The engine knows Manual and Full access, as today's does. */
  modes?: boolean
  /** Versions written before it, oldest first. */
  earlier?: SessionPlan.Plan[]
  /** The person's own version, saved over a plan that is ready. */
  edited?: SessionPlan.Plan
}

const root = projects[0]!.directory
const REVIEW = "packages/app/src/features/pull-requests"
const ASK =
  "Warn in the Vectorscope review panel when a finding’s model evidence is missing or older than the diff. Keep the panel layout as it is."
export const PLAN_FILE = ".vector/plans/2026-11-11-review-model-evidence.md"

const file = (path: string, isNew = false) => ({ path, isNew })
const list = (...items: string[]) => items.map((text) => ({ text }))
export const PLAN: SessionPlan.Plan = {
  version: "plan_1",
  title: WARN_TITLE,
  goal: ASK,
  steps: [
    {
      id: "find",
      title: "Find where findings are built",
      description: "Search the app for modelEvidence and read the files that build and show findings.",
      files: [file(`${REVIEW}/ai-review.ts`)],
      substeps: list("Search for modelEvidence in packages/app/src", "Read ai-review.ts and pull-requests.tsx"),
    },
    {
      id: "state",
      title: "Add an evidence state to each finding",
      description: "Each finding records whether its model evidence is checked, missing or stale.",
      files: [file(`${REVIEW}/ai-review.ts`), file("packages/core/src/review/model-evidence.ts")],
      substeps: list("Checked, missing or stale", "Stale when the evidence is older than the head commit"),
    },
    {
      id: "note",
      title: "Show a note on the finding card",
      description: "The review card shows a short note when evidence is missing or stale.",
      files: [file(`${REVIEW}/pull-requests.tsx`)],
      substeps: list("A note for missing and stale evidence", "Keep the panel layout as it is"),
    },
    {
      id: "tests",
      title: "Add tests",
      description: "Cover checked, missing and stale evidence.",
      files: [file("packages/core/src/review/model-evidence.test.ts", true)],
      substeps: [],
    },
    {
      id: "check",
      title: "Typecheck and ask Vectorscope to review",
      description: "Run the app typecheck, then ask Vectorscope to review the change.",
      files: [],
      substeps: [{ text: "pnpm --filter @vector/app typecheck", command: true }],
    },
  ],
}

type Diff = { file: string; additions: number; deletions: number; status: "modified" | "added"; patch: string }
const diff = (path: string, additions: number, deletions: number, status: Diff["status"] = "modified"): Diff => ({
  file: path,
  additions,
  deletions,
  status,
  patch: "",
})
const FIRST = [diff(`${REVIEW}/ai-review.ts`, 84, 12), diff("packages/core/src/review/model-evidence.ts", 38, 6)]
const ALL = [
  diff(`${REVIEW}/ai-review.ts`, 93, 14),
  diff("packages/core/src/review/model-evidence.ts", 38, 6),
  diff(`${REVIEW}/pull-requests.tsx`, 41, 6),
  diff(`${REVIEW}/evidence-state.ts`, 62, 0, "added"),
  diff("packages/core/src/review/model-evidence.test.ts", 71, 4),
  diff("packages/app/src/i18n/en.ts", 13, 2),
]
const CHANGED: Record<PlanState, Diff[]> = {
  ready: [],
  drafting: [],
  running: FIRST,
  stopped: FIRST,
  done: ALL,
  empty: ALL,
}

/** The part that is written while the plan is drafted, and the engine's events for it. */
export const DRAFT_PART = "prt_msg_1001_assistant_004"
export const draftEvent = (draft: SessionPlan.Draft) => ({
  directory: root,
  payload: {
    type: "message.part.delta",
    properties: {
      sessionID: WARN_ID,
      messageID: "msg_1001_assistant",
      partID: DRAFT_PART,
      field: SessionPlan.DRAFT_FIELD,
      delta: JSON.stringify(draft) + "\n",
    },
  },
})

const model = { providerID: "vector-plan", modelID: "vector/codium-auto", variant: "medium" }

type Message = {
  info: Record<string, unknown> & { id: string; role: "user" | "assistant"; time: { created: number } }
  parts: Part[]
}
type Part = { id: string; type: string } & Record<string, unknown>

/** The conversation up to where the state ends. */
export function planMessages(options: PlanOptions = {}): Message[] {
  const state = options.state ?? "ready"
  const plan = options.plan ?? PLAN
  const asked = state === "drafting" ? NOW - 38_000 : NOW - 600_000
  const approved = NOW - 252_000
  const message = (
    id: string,
    info: Record<string, unknown>,
    at: number,
    parts: Record<string, unknown>[],
  ): Message => ({
    info: {
      id,
      sessionID: WARN_ID,
      ...info,
      time: { created: at, ...(info.time as object | undefined) },
    } as unknown as Message["info"],
    parts: parts.map((part, index) => ({
      id: `prt_${id}_${String(index).padStart(3, "0")}`,
      sessionID: WARN_ID,
      messageID: id,
      ...part,
    })) as unknown as Part[],
  })
  const user = (id: string, at: number, text: string, op?: SessionPlan.Op, diffs: Diff[] = []) =>
    message(id, { role: "user", agent: op?.op === "request" ? "plan" : "build", model, summary: { diffs } }, at, [
      { type: "text", text, ...(op ? { metadata: { [SessionPlan.KEY]: op } } : {}) },
    ])
  const assistant = (
    id: string,
    parent: string,
    at: number,
    end: number | undefined,
    parts: Record<string, unknown>[],
    rest = {},
  ) =>
    message(
      id,
      {
        role: "assistant",
        parentID: parent,
        modelID: model.modelID,
        providerID: model.providerID,
        mode: "build",
        agent: "build",
        path: { cwd: root, root },
        cost: 0,
        // 36,000 of the model's 200,000 tokens: the ring reads 18%.
        tokens: { input: 35_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
        ...(end ? { time: { completed: end } } : {}),
        ...rest,
      },
      at,
      parts,
    )
  const text = (value: string) => ({ type: "text", text: value })
  const calls = { count: 0 }
  const tool = (name: string, at: number, input: unknown, rest: Record<string, unknown> = {}, ms = 1000) => ({
    type: "tool",
    callID: `call_${at}_${calls.count++}`,
    tool: name,
    state: {
      status: "completed",
      input,
      output: "",
      title: "",
      metadata: {},
      time: { start: at, end: at + ms },
      ...rest,
    },
  })
  const open = (name: string, at: number, input: unknown) =>
    tool(name, at, input, { status: "running", output: undefined, time: { start: at } })
  const step = (at: number, index: number, status: SessionPlan.StepStatus) => {
    const progress: SessionPlan.Progress = { version: plan.version, step: plan.steps[index]!.id, status }
    return tool("plan_step", at, { step: progress.step, status }, { metadata: { planStep: progress } })
  }
  const edit = (at: number, item: Diff) =>
    tool(
      item.status === "added" ? "write" : "edit",
      at,
      { filePath: `${root}/${item.file}` },
      {
        metadata: { filediff: { ...item, before: "", after: "" } },
      },
    )
  const missing = (at: number) =>
    tool(
      "read",
      at,
      { filePath: `${root}/packages/app/src/vectorscope/findings.ts` },
      {
        status: "error",
        output: undefined,
        error: "File not found: packages/app/src/vectorscope/findings.ts",
      },
    )
  const explored = (at: number) => [
    tool(
      "grep",
      at,
      { pattern: "modelEvidence", path: "packages/app/src" },
      { output: "2 matches", title: "modelEvidence" },
    ),
    tool("read", at + 1000, { filePath: `${root}/${REVIEW}/ai-review.ts` }),
    tool("read", at + 2000, { filePath: `${root}/${REVIEW}/pull-requests.tsx` }),
  ]
  const moved = text("That path moved; findings are built in `ai-review.ts`.")
  const finish = (at: number) => [
    tool(
      "bash",
      at,
      { command: "pnpm --filter @vector/app typecheck" },
      {
        output: "passed",
        title: "pnpm --filter @vector/app typecheck",
        metadata: { command: "pnpm --filter @vector/app typecheck", output: "passed" },
      },
      41_000,
    ),
    text(
      "Findings now carry an evidence state: checked, missing or stale. The review card shows a note for missing and stale evidence. I asked Vectorscope to review the change.",
    ),
    text(
      "Fixed: evidence older than the head commit now reads ‘Evidence may be stale’. Ready for your review: 6 files, +318 −32.",
    ),
  ]

  // The board's empty session worked without a plan: the same change, asked for outside Plan mode.
  if (state === "empty")
    return [
      user("msg_1000_user", asked, ASK, undefined, ALL),
      assistant("msg_1001_assistant", "msg_1000_user", asked + 500, asked + 300_000, [
        text(
          "I’ll find where Vectorscope builds findings, add an evidence check, then show a warning row in the panel.",
        ),
        ...explored(asked + 1000),
        missing(asked + 5000),
        moved,
        ...ALL.map((item, index) => edit(asked + 10_000 + index * 1000, item)),
        ...finish(asked + 100_000),
      ]),
    ]

  const request = user("msg_1000_user", asked, ASK, { op: "request" })
  const intro = [
    text("I’ll look at how findings are built and write a plan before changing anything."),
    ...explored(asked + 2000),
  ]
  const wrote = (value: SessionPlan.Plan, at: number) =>
    tool(
      "plan_write",
      at,
      { title: value.title, goal: value.goal },
      {
        output: "Plan saved. Stop here; the person decides.",
        title: value.title,
        metadata: { plan: value, file: PLAN_FILE },
      },
    )
  if (state === "drafting")
    return [
      request,
      assistant("msg_1001_assistant", "msg_1000_user", asked + 500, undefined, [
        ...intro,
        { ...open("plan_write", asked + 20_000, {}), state: { status: "pending", input: {}, raw: "" } },
      ]),
    ]

  const ready = [
    request,
    assistant("msg_1001_assistant", "msg_1000_user", asked + 500, asked + 60_000, [
      ...intro,
      ...(options.earlier ?? []).map((item, index) => wrote(item, asked + 30_000 + index * 1000)),
      wrote(plan, asked + 55_000),
    ]),
  ]
  if (state === "ready" && options.edited)
    return [
      ...ready,
      user("msg_1002_user", NOW - 300_000, "Edited the plan.", {
        op: "edit",
        base: plan.version,
        plan: options.edited,
      }),
    ]
  if (state === "ready") return ready

  const approve = user(
    "msg_1002_user",
    approved,
    "Approved the plan. Run it in Manual.",
    { op: "approve", version: plan.version, mode: "manual" },
    state === "running" ? [] : CHANGED[state],
  )
  const begun = [
    step(approved + 1000, 0, "running"),
    missing(approved + 5000),
    moved,
    step(approved + 20_000, 0, "done"),
    step(approved + 21_000, 1, "running"),
    ...(state === "done" ? ALL.slice(0, 2) : FIRST).map((item, index) => edit(approved + 40_000 + index * 1000, item)),
    step(approved + 90_000, 1, "done"),
    step(approved + 91_000, 2, "running"),
  ]
  if (state === "done")
    return [
      ...ready,
      approve,
      assistant("msg_1003_assistant", "msg_1002_user", approved + 500, approved + 240_000, [
        ...begun,
        ...ALL.slice(2, 4).map((item, index) => edit(approved + 100_000 + index * 1000, item)),
        step(approved + 120_000, 2, "done"),
        step(approved + 121_000, 3, "running"),
        ...ALL.slice(4).map((item, index) => edit(approved + 130_000 + index * 1000, item)),
        step(approved + 150_000, 3, "done"),
        step(approved + 151_000, 4, "running"),
        ...finish(approved + 160_000),
        step(approved + 235_000, 4, "done"),
      ]),
    ]
  const last = { filePath: `${root}/${REVIEW}/pull-requests.tsx` }
  return [
    ...ready,
    approve,
    state === "running"
      ? assistant("msg_1003_assistant", "msg_1002_user", approved + 500, undefined, [
          ...begun,
          open("edit", approved + 240_000, last),
        ])
      : assistant(
          "msg_1003_assistant",
          "msg_1002_user",
          approved + 500,
          approved + 130_000,
          [
            ...begun,
            tool("edit", approved + 125_000, last, {
              status: "error",
              output: undefined,
              error: "Tool execution aborted",
            }),
          ],
          { error: { name: "MessageAbortedError", data: { message: "The operation was aborted." } } },
        ),
  ]
}

/** What the message box keeps for the session: the comments on steps, as the pane stores them. */
export function planComments(plan: SessionPlan.Plan, comments: Record<string, string>) {
  const items = plan.steps.flatMap((step, index) => {
    const comment = comments[step.id]
    if (!comment) return []
    const path = `Plan · Step ${index + 1}`
    const commentID = `plan-${step.id}`
    return [
      {
        key: `file:plan:c=${commentID}`,
        type: "file",
        path,
        comment,
        commentID,
        plan: { step: step.id, number: index + 1, title: step.title },
      },
    ]
  })
  // The message box is kept under the project's address in the app, not its path.
  const project = base64Encode(root)
  const head = project.slice(0, 12).replace(/[^a-zA-Z0-9._-]/g, "-")
  return {
    [`vector.workspace.${head}.${checksum(project)}.dat:session:${WARN_ID}:prompt`]: JSON.stringify({
      prompt: [{ type: "text", content: "", start: 0, end: 0 }],
      context: { items },
    }),
  }
}

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

export default function scenario(options: PlanOptions = {}): Scenario {
  const state = options.state ?? "ready"
  const plan = options.plan ?? PLAN
  const busy = state === "drafting" || state === "running"
  const settings: PlanOptions = { ...options, status: busy ? "busy" : "idle" }
  const messages = planMessages(options)
  const changed = CHANGED[state]
  // The engine's own summary on the session, for the sidebar and Live.
  const summary = Plan.summary(Plan.fold({ messages, working: busy, root }))
  const inner = withHeader(baseScenario(settings), settings)
  const sessions = inner.mock.sessions.map((row) =>
    row.id === WARN_ID
      ? {
          ...row,
          agent: state === "ready" || state === "drafting" ? "plan" : "build",
          model: { id: model.modelID, providerID: model.providerID, variant: model.variant },
          ...(summary ? { metadata: { plan: summary } } : {}),
          summary: changed.length
            ? {
                additions: changed.reduce((sum, item) => sum + item.additions, 0),
                deletions: changed.reduce((sum, item) => sum + item.deletions, 0),
                files: changed.length,
              }
            : undefined,
          time: { created: minutes(240), updated: minutes(4) },
        }
      : row,
  )
  const pages = inner.mock.pageMessages
  const outer = withSidebar(
    {
      ...inner,
      mock: {
        ...inner.mock,
        sessions,
        ...(options.modes ? { capabilities: { ...inner.mock.capabilities, permissionMode: true } } : {}),
        agents: [...(inner.mock.agents ?? []), { name: "plan", mode: "primary" }],
        vcsDiff: changed,
        fileList: () => [],
        fileContent: (path) => ({ type: "text", content: path === PLAN_FILE ? Plan.markdown(plan) : "" }),
        taskList: () => ({ tasks: [], truncated: false }),
        pageMessages: (id, limit, before) => (id === WARN_ID ? { items: messages } : pages(id, limit, before)),
        events: () => [
          ...(state === "drafting" && options.drafted !== 0
            ? [draftEvent({ title: plan.title, goal: plan.goal, steps: plan.steps.slice(0, options.drafted ?? 3) })]
            : []),
          { directory: root, payload: { type: "session.diff", properties: { sessionID: WARN_ID, diff: changed } } },
        ],
      },
      storage: {
        ...inner.storage,
        ...planComments(
          plan,
          options.comments ?? (state === "ready" ? { note: "Use the words ‘Evidence may be stale’." } : {}),
        ),
      },
    },
    { ...settings, header: true, without: [SIM_ID] },
  )
  return {
    ...outer,
    setup: async (page: Page, baseURL) => {
      await outer.setup?.(page, baseURL)
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) =>
        data(route) ? json(route, changed) : route.fallback(),
      )
    },
  }
}
