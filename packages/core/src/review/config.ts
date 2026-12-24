// `.vector/review.json` with its environment overrides, and the plain-English rules in `.vector/review.md`. Parsing
// is lenient: bad input falls back to the defaults and becomes a warning for the run log, never an error on the pull
// request. Pure and browser-safe.

import { minimatch } from "minimatch"
export { instructionPathExcluded } from "./instruction-path"
import { NOT_A_NAME, projectProblem, readZdrAttestation, regionProblem } from "./privacy"
import {
  DEFAULT_REVIEW_CONFIG,
  OPTIONAL_REVIEW_DEFAULT_OF,
  SEVERITIES,
  SHARED_VERIFY_DEFAULT,
  UNAPPLIED_REVIEW_KEYS,
  type ReviewConfig,
  type Trigger,
  type ZdrAttestedEntry,
} from "./types"

// The desktop accepts a diff and checkout files, without immutable base and head blob reads for strict verification.
export const DESKTOP_CARDS_NOTICE = "Brain context cards are available in local CLI reviews. Desktop reviews omit them."
export const DESKTOP_STRICT_NOTICE =
  'Desktop reviews use ordinary finding selection. The engine review supports "guardrail": "strict".'

export const DESKTOP_DIAGNOSTICS_NOTICE = "Offline diagnostics did not run. They require a Linux engine review."

export const REVIEW_CONFIG_PATH = ".vector/review.json"
export const REVIEW_RULES_PATHS = [".vector/review.md", ".vector/REVIEW.md"] as const
export const MAX_RULES_BYTES = 16 * 1024

type Parsed = { value: unknown; note?: string } | undefined
type Field = { parse: (value: unknown) => Parsed; expected: string }

const bool: Field = {
  parse: (value) => (typeof value === "boolean" ? { value } : undefined),
  expected: "true or false",
}

function oneOf(values: readonly string[]): Field {
  return {
    parse: (value) => (typeof value === "string" && values.includes(value) ? { value } : undefined),
    expected: values.map((item) => `"${item}"`).join(", "),
  }
}

function number(opts: { min: number; max?: number; integer?: boolean }): Field {
  const max = opts.max ?? Infinity
  return {
    parse: (value) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return undefined
      const rounded = opts.integer ? Math.round(value) : value
      const clamped = Math.min(max, Math.max(opts.min, rounded))
      return { value: clamped, note: clamped === value ? undefined : `${value} is out of range; using ${clamped}` }
    },
    expected: max === Infinity ? `a number of at least ${opts.min}` : `a number from ${opts.min} to ${max}`,
  }
}

const strings: Field = {
  parse: (value) => {
    if (!Array.isArray(value)) return undefined
    const kept = value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    return {
      value: kept.map((item) => item.trim()),
      note: kept.length === value.length ? undefined : "entries that are not text were dropped",
    }
  },
  expected: "a list of strings",
}

const model: Field = {
  parse: (value) =>
    typeof value === "string" && /^[^/\s]+\/\S+$/.test(value.trim()) ? { value: value.trim() } : undefined,
  expected: 'a "provider/model" string',
}

const paths: Field = {
  parse: (value) => {
    if (!Array.isArray(value)) return undefined
    const kept = value.filter(
      (item): item is { path: string; instructions: string } =>
        !!item &&
        typeof item === "object" &&
        typeof item.path === "string" &&
        item.path.trim() !== "" &&
        typeof item.instructions === "string",
    )
    return {
      value: kept.map((item) => ({ path: item.path.trim(), instructions: item.instructions })),
      note: kept.length === value.length ? undefined : 'entries without a "path" and "instructions" were dropped',
    }
  },
  expected: 'a list of { "path", "instructions" } objects',
}

// How privacy.ts reads the entries for one route, as the notes on a shared ID state it.
const STRICTEST = "the strictest of every entry that attests a route applies, whatever its ID"

