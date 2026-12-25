// The SessionTools board's data (U34B): the vector repository's files as its Explorer draws them, the three open files'
// text, what the session changed in them, the running edit the editor follows, a second agent's isolated copy of
// menu.tsx, and the three terminals. It wraps the sidebar scenario; base.ts, header.ts and sidebar.ts stay as they are.
//
// The editor needs answers the base sample leaves out. The mock says `{}` to a request it does not know, and the editor
// maps over what `/file` and `/lsp/symbols` answer: once a file was open, that took the whole session page down, in the
// old design too.

import type { Page, Route } from "@playwright/test"
import { NOW, projects, WARN_ID, type Scenario } from "./base"
import { AI_REVIEW, chatReviews, chatTurn, FEATURE, PULL_REQUESTS } from "./conversation"
import { routeReviews } from "./reviews"
import sidebarScenario from "./sidebar"

type Options = NonNullable<Parameters<typeof sidebarScenario>[0]> & {
  /** The three terminals the board draws, with the dev server's in front. */
  terminals?: boolean
  /** The first terminal's last command failed: the bar under it. Needs `terminals`. */
  failure?: boolean
  /** The agent runs a command in place of the edit; true once it is done. */
  command?: () => boolean
  /** Gets what is typed in a terminal, as the shell would. */
  shell?: (typed: string) => void
}

const directory = projects[0]!.directory
export { AI_REVIEW, PULL_REQUESTS }
export const MENU = "packages/app/src/components/menu.tsx"

/** Every file and folder the Explorer lists, in the board's order. */
const TREE: Record<string, string[]> = {
  "": [".vector/", "packages/", "package.json", "README.md"],
  ".vector": ["config.json"],
  packages: ["app/", "core/", "ui/"],
  "packages/core": ["package.json"],
  "packages/ui": ["package.json"],
  "packages/app": ["src/"],
  "packages/app/src": ["components/", "features/", "i18n/"],
  "packages/app/src/components": ["menu.tsx"],
  "packages/app/src/features": ["background-tasks/", "computer/", "github-agents/", "pull-requests/", "research/"],
  // What the board draws folded: something to see once it is opened.
  "packages/app/src/i18n": ["en.ts"],
  "packages/app/src/features/background-tasks": ["tasks-pane.tsx"],
  "packages/app/src/features/computer": ["computer-card.tsx"],
  "packages/app/src/features/github-agents": ["bindings-list.tsx"],
  "packages/app/src/features/research": ["plan-card.tsx"],
  [FEATURE]: ["ai-review.test.ts", "ai-review.ts", "evidence-state.ts", "pull-request-actions.ts", "pull-requests.tsx"],
}

const REVIEW_LINES = `
// Evidence is current only when it was checked
// against the head commit this review read.
export function evidenceState(finding: Finding, ctx: ReviewContext) {
  const verified = finding.modelEvidence
  if (!verified?.at) return "missing"
  return verified.ok === false
    ? "missing"
    : verified.at < ctx.head.committedAt ? "stale" : "checked"
}

export function evidenceNote(state: EvidenceState) {
  if (state === "checked") return undefined
  return evidenceLabel[state]
}

// Findings keep their order; evidence only adds a note.
export function withEvidence(findings: Finding[], ctx: ReviewContext) {
  return findings.map((finding) => ({
    ...finding,
    evidence: evidenceState(finding, ctx),
  }))
}

export function hasStaleEvidence(findings: Finding[]) {
  return findings.some((finding) => finding.evidence === "stale")
}`

const REQUEST_LINES = `function FindingRow(props: FindingRowProps) {
  return (
    <article class="finding-row">
      <FindingLocation finding={props.finding} />
      <FindingBody finding={props.finding} />
      <Show when={props.finding.evidence !== "checked"}>
        <EvidenceNote state={props.finding.evidence} />
      </Show>
      <FindingActions finding={props.finding} />
    </article>
  )
}`

const MENU_LINES = `import { createSignal, For } from "solid-js"

export function Menu(props: MenuProps) {
  const [active, setActive] = createSignal(0)
  const count = () => props.items.length
  const move = (step: number) =>
    setActive((i) => (i + step + count()) % count())
  return (
    <div role="menu" onKeyDown={(e) => onMenuKey(e, move)}>
      <For each={props.items}>
        {(item, i) => <MenuItem item={item} on={active() === i()} />}
      </For>
    </div>
  )
}`

