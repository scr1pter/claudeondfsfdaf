// One step, as the drawer beside the chat and the card of the full view both draw it.
import { Show } from "solid-js"
import type { BrowserController } from "./controller"
import { OrbitGlyph } from "./glyphs"
import type { BrowserStep } from "./steps"
import { toChat } from "./to-chat"

export function StepRow(props: { browser: BrowserController; step: BrowserStep; index: number }) {
  const t = props.browser.t
  const named = () => ({
    n: props.index + 1,
    label: props.browser.stepLabel(props.step),
    time: props.browser.stepTime(props.step),
  })
  const row = () => (
    <>
      <span data-slot="number">
        <Show when={props.step.running} fallback={<span>{props.index + 1}</span>}>
          <OrbitGlyph />
        </Show>
      </span>
      <span data-slot="thumb">
        <Show when={props.step.shot}>{(shot) => <img src={shot()} alt="" draggable={false} />}</Show>
      </span>
      <span data-slot="label">
        <span>
          {t(props.step.verb)}
          {props.step.target ? " " : ""}
        </span>
        <span data-slot="target">{props.step.target}</span>
      </span>
      <span data-slot="time">{props.browser.stepTime(props.step)}</span>
    </>
  )
  return (
    <li data-running={props.step.running ? "" : undefined} data-shot={props.step.shot ? "" : undefined}>
      <Show
        when={props.step.shot}
        fallback={
          <div data-slot="row" aria-current={props.step.running ? "step" : undefined}>
            {row()}
          </div>
        }
      >
        {(shot) => (
          <>
            <button
              type="button"
              data-slot="row"
              data-hover={props.step.running ? undefined : ""}
              aria-label={t("vxs.browser.steps.ariaOpen", named())}
              aria-current={props.step.running ? "step" : undefined}
              onClick={() => props.browser.openFilm(props.index)}
            >
              {row()}
            </button>
            <button
              type="button"
              data-slot="send"
              data-hover
              {...toChat(props.browser, "step", { title: t("vxs.browser.steps.sendTitle") })}
              onClick={() => props.browser.attach("step", shot(), `step-${props.index + 1}`)}
            >
              {t("vxs.browser.steps.send")}
            </button>
          </>
        )}
      </Show>
    </li>
  )
}
