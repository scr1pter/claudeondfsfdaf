import { createEffect, Match, on, Show, Switch } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { StateGlyph } from "./glyph"
import type { PaneModel } from "./pane"
import { stepText } from "./step"

/** Who has the device: Vector, the person, or Vector waiting for an answer in the chat. */
export function SimulatorBars(props: { model: PaneModel }) {
  const t = props.model.ctx.t
  const act = props.model.sim.act
  let root: HTMLDivElement | undefined
  // Taking over and giving back swap the bar under the pressed button; the focus goes to the button that undoes it.
  let held = false
  createEffect(
    on(props.model.view, () => {
      if (!held) return
      held = false
      root?.querySelector("button")?.focus({ preventScroll: true })
    }),
  )
  const swap = (input: "take_over" | "give_back") => {
    held = true
    void act({ do: input }).then((ok) => {
      if (!ok) held = false
    })
  }
  const step = () => {
    const text = stepText(props.model.sim.snapshot()?.lease?.step)
    return text && t(text.key, text.params)
  }
  const Stop = () => (
    <button
      type="button"
      data-slot="stop"
      aria-label={t("vxs.simulator.stop")}
      title={`${t("vxs.simulator.stop.tip")}  esc`}
      onClick={() => props.model.stop()}
    >
      <span aria-hidden="true" />
    </button>
  )

  return (
    <Switch>
      <Match when={props.model.view() === "driving"}>
        <div ref={root} data-part="bar" data-kind="driving">
          <span data-slot="glyph">
            <StateGlyph kind="running" size={12} />
          </span>
          <span data-slot="text" role="status">
            {t("vxs.simulator.using")}
            <Show when={step()}>
              {(text) => (
                <>
                  {" · "}
                  <span data-slot="step">{text()}</span>
                </>
              )}
            </Show>
          </span>
          <VxsButton kind="secondary" size={22} onClick={() => swap("take_over")}>
            {t("vxs.simulator.takeOver")}
          </VxsButton>
          <Stop />
        </div>
      </Match>
      <Match when={props.model.view() === "control"}>
        <div ref={root} data-part="bar" data-kind="control">
          <span data-slot="glyph">
            <StateGlyph kind="paused" size={12} />
          </span>
          <span data-slot="text" role="status">
            {t("vxs.simulator.control")}
          </span>
          <VxsButton kind="primary" size={22} data-slot="give" onClick={() => swap("give_back")}>
            {t("vxs.simulator.giveBack")}
          </VxsButton>
          <Stop />
        </div>
      </Match>
      <Match when={props.model.view() === "permission"}>
        <div ref={root} data-part="bar" data-kind="waiting">
          <span data-slot="glyph">
            <StateGlyph kind="needs" size={12} />
          </span>
          <span data-slot="text" role="status">
            {t("vxs.simulator.waiting")}
            {" · "}
            <span data-slot="step">{t("vxs.simulator.waiting.ask")}</span>
          </span>
          <VxsButton
            kind="secondary"
            size={22}
            onClick={() =>
              document.querySelector<HTMLElement>('[data-vxs-composer="permission"] button:not(:disabled)')?.focus()
            }
          >
            {t("vxs.simulator.review")}
          </VxsButton>
        </div>
      </Match>
    </Switch>
  )
}
