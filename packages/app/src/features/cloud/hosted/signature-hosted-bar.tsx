// The cloud computer's bar above the message box in the Signature shell (U49.4; Codium board, view=watch and
// view=control). It draws; the status, the requests and the two-step Stop are hosted-composer.tsx's. The run this chat
// started opens beside the chat; any other run (another computer's, an older one), a window too narrow for the side
// panel and an app without the pane use the live view's own window, as today. Its look is in
// signature/screens/cloud-computer/cloud.css.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createEffect, createSignal, For, on, onCleanup, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { useSessionLayout } from "@/pages/session/session-layout"
import { SignatureWorkLine } from "@/signature/composer/docks"
import { openDoor } from "@/signature/frame/doors"
import { useFrameContext } from "@/signature/frame/frame-context"
import { useSidePanelState } from "@/signature/header/panels-button"
import { panelCommand } from "@/signature/registry/panels"
import { CloudGlyph } from "@/signature/screens/cloud-computer/glyph"
import { oneClick } from "@/utils/one-press"
import {
  DialogHostedJobs,
  hideKeptOffer,
  keptOffer,
  useHostedActions,
  type HostedActions,
  type HostedComputer,
} from "./hosted-composer"
import {
  DOWNLOAD_CONFIRM,
  handoffLine,
  KEPT_TITLE,
  keptLabels,
  keptLine,
  keptNote,
  sessionControls,
  sessionLine,
  stateLabel,
  takeoverLine,
  type HostedSession,
} from "./hosted-model"
import { CLOUD_PANE, runAge, settled } from "./hosted-pane-model"

/** The shared copy is typed with straight apostrophes; the boards draw curly ones. */
export const typeset = (text: string) => text.replaceAll("'", "’")

/** Pressed, a button keeps the focus while its request runs, so it is not `disabled` (that drops the focus). */
export const waits = (busy: boolean) => (busy ? { "aria-disabled": true, "data-disabled": "" } : {})

/** A key held down presses once: the button under it may already mean something else (Stop, then Stop now). */
export const onePress = (event: KeyboardEvent) => {
  if (event.repeat) event.preventDefault()
}

const [tick, setTick] = createSignal(0)
let watching = 0
let clock: ReturnType<typeof setInterval> | undefined

/**
 * The time now, for "4m" and the minutes of control left: exact whenever what is drawn with it changes, and read again
 * every half minute. One clock, so the bar and the pane never say different minutes.
 */
export function useNow() {
  if (watching++ === 0) clock = setInterval(() => setTick((count) => count + 1), 30_000)
  onCleanup(() => {
    if (--watching === 0) clearInterval(clock)
  })
  return () => {
    tick()
    return Date.now()
  }
}

/** A pressed button that is gone leaves the keyboard nowhere: `place` takes it, unless the person moved it already. */
export function keepKeyboard(place: HTMLElement | null | undefined) {
  if (document.activeElement === document.body) place?.focus({ preventScroll: true })
}
const messageBox = () => document.querySelector<HTMLElement>('[data-component="prompt-input"]')

/**
 * Says what came of an action in a toast. Taking over and giving back need none: the bar and the pane change with them.
 * The bar keeps its refusals beside the buttons, so it leaves them out here.
 */
export function useHostedToasts(actions: HostedActions, refusals: boolean) {
  createEffect(
    on(actions.news, (notice) => {
      if (!notice || (notice.error && !refusals)) return
      if (!notice.error && (notice.about === "takeover" || notice.about === "release")) return
      showVxsToast({
        title: typeset(notice.text),
        ...(notice.detail ? { description: notice.detail } : {}),
        icon: <CloudGlyph />,
      })
    }),
  )
}

