// The agents the Workflows board reviews (surface=review and merge, U26C): two finished ones with their diffs, checks
// and logs, and one coordinated run waiting for review. `window.api` is a stand-in for the desktop kept in this file:
// it notes every call and changes only its own records, so nothing is ever merged, pushed or started.
//
// The board gives each file counts (+96 −12) far above the few lines it draws. Each fake hunk carries the missing ones
// as blank lines after the drawn ones, as many as its own header says.

import { parseReviewDiff } from "../../../src/utils/unified-diff"
import baseScenario, { NOW, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"

type Row = [kind: "ctx" | "chg" | "add", text: string, next?: string]
type File = { path: string; hunk: string; added: number; removed: number; rows: Row[] }

const COMPONENTS = "packages/app/src/components/"
const swarmFiles: File[] = [
  {
    path: `${COMPONENTS}menu.tsx`,
    hunk: "@@ -40,24 +40,108 @@ export function Menu(props: MenuProps) {",
    added: 96,
    removed: 12,
    rows: [
      ["ctx", "export function Menu(props: MenuProps) {"],
      ["ctx", "  const items = () => props.items.filter((i) => !i.hidden)"],
      [
        "chg",
        "  const [active, setActive] = createSignal(0)",
        "  const [active, setActive] = createSignal(firstEnabled(items()))",
      ],
      ["ctx", "  const onKeyDown = (event: KeyboardEvent) => {"],
      [
        "chg",
        '    if (event.key === "ArrowDown") setActive((i) => i + 1)',
        '    if (event.key === "ArrowDown") setActive((i) => nextEnabled(items(), i, 1))',
      ],
      [
        "chg",
        '    if (event.key === "ArrowUp") setActive((i) => i - 1)',
        '    if (event.key === "ArrowUp") setActive((i) => nextEnabled(items(), i, -1))',
      ],
      ["add", '    if (event.key === "Home") setActive(firstEnabled(items()))'],
      ["add", '    if (event.key === "End") setActive(lastEnabled(items()))'],
      ["ctx", "  }"],
    ],
  },
  {
    path: `${COMPONENTS}popover.tsx`,
    hunk: "@@ -18,10 +18,36 @@ export function Popover(props: PopoverProps) {",
    added: 30,
    removed: 4,
    rows: [
      ["ctx", "  let trigger: HTMLButtonElement | undefined"],
      ["chg", "  const close = () => setOpen(false)", "  const close = () => {"],
      ["add", "    setOpen(false)"],
      ["add", "    trigger?.focus()"],
      ["add", "  }"],
      ["ctx", "  createEffect(() => {"],
    ],
  },
  {
    path: `${COMPONENTS}menu.test.ts`,
    hunk: '@@ -84,6 +84,20 @@ describe("Menu", () => {',
    added: 16,
    removed: 2,
    rows: [
      ["ctx", '  test("arrow keys skip disabled items", () => {'],
      [
        "chg",
        '    const menu = renderMenu(["Copy", "Paste"])',
        '    const menu = renderMenu(["Copy", "Paste", "Delete"], { disabled: ["Delete"] })',
      ],
      ["chg", '    menu.press("ArrowDown")', '    menu.press("End")'],
      ["ctx", '    expect(menu.active()).toBe("Paste")'],
      ["ctx", "  })"],
      ["add", '  test("Home moves to the first enabled item", () => {'],
      ["add", '    const menu = renderMenu(["Copy", "Paste"], { disabled: ["Copy"] })'],
      ["add", '    menu.press("Home")'],
      ["add", '    expect(menu.active()).toBe("Paste")'],
      ["add", "  })"],
    ],
  },
]
const recheckFiles: File[] = [
  {
    path: `${COMPONENTS}menu.tsx`,
    hunk: "@@ -88,12 +88,28 @@ function MenuItem(props: MenuItemProps) {",
    added: 22,
    removed: 6,
    rows: [
      ["ctx", "function MenuItem(props: MenuItemProps) {"],
      [
        "chg",
        '  return <button class="menu-item" onClick={props.onSelect}>',
        '  return <button class="menu-item" tabIndex={props.active ? 0 : -1}',
      ],
      ["add", "    onClick={props.onSelect} onFocus={props.onFocus}>"],
      ["ctx", "    {props.label}"],
      ["ctx", "  </button>"],
    ],
  },
  {
    path: "packages/app/src/styles/focus-ring.css",
    hunk: "@@ -9,7 +9,18 @@ .menu-item {",
    added: 14,
    removed: 3,
    rows: [
      ["ctx", ".menu-item {"],
      ["chg", "  outline: none;", "  outline: 2px solid transparent;"],
      ["add", "  outline-offset: 2px;"],
      ["ctx", "}"],
      ["add", ".menu-item:focus-visible {"],
      ["add", "  outline-color: var(--focus-ring);"],
      ["add", "}"],
    ],
  },
]

/** Runs of changed lines, each as Git writes them: what goes first, then what comes. */
function body(rows: Row[]) {
  const runs = rows.reduce<Row[][]>((all, row) => {
    const last = all.at(-1)
    if (last && (last[0]![0] === "ctx") === (row[0] === "ctx")) last.push(row)
    else all.push([row])
    return all
  }, [])
  return runs.flatMap((run) =>
    run[0]![0] === "ctx"
      ? run.map((row) => ` ${row[1]}`)
      : [
          ...run.filter((row) => row[0] === "chg").map((row) => `-${row[1]}`),
          ...run.map((row) => `+${row[0] === "chg" ? row[2] : row[1]}`),
        ],
  )
}

export const fileDiff = (file: File) => {
  const lines = body(file.rows)
  const before = Number(/^@@ -\d+,(\d+)/.exec(file.hunk)![1])
  const missing = (sign: string, total: number) =>
    Array.from({ length: total - lines.filter((line) => line.startsWith(sign)).length }, () => sign)
  return [
    `diff --git a/${file.path} b/${file.path}`,
    `--- a/${file.path}`,
    `+++ b/${file.path}`,
    file.hunk,
    ...lines,
    ...missing("-", file.removed),
    ...missing("+", file.added),
    ...missing(" ", before - file.removed),
  ].join("\n")
}
/** Trimmed, as the desktop keeps it. */
const gitDiff = (files: File[]) => files.map(fileDiff).join("\n").trim()

const checks = ["Typecheck", "Test", "Lint"].map((label) => ({
  id: label.toLowerCase(),
  label,
  command: "pnpm",
  args: [label.toLowerCase()],
  reason: "",
  status: "passed",
  durationMs: 1000,
  output: "",
}))

export const SWARM_AGENT = "agent-swarm-2"
export const RECHECK_AGENT = "agent-recheck"
export const RUN = "run-menu"

const agent = (input: Record<string, unknown> & { files: File[]; seconds: number; ago: number }) => {
  const { files, seconds, ago, ...rest } = input
  return {
    revision: 1,
    taskPrompt: "",
    runtime: "vector",
    provider: "vector-plan",
    model: "vector/codium-auto",
    sourcePath: projects[0]!.directory,
    parentSessionId: WARN_ID,
    isolatedPath: `${projects[0]!.directory}-${input.id}`,
    isolation: "git-worktree",
    status: "needs review",
    progress: 100,
    lastAction: "Ready for review",
    createdAt: new Date(NOW - ago * 1000 - seconds * 1000).toISOString(),
    lastActivityAt: new Date(NOW - ago * 1000).toISOString(),
    changedFilesCount: files.length,
    estimatedCost: "",
    mergeState: "none",
    terminalOutput: [],
    browserResults: [],
    changedFiles: files.map((file) => file.path),
    diff: gitDiff(files),
    validationPassed: true,
    validationReport: { startedAt: "", completedAt: "", passed: true, hadChecks: true, checks, failureSummary: "" },
    ...rest,
  }
}

const agents = [
  agent({
    id: SWARM_AGENT,
    name: "Swarm worker 2",
    files: swarmFiles,
    seconds: 842,
    ago: 60,
    swarmRole: "worker",
    gitBranch: "vector-parallel/swarm-worker-2-4b1e9c07",
    riskLevel: "medium",
    previewUrl: "http://localhost:5174/",
    finalSummary:
      "Arrow keys in menu.tsx now skip disabled items, Home and End jump to the first and last enabled item, and closing a popover returns focus to its trigger. Added a test for Home. Guardrails: 3 deterministic checks passed.",
    logs: [
      "Agent completed with 3 changed files. 3 deterministic checks passed.",
      "Guardrails: 3 deterministic checks passed.",
      "Published a preview: http://localhost:5174/",
      "Engine status changed to busy.",
    ],
  }),
  agent({
    id: RECHECK_AGENT,
    name: "Recheck keyboard focus across menu reads",
    files: recheckFiles,
    seconds: 518,
    ago: 120,
    gitBranch: "vector-parallel/recheck-keyboard-focus-across-menu-reads-9d2f61a3",
    riskLevel: "low",
    finalSummary:
      "Menu items now take focus in order, and every item shows a visible focus ring when reached by keyboard. Guardrails: 3 deterministic checks passed.",
    logs: [
      "Agent completed with 2 changed files. 3 deterministic checks passed.",
      "Guardrails: 3 deterministic checks passed.",
      "Engine status changed to busy.",
    ],
  }),
]

const run = {
  id: RUN,
  name: "Menu keyboard pass",
  objective: "Make every menu reachable and usable with the keyboard alone.",
  sourcePath: projects[0]!.directory,
  parentSessionId: WARN_ID,
  strategy: "balanced",
  maxAgents: 4,
  maxConcurrency: 2,
  modelPool: [],
  plannerProvider: "vector-plan",
  plannerModel: "vector/codium-auto",
  status: "needs review",
  currentStep: "Ready to merge",
  progress: 100,
  planSummary: "",
  tasks: [],
  createdAt: new Date(NOW - 900_000).toISOString(),
  updatedAt: new Date(NOW - 60_000).toISOString(),
  changedFiles: swarmFiles.map((file) => file.path),
  diff: gitDiff(swarmFiles),
  riskLevel: "medium",
  summary: "",
  logs: [],
}

export type WorkflowReviewOptions = ScenarioOptions & {
  /** Changes to the first agent's record. */
  agent?: Record<string, unknown>
  /** Changes to the second agent's record. */
  second?: Record<string, unknown>
  /** The main working tree's own diff. */
  main?: string
  /**
   * Opens the selective review once the app has its records. The new coordinated runs drawer (U26A) is what opens it
   * for a person; until then the dev server's own module does.
   */
  open?: { workspace?: string; run?: string }
}

/** What a test can read and set in the page: `window.reviewDesk`. */
export type ReviewDesk = {
  calls: string[]
  /** What the last merge, part merge and pull request were held to. */
  expected: Record<string, unknown>
  agents: Record<string, unknown>[]
  /** What the list still answers when a folder changed and it has not noticed. */
  listed?: Record<string, unknown>[]
  runs: Record<string, unknown>[]
  main: string
  /** The next call of this name fails with these words. */
  fail: Record<string, string>
  /** The next merge of this name comes back blocked, as the desktop answers a conflict: a record with its reason. */
  block: Record<string, string>
  /** A call of this name waits until `release(name)`. */
  hold: Record<string, boolean>
  release(name: string): void
}

function installDesk(input: {
  agents: Record<string, unknown>[]
  runs: Record<string, unknown>[]
  main: string
  /** Each changed file's hunk, by the first agent's diff. */
  hunks: Record<string, string>
}) {
  const waiting: Record<string, (() => void)[]> = {}
  const desk: ReviewDesk = {
    calls: [],
    expected: {},
    agents: input.agents,
    runs: input.runs,
    main: input.main,
    fail: {},
    block: {},
    hold: {},
    release: (name) => {
      desk.hold[name] = false
      waiting[name]?.splice(0).forEach((go) => go())
    },
  }
  const copy = <T>(value: T): T => structuredClone(value)
  const enter = async (name: string, ...rest: unknown[]) => {
    if (name !== "refresh")
      desk.calls.push([name, ...rest.map((item) => (typeof item === "string" ? item : JSON.stringify(item)))].join(" "))
    if (desk.hold[name]) await new Promise<void>((resolve) => (waiting[name] ??= []).push(resolve))
    const words = desk.fail[name]
    delete desk.fail[name]
    if (words) throw new Error(words)
  }
  // The app tells records apart by their revision, as the desktop writes them.
  const change = (list: Record<string, unknown>[], id: string, patch: Record<string, unknown>) => {
    const item = list.find((entry) => entry.id === id)!
    return copy(Object.assign(item, patch, { revision: Number(item.revision) + 1 }))
  }
  // As the desktop does: what was approved leaves the diff. Every fake file has one hunk.
  const without = (from: Record<string, unknown>, selection: { hunkIds: string[]; files: string[] }) => {
    // `git status` puts a name with a space in quotes; the merge looks it up without them.
    const stays = (listed: string, path = listed.replace(/^"(.*)"$/, "$1")) =>
      !selection.files.includes(path) && !selection.hunkIds.includes(input.hunks[path] ?? "")
    return {
      changedFiles: (from.changedFiles as string[]).filter((path) => stays(path)),
      diff: String(from.diff)
        .split(/\n(?=diff --(?:git|vector) )/)
        .filter((block) => stays(block.match(/^diff --(?:git|vector) a\/(\S+)/)?.[1] ?? ""))
        .join("\n"),
    }
  }
  const now = () => new Date(Date.now()).toISOString()
  const files = (count: number) => `${count} changed file${count === 1 ? "" : "s"}`
  /** One read and removed. */
  const blocked = (name: string) => {
    const words = desk.block[name]
    delete desk.block[name]
    return words
  }
  const find = (id: string) => {
    const found = desk.agents.find((item) => item.id === id)
    if (!found) throw new Error("Parallel workspace was not found.")
    return found
  }
  const target = (id: string) => (find(id).swarmRole === "worker" ? "swarm staging" : "the repository")
  const paths = (id: string) => find(id).changedFiles as string[]
  const log = (id: string, line: string) => [line, ...(find(id).logs as string[])]
  // A closed workspace keeps its count and its summary, and loses its diff.
  const closed = { progress: 100, diff: "", changedFiles: [] }
  // Each answer has the fields the desktop's own function sets (parallel-workspaces.ts, swarm-orchestrator.ts).
  const parallelWorkspaces = {
    list: async () => copy(desk.listed ?? desk.agents),
    refresh: async (id: string) => {
      await enter("refresh")
      return copy(find(id))
    },
    stop: async (id: string) => {
      await enter("stop", id)
      return change(desk.agents, id, {
        status: "stopped",
        lastAction: "Workspace stopped",
        lastActivityAt: now(),
        logs: log(id, `Stopped at ${now()}.`),
      })
    },
    followUp: async (id: string, text: string) => {
      await enter("followUp", id, text)
      const turns = (find(id).turns as unknown[] | undefined) ?? []
      return change(desk.agents, id, {
        status: "queued",
        progress: 0,
        error: undefined,
        lastAction: "Sending your message to the agent",
        lastActivityAt: now(),
        turns: [...turns, { id: `turn-${turns.length}`, role: "user", text, at: now(), state: "done" }],
        logs: log(id, `Follow-up message sent at ${now()}.`),
      })
    },
    mainDiff: async () => {
      await enter("mainDiff")
      return desk.main
    },
    merge: async (id: string, _force?: boolean, _commit?: unknown, expected?: unknown) => {
      desk.expected.merge = expected
      await enter("merge", id)
      const words = blocked("merge")
      if (words)
        return change(desk.agents, id, {
          status: "failed",
          lastAction: "Merge blocked",
          lastActivityAt: now(),
          mergeFailure: "conflict",
          error: words,
          logs: log(id, `Merge blocked: ${words}`),
        })
      return change(desk.agents, id, {
        ...closed,
        status: "merged",
        mergeState: "merged",
        error: undefined,
        lastAction: `Merged into ${target(id)}`,
        finalSummary: `Merged ${files(paths(id).length)} into ${target(id)}.`,
        logs: log(id, `Merged at ${now()}. Worktree cleaned up.`),
      })
    },
    mergeSelection: async (
      id: string,
      selection: { hunkIds: string[]; files: string[] },
      _force?: boolean,
      expected?: unknown,
    ) => {
      desk.expected.mergeSelection = expected
      await enter("mergeSelection", id, selection)
      const words = blocked("mergeSelection")
      if (words)
        return change(desk.agents, id, {
          status: "needs review",
          lastAction: "Selective merge blocked",
          lastActivityAt: now(),
          error: words,
          logs: log(id, `Selective merge blocked: ${words}`),
        })
      const left = without(find(id), selection)
      const complete = !left.changedFiles.length
      return change(desk.agents, id, {
        ...left,
        ...(complete ? closed : {}),
        changedFilesCount: left.changedFiles.length,
        status: complete ? "merged" : "needs review",
        mergeState: complete ? "merged" : "none",
        error: undefined,
        lastAction: complete ? "All approved changes merged" : "Approved changes merged; review remains",
        finalSummary: complete
          ? `All approved changes were merged into ${target(id)}.`
          : `${files(left.changedFiles.length)} remain${left.changedFiles.length === 1 ? "s" : ""} in isolated review.`,
      })
    },
    pullRequest: async (id: string, expected?: unknown) => {
      desk.expected.pullRequest = expected
      await enter("pullRequest", id)
      return change(desk.agents, id, {
        pullRequestUrl: "https://example.com/pull/2191",
        lastAction: "Pull request ready for review",
        logs: log(id, "Opened pull request: https://example.com/pull/2191"),
      })
    },
    discard: async (id: string) => {
      await enter("discard", id)
      return change(desk.agents, id, {
        ...closed,
        status: "discarded",
        mergeState: "discarded",
        lastAction: "Discarded isolated workspace",
        logs: log(id, `Discarded at ${now()}.`),
      })
    },
    remove: async (id: string) => {
      await enter("remove", id)
      desk.agents = desk.agents.filter((item) => item.id !== id)
      return copy(desk.agents)
    },
  }
  const swarmOrchestrator = {
    list: async () => copy(desk.runs),
    mergeSelection: async (
      id: string,
      selection: { hunkIds: string[]; files: string[] },
      _force?: boolean,
      expected?: unknown,
    ) => {
      desk.expected["run.mergeSelection"] = expected
      await enter("run.mergeSelection", id, selection)
      const words = blocked("run.mergeSelection")
      const current = desk.runs.find((item) => item.id === id)!
      const left = words ? { diff: current.diff, changedFiles: current.changedFiles } : without(current, selection)
      const complete = !(left.changedFiles as string[]).length
      return change(desk.runs, id, {
        ...left,
        status: complete ? "merged" : "needs review",
        currentStep: complete ? "All approved changes merged" : "Approved changes merged; review remains",
        error: words,
      })
    },
  }
  Object.defineProperty(window, "api", { configurable: true, value: { parallelWorkspaces, swarmOrchestrator } })
  Object.defineProperty(window, "reviewDesk", { configurable: true, value: desk })
}

function openWhenReady(open: { workspace?: string; run?: string }) {
  // The dev server adds a time to the address of an edited module, and its bare address would load a second copy, with
  // a list of overlays the app never reads. So the address is the one the app's own module imports. (The page's list of
  // requests has it too, but is empty under the gate's fixed clock.)
  // The packed app has no such address: there e2e/vite.config.ts hands the two modules over.
  const load = async (name: string) => {
    const packed = (window as unknown as { __signatureModules?: Record<string, unknown> }).__signatureModules
    if (packed) return packed[name]
    const source = await fetch("/src/signature/frame/frame-context.ts").then((response) => response.text())
    return import(new RegExp(`from "([^"]*/${name}\\.tsx[^"]*)"`).exec(source)![1]!)
  }
  const ready = async () => {
    if (!document.querySelector("[data-vxs-sidebar]") || document.querySelector("#vector-launch")) return false
    const bridge = (await load("shell-bridge")).useShellBridge()
    if (!(open.run ? bridge.swarmRuns() : bridge.parallelRecords()).length) return false
    const overlays = await load("overlays")
    overlays.openSignatureOverlay("selective-review", open)
    return true
  }
  // The bridge refuses until the app has set it up: that is one more "not yet".
  const look = async () => {
    if (!(await ready().catch(() => false))) setTimeout(look, 50)
  }
  // The top page only: Vector's own frames load no app.
  if (window === window.top) setTimeout(look, 50)
}

export default function scenario(options: WorkflowReviewOptions = {}): Scenario {
  const base = baseScenario(options)
  return {
    ...base,
    setup: async (page, baseURL) => {
      await base.setup?.(page, baseURL)
      await page.addInitScript(installDesk, {
        agents: [
          { ...agents[0], ...options.agent },
          { ...agents[1], ...options.second },
        ],
        runs: [run],
        main: options.main ?? "",
        hunks: Object.fromEntries(parseReviewDiff(gitDiff(swarmFiles)).map((file) => [file.path, file.hunks[0]!.id])),
      })
      if (options.open) await page.addInitScript(openWhenReady, options.open)
    },
  }
}
