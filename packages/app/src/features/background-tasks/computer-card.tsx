import { createMemo, createUniqueId, For, Match, Show, Switch } from "solid-js"
import { Hands } from "@vectordevai/schema/hands"
import type { Part, PermissionRequest } from "@vectordevai/sdk/v2"
import { useLanguage } from "@/context/language"
import { useComputerState } from "@/features/computer/use-computer-state"
import { showToast } from "@/utils/toast"
import { cardModel, type HolderCard, type QueuedCard } from "./computer-card-model"
import { createAppAsk, createHolder } from "./computer-holder"
import { formatDuration } from "./subagent-model"

type Holder = { sessionID: string; directory: string }

export type ComputerCardProps = {
  rootID: string
  /** The holder's current run, for the latest screenshot. */
  run?: () => Part[] | undefined
  /** Opens the live viewer; absent inside the viewer itself. */
  onWatch?: () => void
  /** Opens the conversation that holds the computer. */
  onOpen: (holder: Holder) => void
  /** Brings the holder's own ask into view: sensitive, handoff and check-in asks are answered there. */
  onReview: (holder: Holder) => void
}

/**
 * The pinned Hands card in the Tasks pane (1.5 K): what Hands is doing for this conversation, or that it waits for
 * another one, with Stop and Take over or Resume. Only an app ask is answered here, with Deny and Allow (once).
 */
export function ComputerCard(props: ComputerCardProps) {
  const computer = useComputerState()
  const card = createMemo(() => cardModel(computer?.state(), props.rootID))
  return (
    <Switch>
      <Match when={card()?.kind === "holder" && (card() as HolderCard)}>
        {(holder) => <HolderView {...props} card={holder()} />}
      </Match>
      <Match when={card()?.kind === "queued" && (card() as QueuedCard)}>
        {(queued) => <QueuedView {...props} card={queued()} />}
      </Match>
    </Switch>
  )
}

