// The chat over the page in the full view (board Browser B). The conversation is the session's own column, floated:
// this adds the header it is dragged by, the Steps tab and the pill it shrinks to.
//
// Over the desktop's native page nothing of this window can be drawn, so there the card is a second copy of the app
// (surface.ts) that shows only the conversation, with this same header.
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import { useSessionActions } from "@/components/session/session-actions"
import { provideChat } from "../../composer/ask-on-screen"
import { SessionMenu } from "../../header/session-menu"
import { SessionUsage } from "../../header/usage"
import { handFocus } from "../../frame/hand-focus"
import type { BrowserController } from "./controller"
import { usePlatform } from "@/context/platform"
import { pageScale } from "@/signature/page-scale"
import { runCard, setRunCard } from "./control-store"
import { DoneGlyph, ExpandGlyph, MinusGlyph, NeedsGlyph, OrbitGlyph, PausedGlyph } from "./glyphs"
import { keyCorner } from "./run-place"
import { StepRow } from "./steps-row"

export function RunCardParts(props: {
  browser: BrowserController
  onDrag(dx: number, dy: number): void
  onDrop(dx: number, dy: number): void
}) {
  const key = props.browser.sessionKey
  const column = document.querySelector<HTMLElement>("[data-vector-session-conversation]")
  if (!column) return null
  // First in the column, so it is first for the keyboard and a screen reader too.
  const mount = document.createElement("div")
  mount.dataset.vxsBrowserCard = ""
  column.prepend(mount)
  onCleanup(() => {
    mount.remove()
    delete column.dataset.vxsCard
  })
  createEffect(() => {
    const card = runCard(key)
    column.dataset.vxsCard = card.minimized ? "minimized" : card.tab
  })
  // Vector asks its question in the chat, so the chat is there to be answered in.
  const chat = () => setRunCard(key, { minimized: false, tab: "chat" })
  createEffect(
    on(
      () => props.browser.phase() === "waiting",
      (waiting) => (waiting ? chat() : undefined),
    ),
  )
  provideChat(chat)
  return (
    <Portal mount={mount}>
      <Show when={runCard(key).minimized} fallback={<Full {...props} />}>
        <Minimized browser={props.browser} />
      </Show>
    </Portal>
  )
}

function Full(props: Parameters<typeof RunCardParts>[0]) {
  const t = props.browser.t
  const key = props.browser.sessionKey
  const actions = useSessionActions()
  const platform = usePlatform()
  const drag = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const handle = event.currentTarget
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest("button")) return
    // The header's own menu is drawn elsewhere in the page, but Solid hands its presses on to here.
    if (!handle.contains(event.target)) return
    event.preventDefault()
    // The screen's own points: the card's page moves with the pointer. UI scaling does not change them.
    const scale = platform.webviewZoom?.() ?? pageScale()
    const from = { x: event.screenX, y: event.screenY }
    const by = { dx: 0, dy: 0 }
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) => {
      by.dx = (next.screenX - from.x) / scale
      by.dy = (next.screenY - from.y) / scale
      props.onDrag(by.dx, by.dy)
    }
    const end = () => {
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("lostpointercapture", end)
      props.onDrop(by.dx, by.dy)
    }
    handle.addEventListener("pointermove", move)
    handle.addEventListener("lostpointercapture", end)
  }
  const nudge = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (event.target !== event.currentTarget) return
    const corner = keyCorner(runCard(key).corner, event.key)
    if (!corner) return
    event.preventDefault()
    setRunCard(key, { corner })
  }
  return (
    <>
      <div
        data-vxs-part="card-header"
        tabIndex={0}
        role="group"
        aria-label={t("vxs.browser.card.move")}
        onPointerDown={drag}
        onKeyDown={nudge}
      >
        <VxsSegmented
          aria-label={t("vxs.browser.card.show")}
          value={runCard(key).tab}
          onChange={(tab) => setRunCard(key, { tab: tab === "steps" ? "steps" : "chat" })}
        >
          <VxsSegmentedItem value="chat">{t("vxs.browser.card.chat")}</VxsSegmentedItem>
          <VxsSegmentedItem value="steps">
            {t("vxs.browser.steps")}
            <span data-slot="count">{props.browser.steps().length}</span>
          </VxsSegmentedItem>
        </VxsSegmented>
        <span data-slot="gap" />
        <SessionUsage />
        <SessionMenu sessionID={props.browser.contextId} actions={actions} />
        <button
          type="button"
          data-slot="tool"
          data-hover
          aria-label={t("vxs.browser.card.minimize")}
          title={t("vxs.browser.card.minimize.title")}
          onClick={() => handFocus(() => setRunCard(key, { minimized: true }), ['[data-vxs-part="card-pill"] button'])}
        >
          <MinusGlyph />
        </button>
      </div>
      <Show when={runCard(key).tab === "steps"}>
        <Steps browser={props.browser} />
      </Show>
    </>
  )
}

