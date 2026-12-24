// Model evidence (VectorScope plan, VS-07): what VectorScope's own evaluation says about the model a review runs on.
// Pure and browser-safe: the engine runner, the desktop panel and the eval tooling all use it.
//
// A certificate ties one exact "provider/model" to the eval that passed the D2 release gate on it: the report, the
// frozen dataset manifest, the gate, the runners it replayed, and digests of the prompts, the review settings and the
// pipeline revision it ran under. It expires on a fixed date, and it applies only while every one of those is
// unchanged. MODEL_EVIDENCE holds the certificates the owner approved. It is empty: no model has passed a held-out
// run (D5, D12), so every model is unvetted.
//
// The assessment warns; it never chooses. Nothing here picks, refuses or replaces a model, and a free model or one
// whose provider does not train on prompts is not thereby evaluated. The notes say why a model was used and that Vector
// keeps the one chosen. They are shown only behind the off-by-default `modelEvidence: "warn"` setting (D3).

import { openRouterModelRouting } from "../free-model-catalog"
import { FREE_MODEL_TRAINING_LABEL, freeModelMayTrain, type FreeModelChoice } from "../free-model-choice"
import { sameModel } from "./eval"
import type { Report } from "./eval-report"
import { fnv1a64 } from "./fingerprint"
import { codeSpan } from "./format"
import { strictReviewConfig } from "./config"
import type { ImpactPrompt } from "./impact"
import { CREDENTIAL_FILES } from "./permission"
import {
  buildFinalizePrompt,
  buildJudgePrompt,
  buildLensPrompt,
  buildReviewPrompt,
  buildSecurityPrompt,
  buildVerifyPrompt,
  ownerBlock,
  RUNTIME_EVIDENCE_INSTRUCTION,
  runtimeEvidenceBlock,
  type PromptInput,
  type VerifyPromptInput,
} from "./prompt"
import type { RuntimeEvidence } from "./runtime"
import {
  REVIEW_REPORT_JSON_SCHEMA,
  strictReportJsonSchema,
  strictResultJsonSchema,
  VERIFY_JSON_SCHEMA,
  verifyCertJsonSchema,
} from "./schema"
import {
  OPTIONAL_REVIEW_DEFAULT_OF,
  REVIEW_LENSES,
  UNAPPLIED_REVIEW_KEYS,
  type Finding,
  type PriorFinding,
  type ReviewConfig,
  type Trust,
} from "./types"

// Bump when a change to the review pipeline changes what a review finds or posts: either runner (engine review/run.ts,
// the desktop's ai-review.ts), the core code they share for planning, packing, selection and anchoring, the route rules
// (privacy.ts), or the review and security agents' own prompts. Every certificate made before it then stops applying.
// promptsDigest catches a change to the text of the core prompts and output schemas without a bump, since it renders
// every section a prompt can have; it cannot see a runner filling those inputs differently or a change to the prompts'
// length limits.
export const REVIEW_PIPELINE_REVISION = 7

// A digest of the pipeline's sources (REVIEW_PIPELINE_FILES in core test/review/model-evidence.test.ts), which that
// test pins, so CI fails when one of them changes and nobody decided whether REVIEW_PIPELINE_REVISION goes up. When it
// fails: bump the revision if the change alters what a review finds or posts, then set this to the digest it prints.
export const REVIEW_PIPELINE_SOURCES = "cd6a89cc2481fa62"

// The longest a certificate may run from its approval. The plan asks for an expiry and sets none; a hosted model can
// change underneath its id, so the evidence is re-earned on this cadence.
export const MAX_CERTIFICATE_DAYS = 90

// The review settings that change what a review finds or posts. A certificate covers reviews under exactly these.
// Budgets, time limits, ignores and skips bound or route a review but are not part of what it is evaluated on. VS-24's
// `trivial` is one (a skipped change is not reviewed), counted from VS-24 wiring on (policyDigest); its
// `maxInputTokens` is a budget. VS-25's `impact` is one (the slice is context the model reviews with), counted from
// VS-25b wiring on, and then only as "graph". VS-27's `guardrail` is one (it selects what is posted), counted from VS-27c
// on, and then only as "strict". VS-42's `scopeGate` is one (S9 drops what would be posted), counted from VS-42 wiring
// on, and then only as "introduced" under `guardrail: "strict"`. VS-44's `verifyEvidence` is one (S1's certificate check
// drops what would be posted), counted from VS-44 wiring on, and then only as "certificate" under `guardrail: "strict"`.
// VS-28's `depth` and `lenses` are two (they choose which passes look for defects), counted from VS-28 wiring on, and
// then only as non-default values, `lenses` only under `depth: "auto"`. POLICY_ONLY_WITH holds the strict and the
// `depth: "auto"` conditions. VS-30's `runtime` is one (a runtime confirmation changes what is verified, and so what is
// posted), counted from the VS-30 executor on, and then only as "ask". VS-34's `holdback` is one (a held-back file is
// not reviewed, and redacted values change what the model reads), counted since SF-13b applied its payload half, and
// then only as "secrets". What its tool half (SF-14) changes, the files the reviewer may read and what the read,
// grep and glob tools show, is counted in promptsDigest under "secrets", not here: this digest stays a digest of the
// settings.
export const EVIDENCE_POLICY_KEYS = [
  "largeChanges",
  "security",
  "verify",
  "verifyPolicy",
  "minSeverity",
  "minConfidence",
  "nits",
  "suggestions",
  "maxComments",
  "maxSteps",
  "maxDiffChars",
  "trivial",
  "impact",
  "cards",
  "guardrail",
  "ruleCheck",
  "scopeGate",
  "verifyEvidence",
  "depth",
  "lenses",
  "runtime",
  "holdback",
  "diagnostics",
] as const satisfies readonly (keyof ReviewConfig)[]

export type EvidenceAdapter = "engine" | "desktop"
const ADAPTERS: readonly EvidenceAdapter[] = ["engine", "desktop"]

