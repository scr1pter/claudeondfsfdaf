// The Brain board's data (U29A): a small engine for /memory that holds the board's sample and takes every change the
// Memory page makes, so each control can be used and not only looked at. Nothing here is a real account, key or host.
//
// Options: `held` puts two prompt files on hold; `guest` refuses the owner's routes; `empty` starts with nothing;
// `down` fails every read; `vault` picks where backups go
// ("other" is a vault another computer made, which this one has not opened yet); `document` is unused by the engine and names the state only.
import type { Page, Route } from "@playwright/test"
import type {
  MemoryDistillEstimate,
  MemoryDocument,
  MemoryDocumentDetail,
  MemoryEntry,
  MemoryEvidence,
  MemoryModelStatus,
  MemoryRecord,
  MemoryResearchDetail,
  MemoryReviewItem,
  MemoryReviewResult,
  MemorySettings,
  MemorySkill,
  MemorySkillDetail,
  MemorySkillList,
  MemoryTidy,
  MemoryWorkflowArm,
  MemoryWorkflowInsights,
} from "@vectordevai/sdk/v2/client"
import type { ReviewMemoryControl } from "@vectordevai/schema/review-memory"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { VaultPlatform, VaultStatus } from "../../../src/context/platform"
import { NOW, type Scenario } from "./base"
import settingsScenario from "./settings"

const DAY = 86_400_000
const ago = (days: number) => NOW - days * DAY - 60_000
const directory = "/Users/you/vector"
type Options = Parameters<typeof settingsScenario>[0] & {
  /** False: the engine as most people have it, without the staged review settings. */
  reviews?: boolean
  held?: boolean
  guest?: boolean
  empty?: boolean
  down?: boolean
  vault?: "vector" | "github" | "none" | "other"
}

const entry = (
  input: Pick<MemoryEntry, "id" | "text" | "kind"> & Partial<MemoryEntry> & { days: number },
): MemoryEntry => {
  const { days, ...rest } = input
  return {
    scope: "repository",
    origin: "agent",
    status: "active",
    pinned: false,
    paths: [],
    confidence: 0.8,
    uses: 1,
    stale: false,
    related: [],
    createdAt: ago(days),
    updatedAt: ago(days),
    ...rest,
  }
}

const older = [
  "Name branches with at most three words",
  "Keep dialog text under two sentences",
  "Regenerate the client after a route changes",
  "Use the shared menu recipe for every menu",
  "Tests run from the package folder",
  "Write dates without the year inside the app",
  "Show usage as a percentage",
  "Settings pages load when they open",
  "Say repository in every visible sentence",
  "Keep the sidebar width between 260 and 420",
]

const memory = (): { entry: MemoryEntry; evidence: MemoryEvidence[] }[] => [
  {
    entry: entry({
      id: "m2v8k4q7x1",
      kind: "lesson",
      text: "Run bun typecheck from the package folder, not the root",
      status: "proposed",
      hold: "suggested",
      days: 2,
    }),
    evidence: [{ type: "user", createdAt: ago(2) }],
  },
  {
    entry: entry({
      id: "m5t3n9w2c6",
      kind: "failure",
      text: "Windows tests need --timeout 30000",
      status: "proposed",
      hold: "suggested",
      days: 5,
    }),
    evidence: [{ type: "check", command: "bun test --timeout 30000", createdAt: ago(5) }],
  },
  {
    entry: entry({
      id: "m3x8wn5r2k",
      kind: "preference",
      text: "Keep the Changes panel layout as it is",
      pinned: true,
      uses: 12,
      lastUsedAt: ago(0),
      days: 9,
    }),
    evidence: [{ type: "user", createdAt: ago(9) }],
  },
  {
    entry: entry({
      id: "m7k2qd9v4h",
      kind: "lesson",
      text: "Vectorscope findings carry an evidence state: checked, missing or stale",
      days: 1,
    }),
    evidence: [{ type: "message", sessionID: "ses_warn", createdAt: ago(1) }],
  },
  {
    entry: entry({
      id: "m1p6s8b3y5",
      kind: "decision",
      text: "Release notes live in docs/vector/release/",
      days: 3,
    }),
    evidence: [{ type: "user", createdAt: ago(3) }],
  },
  {
    entry: entry({
      id: "m9f4z7j2n8",
      kind: "lesson",
      text: "Run the app typecheck before asking for a review",
      days: 4,
    }),
    evidence: [{ type: "check", command: "bun typecheck", createdAt: ago(4) }],
  },
  ...older.map((text, index) => ({
    entry: entry({ id: `m0old${index}k7w2`, kind: "lesson" as const, text, days: 20 + index }),
    evidence: [{ type: "user" as const, createdAt: ago(20 + index) }],
  })),
  ...[
    { text: "Release notes live in CHANGELOG.md", supersededBy: "m1p6s8b3y5", date: "2026-10-28T12:00:00Z" },
    { text: "The old settings page keeps its own rows", date: "2026-10-19T12:00:00Z" },
    { text: "Ask before changing the theme files", date: "2026-10-12T12:00:00Z" },
    { text: "Use one worker for browser tests", date: "2026-10-04T12:00:00Z" },
    { text: "Draw icons at 14 px in rows", date: "2026-09-27T12:00:00Z" },
  ].map((item, index) => ({
    entry: entry({
      id: `m4arc${index}h6t3`,
      kind: "lesson",
      text: item.text,
      status: item.supersededBy ? "superseded" : "archived",
      ...(item.supersededBy ? { supersededBy: item.supersededBy } : {}),
      days: 60,
      updatedAt: Date.parse(item.date),
    }),
    evidence: [{ type: "user" as const, createdAt: ago(60) }],
  })),
  {
    entry: entry({
      id: "m8per1c5v9",
      scope: "personal",
      kind: "preference",
      facet: "format",
      text: "Keep answers short, with the result first",
      days: 3,
    }),
    evidence: [{ type: "message", quote: "just tell me the result first", sessionID: "ses_warn", createdAt: ago(3) }],
  },
  {
    entry: entry({
      id: "m8per2g7d4",
      scope: "personal",
      kind: "term",
      facet: "vocabulary",
      text: "the board: the design canvas a page is copied from",
      term: { key: "the board", meaning: "the design canvas a page is copied from" },
      days: 12,
    }),
    evidence: [{ type: "user", createdAt: ago(12) }],
  },
]

