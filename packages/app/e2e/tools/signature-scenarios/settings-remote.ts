// Data for the Remote and Production pages (U40A): stand-ins for the desktop's Remote bridge, its production checks and
// the account's plan, which a web build does not have. They are made up whole in the page and reach no host: every
// pairing, request, merge and link is only written down, on `window.settingsFake`, for the spec to read.
//
// The Remote stand-in keeps the rules of the desktop's own (packages/desktop/src/main/remote-link.ts and
// remote-pairing.ts): a code is confirmed only with the digits it shows, a cancelled pairing is idle again, an expired
// one reads as failed the next time its status is asked for, and "Disconnect all phones" also ends an open pairing.
//
// The app builds its platform object itself, so the stand-ins are offered on the prototype, to that object alone, as in
// account.ts. Times are offsets from the page's own clock, so they read the same in a shot (frozen) and in a spec.

import type { RemoteStatus } from "@/context/platform"
import type { OpsMergeRequest, OpsRequest } from "@/features/cloud/ops/ops-requests"
import type { Scenario } from "./base"
import settingsScenario from "./settings"

export type RemoteOptions = {
  /** The desktop's bridges: there (default), or missing, as in a browser. */
  desktop?: boolean
  /** The account's plan as vectordev.ai answers it. `limited` lists Remote but none of the production checks. */
  plan?: "ultra" | "limited" | "signed-out" | "unreadable"
  /** Which production checks the plan lists; all by default. */
  perks?: ("on-call" | "release-guard" | "ship-desk" | "alerts")[]
  /** The connection's state. `viewing` is online with a phone open, `jobs` online with no phone at all. */
  remote?: RemoteStatus["state"] | "viewing" | "jobs"
  /** What the desktop says about that state in place of the app's own sentence. */
  message?: string
  /** How many phones are paired: 1 by default. The desktop keeps at most 5. */
  phones?: number
  /** A pairing that was already open when the page loads. */
  pairing?: "waiting" | "confirm" | "failed"
  /** A phone scans the code as soon as it shows, as on the board. Otherwise call `settingsFake.scan()`. */
  scans?: boolean
  /** Whether "Disconnect all phones" could also close the account's other connections. Default true. */
  killed?: boolean
  /** What production checks answer: the board's rows (default), nothing at all, or one of every kind. */
  checks?: "board" | "empty" | "every"
  /** Ship Desk is on hold while a payment is reviewed. */
  hidden?: boolean
  /** Calls that fail, by name: a Remote method, an `OpsRequest` kind, "merge" or "image". */
  fails?: Record<string, { message: string; status?: number; code?: string }>
  /** Calls that wait until `settingsFake.release(name)`. */
  holds?: string[]
}

type Options = Parameters<typeof settingsScenario>[0] & RemoteOptions

/** What the page puts on `window.settingsFake`. */
export type SettingsFake = {
  /** Remote calls, plan reads and links, each `[name, ...arguments]`, in order. */
  calls: unknown[][]
  requests: OpsRequest[]
  images: { card: string; n: number }[]
  merges: OpsMergeRequest[]
  /** A phone scanned the code: its name and the six digits both screens show. */
  scan: (phone?: string, code?: string) => void
  /** Remote's status changes by itself (a phone attaches, another window acts). */
  change: (next: Partial<RemoteStatus>) => void
  /** Lets a held call go on, and stops holding or failing that name; `failing` leaves it failing. */
  release: (name: string, failing?: boolean) => void
  /** What the next reads of the account's plan answer; undefined when it cannot be read. */
  setPlan: (plan: object | undefined) => void
}

