// The quick tour (Walkthrough board; specs/4-places.md section 4): a welcome card, then four stops that each light one
// place through a hole in the dimmed window. It only points: it opens no panel, runs nothing and sends nothing. While
// it shows it owns the keyboard, and what it borrowed (focus, shortcuts, the sidebar, the native browser pages) goes
// back by whichever way it ends.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { menuButton } from "@vectordevai/ui/signature/recipes/menu-button"
import { batch, createEffect, createSignal, createUniqueId, For, on, onCleanup, onMount, Show } from "solid-js"
import { useCommand } from "@/context/command"
import { rectsDiffer } from "@/features/onboarding/spotlight-geometry"
import { useLiveItems } from "../data/live-items"
import { useFrameContext } from "../frame/frame-context"
import { useShellSidebar } from "../frame/stores"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { drawnOverlays } from "../screens/dialogs/borrow"
import { useOwnKeys } from "../screens/getting-started/own-keys"
import { holeFor, placeCoach, type Placement, type Target } from "../screens/walkthrough/geometry"
import { dropHeldKey, tourKey } from "../screens/walkthrough/keys"
import { markTourSeen } from "../screens/walkthrough/seen"
import { borrowSidebar, returnSidebar } from "../screens/walkthrough/sidebar-loan"
import { nextStop, previousStop, STOPS, type StopId } from "../screens/walkthrough/stops"
import { findTarget } from "../screens/walkthrough/targets"

const PROMPT = '[data-vxs-prompt] [data-component="prompt-input"]'

/** As long as the hole and the card take to move (walkthrough.css). */
const MOVE = 280

const samePlace = (a?: Placement, b?: Placement) =>
  a?.card.left === b?.card.left &&
  a?.card.top === b?.card.top &&
  a?.arrow?.side === b?.arrow?.side &&
  a?.arrow?.offset === b?.arrow?.offset

/** `started`: taken from Getting started, which counts as the one offer after a first reply; `replay` never does. */
type WalkthroughProps = OverlayProps<{ step?: StopId; source?: "auto" | "started" | "replay" }>