// What a review ran under, as far as evidence goes. A replay artifact records the scope it was made in, and a review
// compares its own with a certificate's.
export interface EvidenceScope {
  adapter: EvidenceAdapter
  pipeline: number // REVIEW_PIPELINE_REVISION
  prompts: string // promptsDigest()
  policy: string // policyDigest(config)
  triage?: string // the cheaper first pass's "provider/model", when the review had one
  // "zdr" only when a runner enforced the route rules (privacy.ts) for the whole review: the engine runner (Review.run
  // and the eval's replay) under privacy "zdr", whose admission, transport (provider.ts) and session runtime (llm.ts)
  // enforce them (VS-23c). The desktop's scope does not set it until VS-23d. Absent otherwise, so every scope and
  // certificate made before VS-23 still matches.
  route?: "zdr"
}

export interface ModelCertificate {
  version: 1
  id: string
  model: string // the exact "provider/model" evaluated; another route or provider to the same model is another model
  variant?: string
  triage?: string // the triage model the evaluated pipeline ran with
  route?: "zdr" // the evaluated pipeline ran on zero data retention routes only (EvidenceScope.route)
  adapters: EvidenceAdapter[] // the runners the eval replayed
  pipeline: number
  prompts: string
  policy: string
  evaluation: {
    report: string // "sha256:<hex>" of the report file the gate decided on
    manifest: string // the frozen held-out manifest's "sha256:<hex>" freeze digest
    split: string // the gate's split, "held-out"
    decision: string // the gate decision, such as "D2"
    gate: string // the gate config's digest
    collected: string // YYYY-MM-DD the results were collected
    vector?: string // the Vector commit the eval ran
  }
  approved: { by: "owner"; date: string } // D12: the owner reviews the result before it applies
  expires: string // YYYY-MM-DD: the certificate covers reviews before this date
}

// The certificates the owner approved. None: no model has passed a held-out run.
export const MODEL_EVIDENCE: readonly ModelCertificate[] = []

// What a surface knows about the model a review uses. Built by the engine's resolver and by the desktop's catalog.
export interface ModelSubject {
  model: string // "provider/model"
  variant?: string
  free: boolean
  // A free model's source and data policy, from Vector's reviewed record; freeModelMayTrain reads it, as everywhere.
  freeModel?: FreeModelChoice["freeModel"]
  status?: string // the catalog's status; "deprecated" is retired
  // Why this model: a setting named it (explicit), or Vector fell back to a default, which `setting` describes, such as
  // "your default model". `unset` says what was missing, when "no review model is set" would not be accurate, such as
  // "no model is set in .vector/review.json" on the desktop, whose agent's model may be one the person chose. Absent
  // when the caller does not know.
  choice?: { explicit: boolean; setting: string; unset?: string }
}

export type EvidenceStatus = "certified" | "unvetted" | "expired" | "stale" | "retired" | "rerouted"
export type ScopeChange = "adapter" | "pipeline" | "prompts" | "policy" | "triage" | "variant" | "route"

export interface ModelEvidence {
  role: "review" | "triage"
  subject: ModelSubject
  status: EvidenceStatus
  certificate?: string // the certificate the status is about
  expires?: string // for "expired"
  changed?: ScopeChange[] // for "stale": what differs from the certificate
  // For "rerouted": the model is a router or preset, a certificate is of the same model through another provider or
  // route (`evaluated`), or replies came from models the review did not choose.
  rerouted?: "router" | "route" | "served"
  evaluated?: string
  mayTrain: boolean
}

export interface ReviewEvidence {
  models: ModelEvidence[] // the review model, then the triage model
  unexpected: string[] // models replies came from that the review did not choose
}

// ---------------------------------------------------------------------------------------------------------------
// Scope

const CANONICAL_FINDING: Finding = {
  id: "000000000000",
  path: "src/example.ts",
  line: 1,
  side: "RIGHT",
  source: "review",
  severity: "blocking",
  category: "bug",
  title: "Example",
  body: "Example.",
  suggestion: "example",
  confidence: 1,
}

const STRICT_FINDING: Finding = {
  ...CANONICAL_FINDING,
  failure: { class: "crash", mechanism: "logic", trigger: "A lookup returns null.", impact: "The request aborts." },
  quotes: [{ path: "src/example.ts", line: 1, side: "RIGHT", code: "return value.id" }],
  patch: "@@ -1 +1 @@\n-return value.id\n+return value?.id",
}

const CANONICAL_INPUT: PromptInput = {
  mode: "full",
  trust: "trusted",
  base: "0".repeat(40),
  head: "1".repeat(40),
  diff: "",
  maxComments: 10,
}

const CANONICAL_PRIOR: PriorFinding = {
  id: "111111111111",
  where: "inline",
  path: "src/example.ts",
  line: 1,
  side: "RIGHT",
  severity: "concern",
  category: "bug",
  title: "Example",
  sha: "1".repeat(40),
  status: "open",
}

// Every optional input set, so every section a prompt renders only when it has something to show is in the digest:
// the pull request's title, body and commits, open findings, the diff and the files left out of it, annotated and
// exact head files, related code, CI checks, linked requirements, history, comments, the owner's notes, the team's
// dismissals, the repository's instructions and review rules, and an incremental review's focus and settled files.
const POPULATED_INPUT: PromptInput = {
  ...CANONICAL_INPUT,
  baseRef: "main",
  pr: { number: 1, title: "Example", body: "Example.", author: "example", commits: ["Example"] },
  diff: "diff --git a/src/example.ts b/src/example.ts",
  notInlined: [{ path: "src/other.ts", additions: 1, deletions: 1 }],
  focus: [{ path: "src/example.ts", start: 1, end: 2 }],
  headFiles: [
    { path: "src/example.ts", text: "example", exact: true },
    { path: "src/annotated.ts", text: "1 + example", exact: true, annotated: true },
  ],
  related: [
    { symbol: "example", path: "src/example.ts", hits: [{ path: "src/caller.ts", line: 1, text: "example()" }] },
  ],
  history: [{ path: "src/example.ts", text: "1111111 Example" }],
  requirements: "[R1] Example.",
  instructions: "Example.",
  checks: [
    { name: "test", conclusion: "failure", excerpt: "Example." },
    { name: "lint", conclusion: "" },
  ],
  rules: "Example.",
  teamDismissed: [
    { category: "style", dir: "", words: ["example"] },
    { category: "bug", dir: "src", words: ["example"] },
  ],
  humanComments: [{ author: "example", association: "MEMBER", path: "src/example.ts", line: 1, body: "Example." }],
  ownerNotes: [
    { author: "example", path: "src/example.ts", body: "Example." },
    { author: "example", body: "Example." },
  ],
  prior: [CANONICAL_PRIOR],
  settled: ["src/settled.ts"],
}

