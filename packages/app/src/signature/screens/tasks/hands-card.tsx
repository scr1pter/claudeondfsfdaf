import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import type { Part, PermissionRequest } from "@vectordevai/sdk/v2"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { safeLabel } from "@/context/permission-policy"
import { computerAsk } from "@/features/computer/ask-model"
import { useComputerState } from "@/features/computer/use-computer-state"
import { latestShot, type HolderCard, type QueuedCard } from "@/features/background-tasks/computer-card-model"
import { showToast } from "@/utils/toast"
import { AppGlyph, StatusGlyph } from "./glyphs"
import { duration, type handsCard } from "./model"

type Holder = { sessionID: string; directory: string }
type Translate = (
  key: Parameters<ReturnType<typeof useLanguage>["t"]>[0],
  params?: Record<string, string | number>,
) => string

export type HandsCardProps = {
  view: NonNullable<ReturnType<typeof handsCard>>
  rootID: string
  run: () => Part[] | undefined
  onWatch: () => void
  onOpen: (holder: Holder) => void
  onReview: (holder: Holder) => void
}

/**
 * The pinned Hands card: today's ComputerCard (same model, same commands, same rules for an app ask), drawn as the
 * Tasks board draws it, and naming the conversation when another one holds the computer.
 */
export function HandsCard(props: HandsCardProps) {
  const language = useLanguage()
  const t: Translate = (key, params) => language.t(key, { name: Hands.NAME, ...params })
  const holder = () => (props.view.card.kind === "holder" ? props.view.card : undefined)
  const queued = () => (props.view.card.kind === "queued" ? props.view.card : undefined)
  return (
    <>
      <Show when={holder()}>{(card) => <HolderView {...props} card={card()} t={t} />}</Show>
      <Show when={queued()}>{(card) => <QueuedView {...props} card={card()} t={t} />}</Show>
    </>
  )
}

/** The card's look follows what the run is doing: working, needing the person, paused, or ended. */
function tone(card: HolderCard) {
  if (card.status === "computer.status.needsYou") return "waiting" as const
  if (card.status === "computer.status.paused") return "paused" as const
  if (card.status === "computer.status.done") return "done" as const
  return card.dot ? ("running" as const) : ("stopped" as const)
}

