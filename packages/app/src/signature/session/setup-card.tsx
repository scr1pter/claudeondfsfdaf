// The first run's "Get set up" card (Onboarding step=welcome): connect a model, open a project, try a safe first task.
// It reads the same state the composer under it does, so a step done anywhere in the app is done here too. The sign-in
// is the desktop app's; the other two ways to connect a model open the dialogs Getting started opens.
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  type JSX,
  type ParentProps,
} from "solid-js"
import { makeEventListener } from "@solid-primitives/event-listener"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useLanguage } from "@/context/language"
import { useLocal } from "@/context/local"
import { pickerModelName } from "@/utils/provider-brand"
import { LiveOrbit } from "../header/live-popover"
import { VECTOR } from "../screens/onboarding/first-run"
import { useSignIn } from "../screens/onboarding/sign-in"
import { useAccountRow } from "../sidebar/footer/account"
import type { setupSteps } from "./new-session-model"

export function SetupCard(props: {
  steps: ReturnType<typeof setupSteps>
  /** The models have been read, so an account without one is known to have none. */
  modelsRead: boolean
  /** The chosen project, "vector · ~/code/vector". */
  project?: string
  /** The computer the folder is picked on, as the sentence has it: "this Mac". */
  host: string
  /** Vector Local is on: only models someone hosts can be used, so only those are offered. In words, where they are. */
  local?: string
  onOwnKey: () => void
  onHost: () => void
  onFolder: () => void
  onClone: () => void
  onTry: () => void
}) {
  const language = useLanguage()
  const signIn = useSignIn()
  const account = useAccountRow().row
  const model = useModelWords(account)
  const signing = createMemo(() => {
    const row = account()
    return props.steps.model !== "done" && row.kind === "signed-out" && row.pending
  })
  const failure = () => {
    const row = account()
    return row.kind === "signed-out" ? row.error : undefined
  }
  // Signed in, and still nothing to send a message to: signing in again would not help, a key does. The engine reads the
  // account's models once the sign-in is done, so the card says so only when they have had a moment to come.
  const signedIn = createMemo(() => props.steps.model !== "done" && account().kind === "account")
  const [settled, setSettled] = createSignal(false)
  createEffect(() => {
    setSettled(false)
    if (!signedIn()) return
    const timer = setTimeout(() => setSettled(true), 2_000)
    onCleanup(() => clearTimeout(timer))
  })
  const none = () => signedIn() && settled() && props.modelsRead
  let card: HTMLElement | undefined
  // The control of this card the keyboard is on.
  const held = { on: undefined as HTMLElement | undefined }
  makeEventListener(document, "focusin", (event) => {
    held.on = event.target instanceof HTMLElement && card?.contains(event.target) ? event.target : undefined
  })

  // A step's buttons leave with it; the keyboard goes on to the next one instead of back to the top of the window. It
  // is never taken from anywhere else: a message being written would have its Enter start the first task.
  createEffect(
    on(
      [signing, () => props.steps.done],
      () =>
        queueMicrotask(() => {
          if (document.activeElement !== document.body || !held.on || held.on.isConnected) return
          card?.querySelector<HTMLElement>("button")?.focus()
        }),
      { defer: true },
    ),
  )

  return (
    <section ref={card} data-vxs-part="setup" aria-labelledby="vxs-setup-title">
      <div data-slot="head">
        <h2 id="vxs-setup-title">{language.t("vxs.new.setup.title")}</h2>
        <span data-slot="count">{language.t("vxs.new.setup.count", { done: props.steps.done })}</span>
      </div>
      <ol aria-label={language.t("vxs.new.setup.steps")}>
        <Step
          number={1}
          state={signing() ? "busy" : props.steps.model}
          title={language.t("vxs.new.setup.model.title")}
          status={
            props.steps.model === "done"
              ? language.t("vxs.new.setup.done")
              : signing()
                ? language.t("vxs.new.setup.waiting")
                : undefined
          }
          live
          detail={
            <Switch fallback={language.t("vxs.new.setup.model.detail")}>
              <Match when={props.steps.model === "done"}>{model()}</Match>
              <Match when={signing()}>{language.t("vxs.new.setup.model.signing")}</Match>
              <Match when={props.local}>{props.local}</Match>
              <Match when={none()}>{language.t("vxs.new.setup.model.none")}</Match>
              <Match when={failure()}>{(message) => <span data-slot="error">{message()}</span>}</Match>
            </Switch>
          }
        >
          <Switch>
            <Match when={signing()}>
              <VxsButton kind="ghost" size={24} data-action="setup-cancel" onClick={() => signIn.cancel()}>
                {language.t("vxs.new.setup.model.cancel")}
              </VxsButton>
            </Match>
            <Match when={props.steps.model !== "done" && props.local}>
              <VxsButton kind="primary" size={24} data-action="setup-host" onClick={() => props.onHost()}>
                {language.t("vxs.new.setup.model.host")}
              </VxsButton>
            </Match>
            <Match when={props.steps.model !== "done"}>
              <Show when={!signedIn()}>
                <VxsButton
                  kind="primary"
                  size={24}
                  data-action="setup-sign-in"
                  onClick={() => signIn.start(() => !!failure())}
                >
                  {language.t("vxs.new.setup.model.signIn")}
                </VxsButton>
              </Show>
              <VxsButton
                kind={none() ? "primary" : "ghost"}
                size={24}
                data-action="setup-own-key"
                onClick={() => props.onOwnKey()}
              >
                {language.t("vxs.new.setup.model.ownKey")}
              </VxsButton>
              <VxsButton kind="ghost" size={24} data-action="setup-host" onClick={() => props.onHost()}>
                {language.t("vxs.new.setup.model.host")}
              </VxsButton>
            </Match>
          </Switch>
        </Step>
        <Step
          number={2}
          state={props.steps.project}
          title={language.t("vxs.new.setup.project.title")}
          status={props.steps.project === "done" ? language.t("vxs.new.setup.done") : undefined}
          detail={props.project ?? language.t("vxs.new.setup.project.detail", { host: props.host })}
        >
          <Show when={props.steps.project !== "done"}>
            <VxsButton kind="secondary" size={24} data-action="setup-folder" onClick={() => props.onFolder()}>
              {language.t("vxs.composer.project.open")}
            </VxsButton>
            <VxsButton kind="ghost" size={24} data-action="setup-clone" onClick={() => props.onClone()}>
              {language.t("vxs.composer.project.clone")}
            </VxsButton>
          </Show>
        </Step>
        <Step
          number={3}
          state={props.steps.task}
          title={language.t("vxs.new.setup.task.title")}
          status={props.steps.task === "locked" ? language.t("vxs.new.setup.locked") : undefined}
          detail={language.t("vxs.new.setup.task.detail")}
        >
          <Show when={props.steps.task !== "locked"}>
            <VxsButton kind="primary" size={24} data-action="setup-try" onClick={() => props.onTry()}>
              {language.t("vxs.new.setup.task.action")}
            </VxsButton>
          </Show>
        </Step>
      </ol>
    </section>
  )
}