/** The board shows a file from the middle; the lines above it are plain comments. */
const above = (count: number) => Array.from({ length: count }, (_, index) => `// ${index + 1}`).join("\n")

const FILES: Record<string, string> = {
  [AI_REVIEW]: `${above(139)}\n${REVIEW_LINES}`,
  [PULL_REQUESTS]: `${above(309)}\n${REQUEST_LINES}`,
  [MENU]: MENU_LINES,
}

/** What the session changed: the lines the board marks, as the server's diff gives them. */
const REVIEW_PATCH = `--- a/${AI_REVIEW}
+++ b/${AI_REVIEW}
@@ -143,4 +143,7 @@
 export function evidenceState(finding: Finding, ctx: ReviewContext) {
   const verified = finding.modelEvidence
+  if (!verified?.at) return "missing"
-  if (!verified) return "missing"
+  return verified.ok === false
+    ? "missing"
+    : verified.at < ctx.head.committedAt ? "stale" : "checked"
 }
@@ -156,5 +159,8 @@
     ...finding,
+    evidence: evidenceState(finding, ctx),
   }))
 }
 
+export function hasStaleEvidence(findings: Finding[]) {
+  return findings.some((finding) => finding.evidence === "stale")
+}
`

const CHANGED = [
  { file: AI_REVIEW, additions: 93, deletions: 14, status: "modified", patch: REVIEW_PATCH },
  {
    file: PULL_REQUESTS,
    additions: 41,
    deletions: 6,
    status: "modified",
    patch: `@@ -314,3 +314,6 @@\n       <FindingBody finding={props.finding} />\n+      <Show when={props.finding.evidence !== "checked"}>\n+        <EvidenceNote state={props.finding.evidence} />\n+      </Show>\n       <FindingActions finding={props.finding} />\n     </article>\n`,
  },
  { file: `${FEATURE}/ai-review.test.ts`, additions: 128, deletions: 0, status: "modified", patch: "" },
  { file: `${FEATURE}/evidence-state.ts`, additions: 38, deletions: 0, status: "added", patch: "" },
]

const STARTED = NOW - 24_000
const T0 = NOW - 26 * 60_000
const FOLLOW_USER = "msg_1010_user"
const FOLLOW_REPLY = "msg_1011_assistant"
const part = (messageID: string, id: string, body: Record<string, unknown>) => ({
  id: `prt_${id}`,
  sessionID: WARN_ID,
  messageID,
  ...body,
})
const text = (messageID: string, id: string, value: string) => part(messageID, id, { type: "text", text: value })
const tool = (messageID: string, id: string, name: string, state: Record<string, unknown>) =>
  part(messageID, id, { type: "tool", callID: `call_${id}`, tool: name, state: { title: "", metadata: {}, ...state } })

/** The edit in progress: the editor follows it to line 145. */
export const editing = tool(FOLLOW_REPLY, "c_edit", "edit", {
  status: "running",
  input: {
    filePath: `${directory}/${AI_REVIEW}`,
    oldString: '  if (!verified?.at) return "missing"',
    newString: '  if (!verified?.at || !verified.commit) return "missing"',
  },
  title: "ai-review.ts",
  time: { start: STARTED + 2_000 },
})

export const command = (done: boolean) =>
  tool(FOLLOW_REPLY, "c_command", "bash", {
    status: done ? "completed" : "running",
    input: { command: "bun test evidence", description: "Run the evidence tests" },
    ...(done ? { output: "12 pass", title: "Run the evidence tests", metadata: { output: "12 pass", exit: 0 } } : {}),
    time: { start: STARTED + 2_000, ...(done ? { end: STARTED + 3_000 } : {}) },
  })

function transcript(items: { info: Record<string, unknown>; parts: unknown[] }[], busy: boolean, now: unknown) {
  const [user, reply] = items
  if (!user || !reply) return items
  const turn = chatTurn(items as Parameters<typeof chatTurn>[0], directory, T0)
  if (!busy) return turn
  return [
    ...turn,
    {
      info: { ...user.info, id: FOLLOW_USER, time: { created: STARTED - 500 }, summary: { diffs: [] } },
      parts: [text(FOLLOW_USER, "b_user", "Also treat a finding with no timestamp as missing evidence.")],
    },
    {
      info: { ...reply.info, id: FOLLOW_REPLY, parentID: FOLLOW_USER, time: { created: STARTED } },
      parts: [text(FOLLOW_REPLY, "b_text", "I’ll check for the timestamp in `evidenceState` first."), now],
    },
  ]
}

