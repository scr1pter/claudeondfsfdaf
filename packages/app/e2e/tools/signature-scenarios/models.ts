// Settings-Models (U38A): the providers, model servers and jobs the board draws, over the Account scenario (the plan
// and its share of the month). Every model is made up and named by its number or its job. The model servers answer
// from this file: nothing is asked of a real provider, account or model.
//
// The board draws most model names as gray bars. With `bars`, a style sheet of this scenario draws the page's names
// the same way: only the gate asks for it, and the app itself always shows the names.

import type { Route } from "@playwright/test"
import accountScenario from "./account"
import type { Scenario } from "./base"

const AUTO = "vector/codium-auto"
const MODEL_KEY = "vector.global.dat:model"
const GPU = "http://gpu-box:8000"
const HERE = "http://localhost:8080"

export type ModelsOptions = {
  /** Vector Local on: Codium and the two cloud providers are refused. */
  local?: boolean
  /** Only the models the board's job menu lists are in the picker (that board state shows no provider card). */
  menu?: boolean
  bars?: boolean
  /**
   * With `local`: also list the models of every refused provider, as the board draws them. The engine does not: it
   * lists only those of providers in its public catalog. For the gate alone, to compare the drawing.
   */
  refusedModels?: boolean
  /** The model saved for the Vectorscope job (agent.review.model). Default: Codium Auto, as on the board. */
  reviewer?: string
  /** VectorScope's own reviews are on, with this model or none. */
  scope?: { model?: string }
  /** The page gets `window.failConfig(true)`: from then on the global config cannot be read. */
  failConfig?: boolean
  /** The status the Vector Local routes answer an invited guest with. */
  guest?: boolean
  /** The model servers' answer to being read: found (default), or not. */
  probe?: "none"
  /** The models each server answers a check with. Default: it works. */
  check?: "works" | "ask" | "error"
  /** The repository's own .vector/review.json, or a read that fails. Default: there is no file. */
  review?: Record<string, unknown> | "error"
  /** A company lock on the jobs' models. */
  locked?: boolean
  /** Vector's shared free models are connected too. */
  free?: boolean
  /** An engine that names a plan only for a model the account does not have. */
  unnamed?: boolean
}
type Options = Parameters<typeof accountScenario>[0] & ModelsOptions

/** Each name's bar on the board, and whether the picker shows the model. */
const codium = [
  { width: 112, on: true, plan: "vector-10" },
  { width: 96, on: true, plan: "vector-10" },
  { width: 128, on: false, plan: "vector-10" },
  { width: 104, on: true, plan: "vector-10" },
  { width: 88, on: true, plan: "vector-100" },
  { width: 120, on: true, plan: "vector-200" },
].map((item, index) => ({ ...item, id: `codium-${index + 2}`, name: `Codium model ${index + 2}` }))
const key = [132, 108, 120, 96, 112, 124, 100, 136, 92, 116, 104, 128].map((width, index) => ({
  width,
  on: [0, 1, 3, 6].includes(index),
  id: `key-${index + 1}`,
  name: `Your API key model ${index + 1}`,
}))
const custom = [116, 92, 104].map((width, index) => ({
  width,
  on: index < 2,
  id: `custom-${index + 1}`,
  name: `Custom provider model ${index + 1}`,
}))
/** The three the board's job menu lists, with their bars there. */
const menuBars: Record<string, number> = { "key-1": 120, "key-2": 96, "key-3": 108 }

const provider = (
  id: string,
  name: string,
  source: string,
  models: { id: string; name: string; freeModel?: object }[],
) => ({
  id,
  name,
  source,
  // Its own endpoint, as a provider outside the reviewed catalog has.
  npm: "@ai-sdk/openai-compatible",
  env: [],
  options: {},
  models: Object.fromEntries(
    models.map((model) => [
      model.id,
      {
        limit: { context: 200_000, output: 8_000 },
        cost: { input: 0, output: 0 },
        variants: {},
        ...model,
        providerID: id,
      },
    ]),
  ),
})
/**
 * Vector's shared free models: one whose provider may train on prompts, one whose provider does not, and the free router,
 * which Vector lists under a name of its own ("Auto (free)").
 */
export const FREE = provider("vector", "Vector", "custom", [
  { id: "free-1", name: "Free model 1", freeModel: { source: "shared", dataPolicy: "may-train" } },
  { id: "free-2", name: "Free model 2", freeModel: { source: "shared", dataPolicy: "no-training" } },
  { id: "openrouter/free", name: "Free Models Router", freeModel: { source: "shared", dataPolicy: "may-train" } },
])
const server = (id: string, context: number, toolcall = true) => ({
  id,
  name: id,
  limit: { context, output: 8_000 },
  capabilities: { toolcall, output: { text: toolcall } },
})
const gpu = [server("coder-large", 128_000), server("coder-medium", 64_000), server("embed-small", 8_000, false)]
/** Its id and its provider's name are not what the card shows, so a search can be tried on each. */
const here = [{ ...server("coder-small", 32_000), id: "cs-32" }]
const servers: Record<string, { class: string; models: { id: string }[] }> = {
  [GPU]: { class: "your-network", models: gpu },
  [HERE]: { class: "this-computer", models: here },
}

