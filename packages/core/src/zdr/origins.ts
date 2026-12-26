export * as ZdrOrigins from "./origins"

import { LocalPolicy } from "../local-mode/policy"
import type { RouteRefusal } from "../review/privacy"

// Zero data retention's one table of where each SDK sends requests, and of which providers an agreement can cover at
// all. Pure and browser-safe. provider.ts fills the origins in from a provider's settings (Provider.origins), and
// review/route.ts decides on them: an agreement with a provider covers the origins its SDK reaches on its own, or its
// family's for an Amazon Bedrock, Google Vertex or Azure provider, and where the catalog ships it (`own`), and nothing
// else.
//
// - sdkOrigins: the origins an SDK sends to with no base URL set. Amazon Bedrock's are its runtime and Mantle hosts for
//   the region, Google Vertex's the host for its location with the global and EU and US multi-region hosts, and Azure's
//   the resource's three hosts. A region, location or resource name is one DNS label, so a value that would move the
//   host elsewhere (`us-east-1.evil.invalid`) is not filled in: the destination is unresolved instead. Given a provider
//   ID, a provider of one of those families is covered at its family's hosts, whatever SDK its model names.
// - classify: whether an SDK or a provider sends to the provider itself ("direct"), passes requests on to other
//   providers ("gateway"), signs in with a consumer subscription ("subscription-sign-in"), searches the web by design
//   ("plugins"), or has not been reviewed ("unchecked"). Only "direct" can be covered by an agreement.
// - strictOrigin and admits: an https origin with no user name, password or port, and whether it is one of an SDK's
//   own host forms, label for label.
// - authOnly: a provider's own `fetch` that only adds credentials and sends to the URL it was given, as Google Vertex's
//   loader does. Any other `fetch` may send anywhere, so it is "forwarding-provider".
// - withHeld: a provider's own `fetch` that changes the transport, as OpenAI's WebSocket one does, with the ordinary one
//   a held call goes out through instead (heldFetch).

export type Kind = "direct" | "gateway" | "subscription-sign-in" | "plugins" | "unchecked"

/** The address no request goes to (`.invalid` never resolves): an agreement that covers it covers no host. */
export const UNKNOWN = "https://unknown-shipped-origin.invalid"

/** What a model's settings say about where its requests go: why it may not be sent, or where it is sent. */
export type Resolved =
  | { readonly refusal: RouteRefusal; readonly detail?: string }
  | { readonly sent?: string; readonly own?: readonly string[] }

/** The settings an SDK's own origin is built from, as the SDK reads them. */
export type Vars = {
  readonly region?: unknown
  readonly location?: unknown
  readonly resourceName?: unknown
  // Google Vertex express mode: with an API key the SDK sends to the global host, and needs no location.
  readonly express?: boolean
}

/** Every SDK Vector bundles, by how its requests are sent. */
export const SDKS: Readonly<Record<string, Kind>> = {
  "@ai-sdk/openai": "direct",
  "@ai-sdk/anthropic": "direct",
  "@ai-sdk/google": "direct",
  "@ai-sdk/google-vertex": "direct",
  "@ai-sdk/google-vertex/anthropic": "direct",
  "@ai-sdk/azure": "direct",
  "@ai-sdk/amazon-bedrock": "direct",
  "@ai-sdk/amazon-bedrock/anthropic": "direct",
  "@ai-sdk/amazon-bedrock/mantle": "direct",
  "@ai-sdk/mistral": "direct",
  "@ai-sdk/groq": "direct",
  "@ai-sdk/xai": "direct",
  "@ai-sdk/cerebras": "direct",
  "@ai-sdk/togetherai": "direct",
  "@ai-sdk/deepinfra": "direct",
  "@ai-sdk/cohere": "direct",
  "@ai-sdk/openai-compatible": "direct",
  "@openrouter/ai-sdk-provider": "direct",
  "@ai-sdk/gateway": "gateway",
  "ai-gateway-provider": "gateway",
  "merge-gateway-ai-sdk-provider": "gateway",
  "@aihubmix/ai-sdk-provider": "gateway",
  "@ai-sdk/github-copilot": "subscription-sign-in",
  "gitlab-ai-provider": "subscription-sign-in",
  "@ai-sdk/perplexity": "plugins",
  // No body policy yet.
  "venice-ai-sdk-provider": "unchecked",
  "@ai-sdk/vercel": "unchecked",
  "@ai-sdk/alibaba": "unchecked",
  "@jerome-benoit/sap-ai-provider": "unchecked",
  "watsonx-ai-provider": "unchecked",
  "@qvac/ai-sdk-provider": "unchecked",
}

