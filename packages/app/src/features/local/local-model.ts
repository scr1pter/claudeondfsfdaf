import { Hands } from "@vectordevai/schema/hands"
import { LocalMode } from "@vectordevai/schema/local-mode"
import type {
  Config,
  EgressEvent,
  EgressSummary,
  LocalAddedServer,
  LocalModelCheck,
  LocalServer,
  LocalServerModel,
  LocalSource,
  LocalStatus,
  LocalUpdate,
  ProviderListResponse,
} from "@vectordevai/sdk/v2/client"
import { EgressLine } from "@vectordevai/core/local-mode/line"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import type { LocalProbe } from "@vectordevai/core/local-mode/probe"
import { LocalRecommend } from "@vectordevai/core/local-mode/recommend"
import { Option, Schema } from "effect"
import { defaultOutput } from "../../components/dialog-custom-provider-form"

// Vector Local in the app, as data: the composer's pill, the session popover's counters, the network log's rows, the
// "Off in Vector Local" labels and the Allow dialog's choices. Every view of Vector Local reads these, so the copy lives
// in one place (the plan's copy deck, section 17) and nothing here claims more than the engine enforces.

type Policy = LocalStatus["policy"]
type Web = Policy["web"]
type Unavailable = NonNullable<ProviderListResponse["unavailable"]>[number]
type Hosted = NonNullable<ProviderListResponse["hosted"]>[number]

export const NAME = "Vector Local"
export const SUBTITLE = "Run Vector's AI features on model servers you or your company host."
export const DEFINITION =
  "With Vector Local on, the agent, subagents, the judge, Vectorscope, Deep research, memory search and the helpers that write titles and summaries use only the model servers on your list. Vector blocks its own requests to vectordev.ai and to AI services that are not on your list, unless you allow one, and the network log shows the requests Vector's engine and windows make or block. Web pages and searches you approve still reach those sites unless you set Web access to None. Programs the agent runs, such as git, npm, MCP servers and language servers, make their own connections; with Web access None the shell sandbox blocks them on macOS and Linux, and on Windows Vector does not run them."
export const LOCKED = "Set by your company. Ask your administrator to change it."
export const LOOSENING = "This change would loosen Vector Local. Apply it?"
export const AGENT =
  "An agent or Vector's own terminal started this Vector, so nothing here can loosen Vector Local. Change it yourself in a terminal, or with /local in the terminal UI."
export const GUEST = "Vector Local and its network log are visible to the owner of this Vector."
export const LOG_TITLE = "What Vector sent"
export const COVERS_TITLE = "What Vector Local covers"
export const NOT_ENCRYPTED = "Not encrypted: prompts to this server travel in plain text on your network."
export const FORWARDING =
  "This server may pass your prompts or queries on to services it is set up to use. Vector can't see past it."
export const SHARED_MACHINE = "Another user on this computer could run a server on this port."
export const COST =
  "Local models have no per-token price in Vector. Your hardware and power costs are not counted. Step and loop limits still apply."
export const PROGRAMS =
  "Commands the agent runs, and the MCP servers and language servers Vector starts for it, make their own connections. With Web access None, the shell sandbox blocks them on macOS and Linux. Windows has no such sandbox, so there Vector does not run them."
export const ADMIN = "Vector Local is a policy inside Vector, not a firewall. Pair it with your network controls."
export const RESTART =
  "Vector Local was turned on after Vector started. Chromium keeps looking up the names pages link to, and keeps QUIC on, until you restart Vector."

export const WEB_ACCESS: readonly { id: Web; label: string; description: string; pill?: string }[] = [
  { id: "ask", label: "Ask", description: "Research and the browser can read the sites you approve." },
  {
    id: "network",
    label: "Your network only",
    description: "Only your network and sites your company lists.",
    pill: "your network",
  },
  {
    id: "none",
    label: "None",
    description: "Vector makes no internet requests. Deep research uses your brain and files.",
    pill: "no web",
  },
]

/** What Vector Local does not cover (section 1.1), for the pane, the popover's link and the docs. */
export const NOT_COVERED: readonly { title: string; body: string }[] = [
  { title: "Sites you approve", body: "They receive the requests you approved. That is the point of research." },
  {
    title: "Programs the agent starts",
    body: "Shell commands, stdio MCP servers and language servers make their own connections. With Web access None, they run in the shell sandbox on macOS and Linux, which blocks those connections, and on Windows Vector does not run them. A server that was already running when you set Web access to None keeps its connections until it restarts.",
  },
  {
    title: "Model servers that forward requests",
    body: "A LiteLLM proxy and Ollama's cloud models can pass your prompts on to a cloud service. Vector labels the ones it can recognise.",
  },
  {
    title: "Everything outside Vector",
    body: "The operating system, other apps, and the DNS resolver for names Vector is allowed to look up.",
  },
  {
    title: "It is a policy inside Vector, not a firewall",
    body: "A person with administrator rights on this computer can change it. Companies should pair it with network controls.",
  },
]

