// Data for the Settings-More states of U39B: a fake desktop GitHub bridge (window.api), and the engine answers the
// Playbooks page reads. Fakes only: nothing here reaches GitHub or any other host.
//
// `github` picks the step of the board's GitHub page: ready (default), signin, bind, workflow (no workflow yet) or
// preview (the same, for a state that previews one).

import type { Route } from "@playwright/test"
import type { AgentsWorkflowOptions } from "@vectordevai/core/review/workflow"
import { NOW, type Scenario } from "./base"
import settingsScenario from "./settings"

// `stale` is bound but its workflow file is out of date; `taken` was bound by someone else while this account has
// other bindings. The board draws neither: they are for the spec.
export type GithubStep = "ready" | "signin" | "bind" | "workflow" | "preview" | "stale" | "taken"
export type GithubOptions = Parameters<typeof settingsScenario>[0] & {
  github?: GithubStep
  /** What the repository's workflow runs with. */
  runsOn?: "codium" | "own-key"
  /** What else its workflow says. */
  workflow?: Partial<AgentsWorkflowOptions>
  working?: boolean
  /** An engine from before workflow settings. */
  old?: boolean
  /** What the desktop answers a binding. Default: bound. */
  bind?: { state: "bound" | "pending" | "failed"; runUrl?: string; workflowUpdate?: string }
}

const YAML = `name: vector
on:
  issue_comment:
    types: [created]
  workflow_dispatch:
jobs:
  agent:
    runs-on: ubuntu-latest
    env:
      VECTOR_MODE: own-key
      MODEL: company/coder-large
      VECTOR_CLI_TOKEN: \${{ secrets.VECTOR_CLI_TOKEN }}
      COMPANY_API_KEY: \${{ secrets.COMPANY_API_KEY }}
    steps:
      - uses: actions/setup-node@v4
      - name: Install Vector`

const day = (count: number) => NOW - count * 24 * 60 * 60_000
const run = (id: number, title: string, startedAt: number, length: number) => ({
  rid: `gh-1-${id}-1-1`,
  repositoryId: "1",
  repository: "vector",
  runUrl: `https://github.com/example/vector/actions/runs/${id}`,
  event: "workflow_dispatch",
  source: "dispatch",
  purpose: "task",
  title,
  startedAt,
  endedAt: startedAt + length * 60_000,
  outcome: "changes",
})

/** What `window.api` answers, by step. Plain data, so it can cross into the page. */
export function githubFake(
  step: GithubStep,
  runsOn: GithubOptions["runsOn"] = "codium",
  workflow: GithubOptions["workflow"] = {},
) {
  const binding = {
    authorityId: "authority-binding",
    repositoryId: "1",
    repository: "vector",
    boundAt: day(30),
    lastUsedAt: day(1),
    workflowVersion: "1",
    codium: "ready",
  }
  const current = step === "ready" || step === "bind" || step === "taken"
  // The board's bind step has nothing bound yet.
  const bound = step !== "bind"
  return {
    status: {
      authorityId: "authority",
      repo: "vector",
      repositoryId: "1",
      defaultBranch: "main",
      publicRepository: true,
      signedIn: step !== "signin",
      canDispatch: step !== "signin",
      workflow: current ? "current" : step === "stale" ? "old" : "missing",
      handleAvailable: "vector",
      listed: { agents: true, scheduled: true, noSecret: true, brain: true },
      bound: step === "ready" || step === "stale" ? "yours" : "not-yours-or-unknown",
      ...(step === "ready" || step === "stale" ? { binding } : {}),
      timeoutMinutes: 30,
      ...(current || step === "stale"
        ? {
            options: {
              mode: runsOn,
              ...(runsOn === "codium"
                ? { provider: "vector", model: "vector-plan", keys: [] }
                : { provider: "company", model: "coder-large", keys: ["COMPANY_API_KEY"] }),
              autoReview: false,
              share: false,
              schedules: bound
                ? [
                    {
                      id: "nightly-deps",
                      cron: "0 2 * * *",
                      prompt: "Check for outdated dependencies and open a pull request with the safe updates.",
                    },
                  ]
                : [],
              ...workflow,
            },
          }
        : {}),
    },
    bindings: bound ? [binding] : [],
    runs: !bound
      ? []
      : [
          run(1, "Fix the lint error · PR #2188", day(1), 6),
          run(2, "Update the docs index · PR #2171", Date.parse("2026-11-17T10:00:00.000Z"), 11),
        ],
    artifacts: [{ artifactId: "11", name: "vector-session" }],
    returned: {
      id: "returned",
      repositoryId: "1",
      rid: "gh-1-1-1-1",
      sha256: "f".repeat(64),
      bytes: 640,
      currentPublicRepository: true,
      publicRepository: true,
      text: JSON.stringify({
        memory: {
          entries: [
            { text: "Lint runs with bun lint from the repository root" },
            { text: "Snapshot tests live next to each component" },
          ],
          skills: [
            {
              text: "fix-lint: fixes the lint errors CI reports",
              skill: { name: "fix-lint", procedure: "Run the linter, then fix.", commands: ["bun lint --fix"] },
            },
          ],
        },
      }),
    },
    brain: {
      id: "brain",
      repositoryId: "1",
      publicRepository: true,
      sha256: "a".repeat(64),
      bytes: 18_240,
      entries: 12,
      skills: 4,
      text: [
        "memory · Run bun typecheck from the package folder, not the root",
        "memory · Windows tests need --timeout 30000",
        "skill · release-checklist (approved)",
        "skill · fix-lint (approved)",
      ].join("\n"),
    },
    preview: {
      path: ".github/workflows/vector.yml",
      content: YAML,
      secrets: [
        {
          name: "VECTOR_CLI_TOKEN",
          detail: "Signs the workflow in to your Vector account. Create one at vectordev.ai/auth/cli.",
          url: "https://vectordev.ai/auth/cli",
        },
        { name: "COMPANY_API_KEY", detail: "Your model provider’s API key." },
      ],
    },
  }
}