// Provider IDs and model server hosts (privacy.ts reads them), as text or as VS-33's attestation objects, in one pass
// that keeps their order. Text with a scheme, path, user or space, such as a URL, names neither, so it is dropped: a
// server is written as its host alone, for every port, or with one port. An object privacy.ts's readZdrAttestation
// cannot read is dropped with its reason, naming the entry by its `id`, or by its place when that is unreadable, and
// never echoing the rest of it (a `project` can be an account ID in a public run log). A list of text alone gives
// exactly the value it gave before VS-33, and the notes too, but for a Google Vertex or Azure entry (projectProblem).
const attestations: Field = {
  parse: (value) => {
    if (!Array.isArray(value)) return undefined
    const read = value.map((item, index) => attestedEntry(item, index))
    const kept = read.flatMap((item) => (item.entry === undefined ? [] : [item.entry]))
    const named = read.flatMap((item) => item.named ?? [])
    const idOf = (entry: ZdrAttestedEntry) => (typeof entry === "string" ? entry : entry.id)
    // privacy.ts applies the strictest of every entry that attests a route, whatever its ID, so an object beside text
    // accepts no more. Without a model this cannot tell which entries attest the same route, so it notes only an ID an
    // object shares (an `openai` object beside the text "api.openai.com" gets none), and the note states the wider rule.
    const shared = [...new Set(kept.flatMap((entry) => (typeof entry === "string" ? [] : [entry.id])))].filter(
      (id) => kept.filter((entry) => idOf(entry) === id).length > 1,
    )
    const notes = [
      read.some((item) => item.notText) ? "entries that are not text were dropped" : undefined,
      named.length
        ? `${named.map((item) => JSON.stringify(item)).join(", ")} ${named.length === 1 ? "names" : "name"} neither a provider ID nor a host, so ${named.length === 1 ? "it was" : "they were"} dropped; write a server as its host, such as "gpu-box:8080"`
        : undefined,
      ...read.flatMap((item) => item.problem ?? []),
      ...kept.flatMap((entry) => {
        const problem = typeof entry === "string" ? undefined : regionProblem(entry)
        return typeof entry !== "string" && problem ? [`the entry for ${JSON.stringify(entry.id)} ${problem}`] : []
      }),
      ...kept.flatMap((entry) => {
        const problem = projectProblem(entry)
        return problem ? [`the entry for ${JSON.stringify(idOf(entry))} ${problem}`] : []
      }),
      ...shared.map((id) =>
        kept.includes(id)
          ? `${JSON.stringify(id)} is also listed as text, which accepts no "extendedCache", and ${STRICTEST}`
          : `${JSON.stringify(id)} is listed more than once, and ${STRICTEST}`,
      ),
    ].filter((note) => note !== undefined)
    return { value: kept, note: notes.length ? notes.join("; ") : undefined }
  },
  expected: "a list of provider IDs and model server hosts",
}

// One item of `zdrAttested`: text, kept trimmed unless it names neither a provider ID nor a host; an attestation
// object, kept as readZdrAttestation reads it; or anything else, which is not text.
function attestedEntry(
  item: unknown,
  index: number,
): { entry?: ZdrAttestedEntry; notText?: true; named?: string; problem?: string } {
  if (typeof item === "string") {
    const text = item.trim()
    if (!text) return { notText: true }
    return NOT_A_NAME.test(text) ? { named: text } : { entry: text }
  }
  if (typeof item !== "object" || item === null || Array.isArray(item)) return { notText: true }
  const read = readZdrAttestation(item, true)
  if ("attestation" in read) return { entry: read.attestation }
  const subject = read.id === undefined ? `entry ${index + 1}` : `the entry for ${JSON.stringify(read.id)}`
  return { problem: `${subject} ${read.problem}, so it was dropped` }
}

// Keys whose sources are tagged (contract §1.1, invariant I-2). parseReviewConfig reads none of them: review.json's
// copy is an unknown key and the environment's is not read, so no surface takes "zdr" or "secrets" before it enforces
// it. mergeReviewConfig is their only reader.
// - Raise-only: each level is stricter than the one before. Any source may raise the key and none may lower it, and a
//   value that is not a level reads as the strictest. VS-34's `holdback` (addendum A §1) is the strictest of the global
//   config, review.json and REVIEW_HOLDBACK, as `privacy` is. The global source is the user config's hidden `review`
//   block since SF-15 (core v1/config/review.ts). Review.run applies holdback's payload half since SF-13b and the
//   reviewer's read and grep tools since SF-14, and the desktop runner both halves since SF-15.
const RAISE_ONLY = {
  privacy: { levels: ["standard", "zdr"], env: "REVIEW_PRIVACY" },
  holdback: { levels: ["off", "secrets"], env: "REVIEW_HOLDBACK" },
} as const satisfies Partial<Record<keyof ReviewConfig, { levels: readonly string[]; env: string }>>
// - Trusted-only: read from the surface's trusted source alone, never from the working tree or the environment. This
//   holds for `zdrAttested`'s attestation objects (VS-33) as for its text entries, and for VS-30's `runtime`.
const TRUSTED_ONLY = {
  diagnostics: oneOf(["off", "offline"]),
  ruleCheck: oneOf(["off", "strict"]),
  zdrAttested: attestations,
  runtime: oneOf(["off", "ask"]),
} satisfies Partial<Record<keyof ReviewConfig, Field>>

