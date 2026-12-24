// Settings › Zero data retention (U56.6): the Settings scenario with a small fake engine behind the /zdr routes. It
// keeps its own state, asks for `confirm` where the real one does, and records every change it is sent, so a spec can
// say what reached it, and above all what did not.

import type { Page, Route } from "@playwright/test"
import type { EgressEvent, ZdrAttestation, ZdrModel, ZdrStatus } from "@vectordevai/sdk/v2/client"
import type { Scenario } from "./base"
import settingsScenario, { settingsSample } from "./settings"

export const HELD_CHANGE = "Turn off zero data retention"
/** Text an engine could send; the page must never read it as HTML. */
export const UNREADABLE = "Could not read <b>zdr.attested[1]</b>, so it counts for nothing."
export const SERVER_HOST = "gpu-box:8000"

const model = (
  providerID: string,
  modelID: string,
  name: string,
  rest: Omit<ZdrModel, "providerID" | "modelID" | "name">,
) => ({
  providerID,
  modelID,
  name,
  ...rest,
})
const needs = { status: "needs-agreement", refusal: "unattested-provider", short: "Needs your agreement" } as const

export const zdrModels = [
  model("on-this-computer", "small", "Small", { status: "ready" }),
  model("openai", "large", "Large", { ...needs, why: "you have not added your agreement with this provider." }),
  model("azure", "large", "Large", { ...needs, why: "you have not added your agreement with this provider." }),
  model("gpu-box", "coder", "Coder", {
    status: "needs-agreement",
    refusal: "unattested-network-server",
    short: "Server on your network",
    agreement: SERVER_HOST,
  }),
  model("free", "free-model", "Free model", { status: "not-available", refusal: "free-model", short: "Free model" }),
] as ZdrModel[]

const REFUSED: EgressEvent = {
  id: "egr_refused",
  time: Date.parse("2026-11-20T14:12:08Z"),
  source: "cloud-inference",
  purpose: "inference",
  class: "internet",
  origin: "https://models.example.com",
  method: "POST",
  decision: "block",
  rule: "zero-data-retention",
  reason: "Vector has no record that your agreement with Acme covers zero data retention.",
  carried: { personal: 0, documents: 0, repository: 0 },
  settings: ["zdr"],
  provider: "Acme",
  zdr: {
    decision: "block",
    rule: "refused",
    refusal: "unattested-provider",
    reason: "Vector has no record that your agreement with Acme covers zero data retention.",
  },
}

const off: ZdrStatus = {
  enabled: false,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: zdrModels,
  log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
}

/** The states of the page, by name, for the spec and for a shot. */
export const zdrStates = {
  off,
  on: { ...off, enabled: true },
  web: { ...off, enabled: true, web: true },
  held: { ...off, enabled: true, held: [HELD_CHANGE, "Let the agent use the web"] },
  locked: {
    ...off,
    enabled: true,
    locked: true,
    held: [HELD_CHANGE],
    attested: [{ id: "openai", operator: "OpenAI" }],
  },
  forced: { ...off, enabled: true, forced: true },
  problems: { ...off, enabled: true, problems: ["The web setting is not true or false."], unreadable: [UNREADABLE] },
  legacy: { ...off, legacy: [{ id: "openai", operator: "OpenAI", attestedAt: "2026-11-02" }] },
  attested: { ...off, enabled: true, attested: [{ id: "openai", operator: "OpenAI", attestedAt: "2026-12-01" }] },
} satisfies Record<string, ZdrStatus>

type Reply = { status: number; body?: unknown }
export type ZdrRequest = { method: string; path: string; body: unknown }
export type ZdrOptions = {
  state?: keyof typeof zdrStates
  /** What reading answers instead of a status. `never` does not answer. */
  read?: "guest" | "failure" | "never"
  /** The engine has no zero data retention. */
  unsupported?: boolean
}

export type ZdrEngine = {
  status: ZdrStatus
  read: ZdrOptions["read"]
  /** Every request that would change something, in order. */
  sent: ZdrRequest[]
  reads: number
  /** The network log. */
  log: EgressEvent[]
  /** False once the app reconnects to an engine without zero data retention. */
  supported: boolean
  /** Answers the next change instead of the engine. */
  reply?: () => Reply | Promise<Reply>
}

/** The engine's models with the agreements it holds. */
function decide(status: ZdrStatus): ZdrStatus {
  const has = (id: string) => status.attested.some((entry) => entry.id === id)
  return {
    ...status,
    models: zdrModels.map((item) =>
      item.status === "needs-agreement" && has(item.agreement ?? item.providerID)
        ? model(item.providerID, item.modelID, item.name, {
            status: "ready",
            ...(item.agreement ? { agreement: item.agreement } : {}),
          })
        : item,
    ),
  }
}

const confirmError = (changes: string[]): Reply => ({
  status: 409,
  body: { name: "ZdrConfirmError", data: { message: "This loosens zero data retention.", changes } },
})

