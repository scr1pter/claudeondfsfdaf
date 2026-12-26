import type { EgressEvent, ZdrAttestation, ZdrModel, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { FREE_MODELS_DATA_POLICY } from "@vectordevai/core/free-model-choice"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { LOG_HELD, count, retention } from "@/features/local/local-model"

// Settings › Zero data retention, the agreement dialog, the model picker's "Not zero data retention" group and the
// composer's chip and banner, as data. The engine decides every model (GET /zdr); nothing here decides a route, so a
// wrong answer here can hide or show a row but never lets a request through: the engine refuses it before it is sent.

export const TITLE = "Zero data retention"
export const SWITCH = "Use zero data retention for everything"
export const DESCRIPTION =
  "Vector sends your conversations, reviews, titles and summaries only to models whose providers have agreed not to keep them. Anything Vector can't confirm is refused, never sent."
export const WEB = {
  label: "Let the agent use the web",
  description:
    "Web pages and remote MCP servers see what the agent asks them. They aren't model providers and don't promise zero data retention.",
}
export const WEB_CONFIRM = { title: "Let the agent use the web?", confirm: "Allow", cancel: "Cancel" }
export const NOT_COVERED =
  "Commands the agent runs in the terminal aren't covered. Use permissions or Vector Local to limit them."
export const HELD =
  "A change to zero data retention in your config file is waiting for you to confirm. Until then, the stricter setting stays on."
/**
 * Which Vector the switch is for, shown only where Vector Local's own note is (surfaceNote): the desktop app and Vector
 * in a terminal outside it read different config folders and keep separate confirmed copies.
 */
export const SURFACE =
  'This switch is for the desktop app. Vector in a terminal outside the app keeps its own setting: vector zdr on turns it on there. A "zdr" block in ~/.vector/vector.json turns it on in both.'
export const LOCKED = "Your organization manages these settings."
export const TURN_OFF = {
  title: "Turn off zero data retention?",
  description:
    "New conversations can use any model again. Conversations started under zero data retention stay under it.",
  confirm: "Turn off",
  cancel: "Keep on",
}
export const CHIP = { label: "ZDR", title: "Zero data retention is on. Only models marked Ready can be used." }
export const STICKY = {
  label: "Zero data retention",
  title: "This conversation started under zero data retention and stays under it.",
}
export const LOG_CARD = "Network log"
export const TAG: Record<ZdrModel["status"], string> = {
  ready: "Ready",
  "needs-agreement": "Needs your agreement",
  "not-available": "Not available",
}
export const ADD = "I've checked this — add"

/** The live preview under the switch: how many models zero data retention keeps. */
export function preview(status: Pick<ZdrStatus, "models">) {
  const ready = status.models.filter((model) => model.status === "ready").length
  if (ready === 0) return "No models are ready yet. Add an agreement below, or run a model on this computer."
  return `Keeps ${ready} of ${status.models.length} models. The rest are hidden from the model picker while this is on.`
}

/** What Settings says about the network log, which Vector Local keeps too. */
export function logCardText(days: number) {
  return `What Vector sent and what was refused: where each request went and why, never what it said. ${retention(days)} The log records while zero data retention is on. It doesn't list connections that commands, MCP servers and other programs on this computer make themselves, or a message the composer stops before it is sent.`
}

/**
 * The chip's counts: what the network log has of a session, with its subagents and helpers, or of every session.
 * Undefined events can't be read. A session can have sent more: before zero data retention was on, or before the log was
 * cleared or an old day of it removed. So the counts are the log's, not the session's.
 */
export function logCounts(events: readonly Pick<EgressEvent, "decision">[] | undefined, session: boolean) {
  if (!events) return "Vector could not read the network log."
  const whose = session ? "Network log for this session, its subagents and helpers" : "Network log"
  if (events.length === 0) return `${whose}: no requests.`
  const sent = events.filter((event) => event.decision === "allow").length
  const held = events.length < LOG_HELD ? "" : ` of the latest ${LOG_HELD.toLocaleString("en-US")}`
  return `${whose}: ${count(sent, "request")} sent, ${events.length - sent} not sent${held}.`
}

/** The card offering to copy the review settings' agreements, or nothing when there are none to copy. */
export function legacyText(status: Pick<ZdrStatus, "legacy">) {
  const count = status.legacy.length
  if (count === 0) return undefined
  return `Your review settings list ${count} zero data retention ${count === 1 ? "agreement" : "agreements"}. Copy them here so they also cover conversations?`
}

export type ProviderRow = {
  id: string
  name: string
  tag: ZdrModel["status"]
  reason: string
  /** The agreement recorded for it, which Remove takes away. */
  attested?: ZdrAttestation
  /** Add agreement is offered: an agreement could make it Ready. */
  agreement: boolean
  /** A server on your network: an agreement for it names this host, never the provider. */
  host?: string
}

/**
 * One row per provider. A provider with a Ready model is Ready; else one an agreement could admit needs it; else nothing
 * can. Its reason is the short word for its first refused model, or what makes it Ready. A short word the tag already
 * says ("Needs your agreement") gives way to the engine's why, so the row never says it twice. Its agreement is the one
 * the engine says admits it, or would: a server on your network is named by its host.
 */
export function providerRows(status: Pick<ZdrStatus, "models" | "attested">, name: (id: string) => string) {
  const byProvider = Map.groupBy(status.models, (model) => model.providerID)
  return [...byProvider.entries()]
    .map(([id, models]): ProviderRow => {
      const named = models.find((model) => model.agreement)?.agreement ?? id
      const attested = status.attested.find((entry) => entry.id.toLowerCase() === named.toLowerCase())
      const host = models.find((model) => model.refusal === "unattested-network-server")?.agreement
      const tag = models.some((model) => model.status === "ready")
        ? "ready"
        : models.some((model) => model.status === "needs-agreement")
          ? "needs-agreement"
          : "not-available"
      const refused = models.find((model) => model.status === tag && model.refusal)
      const short = refused?.short ?? (known(refused?.refusal) ? ZdrCopy.short(refused.refusal) : TAG[tag])
      const why = refused?.why ?? ""
      return {
        id,
        name: name(id),
        tag,
        reason:
          tag === "ready"
            ? attested
              ? `Your agreement${attested.attestedAt ? `, added ${attested.attestedAt}` : ""}.`
              : "Runs on this computer."
            : short === TAG[tag]
              ? why.charAt(0).toUpperCase() + why.slice(1)
              : short,
        ...(attested ? { attested } : {}),
        agreement: !attested && tag === "needs-agreement",
        ...(host ? { host } : {}),
      }
    })
    .toSorted((a, b) => order(a.tag) - order(b.tag) || a.name.localeCompare(b.name))
}

function order(tag: ZdrModel["status"]) {
  return tag === "ready" ? 0 : tag === "needs-agreement" ? 1 : 2
}

/** Zero data retention applies to this conversation: it is on, or the conversation started under it. */
export function active(status: Pick<ZdrStatus, "enabled"> | undefined, sticky: boolean) {
  return status?.enabled === true || sticky
}

export type ModelKey = { providerID: string; modelID: string }

/**
 * Why the selected model cannot be sent to under zero data retention, as the composer's banner says it, or undefined
 * when it can, when zero data retention does not apply, or when the engine has not decided it (the engine still holds
 * every request). With no model selected it is held too: the picker lists only Ready models while it is on, so the
 * connect flow and the "choose a model" prompt can't help.
 */
export function refusalOf(
  status: Pick<ZdrStatus, "enabled" | "models"> | undefined,
  sticky: boolean,
  model: ModelKey | undefined,
) {
  if (!status || !active(status, sticky)) return undefined
  if (!model)
    return `Not sent: zero data retention is on, and no model marked Ready is selected. Nothing left this computer. ${
      readyNow(status).length > 0
        ? "Pick a model marked Ready."
        : "No models are ready yet. Add an agreement in Settings › Zero data retention, or run a model on this computer."
    }`
  const found = status.models.find((item) => item.providerID === model.providerID && item.modelID === model.modelID)
  if (!found || found.status === "ready") return undefined
  return message(found)
}

/**
 * Zero data retention is on and keeps the model off the engine's list ("not-zdr"): the engine decided it, and it is not
 * Ready. A saved choice of one stays the choice, so the composer holds Send and says why instead of moving the
 * conversation to another model. A model the engine did not decide is gone for another reason.
 */
export function withheld(status: Pick<ZdrStatus, "enabled" | "models"> | undefined, model: ModelKey) {
  return (
    status?.enabled === true &&
    status.models.some(
      (item) => item.providerID === model.providerID && item.modelID === model.modelID && item.status !== "ready",
    )
  )
}

/** "Not sent: zero data retention is on, and {why} Nothing left this computer. {fix}" for a model the engine refused. */
export function message(model: Pick<ZdrModel, "refusal" | "why" | "fix">) {
  if (model.why && model.fix)
    return `Not sent: zero data retention is on, and ${model.why} Nothing left this computer. ${model.fix}`
  if (known(model.refusal)) return ZdrCopy.message(model.refusal)
  return "Not sent: zero data retention is on, and Vector can't confirm this model keeps nothing. Nothing left this computer. Pick a model marked Ready."
}

/** Whether this app has words for a refusal. A newer engine's code it doesn't know still counts as refused. */
function known(refusal: ZdrModel["refusal"]): refusal is keyof typeof ZdrCopy.COPY {
  return refusal !== undefined && Object.hasOwn(ZdrCopy.COPY, refusal)
}

/** Up to `limit` Ready models the banner offers as "Use {model}", in the engine's order, never the selected one. */
export function readyNow(status: Pick<ZdrStatus, "models"> | undefined, selected?: ModelKey, limit = 3) {
  return (status?.models ?? [])
    .filter(
      (model) =>
        model.status === "ready" &&
        !(selected && model.providerID === selected.providerID && model.modelID === selected.modelID),
    )
    .slice(0, limit)
}

export type PickerRow = {
  key: string
  providerID: string
  modelID: string
  name: string
  /** The short reason, such as "Free model" or "Needs your agreement". */
  short: string
  /** The free models' data policy, verbatim, on their rows. */
  caption?: string
  /** Clicking the row opens the agreement dialog for its provider. */
  agreement: boolean
  /** A server on your network: the agreement dialog names this host. */
  host?: string
}

/**
 * The picker's collapsed "Not zero data retention (n)" group while zero data retention is on, or for a conversation that
 * started under it (`sticky`): every model not Ready.
 */
export function pickerRows(status: Pick<ZdrStatus, "enabled" | "models"> | undefined, sticky = false): PickerRow[] {
  if (!status || !active(status, sticky)) return []
  return status.models.flatMap((model) =>
    model.status === "ready"
      ? []
      : [
          {
            key: `${model.providerID}/${model.modelID}`,
            providerID: model.providerID,
            modelID: model.modelID,
            name: model.name,
            short: model.short ?? (known(model.refusal) ? ZdrCopy.short(model.refusal) : TAG[model.status]),
            ...(model.refusal === "free-model" ? { caption: FREE_MODELS_DATA_POLICY } : {}),
            agreement: model.status === "needs-agreement",
            ...(model.refusal === "unattested-network-server" && model.agreement ? { host: model.agreement } : {}),
          },
        ],
  )
}

export function pickerGroupLabel(count: number) {
  return `Not zero data retention (${count})`
}

// ---- The agreement dialog ---------------------------------------------------------------------------------------

const OPERATORS: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "google-vertex": "Google Cloud",
  "google-vertex-anthropic": "Google Cloud",
  azure: "Microsoft",
  "azure-cognitive-services": "Microsoft",
  "amazon-bedrock": "Amazon Web Services",
  mistral: "Mistral",
  groq: "Groq",
  xai: "xAI",
  cerebras: "Cerebras",
  togetherai: "Together AI",
  deepinfra: "DeepInfra",
  cohere: "Cohere",
  deepseek: "DeepSeek",
  "fireworks-ai": "Fireworks AI",
  openrouter: "OpenRouter",
}

