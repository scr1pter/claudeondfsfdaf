// The Steps drawer under the page: what Vector did, in order, with the picture of each step that took one.
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"
import type { BrowserController } from "./controller"
import { PausedGlyph, UpGlyph } from "./glyphs"
import { StepRow } from "./steps-row"

const KEY = "vector.signature.browser.steps.v1"
const LIMITS = { min: 120, max: 360, start: 220 }

const clamp = (height: number) => Math.min(LIMITS.max, Math.max(LIMITS.min, height))

function readDrawer() {
  try {
    const [open, height] = (localStorage.getItem(KEY) ?? "").split(" ")
    return { open: open !== "closed", height: clamp(Number(height) || LIMITS.start) }
  } catch {
    return { open: true, height: LIMITS.start }
  }
}

export function StepsDrawer(props: { browser: BrowserController }) {
  const t = props.browser.t
  const [drawer, setDrawer] = createSignal(readDrawer())
  const [list, setList] = createSignal<HTMLElement>()
  const change = (next: { open: boolean; height: number }) => {
    setDrawer(next)
    try {
      localStorage.setItem(KEY, `${next.open ? "open" : "closed"} ${next.height}`)
    } catch {
      // Local convenience only.
    }
  }
  const paused = () => props.browser.phase() === "control"
  const steps = props.browser.steps
  const latest = createMemo(() => {
    const last = steps().at(-1)
    if (paused()) return t("vxs.browser.steps.note")
    return last ? props.browser.stepLabel(last) : ""
  })

  // A new step comes into view, unless the user has scrolled up to read. What the user did, taking over, always does.
  createEffect(
    on(
      () => [steps().length, paused()] as const,
      (now, before) => {
        const el = list()
        const taken = now[1] && !before?.[1]
        if (!el || (!taken && el.scrollHeight - el.scrollTop - el.clientHeight > 80)) return
        requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight }))
      },
      { defer: true },
    ),
  )

  const drag = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    event.preventDefault()
    const from = { y: event.clientY, height: drawer().height }
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) => setDrawer({ open: true, height: clamp(from.height + from.y - next.clientY) })
    const end = () => {
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("lostpointercapture", end)
      change(drawer())
    }
    handle.addEventListener("pointermove", move)
    handle.addEventListener("lostpointercapture", end)
  }
  const nudge = (event: KeyboardEvent) => {
    const by = { ArrowUp: 16, ArrowDown: -16 }[event.key]
    if (!by) return
    event.preventDefault()
    change({ open: true, height: clamp(drawer().height + by) })
  }

  return (
    <div data-vxs-part="browser-steps" style={{ height: drawer().open ? `${drawer().height}px` : "28px" }}>
      <Show when={drawer().open}>
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t("vxs.browser.steps.resize")}
          aria-valuemin={LIMITS.min}
          aria-valuemax={LIMITS.max}
          aria-valuenow={drawer().height}
          title={t("vxs.browser.steps.resizeTip")}
          data-slot="handle"
          onPointerDown={drag}
          onKeyDown={nudge}
        >
          <span />
        </div>
      </Show>
      <button
        type="button"
        data-slot="toggle"
        data-hover
        aria-expanded={drawer().open}
        aria-controls={drawer().open ? "vxs-browser-steps" : undefined}
        onClick={() => change({ ...drawer(), open: !drawer().open })}
      >
        <span data-slot="chevron">
          <UpGlyph />
        </span>
        <span data-slot="title">{t("vxs.browser.steps")}</span>
        <span data-slot="count">{steps().length}</span>
        <span data-slot="gap" />
        <span data-slot="latest">{latest()}</span>
      </button>
      <Show when={drawer().open}>
        <ol id="vxs-browser-steps" aria-label={t("vxs.browser.steps")} ref={setList}>
          <For each={steps()}>{(step, index) => <StepRow browser={props.browser} step={step} index={index()} />}</For>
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
