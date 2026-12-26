// The Vectorscope boards' data (U27): the open pull requests, the uncommitted files, the checks, the automatic reviews
// and the recent runs, over the sidebar's sample. Everything is a fake in the page or in the mock server: no review
// runs, and GitHub and the models are never reached.

import type { Page, Route } from "@playwright/test"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { checksum } from "@vectordevai/core/util/encode"
import type { VectorscopeRun } from "../../../src/signature/screens/vectorscope/runs"
import baseScenario, { minutes, projects, type Scenario, type ScenarioOptions } from "./base"
import { withSidebar } from "./sidebar"
import { SIM_ID } from "./simulator"
import { CONTENT, HEAD, PULL_DETAIL, PULL_DIFF, REVIEWED } from "./vectorscope-review"

export type VectorscopeOptions = ScenarioOptions & {
  /** Uncommitted files: the board's three, or 64 for a review that asks before it starts. */
  files?: 3 | 64 | 0
  /** Signed in to GitHub. Default true. */
  signedIn?: boolean
  /** Reading the pull requests fails with this, as the desktop app says it. */
  listFails?: string
  /** Vector Local is on, and refuses Vector Codium. */
  local?: boolean
  /** The repository asks for model evidence ("modelEvidence": "warn"). */
  evidence?: boolean
  /** The review never gets its diff, so it stays at its first step. */
  hang?: boolean
  /** Leave out the recent runs. */
  noRuns?: boolean
  /** The reviewer's answer to each review, in order; the last one repeats. The double-check confirms every finding. */
  reports?: Report[]
  /** Each reviewer waits for this before it answers. */
  until?: () => Promise<void>
  /** Pull request #2184 and its two runs as Vectorscope-Review shows them (vectorscope-review.ts). */
  review?: boolean
  /** The double-check never answers, so a review stays at it. */
  holdCheck?: boolean
}

export type Report = {
  summary: string
  /** `path`: another file than the first uncommitted one. */
  findings: { title: string; severity: "blocking" | "concern" | "nit"; line: number; path?: string; body?: string }[]
}

const open = projects[0]!
const MODEL = "vector-plan/vector/codium-auto"

const FILES = [
  { file: "packages/engine/src/cli/cmd/review.format.ts", additions: 52, deletions: 6, status: "modified" },
  { file: "packages/engine/test/cli/review.format.test.ts", additions: 24, deletions: 2, status: "modified" },
  { file: "docs/vector/review.md", additions: 8, deletions: 4, status: "modified" },
]
const more = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    file: `packages/engine/src/session/part-${index + 1}.ts`,
    additions: 2,
    deletions: 1,
    status: "modified",
  }))

const pull = (row: {
  number: number
  title: string
  ago: number
  add: number
  del: number
  files: number
  decision: string
  branch: string
  draft?: boolean
}) => ({
  number: row.number,
  title: row.title,
  author: "you",
  state: "OPEN",
  isDraft: row.draft ?? false,
  baseRefName: "main",
  headRefName: row.branch,
  additions: row.add,
  deletions: row.del,
  changedFiles: row.files,
  url: `https://github.com/you/vector/pull/${row.number}`,
  updatedAt: new Date(minutes(row.ago)).toISOString(),
  reviewDecision: row.decision,
})

export const PULLS = [
  pull({
    number: 2184,
    title: "Warn on review model evidence",
    ago: 5,
    add: 372,
    del: 36,
    files: 8,
    decision: "REVIEW_REQUIRED",
    branch: "scope-evidence",
  }),
  pull({
    number: 2179,
    title: "Recheck keyboard focus across menu reads",
    ago: 60 * 24,
    add: 142,
    del: 18,
    files: 5,
    decision: "APPROVED",
    branch: "focus-recheck",
  }),
  pull({
    number: 2171,
    title: "Shorten Windows installer progress copy",
    ago: 60 * 48,
    add: 12,
    del: 9,
    files: 2,
    decision: "REVIEW_REQUIRED",
    branch: "installer-copy",
    draft: true,
  }),
]

const run = (id: number, name: string, conclusion: string) => ({
  id,
  workflow: "CI",
  title: name,
  branch: "scope-evidence",
  status: "completed",
  conclusion,
  url: `https://github.com/you/vector/actions/runs/${id}`,
  createdAt: new Date(minutes(30)).toISOString(),
})

const codium = { to: "codium" as const }
/** Minutes from the shots' clock (10:00 UTC) back to the day before at `hours`:`mins`. */
const yesterday = (hours: number, mins: number) => 10 * 60 + (24 - hours) * 60 - mins