const skill = (input: Partial<MemorySkill> & Pick<MemorySkill, "name">): MemorySkill => ({
  key: input.name,
  description: "Steps that worked in this repository",
  procedure: "1. bun install\n2. bun test --timeout 30000",
  checks: ["bun test"],
  commands: ["bun install", "bun test --timeout 30000"],
  version: 1,
  drafter: "rules",
  approvedBy: "user",
  approvedAt: ago(30),
  proven: 0.7,
  uses: { loads: 0, passes: 0, fails: 0, ignored: 0, reverts: 0 },
  helpful: 0,
  harmful: 0,
  instructionLikeFailure: false,
  fading: false,
  ...input,
})

const skills = (): MemoryEntry[] => [
  entry({
    id: "k1draft7x4",
    kind: "skill",
    text: "learned-typecheck-app",
    status: "proposed",
    days: 2,
    skill: skill({
      name: "learned-typecheck-app",
      description: "Typecheck the app package after a change",
      procedure: "1. cd packages/app\n2. bun typecheck\n3. If generated types fail, run bun run gen first",
      checks: ["bun typecheck"],
      commands: ["bun typecheck", "bun run gen"],
      approvedBy: undefined,
      approvedAt: undefined,
    }),
  }),
  entry({
    id: "k2wintime3",
    kind: "skill",
    text: "learned-windows-test-timeout",
    lastUsedAt: ago(2),
    days: 30,
    updatedAt: ago(20),
    skill: skill({
      name: "learned-windows-test-timeout",
      description: "Give Windows tests a longer time limit",
      version: 2,
      proven: 0.7,
      uses: { loads: 9, passes: 8, fails: 1, ignored: 0, reverts: 0 },
    }),
  }),
  entry({
    id: "k3lockfil9",
    kind: "skill",
    text: "learned-lockfile-install",
    lastUsedAt: ago(9),
    days: 40,
    updatedAt: ago(35),
    skill: skill({
      name: "learned-lockfile-install",
      description: "Install from the lockfile before a build",
      proven: 0.2,
      fading: true,
      uses: { loads: 6, passes: 1, fails: 4, ignored: 1, reverts: 0 },
    }),
  }),
  entry({
    id: "k4release2",
    kind: "skill",
    text: "learned-release-notes",
    status: "archived",
    days: 80,
    updatedAt: Date.parse("2026-11-03T12:00:00Z"),
    skill: skill({
      name: "learned-release-notes",
      description: "Write the release notes from the merged work",
      sharedPath: ".vector/skills/learned-release-notes/SKILL.md",
      sharedAt: Date.parse("2026-11-02T12:00:00Z"),
    }),
  }),
]

const arm = (effort: string, split: "solo" | "subagents", rows: number): MemoryWorkflowArm => ({
  arm: { effortTier: "thorough", effort, split, providerID: "vector-plan", modelID: "vector/codium-auto" },
  rows,
  weight: rows,
  signal: rows,
  passRate: 0.75,
  checkedShare: 1,
  pricedWeight: 0,
  codium: "only",
  lastAt: ago(1),
})

const insights = (settings: MemorySettings): MemoryWorkflowInsights => {
  const instead = arm("max", "subagents", 8)
  const chosen = arm("medium", "solo", 12)
  const advice = {
    effortTier: "thorough" as const,
    effort: "default" as const,
    split: "solo" as const,
    source: "learned" as const,
    reason: "Passed as often in the last 20 runs, for less of your Codium.",
    basis: { chosen, instead },
  }
  return {
    mode: settings.workflow,
    explore: settings.workflowExplore,
    tiers: [
      { tier: "light", arms: [], excluded: 0 },
      { tier: "standard", arms: [], excluded: 0 },
      {
        tier: "thorough",
        arms: [instead, chosen],
        ...(settings.workflow === "apply" ? { advice } : {}),
        ...(settings.workflow === "observe" ? { wouldAdvise: advice } : {}),
        excluded: 0,
      },
    ],
  }
}

const noKinds = {
  requirement: 0,
  constraint: 0,
  decision: 0,
  contract: 0,
  procedure: 0,
  term: 0,
  entity: 0,
  fact: 0,
  question: 0,
}

