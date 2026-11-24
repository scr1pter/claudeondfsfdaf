import { createResource, createSignal, Match, Show, Switch } from "solid-js"
import { PHONE_SW_SCOPE } from "../config"
import { alertsSupport } from "../environment"
import { alertsErrorText, alertsState, turnOffAlerts, turnOnAlerts, type PushDeps, type PushManagerLike } from "../push"
import { browserRenewalStore, renewalNotice } from "../push-renewal"
import { planNotice } from "../status"
import { InstallCard, Notice, Panel, type RouteProps } from "./parts"

/** The browser's push manager and notification permission (the Production page asks too, WP A50). */
export function browserPush(): PushDeps {
  return {
    fetcher: (input, init) => fetch(input, init),
    pushManager: async () => {
      const registration = await navigator.serviceWorker?.getRegistration(PHONE_SW_SCOPE).catch(() => undefined)
      return registration?.pushManager as unknown as PushManagerLike | undefined
    },
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
  }
}

// Phone alerts on this phone (WP A38). Which events a computer sends is chosen on that computer, in Settings →
// Notifications; the server's own alerts are titles only (P7). When the browser changed the phone's subscription and it
// could not be renewed (push-renewal.ts), the page says alerts stopped and offers to turn them on again, even while
// the browser still holds a subscription the server refused.
export function NotificationsRoute(props: RouteProps) {
  const support = alertsSupport(props.environment)
  const deps = support === "ready" ? browserPush() : undefined
  const [state, { mutate }] = createResource(() => deps && alertsState(deps))
  const renewal = browserRenewalStore()
  const [record, { mutate: setRecord }] = createResource(() => renewal.read().catch(() => undefined))
  const stale = () => renewalNotice(record.latest)
  const shown = () => (stale() && state() === "on" ? "off" : state())
  const [busy, setBusy] = createSignal(false)
  const [problem, setProblem] = createSignal<string>()

  const change = async (on: boolean) => {
    if (!deps || busy()) return
    setBusy(true)
    setProblem(undefined)
    try {
      if (on) await turnOnAlerts(props.session, deps)
      else await turnOffAlerts(props.session, deps)
      // Turned on or off by the person: the note that alerts stopped has done its job.
      await renewal.clear().catch(() => undefined)
      setRecord(undefined)
      mutate(await alertsState(deps))
    } catch (cause) {
      setProblem(alertsErrorText(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel title="Alerts">
      <Notice text={planNotice(props.status)} />
      <Show when={support === "ready"}>
        <Notice text={stale()} />
      </Show>
      <Switch>
        <Match when={support === "install-first"}>
          <InstallCard
            environment={props.environment}
            reason="On iPhone and iPad, only the installed app can receive alerts."
          />
        </Match>
        <Match when={support === "unsupported"}>
          <p>This browser cannot receive alerts. On iPhone and iPad they need iOS 16.4 or later.</p>
        </Match>
        <Match when={shown() === "denied"}>
          <p>Notifications for Vector are off in this phone's settings. Turn them on there, then come back.</p>
        </Match>
        <Match when={shown() === "on"}>
          <p>
            This phone gets Vector alerts: a short title, such as the session's name, when an agent finishes or needs
            you.
          </p>
          <button
            type="button"
            class="phone-button phone-button--quiet"
            disabled={busy()}
            onClick={() => change(false)}
          >
            Turn off alerts on this phone
          </button>
        </Match>
        <Match when={shown() === "off"}>
          <p>
            Get a short alert on this phone when an agent finishes or needs you: a title such as the session's name.
          </p>
          <button type="button" class="phone-button" disabled={busy()} onClick={() => change(true)}>
            Turn on alerts
          </button>
        </Match>
      </Switch>
      <Notice text={problem()} />
      <p class="phone-meta">
        Choose which events reach this phone in Vector on your computer: Settings → Notifications.
      </p>
    </Panel>
  )
}
