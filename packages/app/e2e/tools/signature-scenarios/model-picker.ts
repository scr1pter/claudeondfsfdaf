// The model picker's data (U24A): the providers, plans and recent choices the Models board draws, on top of the sidebar
// and header samples. The board names only some models and draws the rest as grey bars; those get made-up names here, so
// a state masks their rows. base.ts, header.ts and sidebar.ts stay as they are; this file wraps what they build. U24B
// adds what the engine says about Vector Local (`sent`) and about the free models' training question (`accepted`).

import type { Page, Route } from "@playwright/test"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { OFF_IN_LOCAL } from "@vectordevai/schema/provider-unavailable"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { minutes, NOW, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import sidebarScenario from "./sidebar"

export type ModelsOptions = ScenarioOptions & {
  /** `codium`: signed in on Codium Max. `free`: signed in without a plan. `keys`: signed out, on an API key. */
  account?: "codium" | "free" | "keys"
  /** Vector Local is on: only the hosted servers' models are left, and the rest say why they are off. */
  local?: boolean
  /** Today's free limit is used. */
  limit?: boolean
  /** Zero data retention is on, and these models are not Ready under it. */
  zdr?: ZdrStatus["models"]
  /** Zero data retention is off, and `zdr` is only what the engine would hold a chat to. */
  zdrOff?: boolean
  /** The open chat began under zero data retention. */
  zdrStarted?: boolean
  /** Extra providers in the list, for the specs. */
  extra?: Record<string, unknown>[]
  /** U24B: the engine's own answers about Vector Local, which is on. Left out, the engine has none, as before. */
  sent?: {
    web?: LocalMode.Web
    /** A company set the policy. */
    lock?: boolean
    /** Changes to the person's config that wait for them. */
    held?: string[]
    /** The session's counters: the board's when left out, `none` when the engine has none, `slow` when it never answers. */
    counters?: "none" | "slow"
  }
  /** U24B: whether "May train on your prompts" was accepted. Left out, the engine does not answer that question. */
  accepted?: boolean
}

const CODIUM = "vector-plan"
const NOTIFICATIONS = "vector.global.dat:notification"
const MODEL = "vector.global.dat:model"
const SAMPLE = "vector.signature.sample.v1"
const LAST_LINES =
  "Findings now carry an evidence state: checked, missing or stale. The review card shows a note for missing and stale evidence. I asked Vectorscope to review the change.\n\nFixed: evidence older than the head commit now reads ‘Evidence may be stale’. Ready for your review: 6 files,"

type Fields = { context?: number; price?: number; effort?: boolean; released?: string } & Record<string, unknown>

const model = (providerID: string, id: string, name: string, fields: Fields = {}) => {
  const { context, price, effort, released, ...rest } = fields
  return {
    id,
    name,
    providerID,
    limit: { context: context ?? 0 },
    cost: { input: price ?? 0, output: price ?? 0, cache: { read: 0, write: 0 } },
    capabilities: { toolcall: true, output: { text: true } },
    variants: effort ? { low: {}, medium: {}, high: {}, xhigh: {} } : {},
    ...(released ? { release_date: released } : {}),
    ...rest,
  }
}
const provider = (id: string, name: string, source: string, models: { id: string }[], rest = {}) => ({
  id,
  name,
  source,
  env: [],
  options: {},
  models: Object.fromEntries(models.map((item) => [item.id, item])),
  ...rest,
})

const codium = () => {
  const item = (id: string, name: string, context: number, listing?: Record<string, unknown>) =>
    model(CODIUM, id, name, { context, effort: true, ...(listing ? { codium: listing } : {}) })
  const ultra = { locked: { plan: "vector-200", name: "Ultra" } }
  const manual = { manualOnly: true }
  return provider(CODIUM, "Vector Codium", "custom", [
    model(CODIUM, "vector/codium-auto", "Codium Auto", { effort: true, codium: { auto: {} } }),
    item("deepseek-v4-1-flash", "DeepSeek V4.1 Flash 1017", 262_144),
    item("claude-haiku-5-5", "Claude Haiku 5.5", 64_000),
    item("gpt-6-luna", "GPT-6 Luna", 256_000),
    item("gpt-6-1-sol-high", "GPT-6.1 Sol High", 128_000),
    item("kimi-k3-1-pro", "Kimi K3.1 Pro", 128_000),
    item("gemini-4-argon", "Gemini 4 Argon", 128_000),
    item("kimi-k3-1-pro-long", "Kimi K3.1 Pro Long", 512_000, manual),
    item("gemini-4-argon-long", "Gemini 4 Argon Long", 512_000, manual),
    item("deepseek-v4-1-flash-long", "DeepSeek V4.1 Flash Long", 512_000, manual),
    item("claude-sonnet-5-5", "Claude Sonnet 5.5", 200_000),
    item("gpt-6-1-sol-deep", "GPT-6.1 Sol Deep", 128_000),
    item("kimi-k3-1-pro-fast", "Kimi K3.1 Pro Fast", 128_000, manual),
    item("gemini-4-argon-fast", "Gemini 4 Argon Fast", 128_000, manual),
    item("claude-opus-5-5", "Claude Opus 5.5", 200_000, ultra),
    item("gpt-6-1-sol-deepest", "GPT-6.1 Sol Deepest", 256_000, ultra),
  ])
}

const free = () => {
  const item = (id: string, name: string, dataPolicy: string, context?: number) =>
    model("vector", id, name, { context, freeModel: { source: "shared", dataPolicy } })
  return provider("vector", "Vector", "custom", [
    item("openrouter/free", "Free Models Router", "may-train"),
    item("sample/north-coder:free", "North Coder", "may-train", 128_000),
    item("sample/harbor-code:free", "Harbor Code", "no-training", 256_000),
    item("sample/juniper-large:free", "Juniper Large", "may-train", 128_000),
    item("sample/lantern-mini:free", "Lantern Mini", "no-training", 64_000),
    item("sample/quarry-next:free", "Quarry Next", "no-training", 128_000),
  ])
}

const OWN = [
  ["claude-opus-5-5", "Claude Opus 5.5"],
  ["claude-haiku-5-5", "Claude Haiku 5.5"],
  ["claude-opus-5-1", "Claude Opus 5.1"],
  ["claude-haiku-5-1", "Claude Haiku 5.1"],
  ["claude-opus-5", "Claude Opus 5"],
  ["claude-haiku-5", "Claude Haiku 5"],
  ["claude-opus-4-8", "Claude Opus 4.8"],
  ["claude-haiku-4-8", "Claude Haiku 4.8"],
  ["claude-opus-4-5", "Claude Opus 4.5"],
  ["claude-haiku-4-5", "Claude Haiku 4.5"],
  ["claude-opus-4-1", "Claude Opus 4.1"],
]
const key = () =>
  provider("anthropic", "Anthropic", "api", [
    model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5", {
      context: 200_000,
      price: 3,
      effort: true,
      released: "2026-11-20",
    }),
    ...OWN.map(([id, name], index) =>
      model("anthropic", id!, name!, {
        context: 200_000,
        price: 3,
        effort: true,
        released: new Date(Date.UTC(2026, 9, 20) - index * 40 * 86_400_000).toISOString().slice(0, 10),
      }),
    ),
  ])