function change(engine: ZdrEngine, request: ZdrRequest): Reply {
  const now = engine.status
  if (now.locked)
    return {
      status: 403,
      body: { name: "ZdrLockedError", data: { message: "Your organization manages these settings." } },
    }
  const body = (request.body ?? {}) as {
    enabled?: boolean
    web?: boolean
    confirm?: boolean
    changes?: string[]
    attestations?: ZdrAttestation[]
  }
  if (request.method === "PUT") {
    if (now.enabled && body.enabled === false && !body.confirm) return confirmError([HELD_CHANGE])
    if (body.web === true && !body.confirm) return confirmError(["Let the agent use the web"])
    engine.status = { ...now, enabled: body.enabled ?? now.enabled, web: body.web ?? now.web }
  }
  if (request.path === "/zdr/confirm") {
    if (JSON.stringify(body.changes) !== JSON.stringify(now.held)) return confirmError(now.held)
    engine.status = { ...now, held: [], enabled: false, web: true }
  }
  if (request.path === "/zdr/discard") engine.status = { ...now, held: [] }
  if (request.path === "/zdr/attestations") {
    if (!body.confirm) return confirmError(["Add an agreement"])
    engine.status = { ...now, attested: [...now.attested, ...(body.attestations ?? [])], legacy: [] }
  }
  if (request.method === "DELETE") {
    const id = decodeURIComponent(request.path.split("/").at(-1)!)
    engine.status = { ...now, attested: now.attested.filter((entry) => entry.id !== id) }
  }
  return { status: 200, body: decide(engine.status) }
}

type Options = Parameters<typeof settingsScenario>[0] & { zdr?: ZdrOptions }

export default function scenario(options: Options = {}): Scenario & { engine: ZdrEngine } {
  const zdr = options.zdr ?? {}
  const board = options.board ?? "general"
  const inner = settingsScenario({ ...options, settings: options.settings ?? "zdr", board })
  const engine: ZdrEngine = {
    status: decide(zdrStates[zdr.state ?? "off"]),
    read: zdr.read,
    supported: !zdr.unsupported,
    sent: [],
    reads: 0,
    log: [REFUSED],
  }
  return {
    ...inner,
    engine,
    mock: {
      ...inner.mock,
      provider: named(inner.mock.provider),
      capabilities: () => ({ zeroDataRetention: engine.supported }),
      // The app reads what an engine can do again after this event.
      events: () =>
        engine.supported || zdr.unsupported
          ? (inner.mock.events?.() ?? [])
          : [{ directory: "global", payload: { type: "global.disposed", properties: {} } }],
      eventRetry: 200,
    },
    storage: { ...inner.storage, ...sample(board) },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await routes(page, engine)
      // The engine started again since: what it kept is on disk, and only a read that asks for it says so.
      await page.route(/\/local\/egress(?:\?|$)/, (route) => {
        if (route.request().method() === "DELETE") engine.log = []
        if (route.request().method() === "DELETE") return route.fulfill({ json: true })
        return route.fulfill({ json: route.request().url().includes("kept=true") ? engine.log : [] })
      })
    },
  }
}

/** The engine always names the providers it decides on. */
function named(provider: unknown) {
  const list = provider as { all: { id: string }[] }
  const missing = Object.entries({ openai: "OpenAI", azure: "Azure" }).filter(
    ([id]) => !list.all.some((item) => item.id === id),
  )
  return {
    ...list,
    all: [...list.all, ...missing.map(([id, name]) => ({ id, name, source: "api", env: [], options: {}, models: {} }))],
  }
}

/** The boards' sample hides this page, which no board draws. Here the engine's capability decides, as in the app. */
function sample(board: "general" | "branches" | "more") {
  return Object.fromEntries(
    Object.entries(settingsSample(board).storage ?? {}).map(([key, value]) => {
      const data = JSON.parse(value)
      delete data.settings.pages.zdr
      return [key, JSON.stringify(data)]
    }),
  )
}

async function routes(page: Page, engine: ZdrEngine) {
  await page.route(/\/zdr(?:\/[^?]*)?(?:\?|$)/, async (route) => {
    const request = route.request()
    // The page's own address and its source files end in "zdr" too.
    if (!["fetch", "xhr", "preflight"].includes(request.resourceType())) return route.fallback()
    const method = request.method()
    if (method === "OPTIONS") return answer(route, { status: 204 })
    if (method === "GET") {
      engine.reads++
      if (engine.read === "never") return
      if (engine.read === "guest") return answer(route, { status: 403, body: { error: "Forbidden" } })
      if (engine.read === "failure") return answer(route, { status: 500, body: { message: "Broken" } })
      return answer(route, { status: 200, body: decide(engine.status) })
    }
    const sent = { method, path: new URL(request.url()).pathname, body: request.postDataJSON() as unknown }
    engine.sent.push(sent)
    const reply = engine.reply
    engine.reply = undefined
    return answer(route, reply ? await reply() : change(engine, sent))
  })
}

function answer(route: Route, reply: Reply) {
  return route.fulfill({
    status: reply.status,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, PUT, POST, DELETE",
    },
    body: reply.body === undefined ? "" : JSON.stringify(reply.body),
  })
}