const CHECKS: Record<string, string> = {
  openai: "OpenAI has approved zero data retention for the organization this API key belongs to.",
  anthropic: "Anthropic has signed a zero data retention addendum for the organization this API key belongs to.",
  google:
    "Google has confirmed in writing that zero data retention covers the Google Cloud project this API key belongs to.",
  vertex:
    "This Google Cloud project has zero data retention set up for Vertex AI, with caching turned off and an approved abuse-logging exception.",
  azure: "Microsoft has approved turning off abuse-monitoring data storage for this resource.",
  bedrock: "Model invocation logging is off for this AWS account in every region you use.",
}

function family(id: string) {
  const key = id.toLowerCase()
  if (key === "google-vertex" || key === "google-vertex-anthropic") return "vertex"
  if (key === "azure" || key === "azure-cognitive-services") return "azure"
  if (key.includes("bedrock")) return "bedrock"
  return key
}

export type AgreementForm = {
  title: string
  body: string
  check: string
  operator: string
  /** The project field: its label, and whether the agreement needs it. */
  project?: { label: string; required: boolean }
  /** Offer "My agreement also covers OpenAI's 24-hour prompt cache". */
  extendedCache: boolean
}

/**
 * What the dialog says and asks for a provider, with "Who processes the data" filled in, or for a server on your
 * network (`host`), which only its owner can vouch for.
 */
