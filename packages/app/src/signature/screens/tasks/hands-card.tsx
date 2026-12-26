import { For, mergeProps, Show } from "solid-js"
import { Hands } from "@vectordevai/schema/hands"
import type { Part, PermissionRequest } from "@vectordevai/sdk/v2"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { useLanguage } from "@/context/language"
import { safeLabel } from "@/context/permission-policy"
import { useComputerState } from "@/features/computer/use-computer-state"
import type { HolderCard, QueuedCard } from "@/features/background-tasks/computer-card-model"
import { createAppAsk, createHolder } from "@/features/background-tasks/computer-holder"
import { showToast } from "@/utils/toast"
import { StatusGlyph } from "./glyphs"
import { duration, type HandsPress, type handsCard } from "./model"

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
  /** Stop, or Deny, was pressed here; nothing when that press no longer says how the run ends. */
  onPress: (press: HandsPress | undefined) => void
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

/** What stays of the card once the person's Stop, or Deny, has ended the run. */
export function HandsStopped(props: { press: HandsPress; onOpen: (holder: Holder) => void }) {
  const language = useLanguage()
  const t: Translate = (key, params) => language.t(key, { name: Hands.NAME, ...params })
  const line = () => {
    const card = props.press.card
    if (props.press.app !== undefined) return t("vxs.tasks.hands.denied", { app: props.press.app })
    return [
      t("vxs.tasks.hands.stopped"),
      duration(props.press.at - card.startedAt),
      t(card.actions === 1 ? "computer.tasks.action" : "computer.tasks.actions", { count: card.actions }),
    ].join(" · ")
  }
  return (
    <article
      class="vxs-tasks-computer"
      data-computer-card="stopped"
      data-tone="stopped"
      aria-label={`${t("computer.tasks.title")}, ${t("computer.status.stopped")}`}
    >
      <div class="vxs-tasks-computer-head">
        <VxsIcon name="hands" size={14} />
        <h3>{t("computer.tasks.title")}</h3>
        <span class="vxs-tasks-computer-status" role="status">
          <StatusGlyph status="stopped" />
          {t("computer.status.stopped")}
        </span>
      </div>
      <Show when={props.press.from}>
        {(title) => <From title={title()} onOpen={() => props.onOpen(props.press.card.holder)} />}
      </Show>
      <p class="vxs-tasks-computer-line" data-quiet="">
        {line()}
      </p>
    </article>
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
  const run = createHolder(mergeProps(props, { anyFolder: true }))
  const press = (app?: string) => props.onPress({ card: props.card, from: props.view.from, at: Date.now(), app })
  const holder = {
    ...run,
    stop: () => {
      press()
      run.stop()
    },
  }
  // The desktop keeps the app it is using now last in `apps`.
  const app = () => props.card.apps.at(-1)
  const apps = () => (
    <ul class="vxs-tasks-apps">
      <For each={props.card.apps}>
        {(item) => (
          <li class="vxs-tasks-app">
            <Show when={item.icon} fallback={<VxsIcon name="window" size={12} />}>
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
      ...(props.card.stop ? [duration(holder.now() - props.card.startedAt)] : []),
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
        when={holder.pause()}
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
            when={holder.appRequest()?.id}
            keyed
            fallback={
              <>
                <p class="vxs-tasks-computer-line">{props.card.ask?.title}</p>
                {/* The pointer ask is answered only by the banner's own Hand over and Not now. */}
                <div class="vxs-tasks-computer-actions">
                  <Show when={props.card.ask?.kind !== "pointer"}>
                    <Review {...props} />
                  </Show>
                  <Controls {...props} holder={holder} />
                </div>
              </>
            }
          >
            {(id) => (
              <AppAsk
                {...props}
                request={holder.appRequest()!}
                requestID={id}
                directory={props.card.ask!.directory}
                stop={holder.stop}
                deny={press}
              />
            )}
          </Show>
        }
      >
        <div class="vxs-tasks-computer-media">
          <Show when={holder.shot()}>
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
            <Controls {...props} holder={holder} watch={props.card.phase !== "paused"} />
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
  holder: ReturnType<typeof createHolder>
  onWatch: () => void
  watch?: boolean
}) {
  return (
    <>
      <Show when={props.watch}>
        <VxsButton kind="ghost" size={24} onClick={() => props.onWatch()}>
          {props.t("computer.action.watch")}
        </VxsButton>
      </Show>
      <Show when={props.holder.desktop && props.card.takeOver}>
        <VxsButton kind="secondary" size={24} onClick={() => props.holder.takeOver()}>
          {props.t("computer.action.takeOver")}
        </VxsButton>
      </Show>
      <Show when={props.holder.desktop && props.card.resume}>
        <VxsButton
          kind="primary"
          size={24}
          disabled={!props.holder.resumeReady()}
          onClick={() => props.holder.resume()}
        >
          {props.t("computer.action.resume")}
        </VxsButton>
      </Show>
      <Show when={props.holder.checkInput()}>
        {(check) => (
          <VxsButton kind="primary" size={24} onClick={() => check()()}>
            {props.t("computer.action.checkInput")}
          </VxsButton>
        )}
      </Show>
      <Show when={props.card.stop}>
        <VxsButton kind="accent" size={24} onClick={() => props.holder.stop()}>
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

/** Deny and Allow once for the app ask the holder waits on. The rules are today's (createAppAsk). */
function AppAsk(
  props: HandsCardProps & {
    card: HolderCard
    t: Translate
    request: PermissionRequest
    requestID: string
    directory: string
    stop: () => void
    deny: (app: string) => void
  },
) {
  const { model, state, decide } = createAppAsk(props)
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
              <Show when={model()?.icon} fallback={<VxsIcon name="window" size={12} />}>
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
          onClick={(event: MouseEvent) => {
            if (target()) props.deny(target())
            decide("reject", event)
          }}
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
            onClick={(event: MouseEvent) => {
              // An answer that did not get through can be given again, the other way.
              props.onPress(undefined)
              decide("once", event)
            }}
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