// VS-25b's slice with every part the <untrusted_impact> block can show: a changed definition, a call site with its
// enclosing function, a test, and the note with every reason and an unsearched count.
const CANONICAL_IMPACT: ImpactPrompt = {
  changed: [
    {
      path: "src/example.ts",
      side: "RIGHT",
      name: "example",
      kind: "function",
      start: 1,
      end: 2,
      exported: true,
      signature: "export function example()",
    },
  ],
  dependents: [
    {
      path: "src/caller.ts",
      line: 2,
      name: "example",
      enclosing: "caller",
      importsChanged: true,
      rank: 1,
      window: '1: import { example } from "./example"\n2: example()',
    },
  ],
  tests: ["src/example.test.ts"],
  incomplete: ["time", "partial-clone", "output", "error"],
  unsearched: 1,
}

// VS-37a's slice packed in tiers, with every part its block can show: a scope with a container header and an import
// line before a gap, a LEFT scope, a signature anchor, an outbound signature, a call site with a statement window, a
// test, the incomplete note with every reason, and the fallback note with every kind. Written out literally, so this
// file takes only types from impact.ts.
const CANONICAL_IMPACT_TIERS: ImpactPrompt = {
  scopes: [
    {
      path: "src/example.ts",
      side: "RIGHT",
      name: "load",
      kind: "method",
      start: 4,
      end: 6,
      header: "export class Example",
      excerpt: '1: import { helper } from "./helper"\n⋯\n4:   load() {\n5:     return helper()\n6:   }',
    },
    {
      path: "src/old.ts",
      side: "LEFT",
      name: "gone",
      kind: "function",
      start: 1,
      end: 2,
      excerpt: "1: function gone() {\n2: }",
    },
  ],
  changed: [
    {
      path: "src/example.ts",
      side: "RIGHT",
      name: "example",
      kind: "function",
      start: 10,
      end: 12,
      exported: true,
      signature: "export function example()",
    },
  ],
  outbound: [
    {
      path: "src/helper.ts",
      name: "helper",
      kind: "function",
      start: 1,
      end: 3,
      signature: "export function helper(): number",
      usedIn: "src/example.ts:5",
    },
  ],
  dependents: [
    {
      path: "src/caller.ts",
      line: 3,
      name: "example",
      enclosing: "caller",
      importsChanged: true,
      rank: 1,
      statement: { start: 2, end: 4 },
      window: "2: const value = example(\n3:   1,\n4: )",
    },
  ],
  tests: ["src/example.test.ts"],
  incomplete: ["time", "partial-clone", "output", "error"],
  unsearched: 1,
  fallback: [
    { kind: "a:unsupported", count: 1 },
    { kind: "a:over-cap", count: 2 },
    { kind: "a:missing", count: 1 },
    { kind: "b:unsupported", count: 1 },
    { kind: "b:over-cap", count: 2 },
    { kind: "b:missing", count: 1 },
    { kind: "c:no-statement", count: 2 },
  ],
}

// VS-30's runtime evidence with every part the <untrusted_runtime_evidence> block can show: a reproducer's head runs,
// failing at an assertion with output, and its base runs, passing; a run the executor stopped; and a head coverage run
// (marked kind="coverage") with a measured file whose uncovered lines compress into ranges, a file whose changed lines
// the report does not list, and a file it has no record of. The caps' "not shown" lines and ellipsis render only past a
// cap, so they are left out. Written out literally, so this file takes only types from runtime.ts.
const CANONICAL_RUNTIME: RuntimeEvidence[] = [
  {
    command: "bun test test/example.test.ts",
    side: "head",
    commit: "1".repeat(40),
    exit: 1,
    ms: 2_000,
    runs: 2,
    failure: "assertion",
    reproducerFor: CANONICAL_FINDING.id,
    output: "Example.",
  },
  {
    command: "bun test test/example.test.ts",
    side: "base",
    commit: "0".repeat(40),
    exit: 0,
    ms: 2_000,
    runs: 2,
    reproducerFor: CANONICAL_FINDING.id,
    output: "Example.",
  },
  {
    command: "bun test",
    side: "head",
    commit: "1".repeat(40),
    exit: 143,
    ms: 120_000,
    runs: 1,
    stopped: "timeout",
    output: "Example.",
  },
  {
    command: "bun test --coverage --coverage-reporter=lcov",
    side: "head",
    commit: "1".repeat(40),
    exit: 0,
    ms: 3_000,
    runs: 1,
    coverage: [
      { path: "src/example.ts", changed: 4, covered: 1, uncovered: [2, 4, 5] },
      { path: "src/types.ts", changed: 0, covered: 0, uncovered: [] },
      { path: "src/other.ts", changed: 0, covered: 0, uncovered: [], unmeasured: true },
    ],
  },
]

const POPULATED_VERIFY: Omit<VerifyPromptInput, "trust"> = {
  head: CANONICAL_INPUT.head,
  uncommitted: true,
  candidates: [CANONICAL_FINDING],
  fixed: [{ ...CANONICAL_PRIOR, reason: "Example." }],
  headFiles: POPULATED_INPUT.headFiles,
}