/** The board's six runs. The three that this app cannot record yet (a terminal's, an automation's, a message's). */
export const RUNS: VectorscopeRun[] = [
  {
    id: "run-1",
    at: minutes(4),
    verdict: "blocking",
    pr: { number: 2184, head: "a1c4e02" },
    model: "Codium Auto",
    sends: [codium],
    cost: "Codium",
    durationMs: 124_000,
    counts: { blocking: 1, concern: 1, nit: 2 },
    delta: { fixed: 1, open: 1, added: 3 },
  },
  {
    id: "run-2",
    at: minutes(52),
    verdict: "clean",
    changes: { files: 3 },
    model: "coder-large",
    sends: [{ to: "your-network", server: "gpu-box" }],
    cost: "no charge (local model)",
    durationMs: 220_000,
    counts: { blocking: 0, concern: 0, nit: 0 },
    origin: { code: "vector review --uncommitted", text: ", in the terminal" },
  },
  {
    id: "run-3",
    at: minutes(122),
    verdict: "findings",
    pr: { number: 2184, head: "9f8e7d6" },
    model: "Codium Auto",
    sends: [codium],
    cost: "Codium",
    durationMs: 112_000,
    counts: { blocking: 0, concern: 1, nit: 1 },
  },
  {
    id: "run-4",
    at: minutes(15 * 60),
    verdict: "not-reviewed",
    title: "Branch scope-evidence vs main",
    model: "Codium Auto",
    sends: [],
    origin: { text: "Automation “Nightly branch review”" },
    note: "Vector Local was on, so cloud models were refused",
  },
  {
    id: "run-5",
    at: minutes(yesterday(14, 12)),
    verdict: "clean",
    pr: { number: 2179, head: "51d0b7a" },
    model: "Codium Auto",
    sends: [codium],
    cost: "Codium",
    durationMs: 70_000,
    counts: { blocking: 0, concern: 0, nit: 0 },
  },
  {
    id: "run-6",
    at: minutes(yesterday(11, 20)),
    verdict: "incomplete",
    changes: { files: 2 },
    model: "coder-small",
    sends: [{ to: "this-computer" }],
    cost: "no charge (local model)",
    durationMs: 600_000,
    counts: { blocking: 0, concern: 0, nit: 1 },
    origin: { code: "/vectorscope", text: " in “Recheck keyboard focus across menu reads”" },
    note: "Stopped at the 10-minute time limit; 1 file not reviewed",
  },
]

/** Where the app keeps a repository's runs (utils/persist.ts, workspaceStorage). */
export const RUNS_KEY = `vector.workspace.${open.directory.slice(0, 12).replace(/[^a-zA-Z0-9._-]/g, "-")}.${checksum(open.directory)}.dat:workspace:vectorscope.runs`

/** The GitHub entry of Vector Local's own registry, as `GET /local` answers it. */
const github = LocalSources.get("github")!
const GITHUB_SOURCE = {
  id: github.id,
  purpose: github.purpose,
  hosts: [...github.hosts],
  sends: github.sends,
  why: github.why,
  local: github.local,
  where: [...github.where],
  note: github.note,
}

const LOCAL_STATUS = {
  policy: {
    enabled: true,
    web: "ask",
    lock: false,
    endpoints: [],
    web_domains: { allow: [], deny: [] },
    allow: [],
    user_may: [],
    locked_keys: [],
    endpoint_domains: [],
    warnings: [],
  },
  locked: [],
  log: { directory: "/Users/you/.vector/network", retain_days: 30 },
  agent: true,
  sources: [GITHUB_SOURCE],
}

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

/** The file's changes. `turn` counts the reviews: each one after the first finds a line more in the first file. */
const patch = (file: string, turn = 1) =>
  [
    `diff --git a/${file} b/${file}`,
    "index 1111111..2222222 100644",
    `--- a/${file}`,
    `+++ b/${file}`,
    turn > 1 ? "@@ -1,2 +1,4 @@" : "@@ -1,2 +1,3 @@",
    "-const kept = 1",
    "+const kept = 2",
    "+const added = 3",
    ...(turn > 1 ? [`+const later = ${turn}`] : []),
    " export { kept }",
    "",
  ].join("\n")