export function agreementForm(id: string, name: string, host?: string): AgreementForm {
  if (host)
    return {
      title: `Add the server ${host}`,
      body: `Only add this if you run the server at ${host} for ${name}, or whoever runs it has confirmed it doesn't keep prompts or outputs. Vector can't check this for you; you're telling Vector it's true.`,
      check: `The server at ${host} doesn't keep prompts or outputs.`,
      operator: "",
      extendedCache: false,
    }
  const kind = family(id)
  const operator = OPERATORS[id.toLowerCase()] ?? name
  return {
    title: `Add your agreement with ${name}`,
    body: `Only add this if ${operator} has confirmed zero data retention for your account. Vector can't check this for you; you're telling Vector it's true.`,
    check:
      CHECKS[kind] ?? `${operator} has confirmed in writing that it doesn't keep prompts or outputs from this account.`,
    operator,
    ...(kind === "vertex" ? { project: { label: "Google Cloud project ID", required: true } } : {}),
    ...(kind === "azure" ? { project: { label: "Azure resource name", required: true } } : {}),
    ...(kind === "bedrock"
      ? { project: { label: "AWS account ID (recorded, not checked on each request)", required: false } }
      : {}),
    extendedCache: kind === "openai",
  }
}

/**
 * The agreement the dialog sends for `id` (a provider, or a server's host), dated today, or the reason it cannot be sent
 * yet. The engine reads it again as the config file's are and refuses one it cannot read.
 */
export function agreementEntry(
  id: string,
  form: AgreementForm,
  input: { operator: string; project: string; extendedCache: boolean },
  today: Date,
): { entry: ZdrAttestation } | { problem: string } {
  const operator = input.operator.trim()
  const project = input.project.trim()
  if (!operator) return { problem: "Say who processes the data." }
  if (form.project?.required && !project) return { problem: `Enter the ${form.project.label}.` }
  return {
    entry: {
      id,
      operator,
      ...(form.project && project ? { project } : {}),
      ...(form.extendedCache && input.extendedCache ? { extendedCache: true } : {}),
      // The day it is where the user is, which the settings row shows back.
      attestedAt: today.toLocaleDateString("en-CA"),
    },
  }
}
