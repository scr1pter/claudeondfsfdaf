// The Codium board's other views (U32): Done by Morning's form and its jobs over cloud.ts's cloud computer chat, and
// with `chat` the Warn session, for the 80% alert and a turn refused because this month's Codium is used.
//
// Fakes only, as in cloud.ts, which stays as it is: this file wraps its stand-in service. The queue lives in the page:
// queueing, cancelling and approving change it there, and what would open in the browser is only written down.

import type { Page, Route } from "@playwright/test"
import { minutes, type Scenario, WARN_ID } from "./base"
import cloudScenario, { installCloud, type CloudOptions, type CloudWindow, type HostedCall } from "./cloud"
import sidebarScenario from "./sidebar"

export { CLOUD_ID } from "./cloud"
/** A subagent's session of the sample, which has no message box. */
export const SUBAGENT_ID = "ses_hands_review"
const NOTIFICATIONS = "vector.global.dat:notification"
export const QUEUED_JOB = `jb_${"q".repeat(26)}`
export const REPORTED_JOB = `jb_${"r".repeat(26)}`
/** The id a job queued in the page gets. */
export const NEW_JOB = `jb_${"n".repeat(26)}`
export const RENEWS = Date.parse("2027-12-01T12:00:00.000Z")
/** What the engine writes for a month used up (packages/core/src/model-plan-status.ts), as a failed turn stores it. */
export const USED_UP = "You've used this month's Vector Codium. See plans at https://vectordev.ai/codium"

type Job = { id: string; state: string; [key: string]: unknown }
type Plan = {
  id: string
  name: string
  left: number
  renewsAt: number
  cancelAtPeriodEnd: boolean
  scheduled?: { id: string; name: string; at: number }
}
export type CodiumOptions = CloudOptions & {
  /** The Warn session in place of the cloud computer's chat. */
  chat?: boolean
  /** The account's Codium plan over a Max plan with 64% left. `null`: signed in without a plan. */
  plan?: Partial<Plan> | null
  /** The last turn of the Warn session was refused with these words. */
  refused?: string
  /** The models beside the plan: the board's two, `free` for the free ones alone, `none` for none. */
  outside?: "free" | "none"
  /** Today's free limit is used until then. */
  freeLimit?: number
  /** The queue. Default: the board's two jobs. */
  jobs?: Job[]
  queue?: "open" | "waiting" | "paused" | "closed"
  /** The jobs whose report returns to this chat. Default: the queued one. */
  connected?: string[]
  /** The engine is too old to connect a job to a chat. */
  oldEngine?: boolean
  /** The estimate's band for every job, in place of the board's per size and length. */
  share?: string
}

export type CodiumWindow = CloudWindow & {
  __codium: {
    jobs: Job[]
    /** What opened outside the app: links, pull requests and recordings. */
    opened: { kind: string; url: string }[]
    notices: { title: string; body?: string }[]
    /** Sets the account's plan, which the app hears of only when it reads. */
    plan(plan: Partial<Plan> | null): void
    /** Sets it and has every open view read it again, as the desktop's account change does. `email`: someone else. */
    account(plan: Partial<Plan> | null, email?: string): void
    reads: number
  }
}

const job = (id: string, title: string, rest: Omit<Job, "id"> & { state: string }) => ({
  id,
  title,
  prompt: `${title}.`,
  criteria: ["The site builds", "Every page test passes", "The home page looks the same"],
  size: "standard",
  jobMinutes: 60,
  startAfter: minutes(600),
  createdAt: minutes(700),
  ...rest,
})

export const JOBS = [
  job(QUEUED_JOB, "Upgrade the site’s framework on vectordev.ai", {
    state: "queued",
    deliverBy: Date.parse("2026-12-10T06:00:00.000Z"),
  }),
  job(REPORTED_JOB, "Update the docs site’s dependencies", {
    state: "reported",
    deliverBy: Date.parse("2026-12-09T06:00:00.000Z"),
    recording: { segments: 4, until: Date.parse("2026-12-23T06:00:00.000Z") },
    report: {
      summary:
        "Updated the docs site’s dependencies and rebuilt it. Every page test passes, but the home page’s header now wraps onto two lines.",
      links: [],
      pullRequest: "https://github.com/vector-samples/docs-site/pull/12",
      submittedAt: Date.parse("2026-12-09T05:52:00.000Z"),
      judged: true,
      results: [
        { criterion: "The site builds", pass: true },
        { criterion: "Every page test passes", pass: true },
        { criterion: "The home page looks the same", pass: false },
      ],
    },
  }),
] satisfies Job[]