// Short names for the registry's sources, for labels and the log. A source the app does not know yet falls back to
// what the registry says Vector uses it for.
const NAMES: Record<string, string> = {
  "local-inference": "Model servers on your list",
  "local-server-check": "Checking other model servers",
  "cloud-inference": "Cloud AI services",
  "ollama-cloud-models": "Ollama cloud models",
  "vector-free-models": "Free models provided by Vector",
  "vector-codium": "Vector Codium",
  "chatgpt-signin": "ChatGPT sign-in",
  "model-catalog": "Model catalog refresh",
  "free-models-catalog": "Free models list",
  "plans-catalog": "Vector Codium plans",
  "provider-policy": "Sign-in options",
  "vector-account": "Vector account",
  teams: "Organization",
  "usage-checkin": "Usage counts",
  "crash-reports": "Crash reports",
  telemetry: "Your OpenTelemetry tracing",
  "support-report": "Support reports",
  "report-status": "Report status",
  remote: "Vector Remote",
  everywhere: "Jobs for this computer",
  "phone-alerts": "Phone alerts",
  "brain-vault": "Brain Vault",
  "ship-desk": "Ship Desk",
  "production-checks": "Production checks",
  "cloud-computer": "Cloud computer",
  "release-notes": "Release notes",
  "site-assets": "Release note pictures",
  updates: "Updates",
  "help-assistant": "Help assistant",
  share: "Share links",
  "embedding-model": "Memory-search model download",
  "dictation-model": "Dictation model download",
  "ripgrep-download": "ripgrep download",
  "lsp-install": "Language server installs",
  "npm-plugins": "Plugin installs",
  "remote-config": "Remote config",
  "mcp-remote": "Remote MCP servers",
  github: "GitHub pull requests",
  gitlab: "GitLab merge requests",
  "vector-cloud": "Vercel and Supabase accounts",
  "git-remote": "Vector's own git fetches and pushes",
  webfetch: "Web reads",
  "computer-bridge": `${Hands.NAME} on this computer`,
  "agent-browser": "The agent's browser",
  "research-reader": "Deep research reads",
  "research-browser": "Research browsers",
  "external-agents": "External agents",
  unlabelled: "Unlabelled requests",
  "chromium-network": "Chromium's own traffic",
  "agent-programs": "Programs the agent runs",
}

// Sources Vector Local keeps off in this release without offering Allow…, each with why in its own words. External
// agents are programs that make their own connections, which no allow entry could cover, so Vector does not start them.
// Jobs for this computer stay off with no Allow… until the owner approves showing them and their GitHub calls are
// labelled (vector-everywhere-deviations.md, "2026-11-16, EV-15", (h)); `offInLocal` lists them only once the local
// engine's `everywhere.enabled` is written.
const KEPT_OFF: Record<string, string> = {
  everywhere:
    "Jobs for this computer come from vectordev.ai and report back to it, so this computer takes none while Vector Local is on.",
  "external-agents":
    "External agents make their own connections, usually to their makers' cloud models, and Vector Local does not see them. Vector does not start them while Vector Local is on.",
  "help-assistant":
    "The help assistant sends your question to vectordev.ai, so it is off while Vector Local is on. The Vector docs answer most questions without it.",
}
// What Vector Local restricts; `allowed` follows Web access or the list, and `not-covered` is said plainly instead.
const RESTRICTED = new Set<LocalSource["local"]>(["blocked", "ask-once", "allow-with-reason", "not-allowable"])
// Downloads the engine makes itself, which POST /local/grant answers once.
const ONCE = new Set<LocalSource["purpose"]>(["model-download", "tool-download", "plugin", "lsp-install"])
// What no allow entry opens, and what an entry saved for it before says: with Vector Local on, automatic update checks
// stay off, a check you start asks each time, and a company mirror is allowed.
const NO_ENTRY: Partial<Record<LocalSource["purpose"], string>> = {
  updates: "This entry has no effect: Vector Local does not use allow entries for update checks.",
}

export const SERVER_KINDS: Record<string, string> = {
  ollama: "Ollama",
  lmstudio: "LM Studio",
  vllm: "vLLM",
  llamacpp: "llama.cpp",
  sglang: "SGLang",
  openai: "OpenAI-compatible server",
}

export function sourceName(id: string, sources: readonly LocalSource[] = []) {
  return NAMES[id] ?? sources.find((source) => source.id === id)?.why ?? id
}

/** The composer pill: "Local", "Local · your network" or "Local · no web", and "Local on build-box" for another computer. */
export function pillText(policy: Policy, server?: string) {
  const base = server ? `Local on ${server}` : "Local"
  const web = policy.pending ? "no web" : WEB_ACCESS.find((item) => item.id === policy.web)?.pill
  return web ? `${base} · ${web}` : base
}

export function pillTitle(policy: Policy) {
  const web = WEB_ACCESS.find((item) => item.id === (policy.pending ? "none" : policy.web))
  return [
    `${NAME} is on. Web access: ${web?.label ?? policy.web}.`,
    ...(policy.lock ? [LOCKED] : []),
    "Open it to see what this session sent.",
  ].join(" ")
}

/**
 * Where Find servers looks and what the hardware summary describes: the computer Vector's engine runs on, named when it
 * is not this one ("on build-box").
 */
export function enginePlace(remote?: string) {
  return remote ? `on ${remote}` : "on this computer"
}

/** host:port of an origin, or the text itself when it is not a URL. */
export function hostOf(origin: string) {
  if (!URL.canParse(origin)) return origin
  return new URL(origin).host
}

/** The kind of server an origin on the list answered as when it was added, such as Ollama. */
export function serverKind(origin: string, policy?: Policy) {
  const at = LocalPolicy.origin(origin)
  const pin = at ? policy?.pins?.[at] : undefined
  return pin ? (SERVER_KINDS[pin.kind] ?? pin.kind) : undefined
}

export type PopoverLine = { id: "models" | "web" | "memory" | "blocked" | "helpers"; text: string }