/** As the engine answers GET /provider (engine handlers/provider.ts). */
function providers(local: boolean, drawn: boolean, free: boolean, unnamed: boolean) {
  const cloud = [
    provider("vector-plan", "Vector Codium", "api", [
      { id: AUTO, name: "Codium Auto" },
      ...codium.map((model) => ({
        id: model.id,
        name: model.name,
        codium: {
          ...(unnamed ? {} : { minPlan: model.plan }),
          ...(model.plan === "vector-200" ? { locked: { plan: model.plan, name: "Ultra" } } : {}),
        },
      })),
    ]),
    provider(
      "your-api-key",
      "Your API key",
      "api",
      key.map(({ id, name }) => ({ id, name })),
    ),
    provider(
      "custom-provider",
      "Custom provider",
      "custom",
      custom.map(({ id, name }) => ({ id, name })),
    ),
    ...(free ? [FREE] : []),
  ]
  const hosted = [
    provider("gpu-box", "Rack models", "config", gpu),
    provider("this-computer", "Desk models", "config", here),
  ]
  // While Vector Local is on, a refused provider keeps only its public catalog entry, which has source "custom"; Codium
  // and one a person set up are not in that catalog.
  const listed =
    !local || drawn
      ? cloud
      : cloud.filter((item) => item.id === "your-api-key").map((item) => ({ ...item, source: "custom" }))
  return {
    all: [...listed, ...hosted],
    connected: [...(local ? [] : cloud), ...hosted].map((item) => item.id),
    default: { "vector-plan": AUTO },
    unavailable: local
      ? cloud.map((item) => ({
          id: item.id,
          reason: "off-in-local",
          message: `${item.id}: off in Vector Local. ${WHY}`,
        }))
      : [],
    hosted: [
      ...gpu.map((model) => ({ providerID: "gpu-box", modelID: model.id, origin: GPU, local: true })),
      ...here.map((model) => ({ providerID: "this-computer", modelID: model.id, origin: HERE, local: true })),
    ],
  }
}

const WHY = "Its models run on servers outside your company."

const policy = (options: ModelsOptions) => ({
  enabled: options.local === true,
  web: "none",
  lock: options.locked === true,
  endpoints: [
    { origin: GPU, from: "user" },
    { origin: HERE, from: "user" },
  ],
  web_domains: { allow: [], deny: [] },
  allow: [],
  user_may: [],
  locked_keys: options.locked ? ["model", "agent"] : [],
  endpoint_domains: [],
  warnings: [],
})

type Messages = Scenario["mock"]["pageMessages"]
const localSession =
  (messages: Messages): Messages =>
  (...args) =>
    JSON.parse(
      JSON.stringify(messages(...args))
        .replaceAll("vector-plan", "gpu-box")
        .replaceAll(AUTO, "coder-large"),
    ) as ReturnType<Messages>

const CHECKS = {
  works: { result: "works" },
  ask: { result: "ask", message: "coder-large may not fit in the free memory on gpu-box." },
}

const bars = () =>
  [
    ["vector-plan", codium, "45%"] as const,
    ["your-api-key", key, "55%"] as const,
    ["custom-provider", custom, "55%"] as const,
  ]
    .flatMap(([id, models, most]) =>
      models.map((model) => {
        const name = `[data-part="name"][data-model="${id}/${model.id}"]`
        const menu = menuBars[model.id]
        return [
          `${name}{flex:none;display:block;width:${model.width}px;max-width:${most};height:8px;border-radius:4px;background:rgba(255,255,255,0.08)}`,
          `${name}>span{opacity:0}`,
          menu ? `[data-vxs-models-menu] ${name}{width:${menu}px;max-width:none}` : "",
        ].join("")
      }),
    )
    .join("\n")