type Install = { plan: Plan | null; jobs: Job[]; queue: string; share?: string; newJob: string }

/** Runs in the page, after cloud.ts's stand-in. */
function fakeCodium(options: Install) {
  const page = window as unknown as CodiumWindow & {
    __hostedPlatform: {
      hosted: Record<string, unknown>
      vectorAccount: Record<string, unknown>
      usageAlerts?: Record<string, unknown>
    }
  }
  const { hosted, vectorAccount } = page.__hostedPlatform
  // Which alerts went, as the main process keeps it for all windows.
  const alerted = new Set<string>()
  page.__hostedPlatform.usageAlerts = {
    claim: async (key: string) => !alerted.has(key) && !!alerted.add(key),
    release: async (key: string) => void alerted.delete(key),
  }
  const service = hosted.request as (input: HostedCall) => Promise<{ ok: boolean; body?: Record<string, unknown> }>
  const accounts = new Set<(status: unknown) => void>()
  const signedIn = { authenticated: true, pending: false, email: "you", name: "You" }
  const codium: CodiumWindow["__codium"] = {
    jobs: options.jobs,
    opened: [],
    notices: [],
    reads: 0,
    plan: (plan) => void (options.plan = plan && ({ ...options.plan, ...plan } as Plan)),
    account: (plan, email) => {
      codium.plan(plan)
      if (email) signedIn.email = email
      accounts.forEach((listener) => listener(signedIn))
    },
  }
  page.__codium = codium

  // The shares the board writes for each size and length.
  const bands: Record<string, Record<number, string>> = {
    standard: { 15: "under 1%", 30: "1–2%", 60: "2–5%", 120: "5–10%" },
    large: { 15: "1–2%", 30: "2–5%", 60: "5–10%", 120: "10–20%" },
  }
  const body = (input: HostedCall): Record<string, unknown> | undefined => {
    const found = codium.jobs.find((item) => item.id === input.id)
    if (input.kind === "estimate")
      return { share: options.share ?? bands[String(input.size)]?.[Number(input.minutes)] ?? "2–5%" }
    if (input.kind === "jobs") return { available: true, queue: options.queue, jobs: codium.jobs }
    if (input.kind === "queue") {
      const queued = {
        ...input,
        id: options.newJob,
        state: "queued",
        startAfter: Date.now(),
        createdAt: Date.now(),
      }
      codium.jobs = [queued, ...codium.jobs]
      return { job: queued }
    }
    if (!found) return undefined
    if (input.kind === "cancel-job") {
      Object.assign(found, { state: "cancelled", reason: "cancelled" })
      return { job: found }
    }
    if (input.kind === "approve-job") {
      found.approvedAt = Date.now()
      return { job: found, url: (found.report as { pullRequest: string }).pullRequest }
    }
    if (input.kind === "job")
      return {
        job: found,
        recording: {
          segments: [1, 2, 3, 4].map((n) => ({
            n,
            url: `https://${"0".repeat(32)}.r2.cloudflarestorage.com/recordings/${n}.webm`,
            expiresAt: Date.now() + 900_000,
          })),
        },
      }
    return undefined
  }
  hosted.request = async (input: HostedCall) => {
    // cloud.ts writes the call down and answers a refusal.
    const answer = await service(input)
    if (!answer.ok) return answer
    if (input.kind === "status")
      return {
        ok: true,
        body: {
          ...answer.body,
          plan: { ...(answer.body!.plan as object), jobMinutes: 120, sizes: ["standard", "large"] },
        },
      }
    const own = body(input)
    return own ? { ok: true, body: structuredClone(own) } : answer
  }
  hosted.open = async (input: { kind: string; url: string }) => {
    codium.opened.push(input)
    return { ok: true }
  }

  const read = vectorAccount.codium as () => Promise<Record<string, unknown>>
  Object.assign(vectorAccount, {
    status: async () => signedIn,
    onChange: (listener: (status: unknown) => void) => {
      accounts.add(listener)
      return () => accounts.delete(listener)
    },
    // What Settings › Account lists under Monthly plans. Names only: this scenario sells nothing.
    offers: async () => ({
      enabled: true,
      plans: [
        { id: "pro", name: "Pro", available: true },
        { id: "max", name: "Max", available: true },
      ],
    }),
    codium: async () => {
      codium.reads++
      const status = await read()
      const left = options.plan?.left ?? 0
      return {
        ...status,
        enabled: true,
        access: true,
        purchased: { bought: false },
        empty: Boolean(options.plan) && left === 0,
        low: Boolean(options.plan) && left > 0 && left <= 0.2,
        plan: options.plan ?? undefined,
      }
    },
  })

  const open = window.open.bind(window)
  window.open = (url, ...rest) => {
    if (!String(url).startsWith("https:")) return open(url, ...rest)
    codium.opened.push({ kind: "link", url: String(url) })
    return null
  }
  class FakeNotification {
    static permission = "granted"
    static requestPermission = async () => "granted"
    onclick: (() => void) | null = null
    constructor(title: string, init?: { body?: string }) {
      codium.notices.push({ title, body: init?.body })
    }
    close() {}
  }
  Object.assign(window, { Notification: FakeNotification })
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

/** The engine's own list of the jobs whose reports return to a chat (`/experimental/session/<id>/hosted-jobs`). */
async function connectJobs(page: Page, options: CodiumOptions) {
  const connected = new Set(options.connected ?? [QUEUED_JOB])
  await page.route(/\/experimental\/session\/[^/]+\/hosted-jobs(?:\?|$)/, async (route) => {
    const request = route.request()
    if (!["fetch", "xhr"].includes(request.resourceType())) return route.fallback()
    if (options.oldEngine) return json(route, { message: "Not found" }, 404)
    if (request.method() === "POST") connected.add((request.postDataJSON() as { jobID: string }).jobID)
    if (!["GET", "POST"].includes(request.method())) return route.fallback()
    return json(route, request.method() === "GET" ? [...connected].map((id) => ({ id })) : true)
  })
}

/** Models that do not count towards the plan: one on a server of the person's, one on their own key. */
function outside(options: CodiumOptions, inner: Scenario): Scenario {
  if (options.outside === "none") return inner
  const model = (providerID: string, id: string, name: string, fields: Record<string, unknown> = {}) => ({
    id,
    name,
    providerID,
    limit: { context: 128_000 },
    cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
    capabilities: { toolcall: true, output: { text: true } },
    variants: {},
    ...fields,
  })
  const provider = (source: string, items: ReturnType<typeof model>[], name: string) => ({
    id: items[0]!.providerID,
    name,
    source,
    env: [],
    options: {},
    models: Object.fromEntries(items.map((item) => [item.id, item])),
  })
  const paid = { cost: { input: 3, output: 3, cache: { read: 0, write: 0 } } }
  const free = (id: string, name: string, dataPolicy: string) =>
    model("vector", id, name, { freeModel: { source: "shared", dataPolicy } })
  const more =
    options.outside === "free"
      ? [
          provider(
            "custom",
            [
              free("openrouter/free", "Free Models Router", "may-train"),
              free("sample/north-coder:free", "North Coder", "may-train"),
              free("sample/harbor-code:free", "Harbor Code", "no-training"),
            ],
            "Vector",
          ),
        ]
      : [
          provider("config", [model("gpu-box", "coder-medium", "coder-medium")], "GPU box"),
          provider("api", [model("anthropic", "claude-sonnet-5-5", "Claude Sonnet 5.5", paid)], "Anthropic"),
        ]
  const known = inner.mock.provider as { all: unknown[]; connected: string[]; default: Record<string, string> }
  const notices = JSON.parse(inner.storage[NOTIFICATIONS] ?? '{"list":[]}') as { list: unknown[] }
  const used = {
    type: "error",
    directory: inner.directory,
    session: WARN_ID,
    time: minutes(5),
    viewed: true,
    error: {
      name: "FreeModelsLimitError",
      data: { message: "The free limit is used.", reason: "user_daily", resetAt: options.freeLimit },
    },
  }
  return {
    ...inner,
    ...(options.freeLimit
      ? { storage: { ...inner.storage, [NOTIFICATIONS]: JSON.stringify({ list: [...notices.list, used] }) } }
      : {}),
    mock: {
      ...inner.mock,
      provider: {
        ...known,
        all: [...known.all, ...more],
        connected: [...known.connected, ...more.map((item) => item.id)],
        hosted: [{ providerID: "gpu-box", modelID: "coder-medium", origin: "http://gpu-box:8000", local: false }],
      },
    },
  }
}

/** Exactly as tall as what the board draws here. */
const ANSWER = [
  "Findings now carry an evidence state: checked, missing or stale.",
  "Evidence older than the head commit now reads “Evidence may be stale”.",
  "---",
  "- Vectorscope re-checked · no open findings",
].join("\n\n")
const LEFT_OUT = ["prt_a_read", "prt_a_shell", "prt_a_text2"]

/** The Warn session, and with `refused` one more prompt whose turn Codium did not run. */
function chat(options: CodiumOptions): Scenario {
  const inner = sidebarScenario({ ...options, header: true })
  if (!options.refused) return inner
  type Item = { info: Record<string, unknown>; parts: Record<string, unknown>[] }
  const user = "msg_2000_user"
  const own = (id: string, page: unknown): { items: Item[] } => ({
    ...(page as { items: Item[] }),
    items: (page as { items: Item[] }).items.map((item) => ({
      info: { ...item.info, sessionID: id },
      parts: item.parts.map((part) => ({ ...part, sessionID: id })),
    })),
  })
  return {
    ...inner,
    mock: {
      ...inner.mock,
      pageMessages: (id, limit, before) => {
        // The subagent's chat is refused as the Warn one is.
        const page = own(id, inner.mock.pageMessages(id === SUBAGENT_ID ? WARN_ID : id, limit, before))
        const last = page.items.at(-1)
        if ((id !== WARN_ID && id !== SUBAGENT_ID) || !last) return page
        const asked = page.items[0]!
        // The answer before it, so that the refused turn stands where the board draws it.
        const answered = {
          ...last,
          parts: last.parts
            .filter((part) => !LEFT_OUT.includes(String(part.id)))
            .map((part) => (part.id === "prt_a_text3" ? { ...part, text: ANSWER } : part)),
        }
        return {
          ...page,
          items: [
            ...page.items.slice(0, -1),
            answered,
            {
              info: { ...asked.info, id: user, time: { created: minutes(2) } },
              parts: [
                {
                  ...asked.parts[0],
                  id: "prt_refused_text",
                  messageID: user,
                  text: "Also show the evidence warning on the finding rows in the Changes panel.",
                },
              ],
            },
            {
              info: {
                ...last.info,
                id: "msg_2001_assistant",
                parentID: user,
                time: { created: minutes(2) + 500, completed: minutes(2) + 900 },
                error: {
                  name: "APIError",
                  data: {
                    message: options.refused,
                    isRetryable: false,
                    metadata: { codium: "credits", code: "MODEL_PLAN_EXHAUSTED" },
                  },
                },
              },
              parts: [],
            },
          ],
        }
      },
    },
  }
}

export default function scenario(options: CodiumOptions = {}): Scenario {
  const inner = options.chat ? outside(options, chat(options)) : cloudScenario(options)
  const plan = { id: "vector-100", name: "Max", left: 0.64, renewsAt: RENEWS, cancelAtPeriodEnd: false }
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      if (options.chat) await installCloud(page, { ...options, runs: options.runs ?? [] })
      await page.addInitScript(fakeCodium, {
        plan: options.plan === null ? null : { ...plan, ...options.plan },
        jobs: options.jobs ?? JOBS,
        queue: options.queue ?? "open",
        share: options.share,
        newJob: NEW_JOB,
      } satisfies Install)
      await connectJobs(page, options)
    },
  }
}
