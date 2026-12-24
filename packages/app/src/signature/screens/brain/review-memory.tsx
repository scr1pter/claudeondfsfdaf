// What Vectorscope learned from the user's reviews of this repository. Vectorscope owns it: the exact change is asked
// from the engine, shown, and sent only after the user confirms it. Its other actions are on Vectorscope's own page.
import { ReviewMemoryControl } from "@vectordevai/schema/review-memory"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useGlobal } from "@/context/global"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import {
  emptyReviewMemory,
  reviewMemoryController,
  type ReviewMemorySelection,
} from "@/features/vectorscope/review-memory"
import {
  reviewMemoryConnection,
  type ReviewMemoryConnectionSource,
} from "@/features/vectorscope/review-memory-connected-panel"
import { SettingsSwitch } from "../../settings/parts"
import { useBrain } from "./brain"
import { typographic } from "./format"
import { Action, Head, Unseen } from "./parts"

export function ReviewMemory() {
  const brain = useBrain()
  const t = brain.t
  const sdk = useServerSDK()
  const sync = useServerSync()
  const global = useGlobal()
  const [selection, setSelection] = createSignal<ReviewMemorySelection>()
  const [message, setMessage] = createSignal("")
  // The same proof of ownership Vectorscope's own panel asks for, from the same engine binding.
  const source = createMemo<ReviewMemoryConnectionSource>(() => {
    const current = sdk()
    const key = ServerConnection.key(current.server)
    return {
      identity: current,
      connection: global.servers.list().find((server) => ServerConnection.key(server) === key)?.http,
      sdkConnection: current.server.http,
      client: current.client,
      server: current.scope,
      directory: brain.directory() ?? "",
      enabled: sync().globalConfig()?.experimental?.vectorscope === true,
      capability: sync().capabilities().vectorscopeReviewMemoryControls === true,
      healthy: global.servers.health[key]?.healthy === true,
      listen: (listener) => current.event.listen((event) => listener(event.details.type)),
    }
  })
  const connection = reviewMemoryConnection({
    source,
    changed: (next, words) => {
      setSelection(next)
      setMessage(words)
    },
  })
  createEffect(() => void connection.update(source()))
  onCleanup(connection.dispose)

  return (
    <div data-brain="part">
      <Head title="vxs.brain.section.review" text={t("vxs.brain.review.text")} />
      <Show
        when={selection()}
        fallback={
          <>
            <div data-brain="use">
              <div>
                {t("vxs.brain.review.use")}
                <p role="status">{typographic(message())}</p>
              </div>
              <SettingsSwitch
                aria-label={t("vxs.brain.review.use")}
                checked={false}
                disabled
                onChange={() => undefined}
              />
            </div>
          </>
        }
      >
        {(verified) => <Verified selection={verified()} listen={connection.events.listen} />}
      </Show>
    </div>
  )
}