const documents = (): MemoryDocument[] => [
  {
    id: "d4k2q7m3x",
    ordinal: 1,
    version: 1,
    name: "Codium tiers v3.pdf",
    title: "Codium tiers v3.pdf",
    format: "pdf",
    origin: "upload",
    visibility: "private",
    status: "ready",
    bytes: 2.1 * 1024 * 1024,
    pages: 14,
    unread: [],
    stored: true,
    stats: {
      tokens: 9_800,
      read: 14,
      sections: 9,
      passages: 42,
      records: 19,
      kinds: { ...noKinds, requirement: 7, constraint: 3, decision: 2, question: 1 },
      held: 0,
      linked: 3,
      embedded: 0,
    },
    warnings: [],
    createdAt: ago(2),
    updatedAt: ago(2),
    indexedAt: ago(2),
  },
  {
    id: "d8r5t1w6z",
    ordinal: 2,
    version: 1,
    name: "docs/vector/release/README.md",
    title: "docs/vector/release/README.md",
    format: "markdown",
    origin: "repository",
    visibility: "repository",
    status: "ready",
    bytes: 6_200,
    unread: [],
    sourcePath: "docs/vector/release/README.md",
    stored: false,
    stats: {
      tokens: 1_500,
      read: 1,
      sections: 5,
      passages: 8,
      records: 0,
      kinds: noKinds,
      held: 0,
      linked: 0,
      embedded: 0,
    },
    warnings: [],
    createdAt: ago(12),
    updatedAt: ago(12),
    indexedAt: ago(12),
  },
]

const record = (
  id: string,
  kind: MemoryRecord["kind"],
  page: number,
  section: string,
  quote: string,
  more: Partial<MemoryRecord> = {},
): MemoryRecord => ({
  id,
  document: "d4k2q7m3x",
  passage: `p${page}`,
  section,
  kind,
  subject: section,
  card: quote,
  quote,
  fields: {},
  status: "active",
  confidence: 0.9,
  origin: "extracted",
  userEdited: false,
  pinned: false,
  page,
  uses: 0,
  createdAt: ago(2) + page,
  updatedAt: ago(2),
  ...more,
})

const suggested = { status: "proposed", hold: "suggested", origin: "distilled" } as const
const records = (): MemoryRecord[] => [
  record(
    "r7c2k9m4x8q1d",
    "requirement",
    3,
    "Usage display",
    "Show how much of the month’s Codium is used as a percentage.",
    {
      pinned: true,
      uses: 4,
      runs: 4,
      passed: 3,
    },
  ),
  record(
    "r3n8w5t2h6v9a",
    "constraint",
    5,
    "Brain helpers",
    "Brain helpers share a separate cap of about 10% of the month’s Codium.",
    {
      uses: 2,
      runs: 2,
      passed: 2,
    },
  ),
  record(
    "r9b4f7s1z5e2k",
    "decision",
    7,
    "Plans",
    "Plus includes four smaller models; Max and Ultra add the larger ones.",
  ),
  record("r2y6p8j3g7c5m", "requirement", 9, "Alerts", "Warn once when 80% of the month’s Codium is used.", { uses: 1 }),
  record("r5h1x9d4w2n8t", "question", 12, "Rollover", "Does unused Codium carry over to the next month?"),
  ...[
    "Show the day the share resets.",
    "Name the plan beside the share.",
    "Say when a model needs a larger plan.",
    "Keep the bar readable at 100%.",
    "Say what happens after the share is used.",
  ].map((text, index) => record(`r4more${index}v7k2x5`, "requirement", 13, "Usage display", text)),
  record("r4con1s8d3f6g", "constraint", 13, "Scope", "Helpers run only after the owner turns them on."),
  record("r4con2h5j9k1l", "constraint", 13, "Scope", "A session with a guest uses no memory."),
  record("r4dec1z2x7c4v", "decision", 14, "Plans", "Prices stay out of the app."),
  record("r0d6m3x9k2p5w", "term", 1, "Overview", "Codium is the monthly allowance each plan includes.", suggested),
  record("r8q3v6k1b9z4s", "requirement", 4, "Plans", "Plan cards name the models each plan includes.", suggested),
  record("r7v2h8n4s6b1z", "requirement", 9, "Alerts", "Show when the share resets next to the share used.", suggested),
  record("r6t9c2y5f8h3w", "contract", 10, "Billing", "A plan change takes effect at the next renewal.", suggested),
  record("r3f9w1q7c5k8m", "decision", 11, "Plans", "New subscribers start on Plus.", suggested),
  record("r5t8a2y6j9e4n", "constraint", 13, "Scope", "Features for groups wait for a later version.", suggested),
]

const model = (): MemoryModelStatus => ({
  state: "absent",
  downloads: true,
  options: [
    {
      id: "sample-small-q8",
      label: "Search by meaning",
      description: "A small int8 model: finds passages that say what a request means in other words.",
      license: "Apache-2.0",
      owner: "Sample maker",
      source: "https://example.com/sample-model",
      revision: "d8c86521a0b1c2d3e4f5",
      bytes: 24_000_000,
      sha256: "0".repeat(64),
      installed: false,
    },
  ],
  worker: { mode: "worker" },
})

const research = (): MemoryResearchDetail => ({
  run: {
    id: "res_sample",
    session_id: "ses_warn",
    question: "What people ask about Codium",
    depth: "deep",
    scope: "web",
    status: "done",
    pages: 12,
    searches: 6,
    steps: 18,
    cost_usd: 0,
    kept: true,
    created_at: ago(6),
    updated_at: ago(6),
  },
  sources: [
    {
      id: "S1",
      url: "https://example.com/questions",
      canonical_url: "https://example.com/questions",
      title: "Common questions",
      site: "example.com",
      status: "read",
    },
  ],
  notes: [],
  queries: ["questions about a monthly allowance"],
  report: "People ask when the share resets, and what counts toward it.",
  bytes: 48_000,
  guest: false,
})

