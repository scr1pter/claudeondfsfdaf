import { beforeEach, describe, expect, test } from "bun:test"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { resetPhoneAlerts, sendPhoneAlert, type PhoneAlert } from "@/context/phone-alerts"
import type { Platform, UsageAlertsPlatform } from "@/context/platform"
import type { QuietHours } from "@/context/settings"
import { codiumChanged, codiumTurnEnded, type VectorAccountPlatform } from "@/vector-account"
import { onUsageAlert, sendUsageAlert, watchUsageAlerts } from "./codium-usage-alert"
import { usageShare } from "./settings-v2/codium-usage-model"

type Plan = NonNullable<ModelPlanStatus.Status["plan"]>

const PHONE_TITLE = "You've used 80% of this month's Codium usage"
const DESKTOP_TITLE = "Vector Codium usage"
const DESKTOP_TEXT = "You've used at least 80% of this month's Codium usage. Check your plan in Settings → Usage."

// The account's plan as the phone sender reads it (H1): phone alerts are listed, so a send reaches the phone fake.
const listed: ModelPlanStatus.Status = {
  signedIn: true,
  enabled: true,
  access: true,
  listed: ["alerts"],
  entitlements: { rank: 3 },
  purchased: { bought: false },
  empty: false,
  low: false,
}

function status(left: number | undefined, plan: Partial<Plan> = {}, extra: Partial<ModelPlanStatus.Status> = {}) {
  const read: ModelPlanStatus.Status = {
    signedIn: true,
    enabled: true,
    access: true,
    purchased: { bought: false },
    empty: false,
    low: false,
    plan: { id: "vector-50", name: "Pro", renewsAt: 1_800_000_000_000, cancelAtPeriodEnd: false, ...plan },
    ...extra,
  }
  if (left !== undefined && read.plan) read.plan.left = left
  return read
}

// Phone alerts are sent as at noon on this computer's clock, so quiet hours are deterministic.
const noon = new Date(2026, 10, 15, 12, 0)
const lunch: QuietHours = { start: "11:00", end: "13:00" }

const both = { desktop: true, phone: true }
const desktopOnly = { desktop: true, phone: false }
const off = { desktop: false, phone: false }

/** What the desktop's main process remembers of the alerts sent (usage-alerts.ts), for every window and every start. */
function memory(sent = new Set<string>()): UsageAlertsPlatform {
  return {
    claim: async (key) => {
      if (sent.has(key)) return false
      sent.add(key)
      return true
    },
    release: async (key) => {
      sent.delete(key)
    },
  }
}

/**
 * One app window: what main remembers, a desktop `notify` that rejects (never throws) while `fails` says so, and the real
 * `sendPhoneAlert` over a fake phone sender, so `phone` holds what `platform.phoneAlerts.send` was handed. `quiet` is
 * the quiet hours `sendPhoneAlert` reads at each send.
 */
function app(fails: boolean[] = [], phoneFails: boolean[] = []) {
  const phone: PhoneAlert[] = []
  const desktop: {
    title: string
    description?: string
    href?: string
    options?: { force?: boolean }
    delivered: boolean
  }[] = []
  const choices = { quiet: null as QuietHours | null }
  const platform = {
    notify: async (title: string, description?: string, href?: string, options?: { force?: boolean }) => {
      const failed = fails.shift() ?? false
      desktop.push({ title, description, href, options, delivered: !failed })
      if (failed) throw new Error("The notification was not shown")
    },
    // As the desktop's main process answers: a send it could not make resolves `{ sent: false }` (remote-notify.ts).
    phoneAlerts: {
      send: async (alert: PhoneAlert) => {
        if (phoneFails.shift()) return { sent: false as const, reason: "failed" as const }
        phone.push(alert)
        return { sent: true as const }
      },
    },
    usageAlerts: memory(),
    vectorAccount: { codium: async () => listed },
  } satisfies Pick<Platform, "notify" | "phoneAlerts" | "usageAlerts"> & {
    vectorAccount: Pick<VectorAccountPlatform, "codium">
  }
  return {
    phone,
    desktop,
    choices,
    async read(
      next: ModelPlanStatus.Status | undefined,
      switches = both,
      // null: no signed-in account identity was read yet.
      account: string | null = "account-a",
    ) {
      await sendUsageAlert({
        status: next,
        identity: account ?? undefined,
        desktop: switches.desktop,
        phone: switches.phone,
        platform,
        // `sendPhoneAlert` takes the whole `Platform`; the fake above is checked against the parts it reads.
        sendPhone: (alert) =>
          sendPhoneAlert(
            platform as Platform,
            { event: () => switches.phone, quietHours: () => choices.quiet },
            alert,
            noon,
          ),
      })
      // Lets a rejected notification's handler and the phone sender's plan read settle before the next status read,
      // whether or not the check hands back the notification's promise.
      await Bun.sleep(0)
    },
  }
}