function HolderView(props: HandsCardProps & { card: HolderCard; t: Translate }) {
  const sdk = useSDK()
  const sync = useSync()
  const language = useLanguage()
  const computer = useComputerState()
  const desktop = computer?.desktop
  const [now, setNow] = createSignal(Date.now())
  createEffect(() => {
    if (!props.card.stop) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => clearInterval(timer))
  })
  const shot = createMemo(() => latestShot(props.run()))
  // The desktop keeps the app it is using now last in `apps`.
  const app = () => props.card.apps.at(-1)
  // Only an app ask this conversation's folder still has pending is answered on the card.
  const request = createMemo(() => {
    const ask = props.card.ask
    if (ask?.kind !== "app") return
    return (sync().data.permission[props.card.holder.sessionID] ?? []).find(
      (item) => item.id === ask.requestID && item.permission === "computer_app",
    )
  })
  const pause = () => {
    const value = props.card.pause
    if (!value) return
    const name = value.app ?? props.t("ui.tool.computer.theApp")
    return { text: props.t(value.key, { app: name }), detail: value.detail && props.t(value.detail, { app: name }) }
  }
  const run = (action: () => Promise<unknown>) =>
    void action().catch(() => showToast({ variant: "error", title: language.t("common.requestFailed") }))
  // Input stops first on the desktop. Without it, or when the desktop rejects the stop, the holder shown at the click
  // has its turn aborted, so Stop still ends the run; the toast shows only when that abort fails too.
  const stop = () => {
    const holder = props.card.holder
    const abort = () =>
      sdk().client.session.abort(
        { sessionID: holder.sessionID, ...(holder.directory ? { directory: holder.directory } : {}) },
        { throwOnError: true },
      )
    run(() =>
      desktop
        ? desktop.command("stop").catch((error) => {
            console.error("[computer] the desktop could not stop the run; aborting the holder's turn", error)
            return abort()
          })
        : abort(),
    )
  }
  const apps = () => (
    <ul class="vxs-tasks-apps">
      <For each={props.card.apps}>
        {(item) => (
          <li class="vxs-tasks-app">
            <Show when={item.icon} fallback={<AppGlyph />}>
              {(icon) => <img src={icon()} alt="" width="12" height="12" />}
            </Show>
            <span>{item.name}</span>
          </li>
        )}
      </For>
    </ul>
  )
  const meta = () =>
    [
      ...(props.card.stop ? [duration(now() - props.card.startedAt)] : []),
      props.t(props.card.actions === 1 ? "computer.tasks.action" : "computer.tasks.actions", {
        count: props.card.actions,
      }),
      ...(props.card.waiting > 0 ? [props.t("computer.tasks.waitingCount", { count: props.card.waiting })] : []),
    ].join(" · ")

  return (
    <article
      class="vxs-tasks-computer"
      data-computer-card="holder"
      data-phase={props.card.phase}
      data-tone={tone(props.card)}
      aria-label={`${props.t("computer.tasks.title")}, ${props.t(props.card.status)}`}
    >
      <div class="vxs-tasks-computer-head">
        <VxsIcon name="hands" size={14} />
        <h3>{props.t("computer.tasks.title")}</h3>
        <span class="vxs-tasks-computer-status" role="status">
          <StatusGlyph status={tone(props.card)} />
          {props.t(props.card.status)}
        </span>
      </div>
      <Show when={props.view.from}>
        {(title) => <From title={title()} onOpen={() => props.onOpen(props.card.holder)} />}
      </Show>
      <Show
        when={pause()}
        fallback={
          <Show when={!props.card.ask && props.card.step}>
            {(step) => <p class="vxs-tasks-computer-line">{step()}</p>}
          </Show>
        }
      >
        {(sentence) => (
          <>
            <p class="vxs-tasks-computer-line" data-quiet="" data-computer-pause="">
              <StatusGlyph status="paused" />
              {sentence().text}
            </p>
            <Show when={sentence().detail}>{(detail) => <p class="vxs-tasks-computer-detail">{detail()}</p>}</Show>
          </>
        )}
      </Show>
      <Show
        when={!props.card.ask}
        fallback={
          <Show
            when={request()?.id}
            keyed
            fallback={
              <>
                <p class="vxs-tasks-computer-line">{props.card.ask?.title}</p>
                {/* The pointer ask is answered only by the banner's own Hand over and Not now. */}
                <div class="vxs-tasks-computer-actions">
                  <Show when={props.card.ask?.kind !== "pointer"}>
                    <Review {...props} />
                  </Show>
                  <Controls {...props} desktop={desktop} run={run} stop={stop} ready />
                </div>
              </>
            }
          >
            {(id) => <AppAsk {...props} request={request()!} requestID={id} stop={stop} />}
          </Show>
        }
      >
        <div class="vxs-tasks-computer-media">
          <Show when={shot()}>
            {(latest) => (
              <Show
                when={latest().image}
                fallback={<p class="vxs-tasks-computer-detail">{props.t("computer.timeline.screenshotRemoved")}</p>}
              >
                {(image) => (
                  <button
                    type="button"
                    class="vxs-tasks-computer-shot"
                    aria-label={
                      app() ? props.t("vxs.tasks.hands.watch", { app: app()!.name }) : props.t("computer.action.watch")
                    }
                    title={props.t("computer.action.watch")}
                    onClick={() => props.onWatch()}
                  >
                    <img src={image().url} alt="" decoding="async" />
                    <Show when={props.card.stop}>
                      <span class="vxs-tasks-computer-tag" data-paused={props.card.phase === "paused" ? "" : undefined}>
                        {props.t(props.card.phase === "paused" ? "vxs.tasks.hands.you" : "vxs.tasks.hands.live")}
                      </span>
                    </Show>
                  </button>
                )}
              </Show>
            )}
          </Show>
          <div class="vxs-tasks-computer-facts">
            <Show when={props.card.apps.length > 0}>{apps()}</Show>
            <span class="vxs-tasks-computer-meta">{meta()}</span>
          </div>
        </div>
        <Show when={props.card.stop || props.run()}>
          <div class="vxs-tasks-computer-actions">
            <Controls
              {...props}
              desktop={desktop}
              checkInput={computer?.checkInput}
              run={run}
              stop={stop}
              watch={props.card.phase !== "paused"}
              ready={computer?.state()?.backend !== "local-windows" || !!computer?.resumeReady?.()}
            />
          </div>
        </Show>
      </Show>
    </article>
  )
}