export type SourcedReviewKey = keyof typeof RAISE_ONLY | keyof typeof TRUSTED_ONLY
export const SOURCED_REVIEW_KEYS = Object.keys({ ...RAISE_ONLY, ...TRUSTED_ONLY }) as readonly SourcedReviewKey[]
type PlainKey = Exclude<keyof ReviewConfig, SourcedReviewKey>

const FIELDS: Record<PlainKey, Field> = {
  incremental: bool,
  minSeverity: oneOf(SEVERITIES),
  minConfidence: number({ min: 0, max: 1 }),
  maxComments: number({ min: 0, max: 50, integer: true }),
  maxCommentsPerPr: number({ min: 0, integer: true }),
  suggestions: bool,
  replyOnFix: bool,
  security: oneOf(["auto", "always", "off"]),
  verify: oneOf(["blocking", "all", "off"]),
  verifyPolicy: oneOf(["legacy", "shared"]),
  modelEvidence: oneOf(["off", "warn"]),
  trivial: oneOf(["review", "skip"]),
  impact: oneOf(["grep", "graph"]),
  cards: oneOf(["off", "brain"]),
  guardrail: oneOf(["off", "strict"]),
  scopeGate: oneOf(["off", "introduced"]),
  verifyEvidence: oneOf(["off", "certificate"]),
  depth: oneOf(["fixed", "auto"]),
  lenses: oneOf(["off", "high"]),
  failOn: oneOf(["never", "blocking"]),
  ignore: strings,
  ignoreDefaults: bool,
  skipAuthors: strings,
  skipLabels: strings,
  skipBranches: strings,
  largeChanges: oneOf(["skip", "batch"]),
  maxFiles: number({ min: 1, integer: true }),
  maxChangedLines: number({ min: 1, integer: true }),
  // diffBudgetChars never goes below 8,000 characters, so a lower cap would do nothing.
  maxDiffChars: number({ min: 8_000, integer: true }),
  maxSteps: number({ min: 1, max: 200, integer: true }),
  maxCostUsd: number({ min: 0 }),
  maxCostUsdPerPr: number({ min: 0 }),
  maxCostUsdPerMonth: number({ min: 0 }),
  maxInputTokens: number({ min: 0, integer: true }),
  timeoutMinutes: number({ min: 1, max: 120 }),
  model,
  triageModel: model,
  panel: bool,
  judgeModel: model,
  nits: bool,
  paths,
}

// Settings the workflow now owns. They get their own warning instead of "unknown key".
const RETIRED: Record<string, string> = {
  auto: '"auto" is no longer read: whether reviews run on every pull request is set in .github/workflows/vector.yml. Run `vector github install` again to change it.',
  drafts:
    '"drafts" is no longer read: to review drafts, delete the `draft == false` line in .github/workflows/vector.yml.',
}

const ENV: { name: string; key: PlainKey; kind: "number" | "text" }[] = [
  { name: "REVIEW_CARDS", key: "cards", kind: "text" },
  { name: "REVIEW_MIN_SEVERITY", key: "minSeverity", kind: "text" },
  { name: "REVIEW_MIN_CONFIDENCE", key: "minConfidence", kind: "number" },
  { name: "REVIEW_MAX_COMMENTS", key: "maxComments", kind: "number" },
  { name: "REVIEW_SECURITY", key: "security", kind: "text" },
  { name: "REVIEW_VERIFY", key: "verify", kind: "text" },
  { name: "REVIEW_VERIFY_POLICY", key: "verifyPolicy", kind: "text" },
  { name: "REVIEW_MODEL_EVIDENCE", key: "modelEvidence", kind: "text" },
  { name: "REVIEW_TRIVIAL", key: "trivial", kind: "text" },
  { name: "REVIEW_IMPACT", key: "impact", kind: "text" },
  { name: "REVIEW_GUARDRAIL", key: "guardrail", kind: "text" },
  { name: "REVIEW_DEPTH", key: "depth", kind: "text" },
  { name: "REVIEW_LENSES", key: "lenses", kind: "text" },
  { name: "REVIEW_FAIL_ON", key: "failOn", kind: "text" },
  { name: "REVIEW_MAX_COST_USD", key: "maxCostUsd", kind: "number" },
  { name: "REVIEW_MAX_COST_USD_PER_PR", key: "maxCostUsdPerPr", kind: "number" },
  { name: "REVIEW_MAX_COST_USD_PER_MONTH", key: "maxCostUsdPerMonth", kind: "number" },
  { name: "REVIEW_MAX_INPUT_TOKENS", key: "maxInputTokens", kind: "number" },
  { name: "REVIEW_TIMEOUT_MINUTES", key: "timeoutMinutes", kind: "number" },
]