beforeEach(() => resetPhoneAlerts())

describe("the Codium 80% usage alert", () => {
  test("with both switches on, the phone alert goes once while a failing desktop notification is tried again (F28)", async () => {
    const card = app([true, true])
    await card.read(status(0.19))
    await card.read(status(0.18))
    expect(card.phone).toEqual([{ event: "usage", title: PHONE_TITLE }])
    expect(card.desktop.map((call) => call.delivered)).toEqual([false, false])
    await card.read(status(0.17))
    expect(card.phone).toHaveLength(1)
    expect(card.desktop.map((call) => call.delivered)).toEqual([false, false, true])
    await card.read(status(0.16))
    expect(card.phone).toHaveLength(1)
    expect(card.desktop).toHaveLength(3)
  })

  test("a phone alert held back by quiet hours goes at a later read while the desktop notification keeps failing", async () => {
    const card = app([true, true])
    card.choices.quiet = lunch
    await card.read(status(0.19))
    expect(card.phone).toEqual([])
    card.choices.quiet = null
    await card.read(status(0.18))
    expect(card.phone).toEqual([{ event: "usage", title: PHONE_TITLE }])
    await card.read(status(0.17))
    await card.read(status(0.16))
    expect(card.phone).toHaveLength(1)
    expect(card.desktop.map((call) => call.delivered)).toEqual([false, false, true])
    // Once the desktop notification was shown the period is done, so a phone alert held back then is not tried again
    // (A24's shared key, unchanged).
    const shown = app()
    shown.choices.quiet = lunch
    await shown.read(status(0.19))
    shown.choices.quiet = null
    await shown.read(status(0.18))
    expect(shown.phone).toEqual([])
    expect(shown.desktop).toHaveLength(1)
  })

  test("a phone alert the computer could not send goes at a later read while the desktop notification keeps failing", async () => {
    const card = app([true, true], [true])
    await card.read(status(0.19))
    expect(card.phone).toEqual([])
    await card.read(status(0.18))
    expect(card.phone).toEqual([{ event: "usage", title: PHONE_TITLE }])
    await card.read(status(0.17))
    await card.read(status(0.16))
    expect(card.phone).toHaveLength(1)
    expect(card.desktop.map((call) => call.delivered)).toEqual([false, false, true])
  })

  test("desktop only: a failed notification is tried at the next read, and one that was shown is not repeated", async () => {
    const card = app([true])
    await card.read(status(0.19), desktopOnly)
    await card.read(status(0.18), desktopOnly)
    await card.read(status(0.17), desktopOnly)
    expect(card.desktop.map((call) => call.delivered)).toEqual([false, true])
    expect(card.phone).toEqual([])
  })

  test("with both switches off nothing is sent", async () => {
    const card = app()
    for (const left of [0.19, 0.05, 0]) await card.read(status(left), off)
    expect(card.phone).toEqual([])
    expect(card.desktop).toEqual([])
  })

  test("the titles are unchanged and carry no amount or token figure", async () => {
    const card = app()
    await card.read(status(0.19))
    expect(card.phone).toEqual([{ event: "usage", title: PHONE_TITLE }])
    expect(card.desktop).toEqual([
      { title: DESKTOP_TITLE, description: DESKTOP_TEXT, href: undefined, options: { force: true }, delivered: true },
    ])
    const words = [card.phone[0]!.title, card.desktop[0]!.title, card.desktop[0]!.description!]
    for (const text of words) expect(text).not.toMatch(/\$|\btokens?\b|\bcredits?\b|\busd\b|\bcents?\b|\bdollars?\b/i)
    expect(words.flatMap((text) => text.match(/\d+/g) ?? [])).toEqual(["80", "80"])
  })

  test("above 20% left nothing is sent; the threshold is the share the Usage card shows (H5)", async () => {
    // A raw share between 0.2 and 0.205 is shown as 80% used, so it alerts; one that rounds to 21% left does not.
    expect(usageShare(0.203)?.text).toBe("80% used · 20% left")
    expect(usageShare(0.207)?.text).toBe("79% used · 21% left")
    for (const left of [1, 0.5, 0.21, 0.207]) {
      const card = app()
      await card.read(status(left))
      expect({ left, phone: card.phone.length, desktop: card.desktop.length }).toEqual({ left, phone: 0, desktop: 0 })
    }
    for (const left of [0.2, 0.203, 0.19, 0]) {
      const card = app()
      await card.read(status(left))
      expect({ left, phone: card.phone.length, desktop: card.desktop.length }).toEqual({ left, phone: 1, desktop: 1 })
    }
  })

  test("each account, plan and renewal alerts once, and nothing goes without a signed-in plan read", async () => {
    const card = app()
    await card.read(status(0.19), both, null)
    await card.read(status(0.19, {}, { signedIn: false }))
    await card.read(status(0.19, {}, { error: "Vector could not load your Codium usage. Try again shortly." }))
    await card.read(status(0.19, {}, { plan: undefined }))
    await card.read(status(undefined))
    await card.read(undefined)
    expect(card.phone).toEqual([])
    expect(card.desktop).toEqual([])
    await card.read(status(0.19))
    await card.read(status(0.19, { renewsAt: 1_802_592_000_000 }))
    await card.read(status(0.19, { id: "vector-100", name: "Max" }))
    await card.read(status(0.19), both, "account-b")
    expect(card.phone).toHaveLength(4)
    expect(card.desktop).toHaveLength(4)
    await card.read(status(0.1), both, "account-b")
    await card.read(status(0.05, { id: "vector-100", name: "Max" }))
    expect(card.phone).toHaveLength(4)
    expect(card.desktop).toHaveLength(4)
  })

  test("a period that already alerted on one channel stays silent when the other switch is turned on (A24, unchanged)", async () => {
    const card = app()
    await card.read(status(0.19), desktopOnly)
    expect(card.desktop).toHaveLength(1)
    expect(card.phone).toHaveLength(0)
    await card.read(status(0.18), both)
    expect(card.desktop).toHaveLength(1)
    expect(card.phone).toHaveLength(0)
    const phoneFirst = app()
    await phoneFirst.read(status(0.19), { desktop: false, phone: true })
    await phoneFirst.read(status(0.18), both)
    expect(phoneFirst.phone).toHaveLength(1)
    expect(phoneFirst.desktop).toHaveLength(0)
  })

  test("the Signature shell hears of it once a period, with the same switch and threshold", async () => {
    const heard = { times: 0 }
    const stop = onUsageAlert(() => void heard.times++)
    const card = app([true, true])
    await card.read(status(0.21))
    await card.read(status(0.19), off)
    // Beside this computer's notification, so not for someone who only has the phone alert on.
    await app().read(status(0.19), { desktop: false, phone: true })
    expect(heard.times).toBe(0)
    // Said once, while the notification that failed is tried again.
    await card.read(status(0.19))
    await card.read(status(0.18))
    await card.read(status(0.17))
    expect(heard.times).toBe(1)
    expect(card.desktop).toHaveLength(3)
    // The next billing period, and another account.
    await card.read(status(0.1, { renewsAt: 1_802_600_000_000 }))
    expect(heard.times).toBe(2)
    await card.read(status(0.1), both, "account-b")
    expect(heard.times).toBe(3)
    stop()
    await card.read(status(0.1), both, "account-c")
    expect(heard.times).toBe(3)
  })

  test("phone only: an alert quiet hours held back goes at a later read, since nothing went for the period", async () => {
    const card = app()
    card.choices.quiet = lunch
    await card.read(status(0.19), { desktop: false, phone: true })
    expect(card.phone).toEqual([])
    card.choices.quiet = null
    await card.read(status(0.18), { desktop: false, phone: true })
    await card.read(status(0.17), { desktop: false, phone: true })
    expect(card.phone).toEqual([{ event: "usage", title: PHONE_TITLE }])
    expect(card.desktop).toEqual([])
  })
})