function Review(props: HandsCardProps & { card: HolderCard; t: Translate }) {
  return (
    <VxsButton kind="ghost" size={24} data-computer-review="" onClick={() => props.onReview(props.card.holder)}>
      {props.t("computer.tasks.reviewAsk")}
    </VxsButton>
  )
}

function Controls(props: {
  card: HolderCard
  t: Translate
  desktop?: Computer.ComputerPlatform
  /** Windows: the mouse and keyboard check a paused run needs before Resume. */
  checkInput?: () => void
  run: (action: () => Promise<unknown>) => void
  stop: () => void
  onWatch: () => void
  watch?: boolean
  /** Windows Resume waits until its input setup is verified. */
  ready: boolean
}) {
  return (
    <>
      <Show when={props.watch}>
        <VxsButton kind="ghost" size={24} onClick={() => props.onWatch()}>
          {props.t("computer.action.watch")}
        </VxsButton>
      </Show>
      <Show when={props.desktop && props.card.takeOver}>
        <VxsButton kind="secondary" size={24} onClick={() => props.run(() => props.desktop!.command("takeover"))}>
          {props.t("computer.action.takeOver")}
        </VxsButton>
      </Show>
      <Show when={props.desktop && props.card.resume}>
        <VxsButton
          kind="primary"
          size={24}
          disabled={!props.ready}
          onClick={() => props.run(() => props.desktop!.command("resume"))}
        >
          {props.t("computer.action.resume")}
        </VxsButton>
      </Show>
      <Show when={props.card.checkInput && props.checkInput}>
        {(check) => (
          <VxsButton kind="primary" size={24} onClick={() => check()()}>
            {props.t("computer.action.checkInput")}
          </VxsButton>
        )}
      </Show>
      <Show when={props.card.stop}>
        <VxsButton kind="accent" size={24} onClick={() => props.stop()}>
          {props.t("computer.action.stop")}
        </VxsButton>
      </Show>
    </>
  )
}

/** "From <conversation>" with a way to it: both computers can belong to a conversation other than the open one. */
export function From(props: { title: string; onOpen?: () => void }) {
  const language = useLanguage()
  const from = () => language.t("vxs.tasks.from", { title: props.title })
  return (
    <div class="vxs-tasks-computer-from">
      <span title={from()}>{from()}</span>
      <Show when={props.onOpen}>
        {(open) => (
          <button
            type="button"
            data-component="vxs-tasks-button"
            title={language.t("vxs.tasks.openTitle", { title: props.title })}
            onClick={() => open()()}
          >
            {language.t("computer.action.openTask")}
          </button>
        )}
      </Show>
    </div>
  )
}

/**
 * Deny and Allow once for the app ask the holder waits on, with the same guards as today's card: Allow is inert for
 * 700 ms from when the card shows this request, nothing takes focus, each request is answered once, and a failed reply
 * can be tried again. Keyed by request id, so a new ask starts over and an old reply can never answer it.
 */