// Keys parsed before any runner applies them (UNAPPLIED_REVIEW_KEYS), so a value that would change a review says it
// does not yet. Keyed by that list, so a key cannot join or leave it without its warning.
const UNAPPLIED: Record<
  (typeof UNAPPLIED_REVIEW_KEYS)[number],
  { applies: (config: ReviewConfig) => boolean; warning: string }
> = {
  // A sourced key (TRUSTED_ONLY): settle never sees it, so mergeReviewConfig gives this warning.
  runtime: {
    applies: (config) => config.runtime === "ask",
    warning: '"runtime": "ask" is not applied yet: no runtime checks run, and --checks works as before.',
  },
}

function assign(config: ReviewConfig, key: PlainKey, value: unknown, label: string, warnings: string[]) {
  const parsed = FIELDS[key].parse(value)
  if (!parsed) {
    warnings.push(
      `${label} must be ${FIELDS[key].expected}; using ${JSON.stringify(config[key] ?? OPTIONAL_REVIEW_DEFAULT_OF[key])}.`,
    )
    return
  }
  if (parsed.note) warnings.push(`${label}: ${parsed.note}.`)
  if (key === "largeChanges" && parsed.value === "skip") {
    delete config.largeChanges
    return
  }
  Object.assign(config, { [key]: parsed.value })
}

// The verify policy the passes in parseReviewConfig will settle on: a valid REVIEW_VERIFY_POLICY, then a valid
// "verifyPolicy" in review.json, then the default.
function verifyPolicyOf(
  source: Record<string, unknown> | undefined,
  env: Record<string, string | undefined>,
): ReviewConfig["verifyPolicy"] {
  const parse = (value: unknown) => FIELDS.verifyPolicy.parse(value)?.value as ReviewConfig["verifyPolicy"] | undefined
  const raw = env.REVIEW_VERIFY_POLICY?.trim()
  return (
    (raw ? parse(raw.toLowerCase()) : undefined) ??
    (source && Object.hasOwn(source, "verifyPolicy") ? parse(source.verifyPolicy) : undefined) ??
    DEFAULT_REVIEW_CONFIG.verifyPolicy
  )
}

function readJson(text: string | undefined, warnings: string[]): Record<string, unknown> | undefined {
  if (text === undefined) return undefined
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""))
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    warnings.push(`${REVIEW_CONFIG_PATH} is not valid JSON (${reason}); using the defaults.`)
    return undefined
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    warnings.push(`${REVIEW_CONFIG_PATH} must hold a JSON object; using the defaults.`)
    return undefined
  }
  return value as Record<string, unknown>
}

// Precedence: environment variables, then review.json, then DEFAULT_REVIEW_CONFIG. `json` is the file's text, or
// undefined when there is none. REVIEW_AUTO_MODEL applies to automatic runs only, so pass the trigger.
export function parseReviewConfig(
  input: { json?: string; env?: Record<string, string | undefined>; trigger?: Trigger } = {},
): { config: ReviewConfig; warnings: string[] } {
  const warnings: string[] = []
  // The GitHub job still uses this entry point with an automatic or command trigger. Local replays of those
  // triggers use mergeReviewConfig and supply their actual surface.
  const config = settle(
    readJson(input.json, warnings),
    input.env ?? {},
    input.trigger,
    warnings,
    input.trigger === "auto" || input.trigger === "command",
  )
  return { config, warnings }
}

