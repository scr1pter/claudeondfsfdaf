import { createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { vxsDuration } from "@vectordevai/session-ui/signature/copy"
import { Orbit, StoppedGlyph } from "@vectordevai/session-ui/signature/tool-glyph"
import { useLanguage } from "@/context/language"
import type { SessionReview } from "@/features/vectorscope/session-reviews-model"
import { useShellBridge } from "@/signature/frame/shell-bridge"

/** A Vectorscope review in the conversation (FRAME 6.6): its row, or the note of a re-check that found nothing open. */
export function TimelineReviewRow(props: { review: SessionReview }) {
  const language = useLanguage()
  const bridge = useShellBridge()
  const detail = () => {
    if (props.review.state === "stopped") return language.t("vxs.chatReview.stopped")
    if (props.review.state === "unfinished") return language.t("vxs.chatReview.unfinished")
    if (props.review.findings === 0) return language.t("vxs.chatReview.none")
    if (props.review.findings === 1) return language.t("vxs.chatReview.finding")
    return language.t("vxs.chatReview.findings", { count: props.review.findings })
  }
  const title = () =>
    [
      language.t("vxs.chatReview.title"),
      ...(props.review.state === "done" ? [language.t("vxs.chatReview.ready")] : []),
      detail(),
    ].join(" · ")

  return (
    <Switch
      fallback={
        <button
          type="button"
          data-component="vxs-review-row"
          data-state={props.review.state}
          title={title()}
          onClick={() => bridge.open.vectorscope()}
        >
          <span data-slot="vxs-review-glyph">
            <Show
              when={props.review.state !== "done"}
              fallback={
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
                  <path
                    d="M3.9 6.1l1.4 1.4 2.8-2.9"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              }
            >
              <StoppedGlyph />
            </Show>
          </span>
          <span data-slot="vxs-review-title">{language.t("vxs.chatReview.title")}</span>
          <span data-slot="vxs-review-detail">{detail()}</span>
          <Chevron />
        </button>
      }
    >
      <Match when={props.review.state === "running"}>
        <button
          type="button"
          data-component="vxs-review-row"
          data-state="running"
          title={language.t("vxs.chatReview.title")}
          onClick={() => bridge.open.vectorscope()}
        >
          <span data-slot="vxs-review-head">
            <span data-slot="vxs-review-glyph">
              <Orbit />
            </span>
            <span data-slot="vxs-review-title">{language.t("vxs.chatReview.title")}</span>
            <span data-slot="vxs-review-time">
              <Elapsed since={props.review.startedAt} />
            </span>
            <Chevron />
          </span>
          <span data-slot="vxs-review-meta">
            {[
              language.t("vxs.chatReview.specialist"),
              language.t("vxs.chatReview.role"),
              ...(props.review.agents === 1 ? [language.t("vxs.chatReview.agent")] : []),
              ...(props.review.agents > 1 ? [language.t("vxs.chatReview.agents", { count: props.review.agents })] : []),
            ].join(" · ")}
          </span>
          <Show when={props.review.agents > 0}>
            <span data-slot="vxs-review-agents" aria-hidden="true">
              <For each={Array.from({ length: props.review.agents })}>
                {(_, index) => <span data-working={index() < props.review.working ? "" : undefined} />}
              </For>
            </span>
          </Show>
        </button>
      </Match>
      <Match when={props.review.recheck}>
        <div role="note" data-component="vxs-note">
          <span>{language.t("vxs.chatReview.rechecked")}</span>
        </div>
      </Match>
    </Switch>
  )
}

function Elapsed(props: { since: number }) {
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  return <>{vxsDuration(Math.max(0, now() - props.since))}</>
}

function Chevron() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      data-slot="vxs-review-chevron"
    >
      <path d="M9.5 6l6 6-6 6" />
    </svg>
  )
}
