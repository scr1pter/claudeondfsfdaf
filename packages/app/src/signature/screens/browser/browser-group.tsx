// Vector's browser calls in a row, as one row of the chat (boards Browser A and B): what it did last and where, how many
// steps, and the first pictures it took. The row opens to a list of the calls, numbered and timed as the browser's own
// steps are; a line opens to its picture and what the page answered.
import type { ToolPart } from "@vectordevai/sdk/v2"
import { Collapsible } from "@vectordevai/ui/collapsible"
import { Orbit, ToolGlyph } from "@vectordevai/session-ui/signature/tool-glyph"
import { createComputed, createEffect, createMemo, createUniqueId, For, on, Show, untrack, type JSX } from "solid-js"
import { unwrap } from "solid-js/store"
import { useLocation } from "@solidjs/router"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useFrameContext } from "../../frame/frame-context"
import { inOwnWindow } from "./browser-stage"
import { askCopies, browserControl, browserRuns, setRunCard, surface } from "./control-store"
import { browserWindowApi } from "./desktop-window"
import { PausedGlyph } from "./glyphs"
import { addShot } from "./shot-queue"
import { currentTurn, isBrowserTool, plain, rowCall, stepsAround, stepTime } from "./steps"

/** The pictures the row shows before it only counts them. */
const SHOWN = 3
const OPENED: string[] = ["vxs.browser.step.open", "vxs.browser.step.openTab", "vxs.browser.step.opening"]