function AppAsk(
  props: HandsCardProps & {
    card: HolderCard
    t: Translate
    request: PermissionRequest
    requestID: string
    stop: () => void
  },
) {
  const language = useLanguage()
  const sdk = useSDK()
  const model = createMemo(() => computerAsk(props.request, { t: language.t }))
  const [state, setState] = createStore({ armed: false, decided: false })
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0
  let disposed = false
  onMount(() => {
    // Counted from the first frame that shows the ask: a busy page can build the card long before it paints it.
    frame = requestAnimationFrame(() => {
      timer = setTimeout(() => setState("armed", true), Computer.LIMITS.askArmMs)
    })
  })
  onCleanup(() => {
    disposed = true
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  })
  const decide = (reply: "once" | "reject", event: MouseEvent) => {
    if (disposed || state.decided) return
    if (reply === "once" && (!state.armed || model()?.kind !== "app")) return
    if (reply === "once" && !model()?.enterAllowed && event.detail === 0) return
    setState("decided", true)
    void sdk()
      .client.permission.reply({ requestID: props.requestID, reply }, { throwOnError: true })
      .catch(() => {
        if (disposed) return
        setState("decided", false)
        showToast({ variant: "error", title: language.t("common.requestFailed") })
      })
  }
  // The app asked for, not the ones the run already uses.
  const target = () => {
    const value = props.request.metadata?.target
    return value && typeof value === "object" && "appName" in value ? safeLabel(value.appName, 256) : ""
  }
  return (
    <div data-computer-ask={props.requestID}>
      <p class="vxs-tasks-computer-line">{model()?.title ?? props.t("computer.tasks.title")}</p>
      <Show when={model()?.body}>{(text) => <p class="vxs-tasks-computer-detail">{text()}</p>}</Show>
      <For each={model()?.warnings ?? []}>
        {(warning) => (
          <p class="vxs-tasks-computer-detail" data-variant="warning">
            {warning}
          </p>
        )}
      </For>
      <Show when={target()}>
        {(name) => (
          <ul class="vxs-tasks-apps">
            <li class="vxs-tasks-app">
              <Show when={model()?.icon} fallback={<AppGlyph />}>
                {(icon) => <img src={icon()} alt="" width="12" height="12" />}
              </Show>
              <span>{name()}</span>
            </li>
          </ul>
        )}
      </Show>
      <div class="vxs-tasks-computer-actions">
        {/* Deny answers this ask; Stop ends the run, and is there for as long as it runs. The board leaves it out. */}
        <Show when={props.card.stop}>
          <VxsButton kind="accent" size={24} onClick={() => props.stop()}>
            {props.t("computer.action.stop")}
          </VxsButton>
        </Show>
        <VxsButton
          kind="ghost"
          size={24}
          disabled={state.decided}
          onClick={(event: MouseEvent) => decide("reject", event)}
        >
          {props.t("computer.action.deny")}
        </VxsButton>
        <Show when={model()?.kind === "app"}>
          <VxsButton
            kind="primary"
            size={24}
            data-arm=""
            data-computer-arming={!state.armed ? "true" : undefined}
            disabled={state.decided || !state.armed}
            onClick={(event: MouseEvent) => decide("once", event)}
          >
            {props.t("computer.action.allowOnce")}
          </VxsButton>
        </Show>
        <Review {...props} />
      </div>
    </div>
  )
}

/** This conversation waits for the computer: who has it, the way there, and Stop for this wait alone. */
function QueuedView(props: HandsCardProps & { card: QueuedCard; t: Translate }) {
  const desktop = useComputerState()?.desktop
  return (
    <article
      class="vxs-tasks-computer"
      data-computer-card="queued"
      data-tone="queued"
      aria-label={props.t("computer.tasks.title")}
    >
      <div class="vxs-tasks-computer-head">
        <VxsIcon name="hands" size={14} />
        <h3>{props.t("computer.tasks.title")}</h3>
      </div>
      <p class="vxs-tasks-computer-line">{props.t(props.card.status, { title: props.card.title ?? "" })}</p>
      <Show when={props.card.holder || desktop}>
        <div class="vxs-tasks-computer-actions">
          <Show when={props.card.holder}>
            {(holder) => (
              <VxsButton kind="secondary" size={24} onClick={() => props.onOpen(holder())}>
                {props.t("computer.action.openTask")}
              </VxsButton>
            )}
          </Show>
          <Show when={desktop}>
            {(computer) => (
              <VxsButton
                kind="accent"
                size={24}
                onClick={() =>
                  void computer()
                    .command("stop-session", { sessionID: props.rootID })
                    .catch(() => showToast({ variant: "error", title: props.t("common.requestFailed") }))
                }
              >
                {props.t("computer.action.stop")}
              </VxsButton>
            )}
          </Show>
        </div>
      </Show>
    </article>
  )
}