function HolderView(props: ComputerCardProps & { card: HolderCard }) {
  const titleID = createUniqueId()
  const { t, now, shot, appRequest, pause, stop, desktop, takeOver, resume, resumeReady } = createHolder(props)

  return (
    <article
      class="vector-bg-tasks-computer"
      data-computer-card="holder"
      data-phase={props.card.phase}
      aria-labelledby={titleID}
    >
      <div class="vector-bg-tasks-card-head">
        <h3 id={titleID} class="vector-bg-tasks-card-title">
          {t("computer.tasks.title")}
        </h3>
        <span class="vector-bg-tasks-computer-status" data-phase={props.card.phase}>
          {t(props.card.status)}
        </span>
      </div>
      <Show
        when={pause()}
        fallback={<Show when={props.card.step}>{(step) => <p class="vector-bg-tasks-computer-step">{step()}</p>}</Show>}
      >
        {(sentence) => (
          <>
            <p class="vector-bg-tasks-computer-step" data-computer-pause>
              {sentence().text}
            </p>
            <Show when={sentence().detail}>
              {(detail) => <p class="vector-bg-tasks-computer-detail">{detail()}</p>}
            </Show>
          </>
        )}
      </Show>
      <Show when={props.card.apps.length > 0}>
        <ul class="vector-bg-tasks-computer-apps" aria-label="Apps">
          <For each={props.card.apps}>
            {(app) => (
              <li>
                <Show when={app.icon}>{(icon) => <img src={icon()} alt="" width="14" height="14" />}</Show>
                <span>{app.name}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <p class="vector-bg-tasks-meta">
        <Show when={props.card.stop}>
          <time class="vector-bg-tasks-time">
            {t("computer.tasks.elapsed", { duration: formatDuration(now() - props.card.startedAt) })}
          </time>
        </Show>
        <span>
          {t(props.card.actions === 1 ? "computer.tasks.action" : "computer.tasks.actions", {
            count: props.card.actions,
          })}
        </span>
        <Show when={props.card.waiting > 0}>
          <span>{t("computer.tasks.waitingCount", { count: props.card.waiting })}</span>
        </Show>
      </p>
      <Show when={shot()}>
        {(latest) => (
          <Show
            when={latest().image}
            fallback={<p class="vector-bg-tasks-computer-removed">{t("computer.timeline.screenshotRemoved")}</p>}
          >
            {(image) => (
              <Show
                when={props.onWatch}
                fallback={
                  <img
                    class="vector-bg-tasks-computer-shot"
                    src={image().url}
                    alt=""
                    width="160"
                    height="100"
                    decoding="async"
                  />
                }
              >
                {(watch) => (
                  <button
                    type="button"
                    class="vector-bg-tasks-computer-thumb"
                    aria-label={t("computer.action.watch")}
                    onClick={() => watch()()}
                  >
                    <img src={image().url} alt="" width="160" height="100" decoding="async" />
                  </button>
                )}
              </Show>
            )}
          </Show>
        )}
      </Show>
      <Switch>
        <Match when={appRequest()}>
          {(request) => (
            <Show when={request().id} keyed>
              {(requestID) => <AppAsk request={request()} requestID={requestID} />}
            </Show>
          )}
        </Match>
        <Match when={props.card.ask?.kind === "pointer" && props.card.ask}>
          {(ask) => <p class="vector-bg-tasks-computer-step">{ask().title}</p>}
        </Match>
        <Match when={props.card.ask}>
          <button
            type="button"
            class="vector-bg-tasks-computer-link"
            data-computer-review
            onClick={() => props.onReview(props.card.holder)}
          >
            {t("computer.tasks.reviewAsk")}
          </button>
        </Match>
      </Switch>
      <div class="vector-bg-tasks-computer-actions">
        <Show when={props.onWatch}>
          {(watch) => (
            <button type="button" class="vector-bg-tasks-computer-button" onClick={() => watch()()}>
              {t("computer.action.watch")}
            </button>
          )}
        </Show>
        <Show when={desktop && props.card.takeOver}>
          <button
            type="button"
            class="vector-bg-tasks-computer-button"
            onClick={takeOver}
          >
            {t("computer.action.takeOver")}
          </button>
        </Show>
        <Show when={desktop && props.card.resume}>
          <button
            type="button"
            class="vector-bg-tasks-computer-button"
            disabled={!resumeReady()}
            onClick={resume}
          >
            {t("computer.action.resume")}
          </button>
        </Show>
        <Show when={props.card.checkInput && computerState?.checkInput}>
          {(check) => (
            <button type="button" class="vector-bg-tasks-computer-button" onClick={() => check()()}>
              {t("computer.action.checkInput")}
            </button>
          )}
        </Show>
        <Show when={props.card.stop}>
          <button type="button" class="vector-bg-tasks-computer-button" data-variant="stop" onClick={stop}>
            {t("computer.action.stop")}
          </button>
        </Show>
      </div>
    </article>
  )
}

function QueuedView(props: ComputerCardProps & { card: QueuedCard }) {
  const language = useLanguage()
  const desktop = useComputerState()?.desktop
  const titleID = createUniqueId()
  const t = (key: Parameters<typeof language.t>[0], params?: Record<string, string | number>) =>
    language.t(key, { name: Hands.NAME, ...params })
  return (
    <article class="vector-bg-tasks-computer" data-computer-card="queued" aria-labelledby={titleID}>
      <div class="vector-bg-tasks-card-head">
        <h3 id={titleID} class="vector-bg-tasks-card-title">
          {t("computer.tasks.title")}
        </h3>
      </div>
      <p class="vector-bg-tasks-computer-step">{t(props.card.status, { title: props.card.title ?? "" })}</p>
      <div class="vector-bg-tasks-computer-actions">
        <Show when={props.card.holder}>
          {(holder) => (
            <button type="button" class="vector-bg-tasks-computer-button" onClick={() => props.onOpen(holder())}>
              {t("computer.action.openTask")}
            </button>
          )}
        </Show>
        {/* Fails only this conversation's pending call; the holder keeps the computer (1.5 G). */}
        <Show when={desktop}>
          {(computer) => (
            <button
              type="button"
              class="vector-bg-tasks-computer-button"
              data-variant="stop"
              onClick={() =>
                void computer()
                  .command("stop-session", { sessionID: props.rootID })
                  .catch(() => showToast({ variant: "error", title: language.t("common.requestFailed") }))
              }
            >
              {t("computer.action.stop")}
            </button>
          )}
        </Show>
      </div>
    </article>
  )
}

/** Deny and Allow (once) for the app ask the holder is waiting on; the rules are createAppAsk's. */
function AppAsk(props: { request: PermissionRequest; requestID: string }) {
  const language = useLanguage()
  const { model, state, decide } = createAppAsk(props)
  return (
    <div class="vector-bg-tasks-computer-ask" data-computer-ask={props.requestID}>
      <p class="vector-bg-tasks-computer-step">{model()?.title ?? language.t("computer.name", { name: Hands.NAME })}</p>
      <Show when={model()?.body}>{(body) => <p class="vector-bg-tasks-computer-detail">{body()}</p>}</Show>
      <For each={model()?.warnings ?? []}>
        {(warning) => (
          <p class="vector-bg-tasks-computer-detail" data-variant="warning">
            {warning}
          </p>
        )}
      </For>
      <div class="vector-bg-tasks-computer-actions">
        <button
          type="button"
          class="vector-bg-tasks-computer-button"
          disabled={state.decided}
          onClick={(event) => decide("reject", event)}
        >
          {language.t("computer.action.deny")}
        </button>
        <Show when={model()?.kind === "app"}>
          <button
            type="button"
            class="vector-bg-tasks-computer-button"
            data-variant="primary"
            data-computer-arming={!state.armed ? "true" : undefined}
            disabled={state.decided || !state.armed}
            onClick={(event) => decide("once", event)}
          >
            {language.t("computer.action.allow")}
          </button>
        </Show>
      </div>
    </div>
  )
}
