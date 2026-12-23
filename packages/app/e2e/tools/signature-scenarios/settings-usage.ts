// Data for the Usage and Agents pages (U42A, U42B): the account scenario's stand-in Codium status, and the engine
// answers those pages read. Fakes only: nothing here reaches an account, a provider or any other host.
//
// The board is drawn on Wednesday, November 11, 2026, four weeks before the clock every other shot runs on, so the Usage
// page gets the board's own day. The activity comes from the board's own formula (Settings-General, `usage`).

import type { Page, Route } from "@playwright/test"
import accountScenario, { type AccountOptions } from "./account"
import type { Scenario } from "./base"
import type settingsScenario from "./settings"

export const BOARD_NOW = Date.parse("2026-11-11T10:00:00.000Z")
const WEEKS = 40
/** Chats that give each of the board's five steps. */
const CHATS = [0, 1, 3, 6, 10]

/** The board's level of a square, from its formula. */
function boardLevel(week: number, day: number) {
  if (week === WEEKS - 1) return day === 2 ? 2 : 3
  if (week === WEEKS - 2 && day >= 3) return [0, 0, 1, 2][day - 3]!
  const r = (week * 53 + day * 29 + ((week * week + day * 7) % 11) * 13) % 17
  const base = r > 15 ? 4 : r > 13 ? 3 : r > 10 ? 2 : r > 5 ? 1 : 0
  return Math.max(0, base - (day >= 5 ? 2 : 0) - (week < 8 ? 1 : 0))
}

const days = Array.from({ length: WEEKS * 7 }, (_, index) => ({ week: Math.floor(index / 7), day: index % 7 }))
  .filter((cell) => cell.week < WEEKS - 1 || cell.day <= 2)
  .map((cell) => ({
    date: new Date(Date.UTC(2026, 10, 9 - (WEEKS - 1 - cell.week) * 7 + cell.day)).toISOString().slice(0, 10),
    tasks: CHATS[boardLevel(cell.week, cell.day)]!,
  }))
  .filter((day) => day.tasks > 0)

/** All of it on Codium, as the board draws it. */
export const codiumOnly = {
  lifetimeTokens: 0,
  lifetimeCost: 0,
  inputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  cachedTokens: 0,
  peakTokens: 0,
  longestTaskMs: 1_260_000,
  longestTaskTokens: 0,
  averageTaskMs: 190_000,
  currentStreak: 5,
  longestStreak: 12,
  completedChats: 128,
  conversations: 41,
  activeDays: days.length,
  averageTokensPerChat: 0,
  modelResponses: 640,
  codiumResponses: 640,
  unpricedResponses: 640,
  favoriteModels: [],
  effortLevels: [
    { id: "high", label: "High", responses: 480, tokens: 0, percentage: 75 },
    { id: "medium", label: "Medium", responses: 160, tokens: 0, percentage: 25 },
  ],
  days: days.map((day) => ({ ...day, tokens: 0, cost: 0, codium: day.tasks })),
}

/** Own keys and Codium together, with helpers: what the page adds under the board's part. */
export const mixed = {
  ...codiumOnly,
  lifetimeTokens: 1_480_000,
  lifetimeCost: 12.4,
  inputTokens: 900_000,
  outputTokens: 180_000,
  reasoningTokens: 60_000,
  cachedTokens: 340_000,
  peakTokens: 210_000,
  averageTokensPerChat: 11_562,
  favoriteModels: [
    { modelID: "coder-large", providerID: "company", responses: 300, tokens: 1_110_000, percentage: 75 },
    { modelID: "coder-small", providerID: "company", responses: 120, tokens: 370_000, percentage: 25 },
  ],
  helpers: [{ id: "title", sessions: 41, responses: 41, tokens: 8_200, cost: 0.004 }],
}

export type UsageOptions = AccountOptions & {
  usage?: "codium" | "mixed" | "none" | "failed"
  /** The global config the engine answers with. Saves are merged into it, and it survives a reload. */
  config?: Record<string, unknown>
  capabilities?: Record<string, boolean>
  /** The reader is a guest: the owner-only route refuses them. */
  guest?: boolean
}
type Options = Parameters<typeof settingsScenario>[0] & UsageOptions

/** 14 connected tools, 11 of them on this computer, as the board counts them. */
const members = Array.from({ length: 14 }, (_, index) => ({
  id: `tool-${index}`,
  kind: "tool",
  title: `Tool ${index + 1}`,
  summary: "A sample tool.",
  owner: "user",
  place: index < 11 ? "local" : "your-cloud",
  state: "ready",
  reach: "ui",
}))

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" },
    body: JSON.stringify(body),
  })

type Json = Record<string, unknown>
const plain = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)
const merge = (saved: Json, patch: Json): Json =>
  Object.entries(patch).reduce(
    (all, [key, value]) => ({ ...all, [key]: plain(value) && plain(all[key]) ? merge(all[key], value) : value }),
    saved,
  )

/** The engine's global config: reads answer what was saved, and each save is written down. */
export async function fakeConfig(page: Page, first: Json) {
  const state = { config: first, patches: [] as Json[] }
  await page.route(/\/global\/config(?:\?|$)/, (route) => {
    if (route.request().method() !== "PATCH") return json(route, state.config)
    const patch = route.request().postDataJSON() as Json
    state.patches.push(patch)
    state.config = merge(state.config, patch)
    return json(route, state.config)
  })
  return state
}

const summaries = { codium: codiumOnly, mixed, none: {}, failed: undefined }

export const usageConfig = {
  agent: { performance: { disable: true } },
  budget: { subagents: { running: 8, per_request: 12 } },
}

export default function scenario(options: Options = {}): Scenario {
  const inner = accountScenario({
    ...options,
    plan: {
      // 4:00 PM on the board's day, in the shots' time zone (UTC).
      today: { used: 0.12, resetsAt: Date.parse("2026-11-11T16:00:00.000Z"), reached: false },
      ...options.plan,
    },
  })
  return {
    ...inner,
    mock: {
      ...inner.mock,
      capabilities: {
        subagentLimits: true,
        workDelegation: true,
        workflows: true,
        connections: true,
        vectorscopeSettings: false,
        ...options.capabilities,
      },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      if (options.settings === "usage") await page.clock.setFixedTime(new Date(BOARD_NOW))
      await page.route(/\/experimental\/session\/usage(?:\?|$)/, (route) => {
        const summary = summaries[options.usage ?? "codium"]
        return summary ? json(route, summary) : json(route, { name: "NotFound", data: { message: "Not found" } }, 404)
      })
      await page.route(/\/experimental\/workflow\/saved(?:\?|$)/, (route) =>
        options.guest ? json(route, { name: "Forbidden" }, 403) : json(route, { workflows: [] }),
      )
      await page.route(/\/experimental\/connect(?:\?|$)/, (route) => json(route, members))
      await page.route(/\/experimental\/connect\/runs(?:\?|$)/, (route) => json(route, []))
      if (!options.config) await fakeConfig(page, usageConfig)
    },
  }
}