/** The session popover's counters (section 8.5), for one session including its subagents and helpers. */
export function popoverLines(
  summary: EgressSummary,
  input: { policy?: Policy; sources?: readonly LocalSource[] } = {},
) {
  const calls = Object.entries(summary.model_calls).toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const models = calls.length
    ? calls
        .map(([origin, count]) => {
          const kind = serverKind(origin, input.policy)
          return `${count} to ${hostOf(origin)}${kind ? ` (${kind})` : ""}`
        })
        .join(", ")
    : "none yet"
  const web =
    summary.pages + summary.hosts + summary.searches === 0
      ? "nothing yet"
      : [
          count(summary.pages, "page"),
          `${count(summary.hosts, "other host", "other hosts")} they loaded`,
          count(summary.searches, "search", "searches"),
        ].join(", ")
  const carried = [
    summary.carried.personal ? count(summary.carried.personal, "personal card") : undefined,
    summary.carried.documents ? count(summary.carried.documents, "document passage") : undefined,
    summary.carried.repository ? count(summary.carried.repository, "repository excerpt") : undefined,
  ].filter((item): item is string => item !== undefined)
  // Memory rides only on model calls, and under Vector Local those go only to the servers on the list.
  const where =
    calls.length === 1
      ? `, all to ${hostOf(calls[0]![0])}`
      : calls.length > 1
        ? `, to ${calls.length} model servers`
        : ""
  const blocked = Object.entries(summary.blocked).toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const total = blocked.reduce((sum, item) => sum + item[1], 0)
  return [
    { id: "models", text: `Model calls: ${models}` },
    { id: "web", text: `Web: ${web}` },
    { id: "memory", text: `Memory sent: ${carried.length ? `${list(carried)}${where}` : "none"}` },
    {
      id: "blocked",
      text: `Blocked: ${total}${total ? ` (${blocked.map(([id, n]) => `${sourceName(id, input.sources)} ${n}`).join(", ")})` : ""}`,
    },
    ...(summary.helper_requests
      ? [{ id: "helpers" as const, text: `Including ${count(summary.helper_requests, "helper request")}` }]
      : []),
  ] satisfies PopoverLine[]
}

/**
 * The toast for a block the engine says is worth telling (local.blocked: a request no part of Vector labelled, or a
 * block the user caused), at most once per source in ten minutes. Expected blocks are listed, not toasted.
 */
export function blockedNotice(
  event: { readonly source: string; readonly origin: string },
  sources: readonly LocalSource[] = [],
) {
  const source = sources.find((item) => item.id === event.source)
  const tried = `${sourceName(event.source, sources)} tried to reach ${hostOf(event.origin)}.`
  if (event.source === "unlabelled")
    return {
      title: "Vector Local blocked a request",
      description: `A request no part of Vector labelled tried to reach ${hostOf(event.origin)}, so Vector Local blocked it. The network log names the code that made it.`,
    }
  return {
    title: "Vector Local blocked a request",
    description:
      source && allowable(source)
        ? `${tried} It is outside the servers you listed. You can allow it in Settings > Vector Local.`
        : `${tried} It is outside the servers you listed, and Vector Local keeps it off.`,
  }
}

export type OffState = "allowed" | "asks" | "never" | "off"

export type OffItem = {
  readonly source: LocalSource
  readonly name: string
  readonly why: string
  readonly state: OffState
  readonly allowable: boolean
  /** The allow entry that lets it through, with the reason the user gave. */
  readonly allowed?: Policy["allow"][number]
}

/**
 * Every source Vector Local restricts, from the registry, so nothing it turns off disappears without a word. Jobs for
 * this computer are listed only once `everywhere` says the local engine's `everywhere.enabled` is written: with the
 * block off nothing in the app names them (lead ruling, VECTOR_EVERYWHERE_ENABLED off changes nothing user-visible).
 */
export function offInLocal(status: LocalStatus, options: { everywhere?: boolean } = {}): OffItem[] {
  return status.sources
    .filter((source) => RESTRICTED.has(source.local) && source.purpose !== "unknown")
    .filter((source) => source.id !== "everywhere" || options.everywhere === true)
    .map((source) => {
      // An entry saved for what no entry opens says nothing.
      const allowed = ignoredEntry(source) ? undefined : status.policy.allow.find((entry) => entry.source === source.id)
      return {
        source,
        name: sourceName(source.id),
        why: offWhy(source),
        state: offState(source, allowed !== undefined),
        allowable: allowable(source),
        ...(allowed ? { allowed } : {}),
      }
    })
}

/**
 * What an engine's answer to GET /local says about the cloud computer, by the engine's own rule: an allowed service still
 * stays off with Web access at None. "none" is an answer without a policy, as an engine from before Vector Local gives,
 * and anything else that is not Vector's engine; whatever cannot be read is "unread".
 */
export function cloudInLocal(answer: { data?: unknown; status?: number }): "open" | "off" | "none" | "unread" {
  if (answer.status === 404) return "none"
  if (answer.status !== 200) return "unread"
  const policy = Schema.decodeUnknownOption(Schema.Struct({ policy: Schema.Unknown }))(answer.data)
  if (Option.isNone(policy)) return "none"
  if (!Schema.is(LocalMode.Policy)(policy.value.policy)) return "unread"
  const source = LocalSources.get("cloud-computer")!
  const url = `https://${source.hosts[0]}`
  const verdict = LocalPolicy.decide(policy.value.policy, { url, source: source.id, purpose: source.purpose })
  return verdict.decision === "allow" ? "open" : "off"
}

/** What Vector Local says it does not reach, from the registry: Chromium's own traffic and the agent's programs. */
export function notCovered(status: LocalStatus) {
  return status.sources.filter((source) => source.local === "not-covered")
}