/**
 * Review settings from sources tagged with where each comes from (contract §1.1). `vector review`, the local review
 * service (through the CLI's executeLocalReview) and the eval's replay call it on "local" from VS-23b, which enforces
 * the route rules there. Since VS-23d (SF-15) the CLI and the local service pass the user config's hidden `review`
 * block as `global`, the engine server reads that block alone for the review sessions it holds (engine
 * review/route.ts serverPolicy), and the desktop calls this too, with the block the engine's global config route
 * returns. The eval's replay passes none: an operator's own settings never change a replay. The GitHub job (SF-37) and
 * connect's consent preview still read parseReviewConfig, which ignores the keys below.
 * - `surface`: "local" for the CLI, the desktop and the eval's replay entry point; "github" for the CI job.
 * - `global`: the user global config's `review` block (core v1/config/review.ts), read loosely.
 * - `json`: the review.json read at the base, in the working tree, or at a service-pinned non-base snapshot. `privacyOnly` is the
 *   desktop's base blob when a pull request changes review.json: it may raise the raise-only keys (`privacy`, VS-34's
 *   `holdback`), and every other key keeps today's defaults there.
 *
 * Every key outside RAISE_ONLY and TRUSTED_ONLY is read exactly as parseReviewConfig reads it. `privacy` is the
 * strictest of the global config, review.json and REVIEW_PRIVACY, and a review.json that cannot be read but mentions it
 * counts as "zdr". VS-34's `holdback` is the strictest of the global config, review.json and REVIEW_HOLDBACK in the
 * same way ("secrets" for one that cannot be read but mentions it); Review.run applies it to the prompt since SF-13b
 * and to the reviewer's read and grep tools since SF-14, so it gives no warning. No pull request text is a source of
 * either, and a pull request's own review.json can only raise them. `zdrAttested` and VS-30's `runtime` come from the trusted source alone: the global config on "local"
 * (your own branch can hold other people's commits), review.json at the base on "github" (a pull request can edit the
 * workflow and its environment). Neither has an environment variable, and a value from any other source is ignored with
 * a warning. `zdrAttested`'s entries are text or VS-33's attestation objects (`{ id, operator, project?, region?,
 * extendedCache?, verify?, attestedAt? }`, read by privacy.ts's readZdrAttestation); an entry that is neither, or an
 * object that cannot be read, is dropped with a warning. `runtime` is "off" or "ask", and "ask" warns that it is not
 * applied yet (UNAPPLIED_REVIEW_KEYS); whether a review may run checks at all (consent, `--pr`, CI) stays the VS-30
 * executor's decision. No sourced key is set when it has its default, so with all of them unset the result is
 * parseReviewConfig's.
 */
