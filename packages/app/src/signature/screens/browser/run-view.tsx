// The full view (board Browser B): the page takes the stage and the chat floats over it. The rows are the pane's own
// (browser-pane.tsx); this moves the conversation into its card and says over the page which step Vector is on.
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, createSignal, onCleanup, onMount, Show } from "solid-js"
import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import type { BrowserController } from "./controller"
import { provideChat } from "../../composer/ask-on-screen"
import { askCopies, cardKeys, onCopyAsks, runCard, setRunCard } from "./control-store"
import { browserWindowApi } from "./desktop-window"
import { NeedsGlyph, OrbitGlyph, PausedGlyph } from "./glyphs"
import { RunCardParts } from "./run-card"
import { cardBounds, dropCorner } from "./run-place"

type Box = { x: number; y: number; width: number; height: number }
const box = (element: Element): Box => {
  const rect = element.getBoundingClientRect()
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

/** A paused page is the user's to click, so over the desktop's own page the pill that says so leaves again. */
const PAUSED_FOR = 4_000

export function BrowserRunView(props: { browser: BrowserController }) {
  const location = useLocation()
  const key = props.browser.sessionKey
  const place = browserWindowApi()?.chatCard
  const label = browserWindowApi()?.stepPill
  const native = !!place && props.browser.desktop
  const [page, setPage] = createSignal<Box>()
  const [drag, setDrag] = createSignal({ dx: 0, dy: 0 })
  const bounds = createMemo(() => {
    const around = page()
    // Above a toast, as the page is: the card is drawn over it too.
    return around
      ? cardBounds({ ...around, height: around.height - props.browser.cutBy() }, runCard(key), drag())
      : undefined
  })
  const drop = (dx: number, dy: number) => {
    setRunCard(key, { corner: dropCorner(runCard(key).corner, dx, dy) })
    setDrag({ dx: 0, dy: 0 })
  }

  onMount(() => {
    const route = document.querySelector<HTMLElement>("[data-vxs-session-route]")
    // The frame around the page, which the 16 px of the card count from.
    const viewport = props.browser.viewport()?.parentElement
    if (!route || !viewport) return
    route.dataset.vxsRun = native ? "native" : "page"
    const measure = () => setPage(box(viewport))
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    observer.observe(document.documentElement)
    onCleanup(() => {
      observer.disconnect()
      delete route.dataset.vxsRun
    })
  })

  // A popped-out Tasks pane would lie under the desktop's page. It docks beside the page, also
  // when it opens later, and pops out again after.
  const floated = backgroundTasksPane.poppedOut()
  createEffect(() => {
    if (backgroundTasksPane.poppedOut()) backgroundTasksPane.setFloating(false)
  })
  onCleanup(() => {
    if (floated) backgroundTasksPane.setFloating(true)
  })

  // The conversation's own column, floated.
  createEffect(() => {
    const column = document.querySelector<HTMLElement>("[data-vector-session-conversation]")
    const split = document.querySelector<HTMLElement>("[data-vector-session-split]")
    const at = bounds()
    if (!column || !split || !at) return
    const from = split.getBoundingClientRect()
    column.style.setProperty("--vxs-card-x", `${at.x - from.x}px`)
    column.style.setProperty("--vxs-card-y", `${at.y - from.y}px`)
    column.style.setProperty("--vxs-card-width", `${at.width}px`)
    column.style.setProperty("--vxs-card-height", `${at.height}px`)
    // A blank page's own content keeps to the room beside the card, while there is enough of it.
    const viewport = props.browser.viewport()?.parentElement
    const beside = !runCard(key).minimized && (page()?.width ?? 0) >= at.width + 376
    viewport?.style.setProperty("--vxs-card-room", beside ? `${at.width + 16}px` : "0px")
    viewport?.toggleAttribute("data-card-left", runCard(key).corner.endsWith("l"))
    // What stands under the card is not there for the keyboard.
    column.inert = native
    onCleanup(() => {
      column.inert = false
      viewport?.style.removeProperty("--vxs-card-room")
      viewport?.removeAttribute("data-card-left")
    })
  })

  createEffect(() => {
    const at = bounds()
    if (!native || !at || at.width === 0) return
    void place?.({ route: location.pathname, bounds: at }).catch(() => undefined)
  })
  if (native) {
    const take = () => {
      const at = bounds()
      if (at?.width) void place?.({ route: location.pathname, bounds: at, focus: true }).catch(() => undefined)
    }
    cardKeys.take = take
    // Review in the sidebar. The question is in the card's copy of the app, which needs the keyboard to be answered.
    provideChat(() => {
      setRunCard(key, { minimized: false, tab: "chat" })
      take()
      askCopies(key, { do: "review" })
    })
    onCleanup(() => {
      if (cardKeys.take === take) cardKeys.take = undefined
    })
  }
  onCleanup(() => {
    if (native) void place?.({ route: location.pathname }).catch(() => undefined)
  })
  onCleanup(
    onCopyAsks(key, (act) => {
      if (act.do === "drag") setDrag({ dx: act.dx, dy: act.dy })
      if (act.do === "drop") drop(act.dx, act.dy)
      if (act.do === "film") props.browser.openFilm(act.index)
    }),
  )

  // The step over the page.
  const [quiet, setQuiet] = createSignal(false)
  createEffect(() => {
    setQuiet(false)
    if (!label || props.browser.pill()?.tone !== "paused") return
    const timer = setTimeout(() => setQuiet(true), PAUSED_FOR)
    onCleanup(() => clearTimeout(timer))
  })
  const pill = createMemo(() => (props.browser.blank() || quiet() ? undefined : props.browser.pill()))
  const [drawn, setDrawn] = createSignal<HTMLElement>()
  createEffect(() => {
    if (!label) return
    const shown = pill()
    const around = page()
    const width = drawn()?.scrollWidth
    if (!shown || !around || !width) return void label().catch(() => undefined)
    // Measured here, where it is drawn too but under the page.
    const wide = Math.min(Math.ceil(width) + 2, around.width - 32)
    const at = { x: around.x + (around.width - wide) / 2, y: around.y + 14, width: wide, height: 28 }
    void label({ ...shown, bounds: at }).catch(() => undefined)
  })
  onCleanup(() => void label?.().catch(() => undefined))

  return (
    <>
      <Show when={pill()} keyed>
        {(shown) => (
          <div data-vxs-part="step-pill">
            <div
              role="status"
              aria-live={shown.tone === "driving" ? "off" : undefined}
              ref={setDrawn}
              data-tone={shown.tone}
            >
              <span data-slot="glyph">
                <Show when={shown.tone !== "waiting"} fallback={<NeedsGlyph />}>
                  <Show when={shown.tone === "driving"} fallback={<PausedGlyph />}>
                    <OrbitGlyph />
                  </Show>
                </Show>
              </span>
              <Show when={shown.step}>
                <span data-slot="step">{shown.step}</span>
              </Show>
              <span data-slot="text">{shown.text}</span>
            </div>
          </div>
        )}
      </Show>
      <Show when={!native && page()}>
        <RunCardParts browser={props.browser} onDrag={(dx, dy) => setDrag({ dx, dy })} onDrop={drop} />
      </Show>
    </>
  )
}