function Verified(props: { selection: ReviewMemorySelection; listen: (retired: () => void) => () => void }) {
  const t = useBrain().t
  const [state, setState] = createStore({ value: emptyReviewMemory() })
  const controller = reviewMemoryController({
    selection: props.selection,
    changed: (value) => setState("value", reconcile(value)),
  })
  const started = { read: false }
  createEffect(() => {
    const changed = controller.update(props.selection)
    if (started.read && !changed) return
    started.read = true
    if (controller.canRead()) void controller.refresh(0)
  })
  createEffect(() => onCleanup(props.listen(() => controller.retire())))
  onCleanup(() => controller.dispose())
  const [asked, setAsked] = createSignal(false)
  const enabled = () => state.value.read?.state.enabled ?? false
  // Not every engine brings the entries into reviews yet; the words never promise what this one does not do.
  const used = () => props.selection.reviewContext === true
  const entries = () => state.value.read?.state.entries ?? []
  const preview = () => (state.value.preview?.operation === "configure" ? state.value.preview : undefined)

  return (
    <>
      <div data-brain="use">
        <div>
          {t("vxs.brain.review.use")}
          <Show when={state.value.message}>
            <p role="status">{typographic(state.value.message)}</p>
          </Show>
          <Show when={!used()}>
            <p>{t("vxs.brain.review.notYet")}</p>
          </Show>
        </div>
        <SettingsSwitch
          aria-label={t("vxs.brain.review.use")}
          checked={enabled()}
          disabled={!!state.value.busy || !!preview() || (!asked() && !state.value.read)}
          onChange={(next) => {
            setAsked(true)
            void controller.prepare({ action: "configure", enabled: next })
          }}
        />
      </div>
      <Show when={preview()}>
        {(change) => (
          <div data-brain="confirm" data-lined="" role="group" aria-label={t("vxs.brain.review.use")}>
            <p>
              {t(
                !change().payload.enabled
                  ? "vxs.brain.review.off"
                  : used()
                    ? "vxs.brain.review.on"
                    : "vxs.brain.review.on.notYet",
              )}
            </p>
            <div data-brain="buttons">
              <Action
                kind="primary"
                ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
                onClick={() => {
                  controller.approve(true)
                  void controller.confirm()
                }}
              >
                {t(change().payload.enabled ? "vxs.brain.review.on.confirm" : "vxs.brain.review.off.confirm")}
              </Action>
              <Action kind="ghost" onClick={() => void controller.discard()}>
                {t("vxs.brain.cancel")}
              </Action>
            </div>
          </div>
        )}
      </Show>
      <Show when={state.value.retry}>
        <div data-brain="buttons">
          <Action
            onClick={() => {
              controller.approveRetry(true)
              void controller.retry()
            }}
          >
            {t("vxs.brain.retry")}
          </Action>
          <Action kind="ghost" onClick={() => void controller.refresh()}>
            {t("vxs.brain.review.read")}
          </Action>
        </div>
      </Show>
      <Show when={state.value.status === "unavailable"}>
        <div data-brain="buttons">
          <Action onClick={() => void controller.refresh(0)}>{t("vxs.brain.retry")}</Action>
        </div>
      </Show>
      <ul data-brain="reviewed" aria-label={t("vxs.brain.section.review")}>
        <For each={entries()}>
          {(entry) => (
            <li title={entry.reason}>
              <span data-part="kind">{t(KIND[entry.kind])}</span>
              <span data-part="words">
                {entry.text}
                <Show when={entry.reason}>{(reason) => <Unseen>{reason()}</Unseen>}</Show>
              </span>
              <Show when={entry.visibility === "private"}>
                <span data-part="kind">{t("vxs.brain.review.private")}</span>
              </Show>
              <Show when={entry.status === "proposed"}>
                <span data-part="kind">{t("vxs.brain.review.waits")}</span>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={state.value.offset > 0 || entries().length >= ReviewMemoryControl.LIMIT.page}>
        <div data-brain="buttons">
          <Action
            kind="ghost"
            disabled={!!state.value.busy || state.value.offset === 0}
            onClick={() => void controller.refresh(Math.max(0, state.value.offset - ReviewMemoryControl.LIMIT.page))}
          >
            {t("vxs.brain.document.previous")}
          </Action>
          <Action
            kind="ghost"
            disabled={
              !!state.value.busy ||
              entries().length < ReviewMemoryControl.LIMIT.page ||
              state.value.offset + ReviewMemoryControl.LIMIT.page > ReviewMemoryControl.LIMIT.records
            }
            onClick={() => void controller.refresh(state.value.offset + ReviewMemoryControl.LIMIT.page)}
          >
            {t("vxs.brain.document.next")}
          </Action>
        </div>
      </Show>
    </>
  )
}

const KIND = {
  preference: "vxs.brain.review.kind.preference",
  check: "vxs.brain.review.kind.check",
  outcome: "vxs.brain.review.kind.outcome",
} as const