function offState(source: LocalSource, allowed: boolean): OffState {
  if (allowed) return "allowed"
  if (source.id in KEPT_OFF || source.local === "not-allowable") return "never"
  if (source.local === "ask-once") return "asks"
  return "off"
}

export const OFF_STATE: Record<OffState, string> = {
  allowed: "Allowed",
  asks: "Asks first",
  never: "Off in Vector Local",
  off: "Off in Vector Local",
}

/** The "Why" of an Off in Vector Local label. */
export function offWhy(source: LocalSource) {
  const kept = KEPT_OFF[source.id]
  if (kept) return kept
  const name = sourceName(source.id)
  const where = source.hosts.length
    ? list(source.hosts.slice(0, 3), source.hosts.length - 3)
    : "the addresses set for it"
  const sends = `${name} sends ${lowerFirst(source.sends)} to ${where}.`
  if (source.local === "ask-once") return `${sends} Vector Local asks before each one.`
  const blocked = `${sends} Vector Local blocks it because it is outside the servers you listed.`
  if (source.local === "not-allowable") return `${blocked} It cannot be allowed while Vector Local is on.`
  return blocked
}

/** Whether the user may allow a source under Vector Local: Allow… is offered only for these. */
export function allowable(source: LocalSource) {
  if (source.id in KEPT_OFF || source.purpose === "unknown" || ignoredEntry(source)) return false
  return source.local === "blocked" || source.local === "allow-with-reason" || source.local === "ask-once"
}

/** Why an allow entry saved for `source` lets nothing through, for a source no entry opens; undefined otherwise. */
export function ignoredEntry(source: Pick<LocalSource, "purpose"> | undefined) {
  return source ? NO_ENTRY[source.purpose] : undefined
}

export type AllowChoices = {
  /** Allow once: a grant for the engine's next download of this kind, never saved. */
  readonly once: boolean
  /** Always allow: an allow entry with the reason, in the user's config. */
  readonly always: boolean
  /** Why a choice is missing, when one is. */
  readonly note?: string
}

/**
 * The Allow dialog's buttons. Allow once answers only the engine's own downloads, which POST /local/grant lets through
 * once. Always allow writes an allow entry; under a company lock it appears only when the company left `allow` to the
 * user, and a Vector the agent started can loosen nothing.
 */
export function allowChoices(source: LocalSource, status: Pick<LocalStatus, "agent" | "locked" | "policy">) {
  if (status.agent || !allowable(source)) return { once: false, always: false, note: status.agent ? AGENT : undefined }
  const once = source.local === "ask-once" && ONCE.has(source.purpose) && source.where.includes("engine")
  const always = !status.locked.includes("allow")
  return { once, always, ...(always ? {} : { note: LOCKED }) } satisfies AllowChoices
}

/** The update Always allow sends, with the reason the user kept or wrote. */
export function allowUpdate(source: LocalSource, reason: string): LocalUpdate {
  return { allow: { add: [{ source: source.id, reason: reason.trim() }] }, confirm: true, by: "app" }
}

/** A reason to start the Allow dialog's field with: what Vector uses the source for. */
export function defaultReason(source: LocalSource) {
  return source.why
}

export type Refusal =
  | { readonly type: "confirm"; readonly changes: readonly string[]; readonly identity?: readonly string[] }
  | { readonly type: "refused"; readonly code: string; readonly message: string }
  | { readonly type: "error"; readonly message: string }

/** What a Local API error says: a change to confirm, a refusal with its reason, or a failure. */
export function refusal(error: unknown): Refusal {
  const value = error as {
    name?: unknown
    data?: { message?: unknown; changes?: unknown; code?: unknown; identity?: unknown }
  }
  const message = typeof value?.data?.message === "string" ? value.data.message : undefined
  if (value?.name === "LocalConfirmError")
    return {
      type: "confirm",
      changes: strings(value.data?.changes),
      ...(Array.isArray(value.data?.identity) ? { identity: strings(value.data.identity) } : {}),
    }
  if (value?.name === "LocalError" && message)
    return { type: "refused", code: typeof value.data?.code === "string" ? value.data.code : "invalid", message }
  if (message) return { type: "error", message }
  if (error instanceof Error && error.message) return { type: "error", message: error.message }
  return { type: "error", message: "Vector could not reach its engine. Try again in a moment." }
}

/** "It turns Vector Local off and allows github for any host." */
export function changesText(changes: readonly string[]) {
  return changes.length ? `It ${list(changes)}.` : ""
}

const IDENTITY: Record<string, string> = {
  kind: "the kind of server",
  version: "its version",
  models: "its models",
  spki: "its https key",
}

/** "gpu-box now answers as a different server. Check it before sending prompts." with what changed. */
export function identityChanged(server: string, identity: readonly string[]) {
  const what = identity.map((item) => IDENTITY[item] ?? item)
  return `${server} now answers as a different server. Check it before sending prompts.${what.length ? ` Changed: ${list(what)}.` : ""}`
}

/**
 * The model server the engine says a model's requests go to, when someone hosts it: this computer, the user's network or
 * the model server list. The engine reads where it sends them; a server added in Vector sets the provider's base URL
 * and leaves the model's own address empty, so the app does not work it out again. Undefined for a cloud API, or from
 * an engine that does not say.
 */
export function hostedServer(
  hosted: readonly Hosted[] | undefined,
  model: { readonly providerID: string; readonly modelID: string },
) {
  return hosted?.find((item) => item.providerID === model.providerID && item.modelID === model.modelID)
}