// The catalog providers that were reviewed and are not "unchecked": the providers an agreement can cover, and the ones
// no agreement can. LM Studio and Atomic Chat are servers on this computer, which the loopback rule decides.
const REVIEWED: Readonly<Record<Exclude<Kind, "unchecked">, readonly string[]>> = {
  direct: [
    "openai",
    "anthropic",
    "google",
    "google-vertex",
    "google-vertex-anthropic",
    "azure",
    "azure-cognitive-services",
    "amazon-bedrock",
    "mistral",
    "groq",
    "xai",
    "cerebras",
    "togetherai",
    "deepinfra",
    "cohere",
    "deepseek",
    "fireworks-ai",
    "openrouter",
    "lmstudio",
    "atomic-chat",
  ],
  gateway: [
    "zenmux",
    "bothub",
    "llmgateway",
    "llmgateway-providers",
    "vivgrid",
    "agentrouter",
    "fastrouter",
    "trustedrouter",
    "tokenrouter",
    "requesty",
    "helicone",
    "orcarouter",
    "unorouter",
    "ofox",
    "kilo",
    "ai-router",
    "tencent-tokenhub",
    "tempr",
    "vercel",
    "cloudflare-ai-gateway",
    "merge-gateway",
    "aihubmix",
  ],
  "subscription-sign-in": ["github-copilot", "gitlab"],
  plugins: ["perplexity", "perplexity-agent"],
}

