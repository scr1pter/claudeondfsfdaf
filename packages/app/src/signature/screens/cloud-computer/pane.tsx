// The Cloud computer pane (U49.3; Codium board, view=watch and view=control): a toolbar, a bar that says who has the
// computer, and its screen. The screen is a native view the main process draws over the frame here (native-frame.ts);
// this page never holds its link, its address or a picture of it, and draws a sentence while there is none.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createMemo, createResource, createSignal, onCleanup, onMount, Show, Suspense } from "solid-js"
import { formatKeybind } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform, type HostedPanePlatform } from "@/context/platform"
import { useHostedActions, useHostedComputer } from "@/features/cloud/hosted/hosted-composer"
import {
  decodeHostedStatus,
  handoffLine,
  sessionControls,
  sessionLine,
  SIZE_LABELS,
  stateLabel,
  takeoverLine,
  type HostedSession,
} from "@/features/cloud/hosted/hosted-model"
import { hoursUsedLine, paneContent, runAge, settled } from "@/features/cloud/hosted/hosted-pane-model"
import {
  keepKeyboard,
  onePress,
  typeset,
  useHostedToasts,
  useNow,
  waits,
} from "@/features/cloud/hosted/signature-hosted-bar"
import { useSessionLayout } from "@/pages/session/session-layout"
import { openSignatureOverlays } from "@/signature/frame/overlays"
import { LiveOrbit } from "@/signature/header/live-popover"
import { PANELS_TOGGLE_KEYBIND } from "@/signature/header/panels-button"
import { oneClick } from "@/utils/one-press"
import { CloudGlyph } from "./glyph"
import { fitFrame, useNativeFrame } from "./native-frame"
import { useRunView } from "./run-view"

export function CloudComputerPane() {
  const platform = usePlatform()
  // An app without the pane has no way here but a tab kept from another one.
  // The pane reads the plan for itself. Without a boundary here that read empties the whole page for a moment, and the
  // button that opened the pane loses the keyboard.
  return (
    <Suspense>
      <Show when={platform.hosted?.pane}>{(pane) => <Pane pane={pane()} />}</Show>
    </Suspense>
  )
}