/** The models a role may use under Vector Local: each connected model the engine says runs on a server someone hosts. */
export function roleModels(input: {
  readonly providers: Iterable<{
    readonly id: string
    readonly name: string
    readonly models: Readonly<Record<string, { readonly id: string; readonly name: string }>>
  }>
  readonly connected: readonly string[]
  readonly hosted?: readonly Hosted[]
}) {
  const connected = new Set(input.connected)
  return [...input.providers]
    .filter((provider) => connected.has(provider.id))
    .flatMap((provider) =>
      Object.values(provider.models)
        .filter((model) => hostedServer(input.hosted, { providerID: provider.id, modelID: model.id }))
        .map((model) => ({
          key: `${provider.id}/${model.id}`,
          label: `${model.name || model.id} (${provider.name || provider.id})`,
        })),
    )
    .toSorted((a, b) => a.label.localeCompare(b.label))
}

/** The composer's refusal when an image is attached and no model on the list reads images. */
export const NO_VISION = {
  title: "No model on your servers reads images",
  description:
    "With Vector Local on, images go only to models on the servers you listed, and none of them accepts images. Remove the image, or add a vision model on a server you host, then send again.",
}

export type OffModel = { readonly id: string; readonly why: string }

/**
 * The model picker's collapsed "Off in Vector Local" group: each provider Vector Local keeps off, with why, so a
 * provider never vanishes from the picker without a word.
 */
export function offInLocalProviders(unavailable: readonly Unavailable[] | undefined): OffModel[] {
  return (unavailable ?? [])
    .filter((item) => item.reason === "off-in-local")
    .map((item) => ({ id: item.id, why: item.message.replace(/^[^:]+: off in Vector Local\.\s*/, "") }))
    .toSorted((a, b) => a.id.localeCompare(b.id))
}

/** A connected provider has no model left because Vector Local or zero data retention keeps them off; the picker says why. */
export function modelsKeptOff(unavailable: readonly Unavailable[] | undefined) {
  return !!unavailable?.some((item) => item.reason === "off-in-local" || item.reason === "not-zdr")
}

// ---- The network log ---------------------------------------------------------------------------------------------

export type LogFilter = {
  readonly result: "all" | "allowed" | "blocked"
  readonly session?: string
  readonly text: string
  /** Only what this setting decided (EgressEvent.decidedBy). */
  readonly setting?: Setting
}

type Setting = NonNullable<EgressEvent["settings"]>[number]

export const SETTINGS: Record<Setting, string> = { local: NAME, zdr: "Zero data retention" }

/** What the log cannot list, said wherever it is shown for zero data retention. */
export const NOT_LOGGED =
  "Commands an agent runs, MCP servers and other programs on this computer make their own connections. Vector doesn't see those, so they aren't listed here."
export const ZDR_GUEST = "The network log is visible to the owner of this Vector."

// What a model call was for, by the agent that made it. The log names the agent only while zero data retention is on.
const TASKS: Record<string, string> = {
  title: "Conversation title",
  summary: "Conversation summary",
  compaction: "Compaction",
  distill: "Learning from your runs",
  autocomplete: "Autocomplete",
}

export const RESULTS: Record<EgressEvent["decision"], string> = { allow: "Allowed", ask: "Asked", block: "Blocked" }

const CLASSES: Record<EgressEvent["class"], string> = {
  "this-computer": "This computer",
  "your-network": "Your network",
  listed: "On your list",
  internet: "Internet",
}

export function classLabel(cls: EgressEvent["class"]) {
  return CLASSES[cls]
}

export type LogRow = {
  readonly id: string
  readonly time: string
  readonly what: string
  readonly host: string
  readonly where: string
  readonly session?: string
  readonly sent: string
  readonly received: string
  readonly result: string
  readonly decision: EgressEvent["decision"]
  readonly rule: string
  readonly reason: string
  readonly carried?: string
  /** For a blocked request no part of Vector labelled: the code that made it, as the backstop saw it. */
  readonly code?: string
  /** For a model call made while zero data retention was on: what it was for. */
  readonly task?: string
  /** What zero data retention said about a request both settings let go. */
  readonly also?: string
  readonly decidedBy: string
}

/** The settings whose requests are in the log, which shows who decided each one only when it holds both's. */
export function logSettings(events: readonly EgressEvent[]): Setting[] {
  const found = new Set(events.flatMap((event) => EgressLine.settings(event)))
  return (["local", "zdr"] as const).filter((setting) => found.has(setting))
}

/** The network log's rows, newest first, as the table shows them. */
export function logRows(
  events: readonly EgressEvent[],
  input: { filter: LogFilter; sources?: readonly LocalSource[] },
) {
  const text = input.filter.text.trim().toLowerCase()
  return events
    .filter((event) => {
      if (input.filter.result === "allowed" && event.decision !== "allow") return false
      if (input.filter.result === "blocked" && event.decision === "allow") return false
      if (input.filter.session && ![event.root_session_id, event.session_id].includes(input.filter.session))
        return false
      if (input.filter.setting && !EgressLine.decidedBy(event).includes(input.filter.setting)) return false
      if (!text) return true
      return [
        event.origin,
        event.source,
        requestName(event, input.sources),
        event.purpose,
        event.reason,
        event.provider ?? "",
        taskText(event.agent) ?? "",
      ].some((value) => value.toLowerCase().includes(text))
    })
    .toSorted((a, b) => b.time - a.time || b.id.localeCompare(a.id))
    .map(
      (event): LogRow => ({
        id: event.id,
        time: timeText(event.time),
        what: `${requestName(event, input.sources)}${event.resource === "subresource" ? " (loaded by a page)" : ""}`,
        // Zero data retention can refuse a request before its address is known, such as a web search.
        host: event.zdr && event.origin === "unknown" ? "Not known" : hostOf(event.origin),
        where: [event.provider, event.zdr && event.origin === "unknown" ? undefined : classLabel(event.class)]
          .filter((item) => item !== undefined)
          .join(" · "),
        ...(event.root_session_id || event.session_id ? { session: event.root_session_id ?? event.session_id } : {}),
        sent: bytes(event.bytes_out),
        received: bytes(event.bytes_in),
        result: RESULTS[event.decision],
        decision: event.decision,
        rule: event.rule,
        reason: event.reason,
        ...carriedText(event.carried),
        ...(event.frame ? { code: `Made by ${event.frame}` } : {}),
        ...(event.agent ? { task: taskText(event.agent) } : {}),
        ...(event.decision === "allow" && event.zdr && event.zdr.reason !== event.reason
          ? { also: `${SETTINGS.zdr}: ${event.zdr.reason}` }
          : {}),
        decidedBy:
          EgressLine.decidedBy(event)
            .map((setting) => SETTINGS[setting])
            .join(", ") || "Vector",
      }),
    )
}