// Every other provider in the catalogs Vector ships: no agreement or body policy has been reviewed for them yet. A
// catalog provider in neither list, such as one added to the catalog after this release, is "unchecked" too.
const UNCHECKED = [
  "302ai",
  "abacus",
  "abliteration-ai",
  "above",
  "agnes",
  "ai21",
  "aiand",
  "ainetcafe",
  "aixy",
  "aki-io",
  "alibaba",
  "alibaba-cn",
  "alibaba-coding-plan",
  "alibaba-coding-plan-cn",
  "alibaba-token-plan",
  "alibaba-token-plan-cn",
  "ambient",
  "amd",
  "anyapi",
  "arcee",
  "auriko",
  "bailing",
  "baseten",
  "berget",
  "blueclaw",
  "chutes",
  "clarifai",
  "claudinio",
  "cline-pass",
  "cloudferro-sherlock",
  "cloudflare-workers-ai",
  "coralbricks",
  "cortecs",
  "crof",
  "crossmodel",
  "crusoe",
  "daoxe",
  "databricks",
  "digitalocean",
  "dinference",
  "drun",
  "ebcloud",
  "echo",
  "edenai",
  "empiriolabs",
  "evroc",
  "freemodel",
  "friendli",
  "frogbot",
  "gmicloud",
  "greenpt",
  "hetzner",
  "hpc-ai",
  "huggingface",
  "hyper",
  "iflowcn",
  "impossibl",
  "inception",
  "inceptron",
  "inco",
  "infer",
  "inference",
  "inferx",
  "infomaniak",
  "io-net",
  "iteracompute",
  "jalapeno",
  "jiekou",
  "kenari",
  "kimi-code-plan-cn",
  "kimi-code-plan-global",
  "klokintegration",
  "kosmik",
  "kuae-cloud-coding-plan",
  "lilac",
  "llama",
  "llmtech",
  "llmtr",
  "longcat",
  "lucidquery",
  "lynkr",
  "meganova",
  "melious",
  "meta",
  "minimax",
  "minimax-cn",
  "minimax-cn-coding-plan",
  "minimax-coding-plan",
  "mixlayer",
  "moark",
  "modal",
  "model-oracle-ai",
  "modelis",
  "modelscope",
  "moonshotai",
  "moonshotai-cn",
  "morph",
  "nan",
  "nano-gpt",
  "nearai",
  "nebius",
  "neon",
  "neosmith",
  "neuralwatt",
  "nova",
  "novita-ai",
  "nvidia",
  "oci",
  "ollama-cloud",
  "openreason",
  "opper",
  "ovhcloud",
  "pendra",
  "pioneer",
  "poe",
  "poolside",
  "privatemode-ai",
  "qihang-ai",
  "qiniu-ai",
  "qvac",
  "regolo-ai",
  "routing-run",
  "runinfra",
  "sakana",
  "sap-ai-core",
  "sarvam",
  "scaleway",
  "scnet-token-plan",
  "scx-ai",
  "sensenova",
  "siliconflow",
  "siliconflow-cn",
  "snowflake-cortex",
  "stackit",
  "standardcompute",
  "stepfun",
  "stepfun-ai",
  "stepfun-ai-step-plan",
  "stepfun-step-plan",
  "subconscious",
  "submodel",
  "synthetic",
  "tencent-coding-plan",
  "tencent-token-plan",
  "tensorx",
  "the-grid-ai",
  "thinkingmachines",
  "tinfoil",
  "tokengo",
  "umans-ai",
  "umans-ai-coding-plan",
  "upstage",
  "v0",
  "vancine",
  "venice",
  "vispark",
  "volcengine",
  "volcengine-coding-plan",
  "vultr",
  "wafer.ai",
  "wallaby",
  "wandb",
  "watsonx",
  "xiaomi",
  "xiaomi-token-plan-ams",
  "xiaomi-token-plan-cn",
  "xiaomi-token-plan-sgp",
  "xpersona",
  "zai",
  "zai-coding-plan",
  "zeldoc",
  "zenifra",
  "zhipuai",
  "zhipuai-coding-plan",
]

/** Every catalog provider Vector ships, by provider ID. */
export const CATALOG: Readonly<Record<string, Kind>> = Object.fromEntries<Kind>([
  ...Object.entries(REVIEWED).flatMap(([kind, ids]) => ids.map((id): [string, Kind] => [id, kind as Kind])),
  ...UNCHECKED.map((id): [string, Kind] => [id, "unchecked"]),
])

/**
 * How a model's requests are sent, from its SDK and its provider. An SDK that is not "direct" decides, and an SDK
 * Vector does not bundle is "unchecked". Then a catalog provider is what CATALOG says, and one the loaded catalog lists
 * but CATALOG does not (`catalogued`) is "unchecked". A provider only configuration or a plugin defines is its SDK's.
 */
export function classify(npm: string | undefined, providerID: string, catalogued = false): Kind {
  const sdk = npm !== undefined && Object.hasOwn(SDKS, npm) ? SDKS[npm] : "unchecked"
  if (sdk !== "direct") return sdk
  if (Object.hasOwn(CATALOG, providerID)) return CATALOG[providerID]
  return catalogued ? "unchecked" : "direct"
}

/** The refusal a kind other than "direct" is. */
export function refusalOf(kind: Kind): RouteRefusal | undefined {
  if (kind === "direct") return undefined
  if (kind === "unchecked") return "unchecked-request"
  return kind
}

/**
 * The origins an SDK sends to on its own, the one it sends to first, or why they cannot be told (`unresolved`, a
 * phrase such as "AWS_REGION isn't set"). Undefined for an SDK with no origin of its own, such as an OpenAI-compatible
 * one, which sends only where its base URL says. With a provider ID, the origins an agreement with that provider
 * covers instead: an Amazon Bedrock, Google Vertex or Azure provider's own hosts whatever SDK its model names (Azure's
 * Claude models are on Anthropic's SDK at the resource's host, and Anthropic's own host is no host of Azure's), and
 * any other provider's SDK's.
 */