/** The connected tools: 14 members, 11 of them on this computer. */
const members = Array.from({ length: 14 }, (_, index) => ({
  id: `tool-${index}`,
  kind: "tool",
  title: `Tool ${index + 1}`,
  summary: "A sample tool.",
  owner: "user",
  place: index < 11 ? "local" : "your-cloud",
  state: "ready",
  reach: "ui",
}))

const PLAYBOOKS = [
  { name: "Flaky test hunt", version: "2", sha256: "1".repeat(64), installed: false, current: false },
  { name: "Docs drift check", version: "1", sha256: "2".repeat(64), installed: true, current: true },
  { name: "Dependency sweep", version: "3", sha256: "3".repeat(64), installed: true, current: false },
]

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

export default function scenario(options: GithubOptions = {}): Scenario {
  const inner = settingsScenario(options)
  const fake = {
    ...githubFake(options.github ?? "ready", options.runsOn, options.workflow),
    bind: options.bind ?? { state: "bound" },
  }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      capabilities: {
        subagentLimits: !options.old,
        workflows: !options.old,
        connections: true,
        vectorscopeSettings: false,
      },
      // The board's stop-work question counts three working sessions.
      ...(options.working
        ? {
            sessionStatus: {
              ...(inner.mock.sessionStatus as Record<string, unknown>),
              ses_p8: { type: "busy" },
            },
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.addInitScript((data) => {
        const calls: { name: string; input: unknown }[] = []
        const answer = (name: string, value: unknown) => async (input?: unknown) => {
          calls.push({ name, input })
          return value
        }
        Object.assign(window, {
          githubCalls: calls,
          api: {
            github: {
              auth: {
                status: answer("auth.status", { configured: true, authenticated: true, login: "you" }),
                start: answer("auth.start", {
                  userCode: "WDJB-MJHT",
                  verificationUri: "https://github.com/login/device",
                  expiresIn: 900,
                }),
                // Nobody authorizes the sample's code.
                complete: () => new Promise(() => {}),
                cancel: answer("auth.cancel", undefined),
              },
            },
            githubAgents: {
              status: answer("status", data.status),
              preview: answer("preview", data.preview),
              setup: answer("setup", { url: "https://github.com/example/vector/pull/1" }),
              bind: answer("bind", data.bind),
              run: answer("run", { runUrl: "https://github.com/example/vector/actions/runs/3", dispatchedAt: 0 }),
              bindings: answer("bindings", data.bindings),
              runs: answer("runs", data.runs),
              unbind: answer("unbind", undefined),
              previewBrain: answer("previewBrain", data.brain),
              returnedArtifacts: async (input: { rid: string }) => {
                calls.push({ name: "returnedArtifacts", input })
                return data.artifacts
              },
              previewReturned: async (input: { rid: string }) => {
                calls.push({ name: "previewReturned", input })
                // What the desktop does for a run that returned a session and no proposals.
                if (input.rid !== data.returned.rid) throw new Error("This run has no valid returned proposals.")
                return data.returned
              },
              importReturned: answer("importReturned", { proposed: 3, known: 0, refused: 0, over: 0 }),
            },
          },
        })
      }, fake)
      await page.route(/\/experimental\/workflow\/saved(?:\?|$)/, (route) => json(route, { workflows: [] }))
      await page.route(/\/experimental\/workflow\/playbooks(?:\?|$)/, (route) => json(route, PLAYBOOKS))
      await page.route(/\/experimental\/workflow\/playbooks\/install(?:\?|$)/, (route) => json(route, true))
      await page.route(/\/experimental\/connect(?:\?|$)/, (route) => json(route, members))
      await page.route(/\/experimental\/connect\/runs(?:\?|$)/, (route) => json(route, []))
      await page.route(/\/global\/config(?:\?|$)/, (route) =>
        json(route, { budget: { workflow: { concurrency: 8, minutes: 60 } } }),
      )
    },
  }
}
