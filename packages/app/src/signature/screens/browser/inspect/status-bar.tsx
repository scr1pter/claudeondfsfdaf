// The bar under row 2 in Inspect: who is using the page, and the buttons that change it. The plain page has the same
// ones in row 2 itself, where Inspect's device sizes stand.
import { Match, Show, Switch } from "solid-js"
import type { BrowserController } from "../controller"
import { NeedsGlyph, OrbitGlyph, PausedGlyph } from "../glyphs"

export function StatusBar(props: { browser: BrowserController; stopTitle: string; onReview(): void }) {
  const t = props.browser.t
  const phase = () => props.browser.phase()
  const paused = () => phase() === "control" || props.browser.held()
  // The step, after "Vector is using this tab ·", stands out from what leads up to it.
  const parts = () => {
    const text = props.browser.who()
    const at = paused() ? -1 : text.indexOf(" · ")
    return at < 0 ? { lead: text, step: "" } : { lead: text.slice(0, at + 3), step: text.slice(at + 3) }
  }
  return (
    <div
      role="group"
      aria-label={t("vxs.browser.who")}
      data-vxs-part="inspect-status"
      data-line={phase() === "driving" && !paused() ? "drive" : "control"}
    >
      <span data-slot="glyph" data-tone={phase() === "waiting" ? "needs" : paused() ? "paused" : "drive"}>
        <Switch fallback={<OrbitGlyph />}>
          <Match when={phase() === "waiting"}>
            <NeedsGlyph />
          </Match>
          <Match when={paused()}>
            <PausedGlyph />
          </Match>
        </Switch>
      </span>
      <span role="status" data-slot="said" title={props.browser.who()}>
        {parts().lead}
        <span>{parts().step}</span>
      </span>
      <Switch>
        <Match when={phase() === "waiting"}>
          <button
            type="button"
            data-slot="bordered"
            data-hover
            title={t("vxs.browser.review.title")}
            onClick={() => props.onReview()}
          >
            {t("vxs.browser.review")}
          </button>
        </Match>
        <Match when={phase() === "control"}>
          <button
            type="button"
            data-slot="primary"
            title={t("vxs.browser.giveBack.title")}
            disabled={props.browser.giving()}
            onClick={props.browser.giveBack}
          >
            {t("vxs.browser.giveBack")}
          </button>
        </Match>
        <Match when={props.browser.blank()}>
          <button
            type="button"
            data-slot="plain"
            data-hover
            title={t("vxs.browser.show.title")}
            onClick={props.browser.showAgentTab}
          >
            {t("vxs.inspect.show")}
          </button>
        </Match>
        <Match when={phase() === "driving"}>
          <button
            type="button"
            data-slot="bordered"
            data-hover
            title={t("vxs.browser.takeOver.title")}
            onClick={props.browser.takeOver}
          >
            {t("vxs.browser.takeOver")}
          </button>
        </Match>
      </Switch>
      <Show when={phase() !== "waiting"}>
        <button
          type="button"
          data-slot="end"
          data-hover
          aria-label={t("vxs.browser.stop")}
          title={props.stopTitle}
          onClick={props.browser.stop}
        >
          <span data-slot="stop" />
        </button>
      </Show>
    </div>
  )
}