const MODEL_SERVERS: Record<EgressEvent["class"], string> = {
  "this-computer": "Model servers on this computer",
  "your-network": "Model servers on your network",
  listed: "Model servers on your list",
  internet: "Model servers on the internet",
}

// What made a request, in the words the "Off in Vector Local" labels use. With Vector Local off there is no list, so a
// model server is named by where it runs.
function requestName(event: EgressEvent, sources: readonly LocalSource[] | undefined) {
  if (event.source !== "local-inference" || EgressLine.settings(event).includes("local"))
    return sourceName(event.source, sources)
  return MODEL_SERVERS[event.class]
}

function taskText(agent: string | undefined) {
  if (!agent) return undefined
  return Object.hasOwn(TASKS, agent) ? TASKS[agent] : `Agent: ${agent}`
}

function carriedText(carried: EgressEvent["carried"]) {
  const parts = [
    carried.personal ? count(carried.personal, "personal card") : undefined,
    carried.documents ? count(carried.documents, "document passage") : undefined,
    carried.repository ? count(carried.repository, "repository excerpt") : undefined,
  ].filter((item): item is string => item !== undefined)
  return parts.length ? { carried: `Carried ${list(parts)}` } : {}
}

export function timeText(time: number) {
  const date = new Date(time)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function bytes(value: number | undefined) {
  if (value === undefined) return "–"
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

// The most requests GET /local/egress answers with: the size of the engine's in-memory ring (EgressLogStore.RING_SIZE,
// whose module reads files, so the app does not import it). Older requests are only in the files on disk and an export.
export const LOG_HELD = 2_000

/** What the network log view shows: the latest requests, which Export goes beyond. */
export function logDescription(days: number, settings: readonly Setting[] = ["local"]) {
  const went = settings.includes("zdr") ? "where each went or would have gone" : "where each went"
  return `The latest ${LOG_HELD.toLocaleString("en-US")} requests Vector decided while ${settingNames(settings)} was on: ${went}, never what it said. Export includes every request kept on this computer. ${retention(days)}`
}

export function logEmpty(settings: readonly Setting[] = ["local"]) {
  return `Nothing yet. The log records requests while ${settingNames(settings)} is on.`
}

function settingNames(settings: readonly Setting[]) {
  return settings.map((setting) => (setting === "zdr" ? "zero data retention" : NAME)).join(" or ")
}

/** The file an export of the network log is saved as. */
export function exportName(format: "csv" | "jsonl", now = Date.now()) {
  return `vector-network-log-${new Date(now).toISOString().slice(0, 10)}.${format}`
}

export function retention(days: number) {
  return `Kept for ${count(days, "day")} on this computer.`
}

// ---- Model servers -----------------------------------------------------------------------------------------------

/** Whether a model server is on the internet while Web access is None: Vector Local lets nothing ask it then. */
export function outOfReach(policy: Pick<Policy, "enabled" | "web">, server: string) {
  if (!policy.enabled || policy.web !== "none") return false
  return LocalPolicy.hostClass(URL.canParse(server) ? new URL(server).hostname : server) === "internet"
}

/** The labels a model server carries: where it is, whether its prompts are encrypted, whether it forwards them. */
export function serverLabels(server: Pick<LocalServer, "class" | "encrypted" | "forwards" | "origin">) {
  return [
    server.class === "this-computer" ? "This computer" : server.class === "your-network" ? "Your network" : "Internet",
    ...(!server.encrypted && server.class !== "this-computer" ? [NOT_ENCRYPTED] : []),
    ...(server.forwards ? [FORWARDING] : []),
    ...(server.class === "this-computer" ? [SHARED_MACHINE] : []),
  ]
}

// ---- Roles and the setup wizard ----------------------------------------------------------------------------------

export type Role = LocalRecommend.Role

/** The roles a model fills, as Settings > Vector Local and the setup wizard list them, with the config key each sets. */
export const ROLES: readonly {
  id: Role
  label: string
  description: string
  check?: "agent" | "subagent" | "judge" | "review" | "research"
}[] = [
  { id: "agent", label: "Main agent", description: "The agent you talk to.", check: "agent" },
  { id: "subagent", label: "Subagents", description: "The agents it starts for parts of the work.", check: "subagent" },
  { id: "judge", label: "Judge", description: "Checks finished work and Deep research's citations.", check: "judge" },
  { id: "review", label: "Vectorscope", description: "Reviews changes you run in Vector.", check: "review" },
  {
    id: "small",
    label: "Titles and summaries",
    description: "Short helper requests, sent with a small reply limit.",
  },
  { id: "research", label: "Deep research", description: "Researches and writes cited reports.", check: "research" },
]

// Which agent's model each role sets. The main agent is the default model; the others are the agents that do the work.
const ROLE_AGENTS: Partial<Record<Role, string>> = {
  subagent: "general",
  judge: "judge",
  review: "review",
  research: "research",
}

// The config key that sets each role's model, as a company's `locked_keys` names it.
const ROLE_KEYS: Record<Role, string> = {
  agent: "model",
  small: "small_model",
  subagent: "agent",
  judge: "agent",
  review: "agent",
  research: "agent",
}

/** Whether a company lock keeps a role's model from the user: its config key is in the lock's `locked_keys`. */
export function roleLocked(role: Role, policy: Pick<Policy, "lock" | "locked_keys">) {
  return policy.lock && policy.locked_keys.includes(ROLE_KEYS[role])
}

/**
 * Each role's model in a config, as provider/model, or undefined when the config leaves it to the session's model. A
 * cleared role is saved as "", which the engine reads as unset too.
 */
export function configRoles(config: Pick<Config, "model" | "small_model" | "agent"> | undefined) {
  return Object.fromEntries(
    ROLES.map((role) => {
      if (role.id === "agent") return [role.id, config?.model || undefined]
      if (role.id === "small") return [role.id, config?.small_model || undefined]
      return [role.id, config?.agent?.[ROLE_AGENTS[role.id]!]?.model || undefined]
    }),
  ) as Partial<Record<Role, string>>
}

/**
 * The global config change that gives each role its model. A role left out or blank is not changed, so the setup
 * wizard's blank roles keep what Settings chose; null clears it. The engine merges a change into the file and a request
 * cannot carry undefined, so a clear is written as "", which the engine reads as unset.
 */
export function rolesPatch(roles: Partial<Record<Role, string | null>>): Config {
  const value = (role: Role) => (roles[role] === null ? "" : roles[role] || undefined)
  const agents = Object.fromEntries(
    ROLES.flatMap((role) => {
      const model = value(role.id)
      const agent = ROLE_AGENTS[role.id]
      return model !== undefined && agent ? [[agent, { model }]] : []
    }),
  )
  const model = value("agent")
  const small = value("small")
  return {
    ...(model !== undefined ? { model } : {}),
    ...(small !== undefined ? { small_model: small } : {}),
    ...(Object.keys(agents).length ? { agent: agents } : {}),
  }
}

/** A server as the Local API sends it, with its numbers as numbers, for views written against the engine's shape. */
export function probeServer(server: LocalServer): LocalProbe.Server {
  return {
    ...server,
    concurrency: finite(server.concurrency),
    models: server.models.map((model) => ({
      ...model,
      context: finite(model.context),
      trained: finite(model.trained),
      output: finite(model.output),
      size: finite(model.size),
    })),
  }
}

/** The Local API change that puts a server Vector read on the list, pinned as it answered. */
export function listServer(server: { readonly origin: string; readonly pin: LocalProbe.Pin }): LocalUpdate {
  return {
    endpoints: { add: [server.origin] },
    pins: {
      [server.origin]: {
        kind: server.pin.kind,
        ...(server.pin.version === undefined ? {} : { version: server.pin.version }),
        ...(server.pin.models === undefined ? {} : { models: server.pin.models }),
        ...(server.pin.spki ? { spki: server.pin.spki } : {}),
      },
    },
  }
}

/** A number the engine sent, or undefined for a missing or non-finite one. */
export function finite(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

/** What the wizard says about one model a server runs: its context, tools, images, whether it is loaded and its size. */
export function modelFacts(model: LocalServerModel) {
  const context = finite(model.context)
  const size = finite(model.size)
  return {
    context: context ? `${context.toLocaleString("en-US")}-token context` : "Context unknown until checked",
    tools:
      model.tools === true ? "Calls tools" : model.tools === false ? "No tool calls" : "Tools unknown until checked",
    vision: model.vision ? "Reads images" : "Text only",
    ...(model.loaded ? { loaded: "Loaded" } : {}),
    ...(size ? { size: `${(size / 1024 ** 3).toFixed(1)} GB` } : {}),
    ...(model.cloud ? { cloud: "Ollama cloud model: off in Vector Local" } : {}),
  }
}

/**
 * Each role's model, pre-filled from the servers just added: the largest model that calls tools fills the agent's
 * roles, and titles and summaries take a smaller one only when both fit in `usable` bytes. Cloud models never do.
 */
export function suggestRoles(added: readonly LocalAddedServer[], usable?: number) {
  const candidates = added.flatMap((item) =>
    item.server.models
      .filter((model) => item.models.includes(model.id))
      .map((model) => ({
        provider: item.provider,
        model: {
          ...model,
          context: finite(model.context),
          trained: finite(model.trained),
          output: finite(model.output),
          size: finite(model.size),
        },
      })),
  )
  return LocalRecommend.assign({ candidates, usable })
}

/**
 * The roles the setup wizard pre-fills once servers are added. When every one is on this computer, its memory decides
 * whether titles and summaries take a smaller model (`suggestRoles`), so `usable` reads it then, and only then.
 */
export async function suggestAddedRoles(added: readonly LocalAddedServer[], usable: () => Promise<number | undefined>) {
  const here = added.every((item) => item.server.class === "this-computer")
  return suggestRoles(added, here ? await usable() : undefined)
}

/**
 * Each model a role list names, once for every role it fills, for Check models: the engine measures each role's needs
 * on its own (its agent's prompt and tools), so a model that works as the agent may still be too small for another.
 */
export function checksFor(roles: Partial<Record<Role, string>>) {
  return ROLES.flatMap((role) => {
    const model = roles[role.id]
    return model && role.check ? [{ model, role: role.check }] : []
  })
}

// ---- Context sizes ------------------------------------------------------------------------------------------------

// Vector sends no message to a model on a server someone hosts until it knows the model's context size (the engine's
// session/overflow.ts), so where a server gives none, setup and the composer ask the person for it.

export const SIZE_HINT =
  "Enter what your server runs it with: too large and long conversations fail there, too small and Vector compacts early or will not use the model."
export const SIZE_INVALID = "Enter a whole number of tokens from 1,024 to 10,000,000, such as 32768."

/** A context size as typed, such as "32768" or "32,768", or undefined for anything else or an implausible one. */
export function parseSize(text: string | undefined) {
  const digits = text?.replaceAll(/[\s,]/g, "") ?? ""
  if (!/^\d+$/.test(digits)) return undefined
  const size = Number(digits)
  return size >= 1_024 && size <= 10_000_000 ? size : undefined
}

/** Whether a model on a server someone hosts has no context size, so a message to it is refused. */
export function lacksSize(model: { readonly limit: { readonly context: number; readonly input?: number } }) {
  return !(model.limit.input || model.limit.context)
}

/**
 * Whether "Connect a model" is done: a message to the current model would be sent, or, with none chosen yet, to one of
 * the listed models. A model on a model server with no context size gets none, so it does not count.
 */
export function modelReady<T>(current: T | undefined, listed: readonly T[], unsized: (model: T) => boolean) {
  return current ? !unsized(current) : listed.some((model) => !unsized(model))
}

/** The engine's requirement as it says it to a person: up to the next thousand. Sizes are compared with the raw one. */
export function aboutTokens(tokens: number) {
  return Math.ceil(tokens / 1_000) * 1_000
}

const NEEDS: Partial<Record<Role, string>> = {
  agent: "Vector's agent",
  subagent: "Vector's subagents",
  judge: "Vector's judge",
  review: "Vectorscope",
  research: "Deep research",
}

export function sizeTooSmall(
  model: string,
  size: number,
  needed: number,
  options: { readonly role?: Role; readonly typed?: boolean } = {},
) {
  const who = NEEDS[options.role ?? "agent"]
  const about = aboutTokens(needed).toLocaleString("en-US")
  const has = size.toLocaleString("en-US")
  if (options.typed)
    return `You entered ${has} tokens for ${model}, and ${who} needs about ${about}. If your server runs it with more, enter that number. If not, raise the context size on the server or pick another model.`
  return `${model} has a context of ${has} tokens. ${who} needs about ${about}. Raise the context size on the server or pick another model.`
}

export function sizeMissing(model: string) {
  return `Enter the context size of ${model}: Vector cannot send it a message without one.`
}

export function notHosted(model: string, role: string) {
  return `${model} is not on a model server you host, so Vector Local would refuse it. Choose another model for ${role}.`
}

export function noToolsMain(model: string) {
  return `${model} does not call tools, and Vector's agent works through tools. Choose a Main agent model that does.`
}

/**
 * The global config change that records each model's context size, with the reply limit the model has, or the one
 * Check models writes where it has none that fits.
 */
export function sizePatch(
  sizes: Readonly<Record<string, number>>,
  outputs: Readonly<Record<string, number>> = {},
): Config {
  const providers = new Map<string, Record<string, { limit: { context: number; output: number } }>>()
  Object.entries(sizes).forEach(([key, context]) => {
    const slash = key.indexOf("/")
    const id = key.slice(0, slash)
    const output = outputs[key]
    providers.set(id, {
      ...providers.get(id),
      [key.slice(slash + 1)]: {
        limit: { context, output: output && output < context ? output : defaultOutput(context) },
      },
    })
  })
  if (providers.size === 0) return {}
  return { provider: Object.fromEntries([...providers].map(([id, models]) => [id, { models }])) }
}

/** What will not work with models that call no tools, said before setup goes on. */
export function noTools(models: readonly string[]) {
  const one = models.length === 1
  return `${list(models)} ${one ? "does" : "do"} not call tools, and Vector sends tools with every request. A server that refuses them fails the request. A model that ignores them only writes text: it reads, changes and runs nothing. Pick a model that calls tools.`
}

export const CHECK_RESULT: Record<LocalModelCheck["result"], string> = {
  works: "Works with Vector's tools",
  "no-tools": "Does not call tools",
  "schema-rejected": "Rejected Vector's tool definitions",
  "context-too-small": "Context too small",
  failed: "The check failed",
  ask: "Needs your answer first",
}

export function count(value: number, one: string, many = `${one}s`) {
  return `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`
}

/** "a, b and c", or "a, b, c and 2 more" when `more` items are left out. */
export function list(items: readonly string[], more = 0) {
  const all = more > 0 ? [...items, `${more} more`] : [...items]
  if (all.length <= 1) return all.join("")
  return `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`
}

/**
 * Where an allowed source's requests may go. An entry's own hosts limit it to those (and the names under them).
 * Without any it covers every host the source reaches: the registry's hosts are the usual ones, not a limit
 * (LocalPolicy.allowEntry). A source whose address the user or company sets lists none.
 */
export function allowHosts(entry: readonly string[] | undefined, source: readonly string[]) {
  if (entry?.length) return list(entry)
  return source.length ? `Any host it reaches, usually ${list(source)}` : "The addresses set for it"
}

export function lowerFirst(text: string) {
  return text ? text[0]!.toLowerCase() + text.slice(1) : text
}

function strings(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}