const plan = {
  signedIn: true,
  enabled: true,
  access: true,
  plan: { id: "max", name: "Codium Max", renewsAt: NOW + 20 * DAY, cancelAtPeriodEnd: false },
  empty: false,
  low: false,
  listed: ["brain"],
} satisfies Partial<Record<keyof ModelPlanStatus.Status, unknown>>

const vaultStatus = (options: Options): VaultStatus => ({
  secure: true,
  enabled: true,
  backend: options.vault === "github" ? "github" : "vector",
  ...(options.vault === "github" ? { githubRepo: "octocat/brain-vault" } : {}),
  hasVault: options.vault !== "none" && options.vault !== "other",
  ...(options.vault === "other"
    ? {}
    : {
        last: { version: "v3", at: Date.parse("2026-12-09T02:00:00Z"), files: 3, sentBytes: 180_000 },
        nextAt: Date.parse("2026-12-10T02:00:00Z"),
      }),
})

declare global {
  interface Window {
    /** The versions the page asked the fake vault to restore. */
    __vectorRestored?: string[]
  }
}

/** A backups bridge and a memory file in the page, for the parts only the desktop app has. */
async function desktop(page: Page, options: Options) {
  await page.addInitScript(
    (input) => {
      const vault = {
        status: input.status,
        mine: !input.other,
        versions: input.empty
          ? []
          : [
              { id: "v3", createdAt: Date.parse("2026-12-09T02:00:00Z"), bytes: 180_000 },
              { id: "v2", createdAt: Date.parse("2026-12-08T02:00:00Z"), bytes: 176_000 },
              { id: "v1", createdAt: Date.parse("2026-11-18T02:00:00Z"), bytes: 160_000 },
            ],
      }
      const answer = (message: string) => ({ ok: true as const, message, status: { ...vault.status } })
      const bridge: VaultPlatform = {
        status: async () => ({ ...vault.status }),
        configure: async (change) => {
          vault.status = { ...vault.status, ...change }
          return answer("Saved.")
        },
        backup: async () => {
          if (!vault.mine)
            return {
              ok: false as const,
              message: "Brain Vault already holds a vault. Restore it with its recovery code.",
              status: { ...vault.status },
            }
          const made = !vault.status.hasVault
          vault.status = { ...vault.status, hasVault: true }
          vault.versions = [
            { id: `v${vault.versions.length + 1}`, createdAt: Date.now(), bytes: 181_000 },
            ...vault.versions,
          ]
          return { ...answer("Backed up."), ...(made ? { code: "SAMPLE-CODE-NOT-REAL" } : {}) }
        },
        versions: async () => ({
          ok: true,
          label: "Brain Vault",
          snapshots: vault.versions.map((version) => ({ ...version })),
          usage: { usedBytes: 50_000_000, quotaBytes: 1_000_000_000 },
          mine: vault.mine,
          status: { ...vault.status },
        }),
        restore: async (request) => {
          Object.assign(window, { __vectorRestored: [...(window.__vectorRestored ?? []), request.version ?? "newest"] })
          if (!vault.mine && request.code !== "SAMPLE-CODE-NOT-REAL")
            return {
              ok: false as const,
              message: "That recovery code does not open this vault.",
              status: { ...vault.status },
            }
          vault.mine = true
          vault.status = { ...vault.status, hasVault: true }
          return {
            ...answer("Restored."),
            totals: {
              restored: 14,
              active: 13,
              pinned: 1,
              waiting: 2,
              skills: 2,
              insights: 0,
              known: 0,
              refused: 0,
              documents: 0,
              unreadable: 0,
              version: request.version ?? "v3",
              newer: false,
            },
          }
        },
        forget: async (version) => {
          vault.versions = vault.versions.filter((item) => item.id !== version)
          return answer("Forgot that version.")
        },
        remove: async () => {
          vault.status = { ...vault.status, hasVault: false }
          vault.versions = []
          return answer("Deleted the vault.")
        },
        onChange: () => () => undefined,
      }
      const file = { content: "- I use Bun for JavaScript.\n- Keep explanations concise.\n", exists: true }
      const read = async () => ({
        path: "~/.config/vector/MEMORY.md",
        exists: file.exists,
        bytes: file.content.length,
        entries: file.content.split("\n").filter(Boolean).length,
        content: file.content,
      })
      Object.assign(window, {
        __vectorBrainVault: bridge,
        __vectorBrainPlan: async () => input.plan,
        api: {
          localMemory: {
            read,
            write: async (content: string) => {
              Object.assign(file, { content, exists: true })
              return read()
            },
            clear: async () => {
              Object.assign(file, { content: "", exists: false })
              return read()
            },
          },
        },
      })
    },
    {
      // A first backup needs a plan that has Brain Vault.
      plan:
        options.vault === "other"
          ? { ...plan, listed: ["brain", "vault"], entitlements: { vault: { gb: 25, versionDays: 30 } } }
          : plan,
      status: vaultStatus(options),
      empty: options.vault === "none",
      other: options.vault === "other",
    },
  )
}

type Reply = { status?: number; body?: unknown }
type Request = { method: string; path: string[]; query: URLSearchParams; body: Record<string, unknown> }

