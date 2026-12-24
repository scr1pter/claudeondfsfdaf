// Data for the Settings-More states of the Vector Local page (U39A): the engine's Local API, its config and its model
// list, answered from memory. Nothing here reaches a model server or any other host.
//
// `local.off` starts with Vector Local off and `local.updates` lets the Updates source be allowed (see below); the other
// options are for the spec.

import type { Page, Route } from "@playwright/test"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import type {
  EgressEvent,
  EgressSummary,
  LocalCheckResult,
  LocalRequirement,
  LocalServer,
  LocalSource,
  LocalStatus,
} from "@vectordevai/sdk/v2/client"
import type { Scenario } from "./base"
import settingsScenario from "./settings"

type LocalOptions = {
  off?: boolean
  updates?: boolean
  status?: Partial<LocalStatus>
  policy?: Partial<LocalMode.Policy>
  guest?: boolean
  /** Servers that do not answer. */
  down?: string[]
  /** Servers that answer with another version than the one pinned. */
  changed?: string[]
  /** Servers the engine refuses to put on the list. */
  refused?: string[]
  /** The network log cannot be read. A spec may set it while the page is open. */
  unread?: boolean
  /** The log also holds a request that zero data retention stopped while Vector Local was off. */
  shared?: boolean
  /** The engine started again since: it holds no request in memory, and what it kept is on disk. */
  restarted?: boolean
}
type Options = Parameters<typeof settingsScenario>[0] & { local?: LocalOptions; asked?: LocalRequest[] }

/** A change or a question the app sent to the Local API; a spec passes `asked` to read them. */
export type LocalRequest = { route: string; body: Record<string, unknown> }

const GPU = "http://gpu-box:8000"
const MAC = "http://localhost:8080"

const server = (origin: string, version: string, models: LocalServer["models"]): LocalServer => ({
  kind: "vllm",
  name: "vLLM",
  origin,
  baseURL: `${origin}/v1`,
  version,
  class: origin === MAC ? "this-computer" : "your-network",
  encrypted: false,
  models,
  pin: { kind: "vllm", version, models: "9f2c" },
})

export const servers = [
  server(GPU, "0.9.2", [
    { id: "coder-large", context: 131_072, tools: true, vision: false },
    { id: "coder-medium", context: 65_536, tools: true, vision: false },
    { id: "embed-small", tools: false, vision: false },
  ]),
  server(MAC, "1.4.0", [{ id: "coder-small", context: 32_768, tools: true, vision: false }]),
]

/** The registry itself. No allow entry opens Updates, so the board's "Allow Updates?" needs one that does. */
const sources = (updates: boolean): LocalSource[] =>
  LocalSources.SOURCES.map((source) => ({
    id: source.id,
    purpose: updates && source.id === "updates" ? "account" : source.purpose,
    hosts: updates && source.id === "updates" ? ["vectordev.ai"] : [...source.hosts],
    sends: source.sends,
    why: source.why,
    local: source.local,
    where: [...source.where],
    ...(source.note && !(updates && source.id === "updates") ? { note: source.note } : {}),
  }))

const summary: EgressSummary = {
  requests: 310,
  helper_requests: 46,
  model_calls: { [GPU]: 214, [MAC]: 38 },
  pages: 12,
  hosts: 31,
  searches: 6,
  carried: { personal: 0, documents: 0, repository: 18 },
  blocked: { updates: 2, "help-assistant": 1 },
}

const none: EgressSummary = {
  requests: 0,
  helper_requests: 0,
  model_calls: {},
  pages: 0,
  hosts: 0,
  searches: 0,
  carried: { personal: 0, documents: 0, repository: 0 },
  blocked: {},
}

