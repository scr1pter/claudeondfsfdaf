// The Chat board's own conversation (Chat.dc.html, `tr`): the Warn session as the engine would have recorded it. The
// prompt, a search with two reads and one that failed, two files edited, a typecheck, a Vectorscope review with one
// finding, its fix and a second review with nothing open. While the agent works the turn ends in the running command.

import type { Page } from "@playwright/test"
import { NOW, WARN_ID, minutes, type Scenario } from "./base"
import { routeReviews, type SampleFinding, type SampleReview } from "./reviews"
import sidebarScenario from "./sidebar"

export const FEATURE = "packages/app/src/features/pull-requests"
export const AI_REVIEW = `${FEATURE}/ai-review.ts`
export const PULL_REQUESTS = `${FEATURE}/pull-requests.tsx`

export type Item = { info: Record<string, unknown> & { id: string; role: string }; parts: unknown[] }

/** The parts of a reply, in order: the engine's IDs ascend, and the app sorts by them. */
export function replyParts(messageID: string, directory: string) {
  let index = 0
  const part = (body: Record<string, unknown>) => ({
    id: `prt_${messageID}_${String(++index).padStart(3, "0")}`,
    sessionID: WARN_ID,
    messageID,
    ...body,
  })
  return {
    text: (text: string, start: number) => part({ type: "text", text, time: { start, end: start + 500 } }),
    tool: (tool: string, start: number, ms: number | undefined, state: Record<string, unknown>) =>
      part({
        type: "tool",
        tool,
        callID: `call_${messageID}_${index + 1}`,
        state: {
          status: ms === undefined ? "running" : "completed",
          title: "",
          metadata: {},
          ...(ms === undefined ? {} : { output: "" }),
          time: ms === undefined ? { start } : { start, end: start + ms },
          ...state,
        },
      }),
    edit: (file: string, start: number, additions: number, deletions: number) =>
      part({
        type: "tool",
        tool: "edit",
        callID: `call_${messageID}_${index + 1}`,
        state: {
          status: "completed",
          title: file,
          input: { filePath: `${directory}/${file}`, oldString: "a", newString: "b" },
          output: "Edit applied successfully.",
          metadata: {
            diagnostics: {},
            filediff: {
              file: `${directory}/${file}`,
              additions,
              deletions,
              patch: `--- a/${file}\n+++ b/${file}\n@@ -146,3 +146,3 @@\n   const verified = finding.modelEvidence\n-  return verified ? "checked" : "missing"\n+  return evidenceState(verified, ctx)\n }\n`,
            },
          },
          time: { start, end: start + 500 },
        },
      }),
  }
}

/** The board's first turn, begun at `start`; while `busy` it ends in the running command. */
export function chatTurn(items: Item[], directory: string, start: number, busy = false) {
  const [user, reply] = items
  if (!user || !reply) return items
  const at = (seconds: number) => start + seconds * 1000
  const make = replyParts(reply.info.id, directory)
  const parts = [
    make.text(
      "I’ll find where Vectorscope builds findings, add an evidence check, then show a warning row in the panel.",
      at(1),
    ),
    make.tool("grep", at(2), 300, {
      input: { pattern: "modelEvidence", path: `${directory}/packages/app/src` },
      metadata: { matches: 6, truncated: false },
    }),
    make.tool("read", at(3), 200, { input: { filePath: `${directory}/${AI_REVIEW}` } }),
    make.tool("read", at(4), 200, { input: { filePath: `${directory}/${PULL_REQUESTS}` } }),
    make.tool("read", at(5), 200, {
      status: "error",
      input: { filePath: `${directory}/packages/app/src/vectorscope/findings.ts` },
      error: "File not found: packages/app/src/vectorscope/findings.ts",
    }),
    make.text("That path moved; findings are built in `ai-review.ts`.", at(6)),
    make.edit(AI_REVIEW, at(7), 84, 12),
    make.edit(PULL_REQUESTS, at(8), 41, 6),
    make.tool("bash", at(9), 41_000, {
      input: { command: "pnpm --filter @vector/app typecheck" },
      metadata: { exit: 0, output: "Done in 41s" },
      output: "Done in 41s",
    }),
    make.text(
      "Findings now carry an evidence state: checked, missing or stale. The review card shows a note for missing and stale evidence. I asked Vectorscope to review the change.",
      at(busy ? 30 : 51),
    ),
  ]
  const rest = busy
    ? [
        make.tool("bash", at(60), undefined, {
          input: { command: "pnpm --filter @vector/core test model-evidence" },
        }),
      ]
    : [
        make.edit(AI_REVIEW, at(120), 9, 2),
        make.text(
          "Fixed: evidence older than the head commit now reads ‘Evidence may be stale’. Ready for your review: 6 files, +318 −32.",
          at(121),
        ),
      ]
  return [
    { ...user, info: { ...user.info, time: { created: start }, summary: { diffs: summary } } },
    {
      ...reply,
      info: { ...reply.info, time: { created: start, ...(busy ? {} : { completed: at(122) }) } },
      parts: [...parts, ...rest],
    },
  ]
}