export default function scenario(options: Options = {}): Scenario {
  const inner = accountScenario(options)
  const directory = inner.directory
  const shown = (id: string, on: boolean) => (options.menu ? id in menuBars : on)
  const hidden = [
    ...codium.map((model) => ({ providerID: "vector-plan", modelID: model.id, on: shown(model.id, model.on) })),
    ...key.map((model) => ({ providerID: "your-api-key", modelID: model.id, on: shown(model.id, model.on) })),
    ...custom.map((model) => ({ providerID: "custom-provider", modelID: model.id, on: shown(model.id, model.on) })),
  ]
    .filter((item) => !item.on)
    .map(({ providerID, modelID }) => ({ providerID, modelID, visibility: "hide" }))
  return {
    ...inner,
    mock: {
      ...inner.mock,
      provider: providers(
        options.local === true,
        options.refusedModels === true,
        options.free === true,
        options.unnamed === true,
      ),
      // With Vector Local on, the open session last ran on a model it allows, or the app would say it chose another.
      ...(options.local ? { pageMessages: localSession(inner.mock.pageMessages) } : {}),
      globalConfig: {
        provider: { "custom-provider": { name: "Custom provider", npm: "@ai-sdk/openai-compatible" } },
        agent: {
          review: { model: options.reviewer ?? `vector-plan/${AUTO}` },
          ...(options.scope?.model ? { vectorscope: { model: options.scope.model } } : {}),
        },
        ...(options.scope ? { experimental: { vectorscope: true } } : {}),
      },
      ...(options.review && options.review !== "error"
        ? {
            fileContent: (path: string) =>
              path === ".vector/review.json"
                ? { type: "text", content: JSON.stringify(options.review) }
                : { type: "text", content: "" },
          }
        : { fileContent: () => ({ type: "text", content: "" }) }),
    },
    storage: {
      ...inner.storage,
      [MODEL_KEY]: JSON.stringify({
        ...JSON.parse(inner.storage[MODEL_KEY] ?? "{}"),
        user: hidden,
        ...(options.local ? { recent: [{ providerID: "gpu-box", modelID: "coder-large" }], variant: {} } : {}),
      }),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      const answer = (route: Route, body: unknown, status = 200) =>
        route.fulfill({
          status,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(body),
        })
      const asked = (route: Route) =>
        ["GET", "POST"].includes(route.request().method()) && ["fetch", "xhr"].includes(route.request().resourceType())
      await page.route(/\/local(?:\?|$)/, (route) =>
        options.guest && asked(route)
          ? answer(route, { message: "Not allowed." }, 403)
          : asked(route)
            ? answer(route, {
                policy: policy(options),
                locked: options.locked ? ["model", "agent"] : [],
                log: { directory: `${directory}/log`, retain_days: 14 },
                agent: false,
                sources: [],
              })
            : route.fallback(),
      )
      // What Settings > Vector Local reads besides: nothing was sent yet.
      await page.route(/\/local\/egress\/summary(?:\?|$)/, (route) =>
        asked(route)
          ? answer(route, {
              requests: 0,
              helper_requests: 0,
              model_calls: {},
              pages: 0,
              hosts: 0,
              searches: 0,
              carried: { personal: 0, documents: 0, repository: 0 },
              blocked: {},
            })
          : route.fallback(),
      )
      await page.route(/\/local\/probe(?:\?|$)/, (route) => {
        if (!asked(route)) return route.fallback()
        const url = (route.request().postDataJSON() as { url: string }).url
        const found = options.probe === "none" ? undefined : servers[url]
        if (!found) return answer(route, { server: null, message: "No model server answered." })
        return answer(route, {
          server: {
            kind: "openai-compatible",
            name: new URL(url).hostname,
            origin: url,
            baseURL: `${url}/v1`,
            class: found.class,
            encrypted: false,
            models: found.models.map((model) => ({ id: model.id })),
            pin: { kind: "openai-compatible" },
          },
        })
      })
      await page.route(/\/local\/check(?:\?|$)/, (route) => {
        if (!asked(route)) return route.fallback()
        const body = route.request().postDataJSON() as { model: string; confirmed?: boolean }
        if (options.check === "error") return answer(route, { message: "The server did not answer." }, 500)
        return answer(route, {
          enabled: options.local === true,
          result: "pass",
          rows: [],
          model: {
            model: body.model,
            requests: 2,
            checked_at: 0,
            ...CHECKS[options.check === "ask" && !body.confirmed ? "ask" : "works"],
          },
        })
      })
      if (options.review === "error")
        await page.route(/\/file\/content(?:\?|$)/, (route) =>
          asked(route) ? answer(route, { message: "The file could not be read." }, 500) : route.fallback(),
        )
      if (options.failConfig) {
        const state = { failing: false }
        await page.route(/\/global\/config(?:\?|$)/, (route) =>
          state.failing && route.request().method() === "GET" && asked(route)
            ? answer(route, { message: "The config could not be read." }, 500)
            : route.fallback(),
        )
        await page.exposeFunction("failConfig", (failing: boolean) => (state.failing = failing))
      }
      if (!options.bars) return
      await page.addInitScript((css) => {
        document.addEventListener("DOMContentLoaded", () => {
          document.head.append(Object.assign(document.createElement("style"), { textContent: css }))
        })
      }, bars())
    },
  }
}