export const HEAD = { revert: "7".repeat(40), card: "a".repeat(40) }
export const INCIDENT = {
  release: `inc_release${"0".repeat(15)}`,
  monitor: `inc_monitor${"0".repeat(15)}`,
  manual: `inc_manual${"0".repeat(16)}`,
  resolved: `inc_resolved${"0".repeat(14)}`,
}
export const CARD = { search: `crd_search${"0".repeat(16)}`, draft: `crd_draft${"0".repeat(17)}` }
export const MONITOR = { pricing: `mon_pricing${"0".repeat(9)}`, home: `mon_home${"0".repeat(12)}` }

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** vectordev.ai's bodies, with every time as minutes back from the page's clock (the page turns `at` into a time). */
function answers(checks: NonNullable<RemoteOptions["checks"]>, hidden: boolean) {
  const every = checks === "every"
  // The board shortens repositories. "every" has their full names, which is what a merge needs.
  const site = every ? "example/site" : "vectordev.ai"
  const app = every ? "example/vector" : "vector"
  const pull = (name: string, number: number) => `https://github.com/example/${name}/pull/${number}`
  const past = (length: number) => ({ at: -length })
  const ahead = (length: number) => ({ at: length })
  const release = {
    id: INCIDENT.release,
    kind: "release",
    state: "open",
    openedAt: past(6 * MINUTE),
    release: {
      repositoryId: 11,
      repository: site,
      environment: "production",
      sha: `c41e2a9${"0".repeat(33)}`,
      goodSha: `9a1f4c2${"0".repeat(33)}`,
      failing: [{ url: "https://vectordev.ai/docs", status: 500 }],
      commits: [
        { sha: `c41e2a9${"0".repeat(33)}`, title: "Move the pricing cards into a grid" },
        { sha: `7d03b18${"0".repeat(33)}`, title: "Store the pricing plan on each account" },
      ],
      totalCommits: 2,
      migrations: ["migrations/0042_account_plan.sql"],
      workflows: false,
      undo: { kind: "pull-request", number: 2207, url: pull("site", 2207), headSha: HEAD.revert },
    },
  }
  const card = {
    id: CARD.search,
    repository: app,
    number: 2204,
    url: pull("vector", 2204),
    title: "Settings search misses Default models",
    state: "open",
    draft: false,
    createdAt: past(2 * HOUR),
    expiresAt: ahead(28 * DAY),
    verdict: { value: "pass", final: true },
    checks: {
      total: 12,
      passed: 12,
      failed: 0,
      pending: 0,
      items: every ? [{ name: "unit", status: "completed", conclusion: "success" }] : [],
    },
    images: every
      ? [
          { n: 1, slot: "before", route: "/settings", width: 32, height: 18 },
          { n: 2, slot: "after", route: "/settings", width: 32, height: 18 },
          { n: 3, slot: "after", route: "/settings/models", width: 32, height: 18 },
        ]
      : [],
    imagesOutdated: every,
    ...(every ? { run: { url: "https://github.com/example/vector/actions/runs/9" } } : {}),
    approve: { url: pull("vector", 2204), repository: app, number: 2204, headSha: HEAD.card },
  }
  const record = (domain: string) => ({
    txt: { name: `_vector.${domain}`, value: `vector-verify=${domain}` },
    file: { url: `https://${domain}/.well-known/vector.txt`, body: `vector-verify=${domain}` },
  })
  if (checks === "empty")
    return {
      incidents: [],
      releases: [],
      cards: [],
      hidden,
      monitors: [],
      domains: [],
      limits: { urls: 10, intervalSec: 300, domains: 3 },
    }
  return {
    incidents: [
      ...(every
        ? [
            {
              id: INCIDENT.resolved,
              kind: "monitor",
              state: "resolved",
              openedAt: past(3 * DAY),
              resolvedAt: past(2 * DAY),
              monitor: { url: "https://vectordev.ai", reason: "timeout" },
            },
            {
              id: INCIDENT.monitor,
              kind: "monitor",
              state: "open",
              openedAt: past(3 * HOUR),
              monitor: { url: "https://vectordev.ai/pricing", reason: "status", status: 503 },
            },
            {
              id: INCIDENT.manual,
              kind: "release",
              state: "open",
              openedAt: past(26 * HOUR),
              release: {
                repositoryId: 12,
                repository: "example/docs",
                environment: "production",
                sha: `5b1d7e0${"0".repeat(33)}`,
                goodSha: `4a0c6d9${"0".repeat(33)}`,
                failing: [],
                commits: [{ sha: `5b1d7e0${"0".repeat(33)}`, title: "Change the deploy workflow" }],
                migrations: [],
                workflows: true,
                undo: {
                  kind: "manual",
                  reason: "workflows",
                  openUrl: "https://github.com/example/docs/commit/5b1d7e0",
                  rollback: { host: "vercel", url: "https://vercel.com/example/docs/deployments" },
                },
              },
            },
          ]
        : []),
      release,
    ],
    releases: [
      { repository: site, environment: "production", sha: "c41e2a9", at: past(6 * MINUTE), state: "regressed" },
      { repository: site, environment: "production", sha: "9a1f4c2", at: past(26 * HOUR), state: "passed" },
      ...(every
        ? [
            { repository: site, environment: "production", sha: "e5b20d7", at: past(0), state: "pending" },
            {
              repository: site,
              environment: "production",
              sha: "2c9e6f1",
              at: past(3 * DAY),
              state: "skipped",
              reason: "daily-limit",
            },
          ]
        : []),
    ],
    cards: [
      card,
      ...(every
        ? [
            {
              ...card,
              id: CARD.draft,
              number: 2205,
              title: "Shorten the installer copy",
              draft: true,
              verdict: undefined,
              images: [],
              approve: { ...card.approve, url: pull("vector", 2205), number: 2205 },
            },
          ]
        : []),
    ],
    hidden,
    monitors: [
      { id: MONITOR.pricing, url: "https://vectordev.ai/pricing", domainVerified: true, checked: true },
      { id: MONITOR.home, url: "https://vectordev.ai", domainVerified: true, checked: true },
      ...(every
        ? [
            {
              id: `mon_unverified${"0".repeat(6)}`,
              url: "https://docs.vectordev.ai",
              domainVerified: false,
              checked: false,
            },
            {
              id: `mon_overlimit${"0".repeat(7)}`,
              url: "https://vectordev.ai/blog",
              domainVerified: true,
              checked: false,
            },
            {
              id: `mon_dnsfailed${"0".repeat(7)}`,
              url: "https://vectordev.ai/docs",
              domainVerified: true,
              checked: true,
              resolverFailedAt: past(HOUR),
            },
          ]
        : []),
    ],
    domains: [
      {
        domain: "vectordev.ai",
        status: "verified",
        overLimit: false,
        health: { checkedAt: past(HOUR), certificate: { expiresAt: ahead(63.5 * DAY) } },
      },
      { domain: "docs.vectordev.ai", status: "pending", overLimit: false, record: record("docs.vectordev.ai") },
      ...(every
        ? [
            { domain: "old.example.com", status: "lost", overLimit: false, record: record("old.example.com") },
            {
              domain: "shop.example.com",
              status: "verified",
              overLimit: true,
              health: {
                checkedAt: past(HOUR),
                certificate: { problem: "expired" },
                registration: { expiresAt: ahead(20 * DAY) },
                dnsChangedAt: past(2 * DAY),
              },
            },
          ]
        : []),
    ],
    limits: { urls: 10, intervalSec: 300, domains: 3 },
  }
}

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario(options)
  const names = ["iPhone", "Work phone", "Tablet", "Old phone", "Spare phone"]
  const state = options.remote ?? "online"
  const paired = options.phones ?? (["off", "ready", "jobs"].includes(state) ? 0 : 1)
  const plan = options.plan ?? "ultra"
  const input = {
    desktop: options.desktop ?? true,
    state,
    message: options.message,
    pairing: options.pairing,
    scans: options.scans ?? false,
    killed: options.killed ?? true,
    fails: options.fails ?? {},
    holds: options.holds ?? [],
    phones: names.slice(0, paired).map((name, index) => ({
      device: `phone-${index + 1}`,
      name,
      pairedAt: Date.UTC(2026, 10, 12 + index, 12),
      connected: index === 0 && ["online", "viewing"].includes(state),
      watching: index === 0 && state === "viewing",
    })),
    // Undefined is what the app sees when vectordev.ai could not be read.
    plan:
      plan === "unreadable"
        ? undefined
        : {
            signedIn: plan !== "signed-out",
            enabled: true,
            access: plan !== "signed-out",
            purchased: { bought: false },
            empty: false,
            low: false,
            listed:
              plan === "ultra"
                ? ["remote", ...(options.perks ?? ["on-call", "release-guard", "ship-desk", "alerts"])]
                : plan === "limited"
                  ? ["remote"]
                  : [],
            entitlements:
              plan === "signed-out" ? {} : { remote: { computers: 3 }, ...(plan === "ultra" ? { ops: {} } : {}) },
          },
    checks: answers(options.checks ?? "board", options.hidden ?? false),
    shots: {
      before:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAAAAAAfo4OOAAAAFUlEQVR4nGPQIAAYRhWMhoMGCekBAHJqWgFSHN4QAAAAAElFTkSuQmCC",
      after:
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAAAAAAfo4OOAAAAFUlEQVR4nGOIIgAYRhWMhkMUCekBAP6IyoFuxqyCAAAAAElFTkSuQmCC",
    },
  }
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.addInitScript((input) => {
        // A time is written `{ at: offset }`; everything else is kept as it is.
        const timed = (value: unknown): unknown => {
          if (Array.isArray(value)) return value.map(timed)
          if (!value || typeof value !== "object") return value
          const entries = Object.entries(value)
          const only = entries.length === 1 && entries[0]![0] === "at" ? entries[0]![1] : undefined
          if (typeof only === "number") return Date.now() + only
          return Object.fromEntries(entries.map(([key, item]) => [key, timed(item)]))
        }
        type Body = Record<string, unknown>
        type Pairing =
          | { state: "idle" }
          | { state: "waiting"; link: string; expiresAt: number }
          | { state: "confirm"; code: string; phone: string; expiresAt: number }
          | { state: "paired"; phone: string }
          | { state: "failed"; message: string }
        const data = timed(input.checks) as {
          incidents: Body[]
          releases: Body[]
          cards: Body[]
          hidden: boolean
          monitors: Body[]
          domains: Body[]
          limits: Body
        }
        const LINK = "https://remote.vectordev.ai/phone/#pair=sample-offer-that-pairs-nothing"
        const EXPIRED = "The pairing code expired. Start again."
        const LEFT = 292_000
        const calls: unknown[][] = []
        const requests: Body[] = []
        const images: Body[] = []
        const merges: Body[] = []
        const holds = new Set(input.holds)
        const fails = new Map(Object.entries(input.fails))
        const waiting = new Map<string, (() => void)[]>()
        const gate = async (name: string) => {
          if (holds.has(name)) await new Promise<void>((go) => waiting.set(name, [...(waiting.get(name) ?? []), go]))
        }

        // ── Remote ──
        const opened = Date.now() + LEFT
        const remote = {
          enabled: input.state !== "off",
          state: (input.state === "viewing" || input.state === "jobs" ? "online" : input.state) as string,
          message: input.message as string | undefined,
          phones: input.phones,
          pairing: (input.pairing === "waiting"
            ? { state: "waiting", link: LINK, expiresAt: opened }
            : input.pairing === "confirm"
              ? { state: "confirm", code: "482913", phone: "Work phone", expiresAt: opened }
              : input.pairing === "failed"
                ? { state: "failed", message: EXPIRED }
                : { state: "idle" }) as Pairing,
          paired: 0,
        }
        const listeners = new Set<(status: unknown) => void>()
        const status = () => {
          const open = remote.pairing
          if ((open.state === "waiting" || open.state === "confirm") && open.expiresAt <= Date.now()) {
            remote.pairing = { state: "failed", message: EXPIRED }
            queueMicrotask(emit)
          }
          // The desktop's status crosses to the page as a copy: every object in it is new each time.
          return structuredClone({
            enabled: remote.enabled,
            state: remote.state,
            ...(remote.message ? { message: remote.message } : {}),
            phones: remote.phones,
            limit: 5,
            viewers: remote.phones.filter((phone) => phone.watching).length,
            pairing: remote.pairing,
          })
        }
        const emit = () => {
          const next = status()
          listeners.forEach((listener) => listener(next))
        }
        // The desktop tells every window before it answers the one that asked.
        const method =
          <A extends unknown[]>(name: string, work: (...args: A) => unknown) =>
          async (...args: A) => {
            calls.push([name, ...args])
            await gate(name)
            const fail = fails.get(name)
            if (fail) throw new Error(fail.message)
            const extra = work(...args)
            emit()
            return extra ?? status()
          }
        /** Where the link settles: a problem state stays as it is. */
        const settle = () => {
          if (!remote.enabled) remote.state = "off"
          if (remote.enabled && ["off", "ready", "online", "revoked"].includes(remote.state))
            remote.state = remote.phones.length || remote.pairing.state === "waiting" ? "online" : "ready"
        }
        const scan = (phone = "Work phone", code = "482913") => {
          const open = remote.pairing
          if (open.state !== "waiting") return
          remote.pairing = { state: "confirm", code, phone, expiresAt: open.expiresAt }
          emit()
        }
        const pair = method("startPairing", () => {
          const expiresAt = Date.now() + LEFT
          remote.pairing = { state: "waiting", link: LINK, expiresAt }
          settle()
          if (input.scans) setTimeout(scan, 50)
          return { link: LINK, expiresAt, status: status() }
        })
        const bridge = {
          status: async () => {
            calls.push(["status"])
            await gate("status")
            const fail = fails.get("status")
            if (fail) throw new Error(fail.message)
            return status()
          },
          setEnabled: method("setEnabled", (enabled: boolean) => {
            remote.enabled = enabled
            if (!enabled) remote.pairing = { state: "idle" }
            settle()
          }),
          // As on the desktop, asking for a code turns Remote on at once; the code itself does not.
          startPairing: () => {
            remote.enabled = true
            return pair()
          },
          confirmPairing: method("confirmPairing", (code?: string) => {
            const open = remote.pairing
            if (open.state !== "confirm") throw new Error("There is no phone waiting to pair.")
            if (code !== undefined && code !== open.code) throw new Error("Those digits do not match.")
            remote.paired += 1
            remote.phones = [
              ...remote.phones,
              {
                device: `phone-new-${remote.paired}`,
                name: open.phone,
                pairedAt: Date.now(),
                connected: true,
                watching: false,
              },
            ]
            remote.pairing = { state: "paired", phone: open.phone }
            settle()
          }),
          cancelPairing: method("cancelPairing", () => {
            remote.pairing = { state: "idle" }
            settle()
          }),
          unpair: method("unpair", (device: string) => {
            remote.phones = remote.phones.filter((phone) => phone.device !== device)
            settle()
          }),
          disconnectAll: method("disconnectAll", () => {
            remote.pairing = { state: "idle" }
            remote.phones = []
            settle()
            return { ...status(), killed: input.killed }
          }),
          isPhoneTurn: async () => false,
          onChange: (listener: (status: unknown) => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
        }

        // ── Production ──
        const refused = (name: string) => {
          const fail = fails.get(name)
          return fail ? { ok: false as const, ...fail } : undefined
        }
        const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname : "")
        const verified = (host: string) =>
          data.domains.some(
            (item) => item.status === "verified" && (host === item.domain || host.endsWith(`.${item.domain}`)),
          )
        const change = (list: Body[], id: unknown, next: (item: Body) => Body) =>
          list.map((item) => (item.id === id ? next(item) : item))
        const answer = (request: Body): Body => {
          const domain = String(request.domain ?? "")
            .trim()
            .toLowerCase()
          switch (request.kind) {
            case "incidents":
              return { incidents: data.incidents }
            case "releases":
              return { releases: data.releases }
            case "cards":
              return { cards: data.cards, hidden: data.hidden }
            case "card":
              return { card: data.cards.find((card) => card.id === request.id) }
            case "monitors":
              return { monitors: data.monitors, limits: data.limits }
            case "domains":
              return { domains: data.domains, limits: data.limits }
            case "snooze":
              data.incidents = change(data.incidents, request.id, (item) => ({
                ...item,
                snoozedUntil: Date.now() + Number(request.hours) * 3_600_000,
              }))
              return {}
            case "unsnooze":
              data.incidents = change(data.incidents, request.id, (item) => ({ ...item, snoozedUntil: undefined }))
              return {}
            case "fix":
              data.incidents = change(data.incidents, request.id, (item) => ({
                ...item,
                fix: { at: Date.now(), url: "https://github.com/example/site/actions/runs/12" },
              }))
              return {}
            case "add-domain":
              data.domains = [
                ...data.domains,
                {
                  domain,
                  status: "pending",
                  overLimit: false,
                  record: {
                    txt: { name: `_vector.${domain}`, value: `vector-verify=${domain}` },
                    file: { url: `https://${domain}/.well-known/vector.txt`, body: `vector-verify=${domain}` },
                  },
                },
              ]
              return {}
            case "verify-domain":
              data.domains = data.domains.map((item) =>
                item.domain === domain ? { ...item, status: "verified" } : item,
              )
              return {}
            case "remove-domain":
              data.domains = data.domains.filter((item) => item.domain !== domain)
              data.monitors = data.monitors.filter((item) => hostOf(String(item.url)) !== domain)
              return {}
            case "add-monitor": {
              const url = String(request.url).trim()
              const known = verified(hostOf(url))
              const id = `mon_added${String(data.monitors.length).padStart(11, "0")}`
              data.monitors = [...data.monitors, { id, url, domainVerified: known, checked: known }]
              return {}
            }
            case "remove-monitor":
              data.monitors = data.monitors.filter((item) => item.id !== request.id)
              return {}
          }
          throw new Error(`No answer for ${String(request.kind)}`)
        }
        const ops = {
          request: async (request: Body) => {
            const name = String(request.kind)
            requests.push({ ...request })
            await gate(name)
            return refused(name) ?? { ok: true, body: structuredClone(answer(request)) }
          },
          image: async (request: Body) => {
            images.push({ ...request })
            await gate("image")
            return refused("image") ?? { ok: true, src: request.n === 1 ? input.shots.before : input.shots.after }
          },
          merge: async (target: Body) => {
            merges.push({ ...target })
            await gate("merge")
            const fail = refused("merge")
            if (fail) return fail
            data.cards = data.cards.map((card) => (card.number === target.number ? { ...card, state: "merged" } : card))
            data.incidents = data.incidents.map((item) => {
              const undo = (item.release as Body | undefined)?.undo as Body | undefined
              return undo && undo.number === target.number
                ? { ...item, state: "resolved", resolvedAt: Date.now() }
                : item
            })
            return { ok: true, message: `Merged #${target.number} in ${target.repository}.` }
          },
        }

        // ── The account ──
        const plan: { answer: object | undefined } = { answer: input.plan }
        const signedIn = input.plan ? input.plan.signedIn : true
        const account = signedIn
          ? { authenticated: true, pending: false, name: "You" }
          : { authenticated: false, pending: false }
        const vectorAccount = {
          status: async () => account,
          start: async () => account,
          cancel: async () => account,
          logout: async () => account,
          codium: async () => {
            calls.push(["codium"])
            await gate("codium")
            return plan.answer
          },
          offers: async () => ({ enabled: false, plans: [] }),
          onChange: () => () => undefined,
        }

        const offer = (key: string, value: unknown) =>
          Object.defineProperty(Object.prototype, key, {
            configurable: true,
            get() {
              return this && this.platform === "web" && typeof this.openLink === "function" ? value : undefined
            },
            set(next) {
              Object.defineProperty(this, key, { configurable: true, enumerable: true, writable: true, value: next })
            },
          })
        offer("vectorAccount", vectorAccount)
        if (input.desktop) {
          offer("remote", bridge)
          offer("ops", ops)
        }
        // Links leave the app through window.open in a web build.
        window.open = (url) => {
          calls.push(["openLink", String(url)])
          return null
        }
        Object.assign(window, {
          settingsFake: {
            calls,
            requests,
            images,
            merges,
            scan,
            change: (next: Body) => {
              Object.assign(remote, next)
              emit()
            },
            setPlan: (next: object | undefined) => {
              plan.answer = next
            },
            release: (name: string, failing?: boolean) => {
              holds.delete(name)
              if (!failing) fails.delete(name)
              waiting.get(name)?.forEach((go) => go())
              waiting.delete(name)
            },
          },
        })
      }, input)
    },
  }
}