export function mergeReviewConfig(input: {
  surface: "local" | "github"
  global?: Partial<Record<SourcedReviewKey, unknown>>
  json?: { at: "base" | "working-tree" | "snapshot"; text: string | undefined; privacyOnly?: boolean }
  env?: Record<string, string | undefined>
  trigger?: Trigger
}): { config: ReviewConfig; warnings: string[] } {
  const warnings: string[] = []
  const env = input.env ?? {}
  const text = input.json?.text
  const source = readJson(text, warnings)
  // A gate can only come from the base blob, explicitly identified by the caller. Leave the old decoder
  // and REVIEW_FAIL_ON untouched for their existing values; neither can activate or lower this gate.
  const gated = input.json?.at === "base" && !input.json.privacyOnly && source?.failOn === "blocking-or-incomplete"
  const config = settle(
    input.json?.privacyOnly || !source
      ? undefined
      : Object.fromEntries(
          Object.entries(source).filter(
            ([key]) => !(gated && key === "failOn") && !SOURCED_REVIEW_KEYS.some((item) => item === key),
          ),
        ),
    env,
    input.trigger,
    warnings,
    input.surface === "github",
  )
  if (gated) config.failOn = "blocking-or-incomplete"
  const sources: {
    values: Record<string, unknown> | undefined
    trusted: (key: string) => boolean
    label: (key: string) => string
  }[] = [
    {
      values: input.global,
      trusted: () => input.surface === "local",
      label: (key) => `review.${key} in the global config`,
    },
    {
      values: source,
      // The desktop's base blob may raise the raise-only keys and nothing else, so it is never the trusted source.
      trusted: (key) =>
        input.json?.at === "base" &&
        !input.json.privacyOnly &&
        (input.surface === "github" || key === "ruleCheck" || key === "diagnostics"),
      label: (key) => `${REVIEW_CONFIG_PATH}: "${key}"`,
    },
  ]
  const given = (values: Record<string, unknown> | undefined, key: string) =>
    !!values && Object.hasOwn(values, key) && values[key] !== undefined

  for (const [key, rule] of Object.entries(RAISE_ONLY)) {
    const levels: readonly string[] = rule.levels
    const strictest = levels.length - 1
    const using = `using "${levels[strictest]}", the stricter setting.`
    const readings = [
      ...sources.flatMap((item) =>
        given(item.values, key) ? [{ label: item.label(key), value: item.values?.[key] }] : [],
      ),
      ...(env[rule.env]?.trim() ? [{ label: rule.env, value: env[rule.env] }] : []),
    ]
    const read = readings.map((reading) => {
      const level = typeof reading.value === "string" ? levels.indexOf(reading.value.trim().toLowerCase()) : -1
      if (level >= 0) return level
      warnings.push(`${reading.label} must be ${levels.map((item) => `"${item}"`).join(" or ")}; ${using}`)
      return strictest
    })
    // A review.json that cannot be read may have meant the stricter setting, so one that mentions the key fails closed.
    const unreadable = text !== undefined && !source && text.toLowerCase().includes(key.toLowerCase())
    if (unreadable) warnings.push(`${REVIEW_CONFIG_PATH} could not be read and mentions "${key}"; ${using}`)
    const level = Math.max(0, ...read, unreadable ? strictest : 0)
    if (level > 0) Object.assign(config, { [key]: levels[level] })
  }

  const trusted = input.surface === "local" ? "the global config" : `${REVIEW_CONFIG_PATH} on the base branch`
  for (const [key, field] of Object.entries(TRUSTED_ONLY))
    for (const item of sources.filter((entry) => given(entry.values, key))) {
      const label = item.label(key)
      if (!item.trusted(key)) {
        const authority =
          (key === "ruleCheck" || key === "diagnostics") && input.surface === "local"
            ? "the global config or review.json on the base branch"
            : trusted
        warnings.push(`${label} is ignored: "${key}" is read only from ${authority}.`)
        continue
      }
      const parsed = field.parse(item.values?.[key])
      if (!parsed) {
        warnings.push(`${label} must be ${field.expected}; it is ignored.`)
        continue
      }
      if (parsed.note) warnings.push(`${label}: ${parsed.note}.`)
      // A default, an empty list or an optional key's default value, is left out like one.
      const value = parsed.value
      const fallback = Object.entries(OPTIONAL_REVIEW_DEFAULT_OF).find(([name]) => name === key)?.[1]
      if (Array.isArray(value) ? value.length > 0 : value !== fallback) Object.assign(config, { [key]: value })
    }
  // settle never sees a sourced key, so a sourced key no runner applies yet warns here.
  warnings.push(
    ...UNAPPLIED_REVIEW_KEYS.filter(
      (key) => SOURCED_REVIEW_KEYS.some((item) => item === key) && UNAPPLIED[key].applies(config),
    ).map((key) => UNAPPLIED[key].warning),
  )
  if (input.trigger === "desktop" && config.diagnostics === "offline") warnings.push(DESKTOP_DIAGNOSTICS_NOTICE)
  return { config, warnings }
}