/** The engine's /memory routes over the sample above. */
function engine(options: Options) {
  const state = {
    memory: options.empty ? [] : memory(),
    skills: options.empty ? [] : skills(),
    documents: options.empty ? [] : documents(),
    records: options.empty ? [] : records(),
    model: model(),
    research: options.empty ? [] : [research()],
    reset: false,
    review: { enabled: false, generation: 3, pending: undefined as boolean | undefined },
    held: options.held
      ? [
          { path: "~/.config/vector/AGENTS.md", fingerprint: "a".repeat(64) },
          { path: "~/.config/vector/commands/release.md", fingerprint: "b".repeat(64) },
        ]
      : [],
    settings: {
      learning: true,
      repositoryDocs: true,
      keepOriginals: false,
      facets: { format: true, workflow: true, vocabulary: true, tooling: true, sources: true, style: true },
      modelLearner: "local-only",
      skills: "review",
      skillDrafter: "local-only",
      codiumHelpers: "ask",
      distillation: true,
      workflow: "apply",
      workflowExplore: false,
    } as MemorySettings,
  }
  const waiting = (item: MemoryEntry) => item.status === "proposed" || item.status === "quarantined"
  const away = (item: MemoryEntry) => item.status === "archived" || item.status === "superseded"
  const refused = (message: string): Reply => ({
    status: 400,
    body: { name: "MemoryError", data: { code: "refused", message } },
  })
  // As the real engine answers it: MemoryApiError is always a 400, and its code says why.
  const missing: Reply = {
    status: 400,
    body: { name: "MemoryError", data: { code: "not-found", message: "It is not in memory any more." } },
  }

  const list = (query: URLSearchParams): Reply => {
    const scope = query.get("scope")
    const filter = query.get("filter") ?? "active"
    const words = (query.get("query") ?? "").toLowerCase()
    const all = state.memory.map((item) => item.entry).filter((item) => !scope || item.scope === scope)
    const entries = all.filter((item) => {
      if (words && !item.text.toLowerCase().includes(words)) return false
      if (filter === "review") return waiting(item)
      if (filter === "archived") return away(item)
      if (filter === "learned") return item.origin === "agent" && item.status === "active"
      return filter === "all" || item.status === "active"
    })
    const count = (test: (item: MemoryEntry) => boolean) => all.filter(test).length
    return {
      body: {
        entries,
        stats: {
          active: count((item) => item.status === "active"),
          review: count(waiting),
          archived: count(away),
          rules: 0,
          learned: count((item) => item.origin === "agent"),
          digestTokens: 120,
          learning: state.settings.learning,
          skills: {
            active: state.skills.filter((item) => item.status === "active").length,
            review: state.skills.filter(waiting).length,
          },
        },
        files: { memory: "~/.config/vector/MEMORY.md", rules: "~/.config/vector/RULES.md", repository: [] },
        held: false,
      },
    }
  }

  const change = (item: MemoryEntry, body: Record<string, unknown>) => {
    const status = { approve: "active", archive: "archived", restore: "active", undo: "archived" }[String(body.action)]
    Object.assign(item, {
      ...(typeof body.text === "string" ? { text: body.text } : {}),
      ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
      ...(typeof body.facet === "string" ? { facet: body.facet } : {}),
      ...(status ? { status, hold: undefined, updatedAt: NOW } : {}),
    })
    if (item.skill && body.action === "approve") Object.assign(item.skill, { approvedBy: "user" })
  }

  const skillRoute = (request: Request): Reply => {
    const [, , id, share] = request.path
    if (!id)
      return {
        body: {
          skills: state.skills,
          settings: { skills: state.settings.skills, skillDrafter: state.settings.skillDrafter },
        } satisfies MemorySkillList,
      }
    const found = state.skills.find((item) => item.id === id)
    if (!found?.skill) return missing
    const skill = found.skill
    const whole = (): MemorySkillDetail => ({
      entry: found,
      evidence: ["ses_a", "ses_b"].map((sessionID) => ({ type: "run", sessionID, createdAt: ago(3) })),
      versions: Array.from({ length: skill.version }, (_, index) => ({
        ...skill,
        version: index + 1,
        entryID: found.id,
        actor: "vector",
        reason: index === 0 ? "learned" : "edited",
        createdAt: ago(30 - index * 5),
      })),
      uses: skill.uses,
    })
    if (share === "share") {
      const path = `.vector/skills/${found.skill.name}/SKILL.md`
      if (request.method === "GET")
        return {
          body: { path, exists: false, text: `---\nname: ${found.skill.name}\n---\n\n${found.skill.procedure}\n` },
        }
      Object.assign(found.skill, { sharedPath: path })
      return { body: { path, trust: "changed", reload: "when-idle" } }
    }
    if (request.method === "GET") return { body: whole() }
    if (request.method === "DELETE" || request.body.action === "reject") {
      state.skills = state.skills.filter((item) => item !== found)
      return { body: request.method === "DELETE" ? { forgotten: true } : whole() }
    }
    change(found, request.body)
    Object.assign(found.skill, {
      ...(typeof request.body.procedure === "string"
        ? { procedure: request.body.procedure, description: request.body.description, version: found.skill.version + 1 }
        : {}),
      ...(request.body.action === "approve" ? { approvedBy: "user", approvedAt: NOW } : {}),
      ...(request.body.action === "rollback" ? { version: found.skill.version + 1 } : {}),
    })
    return { body: whole() }
  }

  /** Codium is the only model here, so while the helpers are off the engine refuses every document alike. */
  const estimate = (): MemoryDistillEstimate =>
    state.settings.codiumHelpers === "on"
      ? { enabled: true, model: "Codium Auto", sections: 4, costKind: "codium" }
      : {
          enabled: true,
          refused: {
            reason: "no-model",
            message: "Turn on Use Codium for Brain helpers in Settings > Memory first.",
          },
          sections: 0,
          input: 0,
          output: 4_000,
        }

  const documentRoute = (request: Request): Reply => {
    const [, , id, action, number] = request.path
    if (!id && request.method === "GET")
      return {
        body: {
          documents: state.documents,
          model: state.model,
          settings: state.settings,
          limits: { upload: 64 * 1024 * 1024, text: 2_000_000, documents: 200, repository: 200, perMinute: 30 },
          indexing: false,
          worker: { mode: "worker", threads: 2 },
        },
      }
    if (!id) {
      const added: MemoryDocument = {
        ...documents()[1]!,
        id: `dadd${state.documents.length}`,
        name: "Added notes.md",
        title: "Added notes.md",
        origin: "upload",
        visibility: "private",
        createdAt: NOW,
      }
      state.documents = [...state.documents, added]
      return { body: { type: "queued", document: added } }
    }
    const found = state.documents.find((item) => item.id === id)
    if (!found) return missing
    if (action === "distill" && request.method === "GET") return { body: estimate() }
    if (action === "distill" && state.settings.codiumHelpers !== "on")
      return { body: { type: "refused", ...estimate().refused } }
    if (action === "distill") {
      const made = record(
        "r1m7d4n9s3e6x",
        "constraint",
        6,
        "Brain helpers",
        "Helpers stop for the month once their share is used.",
        suggested,
      )
      state.records = [...state.records.filter((item) => item.id !== made.id), made]
      return {
        body: {
          model: "Codium Auto",
          sessionID: "ses_brain",
          records: [made],
          duplicate: 0,
          dropped: { invalid: 0, quote: 0, scan: 0 },
          costKind: "codium",
        },
      }
    }
    if (action === "pages")
      return {
        body: {
          document: found.id,
          page: Number(number),
          pages: found.pages ?? 1,
          unread: false,
          passages: state.records
            .filter((item) => item.document === found.id && item.page === Number(number) && item.status === "active")
            .map((item) => ({
              id: item.passage,
              section: item.section,
              page: item.page,
              text: item.quote,
              records: [{ id: item.id, kind: item.kind, start: 0, end: item.quote.length, page: item.page }],
            })),
        },
      }
    if (request.method === "DELETE") {
      state.documents = state.documents.filter((item) => item !== found)
      state.records = state.records.filter((item) => item.document !== found.id)
      return { body: true }
    }
    if (request.method === "GET") return { body: detail(found) }
    if (request.body.action === "keep-suggestions")
      state.records
        .filter((item) => item.document === found.id && item.hold === "suggested")
        .forEach((item) => Object.assign(item, { status: "active", hold: undefined }))
    if (request.body.action === "pause" || request.body.action === "resume")
      Object.assign(found, { paused: request.body.action === "pause" })
    return { body: found }
  }

  const unlinked = new Set<number>()
  const detail = (document: MemoryDocument): MemoryDocumentDetail => {
    const own = state.records.filter((item) => item.document === document.id)
    const active = own.filter((item) => item.status === "active")
    return {
      document,
      outline: [
        { id: "s1", heading: "Overview", path: "1", level: 1, pageStart: 1, pageEnd: 2 },
        { id: "s2", heading: "Usage display", path: "2", level: 1, pageStart: 3, pageEnd: 4 },
        { id: "s3", heading: "Brain helpers", path: "3", level: 2, pageStart: 5, pageEnd: 6 },
      ],
      counts: {
        records: own.length,
        active: active.length,
        held: own.filter((item) => item.hold).length,
        archived: own.filter((item) => item.status === "archived").length,
        passages: document.stats.passages,
      },
      // What waits for review is listed with the rest, as the engine lists it.
      records: { records: [...active.slice(0, 5), ...own.filter((item) => item.hold)], cursor: "5" },
      anchors: own.length
        ? [
            {
              id: 1,
              owner: "r7c2k9m4x8q1d",
              path: "packages/app/src/usage.ts",
              symbol: "usageShare",
              line: 12,
              method: "definition",
              weight: 1,
              status: "fresh",
              origin: "extracted",
              checkedAt: ago(1),
            } as const,
          ].filter((anchor) => !unlinked.has(anchor.id))
        : [],
      held: [],
      warnings: [],
      versions: [
        { id: document.id, version: 1, status: "ready", bytes: document.bytes, createdAt: document.createdAt },
      ],
      history: own.length
        ? [
            { at: ago(2), action: "added", actor: "user" },
            { at: ago(1), action: "distilled", actor: "vector", detail: { model: "Codium Auto", records: 6 } },
          ]
        : [],
      usage: { runs: 3, passed: 2, reverted: 0 },
      distill: true,
    }
  }

  const recordRoute = (request: Request): Reply => {
    const id = request.path[2]
    if (!id) {
      const from = Number(request.query.get("cursor") ?? 0)
      const size = Number(request.query.get("limit") ?? 50)
      const kind = request.query.get("kind")
      const status = request.query.get("status") ?? "active"
      const matching = state.records.filter(
        (item) =>
          item.document === request.query.get("document") &&
          (!kind || item.kind === kind) &&
          (status === "all" || (status === "held" ? !!item.hold : item.status === status)),
      )
      return {
        body: {
          records: matching.slice(from, from + size),
          ...(matching.length > from + size ? { cursor: String(from + size) } : {}),
        },
      }
    }
    const found = state.records.find((item) => item.id === id)
    if (!found) return missing
    if (request.method === "GET")
      return {
        body: {
          record: found,
          anchors: [],
          conflicts: [],
          history: [{ at: ago(2), action: "learned", actor: "vector" }],
        },
      }
    const action = request.body.action
    if (typeof request.body.unlink === "number") unlinked.add(request.body.unlink)
    Object.assign(found, {
      ...(typeof request.body.text === "string"
        ? { quote: request.body.text, card: request.body.text, userEdited: true }
        : {}),
      ...(typeof request.body.pinned === "boolean" ? { pinned: request.body.pinned } : {}),
      ...(action === "not-applicable" || action === "forget" ? { status: "archived" } : {}),
      ...(action === "restore" ? { status: "active" } : {}),
    })
    return { body: { record: found } }
  }

  const reviewMemory = (request: Request): Reply => {
    const scope = `vrs1_${"c".repeat(64)}`
    const base = { repository: "repo_sample", scope }
    const previewId = "6f9c1c52-6f2f-4a7e-9d0a-1f6f0f3f7a11"
    const own = {
      reason: "Said in a review",
      visibility: "repository",
      citations: [],
      approvedBy: "owner",
      approvedAt: ago(8),
      createdAt: ago(8),
      updatedAt: ago(8),
      origin: "owner",
      status: "active",
      paths: ["*"],
    } as const
    if (request.path[2] === "prepare") {
      const command = request.body.command as { enabled: boolean; expected: number }
      state.review.pending = command.enabled
      return {
        body: {
          ...base,
          previewId,
          sha256: "d".repeat(64),
          expiresAt: NOW + 110_000,
          expected: command.expected,
          operation: "configure",
          payload: { expected: command.expected, enabled: command.enabled },
        } satisfies ReviewMemoryControl.ConfigurePreview,
      }
    }
    if (request.path[2] === "confirm") {
      state.review = { enabled: !!state.review.pending, generation: state.review.generation + 1, pending: undefined }
      return { body: { enabled: state.review.enabled, generation: state.review.generation } }
    }
    if (request.path[2] === "previews") return { body: true }
    return {
      body: {
        ...base,
        state: {
          enabled: state.review.enabled,
          generation: state.review.generation,
          entries: [
            { ...own, id: "rm1", kind: "preference", text: "Prefer early returns over nested ifs" },
            { ...own, id: "rm2", kind: "check", text: "Every new setting needs a test" },
          ],
        },
      } satisfies ReviewMemoryControl.Inspect,
    }
  }

  const memoryRoute = (request: Request): Reply => {
    const [, second, third] = request.path
    if (second === "settings") {
      Object.assign(state.settings, request.method === "PATCH" ? request.body : {}, {
        facets: { ...state.settings.facets, ...(request.body.facets as object | undefined) },
      })
      return { body: state.settings }
    }
    if (second === "skills") return skillRoute(request)
    if (second === "documents") return documentRoute(request)
    if (second === "records") return recordRoute(request)
    if (second === "review") {
      const found = state.records.find((item) => item.id === third)
      const held = (item: MemoryRecord): MemoryReviewItem => ({
        id: item.id,
        kind: "held",
        a: item.id,
        subject: state.documents.find((document) => document.id === item.document)?.title ?? item.document,
        detail: {
          type: "record",
          hold: item.hold,
          document: item.document,
          title: state.documents.find((document) => document.id === item.document)?.title ?? item.document,
          page: item.page,
          text: item.card,
          suggested: item.origin === "distilled",
        },
        status: "open",
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      })
      if (!third) return { body: state.records.filter((item) => item.hold).map(held) }
      if (!found) return missing
      const item = { ...held(found), status: "resolved" as const }
      if (request.body.action === "approve") Object.assign(found, { status: "active", hold: undefined })
      if (request.body.action !== "approve") state.records = state.records.filter((item) => item !== found)
      return { body: { item } satisfies MemoryReviewResult }
    }
    if (second === "model") {
      if (request.method === "GET") return { body: state.model }
      const option = state.model.options![0]!
      const next: Record<string, Partial<MemoryModelStatus>> = {
        download: {
          state: "ready",
          model: option.id,
          variant: "int8",
          paused: false,
          embedded: { done: 33, total: 50 },
        },
        pause: { paused: true },
        resume: { paused: false },
        remove: { state: "absent", model: undefined, embedded: undefined },
      }
      Object.assign(state.model, next[String(request.body.action)])
      return { body: state.model }
    }
    if (second === "workflow") {
      if (request.method !== "GET") {
        state.reset = true
        return { body: { removed: 12 } }
      }
      const read = insights(state.settings)
      return {
        body: state.reset
          ? { ...read, tiers: read.tiers.map((item) => ({ tier: item.tier, arms: [], excluded: 0 })) }
          : read,
      }
    }
    if (second === "research") {
      const found = state.research.find((item) => item.run.id === third)
      if (!third && request.method === "GET")
        return {
          body: {
            runs: state.research.map((item) => ({
              run: item.run,
              sources: 12,
              notes: item.notes.length,
              bytes: item.bytes,
            })),
            bytes: 48_000,
            limit: 200_000_000,
            retain: 30,
          },
        }
      if (!third) return { body: state.research.splice(0).length }
      if (!found) return missing
      if (request.path[3] === "export") return { body: found.report }
      if (request.path[3] === "keep") {
        Object.assign(found.run, { kept: true })
        return { body: found }
      }
      if (request.path[3] === "sources") found.sources = []
      if (request.method === "DELETE" && !request.path[3]) state.research = []
      return { body: request.method === "GET" ? found : true }
    }
    if (second === "bootstrap")
      return {
        body: {
          type: "ready",
          queued: 0,
          pending: 0,
          maxTokens: 7_500,
          documents: state.documents.slice(0, 1).map((item) => ({
            id: item.id,
            title: item.title,
            estimate: estimate(),
          })),
        },
      }
    if (second === "tidy")
      return { body: { merged: 0, promoted: 0, archived: 0, dropped: 0, stale: 0 } satisfies MemoryTidy }
    if (second === "erase") {
      const scope = String(request.body.scope)
      const before = state.memory.length
      state.memory = state.memory.filter((item) => scope !== "all" && item.entry.scope !== scope)
      return { body: before - state.memory.length }
    }
    if (second === "sessions") return { body: 1 }
    if (second === "export")
      return {
        body:
          request.query.get("format") === "json"
            ? { version: 1, entries: state.memory.map((item) => ({ kind: item.entry.kind, text: item.entry.text })) }
            : state.memory.map((item) => `- ${item.entry.text}`).join("\n"),
      }
    if (second === "import") {
      const added = entry({
        id: "mimport1x7",
        kind: "fact",
        text: "Imported from a sample file",
        origin: "import",
        status: "proposed",
        days: 0,
      })
      state.memory = [...state.memory, { entry: added, evidence: [] }]
      return { body: { entries: [added], known: 2, refused: 0, over: 0 } }
    }
    if (!second && request.method === "GET") return list(request.query)
    if (!second) {
      const text = String(request.body.text)
      if (/secret/i.test(text)) return refused("This looks like a secret, so Vector does not keep it.")
      const added = entry({
        id: `madd${state.memory.length}q8`,
        kind: request.body.kind as MemoryEntry["kind"],
        scope: request.body.scope as MemoryEntry["scope"],
        text,
        origin: "user",
        days: 0,
      })
      state.memory = [{ entry: added, evidence: [] }, ...state.memory]
      return { body: added }
    }
    const found = state.memory.find((item) => item.entry.id === second)
    if (!found) return missing
    if (request.method === "GET") return { body: { entry: found.entry, evidence: found.evidence, related: [] } }
    if (request.method === "DELETE" || request.body.action === "reject") {
      state.memory = state.memory.filter((item) => item !== found)
      return { body: request.method === "DELETE" ? true : found.entry }
    }
    change(found.entry, request.body)
    return { body: found.entry }
  }

  return (request: Request): Reply => {
    if (options.down)
      return { status: 500, body: { name: "UnknownError", data: { message: "The sample engine is down." } } }
    if (options.guest)
      return { status: 403, body: { name: "ForbiddenError", data: { message: "Only the owner can do this." } } }
    if (request.path[0] === "experimental") return reviewMemory({ ...request, path: request.path })
    if (request.path[0] === "config") {
      if (request.path[2] === "approve") state.held = []
      return { body: { held: state.held.map((item) => item.path), files: state.held } }
    }
    return memoryRoute(request)
  }
}

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
}