function Walkthrough(props: WalkthroughProps) {
  const ctx = useFrameContext()
  const command = useCommand()
  const ownKeys = useOwnKeys()
  // Search also has a second default, which the tour does not name.
  const searchKeys = () => ownKeys("file.open", "mod+k")
  const dialog = useDialog()
  const sidebar = useShellSidebar()
  const live = useLiveItems()
  const id = createUniqueId()
  const [step, setStep] = createSignal<StopId>(props.step ?? "welcome")
  /** The hole and the card glide to a new stop; they follow a resized window at once. */
  const [moving, setMoving] = createSignal(false)
  const [hole, setHole] = createSignal<Target | undefined>(undefined, {
    equals: (a, b) => !rectsDiffer(a?.rect, b?.rect),
  })
  const [place, setPlace] = createSignal<Placement | undefined>(undefined, { equals: samePlace })
  let card: HTMLDivElement | undefined
  let primary: HTMLButtonElement | undefined
  const from = menuButton(document.activeElement)
  /** Where the focus goes back to: the button of the menu the tour was chosen in, or what had the focus. */
  let back = from === document.body ? undefined : from
  let settled: ReturnType<typeof setTimeout> | undefined
  /** A question ended the tour. */
  let asked = false
  /** A letter ended it, which goes on to the message box. */
  let typed = false

  const stop = () => STOPS.find((item) => item.id === step())

  const measure = () => {
    if (!card) return
    const viewport = { width: innerWidth, height: innerHeight }
    const item = stop()
    const target = item && findTarget(item.id)
    const lit = target && holeFor(target, viewport)
    setHole(lit)
    setPlace(
      placeCoach({
        hole: lit?.rect,
        card: { width: card.offsetWidth, height: card.offsetHeight },
        stage: {
          left: sidebar.column(),
          top: 0,
          width: viewport.width - sidebar.column(),
          height: viewport.height,
        },
        viewport,
        side: item?.side ?? "above",
        align: item?.align ?? "center",
      }),
    )
  }

  const go = (to: StopId) => {
    if (to === step()) return
    const first = step() === "welcome"
    if (first) borrowSidebar(sidebar)
    clearTimeout(settled)
    settled = setTimeout(() => setMoving(false), MOVE)
    batch(() => {
      setMoving(!first)
      setStep(to)
    })
  }
  /** Done or Skip. */
  const finish = () => {
    if (props.source !== "replay") markTourSeen()
    props.close()
  }
  const next = () => {
    const to = nextStop(step())
    if (to === "done") return finish()
    go(to)
  }

  if (step() !== "welcome") borrowSidebar(sidebar)

  // The new card's words are in the page by now, so its height is right. A new button takes the focus at each stop,
  // which makes a screen reader say the stop.
  createEffect(
    on(step, () => {
      measure()
      primary?.focus({ preventScroll: true })
    }),
  )

  onMount(() => {
    // Focus that goes elsewhere while the tour comes, as from a dialog that closes: that is the place to go back to. A
    // place that stands stays it: New session gives its message box the focus late on a slow computer.
    const stands = () =>
      back?.checkVisibility() && !back.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')
    const noteFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !card?.contains(event.target) && !stands()) back = event.target
    }
    document.addEventListener("focusin", noteFocus)
    // Once per frame: the lit place is followed as the window changes, and focus that lands outside is taken in again.
    let frame = requestAnimationFrame(function follow() {
      if (!card?.contains(document.activeElement)) primary?.focus({ preventScroll: true })
      measure()
      frame = requestAnimationFrame(follow)
    })
    const onKeyDown = (event: KeyboardEvent) =>
      tourKey(event, {
        card,
        primary,
        next,
        back: () => go(previousStop(step())),
        skip: finish,
        // Someone starts a message just as the tour comes: it gives way, unseen, and their first letter is kept.
        typed:
          props.source === "auto" && step() === "welcome"
            ? () => {
                typed = true
                props.close()
                document.querySelector<HTMLElement>(PROMPT)?.focus({ preventScroll: true })
              }
            : undefined,
      })
    command.keybinds(false)
    window.addEventListener("keydown", onKeyDown, true)
    onCleanup(() => {
      cancelAnimationFrame(frame)
      document.removeEventListener("focusin", noteFocus)
      clearTimeout(settled)
      window.removeEventListener("keydown", onKeyDown, true)
      dropHeldKey()
      // At once, for whoever goes on with a shortcut right after Escape. Only a letter goes on to the app: its shortcuts
      // wait until it has passed, since the person may have made one of it.
      if (typed) setTimeout(() => command.keybinds(true))
      if (!typed) command.keybinds(true)
      returnSidebar(sidebar)
      // A dialog that took over has the focus now.
      if (!card?.contains(document.activeElement) && document.activeElement !== document.body) return
      const drafting = back?.isContentEditable && back.textContent?.trim()
      // The question's first button takes the focus as it does without a tour (composer/docks.tsx).
      const answer =
        asked && !drafting ? document.querySelector<HTMLElement>('[data-vxs-composer="permission"] button') : null
      const target = answer ?? (back?.isConnected ? back : document.querySelector<HTMLElement>(PROMPT))
      target?.focus({ preventScroll: true })
    })
  })

  // An open dialog to the rest of the app: what opens by itself waits, and the browser's native pages hide
  // (pages/layout-new.tsx). The tour gives way, and may be offered again, when a dialog comes that cannot wait, or when
  // something starts to wait for an answer: the question has to be seen and answered.
  dialog.hold(props.close)
  createEffect(() => {
    if (drawnOverlays().at(-1)?.id !== "walkthrough") props.close()
  })
  createEffect(
    on(
      () =>
        live
          .items()
          .filter((item) => item.state === "needs")
          .map((item) => item.key),
      (asks, before) => {
        if (!before || !asks.some((key) => !before.includes(key))) return
        asked = true
        props.close()
      },
    ),
  )

  const px = (value?: number) => (value === undefined ? undefined : `${value}px`)
  const position = () => ({ left: px(place()?.card.left), top: px(place()?.card.top) })

  return (
    // A press never takes the focus out of the card, and nothing under the tour is reached. ⌘F is answered by listeners
    // that came before the tour's: the two marks make chat search and a diff's find bar leave it alone.
    <div
      data-vxs-tour-layer
      data-moving={moving() ? "" : undefined}
      data-find-scope
      data-prevent-autofocus
      onMouseDown={(event) => event.preventDefault()}
    >
      <div data-part="blocker" aria-hidden="true" />
      <Show when={hole()} fallback={<div data-part="scrim" aria-hidden="true" />}>
        {(lit) => (
          <div
            data-part="hole"
            aria-hidden="true"
            style={{
              left: px(lit().rect.left),
              top: px(lit().rect.top),
              width: px(lit().rect.width),
              height: px(lit().rect.height),
              "border-radius": px(lit().radius),
            }}
          />
        )}
      </Show>
      <Show
        when={step() !== "welcome"}
        fallback={
          <div
            ref={card}
            data-vxs-tour="welcome"
            data-part="welcome"
            role="dialog"
            aria-modal="true"
            aria-label={ctx.t("vxs.walkthrough.welcome.aria")}
            aria-describedby={`${id}-title ${id}-body ${id}-replay`}
            style={position()}
          >
            <span data-part="tile" aria-hidden="true">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M5 5.5l7 13 7-13" />
                <path d="M9 5.5h6" />
              </svg>
            </span>
            <h2 id={`${id}-title`}>{ctx.t("vxs.walkthrough.welcome.title")}</h2>
            <p id={`${id}-body`} data-part="body">
              {ctx.t("vxs.walkthrough.welcome.body")}
            </p>
            <p id={`${id}-replay`} data-part="replay">
              {ctx.t("vxs.walkthrough.welcome.replay")}
            </p>
            <div data-part="footer">
              <VxsButton kind="ghost" onClick={finish}>
                {ctx.t("vxs.walkthrough.skip")}
              </VxsButton>
              <span data-part="spacer" />
              <VxsButton ref={primary} kind="primary" data-tour-next onClick={next}>
                {ctx.t("vxs.walkthrough.start")}
              </VxsButton>
            </div>
          </div>
        }
      >
        <div
          ref={card}
          id={id}
          data-vxs-tour={step()}
          data-part="coach"
          role="dialog"
          aria-modal="true"
          aria-label={ctx.t("vxs.walkthrough.step.aria", { step: step(), total: STOPS.length })}
          aria-describedby={`${id}-title ${id}-body`}
          style={position()}
        >
          <Show when={place()?.arrow}>
            {(arrow) => (
              <span
                data-part="arrow"
                data-side={arrow().side}
                aria-hidden="true"
                style={{ [arrow().side === "left" ? "top" : "left"]: px(arrow().offset) }}
              />
            )}
          </Show>
          <Show when={stop()} keyed>
            {(item) => (
              <>
                <h2 id={`${id}-title`}>{ctx.t(item.title)}</h2>
                <p id={`${id}-body`} data-part="body">
                  {ctx.t(item.id === 4 && !searchKeys() ? "vxs.walkthrough.find.noKeys" : item.body, {
                    keys: searchKeys(),
                  })}
                </p>
                <div data-part="footer">
                  <div data-part="dots" role="group" aria-label={ctx.t("vxs.walkthrough.steps")}>
                    <For each={STOPS}>
                      {(dot) => (
                        <button
                          type="button"
                          data-component="vxs-tour-dot"
                          data-visited={dot.id < item.id ? "" : undefined}
                          aria-label={ctx.t("vxs.walkthrough.goTo", { step: dot.id })}
                          aria-current={dot.id === item.id ? "step" : undefined}
                          onClick={() => go(dot.id)}
                        >
                          <span aria-hidden="true" />
                        </button>
                      )}
                    </For>
                  </div>
                  <span data-part="spacer" />
                  <Show when={item.id > 1}>
                    <VxsButton kind="ghost" size={24} data-tour-back onClick={() => go(previousStop(item.id))}>
                      {ctx.t("vxs.walkthrough.back")}
                    </VxsButton>
                  </Show>
                  <VxsButton
                    ref={primary}
                    kind="primary"
                    size={24}
                    data-tour-next
                    // The dialog's own label and words are not said again when only what is inside it changes.
                    aria-describedby={`${id} ${id}-title ${id}-body`}
                    onClick={next}
                  >
                    {ctx.t(nextStop(item.id) === "done" ? "vxs.walkthrough.done" : "vxs.walkthrough.next")}
                  </VxsButton>
                </div>
              </>
            )}
          </Show>
        </div>
      </Show>
    </div>
  )
}

export default defineOverlay({ id: "walkthrough", component: Walkthrough })