/** A second agent works on its own copy of menu.tsx; the desktop app's workspace bridge lists it. */
const WORKER = {
  id: "ws_swarm2",
  revision: 1,
  name: "Swarm worker 2",
  taskPrompt: "Recheck keyboard focus across menu reads",
  runtime: "vector",
  sourcePath: directory,
  isolatedPath: "/Users/you/.vector/worktrees/swarm-2",
  status: "editing",
  lastAction: "Editing menu.tsx",
  lastActivityAt: new Date(NOW - 5_000).toISOString(),
  changedFiles: [MENU],
  mergeState: "none",
}

/** What the server's text search finds, as the board's Search tab lists it. */
const HITS = [
  [AI_REVIEW, 143, "export function evidenceState(finding: Finding, ctx: ReviewContext) {"],
  [AI_REVIEW, 160, "    evidence: evidenceState(finding, ctx),"],
  [`${FEATURE}/ai-review.test.ts`, 88, 'describe("evidenceState", () => {'],
  [`${FEATURE}/ai-review.test.ts`, 94, '  expect(evidenceState(finding({ at: 100 }), ctx)).toBe("stale")'],
  [PULL_REQUESTS, 298, "  const evidence = evidenceState(finding, ctx)"],
].map(([path, line, text]) => ({
  path: { text: String(path) },
  lines: { text: `${text}\n` },
  line_number: Number(line),
  absolute_offset: 0,
  submatches: [],
}))

/** A terminal as the engine lists it, with what its shell has printed so far. */
export type SampleTerminal = {
  id: string
  title: string
  owner?: { kind: "agent"; sessionID: string }
  status: "running" | "exited"
  exitCode?: number
  output: string
}

const ESC = "\u001b["
const TERMINALS: SampleTerminal[] = [
  { id: "pty_zsh", title: "zsh", status: "running", output: "" },
  {
    id: "pty_dev",
    title: "dev server",
    owner: { kind: "agent", sessionID: WARN_ID },
    status: "running",
    output: [
      `${ESC}38;2;182;159;247m~/vector${ESC}38;2;149;146;156m  scope-evidence  ${ESC}0m$ pnpm --filter @vector/web dev`,
      "",
      "vector-web ready on :4321",
      `${ESC}38;2;169;167;176m  Local    http://localhost:4321/${ESC}0m`,
      `${ESC}38;2;149;146;156m  Watching for file changes${ESC}0m${ESC}?25l`,
    ].join("\r\n"),
  },
  {
    id: "pty_tests",
    title: "tests",
    owner: { kind: "agent", sessionID: WARN_ID },
    status: "exited",
    exitCode: 0,
    output: [
      `${ESC}38;2;182;159;247m~/vector${ESC}38;2;149;146;156m  scope-evidence  ${ESC}0m$ pnpm --filter @vector/app test ai-review`,
      `${ESC}38;2;169;167;176m PASS  src/features/pull-requests/ai-review.test.ts`,
      " Tests  14 passed (14)",
      `${ESC}38;2;149;146;156m Time   3.2s${ESC}0m`,
    ].join("\r\n"),
  },
]

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const reads = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