/** The engine's side of a review: helper sessions that answer with a fixed report, in place of a model. */
async function answerReviews(page: Page, options: VectorscopeOptions) {
  const reports = options.reports
  if (!reports) return
  const messages = new Map<string, unknown[]>()
  const asked: { sessions: number; reports: number } = { sessions: 0, reports: 0 }
  // A stopped reviewer answers at once, without a report, and is then asked for what it has.
  const stops = new Map<string, () => void>()
  const message = (structured: unknown) => ({
    info: {
      role: "assistant",
      providerID: "vector-plan",
      modelID: "vector/codium-auto",
      cost: 0,
      tokens: { input: 1000, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      structured,
    },
    parts: [],
  })
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    return json(route, { id: `ses_review_${++asked.sessions}` })
  })
  await page.route(/\/session\/ses_review_\d+(?:\/\w+)?(?:\?|$)/, async (route) => {
    const [, id, action] = /\/session\/(ses_review_\d+)(?:\/(\w+))?/.exec(new URL(route.request().url()).pathname)!
    if (action === "abort") stops.get(id!)?.()
    if (action !== "message") return json(route, true)
    if (route.request().method() === "GET") return json(route, messages.get(id!) ?? [])
    const text: string = route.request().postDataJSON().parts[0].text
    const candidates = [...text.matchAll(/<untrusted_candidate id="([^"]+)"/g)].map((match) => match[1])
    if (!candidates.length && options.until && !stops.has(id!)) {
      const stopped = new Promise<"stopped">((resolve) => stops.set(id!, () => resolve("stopped")))
      if ((await Promise.race([options.until(), stopped])) === "stopped") return json(route, message(undefined))
    }
    // Never answered: the review stays at the double-check.
    if (candidates.length && options.holdCheck) return
    const report = candidates.length ? undefined : reports[Math.min(asked.reports++, reports.length - 1)]!
    const answer = message(
      report
        ? {
            summary: report.summary,
            risk: "low",
            files: FILES.map((file) => ({ path: file.file, note: "Read." })),
            findings: report.findings.map((finding) => ({
              path: FILES[0]!.file,
              body: `${finding.title}, in this change.`,
              ...finding,
              category: "bug",
              confidence: 0.95,
            })),
          }
        : { results: candidates.map((id) => ({ id, verdict: "confirmed", reason: "Checked." })) },
    )
    messages.set(id!, [...(messages.get(id!) ?? []), answer])
    // The app may have stopped waiting, or closed, by now.
    return json(route, answer).catch(() => undefined)
  })
}