// Every key but the sourced ones, from one review.json record and one environment, over the defaults.
function settle(
  source: Record<string, unknown> | undefined,
  env: Record<string, string | undefined>,
  trigger: Trigger | undefined,
  warnings: string[],
  github: boolean,
): ReviewConfig {
  // New arrays, so a caller that mutates its config never changes the shared defaults.
  const config: ReviewConfig = {
    ...DEFAULT_REVIEW_CONFIG,
    ignore: [...DEFAULT_REVIEW_CONFIG.ignore],
    skipAuthors: [...DEFAULT_REVIEW_CONFIG.skipAuthors],
    skipLabels: [...DEFAULT_REVIEW_CONFIG.skipLabels],
    skipBranches: [...DEFAULT_REVIEW_CONFIG.skipBranches],
    paths: [...DEFAULT_REVIEW_CONFIG.paths],
  }
  // The verify policy is settled first, so that under "shared" a config that does not set "verify" starts from
  // SHARED_VERIFY_DEFAULT, and a "verify" in review.json or REVIEW_VERIFY still wins. The passes below read the
  // policy again and give its warnings.
  if (verifyPolicyOf(source, env) === "shared") config.verify = SHARED_VERIFY_DEFAULT
  for (const [key, value] of Object.entries(source ?? {})) {
    if (Object.hasOwn(RETIRED, key)) warnings.push(`${REVIEW_CONFIG_PATH}: ${RETIRED[key]}`)
    else if (!Object.hasOwn(FIELDS, key)) warnings.push(`${REVIEW_CONFIG_PATH}: unknown key "${key}" is ignored.`)
    else assign(config, key as PlainKey, value, `${REVIEW_CONFIG_PATH}: "${key}"`, warnings)
  }

  for (const item of ENV) {
    const raw = env[item.name]?.trim()
    if (!raw) continue
    const parsed = Number(raw)
    const value = item.kind === "text" ? raw.toLowerCase() : Number.isFinite(parsed) ? parsed : raw
    assign(config, item.key, value, item.name, warnings)
  }
  const ignore = env.REVIEW_IGNORE?.split(",")
    .map((glob) => glob.trim())
    .filter(Boolean)
  if (ignore?.length) config.ignore = [...config.ignore, ...ignore]
  const auto = env.REVIEW_AUTO_MODEL?.trim()
  if (auto && trigger === "auto") assign(config, "model", auto, "REVIEW_AUTO_MODEL", warnings)
  // A cheaper first pass is only posted once the review model confirmed it, so its double-check cannot be off.
  if (config.triageModel && config.verify === "off") {
    warnings.push(
      '"verify": "off" is ignored while "triageModel" is set: every finding of the cheaper first pass is double-checked on the review model.',
    )
    config.verify = "all"
  }
  // VS-42's check runs inside the strict guardrail, so without it the key does nothing. The value is kept as written.
  if (config.scopeGate === "introduced" && config.guardrail !== "strict")
    warnings.push(
      '"scopeGate": "introduced" is ignored without "guardrail": "strict": the introduced-by-change check runs only inside the strict guardrail.',
    )
  // VS-44's certificate check also runs inside the strict guardrail. The value is kept as written.
  if (config.verifyEvidence === "certificate" && config.guardrail !== "strict")
    warnings.push(
      '"verifyEvidence": "certificate" is ignored without "guardrail": "strict": certificate-backed verification runs only inside the strict guardrail.',
    )
  // VS-28's lenses run only on the high band of an automatic depth. The value is kept as written.
  if (config.lenses === "high" && config.depth !== "auto")
    warnings.push(
      '"lenses": "high" is ignored without "depth": "auto": lens passes run only on the high band of an automatic depth.',
    )
  // An explicit "off" wins over every band (plan.ts planDepth), so the depth that runs is said, not silently less.
  if (config.depth === "auto" && config.security === "off")
    warnings.push(
      config.lenses === "high"
        ? '"depth": "auto" keeps "security": "off": no band adds the security pass or the access lens.'
        : '"depth": "auto" keeps "security": "off": no band adds the security pass.',
    )
  // Until SF-38 can record a policy skip without marking the commit reviewed, GitHub reviews the change.
  if (github && config.trivial === "skip") {
    delete config.trivial
    warnings.push('GitHub reviews do not support the "trivial": "skip" policy yet. This change will be reviewed.')
  }
  if (github || trigger === "desktop") {
    if (config.cards === "brain")
      warnings.push(
        github
          ? "Brain context cards are available in local CLI reviews. GitHub reviews omit them."
          : DESKTOP_CARDS_NOTICE,
      )
    delete config.cards
  }
  if (config.largeChanges === "batch" && (github || trigger === "desktop"))
    warnings.push(
      github
        ? "GitHub reviews still use the existing size limits. Resumable batches run in the local CLI."
        : "Desktop reviews use ordinary diff coverage. Resumable batches run in the local CLI.",
    )
  if (!github && trigger === "desktop" && config.impact === "graph")
    warnings.push('Desktop reviews use grep for related code. The engine review supports "impact": "graph".')
  if (!github && trigger === "desktop" && config.guardrail === "strict") warnings.push(DESKTOP_STRICT_NOTICE)
  if (!github && trigger === "desktop" && (config.maxInputTokens ?? 0) > 0)
    warnings.push("Desktop reviews with a token cap require a first-request estimate from the local engine.")
  warnings.push(
    ...UNAPPLIED_REVIEW_KEYS.filter((key) => UNAPPLIED[key].applies(config)).map((key) => UNAPPLIED[key].warning),
  )
  return config
}

const STRICT_SETTINGS = { verifyPolicy: "shared", verify: "all", minSeverity: "blocking", nits: false } as const
type StrictSettings = Pick<ReviewConfig, "guardrail" | keyof typeof STRICT_SETTINGS>

/** The engine applies these settings together, including when a caller supplied the configuration directly. */
export function strictReviewConfig<T extends StrictSettings>(
  config: T,
): Omit<T, keyof typeof STRICT_SETTINGS> & StrictSettings {
  return config.guardrail === "strict" ? { ...config, ...STRICT_SETTINGS } : config
}

export interface ReviewRules {
  global: string // text before the first `## path:` heading, and after any other `## ` heading
  sections: { globs: string[]; text: string }[]
  truncated: boolean // the file was over 16 KB; log a warning
}