const checkRows: LocalCheckResult["rows"] = [
  { layer: "switch", status: "pass", title: "Vector Local is on" },
  { layer: "policy", status: "pass", title: "Policy read from your user config and your company's policy" },
  { layer: "guard", status: "pass", title: "The network guard is installed in this process" },
  { layer: "unlabelled", status: "pass", title: "Requests no part of Vector labelled are blocked" },
  {
    layer: "services",
    status: "pass",
    title: "Vector's own services are blocked, except the ones you allowed",
    detail:
      "You allowed Vector Remote, GitHub pull requests, Production checks. Free models provided by Vector and Vector Codium stay off with Vector Local on.",
  },
  {
    layer: "web",
    status: "pass",
    title: "Web access: Your network only: only your network and sites your company lists.",
  },
  {
    layer: "server",
    status: "warn",
    title: "Model server 0.9.2 at gpu-box:8000",
    detail:
      "It answers as it did when it was added. Not encrypted: prompts to this server travel in plain text on your network.",
    origin: GPU,
  },
  {
    layer: "server",
    status: "pass",
    title: "Model server 1.4.0 at localhost:8080",
    detail: "It answers as it did when it was added.",
    origin: MAC,
  },
  { layer: "log", status: "pass", title: "The network log is kept for 30 days" },
]

const request = (
  time: string,
  source: string,
  origin: string,
  cls: EgressEvent["class"],
  decision: EgressEvent["decision"],
  session?: string,
  repository = 0,
): EgressEvent => ({
  id: `egr_${time}`,
  time: Date.parse(`2026-11-20T${time}Z`),
  source,
  purpose: "inference",
  class: cls,
  origin,
  method: "POST",
  bytes_out: 18_432,
  bytes_in: 2_048,
  decision,
  rule: "listed",
  reason: decision === "allow" ? "This model server is on your list." : "Vector Local blocks Vector's own services.",
  ...(session ? { session_id: session, root_session_id: session } : {}),
  carried: { personal: 0, documents: 0, repository },
})

const events = [
  request("14:14:31", "local-inference", GPU, "your-network", "allow", "ses_warn", 3),
  request("14:12:08", "vector-codium", "https://vectordev.ai", "internet", "block", "ses_warn"),
  request("14:05:52", "github", "https://api.github.com", "internet", "allow", "ses_p8"),
  request("13:58:40", "updates", "https://vectordev.ai", "internet", "ask"),
  request("13:52:17", "local-inference", MAC, "this-computer", "allow", "ses_recheck"),
  request("13:47:03", "webfetch", "https://docs.vectordev.ai", "listed", "allow", "ses_recheck"),
]

const stoppedByZdr: EgressEvent = {
  ...request("13:40:12", "websearch", "https://search.example.com", "internet", "block", "ses_recheck"),
  rule: "zero-data-retention",
  reason: "Agents can't use the web.",
  zdr: { decision: "block", rule: "refused", reason: "Agents can't use the web." },
  settings: ["zdr"],
}

const provider = (id: string, name: string, item: LocalServer) => ({
  id,
  name,
  source: "config",
  options: { baseURL: item.baseURL },
  models: Object.fromEntries(
    item.models
      .filter((model) => model.tools)
      .map((model) => [
        model.id,
        {
          id: model.id,
          name: model.id,
          providerID: id,
          api: { id: model.id, url: "", npm: "@ai-sdk/openai-compatible" },
          limit: { context: model.context, output: 8192 },
          cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
          variants: {},
          capabilities: { toolcall: true, input: { text: true, image: false }, output: { text: true } },
        },
      ]),
  ),
})
const providers = [provider("gpu-box", "gpu-box", servers[0]!), provider("this-computer", "This computer", servers[1]!)]