export function BrowserGroup(props: {
  parts: ToolPart[]
  userMessageID: string
  /** The turn's latest group while the turn runs. */
  busy: boolean
  open: boolean
  onOpenChange(open: boolean): void
  /** The only call of its kind so far, as a row of its own. */
  call(part: ToolPart): JSX.Element
  /** Whether one call shows its picture and its answer. */
  callOpen(id: string): boolean
  onCallOpenChange(id: string, open: boolean): void
  onSizeChange?(): void
}) {
  const sync = useSync()
  const language = useLanguage()
  const layout = useSessionLayout()
  const location = useLocation()
  const ctx = useFrameContext()
  const t = language.t
  const session = () => props.parts[0]?.sessionID ?? ""
  const carriesOn = (text: string) => text === t("vxs.browser.giveBack.message")
  /** In the card over the page (board Browser B), which has a tab for all the steps. */
  const run = () => surface() === "chat" || browserRuns(layout.sessionKey())

  const asked = createMemo(() => new Set((sync().data.permission[session()] ?? []).map((item) => item.tool?.callID)))
  const steps = createMemo(() =>
    // Read again when one of these calls moves on, and not with every other part of the session (transcript-row.tsx).
    props.parts
      .map((part) => ({ part, status: part.state.status, input: unwrap(part.state.input) }))
      .filter((item) => !asked().has(item.part.callID))
      .map((item) => ({
        id: item.part.id,
        status: item.status,
        ...untrack(() => {
          const parts = unwrap(sync().data.part)
          return rowCall(unwrap(sync().data.message[session()] ?? []), (message) => parts[message] ?? [], item.input)
        }),
      })),
  )
  /** The same calls in the browser's own count: their number in the turn, and when each was done. */
  const numbered = createMemo(() => {
    steps()
    return untrack(() => {
      const parts = unwrap(sync().data.part)
      return new Map(
        stepsAround(
          unwrap(sync().data.message[session()] ?? []),
          props.userMessageID,
          (message) => parts[message] ?? [],
          carriesOn,
        ).map((step, index) => [
          step.id,
          { n: index + 1, time: step.running ? t("vxs.browser.steps.now") : stepTime(step.at) },
        ]),
      )
    })
  })
  const label = (step: ReturnType<typeof steps>[number]) =>
    step.verb ? [t(step.verb), step.target].filter(Boolean).join(" ") : t("vxs.browser.row.undone")
  const last = () => steps().findLast((step) => step.verb) ?? steps().at(-1)
  const running = () =>
    props.busy && props.parts.some((part) => part.state.status === "running" && !asked().has(part.callID))
  // The turn's last row of them is where the run is, or stands still.
  const latest = createMemo(() => {
    const tail = sync().data.message[session()]?.findLast(
      (message) =>
        message.role === "assistant" &&
        message.parentID === props.userMessageID &&
        sync().data.part[message.id]?.some((part) => part.type === "tool" && isBrowserTool(part)),
    )
    const end = tail && sync().data.part[tail.id]?.findLast((part) => part.type === "tool" && isBrowserTool(part))
    return end?.id === props.parts.at(-1)?.id
  })
  const paused = () => latest() && browserControl(layout.sessionKey()).takenOver === props.userMessageID
  /** The page Vector is on was made private, so its step stands still. */
  const onPrivate = () => latest() && running() && !!browserControl(layout.sessionKey()).held
  /** Vector went on elsewhere since: the row is named after the page it opened, and the size it had. */
  const visit = () => {
    const opened = latest() ? undefined : steps().find((step) => OPENED.includes(step.verb ?? "") && step.target)
    if (!opened) return
    const size = steps().find((step) => step.verb === "vxs.browser.step.resize")?.target
    const width = Number.parseInt(size ?? "")
    const device = width < 600 ? "phone" : width < 1024 ? "tablet" : "desktop"
    return [label(opened), size && t(`vxs.browser.row.${device}`, { size })].filter(Boolean).join(" · ")
  }
  /** The page the last step is on. One that still runs has not said, so it is where the steps before it were. */
  const page = () => {
    const step = last()
    const on = steps()
      .slice(0, step ? steps().indexOf(step) + 1 : 0)
      .findLast((item) => item.where || OPENED.includes(item.verb ?? ""))
    return on?.where || on?.target
  }
  const detail = () => {
    const step = last()
    if (!step || step.status === "pending") return ""
    if (paused())
      return [t(run() ? "vxs.browser.row.tookOver" : "vxs.browser.row.paused"), page() || step.target]
        .filter(Boolean)
        .join(" · ")
    if (onPrivate()) return [t("vxs.browser.card.private"), page()].filter(Boolean).join(" · ")
    const words = step.verb ? [t(step.verb), plain(step.target ?? "")].filter(Boolean).join(" ") : label(step)
    return visit() ?? [words, page() === step.target ? "" : page()].filter(Boolean).join(" · ")
  }
  const shots = createMemo(() =>
    steps().flatMap((step, index) =>
      step.shot ? [{ ...step, n: numbered().get(step.id)?.n ?? index + 1, shot: step.shot }] : [],
    ),
  )
  const toggle = (open: boolean) => {
    props.onOpenChange(open)
    props.onSizeChange?.()
  }

  const current = (id: string) =>
    currentTurn(
      sync().data.message[session()] ?? [],
      (message) => sync().data.part[message] ?? [],
      carriesOn,
    ).tools.some((part) => part.id === id)
  /** At full size in the browser, whichever copy of the app has it. An older turn's picture opens here. */
  const show = (id: string) => {
    const here = () => {
      props.onCallOpenChange(id, true)
      toggle(true)
    }
    if (!current(id)) return here()
    if (surface() === "chat") return askCopies(layout.sessionKey(), { do: "shot", id })
    if (inOwnWindow(session())) {
      void browserWindowApi()
        ?.open({ contextId: session(), route: location.pathname })
        .catch(() => undefined)
      return askCopies(layout.sessionKey(), { do: "shot", id })
    }
    if (!ctx.openPanel("preview")) return here()
    addShot(layout.sessionKey(), id)
  }

  /** The rest of them: the card lists every step, and beside the chat the screenshots go on from there. */
  const rest = (id: string) => {
    if (!run() || !current(id)) return show(id)
    setRunCard(layout.sessionKey(), { minimized: false, tab: "steps" })
    // The chat goes out of sight with the button that was pressed.
    document
      .querySelector<HTMLElement>('[data-vxs-part="card-header"] [data-slot="item"][aria-pressed="true"]')
      ?.focus({ preventScroll: true })
  }
  const count = () => {
    const step = last()
    if (running() && !paused())
      return run() && step ? t("vxs.browser.pill.step", { n: numbered().get(step.id)?.n ?? steps().length }) : ""
    if (paused() && !run()) return ""
    return t(steps().length === 1 ? "vxs.browser.row.steps.one" : "vxs.browser.row.steps", { count: steps().length })
  }

  // The second call turns the first one's row into this one: the keyboard goes along.
  const place: { root?: HTMLDivElement; held?: boolean } = {}
  const grouped = createMemo(() => props.parts.length > 1)
  createComputed(on(grouped, () => (place.held = !!place.root?.contains(document.activeElement)), { defer: true }))
  createEffect(
    on(
      grouped,
      () => {
        if (place.held) place.root?.querySelector<HTMLElement>('button[data-slot="collapsible-trigger"]')?.focus()
      },
      { defer: true },
    ),
  )

  return (
    <div ref={(root) => (place.root = root)}>
      <Show when={grouped()} fallback={<Show when={props.parts[0]}>{(part) => props.call(part())}</Show>}>
        <div data-vxs-part="browser-group" data-timeline-part-ids={props.parts.map((part) => part.id).join(",")}>
          <Collapsible open={props.open} onOpenChange={toggle} variant="ghost" class="tool-collapsible">
            <Collapsible.Trigger>
              <div data-component="context-tool-group-trigger">
                <span data-slot="vxs-tool-glyph" data-pending={running() && !paused() && !onPrivate() ? "" : undefined}>
                  <Show when={!paused() && !onPrivate()} fallback={<PausedGlyph />}>
                    <Show when={running()} fallback={<ToolGlyph name="globe" />}>
                      <Orbit />
                    </Show>
                  </Show>
                </span>
                <span data-slot="context-tool-group-title" class="min-w-0 flex items-center">
                  <span data-slot="context-tool-group-label">{t("vxs.browser.label")}</span>
                  <span
                    data-slot="context-tool-group-summary"
                    class="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap"
                  >
                    {detail()}
                  </span>
                  <Show when={count()}>{(text) => <span data-slot="count">{text()}</span>}</Show>
                </span>
                <Collapsible.Arrow />
              </div>
            </Collapsible.Trigger>
            <Collapsible.Content>
              <ol data-slot="log" aria-label={t("vxs.browser.steps")}>
                <For each={props.parts}>
                  {(part) => (
                    <Show when={steps().find((step) => step.id === part.id)}>
                      {(step) => (
                        <Line
                          n={numbered().get(part.id)?.n}
                          time={numbered().get(part.id)?.time}
                          text={step().status === "pending" ? t("vxs.browser.label") : label(step())}
                          shot={step().shot}
                          output={step().output?.trim()}
                          open={props.callOpen(part.id)}
                          onOpenChange={(open) => {
                            props.onCallOpenChange(part.id, open)
                            props.onSizeChange?.()
                          }}
                          onSizeChange={props.onSizeChange}
                          names={{ shot: t("vxs.browser.row.shot"), output: t("vxs.browser.row.output") }}
                        />
                      )}
                    </Show>
                  )}
                </For>
              </ol>
            </Collapsible.Content>
          </Collapsible>
          <Show when={shots().length > 0}>
            <div data-slot="shots">
              <For each={shots().slice(0, SHOWN)}>
                {(step) => (
                  <button
                    type="button"
                    aria-label={t("vxs.browser.row.open", { n: step.n, label: label(step) })}
                    title={t("vxs.browser.row.open.title", { n: step.n, label: label(step) })}
                    onClick={() => show(step.id)}
                  >
                    <img src={step.shot} alt="" draggable={false} />
                  </button>
                )}
              </For>
              <Show when={shots()[SHOWN]}>
                {(step) => (
                  <button
                    type="button"
                    aria-label={
                      run()
                        ? t("vxs.browser.row.all", { count: steps().length })
                        : t(shots().length === SHOWN + 1 ? "vxs.browser.row.more.one" : "vxs.browser.row.more", {
                            count: shots().length - SHOWN,
                          })
                    }
                    onClick={() => rest(step().id)}
                  >
                    +{shots().length - SHOWN}
                  </button>
                )}
              </Show>
            </div>
          </Show>
        </div>
      </Show>
      <Show when={run() && paused()}>
        <div role="note" data-vxs-part="browser-took-over">
          {t("vxs.browser.row.tookOver.note")}
        </div>
      </Show>
    </div>
  )
}

