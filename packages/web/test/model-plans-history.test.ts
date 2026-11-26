import { describe, expect, test } from "bun:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
// A namespace import (2026-11-25, cl-share-revalidate): on a page without the strip, the render cases fail because no
// strip is drawn, not because a named export is missing at link time.
import * as Account from "../src/components/marketing/account/ModelPlans"

type ModelPlansPreview = Account.ModelPlansPreview
const { ModelPlans } = Account

// website-cli-codium-polish: the account page's usage history strip (A32), from status's `history`: each UTC date's
// share of this month as a whole percent, as the desktop's Settings → Usage draws it. Percentages only, never tokens or
// prices (the owner's Codium direction).
const config: ModelPlansPreview["config"] = { enabled: true, currency: "usd", interval: "month", plans: [] }
const plan = { id: "vector-50", name: "Pro", left: 0.6, renewsAt: Date.UTC(2026, 11, 1), cancelAtPeriodEnd: false }
const history = [
  { day: "2026-11-01", used: 0.12 },
  { day: "2026-11-02", used: 0.003 },
  { day: "2026-11-03", used: 0.25 },
  { day: "2026-11-04", used: 0 },
]
const render = (status: ModelPlansPreview["status"]) =>
  renderToStaticMarkup(createElement(ModelPlans, { accessToken: "", preview: { config, status } }))
const strip = (html: string) => html.match(/<figure class="model-plans-history">[^]*?<\/figure>/)?.[0]

describe("account usage history strip", () => {
  test("a status with history draws a bar per day with its share in percent, never tokens or dollars", () => {
    const section = strip(render({ active: true, access: true, plan, history }))
    expect(section).toBeDefined()
    expect(section!.match(/<li /g)).toHaveLength(31)
    expect(section).toContain('aria-label="Nov 1: 12% of this month"')
    expect(section).toContain('aria-label="Nov 2: &lt;1% of this month"')
    expect(section).toContain('aria-label="Nov 3: 25% of this month"')
    expect(section).toContain('aria-label="Nov 4: &lt;1% of this month"')
    expect(section).toContain('aria-label="Oct 31: before this period"')
    expect(section).toContain("by UTC date")
    expect(section).not.toMatch(/\d[\d,.]*\s*(?:k\s*)?tokens/i)
    expect(section).not.toMatch(/\$\s*\d|\d\s*\$/)
    expect(section).not.toMatch(/credit|usd|cents|token/i)
  })

  test("no history, an empty or malformed one, or no plan: no strip", () => {
    const statuses: ModelPlansPreview["status"][] = [
      { active: true, access: true, plan },
      { active: true, access: true, plan, history: [] },
      {
        active: true,
        access: true,
        plan,
        history: [
          { day: "Nov 1", used: 0.1 },
          { day: "2026-11-02", used: 2 },
          { day: "2026-11-03", used: -0.1 },
        ],
      },
      { active: false, history },
    ]
    for (const status of statuses) expect(strip(render(status))).toBeUndefined()
  })

  test("the strip ends on the newest date, marks dates before the period and scales bars to the busiest day", () => {
    const days = Account.usageStrip(history)!
    expect(days).toHaveLength(31)
    expect(days[days.length - 1]).toMatchObject({ day: "2026-11-04", period: true, height: 0 })
    expect(days.find((day) => day.day === "2026-11-03")).toMatchObject({ period: true, height: 100 })
    expect(days.find((day) => day.day === "2026-11-01")).toMatchObject({ period: true, height: 48 })
    expect(days.find((day) => day.day === "2026-11-02")).toMatchObject({ height: 1 })
    expect(days[0]).toEqual({ day: "2026-10-05", label: "Oct 5: before this period", period: false, height: 0 })
    // A date inside the period without a share reads as not available, not as zero.
    const gap = Account.usageStrip([history[0], history[2]])!
    expect(gap.find((day) => day.day === "2026-11-02")).toMatchObject({
      label: "Nov 2: not available",
      period: true,
      height: 0,
    })
    expect(Account.usageStrip(undefined)).toBeUndefined()
    expect(Account.usageStrip("2026-11-01")).toBeUndefined()
  })
})