const custom = () =>
  provider("acme-gateway", "Acme gateway", "config", [
    model("acme-gateway", "acme-large", "acme-large", { context: 128_000 }),
    model("acme-gateway", "acme-small", "acme-small", { context: 32_000 }),
    model("acme-gateway", "acme-review", "acme-review", { context: 64_000 }),
  ])

// Two model servers someone hosts: one on the network, one on this computer.
const box = () =>
  provider("gpu-box", "GPU box", "config", [
    model("gpu-box", "coder-large", "coder-large", { context: 128_000 }),
    model("gpu-box", "coder-medium", "coder-medium", { context: 64_000 }),
    // It can't chat: only Manage models lists it.
    model("gpu-box", "embed-small", "embed-small", {
      capabilities: { toolcall: false, input: { text: true }, output: { text: true } },
    }),
  ])
const here = () =>
  provider("ollama", "Ollama", "config", [model("ollama", "coder-small", "coder-small", { context: 32_000 })])
const hosted = [
  { providerID: "gpu-box", modelID: "coder-large", origin: "http://gpu-box:8000", local: false },
  { providerID: "gpu-box", modelID: "coder-medium", origin: "http://gpu-box:8000", local: false },
  { providerID: "gpu-box", modelID: "embed-small", origin: "http://gpu-box:8000", local: false },
  { providerID: "ollama", modelID: "coder-small", origin: "http://127.0.0.1:11434", local: true },
]

