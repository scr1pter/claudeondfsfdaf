// This month's Codium usage as the desktop reports it, kept fresh while a page shows it: shared by today's Usage page and
// the Signature one. Account tokens never reach this file.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createEffect, onCleanup, onMount } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { sendPhoneAlert } from "@/context/phone-alerts"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { codiumChanged, newestRead, onCodiumChange, onCodiumTurnEnd } from "@/vector-account"
import { sendUsageAlert, usageAlertsSent } from "./codium-usage-alert"
import { createUsageRefresh } from "./settings-v2/codium-usage-model"

export function useCodiumStatus() {
  const platform = usePlatform()
  const settings = useSettings()
  const [state, setState] = createStore<{
    status?: ModelPlanStatus.Status
    busy: boolean
    updatedAt?: number
    now: number
    identity?: string
  }>({ busy: false, now: Date.now() })
  const statusRead = newestRead()
  const refresh = async () => {
    const account = platform.vectorAccount
    if (!account?.codium) return
    const newest = statusRead()
    updates.read()
    setState("busy", true)
    const next = await account.codium().catch(() => ({
      signedIn: true,
      enabled: false,
      access: false,
      purchased: { bought: false },
      empty: false,
      low: false,
      error: "Vector could not load your Codium usage. Try again shortly.",
    }))
    if (!newest()) return
    setState("status", reconcile(next))
    setState("busy", false)
    if (!next.error) setState({ updatedAt: Date.now(), now: Date.now() })
  }
  const updates = createUsageRefresh(codiumChanged)
  const plan = () => state.status?.plan
  const notice = () => state.status && ModelPlanStatus.notice(state.status)
  createEffect(() => {
    void sendUsageAlert({
      status: state.status,
      identity: state.identity,
      desktop: settings.codium.alert80(),
      // The paired phones' own switch (Settings → Notifications, WP A41), apart from this computer's.
      phone: settings.notifications.event("usage"),
      sent: usageAlertsSent,
      platform,
      sendPhone: (alert) => sendPhoneAlert(platform, settings.notifications, alert),
    })
  })
  onMount(() => {
    const account = platform.vectorAccount
    if (!account?.codium) return
    const identityRead = newestRead()
    const identity = identityRead()
    void account
      .status()
      .then((next) => {
        if (identity()) setState("identity", next.authenticated ? next.email : undefined)
      })
      .catch(() => undefined)
    onCleanup(
      account.onChange((next) => {
        identityRead()
        setState({ status: undefined, updatedAt: undefined, identity: next.authenticated ? next.email : undefined })
        void refresh()
      }),
    )
    onCleanup(onCodiumChange(() => void refresh()))
    onCleanup(onCodiumTurnEnd(updates.turn))
    window.addEventListener("focus", updates.focus)
    const freshness = setInterval(() => setState("now", Date.now()), 60_000)
    onCleanup(() => {
      statusRead()
      identityRead()
      updates.dispose()
      clearInterval(freshness)
      window.removeEventListener("focus", updates.focus)
    })
    void refresh()
  })
  return { state, plan, notice }
}