const summary = [
  { file: AI_REVIEW, additions: 93, deletions: 14, status: "modified" },
  { file: PULL_REQUESTS, additions: 41, deletions: 6, status: "modified" },
]

/** The board's finding. It quotes the line it replaces, as a review must for Vector to offer "Apply fix". */
export const STALE: SampleFinding = {
  title: "Stale evidence is labelled as checked",
  body: "When the evidence timestamp is older than the head commit on this branch, the row still says ‘Evidence checked’. Compare it with the head commit time before calling it current.",
  suggestion: '      : verified.at < ctx.head.committedAt ? "stale" : "checked"',
  quotes: [{ path: AI_REVIEW, line: 147, side: "RIGHT", code: '      : "checked"' }],
  outside: true,
}

/** The review of the turn's first change, one minute in, and the one after its fix. */
export const chatReviews = (start: number): SampleReview[] => [
  { id: "ses_scope_1", startedAt: start + 60_000, findings: [STALE] },
  { id: "ses_scope_2", startedAt: start + 130_000 },
]

/** Agent workspaces are the desktop's: "Fix in a new workspace" is there only with them. */
export const agentWorkspaces = (page: Page) =>
  page.addInitScript(() =>
    Reflect.set(window, "api", {
      ...(Reflect.get(window, "api") as object | undefined),
      parallelWorkspaces: { list: async () => [] },
    }),
  )

/** While the agent works: the review it asked for 41 seconds ago, with two agents of which one still reads. */
const RUNNING: SampleReview = { id: "ses_scope_run", startedAt: NOW - 41_000, status: "running" }
const RUNNING_AGENTS = ["ses_scope_run_1", "ses_scope_run_2"]

export default function scenario(options: Parameters<typeof sidebarScenario>[0] = {}): Scenario {
  const inner = sidebarScenario(options)
  const busy = options?.status === "busy"
  // While the agent works the turn began 72 seconds ago (composer.ts); finished, half an hour ago.
  const start = busy ? NOW - 72_000 : minutes(30)
  const messages = inner.mock.pageMessages
  return {
    ...inner,
    mock: {
      ...inner.mock,
      capabilities: { vectorscopeRuns: true },
      sessionStatus: {
        ...(inner.mock.sessionStatus as Record<string, unknown> | undefined),
        ...(busy ? { [RUNNING_AGENTS[0]!]: { type: "busy" } } : {}),
      },
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        return id === WARN_ID ? { ...page, items: chatTurn(page.items, inner.directory, start, busy) } : page
      },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await agentWorkspaces(page)
      await routeReviews(page, WARN_ID, () => (busy ? [RUNNING] : chatReviews(start)), RUNNING_AGENTS)
    },
  }
}