export function SignatureHostedBar(props: { computer: HostedComputer }) {
  const dialog = useDialog()
  const language = useLanguage()
  const frame = useFrameContext()
  const layout = useSessionLayout()
  const panel = useSidePanelState()
  const sync = useSync()
  const now = useNow()
  // The pane shows this chat's newest run, so only that one opens beside the chat.
  const paned = (session: HostedSession) => session.id === props.computer.run() && frame.has(panelCommand(CLOUD_PANE))
  const beside = (session: HostedSession) => paned(session) && frame.openPanel(CLOUD_PANE)
  const actions = useHostedActions(props.computer, beside)
  useHostedToasts(actions, false)
  const kept = () => keptOffer(props.computer)
  // Signed out, or Vector Local on: the pane says so, and nothing here could act on a run.
  const live = () => (settled(props.computer.failure()) ? [] : props.computer.live())
  // While the chat works, its own line stands here (session-composer-region.tsx).
  const working = () => {
    const session = props.computer.running()
    if (session?.state !== "running") return undefined
    return sync().data.session_working(props.computer.sessionID() ?? "") ? undefined : session
  }
  const refusal = (key: string) => {
    const notice = actions.notice(key)
    return notice?.error ? typeset(notice.text) : undefined
  }

  const Run = (run: { session: HostedSession }) => {
    const can = () => sessionControls(run.session)
    const control = () => run.session.state === "takeover"
    // Under zero data retention the screen can only be watched, whoever has the computer.
    const held = () => actions.held(run.session.id)
    const typing = () => control() && !held()
    const armed = () => actions.confirming() === run.session.id
    const shown = () => panel().open && panel().active === CLOUD_PANE && run.session.id === props.computer.run()
    const tip = () => {
      if (shown()) return language.t("vxs.cloud.hide.tip")
      if (typing()) return language.t(paned(run.session) ? "vxs.cloud.control.tip" : "vxs.cloud.control.window")
      return language.t(paned(run.session) ? "vxs.cloud.watch.tip" : "vxs.cloud.watch.window")
    }
    const busy = () => actions.busy(run.session.id)
    return (
      <Bar control={control()} needs={!!run.session.handoff}>
        <span data-slot="text">
          <span data-slot="title">{typeset(handoffLine(run.session.handoff) ?? sessionLine(run.session))}</span>
          <span data-slot="meta">
            {run.session.title ?? `${language.t("vxs.cloud.title")} ${run.session.computer}`} ·{" "}
            {stateLabel(run.session)}
          </span>
          <Show when={control()}>
            <span data-slot="line">{held() ?? language.t("vxs.cloud.inControl")}</span>
          </Show>
          {/* Not read out: it changes every minute. */}
          <Show when={takeoverLine(run.session, now())}>
            {(line) => (
              <span data-slot="line" aria-live="off">
                {line()}
              </span>
            )}
          </Show>
          <Show when={refusal(run.session.id)}>{(line) => <span data-slot="error">{line()}</span>}</Show>
        </span>
        <span data-slot="actions">
          <Show when={can().watch || can().control}>
            <VxsButton
              size={24}
              kind={shown() ? "tint" : "ghost"}
              data-slot="watch"
              aria-pressed={paned(run.session) ? shown() : undefined}
              title={tip()}
              onKeyDown={onePress}
              onClick={oneClick(() => {
                if (shown()) return layout.view().reviewPanel.close()
                if (!beside(run.session)) void actions.watch(run.session, control() ? "control" : "view")
              })}
              {...waits(busy())}
            >
              {language.t(typing() ? "vxs.cloud.control" : "vxs.cloud.watch")}
            </VxsButton>
          </Show>
          <Show when={can().takeover || can().release}>
            <VxsButton
              size={24}
              kind="primary"
              title={control() ? language.t("vxs.cloud.release.tip") : (held() ?? language.t("vxs.cloud.takeover.tip"))}
              onClick={oneClick(() => void (control() ? actions.release(run.session) : actions.takeover(run.session)))}
              onKeyDown={onePress}
              {...waits(busy())}
            >
              {language.t(control() ? "vxs.cloud.release" : "vxs.cloud.takeover")}
            </VxsButton>
          </Show>
          <Show when={can().files}>
            <VxsButton
              size={24}
              kind="ghost"
              title={language.t("vxs.cloud.files.tip")}
              onKeyDown={onePress}
              onClick={() => void actions.files(run.session.id)}
              {...waits(busy())}
            >
              {language.t("vxs.cloud.files")}
            </VxsButton>
          </Show>
          <Show when={can().stop}>
            <VxsButton
              size={24}
              kind={armed() ? "danger" : "ghost"}
              title={language.t(armed() ? "vxs.cloud.stopNow.tip" : "vxs.cloud.stop.tip")}
              onClick={(event: MouseEvent) => {
                if (!armed()) return actions.setConfirming(run.session.id)
                // The second click of a double click is no answer: nobody has read the question yet.
                if (event.detail > 1) return
                void actions.stop(run.session).then(() => keepKeyboard(messageBox()))
              }}
              onKeyDown={onePress}
              {...waits(actions.stopping(run.session.id))}
            >
              {language.t(armed() ? "vxs.cloud.stopNow" : "vxs.cloud.stop")}
            </VxsButton>
          </Show>
        </span>
      </Bar>
    )
  }

  return (
    <Show when={live().length > 0 || kept()}>
      <Show when={working()}>
        {(session) => (
          <SignatureWorkLine>
            {/* Not read out: the bar under it says the same, and this changes every minute. */}
            <span role="status" aria-live="off">
              {language.t("vxs.cloud.work", { age: runAge(session(), now()) })}
            </span>
          </SignatureWorkLine>
        )}
      </Show>
      <div data-vxs-cloud="bars">
        {/* By id: every status read makes new sessions, and a row drawn again would drop the keyboard's place. */}
        <For each={live().map((session) => session.id)}>
          {(id) => (
            <Show when={live().find((session) => session.id === id)}>{(session) => <Run session={session()} />}</Show>
          )}
        </For>
        <Show when={kept()}>
          {(view) => {
            const many = () => view().computers.length > 1
            const offered = () => view().computers.filter((item) => !item.busy)
            const confirming = () => offered().some((item) => actions.confirming() === `start-${item.computer}`)
            const busy = () => actions.busy("kept")
            return (
              <Bar quiet>
                <span data-slot="text">
                  <span data-slot="title">{typeset(KEPT_TITLE)}</span>
                  <span data-slot="line">{keptLine(view())}</span>
                  <Show when={keptNote(view())}>{(line) => <span data-slot="line">{line()}</span>}</Show>
                  <For each={offered()}>
                    {(item) => (
                      <Show when={item.ended}>
                        {(line) => (
                          <span data-slot="line">
                            {typeset(
                              many()
                                ? language.t("vxs.cloud.kept.computer", { n: item.computer, line: line() })
                                : line(),
                            )}
                          </span>
                        )}
                      </Show>
                    )}
                  </For>
                  <Show when={confirming()}>
                    <span data-slot="line">{DOWNLOAD_CONFIRM}</span>
                  </Show>
                  <Show when={refusal("kept")}>{(line) => <span data-slot="error">{line()}</span>}</Show>
                </span>
                <span data-slot="actions">
                  <For each={offered()}>
                    {(item) => {
                      const labels = () => keptLabels(item, many())
                      const starting = () => actions.confirming() === `start-${item.computer}`
                      return (
                        <>
                          <Show when={item.ready}>
                            {(id) => (
                              <VxsButton
                                size={24}
                                kind="ghost"
                                disabled={busy()}
                                onClick={() => void actions.files(id(), "kept")}
                              >
                                {typeset(labels().open)}
                              </VxsButton>
                            )}
                          </Show>
                          <Show when={item.start}>
                            {/* One button, so the keyboard stays on it. */}
                            <VxsButton
                              size={24}
                              kind={starting() ? "primary" : "ghost"}
                              disabled={busy()}
                              onKeyDown={onePress}
                              onClick={(event: MouseEvent) => {
                                if (!starting()) return actions.setConfirming(`start-${item.computer}`)
                                if (event.detail > 1) return
                                void actions.startDownload(item.computer).then(() => keepKeyboard(messageBox()))
                              }}
                            >
                              {starting() ? language.t("vxs.cloud.kept.start") : typeset(labels().start)}
                            </VxsButton>
                          </Show>
                        </>
                      )
                    }}
                  </For>
                  <VxsButton
                    size={24}
                    kind="ghost"
                    onKeyDown={onePress}
                    onClick={(event: MouseEvent) => {
                      if (confirming()) return actions.setConfirming(undefined)
                      if (event.detail > 1) return
                      hideKeptOffer(view().until)
                      keepKeyboard(messageBox())
                    }}
                  >
                    {language.t(confirming() ? "vxs.cloud.kept.cancel" : "vxs.cloud.kept.later")}
                  </VxsButton>
                </span>
              </Bar>
            )
          }}
        </Show>
        <Show when={props.computer.overnight()}>
          <button
            type="button"
            data-slot="jobs"
            title={language.t("vxs.cloud.jobs.tip")}
            onKeyDown={onePress}
            onClick={() =>
              openDoor("cloud-jobs", { computer: props.computer }, () =>
                dialog.show(() => <DialogHostedJobs computer={props.computer} />),
              )
            }
          >
            {language.t("vxs.cloud.jobs")}
          </button>
        </Show>
      </div>
    </Show>
  )
}

function Bar(props: { control?: boolean; needs?: boolean; quiet?: boolean; children: JSX.Element }) {
  const language = useLanguage()
  return (
    <section
      role="status"
      aria-label={language.t("vxs.cloud.title")}
      data-vxs-cloud="bar"
      data-control={props.control ? "" : undefined}
      data-needs={props.needs ? "" : undefined}
      data-quiet={props.quiet ? "" : undefined}
    >
      {props.children}
    </section>
  )
}