function capBytes(text: string, limit: number) {
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= limit) return { text, truncated: false }
  // A cut through a multi-byte character decodes to U+FFFD; drop it.
  const cut = new TextDecoder().decode(bytes.slice(0, limit)).replace(/\uFFFD$/, "")
  const newline = cut.lastIndexOf("\n")
  return { text: newline > 0 ? cut.slice(0, newline) : cut, truncated: true }
}

// Parses `.vector/review.md`. Each `## path: <glob>[, <glob>]` section runs until the next `## ` heading.
export function parseReviewRules(text: string): ReviewRules {
  const capped = capBytes(text.replace(/\r\n/g, "\n"), MAX_RULES_BYTES)
  const global: string[] = []
  const sections: { globs: string[]; lines: string[] }[] = []
  let current: { globs: string[]; lines: string[] } | undefined
  let fenced = false
  for (const line of capped.text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const heading = fenced ? undefined : /^##\s+path:\s*(.*)$/i.exec(line)
    if (heading) {
      current = {
        globs: heading[1]
          .split(",")
          .map((glob) => glob.trim().replace(/^[`"']+|[`"']+$/g, ""))
          .filter(Boolean),
        lines: [],
      }
      sections.push(current)
      continue
    }
    if (!fenced && line.startsWith("## ")) current = undefined
    ;(current ? current.lines : global).push(line)
  }
  return {
    global: global.join("\n").trim(),
    sections: sections.map((section) => ({ globs: section.globs, text: section.lines.join("\n").trim() })),
    truncated: capped.truncated,
  }
}

// One part of the rules block rulesForPaths builds, with where it came from: the global text, a `.vector/review.md`
// section, or the review.json `paths` entry at `index`, its position in the list as parsed.
export type RulePart =
  | { from: "global"; text: string }
  | { from: "section"; globs: string[]; text: string }
  | { from: "paths"; index: number; glob: string; text: string }

// Whether a rule's glob covers a path. A glob without a slash matches the file name at any depth.
export function ruleGlobMatches(path: string, glob: string): boolean {
  return minimatch(path, glob, { dot: true, matchBase: true })
}

// The parts of the rules for a change, in order: the global text, every section whose globs match a changed file, and
// matching `paths` entries from review.json. The block is one text for the whole change: a section is included when
// any changed file matches it, so it reaches the model beside files it does not cover. That is why citation.ts reads a
// rule's scope from these parts, not from the text.
export function rulePartsForPaths(
  rules: ReviewRules,
  changedPaths: string[],
  extra: ReviewConfig["paths"] = [],
): RulePart[] {
  const matches = (glob: string) => changedPaths.some((path) => ruleGlobMatches(path, glob))
  return [
    ...(rules.global ? [{ from: "global" as const, text: rules.global }] : []),
    ...rules.sections.flatMap((section) =>
      section.text && section.globs.some(matches)
        ? [
            {
              from: "section" as const,
              globs: section.globs,
              text: `## path: ${section.globs.join(", ")}\n${section.text}`,
            },
          ]
        : [],
    ),
    ...extra.flatMap((item, index) =>
      item.instructions.trim() && matches(item.path)
        ? [
            {
              from: "paths" as const,
              index,
              glob: item.path,
              text: `## path: ${item.path}\n${item.instructions.trim()}`,
            },
          ]
        : [],
    ),
  ]
}

// The rules for a change, as one text: rulePartsForPaths's parts joined by blank lines.
export function rulesForPaths(rules: ReviewRules, changedPaths: string[], extra: ReviewConfig["paths"] = []): string {
  return rulePartsForPaths(rules, changedPaths, extra)
    .map((part) => part.text)
    .join("\n\n")
}

// The prompt and the citation gate share the same source parts. Scope indexes are shown only
// when the model may cite them. They are headings and cannot themselves establish a rule.
export function rulePromptInput(
  rules: ReviewRules,
  changedPaths: string[],
  config: Pick<ReviewConfig, "paths" | "ruleCheck">,
) {
  if (config.ruleCheck !== "strict") return { rules: rulesForPaths(rules, changedPaths, config.paths) }
  const ruleParts = rulePartsForPaths(rules, changedPaths, config.paths).map((part) =>
    part.from === "paths" ? { ...part, text: `## paths[${part.index}]\n${part.text}` } : part,
  )
  return { rules: ruleParts.map((part) => part.text).join("\n\n"), ruleParts }
}