const off = (id: string, why: string) => ({ id, reason: "off-in-local", message: `${id}: off in Vector Local. ${why}` })

const SENT = {
  requests: 24,
  helper_requests: 4,
  model_calls: { "http://gpu-box:8000": 14 },
  pages: 2,
  hosts: 3,
  searches: 1,
  carried: { personal: 0, documents: 0, repository: 2 },
  blocked: { webfetch: 1 },
}

const reply = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

/** Vector Local's routes: the status, a session's counters and its network log. */
async function answerLocal(page: Page, sent: NonNullable<ModelsOptions["sent"]>) {
  const policy = {
    ...LocalPolicy.OFF,
    enabled: true,
    web: sent.web ?? "network",
    lock: sent.lock ?? false,
    endpoints: hosted.map((item) => ({ origin: item.origin, from: "user" })),
  }
  await page.route(/\/local(?:\?|$)/, (route) =>
    reply(route, {
      policy,
      ...(sent.held ? { held: { proposed: policy, changes: sent.held } } : {}),
      locked: [],
      log: { directory: "/Users/you/.local/share/vector/local", retain_days: 30 },
      agent: false,
      sources: LocalSources.SOURCES,
    }),
  )
  await page.route(/\/local\/egress\/summary(?:\?|$)/, (route) => {
    if (sent.counters === "slow") return
    if (sent.counters === "none") return reply(route, { name: "NotFoundError", data: {} }, 404)
    return reply(route, SENT)
  })
  await page.route(/\/local\/egress(?:\?|$)/, (route) => reply(route, []))
}

/** The one acceptance for every free model that may train on prompts, kept by the engine. */
async function answerConsent(page: Page, accepted: boolean) {
  const state = { training: accepted }
  await page.route(/\/provider\/free-models\/consent(?:\?|$)/, (route) => {
    if (route.request().method() === "POST") state.training = true
    return reply(route, state)
  })
}

const CURRENT = {
  codium: { providerID: CODIUM, modelID: "vector/codium-auto" },
  free: { providerID: "vector", modelID: "openrouter/free" },
  keys: { providerID: "anthropic", modelID: "claude-sonnet-5-5" },
  local: { providerID: "gpu-box", modelID: "coder-medium" },
}

type Item = { info: Record<string, unknown> & { role?: string }; parts: { text?: string }[] }

