import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { PhoneAlert } from "@/context/phone-alerts"
import type { Platform } from "@/context/platform"
import { onCodiumChange, onCodiumTurnEnd } from "@/vector-account"
import { surface } from "@/signature/screens/browser/control-store"
import { usageShare } from "./settings-v2/codium-usage-model"

/**
 * What every check in this app has sent this app's lifetime, shared by Settings → Usage and the app-wide watcher, so
 * reopening Settings or a check from either never repeats an alert for this account and billing period.
 */
export const usageAlertsSent = { periods: new Set<string>(), phone: new Set<string>(), shown: new Set<string>() }

const listeners = new Set<() => void>()

/** Calls `listener` when an alert goes to this computer, so the Signature shell can say it in the app too. */
export function onUsageAlert(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/**
 * Checks the 80% usage alert while the app runs, not only while Settings → Usage is open: 15 seconds after a Codium
 * turn ends (the Usage card's own wait for the gateway's meter) and whenever the plan may have changed. With both
 * switches off it reads nothing. One read at a time; a turn that ends while one is waiting or running adds none.
 * Returns the stop.
 */
export function watchUsageAlerts(input: {
  platform: Pick<Platform, "notify" | "vectorAccount">
  desktop: () => boolean
  phone: () => boolean
  sendPhone: (alert: PhoneAlert) => Promise<boolean>
  sent?: typeof usageAlertsSent
  schedule?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  cancel?: (timer: ReturnType<typeof setTimeout>) => void
}) {
  const schedule = input.schedule ?? setTimeout
  const cancel = input.cancel ?? clearTimeout
  const state = { reading: false, closed: false, timer: undefined as ReturnType<typeof setTimeout> | undefined }
  const check = async () => {
    const account = input.platform.vectorAccount
    if (state.closed || state.reading || !account?.codium || surface()) return
    if (!input.desktop() && !input.phone()) return
    state.reading = true
    const [status, identity] = await Promise.all([
      account.codium().catch(() => undefined),
      account
        .status()
        .then((next) => (next.authenticated ? next.email : undefined))
        .catch(() => undefined),
    ]).finally(() => {
      state.reading = false
    })
    if (state.closed) return
    await sendUsageAlert({
      status,
      identity,
      desktop: input.desktop(),
      phone: input.phone(),
      sent: input.sent ?? usageAlertsSent,
      platform: input.platform,
      sendPhone: input.sendPhone,
    })
  }
  const stopTurns = onCodiumTurnEnd(() => {
    if (state.closed || state.timer !== undefined) return
    state.timer = schedule(() => {
      state.timer = undefined
      void check()
    }, 15_000)
  })
  const stopChanges = onCodiumChange(() => void check())
  return () => {
    state.closed = true
    stopTurns()
    stopChanges()
    if (state.timer !== undefined) cancel(state.timer)
  }
}

/**
 * Codium's 80% usage alert, checked at each plan status read in Settings → Usage and by `watchUsageAlerts`: this
 * computer's notification (WP A24, `codium.alert80`) and the paired phones' alert (WP A41, the "usage" event), both off
 * until the person turns them on. The threshold is the whole-percentage share the Usage card shows (H5), and neither
 * title names an amount (P1).
 *
 * `sent.periods` is A24's dedupe for this app's lifetime: one alert per account, plan and renewal, and a desktop
 * notification that fails removes its key so the next read tries again. `sent.phone` holds the periods whose phone
 * alert went or is on its way, so that retry never repeats the phone alert (F28). Its key is added before the send, so
 * overlapping reads cannot send twice, and removed only when `sendPhoneAlert` held the alert back or the send failed,
 * so a later retry (while the desktop notification keeps failing) tries the phone again, as before.
 *
 * Only a main window says it: the chat card and the browser's own window are second copies of the app, each with its
 * own memory of what was sent.
 *
 * `onUsageAlert` listeners hear of this computer's notification as it goes. Like the phone alert, a period is said once
 * (`sent.shown`), whatever becomes of the notification.
 */
export function sendUsageAlert(input: {
  status: ModelPlanStatus.Status | undefined
  identity: string | undefined
  desktop: boolean
  phone: boolean
  sent: typeof usageAlertsSent
  platform: Pick<Platform, "notify">
  sendPhone: (alert: PhoneAlert) => Promise<boolean>
}) {
  const status = input.status
  const share = usageShare(status?.plan?.left)
  if (
    surface() ||
    (!input.desktop && !input.phone) ||
    !input.identity ||
    !status?.signedIn ||
    status.error ||
    !status.plan ||
    !share ||
    share.used < 80
  )
    return
  const key = `${input.identity}:${status.plan.id}:${status.plan.renewsAt}`
  if (input.sent.periods.has(key)) return
  input.sent.periods.add(key)
  if (input.phone && !input.sent.phone.has(key)) {
    input.sent.phone.add(key)
    void input.sendPhone({ event: "usage", title: "You've used 80% of this month's Codium usage" }).then((went) => {
      if (!went) input.sent.phone.delete(key)
    })
  }
  if (!input.desktop) return
  if (listeners.size > 0 && !input.sent.shown.has(key)) {
    input.sent.shown.add(key)
    listeners.forEach((listener) => listener())
  }
  return input.platform
    .notify(
      "Vector Codium usage",
      "You've used at least 80% of this month's Codium usage. Check your plan in Settings → Usage.",
      undefined,
      { force: true },
    )
    .catch(() => void input.sent.periods.delete(key))
}