// The prompts promptsDigest is built from, for its test: for trusted and untrusted reviews, the review and security
// prompts bare and with every input set (full and incremental, with and without nits, a commit and uncommitted
// changes), the verify prompt bare and with every input set, the finalizer and the owner's memory block. A section a key
// enables is rendered only under that key (contract §0.3): under `impact: "graph"`, the review and security prompts
// with every input set and VS-25b's slice are added, and then the same with VS-37a's slice packed in tiers, so the
// default digest stays as it was. Which packing a run used is the eval's variant parameters, not this digest. Under
// `guardrail: "strict"`, promptsDigest adds VS-27a's strict schemas; VS-27c adds the strict task text here, under the key.
// Under `depth: "auto"` with `lenses: "high"`, VS-28's four lens prompts come last, each over the review prompts' inputs
// for both trusts and, under `impact: "graph"` too, with each slice; either key alone adds nothing, as `lenses` runs
// only under an automatic depth. A lens prompt differs from the review prompt only in TASKS, OTHER_CLASSES and its cap
// (prompt.ts), so a lens-only branch added to build() must add the inputs that reach it here. Under `runtime: "ask"`,
// VS-30's trusted instruction and its <untrusted_runtime_evidence> block come last, standalone like the owner's block:
// no prompt builder renders them before the VS-30 executor, whose repro or verify prompt joins here under the key.
// Under `holdback: "secrets"`, VS-34's input-redaction sentence comes after them: the review and security prompts with
// every input set and their inputs marked redacted, for both trusts. The verify and judge prompts carry no sentence.
export function canonicalPrompts(
  keys: Partial<
    Pick<
      ReviewConfig,
      | "impact"
      | "depth"
      | "cards"
      | "lenses"
      | "runtime"
      | "holdback"
      | "guardrail"
      | "scopeGate"
      | "ruleCheck"
      | "verifyEvidence"
      | "diagnostics"
    >
  > = {},
): string[] {
  const gate =
    keys.guardrail === "strict" && keys.scopeGate === "introduced" ? { scopeGate: "introduced" as const } : {}
  const finding = gate.scopeGate ? { ...STRICT_FINDING, scope: "introduced" as const } : STRICT_FINDING
  const certificate =
    keys.guardrail === "strict" && keys.verifyEvidence === "certificate"
      ? { verifyEvidence: "certificate" as const }
      : {}
  const effective = (input: PromptInput): PromptInput => ({
    ...input,
    ...(keys.diagnostics === "offline"
        ? {
            diagnostics: [
              {
                source: "offline-v1" as const,
                rule: "secret-added" as const,
                path: "sample.ts",
                side: "RIGHT" as const,
                line: 1,
              },
            ],
          }
        : {}),
    ...(keys.guardrail === "strict" ? { guardrail: "strict", ...gate } : {}),
    ...(keys.ruleCheck === "strict" ? { ruleCheck: "strict" } : {}),
  })
  const reviewers = (input: PromptInput) => [buildReviewPrompt(effective(input)), buildSecurityPrompt(effective(input))]
  const impact =
    keys.impact === "graph"
      ? [CANONICAL_IMPACT, CANONICAL_IMPACT_TIERS].flatMap((slice) =>
          (["trusted", "untrusted"] as const).flatMap((trust) => {
            const input: PromptInput = { ...POPULATED_INPUT, trust, impact: slice }
            return reviewers(input)
          }),
        )
      : []
  const useLenses = keys.depth === "auto" && keys.lenses === "high"
  const lenses =
    useLenses
      ? REVIEW_LENSES.flatMap((lens) => [
          ...(["trusted", "untrusted"] as const).flatMap((trust) =>
            canonicalInputs(trust).map((input) => buildLensPrompt(effective(input), lens)),
          ),
          ...(keys.impact === "graph" ? [CANONICAL_IMPACT, CANONICAL_IMPACT_TIERS] : []).flatMap((slice) =>
            (["trusted", "untrusted"] as const).map((trust) =>
              buildLensPrompt(effective({ ...POPULATED_INPUT, trust, impact: slice }), lens),
            ),
          ),
        ])
      : []
  return [
    ...(["trusted", "untrusted"] as const).flatMap((trust) => [
      ...canonicalInputs(trust).flatMap(reviewers),
      ...(keys.guardrail === "strict"
        ? [
            buildVerifyPrompt({
              ...certificate,
              ...gate,
              trust,
              guardrail: "strict",
              head: CANONICAL_INPUT.head,
              candidates: [finding],
            }),
            buildVerifyPrompt({
              ...POPULATED_VERIFY,
              ...certificate,
              ...gate,
              trust,
              guardrail: "strict",
              candidates: [finding],
            }),
            buildJudgePrompt({
              ...POPULATED_VERIFY,
              ...certificate,
              trust,
              guardrail: "strict",
              ...gate,
              candidates: [finding],
              checks: [{ id: STRICT_FINDING.id, verdict: "confirmed", reason: "Re-read the cited line." }],
            }),
          ]
        : [
            buildVerifyPrompt({ trust, head: CANONICAL_INPUT.head, candidates: [CANONICAL_FINDING] }),
            buildVerifyPrompt({ ...POPULATED_VERIFY, trust }),
          ]),
    ]),
    buildFinalizePrompt(),
    ownerBlock(["Example."]),
    ...impact,
    ...(keys.cards === "brain"
      ? (["trusted", "untrusted"] as const).flatMap((trust) =>
          [undefined, ...(keys.impact === "graph" ? [CANONICAL_IMPACT, CANONICAL_IMPACT_TIERS] : [])].flatMap(
            (slice) => {
              const input: PromptInput = {
                ...POPULATED_INPUT,
                trust,
                contextCards: ["[drifted] An indexed requirement.", "A scoped context document."],
                ...(slice ? { impact: slice } : {}),
                ...(keys.holdback === "secrets" ? { inputsRedacted: true } : {}),
              }
              return [
                ...reviewers(input),
                ...(useLenses ? REVIEW_LENSES.map((lens) => buildLensPrompt(effective(input), lens)) : []),
              ]
            },
          ),
        )
      : []),
    ...lenses,
    ...(keys.runtime === "ask" ? [RUNTIME_EVIDENCE_INSTRUCTION, runtimeEvidenceBlock(CANONICAL_RUNTIME, [])] : []),
    ...(keys.holdback === "secrets"
      ? (["trusted", "untrusted"] as const).flatMap((trust) => {
          const input: PromptInput = { ...POPULATED_INPUT, trust, inputsRedacted: true }
          return reviewers(input)
        })
      : []),
  ]
}

