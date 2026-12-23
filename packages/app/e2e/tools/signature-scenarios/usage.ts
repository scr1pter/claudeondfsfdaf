// Settings-General page=usage (U42A): the Settings scenario with a plan the desktop reads and a summary of this
// computer's usage, both as the board draws them. Made up whole in the page: no account, no host, no payment. What
// billing was asked is written on `window.planBridge` for the spec.
import { PLANS } from "@vectordevai/schema/codium-plan"
import type { Scenario } from "./base"
import settingsScenario from "./settings"

/** The board's "today": Wednesday, Nov 11. */
export const USAGE_NOW = Date.parse("2026-11-11T10:00:00.000Z")

export type UsageOptions = {
  /** `plan` as the board (default), `none` without one, `extra` with every other meter and a history. */
  codium?: "plan" | "none" | "extra" | "update-card"
  /** `none`: no activity at all. `fail`: the summary cannot be read. */
  activity?: "board" | "none" | "fail"
}

type Options = Parameters<typeof settingsScenario>[0] & UsageOptions

const day = (time: number) => new Date(time).toISOString().slice(0, 10)

/** The board's heatmap: 40 weeks from Monday, its own formula for how many chats each day had. */
function activity() {
  const monday = Date.parse("2026-11-09T12:00:00.000Z")
  return Array.from({ length: 40 }, (_, week) =>
    Array.from({ length: 7 }, (_, index) => {
      const r = (week * 53 + index * 29 + ((week * week + index * 7) % 11) * 13) % 17
      const base = r > 15 ? 4 : r > 13 ? 3 : r > 10 ? 2 : r > 5 ? 1 : 0
      const weekend = index >= 5 ? Math.max(0, base - 2) : base
      const early = week < 8 ? Math.max(0, weekend - 1) : weekend
      const level =
        week === 38 && (index === 3 || index === 4)
          ? 0
          : week === 38 && index >= 5
            ? index - 4
            : week === 39 && index <= 2
              ? index === 2
                ? 2
                : 3
              : early
      const tasks = [0, 1, 4, 7, 11][level]!
      return {
        date: day(monday + ((week - 39) * 7 + index) * 86_400_000),
        tasks,
        level,
        future: week === 39 && index > 2,
      }
    }),
  )
    .flat()
    .filter((item) => item.tasks && !item.future)
    .map((item) => ({ date: item.date, tokens: 0, tasks: item.tasks, cost: 0, codium: item.tasks }))
}

function summary(kind: NonNullable<UsageOptions["activity"]>) {
  const none = kind === "none"
  return {
    lifetimeTokens: 0,
    lifetimeCost: 0,
    codiumResponses: none ? 0 : 412,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    peakTokens: 0,
    longestTaskMs: none ? 0 : 1_260_000,
    longestTaskTokens: 0,
    averageTaskMs: none ? 0 : 190_000,
    currentStreak: none ? 0 : 5,
    longestStreak: none ? 0 : 12,
    completedChats: none ? 0 : 128,
    conversations: none ? 0 : 41,
    activeDays: none ? 0 : 140,
    averageTokensPerChat: 0,
    modelResponses: none ? 0 : 412,
    favoriteModels: none
      ? []
      : [{ providerID: "vector-plan", modelID: "vector/codium-auto", tokens: 0, responses: 412, percentage: 100 }],
    effortLevels: none ? [] : [{ id: "high", label: "Thorough", tokens: 0, responses: 412, percentage: 100 }],
    days: none ? [] : activity(),
    ...(none ? {} : { helpers: [{ id: "title", sessions: 41, responses: 41, tokens: 0, cost: 0, codiumSteps: 41 }] }),
  }
}

export function planStatus(kind: NonNullable<UsageOptions["codium"]>) {
  const base = { signedIn: true, enabled: true, access: true, purchased: { bought: false }, empty: false, low: false }
  const plan = {
    id: "vector-100",
    name: "Max",
    left: 0.64,
    renewsAt: Date.UTC(2026, 11, 1, 12),
    cancelAtPeriodEnd: false,
    state: "active",
    today: { used: 0.12, resetsAt: Date.UTC(2026, 10, 11, 16), reached: false },
  }
  if (kind === "none") return { ...base, access: false }
  if (kind === "update-card") return { ...base, plan: { ...plan, state: "paused", action: "update-card" } }
  if (kind === "extra")
    return {
      ...base,
      plan: { ...plan, forecastDate: Date.UTC(2026, 10, 27, 12) },
      velocity: "coming",
      listed: ["computer"],
      meters: { hosted: { used: 0.25 } },
      history: [
        { day: "2026-11-01", used: 0.04 },
        { day: "2026-11-10", used: 0.11 },
      ],
    }
  return { ...base, plan }
}

/** The desktop's account bridge, offered to the app's web platform object alone. */
export async function offerPlan(page: import("@playwright/test").Page, status: unknown) {
  await page.addInitScript(
    (input) => {
      const state = { calls: [] as unknown[] }
      const vectorAccount = {
        status: async () => ({ authenticated: true, pending: false, name: "You" }),
        codium: async () => input.status,
        offers: async () => input.offers,
        billing: async (request: unknown) => {
          state.calls.push(["billing", request])
          return { outcome: "website" }
        },
        onChange: () => () => {},
      }
      Object.defineProperty(Object.prototype, "vectorAccount", {
        configurable: true,
        get() {
          return this && this.platform === "web" && typeof this.openLink === "function" ? vectorAccount : undefined
        },
        set(next) {
          Object.defineProperty(this, "vectorAccount", {
            configurable: true,
            enumerable: true,
            writable: true,
            value: next,
          })
        },
      })
      Object.assign(window, { planBridge: state })
    },
    {
      status,
      offers: {
        enabled: true,
        plans: PLANS.map((plan) => ({ id: plan.id, name: plan.name, price: plan.price, available: true })),
      },
    },
  )
}

export default function scenario(options: Options = {}): Scenario {
  const inner = settingsScenario(options)
  const kind = options.activity ?? "board"
  return {
    ...inner,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.clock.setFixedTime(new Date(USAGE_NOW))
      await offerPlan(page, planStatus(options.codium ?? "plan"))
      await page.route(/\/experimental\/session\/usage(?:\?|$)/, (route) =>
        kind === "fail"
          ? route.fulfill({
              status: 500,
              contentType: "application/json",
              headers: { "access-control-allow-origin": "*" },
              body: JSON.stringify({ message: "The usage database is locked." }),
            })
          : route.fulfill({
              contentType: "application/json",
              headers: { "access-control-allow-origin": "*" },
              body: JSON.stringify(summary(kind)),
            }),
      )
    },
  }
}