function Pane(props: { pane: HostedPanePlatform }) {
  const platform = usePlatform()
  const language = useLanguage()
  const dialog = useDialog()
  const layout = useSessionLayout()
  const now = useNow()
  const computer = useHostedComputer(() => layout.params.id)
  const runs = () => [computer.run()].filter((run) => run !== undefined)
  const actions = useHostedActions(computer, () => true, runs)
  const held = () => actions.held(computer.run() ?? "")
  const asking = () => actions.asking(computer.run() ?? "")
  useHostedToasts(actions, true)

  // Without a plan that shows the cloud computer nothing reads its status, so the pane asks once why: signed out,
  // Vector Local, or no reason but the plan.
  const [asked, { refetch }] = createResource(
    () => computer.settled() && !computer.shown(),
    () => computer.request({ kind: "status" }),
  )
  const answer = () => (computer.shown() ? undefined : asked.latest)
  const status = () => {
    const own = answer()
    return computer.status() ?? (own?.ok ? decodeHostedStatus(own.body) : undefined)
  }
  const unread = () => {
    const own = answer()
    return own && !own.ok ? own : computer.failure()
  }
  const found = () => status()?.sessions.find((item) => item.id === computer.run())
  // The service drops an ended run in time. What this window last saw of it stays, as ended.
  const known = createMemo<HostedSession | undefined>((seen) => {
    const item = found()
    if (item || !seen || seen.id !== computer.run()) return item
    if (!status() || seen.state === "ended") return seen
    return { ...seen, state: "ended", reason: undefined, endedAt: Date.now() }
  })
  // Signed out, or Vector Local on: the view closes and nothing here acts on the run.
  const barred = () => settled(unread())
  const session = () => (barred() ? undefined : known())
  const gone = () => !barred() && !session() && (!computer.run() || !!status())

  const can = () => {
    const item = session()
    return item ? sessionControls(item) : undefined
  }
  const control = () => session()?.state === "takeover"

  const [area, setArea] = createSignal({ width: 0, height: 0 })
  let space: HTMLDivElement | undefined
  let frame: HTMLDivElement | undefined
  let root: HTMLDivElement | undefined
  let screen: HTMLDivElement | undefined
  onMount(() => {
    const read = () => {
      if (!space) return
      const style = getComputedStyle(space)
      const across = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
      const down = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
      setArea({ width: space.clientWidth - across, height: space.clientHeight - down - UNDER_PX })
    }
    const observer = new ResizeObserver(read)
    observer.observe(space!)
    read()
    onCleanup(() => observer.disconnect())
  })
  const size = createMemo(() => fitFrame(area().width, area().height))

  // A view that can type is asked for only when zero data retention allows it, and gives way to watching when it no
  // longer does.
  const mode = createMemo(() => {
    // A pane that comes back has not read the run yet, which says nothing about it.
    if (!session() && !gone() && !barred()) return "asking" as const
    if (!can()?.control) return can()?.watch ? ("view" as const) : undefined
    if (asking()) return "asking" as const
    return held() ? ("view" as const) : ("control" as const)
  })
  const runView = useRunView({
    pane: props.pane,
    run: computer.run,
    mode,
    bounds: () => native.bounds(),
    closed: computer.refresh,
  })
  const content = createMemo(() =>
    paneContent({
      session: session(),
      gone: gone(),
      phase: runView.view()?.phase,
      unread: unread(),
      refused: runView.view()?.refused,
      tries: runView.view()?.tries ?? 0,
    }),
  )
  const message = () => {
    const view = content()
    return view.kind === "message" ? view : undefined
  }
  const native = useNativeFrame({
    frame: () => frame,
    id: computer.run,
    // A view that can type, kept from before the pane was hidden, waits until control is known to be allowed still.
    wanted: () =>
      content().kind === "screen" && !(control() && asking()) && !dialog.active && openSignatureOverlays().length === 0,
    place: props.pane.place,
  })

  // The side panel's shortcut, pressed on the screen: the keyboard is the app's again, at Give back.
  onCleanup(
    props.pane.onChange((state) => {
      if (state.returned && state.id === computer.run())
        root?.querySelector<HTMLElement>('[data-slot="hand"]')?.focus({ preventScroll: true })
    }),
  )

  const screenLabel = () => {
    if (session()?.state === "ended" || gone()) return "vxs.cloud.screen.stopped"
    if (message()) return "vxs.cloud.screen.waiting"
    return control() ? "vxs.cloud.screen.control" : "vxs.cloud.screen.working"
  }
  // A person without a mouse goes to the screen like to any control, and Enter hands it the keyboard.
  const typing = () => control() && !held() && !message()
  const retry = async () => {
    const read = Promise.all([computer.refresh(), answer() ? refetch() : undefined])
    runView.retry()
    keepKeyboard(screen)
    await read
    keepKeyboard(screen)
  }

  return (
    <div ref={root} data-vxs-cloud="pane">
      <div data-slot="toolbar">
        <span aria-hidden="true" data-slot="glyph">
          <CloudGlyph />
        </span>
        <span data-slot="name">{language.t("vxs.cloud.title")}</span>
        <Show when={session()}>
          {(run) => (
            <>
              <span data-slot="status">
                {stateLabel(run())} · {runAge(run(), now())}
              </span>
              <span data-slot="size" title={language.t("vxs.cloud.size.tip")}>
                {SIZE_LABELS[run().size]}
              </span>
              <span data-slot="fill" />
              <Show when={can()?.files}>
                <VxsButton
                  size={24}
                  kind="ghost"
                  title={language.t("vxs.cloud.files.tip")}
                  onKeyDown={onePress}
                  onClick={() => void actions.files(run().id)}
                  {...waits(actions.busy(run().id))}
                >
                  {language.t("vxs.cloud.files")}
                </VxsButton>
              </Show>
            </>
          )}
        </Show>
      </div>
      <Show when={can()?.stop ? session() : undefined}>
        {(run) => {
          const detail = () => (control() ? (held() ?? language.t("vxs.cloud.waits")) : run().title)
          return (
            <div role="status" data-slot="bar" data-control={control() ? "" : undefined}>
              <span aria-hidden="true" data-slot="mark">
                <Show when={control()} fallback={<LiveOrbit size={12} spin />}>
                  <svg width="12" height="12" viewBox="0 0 12 12">
                    <path
                      d="M4.25 3v6M7.75 3v6"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                    />
                  </svg>
                </Show>
              </span>
              <span data-slot="line" title={handoffLine(run().handoff)}>
                <Show
                  when={handoffLine(run().handoff)}
                  fallback={
                    <>
                      {sessionLine(run())}
                      <Show when={detail()}>
                        {(text) => (
                          <>
                            {" · "}
                            <span data-slot="step">{text()}</span>
                          </>
                        )}
                      </Show>
                    </>
                  }
                >
                  {(line) => <span data-slot="step">{line()}</span>}
                </Show>
              </span>
              {/* One button, so the keyboard stays on it when control changes hands. */}
              <Show when={can()?.takeover || can()?.release}>
                <VxsButton
                  size={22}
                  kind={control() || run().handoff ? "primary" : "secondary"}
                  data-slot="hand"
                  title={
                    control() ? language.t("vxs.cloud.release.tip") : (held() ?? language.t("vxs.cloud.takeover.tip"))
                  }
                  onClick={oneClick(() => void (control() ? actions.release(run()) : actions.takeover(run())))}
                  onKeyDown={onePress}
                  {...waits(actions.busy(run().id))}
                >
                  {language.t(control() ? "vxs.cloud.release" : "vxs.cloud.takeover")}
                </VxsButton>
              </Show>
              <button
                type="button"
                data-slot="stop"
                aria-label={language.t("vxs.cloud.stop")}
                title={language.t("vxs.cloud.stop.run")}
                onClick={() => void actions.stop(run()).then(() => keepKeyboard(screen))}
                onKeyDown={onePress}
                {...waits(actions.stopping(run().id))}
              >
                <span aria-hidden="true" />
              </button>
            </div>
          )
        }}
      </Show>
      <div ref={space} data-slot="space">
        <div
          ref={screen}
          role="region"
          aria-label={language.t(screenLabel())}
          aria-description={
            typing()
              ? language.t("vxs.cloud.screen.type", { keys: formatKeybind(PANELS_TOGGLE_KEYBIND, language.t) })
              : undefined
          }
          tabIndex={typing() ? 0 : -1}
          onKeyDown={(event) => {
            const run = computer.run()
            if (event.key !== "Enter" || event.repeat || event.target !== event.currentTarget || !typing() || !run)
              return
            event.preventDefault()
            props.pane.focus(run)
          }}
          data-slot="screen"
          data-has={runLive(session()) ? (control() ? "person" : "vector") : undefined}
          style={{ width: `${size().width}px`, height: `${size().height}px` }}
        >
          <div ref={frame} data-slot="view" />
          <Show when={message()}>
            {(text) => (
              <div data-slot="message" role="status">
                <span data-slot="title">{typeset(text().title)}</span>
                <Show when={text().detail}>{(line) => <span data-slot="detail">{typeset(line())}</span>}</Show>
                <Show when={text().retry}>
                  <VxsButton size={24} onClick={() => void retry()}>
                    {language.t("vxs.cloud.retry")}
                  </VxsButton>
                </Show>
              </div>
            )}
          </Show>
        </div>
        <Show when={underLine()}>{(line) => <div data-slot="under">{line()}</div>}</Show>
      </div>
    </div>
  )

  function underLine() {
    const item = session()
    // The service ends a take-over by itself, so the time left stands here while the person has control.
    return (item && takeoverLine(item, now())) ?? hoursUsedLine(status())
  }
}

/** The line under the screen: 14 px above it, 14 px tall. */
const UNDER_PX = 28

const runLive = (session: HostedSession | undefined) => session !== undefined && session.state !== "ended"