// The review and security prompts' inputs for one trust, and the lens prompts' under their keys: bare (an untrusted
// review with a head file), incremental, and with every input set (full and incremental, with and without nits, a
// commit and uncommitted changes).
function canonicalInputs(trust: Trust): PromptInput[] {
  const headFiles = trust === "untrusted" ? [{ path: "src/example.ts", text: "", exact: true }] : undefined
  return [
    { ...CANONICAL_INPUT, trust, ...(headFiles ? { headFiles } : {}) },
    { ...CANONICAL_INPUT, trust, mode: "incremental", since: "2".repeat(40) },
    { ...POPULATED_INPUT, trust, nits: true },
    { ...POPULATED_INPUT, trust, nits: false, uncommitted: true },
    { ...POPULATED_INPUT, trust, mode: "incremental", since: "2".repeat(40), nits: true },
    { ...POPULATED_INPUT, trust, mode: "incremental", since: "2".repeat(40), uncommitted: true },
  ]
}

const prompts = new Map<string, string>()

// A digest of the core review prompts and output schemas, built from fixed inputs so it changes only when their text
// does (canonicalPrompts). Memoised per set of prompt keys; with none set it is the digest it has always been. The
// strict schemas (VS-27a) come last, and only under `guardrail: "strict"`, so the digest of every other set of keys
// stays as it was. VS-42's `scopeGate: "introduced"` changes them (the result schema's `pre-existing` drop) only under
// strict, so it joins the memo key only there. VS-44's `verifyEvidence: "certificate"` adds the certificate verify schema
// (verifyCertJsonSchema) after them, also only under strict. VS-28's lens prompts join canonicalPrompts only under
// `depth: "auto"` with `lenses: "high"`, so only that pair joins the memo key. VS-30's runtime block joins only under
// `runtime: "ask"`, and VS-34's input-redaction sentence only under `holdback: "secrets"`. Under "secrets" it also
// digests what the reviewer's tools may read and show (SF-14): the read tool's added denies (CREDENTIAL_FILES, and the
// held paths, which vary by change and so enter as a word) and the tools that redact. That is no prompt text, but it is
// what the model reads through a tool call, and the held paths are denied by the same key: evidence scoped while only
// the payload half applied (SF-13b) therefore no longer matches, and a change to the list moves the digest again.
export function promptsDigest(
  keys: Partial<
    Pick<
      ReviewConfig,
      | "impact"
      | "guardrail"
      | "ruleCheck"
      | "scopeGate"
      | "verifyEvidence"
      | "depth"
      | "cards"
      | "lenses"
      | "runtime"
      | "holdback"
      | "diagnostics"
    >
  > = {},
): string {
  const strict = keys.guardrail === "strict"
  const key = [
    keys.impact === "graph" ? "impact:graph" : "",
    keys.cards === "brain" ? "cards:brain" : "",
    strict ? "guardrail:strict" : "",
    keys.ruleCheck === "strict" ? "ruleCheck:strict" : "",
    strict && keys.scopeGate === "introduced" ? "scopeGate:introduced" : "",
    strict && keys.verifyEvidence === "certificate" ? "verifyEvidence:certificate" : "",
    keys.depth === "auto" && keys.lenses === "high" ? "lenses:high" : "",
    keys.runtime === "ask" ? "runtime:ask" : "",
    keys.holdback === "secrets" ? "holdback:secrets" : "",
    keys.diagnostics === "offline" ? "diagnostics:offline" : "",
  ]
    .filter(Boolean)
    .join(",")
  const cached = prompts.get(key)
  if (cached) return cached
  const schemas = [strictReportJsonSchema(keys), strictResultJsonSchema(keys), verifyCertJsonSchema(keys)].filter(
    (schema) => schema !== undefined,
  )
  const digest = fnv1a64(
    JSON.stringify([
      ...canonicalPrompts(keys),
      REVIEW_REPORT_JSON_SCHEMA,
      VERIFY_JSON_SCHEMA,
      ...schemas,
      ...(keys.holdback === "secrets"
        ? [{ holdbackTools: { readDenies: CREDENTIAL_FILES, held: "denied", redacts: ["read", "grep", "glob"] } }]
        : []),
    ]),
  )
  prompts.set(key, digest)
  return digest
}

// Policy keys that act only beside another setting, as the parser's "ignored without" notes say: `lenses` runs only under
// `depth: "auto"`, so a review under `depth: "fixed"` and `lenses: "high"` is scoped as one without lenses; `scopeGate`
// and `verifyEvidence` act only inside strictSelect, so either one under `guardrail: "off"` is scoped as unset, as
// evidenceScope's prompts digest already scopes them. Dormant until VS-28, VS-42 and VS-44 wiring take the keys off
// UNAPPLIED_REVIEW_KEYS.
const POLICY_ONLY_WITH: Partial<
  Record<(typeof EVIDENCE_POLICY_KEYS)[number], (config: Pick<ReviewConfig, "depth" | "guardrail">) => boolean>
> = {
  lenses: (config) => config.depth === "auto",
  scopeGate: (config) => config.guardrail === "strict",
  verifyEvidence: (config) => config.guardrail === "strict",
}

// Default-stable (contract §0.3): a key with an entry in OPTIONAL_REVIEW_DEFAULTS counts only when set to another value,
// so every digest made before it stays as it was; every other key counts as it always has. A key no runner applies yet
// (UNAPPLIED_REVIEW_KEYS, all optional) reads as absent. A key conditional on another counts only with the
// setting it depends on.
export function policyDigest(settings: Pick<ReviewConfig, (typeof EVIDENCE_POLICY_KEYS)[number]>): string {
  const config = strictReviewConfig(settings)
  return fnv1a64(
    JSON.stringify(
      EVIDENCE_POLICY_KEYS.flatMap((key) => {
        const value =
          UNAPPLIED_REVIEW_KEYS.some((unapplied) => unapplied === key) || POLICY_ONLY_WITH[key]?.(config) === false
            ? undefined
            : config[key]
        if (!Object.hasOwn(OPTIONAL_REVIEW_DEFAULT_OF, key)) return [[key, value]]
        return value === undefined || value === OPTIONAL_REVIEW_DEFAULT_OF[key] ? [] : [[key, value]]
      }),
    ),
  )
}