/**
 * The app-wide watcher over the real Codium turn and plan-change hooks: a fake desktop account whose plan read is
 * counted, its notifications and phone sends recorded, and timers run when the test says.
 */
function watched(
  switches: { desktop: boolean; phone: boolean },
  read: () => ModelPlanStatus.Status,
  usageAlerts = memory(),
) {
  const desktop: string[] = []
  const phone: PhoneAlert[] = []
  const reads = { codium: 0 }
  const timers: { callback: () => void; ms: number }[] = []
  const platform = {
    notify: async (title: string) => {
      desktop.push(title)
    },
    phoneAlerts: {
      send: async (alert: PhoneAlert) => {
        phone.push(alert)
        return { sent: true as const }
      },
    },
    usageAlerts,
    vectorAccount: {
      codium: async () => {
        reads.codium++
        return read()
      },
      status: async () => ({ authenticated: true, email: "someone@example.com" }),
    },
  }
  const stop = watchUsageAlerts({
    platform: platform as unknown as Platform,
    desktop: () => switches.desktop,
    phone: () => switches.phone,
    sendPhone: (alert) =>
      sendPhoneAlert(
        platform as unknown as Platform,
        { event: () => switches.phone, quietHours: () => null },
        alert,
        noon,
      ),
    schedule: (callback, ms) => {
      timers.push({ callback, ms })
      return timers.length as unknown as ReturnType<typeof setTimeout>
    },
    cancel: () => undefined,
  })
  return {
    desktop,
    phone,
    reads,
    timers,
    stop,
    // Runs the waiting timers, then lets the reads and sends they start settle.
    async elapse() {
      timers.splice(0).forEach((timer) => timer.callback())
      await Bun.sleep(5)
    },
  }
}