export function withVectorscope(inner: Scenario, options: VectorscopeOptions = {}): Scenario {
  const files = options.files === 64 ? [...FILES, ...more(61)] : options.files === 0 ? [] : FILES
  const catalog = inner.mock.provider as { all: { id: string }[]; connected: string[] }
  const config = { agent: { review: { model: MODEL } } }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      ...(options.local
        ? {
            provider: {
              ...catalog,
              connected: [],
              unavailable: catalog.connected.map((id) => ({
                id,
                reason: "off-in-local",
                message: "Off in Vector Local. It sends prompts to vectordev.ai.",
              })),
            },
          }
        : {}),
      globalConfig: config,
      directoryConfig: config,
      vcsStatus: files,
      fileContent: (path) => ({
        type: "text",
        content: path.endsWith("RULES.md")
          ? "# Rules\n\n- Say what a warning means.\n- Keep the panel layout.\n- Test each reviewer's report.\n"
          : options.evidence && path.endsWith("review.json")
            ? JSON.stringify({ modelEvidence: "warn" })
            : options.review
              ? (Object.entries(CONTENT).find(([file]) => path.endsWith(file))?.[1] ?? "")
              : "",
      }),
    },
    storage: {
      ...inner.storage,
      ...(options.noRuns
        ? {}
        : {
            [RUNS_KEY]: JSON.stringify({
              list: options.review ? RUNS.map((run) => ({ ...run, ...REVIEWED[run.id] })) : RUNS,
            }),
          }),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/vcs(?:\?|$)/, (route) => {
        const directory = new URL(route.request().url()).searchParams.get("directory")
        if (directory && directory !== open.directory) return route.fallback()
        return json(route, { branch: "scope-evidence", default_branch: "main" })
      })
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        json(route, {
          branches: ["scope-evidence", "main", "focus-recheck", "installer-copy"].map((name, index) => ({
            name,
            current: index === 0,
          })),
        }),
      )
      // The rules' keyword search over the repository finds nothing.
      await page.route(/\/find(?:\?|$)/, (route) => json(route, []))
      const read = { times: 0 }
      await page.route(/\/vcs\/diff\/raw(?:\?|$)/, (route) => {
        // Never answered: the review stays at reading the changes.
        if (options.hang) return
        read.times++
        return json(route, files.map((file, index) => patch(file.file, index ? 1 : read.times)).join(""))
      })
      // Zero data retention is off. A review does not start on an engine that cannot say so.
      await page.route(
        (url) => url.pathname === "/zdr",
        (route) =>
          json(route, {
            enabled: false,
            forced: false,
            locked: false,
            attested: [],
            held: [],
            problems: [],
            unreadable: [],
            legacy: [],
            review: { privacy: "standard", attested: [] },
            models: [],
          }),
      )
      // The session page fetches a voice model from the internet; nothing here may leave this computer.
      await page.route(/^https:\/\/([\w.-]+\.)?(huggingface\.co|hf\.co)\//, (route) => route.abort())
      await answerReviews(page, options)
      if (options.local) await page.route(/\/local(?:\?|$)/, (route) => json(route, LOCAL_STATUS))
      await page.addInitScript(
        (seed) => {
          const signedIn = { value: seed.signedIn }
          const access = () =>
            signedIn.value
              ? { authenticated: true, configured: true, login: "you", source: "vector", detail: "" }
              : { authenticated: false, configured: true, detail: "Not signed in." }
          const calls: { name: string; input?: unknown }[] = []
          const called = <T>(name: string, input: unknown, value: T) => {
            calls.push({ name, input })
            return Promise.resolve(value)
          }
          Object.defineProperty(window, "__vectorscope", { value: { calls } })
          const before = (window as unknown as { api?: object }).api
          // Set, not defined: the button check watches what is set here and sees the calls.
          Reflect.set(window, "api", {
            ...before,
            pullRequests: {
              status: () => called("status", undefined, access()),
              list: (cwd: string) =>
                called("list", cwd, seed.pulls).then((pulls) => {
                  if (seed.listFails) throw new Error(seed.listFails)
                  return pulls
                }),
              view: (cwd: string, number: number) =>
                called(
                  "view",
                  { cwd, number },
                  {
                    ...seed.pulls.find((pr) => pr.number === number)!,
                    body: "Vectorscope reads each finding's model evidence, and warns when it is missing.",
                    headRefOid: seed.head,
                    baseRefOid: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c",
                    isCrossRepository: false,
                    files: [],
                    commits: [],
                    comments: [],
                    reviews: [],
                    statusCheckRollup: [],
                    ...(number === 2184 ? seed.detail : {}),
                  },
                ),
              diff: () => called("diff", undefined, seed.diff),
              review: (input: { comments?: unknown[] }) =>
                called("review", input, { posted: true, inline: seed.inline ?? input.comments?.length ?? 0 }),
              merge: (input: unknown) => called("merge", input, { merged: true }),
              create: (input: unknown) => called("create", input, { url: "https://github.com/you/vector/pull/2190" }),
            },
            ...(seed.detail
              ? {
                  parallelWorkspaces: { list: () => Promise.resolve([]) },
                  repoRules: {
                    save: (input: unknown) => called("rules.save", input, { id: "rule-1" }),
                    remove: (id: string) => called("rules.remove", id, undefined),
                  },
                }
              : {}),
            ci: {
              runs: () => called("ci.runs", undefined, { ok: true, runs: seed.checks }),
              repair: (_: string, id: number) =>
                called("ci.repair", id, {
                  ok: true,
                  prompt: "Fix the failing check review.render.",
                  failure: {
                    steps: [
                      {
                        job: "test",
                        step: "review.render",
                        kind: "TypeError",
                        excerpt:
                          "FAIL  packages/engine/test/cli/review.render.test.ts\n  ✕ prints saved findings without evidence (4 ms)\n    TypeError: Cannot read properties of undefined (reading 'text')",
                      },
                    ],
                  },
                }),
            },
            githubAgents: {
              status: (cwd: string) =>
                called("agents.status", cwd, {
                  repo: "you/vector",
                  repositoryId: "17",
                  authorityId: "authority-you-17",
                  defaultBranch: "main",
                  signedIn: true,
                  canDispatch: true,
                  workflow: "current",
                  listed: { agents: false, scheduled: false, noSecret: false, brain: false },
                  bound: "not-yours-or-unknown",
                  options: { mode: "codium", keys: [], autoReview: true, version: "1.99.113", schedules: [] },
                  url: "https://github.com/you/vector/blob/main/.github/workflows/vector.yml",
                }),
            },
            github: {
              auth: {
                status: () => Promise.resolve({ configured: true, authenticated: signedIn.value }),
                start: () =>
                  called("auth.start", undefined, {
                    userCode: "WDJB-MJHT",
                    verificationUri: "https://github.com/login/device",
                    expiresIn: 900,
                  }),
                openVerification: () => called("auth.openVerification", undefined, undefined),
                complete: () =>
                  new Promise((resolve) =>
                    Object.defineProperty(window, "__authorizeGithub", {
                      configurable: true,
                      value: () => {
                        signedIn.value = true
                        resolve({ ok: true, login: "you" })
                      },
                    }),
                  ),
                cancel: () => Promise.resolve(),
                logout: () => {
                  signedIn.value = false
                  return called("auth.logout", undefined, undefined)
                },
              },
            },
          })
        },
        {
          signedIn: options.signedIn !== false,
          pulls: PULLS,
          listFails: options.listFails,
          head: HEAD,
          diff: options.review ? PULL_DIFF : "",
          ...(options.review ? { detail: PULL_DETAIL, inline: 4 } : {}),
          checks: [run(901, "build", "success"), run(902, "test", "failure")],
        },
      )
    },
  }
}

export default function scenario(options: VectorscopeOptions = {}): Scenario {
  return withVectorscope(withSidebar(baseScenario(options), { without: [SIM_ID] }), options)
}