// `route` is the caller's to set, only when it enforced the route rules; it is never read from the config, so no scope
// claims a zero data retention route that nothing enforced.
export function evidenceScope(input: {
  adapter: EvidenceAdapter
  config: Pick<ReviewConfig, (typeof EVIDENCE_POLICY_KEYS)[number]>
  triage?: string
  route?: "zdr"
  // Set by an engine that can run the pinned offline scanner on this host.
  offlineDiagnostics?: boolean
}): EvidenceScope {
  const requested = input.adapter === "engine" && input.config.diagnostics === "offline"
  const scanning = requested && input.offlineDiagnostics === true
  return {
    adapter: input.adapter,
    pipeline: REVIEW_PIPELINE_REVISION,
    // The impact block and the strict schemas enter the prompts only once a runner applies their key (it leaves
    // UNAPPLIED_REVIEW_KEYS), and VS-42's and VS-44's schema changes only once both their key and strict are applied.
    prompts: promptsDigest({
      ...(input.adapter === "engine" && input.config.cards === "brain" ? { cards: "brain" as const } : {}),
      ...(input.config.ruleCheck === "strict" ? { ruleCheck: "strict" as const } : {}),
      ...(input.adapter === "engine" && input.config.impact === "graph" ? { impact: "graph" as const } : {}),
      ...(input.adapter === "engine" && input.config.guardrail === "strict" ? { guardrail: "strict" as const } : {}),
      ...(input.adapter === "engine" && input.config.guardrail === "strict" && input.config.scopeGate === "introduced"
        ? { scopeGate: "introduced" as const }
        : {}),
      ...(input.adapter === "engine" &&
      input.config.guardrail === "strict" &&
      input.config.verifyEvidence === "certificate"
        ? { verifyEvidence: "certificate" as const }
        : {}),
      // VS-28's lens prompts, only once a runner applies both keys.
      ...(input.adapter === "engine" && input.config.depth === "auto" && input.config.lenses === "high"
        ? { depth: "auto" as const, lenses: "high" as const }
        : {}),
      // VS-30's runtime block, only once the executor applies the key. Whether the scope then counts "ask" or the
      // evidence that actually ran (consent is per run) is the executor's decision.
      ...(input.config.runtime === "ask" && !UNAPPLIED_REVIEW_KEYS.some((key) => key === "runtime")
        ? { runtime: "ask" as const }
        : {}),
      // VS-34's input-redaction sentence (Review.run under "secrets" since SF-13b) and its tool half (SF-14).
      ...(input.config.holdback === "secrets" || requested ? { holdback: "secrets" as const } : {}),
      ...(scanning ? { diagnostics: "offline" as const } : {}),
    }),
    // Graph context, the trivial proof and the strict guardrail are applied only by the engine.
    policy: policyDigest(
      input.adapter === "desktop"
        ? { ...input.config, largeChanges: "skip", depth: "fixed", lenses: "off", cards: "off", trivial: "review", impact: "grep", guardrail: "off", diagnostics: "off" }
        : requested
          ? { ...input.config, holdback: "secrets", diagnostics: scanning ? "offline" : "off" }
          : input.config,
    ),
    ...(input.triage ? { triage: input.triage } : {}),
    ...(input.route ? { route: input.route } : {}),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Model identity

// A router or preset: OpenRouter may answer each request with another model (its own routers, such as the free router
// and openrouter/auto, and `@preset/` names), so no single evaluation can describe what answers. The same rule
// free-model-catalog applies to requests.
export function routedModel(model: string) {
  const slash = model.indexOf("/")
  return slash > 0 && openRouterModelRouting(undefined, model.slice(slash + 1)).length > 0
}

// Another route or provider to a certified model is found with the eval's sameModel (eval.ts). It errs towards "same",
// which here only ever says that a certificate of another route does not cover this one; it never certifies.

// ---------------------------------------------------------------------------------------------------------------
// Certificates

const MODEL = /^[^/\s]+\/\S+$/
const SHA256 = /^sha256:[0-9a-f]{64}$/
const FNV = /^[0-9a-f]{16}$/
const DAY_MS = 24 * 60 * 60 * 1000

// Everything wrong with a certificate; empty when it can apply. A certificate with any problem never certifies.
export function certificateProblems(value: unknown): string[] {
  const cert = record(value)
  if (!cert) return ["the certificate is not an object"]
  const evaluation = record(cert.evaluation)
  const approved = record(cert.approved)
  const text = (item: unknown) => typeof item === "string" && item.trim() !== ""
  const adapters = Array.isArray(cert.adapters) ? cert.adapters : undefined
  const approvedOn = date(approved?.date)
  const expires = date(cert.expires)
  const collected = date(evaluation?.collected)
  return [
    ...(cert.version === 1 ? [] : ["version must be 1"]),
    ...(text(cert.id) ? [] : ["id must be text"]),
    ...(typeof cert.model === "string" && MODEL.test(cert.model) ? [] : ['model must be an exact "provider/model"']),
    ...(typeof cert.model === "string" && routedModel(cert.model)
      ? ["model is a router or preset, which may answer with another model, so it cannot be certified"]
      : []),
    ...(cert.variant === undefined || text(cert.variant) ? [] : ["variant must be text when set"]),
    ...(cert.triage === undefined || (typeof cert.triage === "string" && MODEL.test(cert.triage))
      ? []
      : ['triage must be a "provider/model" when set']),
    ...(cert.route === undefined || cert.route === "zdr" ? [] : ['route must be "zdr" when set']),
    ...(adapters?.length &&
    adapters.every((item) => ADAPTERS.includes(item as EvidenceAdapter)) &&
    new Set(adapters).size === adapters.length
      ? []
      : ['adapters must list "engine" or "desktop", each once']),
    ...(Number.isInteger(cert.pipeline) && (cert.pipeline as number) > 0 ? [] : ["pipeline must be a revision"]),
    ...(typeof cert.prompts === "string" && FNV.test(cert.prompts) ? [] : ["prompts must be a promptsDigest()"]),
    ...(typeof cert.policy === "string" && FNV.test(cert.policy) ? [] : ["policy must be a policyDigest()"]),
    ...(!evaluation
      ? ["evaluation must name the report, manifest, split, decision, gate and collection date"]
      : [
          ...(typeof evaluation.report === "string" && SHA256.test(evaluation.report)
            ? []
            : ["evaluation.report must be the report's sha256: digest"]),
          ...(typeof evaluation.manifest === "string" && SHA256.test(evaluation.manifest)
            ? []
            : ["evaluation.manifest must be the frozen manifest's sha256: digest"]),
          ...(evaluation.split === "held-out" ? [] : ["evaluation.split must be held-out"]),
          ...(text(evaluation.decision) ? [] : ["evaluation.decision must name the gate decision"]),
          ...(text(evaluation.gate) ? [] : ["evaluation.gate must be the gate config's digest"]),
          ...(collected === undefined ? ["evaluation.collected must be a YYYY-MM-DD date"] : []),
          ...(evaluation.vector === undefined || text(evaluation.vector) ? [] : ["evaluation.vector must be text"]),
        ]),
    ...(approved?.by === "owner" ? [] : ["approved.by must be owner"]),
    ...(approvedOn === undefined ? ["approved.date must be a YYYY-MM-DD date"] : []),
    ...(approvedOn !== undefined && collected !== undefined && approvedOn < collected
      ? ["approved.date is before the results were collected"]
      : []),
    ...(expires === undefined ? ["expires must be a YYYY-MM-DD date"] : []),
    ...(expires !== undefined && approvedOn !== undefined && expires <= approvedOn
      ? ["expires must be after approved.date"]
      : []),
    ...(expires !== undefined && approvedOn !== undefined && expires - approvedOn > MAX_CERTIFICATE_DAYS * DAY_MS
      ? [`expires must be at most ${MAX_CERTIFICATE_DAYS} days after approved.date`]
      : []),
  ]
}

// A certificate from a report whose gate made a passing release decision, with the scope every candidate run was
// replayed in. It says what is wrong instead when the report or the scopes cannot support one. The owner's approval
// and the expiry are the caller's: nothing here approves.
export function certify(input: {
  id: string
  report: Pick<Report, "split" | "frozen" | "gate" | "decision" | "problems">
  reportDigest: string // "sha256:<hex>" of the report file
  manifest: string // the manifest's freeze digest
  collected: string
  scopes: readonly EvidenceScope[] // of the candidate's runs, from their replay artifacts
  variant?: string
  vector?: string
  approved: ModelCertificate["approved"]
  expires: string
}): { certificate?: ModelCertificate; problems: string[] } {
  const decision = input.report.decision
  const first = input.scopes[0]
  const problems = [
    ...(decision ? [] : ["the report has no gate decision"]),
    ...(decision && decision.outcome !== "pass" ? [`the gate's outcome is ${decision.outcome}, not pass`] : []),
    ...(decision && !decision.release.eligible
      ? [`the report is not a release decision: ${decision.release.reasons.join("; ")}`]
      : []),
    ...(input.report.frozen ? [] : ["the manifest's held-out labels are not frozen"]),
    ...(input.report.problems.length ? [`the report lists ${input.report.problems.length} problem(s)`] : []),
    ...(first ? [] : ["no replay scope was given for the candidate's runs"]),
    ...(first &&
    input.scopes.some(
      (scope) =>
        scope.pipeline !== first.pipeline ||
        scope.prompts !== first.prompts ||
        scope.policy !== first.policy ||
        scope.triage !== first.triage,
    )
      ? ["the candidate's runs were replayed under different pipelines, prompts, settings or triage models"]
      : []),
    ...(first && input.scopes.some((scope) => scope.route !== first.route)
      ? ["the candidate's runs were replayed under different privacy routes"]
      : []),
  ]
  if (!decision || !first) return { problems }
  const certificate: ModelCertificate = {
    version: 1,
    id: input.id,
    model: decision.candidate.model,
    ...(input.variant ? { variant: input.variant } : {}),
    ...(first.triage ? { triage: first.triage } : {}),
    ...(first.route ? { route: first.route } : {}),
    adapters: ADAPTERS.filter((adapter) => input.scopes.some((scope) => scope.adapter === adapter)),
    pipeline: first.pipeline,
    prompts: first.prompts,
    policy: first.policy,
    evaluation: {
      report: input.reportDigest,
      manifest: input.manifest,
      split: input.report.split ?? "",
      decision: decision.decision,
      gate: input.report.gate.digest,
      collected: input.collected,
      ...(input.vector ? { vector: input.vector } : {}),
    },
    approved: input.approved,
    expires: input.expires,
  }
  const all = [...problems, ...certificateProblems(certificate)]
  return all.length ? { problems: all } : { certificate, problems: [] }
}

// ---------------------------------------------------------------------------------------------------------------
// Assessment

export function assessReview(input: {
  review: ModelSubject
  triage?: ModelSubject
  scope: EvidenceScope
  served?: readonly string[] // every model a reply in the review came from
  now: number
  certificates?: readonly ModelCertificate[]
}): ReviewEvidence {
  const certificates = (input.certificates ?? MODEL_EVIDENCE).filter((cert) => certificateProblems(cert).length === 0)
  const chosen = new Set([input.review.model, ...(input.triage ? [input.triage.model] : [])])
  const unexpected = [...new Set((input.served ?? []).filter((name) => !chosen.has(name)))]
  const review = assessModel(input.review, input.scope, certificates, input.now)
  const models: ModelEvidence[] = [
    unexpected.length && review.status === "certified" ? { ...review, status: "rerouted", rerouted: "served" } : review,
  ]
  if (input.triage) {
    // A certificate covers its pipeline's triage model with it (scope.triage), so the cheaper model has no evaluation of
    // its own: it is retired, a router, or as covered as the review model is.
    const own = intrinsic(input.triage)
    models.push({
      role: "triage",
      subject: input.triage,
      mayTrain: mayTrain(input.triage),
      ...(own ?? { status: models[0]!.status === "certified" ? "certified" : "unvetted" }),
    })
  }
  return { models, unexpected }
}

function assessModel(
  subject: ModelSubject,
  scope: EvidenceScope,
  certificates: readonly ModelCertificate[],
  now: number,
): ModelEvidence {
  const base = { role: "review" as const, subject, mayTrain: mayTrain(subject) }
  const own = intrinsic(subject)
  if (own) return { ...base, ...own }
  const exact = certificates.filter((cert) => cert.model === subject.model)
  if (!exact.length) {
    const other = certificates.find((cert) => sameModel(cert.model, subject.model))
    return other
      ? { ...base, status: "rerouted", rerouted: "route", certificate: other.id, evaluated: other.model }
      : { ...base, status: "unvetted" }
  }
  const checked = exact
    .map((cert) => ({ cert, changed: changes(cert, subject, scope), expired: now >= date(cert.expires)! }))
    // The certificate that applies, else the closest: fewest changes, then not expired, then the latest approved.
    .toSorted(
      (a, b) =>
        a.changed.length - b.changed.length ||
        Number(a.expired) - Number(b.expired) ||
        b.cert.approved.date.localeCompare(a.cert.approved.date),
    )
  const best = checked[0]!
  if (best.changed.length) return { ...base, status: "stale", certificate: best.cert.id, changed: best.changed }
  if (best.expired) return { ...base, status: "expired", certificate: best.cert.id, expires: best.cert.expires }
  return { ...base, status: "certified", certificate: best.cert.id }
}

function intrinsic(subject: ModelSubject): Pick<ModelEvidence, "status" | "rerouted"> | undefined {
  if (subject.status === "deprecated") return { status: "retired" }
  if (routedModel(subject.model)) return { status: "rerouted", rerouted: "router" }
  return undefined
}

function changes(cert: ModelCertificate, subject: ModelSubject, scope: EvidenceScope): ScopeChange[] {
  return [
    ...(cert.adapters.includes(scope.adapter) ? [] : ["adapter" as const]),
    ...(cert.pipeline === scope.pipeline ? [] : ["pipeline" as const]),
    ...(cert.prompts === scope.prompts ? [] : ["prompts" as const]),
    ...(cert.policy === scope.policy ? [] : ["policy" as const]),
    ...(cert.triage === scope.triage ? [] : ["triage" as const]),
    ...(cert.variant === subject.variant ? [] : ["variant" as const]),
    ...(cert.route === scope.route ? [] : ["route" as const]),
  ]
}

function mayTrain(subject: ModelSubject) {
  return freeModelMayTrain(subject)
}

// ---------------------------------------------------------------------------------------------------------------
// Notes

const CHANGE_WORDS: Record<ScopeChange, string> = {
  adapter: "another review runner",
  pipeline: "an earlier review pipeline",
  prompts: "other review prompts",
  policy: "other review settings",
  triage: "another triage model, or none",
  variant: "another variant of the model",
  route: "another privacy setting",
}

// One paragraph per model that has something to say: what the evidence is, whether its provider may train on the code
// it is sent, and why it was used. A certified model with nothing else to say gets none, so no note ever claims review
// quality. `choice: false` leaves out why it was used, for a surface that already says so.
export function modelEvidenceNotes(evidence: ReviewEvidence, options: { choice?: boolean } = {}): string[] {
  const review = evidence.models[0]
  const notes = evidence.models.flatMap((entry) => {
    const name = codeSpan(entry.subject.model)
    const sentences = [
      ...(entry.role === "review" || entry.status === "retired" || entry.status === "rerouted"
        ? statusSentences(entry, name)
        : []),
      ...(entry.mayTrain
        ? [
            `${name} is labelled "${FREE_MODEL_TRAINING_LABEL}": its provider may log the code it is sent and use it to train models. Don't use it for private code.`,
          ]
        : []),
    ]
    if (!sentences.length) return []
    const choice = options.choice === false ? undefined : entry.subject.choice
    return [
      [
        ...sentences,
        ...(choice
          ? [
              choice.explicit
                ? `Vector used it because ${choice.setting} names it, and does not switch a chosen model.`
                : `${capitalize(choice.unset ?? `no ${entry.role} model is set`)}, so Vector used ${choice.setting}.`,
            ]
          : []),
      ].join(" "),
    ]
  })
  return [
    ...notes,
    ...(evidence.unexpected.length && review
      ? [
          `Replies in this review came from ${evidence.unexpected.map(codeSpan).join(", ")}, which it did not choose${review.status === "rerouted" && review.rerouted === "served" ? `, so the VectorScope evaluation of ${codeSpan(review.subject.model)} does not cover them` : ""}.`,
        ]
      : []),
  ]
}

function statusSentences(entry: ModelEvidence, name: string): string[] {
  const id = entry.certificate ? ` (${codeSpan(entry.certificate)})` : ""
  switch (entry.status) {
    case "certified":
      return []
    case "unvetted":
      return [
        `${name} has no VectorScope evaluation on record, so how well it reviews is unmeasured.`,
        // "Does not train" only from Vector's reviewed record; a free model without one is only free.
        ...(entry.subject.free
          ? [
              entry.subject.freeModel?.dataPolicy === "no-training"
                ? "Being free, and from a provider that does not train on prompts, is not evidence of review quality."
                : "Being free is not evidence of review quality.",
            ]
          : []),
      ]
    case "expired":
      return [`The VectorScope evaluation of ${name} on record${id} expired on ${entry.expires} and no longer applies.`]
    case "stale":
      return [
        `The VectorScope evaluation of ${name} on record${id} was made with ${joinWords((entry.changed ?? []).map((change) => CHANGE_WORDS[change]))}, so it does not apply here.`,
      ]
    case "retired":
      return [`${name} is retired by its provider, so no evaluation applies to it. Choose a current model.`]
    case "rerouted":
      if (entry.rerouted === "router")
        return [
          `${name} is a router: each request may be answered by a different model, so no evaluation applies to it.`,
        ]
      if (entry.rerouted === "route")
        return [
          `${name} has no VectorScope evaluation of its own. The one on record${id} is of ${codeSpan(entry.evaluated ?? "")}, which may be the same model through another provider or route, and does not cover ${name}.`,
        ]
      return []
  }
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("")
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
}

// Milliseconds at the start of a YYYY-MM-DD day in UTC, or undefined for anything else.
function date(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value) ? time : undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}