export function sdkOrigins(
  npm: string | undefined,
  vars: Vars = {},
  providerID?: string,
): { readonly origins: readonly string[] } | { readonly unresolved: string } | undefined {
  const family =
    (providerID !== undefined && Object.hasOwn(PROVIDER_FAMILIES, providerID)
      ? PROVIDER_FAMILIES[providerID]
      : undefined) ?? (npm !== undefined && Object.hasOwn(SDK_FAMILIES, npm) ? SDK_FAMILIES[npm] : undefined)
  if (family === "bedrock") {
    const region = label(vars.region)
    if (!region) return { unresolved: unset("AWS_REGION", vars.region) }
    const runtime = `https://bedrock-runtime.${region}.amazonaws.com`
    const mantle = `https://bedrock-mantle.${region}.api.aws`
    return { origins: npm === "@ai-sdk/amazon-bedrock/mantle" ? [mantle, runtime] : [runtime, mantle] }
  }
  if (family === "vertex") {
    const location = label(vars.location)
    if (!location && !vars.express) return { unresolved: unset("GOOGLE_VERTEX_LOCATION", vars.location) }
    const regional = location && location !== "global" ? [`https://${location}-aiplatform.googleapis.com`] : []
    // Express mode sends to the global host; otherwise the SDK sends to the location's own.
    const first = vars.express ? [VERTEX_GLOBAL] : regional
    return { origins: [...new Set([...first, ...regional, ...VERTEX_SHARED])] }
  }
  if (family === "azure") {
    const resource = label(vars.resourceName)
    if (!resource) return { unresolved: unset("AZURE_RESOURCE_NAME", vars.resourceName) }
    return { origins: AZURE_DOMAINS.map((domain) => `https://${resource}.${domain}`) }
  }
  return npm !== undefined && Object.hasOwn(STATIC, npm) ? { origins: [STATIC[npm]] } : undefined
}

/**
 * A URL's origin when it is a strict one: https (http only on this computer), no user name or password, and no port
 * but on this computer. Undefined otherwise, and for anything that is not a URL.
 */
export function strictOrigin(url: unknown): string | undefined {
  if (typeof url !== "string" || !URL.canParse(url)) return undefined
  const parsed = new URL(url)
  if (parsed.username || parsed.password) return undefined
  const here = LocalPolicy.loopback(parsed.hostname)
  if (parsed.protocol !== "https:" && !(here && parsed.protocol === "http:")) return undefined
  if (parsed.port && !here) return undefined
  return LocalPolicy.origin(parsed)
}

/**
 * Whether a URL is strict (strictOrigin) and goes to one of the hosts the SDK, or the provider's family (Amazon Bedrock,
 * Google Vertex or Azure), sends to on its own: a region, location or resource is one DNS label, so
 * `bedrock-runtime.us-east-1.amazonaws.com.evil.invalid` is not Bedrock's.
 */
export function admits(url: unknown, npm: string | undefined, providerID?: string): boolean {
  const origin = strictOrigin(url)
  if (!origin || !origin.startsWith("https://")) return false
  const host = new URL(origin).hostname
  const families = [
    npm !== undefined && Object.hasOwn(SDK_FAMILIES, npm) ? SDK_FAMILIES[npm] : undefined,
    providerID !== undefined && Object.hasOwn(PROVIDER_FAMILIES, providerID)
      ? PROVIDER_FAMILIES[providerID]
      : undefined,
  ].flatMap((family) => family ?? [])
  if (npm !== undefined && Object.hasOwn(STATIC, npm) && origin === STATIC[npm]) return true
  return families.some((family) => HOSTS[family].some((pattern) => pattern.test(host)))
}

/** Marks a provider's own `fetch` as one that only adds credentials and sends to the URL it was given. */
export function authOnly<T extends object>(fetch: T): T {
  AUTH_ONLY.add(fetch)
  return fetch
}