export async function terminals(
  page: Page,
  shell?: (typed: string) => void,
  failed?: boolean,
  shown: SampleTerminal[] = TERMINALS,
) {
  const failure = { id: 1, command: "bun run check --filter @vector/app", cwd: directory, exitCode: 3 }
  const listed: Record<string, unknown>[] = shown.map((item, index) => ({
    ...(failed && index === 0 ? { failure } : {}),
    id: item.id,
    title: item.title,
    command: "/bin/zsh",
    args: [],
    cwd: directory,
    status: item.status,
    pid: 1,
    ...(item.owner ? { owner: item.owner } : {}),
    ...(item.exitCode === undefined ? {} : { exitCode: item.exitCode }),
  }))
  await page.route(/\/pty(?:\/[^/?]+(?:\/(?:connect-token|failure))?)?(?:\?|$)/, (route) => {
    if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
    const path = new URL(route.request().url()).pathname
    if (path.endsWith("/connect-token")) return json(route, { ticket: "gate" })
    if (path.endsWith("/failure"))
      return json(route, { ...failure, output: "check failed: 1 type error", truncated: false })
    const id = path.split("/")[2]
    if (route.request().method() === "PUT") delete listed.find((item) => item.id === id)?.failure
    if (!id && route.request().method() === "POST") {
      const made = { ...listed[0]!, id: `pty_new${listed.length}`, title: "Terminal 2" }
      listed.push(made)
      return json(route, made)
    }
    return json(route, id ? listed.find((item) => item.id === id) : listed)
  })
  await page.routeWebSocket(/\/pty\/[^/]+\/connect/, (socket) => {
    const id = new URL(socket.url()).pathname.split("/")[2]
    const terminal = shown.find((item) => item.id === id)
    socket.send(terminal?.output ?? "")
    // As the engine does: a finished terminal replays what it printed and closes.
    if (terminal?.status === "exited") void socket.close({ code: 1000 })
    socket.onMessage((typed) => shell?.(typed.toString()))
  })
}

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario({ ...options, header: true })
  const busy = options.status === "busy"
  // The board's terminal view counts no changed files in its header.
  const changed = options.terminals ? [] : CHANGED
  // What the editor saves is what the server reads back.
  const contents = new Map(Object.entries(FILES))
  const messages = inner.mock.pageMessages
  const now = () => (options.command ? command(options.command()) : editing)
  return {
    ...inner,
    mock: {
      ...inner.mock,
      vcsDiff: changed,
      capabilities: { vectorscopeRuns: true },
      fileList: (path) =>
        (TREE[path.replace(/\/$/, "")] ?? []).map((entry) => {
          const name = entry.replace(/\/$/, "")
          const full = path ? `${path.replace(/\/$/, "")}/${name}` : name
          return {
            name,
            path: full,
            absolute: `${directory}/${full}`,
            type: entry.endsWith("/") ? "directory" : "file",
            ignored: false,
          }
        }),
      fileContent: (path) => ({ type: "text", content: contents.get(path) ?? "" }),
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Parameters<typeof transcript>[0] }
        return id === WARN_ID ? { ...page, items: transcript(page.items, busy, now()) } : page
      },
      events: () => [
        // One list of changed files: with the header sample's six as well, every count changes with each connection.
        ...(inner.mock.events?.() ?? []).filter(
          (event) => (event as { payload?: { type?: string } }).payload?.type !== "session.diff",
        ),
        { directory, payload: { type: "session.diff", properties: { sessionID: WARN_ID, diff: changed } } },
        ...(busy
          ? [
              {
                directory,
                payload: {
                  type: "message.part.updated",
                  properties: { sessionID: WARN_ID, part: now(), time: STARTED },
                },
              },
            ]
          : []),
      ],
      // Nothing runs in the background here: the working line names the edit.
      taskList: () => ({ tasks: [], truncated: false }),
    },
    storage: {
      ...inner.storage,
      ...(options.terminals
        ? {
            // The user's own shell is a stored tab; the agents' come from the server's list.
            "vector.workspace.L1VzZXJzL3lv.7d0pb6.dat:workspace:terminal": JSON.stringify({
              active: "pty_zsh",
              all: [{ id: "pty_zsh", title: "zsh", titleNumber: 1 }],
            }),
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await routeReviews(page, WARN_ID, () => chatReviews(T0))
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) =>
        reads(route) ? json(route, changed) : route.fallback(),
      )
      // No language server runs behind the fake backend: no symbols, no problems, no code actions.
      await page.route(/\/lsp\/(?:symbols|diagnostics|definition|references)(?:\?|$)/, (route) => json(route, []))
      await page.route(/\/file\/write(?:\?|$)/, (route) => {
        if (route.request().method() !== "POST") return route.fallback()
        const saved: { path: string; content: string } = route.request().postDataJSON()
        contents.set(saved.path, saved.content)
        return json(route, true)
      })
      await page.route(/\/find\?/, (route) => {
        const pattern = new URL(route.request().url()).searchParams.get("pattern") ?? ""
        return json(
          route,
          HITS.filter((hit) => new RegExp(pattern, "i").test(hit.lines.text)),
        )
      })
      if (options.terminals) await terminals(page, options.shell, options.failure)
      if (!busy) return
      // The desktop bridge, and only the workspace list the editor polls.
      await page.addInitScript((worker) => {
        Object.assign(window, { api: { parallelWorkspaces: { list: async () => [worker] } } })
      }, WORKER)
    },
  }
}
