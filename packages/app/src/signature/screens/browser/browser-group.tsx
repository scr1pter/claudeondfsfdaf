// Vector's browser calls in a row, as one row of the chat (boards Browser A and B): what it did last and where, how many
// steps, and the first pictures it took. The row opens to the calls themselves, each with its picture and its answer.
import type { ToolPart } from "@vectordevai/sdk/v2"
import { Collapsible } from "@vectordevai/ui/collapsible"
import { Orbit, ToolGlyph } from "@vectordevai/session-ui/signature/tool-glyph"
import { createComputed, createEffect, createMemo, For, on, Show, untrack, type JSX } from "solid-js"
import { unwrap } from "solid-js/store"
import { useLocation } from "@solidjs/router"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useFrameContext } from "../../frame/frame-context"
import { inOwnWindow } from "./browser-stage"
import { askCopies, browserControl, surface } from "./control-store"
import { browserWindowApi } from "./desktop-window"
import { PausedGlyph } from "./glyphs"
import { addShot } from "./shot-queue"
import { currentTurn, isBrowserTool, rowCall, plain } from "./steps"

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
  /** One call as a row of its own. */
  call(part: ToolPart): JSX.Element
  /** Opens one call's row, for a picture the browser's own screenshots no longer hold. */
  onOpenCall(id: string): void
  onSizeChange?(): void
}) {
  const sync = useSync()
  const language = useLanguage()
  const layout = useSessionLayout()
  const location = useLocation()
  const ctx = useFrameContext()
  const t = language.t
  const session = () => props.parts[0]?.sessionID ?? ""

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
    if (paused()) return [t("vxs.browser.row.paused"), page() || step.target].filter(Boolean).join(" · ")
    const words = step.verb ? [t(step.verb), plain(step.target ?? "")].filter(Boolean).join(" ") : label(step)
    return visit() ?? [words, page() === step.target ? "" : page()].filter(Boolean).join(" · ")
  }
  const shots = createMemo(() =>
    steps().flatMap((step, index) => (step.shot ? [{ ...step, n: index + 1, shot: step.shot }] : [])),
  )
  const toggle = (open: boolean) => {
    props.onOpenChange(open)
    props.onSizeChange?.()
  }

  /** At full size in the browser, whichever copy of the app has it. An older turn's picture opens here. */
  const show = (id: string) => {
    const now = currentTurn(
      sync().data.message[session()] ?? [],
      (message) => sync().data.part[message] ?? [],
      (text) => text === t("vxs.browser.giveBack.message"),
    )
    const here = () => {
      props.onOpenCall(id)
      toggle(true)
    }
    if (!now.tools.some((part) => part.id === id)) return here()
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
                <span data-slot="vxs-tool-glyph" data-pending={running() ? "" : undefined}>
                  <Show when={!paused()} fallback={<PausedGlyph />}>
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
                  <Show when={!running() && !paused()}>
                    <span data-slot="count">
                      {t(steps().length === 1 ? "vxs.browser.row.steps.one" : "vxs.browser.row.steps", {
                        count: steps().length,
                      })}
                    </span>
                  </Show>
                </span>
                <Collapsible.Arrow />
              </div>
            </Collapsible.Trigger>
            <Collapsible.Content>
              <div data-component="context-tool-group-list">
                <For each={props.parts}>{(part) => props.call(part)}</For>
              </div>
            </Collapsible.Content>
          </Collapsible>
          <Show when={shots().length > 0 && !props.open}>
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
                    aria-label={t(shots().length === SHOWN + 1 ? "vxs.browser.row.more.one" : "vxs.browser.row.more", {
                      count: shots().length - SHOWN,
                    })}
                    onClick={() => show(step().id)}
                  >
                    +{shots().length - SHOWN}
                  </button>
                )}
              </Show>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  )
}
