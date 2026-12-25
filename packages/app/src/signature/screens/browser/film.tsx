// The screenshots at full size over the stage: one at a time, the strip of all of them under it. The page itself is
// hidden while this is open (controller `cover`), because it would paint over it.
import { Dialog } from "@kobalte/core/dialog"
import { useLayersAbove } from "@vectordevai/ui/context/dialog"
import { createMemo, createSignal, For, Show } from "solid-js"
import { browserRuns, surface } from "./control-store"
import type { BrowserController } from "./controller"
import { CrossGlyph, NextGlyph, PreviousGlyph } from "./glyphs"
import { toChat } from "./to-chat"

const HEADER = 44

export function BrowserFilm(props: { browser: BrowserController }) {
  const t = props.browser.t
  let panel: HTMLElement | undefined
  const shots = createMemo(() =>
    props.browser.steps().flatMap((step, index) => (step.shot ? [{ step, index, shot: step.shot }] : [])),
  )
  const at = createMemo(() => shots().findIndex((item) => item.index === props.browser.film()))
  const current = createMemo(() => shots()[at()])
  useLayersAbove({ panel: () => panel, open: () => !!current() })
  const move = (by: number) => {
    const next = shots()[at() + by]
    if (!next) return
    const pressed = document.activeElement
    props.browser.openFilm(next.index)
    // At the first and the last one its arrow goes off, and the keyboard would be on nothing.
    if (pressed instanceof HTMLButtonElement && pressed.disabled)
      panel?.querySelector<HTMLElement>('[data-slot="turn"]:not(:disabled)')?.focus({ preventScroll: true })
  }
  // In the full view they lie over the page alone and its rows stay in reach (board Browser B).
  const run = () => !surface() && browserRuns(props.browser.sessionKey)
  const [size, setSize] = createSignal<{ shot: string; text: string }>()
  const place = () => {
    const page = run() ? props.browser.viewport()?.parentElement?.getBoundingClientRect() : undefined
    if (page)
      return {
        left: `${page.left}px`,
        top: `${page.top}px`,
        right: "auto",
        bottom: "auto",
        width: `${page.width}px`,
        height: `${page.height}px`,
      }
    // The session's column, not the stage: the stage reaches under the sidebar.
    const stage = document.querySelector("[data-vxs-session-route]")?.getBoundingClientRect()
    return { left: `${stage?.left ?? 0}px`, top: `${(stage?.top ?? 0) + HEADER}px` }
  }
  return (
    <Dialog open={!!current()} onOpenChange={(open) => (open ? undefined : props.browser.closeFilm())}>
      <Dialog.Portal>
        <Show when={current()}>
          {(shown) => (
            <Dialog.Content
              ref={panel}
              data-vxs-browser-film
              data-run={run() ? "" : undefined}
              aria-modal="true"
              aria-label={t("vxs.browser.film")}
              aria-labelledby=""
              style={place()}
              onCloseAutoFocus={(event: Event) => {
                event.preventDefault()
                props.browser.leaveFilm()
              }}
              onKeyDown={(event: KeyboardEvent) => {
                if (event.key === "ArrowLeft") move(-1)
                if (event.key === "ArrowRight") move(1)
              }}
            >
              <div data-slot="bar">
                <span data-slot="count">
                  {t("vxs.browser.film.count", { n: shown().index + 1, total: props.browser.steps().length })}
                </span>
                <span data-slot="caption">
                  {[
                    props.browser.stepLabel(shown().step),
                    shown().step.where,
                    run() && size()?.shot === shown().shot ? size()?.text : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span data-slot="gap" />
                <button
                  type="button"
                  data-slot="send"
                  data-hover
                  {...toChat(props.browser, "film")}
                  onClick={() => {
                    if (props.browser.attach("film", shown().shot, `step-${shown().index + 1}`))
                      props.browser.closeFilm()
                  }}
                >
                  {t("vxs.browser.steps.send")}
                </button>
                <Dialog.CloseButton
                  data-slot="close"
                  data-hover
                  aria-label={t("vxs.browser.film.close")}
                  title={`${t("vxs.browser.film.close")}  esc`}
                >
                  <CrossGlyph />
                </Dialog.CloseButton>
              </div>
              <div data-slot="show">
                <button
                  type="button"
                  data-slot="turn"
                  data-hover
                  disabled={at() <= 0}
                  aria-label={t("vxs.browser.film.previous")}
                  onClick={() => move(-1)}
                >
                  <PreviousGlyph />
                </button>
                <div data-slot="frame">
                  <img
                    src={shown().shot}
                    alt={props.browser.stepLabel(shown().step)}
                    draggable={false}
                    onLoad={(event) =>
                      setSize({
                        shot: shown().shot,
                        text: `${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`,
                      })
                    }
                  />
                </div>
                <button
                  type="button"
                  data-slot="turn"
                  data-hover
                  disabled={at() >= shots().length - 1}
                  aria-label={t("vxs.browser.film.next")}
                  onClick={() => move(1)}
                >
                  <NextGlyph />
                </button>
              </div>
              <div role="group" aria-label={t("vxs.browser.film.all")} data-slot="strip">
                <For each={shots()}>
                  {(item) => {
                    const label = () =>
                      t("vxs.browser.film.step", { n: item.index + 1, label: props.browser.stepLabel(item.step) })
                    return (
                      <button
                        type="button"
                        aria-label={label()}
                        title={label()}
                        aria-current={item.index === shown().index}
                        onClick={() => props.browser.openFilm(item.index)}
                      >
                        <img src={item.shot} alt="" draggable={false} />
                      </button>
                    )
                  }}
                </For>
              </div>
            </Dialog.Content>
          )}
        </Show>
      </Dialog.Portal>
    </Dialog>
  )
}