function Step(
  props: ParentProps<{
    number: number
    state: ReturnType<typeof setupSteps>["model"] | "busy"
    title: string
    /** Read after the title, never drawn: ", done". */
    status?: string
    detail: JSX.Element
    /** Its second line changes on its own (the browser sign-in), so it is read out. */
    live?: boolean
  }>,
) {
  return (
    <li data-state={props.state}>
      <span data-slot="mark" aria-hidden="true">
        <Switch fallback={<span data-slot="number">{props.number}</span>}>
          <Match when={props.state === "busy"}>
            <LiveOrbit size={14} spin />
          </Match>
          <Match when={props.state === "done"}>
            <svg width="16" height="16" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1">
              <circle cx="6" cy="6" r="4.75" />
              <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </Match>
        </Switch>
      </span>
      <div data-slot="text">
        <div data-slot="title">
          {props.title}
          <Show when={props.status}>
            <span data-slot="status">{props.status}</span>
          </Show>
        </div>
        <div data-slot="detail" aria-live={props.live ? "polite" : undefined}>
          {props.detail}
        </div>
        <div data-slot="actions">{props.children}</div>
      </div>
    </li>
  )
}

/** Step 1 once it is done: the model a message goes to and where it comes from, or where to pick one. */
function useModelWords(account: ReturnType<typeof useAccountRow>["row"]) {
  const language = useLanguage()
  const local = useLocal()
  return createMemo(() => {
    const row = account()
    const plan = row.kind === "account" && row.subscribed ? row.plan : undefined
    const current = local.model.current()
    if (!current) {
      if (plan) return language.t("vxs.new.setup.model.pick.plan", { plan })
      const own = local.model
        .list()
        .some((item) => item.provider.source === "api" && !VECTOR.includes(item.provider.id))
      return language.t(own ? "vxs.new.setup.model.pick.key" : "vxs.new.setup.model.pick.any")
    }
    const model = pickerModelName(current)
    if (current.provider.id === ModelPlanStatus.PROVIDER_ID)
      return plan
        ? language.t("vxs.new.setup.model.done.plan", { model, plan })
        : language.t("vxs.new.setup.model.done.codium", { model })
    if (local.model.hosted()) return language.t("vxs.new.setup.model.done.host", { model })
    // Vector's own provider serves the free models every account has.
    if (current.provider.id === "vector") return language.t("vxs.new.setup.model.done.free", { model })
    if (current.provider.source === "api") return language.t("vxs.new.setup.model.done.key", { model })
    return language.t("vxs.new.setup.model.done.provider", { model, provider: current.provider.name })
  })
}