/** Whether a `fetch` was marked with authOnly. */
export function isAuthOnly(value: unknown): boolean {
  return typeof value === "function" && AUTH_ONLY.has(value)
}

const AUTH_ONLY = new WeakSet<object>()

/** Names the `fetch` that a call zero data retention holds goes out through instead of a provider's own `fetch`. */
export function withHeld<T extends object>(fetch: T, held: T): T {
  HELD.set(fetch, held)
  return fetch
}

/** The `fetch` a held call goes out through: the one withHeld named for a provider's own, else that one itself. */
export function heldFetch<T>(value: T): T {
  // withHeld takes both of one type.
  return typeof value === "function" ? ((HELD.get(value) as T | undefined) ?? value) : value
}

const HELD = new WeakMap<object, object>()

// Where these SDKs send requests when nothing names a base URL.
const STATIC: Readonly<Record<string, string>> = {
  "@ai-sdk/openai": "https://api.openai.com",
  "@ai-sdk/anthropic": "https://api.anthropic.com",
  "@ai-sdk/google": "https://generativelanguage.googleapis.com",
  "@ai-sdk/mistral": "https://api.mistral.ai",
  "@ai-sdk/groq": "https://api.groq.com",
  "@ai-sdk/xai": "https://api.x.ai",
  "@ai-sdk/cerebras": "https://api.cerebras.ai",
  "@ai-sdk/togetherai": "https://api.together.xyz",
  "@ai-sdk/deepinfra": "https://api.deepinfra.com",
  "@ai-sdk/cohere": "https://api.cohere.com",
}

type Family = "bedrock" | "vertex" | "azure"
const SDK_FAMILIES: Readonly<Record<string, Family>> = {
  "@ai-sdk/amazon-bedrock": "bedrock",
  "@ai-sdk/amazon-bedrock/anthropic": "bedrock",
  "@ai-sdk/amazon-bedrock/mantle": "bedrock",
  "@ai-sdk/google-vertex": "vertex",
  "@ai-sdk/google-vertex/anthropic": "vertex",
  "@ai-sdk/azure": "azure",
}
const PROVIDER_FAMILIES: Readonly<Record<string, Family>> = {
  "amazon-bedrock": "bedrock",
  "google-vertex": "vertex",
  "google-vertex-anthropic": "vertex",
  azure: "azure",
  "azure-cognitive-services": "azure",
}

const VERTEX_GLOBAL = "https://aiplatform.googleapis.com"
const VERTEX_SHARED = [
  VERTEX_GLOBAL,
  "https://aiplatform.eu.rep.googleapis.com",
  "https://aiplatform.us.rep.googleapis.com",
]
const AZURE_DOMAINS = ["openai.azure.com", "cognitiveservices.azure.com", "services.ai.azure.com"]

// One DNS label: letters, digits and inner hyphens, at most 63 characters.
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
const HOSTS: Readonly<Record<Family, readonly RegExp[]>> = {
  bedrock: [
    new RegExp(`^bedrock-runtime\\.${LABEL}\\.amazonaws\\.com$`),
    new RegExp(`^bedrock-mantle\\.${LABEL}\\.api\\.aws$`),
  ],
  vertex: [
    /^aiplatform\.googleapis\.com$/,
    new RegExp(`^${LABEL}-aiplatform\\.googleapis\\.com$`),
    /^aiplatform\.(?:eu|us)\.rep\.googleapis\.com$/,
  ],
  azure: AZURE_DOMAINS.map((domain) => new RegExp(`^${LABEL}\\.${domain.replaceAll(".", "\\.")}$`)),
}

function label(value: unknown) {
  if (typeof value !== "string") return undefined
  const text = value.trim().toLowerCase()
  return new RegExp(`^${LABEL}$`).test(text) ? text : undefined
}

function unset(name: string, value: unknown) {
  return typeof value === "string" && value.trim() ? `${name} isn't one name` : `${name} isn't set`
}