function Steps(props: { browser: BrowserController }) {
  const t = props.browser.t
  const [list, setList] = createSignal<HTMLElement>()
  const paused = () => props.browser.phase() === "control"
  const bottom = () => list()?.scrollTo({ top: list()?.scrollHeight })
  onMount(bottom)
  createEffect(
    on(
      () => props.browser.steps().length,
      () => {
        const el = list()
        // The user has scrolled up to read.
        if (!el || el.scrollHeight - el.scrollTop - el.clientHeight > 120) return
        requestAnimationFrame(bottom)
      },
      { defer: true },
    ),
  )
  return (
    <div data-vxs-part="card-steps" ref={setList}>
      <Show
        when={props.browser.steps().length > 0}
        fallback={
          <div data-slot="none">
            <span>{t("vxs.browser.card.noSteps")}</span>
            <span>{t("vxs.browser.card.noSteps.detail")}</span>
          </div>
        }
      >
        <ol aria-label={t("vxs.browser.steps")}>
          <For each={props.browser.steps()}>
            {(step, index) => <StepRow browser={props.browser} step={step} index={index()} />}
          </For>
          <Show when={props.browser.phase() === "waiting"}>
            <li>
              <div role="note" data-slot="note" data-waiting="">
                <span data-slot="number">
                  <NeedsGlyph />
                </span>
                <span>{props.browser.asks()}</span>
              </div>
            </li>
          </Show>
          <Show when={paused()}>
            <li>
              <div role="note" data-slot="note">
                <span data-slot="number">
                  <PausedGlyph />
                </span>
                <span>{t("vxs.browser.steps.note")}</span>
              </div>
            </li>
          </Show>
        </ol>
      </Show>
    </div>
  )
}

function Minimized(props: { browser: BrowserController }) {
  const t = props.browser.t
  const phase = () => props.browser.phase()
  /** Nothing was done yet: the page waits for the app to start. */
  const unused = () => !["driving", "control", "waiting"].includes(phase()) && props.browser.steps().length === 0
  const label = () => {
    if (props.browser.held()) return t("vxs.browser.card.private")
    if (phase() === "driving")
      return props.browser.typing()
        ? t("vxs.browser.card.typing")
        : (props.browser.pill()?.text ?? t("vxs.browser.run.driving"))
    if (phase() === "control") return t("vxs.browser.card.control")
    if (phase() === "waiting") return t("vxs.browser.card.waiting")
    const steps = props.browser.steps().length
    return steps > 0 ? t("vxs.browser.card.done", { steps }) : t("vxs.browser.card.empty")
  }
  return (
    <div data-vxs-part="card-pill">
      <span data-slot="glyph" data-tone={props.browser.held() ? "control" : unused() ? "unused" : phase()}>
        <Switch fallback={<DoneGlyph />}>
          <Match when={phase() === "driving" && !props.browser.held()}>
            <OrbitGlyph />
          </Match>
          <Match when={phase() === "control" || props.browser.held()}>
            <PausedGlyph />
          </Match>
          <Match when={phase() === "waiting"}>
            <NeedsGlyph />
          </Match>
          <Match when={unused()}>
            <span data-slot="unused" />
          </Match>
        </Switch>
      </span>
      <span role="status" aria-live={phase() === "driving" ? "off" : undefined} data-slot="label">
        {t("vxs.browser.card.minimized", { label: label() })}
      </span>
      <button
        type="button"
        data-slot="tool"
        data-hover
        aria-label={t("vxs.browser.card.open")}
        title={t("vxs.browser.card.open")}
        onClick={() =>
          handFocus(
            () => setRunCard(props.browser.sessionKey, { minimized: false, tab: "chat" }),
            ['[data-vxs-part="card-header"] > [data-slot="tool"]'],
          )
        }
      >
        <ExpandGlyph size={14} />
      </button>
    </div>
  )
}