/** One call in the opened row. Only one with something to show is a button. */
function Line(props: {
  n?: number
  time?: string
  text: string
  shot?: string
  output?: string
  open: boolean
  onOpenChange(open: boolean): void
  onSizeChange?(): void
  names: { shot: string; output: string }
}) {
  const id = createUniqueId()
  const opens = () => !!props.shot || !!props.output
  const said = () => (
    <>
      <span data-slot="n">{props.n}</span>
      <span data-slot="text">{props.text}</span>
      <span data-slot="time">{props.time}</span>
    </>
  )
  return (
    <li>
      <Show when={opens()} fallback={<div data-slot="line">{said()}</div>}>
        <button
          type="button"
          data-slot="line"
          title={props.text}
          aria-expanded={props.open}
          aria-controls={props.open ? id : undefined}
          onClick={() => props.onOpenChange(!props.open)}
        >
          {said()}
        </button>
        <Show when={props.open}>
          <div data-vxs-part="browser-call" id={id}>
            <Show when={props.shot}>
              {(shot) => (
                <img src={shot()} alt={props.names.shot} draggable={false} onLoad={() => props.onSizeChange?.()} />
              )}
            </Show>
            <Show when={props.output}>
              {(text) => (
                <pre tabIndex={0} aria-label={props.names.output}>
                  {text()}
                </pre>
              )}
            </Show>
          </div>
        </Show>
      </Show>
    </li>
  )
}