test("the chat card and the browser's own window, second copies of the app, stay silent", async () => {
  const root = document.documentElement
  for (const copy of ["chat", "browser"]) {
    root.dataset.vxsSurface = copy
    const window = app()
    await window.read(status(0.1))
    expect(window.desktop).toHaveLength(0)
    expect(window.phone).toHaveLength(0)
  }
  delete root.dataset.vxsSurface
  const main = app()
  await main.read(status(0.1))
  expect(main.desktop).toHaveLength(1)
})

describe("the 80% usage alert without Settings open", () => {
  const at85 = () => status(0.15, {}, { listed: ["alerts"], entitlements: { rank: 3 } })

  test("a Codium turn's end, 15 seconds on, alerts this computer and the phone once", async () => {
    const app = watched(both, at85)
    codiumTurnEnded()
    // A second turn ending while the first wait runs adds no read.
    codiumTurnEnded()
    expect(app.timers.map((timer) => timer.ms)).toEqual([15_000])
    expect(app.desktop).toEqual([])
    await app.elapse()
    expect(app.desktop).toEqual([DESKTOP_TITLE])
    expect(app.phone).toEqual([{ event: "usage", title: PHONE_TITLE }])
    // Another turn in the same period reads again and sends nothing.
    codiumTurnEnded()
    await app.elapse()
    expect(app.desktop).toEqual([DESKTOP_TITLE])
    expect(app.phone).toHaveLength(1)
    app.stop()
  })

  test("a plan change checks at once, and after the stop nothing is read", async () => {
    const app = watched(desktopOnly, at85)
    codiumChanged()
    await Bun.sleep(5)
    expect(app.desktop).toEqual([DESKTOP_TITLE])
    expect(app.phone).toEqual([])
    app.stop()
    const before = app.reads.codium
    codiumChanged()
    codiumTurnEnded()
    await app.elapse()
    expect(app.reads.codium).toBe(before)
  })

  test("with both switches off it never reads the plan", async () => {
    const app = watched(off, at85)
    codiumTurnEnded()
    await app.elapse()
    codiumChanged()
    await Bun.sleep(5)
    expect(app.reads.codium).toBe(0)
    expect(app.desktop).toEqual([])
    expect(app.phone).toEqual([])
    app.stop()
  })

  test("the Signature shell hears of what the app's own check finds, with Settings closed", async () => {
    const heard = { times: 0 }
    const stop = onUsageAlert(() => void heard.times++)
    const app = watched(both, () => status(0.1, {}, { listed: ["alerts"], entitlements: { rank: 3 } }))
    codiumTurnEnded()
    await app.elapse()
    codiumTurnEnded()
    await app.elapse()
    expect(app.desktop).toHaveLength(1)
    expect(heard.times).toBe(1)
    app.stop()
    stop()
  })

  test("below 80% used it reads and sends nothing", async () => {
    const app = watched(both, () => status(0.5, {}, { listed: ["alerts"], entitlements: { rank: 3 } }))
    codiumTurnEnded()
    await app.elapse()
    expect(app.reads.codium).toBe(1)
    expect(app.desktop).toEqual([])
    expect(app.phone).toEqual([])
    app.stop()
  })

  test("two windows and a restart in the same billing period send it once", async () => {
    const sent = new Set<string>()
    const windows = [watched(both, at85, memory(sent)), watched(both, at85, memory(sent))]
    codiumTurnEnded()
    await Promise.all(windows.map((window) => window.elapse()))
    expect(windows.map((window) => window.reads.codium > 0)).toEqual([true, true])
    expect(windows.flatMap((window) => window.desktop)).toEqual([DESKTOP_TITLE])
    expect(windows.flatMap((window) => window.phone)).toEqual([{ event: "usage", title: PHONE_TITLE }])
    windows.forEach((window) => window.stop())
    // Vector starts again: main reads what it kept, and the next turn in this period sends nothing.
    const restarted = watched(both, at85, memory(sent))
    codiumTurnEnded()
    await restarted.elapse()
    expect(restarted.reads.codium).toBeGreaterThan(0)
    expect(restarted.desktop).toEqual([])
    expect(restarted.phone).toEqual([])
    restarted.stop()
  })

  test("Settings → Usage and the watcher share one memory: the platform's", async () => {
    const app = watched(both, at85)
    codiumTurnEnded()
    await app.elapse()
    expect(app.desktop).toEqual([DESKTOP_TITLE])
    // A Windows checkout has CRLF.
    const source = (await Bun.file(`${import.meta.dir}/use-codium-status.ts`).text()).replaceAll("\r\n", "\n")
    expect(source.slice(source.indexOf("sendUsageAlert({"))).toMatch(/^sendUsageAlert\(\{[^}]*\n {6}platform,\n/)
    const layout = await Bun.file(`${import.meta.dir}/../pages/layout-new.tsx`).text()
    expect(layout).toContain("watchUsageAlerts({")
    app.stop()
  })
})