function body(route: Route): Record<string, unknown> {
  if (!/json/.test(route.request().headers()["content-type"] ?? "")) return {}
  return (route.request().postDataJSON() ?? {}) as Record<string, unknown>
}

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario({ ...options, settings: "memory" })
  const answer = engine(options)
  const mock = inner.mock as Scenario["mock"] & { capabilities?: object; globalConfig?: { experimental?: object } }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      capabilities: {
        ...mock.capabilities,
        vectorscopeReviewMemoryControls: true,
        vectorscopeReviewMemoryContext: true,
      },
      globalConfig: {
        ...mock.globalConfig,
        experimental: { ...mock.globalConfig?.experimental, vectorscope: options.reviews !== false },
      },
    } as Scenario["mock"],
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await desktop(page, options)
      const serve = async (route: Route) => {
        const request = route.request()
        // The app's own files share the pattern's words; only calls to the engine are answered here.
        if (!["fetch", "xhr", "preflight", "other"].includes(request.resourceType())) return route.fallback()
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
        const url = new URL(request.url())
        const reply = answer({
          method: request.method(),
          path: url.pathname.split("/").filter(Boolean).map(decodeURIComponent),
          query: url.searchParams,
          body: body(route),
        })
        const text = typeof reply.body === "string"
        return route.fulfill({
          status: reply.status ?? 200,
          headers,
          contentType: text ? "text/markdown" : "application/json",
          body: text ? String(reply.body) : JSON.stringify(reply.body ?? null),
        })
      }
      await page.route((url) => /^\/memory(\/|$)/.test(url.pathname), serve)
      await page.route((url) => /^\/config\/prompt-trust(\/|$)/.test(url.pathname), serve)
      await page.route((url) => /^\/experimental\/review-memory(\/|$)/.test(url.pathname), serve)
    },
  }
}

export { directory as brainDirectory }