/** Answers the Local API on `page` and records each change the app asks for in `asked`. */
export async function installLocal(page: Page, options: LocalOptions, known: unknown, asked: LocalRequest[]) {
  const base = known as { all?: unknown[]; connected?: string[]; default?: Record<string, string> } | undefined
  const reason = (id: string) => LocalSources.SOURCES.find((source) => source.id === id)!.why
  const state = {
    policy: {
      ...LocalPolicy.OFF,
      enabled: options.off !== true,
      web: "network",
      endpoints: servers.map((item) => ({ origin: item.origin, from: "user" })),
      pins: Object.fromEntries(servers.map((item) => [item.origin, item.pin])),
      allow: ["remote", "github", "production-checks"].map((source) => ({
        source,
        reason: reason(source),
        added_by: "app",
        added_at: Date.parse("2026-11-03T12:00:00Z"),
      })),
      ...options.policy,
    } as LocalMode.Policy,
    config: {
      model: "gpu-box/coder-medium",
      agent: { general: { model: "gpu-box/coder-medium" } },
    } as Record<string, unknown> & { agent?: Record<string, unknown> },
    events: options.shared ? [...events, stoppedByZdr] : events,
  }
  const status = () => ({
    policy: state.policy,
    locked: [],
    log: { directory: "/home/user/.local/share/vector/local", retain_days: 30 },
    agent: false,
    sources: sources(options.updates === true),
    ...options.status,
  })
  const body = (route: Route) => (route.request().postDataJSON() ?? {}) as Record<string, unknown>
  const answer = (path: string, respond: (route: Route) => unknown) =>
    page.route(new RegExp(`${path}(?:\\?|$)`), (route) => {
      if (options.guest)
        return route.fulfill({ status: 403, json: { name: "ForbiddenError", data: { message: "Only the owner" } } })
      const json = respond(route)
      return json instanceof Response
        ? json.json().then((value) => route.fulfill({ status: json.status, json: value }))
        : route.fulfill({ json })
    })
  const loosens = (changes: string[]) =>
    Response.json(
      { name: "LocalConfirmError", data: { message: "This change would loosen Vector Local. Apply it?", changes } },
      { status: 409 },
    )
  const record = (route: Route, name: string) => {
    const sent = body(route)
    asked.push({ route: name, body: sent })
    return sent
  }

  await page.route(/\/provider(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        all: [...(base?.all ?? []), ...providers],
        connected: [...(base?.connected ?? []), ...providers.map((item) => item.id)],
        default: { ...base?.default, "gpu-box": "coder-medium", "this-computer": "coder-small" },
        hosted: providers.flatMap((item, index) =>
          Object.keys(item.models).map((modelID) => ({
            providerID: item.id,
            modelID,
            origin: servers[index]!.origin,
            local: true,
          })),
        ),
      },
    }),
  )
  await page.route(/\/global\/config(?:\?|$)/, (route) => {
    if (route.request().method() === "PATCH") {
      const patch = record(route, "config") as typeof state.config
      state.config = { ...state.config, ...patch, agent: { ...state.config.agent, ...patch.agent } }
    }
    return route.fulfill({ json: state.config })
  })
  await answer("/local", (route) => {
    if (route.request().method() !== "PATCH") return status()
    const update = record(route, "local") as {
      enabled?: boolean
      web?: LocalMode.Web
      allow?: { add?: { source: string; reason: string }[]; remove?: string[] }
      endpoints?: { remove?: string[] }
      confirm?: boolean
    }
    const looser = state.policy.enabled && update.confirm !== true
    if (looser && update.enabled === false) return loosens(["turns Vector Local off"])
    if (looser && update.web && LocalPolicy.stricter(state.policy.web, update.web) !== update.web)
      return loosens([`sets Web access to ${{ ask: "Ask", network: "Your network only", none: "None" }[update.web]}`])
    state.policy = {
      ...state.policy,
      ...(update.enabled === undefined ? {} : { enabled: update.enabled }),
      ...(update.web ? { web: update.web } : {}),
      endpoints: state.policy.endpoints.filter((item) => !update.endpoints?.remove?.includes(item.origin)),
      allow: [
        ...state.policy.allow.filter((item) => !update.allow?.remove?.includes(item.source)),
        ...(update.allow?.add ?? []).map((item) => ({ ...item, added_by: "app" as const, added_at: 1 })),
      ],
    }
    return status()
  })
  await answer("/local/probe", (route) => {
    const at = String(record(route, "probe").url).replace(/\/v1$/, "")
    const known = options.down?.includes(at) ? undefined : servers.find((item) => item.origin === at)
    const found =
      known && options.changed?.includes(at)
        ? { ...known, version: "9.9.9", pin: { ...known.pin, version: "9.9.9" } }
        : known
    return found ? { server: found } : { server: null, message: `No model server Vector knows answered at ${at}.` }
  })
  await answer("/local/detect", () => servers)
  await answer("/local/recommend", () => ({
    hardware: { summary: "32 GB of unified memory", kind: "unified", total: 32e9, usable: 21e9 },
    tier: "32",
    summary: "Runs one 30B model",
    label: "Vector's suggestion",
    date: "2026-10-23",
    roles: {},
    alternatives: [],
  }))
  await answer("/local/servers", (route) => {
    const sent = record(route, "servers")
    const at = LocalPolicy.origin(String(sent.url)) ?? ""
    if (options.refused?.includes(at))
      return Response.json(
        { name: "LocalError", data: { code: "not-found", message: `Nothing answered at ${at}.` } },
        { status: 400 },
      )
    const listed = state.policy.endpoints.some((item) => item.origin === at)
    if (state.policy.enabled && !listed && sent.confirm !== true) return loosens([`lists ${at} as a model server`])
    const found = servers.find((item) => item.origin === at) ?? server(at, "1.0.0", [{ id: "coder-new", tools: true }])
    state.policy = {
      ...state.policy,
      endpoints: [...state.policy.endpoints.filter((item) => item.origin !== at), { origin: at, from: "user" }],
      pins: { ...state.policy.pins, [at]: found.pin },
    }
    return {
      provider: at === MAC ? "this-computer" : "gpu-box",
      models: found.models.filter((model) => model.tools).map((model) => model.id),
      server: found,
      status: status(),
    }
  })
  // What a first message needs, which the setup asks for each role before it lets Vector Local be turned on.
  await answer("/local/requirement", (route) => ({
    model: new URL(route.request().url()).searchParams.get("model") ?? "gpu-box/coder-large",
    tokens: 18_400,
    context: 131_072,
    output: 0,
    hosted: true,
    tools: true,
  }))
  await answer("/local/check", (route) => {
    const sent = record(route, "check")
    return {
      enabled: state.policy.enabled,
      result: state.policy.enabled ? "pass" : "off",
      rows: checkRows,
      ...(sent.model ? { model: { model: sent.model, result: "works", requests: 3, checked_at: 1 } } : {}),
    }
  })
  await answer("/local/requirement", (route) => {
    const key = new URL(route.request().url()).searchParams.get("model") ?? "gpu-box/coder-large"
    const model = servers.flatMap((item) => item.models).find((item) => key.endsWith(`/${item.id}`))
    return {
      model: key,
      tokens: 18_400,
      context: Number(model?.context ?? 0),
      output: 8_192,
      hosted: true,
      tools: model?.tools === true,
    } satisfies LocalRequirement
  })
  await answer("/local/egress/summary", () => (state.events.length ? summary : none))
  await answer("/local/egress/export", () => "time,what\n")
  await answer("/local/egress", (route) => {
    if (route.request().method() !== "DELETE") {
      asked.push({ route: "log", body: {} })
      const kept = new URL(route.request().url()).searchParams.get("kept") === "true"
      if (!options.unread) return options.restarted && !kept ? [] : state.events
      return Response.json({ name: "UnknownError", data: { message: "The log file is damaged." } }, { status: 500 })
    }
    asked.push({ route: "clear", body: {} })
    state.events = []
    return true
  })
}

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario({ board: "more", settings: "local", ...options })
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await installLocal(page, options.local ?? {}, inner.mock.provider, options.asked ?? [])
      // The boards draw the check with the page at its end and the dialogs over the page at its top. A state can only
      // press and click, so F7 goes to the end and a click on a dialog's title to the top; the app listens to neither.
      await page.addInitScript(() => {
        const scroll = (top: number) =>
          document.querySelector(`[data-vxs-settings="content"]`)?.scrollTo({ top, behavior: "instant" })
        window.addEventListener("keydown", (event) => event.key === "F7" && scroll(100_000))
        window.addEventListener("click", (event) => {
          if (event.target instanceof Element && event.target.closest(`[data-vxs="dialog"] h2`)) scroll(0)
        })
      })
    },
  }
}