export default function scenario(options: ModelsOptions = {}): Scenario {
  const account = options.account ?? "codium"
  const inner = sidebarScenario({ ...options, header: true })
  const current = CURRENT[options.local ? "local" : account]
  const cloud = [...(account === "codium" ? [codium()] : []), ...(account === "keys" ? [] : [free()]), key()]
  const providers = [...cloud, custom(), box(), here(), ...((options.extra ?? []) as { id: string }[])]
  const messages = inner.mock.pageMessages
  // The scenario's routes serve these same rows, so the mark goes on the row itself.
  if (options.zdrStarted)
    Object.assign(inner.mock.sessions.find((row) => row.id === inner.sessionID)!, {
      metadata: { "vector.zdr": { since: 1 } },
    })
  const notifications = JSON.parse(inner.storage[NOTIFICATIONS] ?? '{"list":[]}') as { list: unknown[] }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      ...(options.zdr ? { capabilities: { zeroDataRetention: true } } : {}),
      provider: {
        all: providers,
        connected: options.local ? ["gpu-box", "ollama"] : providers.map((item) => item.id),
        default: { [current.providerID]: current.modelID },
        hosted,
        ...(options.local
          ? {
              unavailable: [
                off(CODIUM, OFF_IN_LOCAL.vector),
                off("vector", OFF_IN_LOCAL.vector),
                off("anthropic", OFF_IN_LOCAL.cloud("https://api.anthropic.com")),
                off("acme-gateway", OFF_IN_LOCAL.cloud("https://models.acme.test")),
                ...((options.extra ?? []) as { id: string }[]).map((item) =>
                  off(item.id, OFF_IN_LOCAL.cloud(`https://api.${item.id}.test`)),
                ),
              ],
            }
          : {}),
      },
      // The open session runs on the current model.
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== WARN_ID) return page
        return {
          ...page,
          items: page.items.map((item) => ({
            ...item,
            // The board's own last lines, which the picker stands in front of.
            parts: item.parts.map((part) =>
              part.text?.startsWith("Findings now carry") ? { ...part, text: LAST_LINES } : part,
            ),
            info:
              item.info.role === "user"
                ? {
                    ...item.info,
                    model: { ...current, ...(account === "free" || options.local ? {} : { variant: "medium" }) },
                  }
                : { ...item.info, ...current },
          })),
        }
      },
    },
    storage: {
      ...inner.storage,
      [MODEL]: JSON.stringify({
        user: [],
        recent:
          account === "codium" && !options.local
            ? [
                current,
                { providerID: CODIUM, modelID: "claude-sonnet-5-5" },
                { providerID: CODIUM, modelID: "gpt-6-1-sol-high" },
                { providerID: "gpu-box", modelID: "coder-medium" },
              ]
            : [current],
        variant: { [`${current.providerID}/${current.modelID}`]: "medium" },
      }),
      // The composer's ring is a Codium subscriber's only.
      ...(account === "codium" ? {} : { "vector.signature.fake.codium.v1": "" }),
      // The web build has no account bridge: in development the picker reads who is signed in, and on what plan, here.
      [SAMPLE]: JSON.stringify(
        account === "keys"
          ? { signedOut: true }
          : { account: { name: "You", ...(account === "codium" ? { plan: "Max", left: 64 } : { plan: "Free" }) } },
      ),
      ...(options.limit
        ? {
            [NOTIFICATIONS]: JSON.stringify({
              list: [
                ...notifications.list,
                {
                  type: "error",
                  directory: inner.directory,
                  session: WARN_ID,
                  time: minutes(5),
                  viewed: true,
                  error: {
                    name: "FreeModelsLimitError",
                    data: { message: "The free limit is used.", reason: "user_daily", resetAt: NOW + 14 * 3_600_000 },
                  },
                },
              ],
            }),
          }
        : {}),
    },
    setup: async (page: Page, baseURL: string) => {
      await inner.setup?.(page, baseURL)
      const data = (route: Route) =>
        route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
      // The gateway and the two servers are the person's own entries in vector.json.
      await page.route(/\/(?:global\/)?config(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({
            provider: { "acme-gateway": { name: "Acme gateway", npm: "@ai-sdk/openai-compatible", models: {} } },
          }),
        })
      })
      if (options.sent) await answerLocal(page, options.sent)
      if (options.accepted !== undefined) await answerConsent(page, options.accepted)
      if (!options.zdr) return
      const status: ZdrStatus = {
        enabled: !options.zdrOff,
        web: false,
        attested: [],
        forced: false,
        locked: false,
        held: [],
        problems: [],
        unreadable: [],
        legacy: [],
        review: { privacy: "standard", attested: [] },
        models: options.zdr,
        log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
      }
      await page.route(/\/zdr(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(status),
        })
      })
    },
  }
}
