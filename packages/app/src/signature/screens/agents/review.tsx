// The Vectorscope review of an agent's workspace, under its card or row. The board draws the question and "Queued for
// Vectorscope"; the rest is what today's dashboard also shows (features/connect/directory-review.tsx), in the same strip.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { costLabel, destinationLabel, verdictLabel } from "@/features/connect/connect-model"
import { connectConsentDetails } from "@/features/connect/consent"
import { useDirectoryReview } from "@/features/connect/directory-review"
import type { DirectoryReviewTarget } from "@/features/connect/directory-review-controller"
import { DiamondGlyph } from "../../sidebar/glyphs"
import { Orbit } from "./parts"

export function AgentReview(props: DirectoryReviewTarget) {
  const language = useLanguage()
  const review = useDirectoryReview(props)
  const state = review.state
  const held = () => state.busy || state.phase !== "ready"
  const working = () => !!state.run && state.run.status !== "done"
  // The mark is set before the request leaves, so while it is under way nothing is unconfirmed yet.
  const uncertain = () => !!state.admissionUncertain && !state.busy
  const consumed = () => state.admissionAnswer?.code === "consumed"

  return (
    <Show when={review.available()}>
      <section
        data-vxs-agents="review"
        data-workspace-id={props.workspaceID}
        aria-label={language.t("vxs.agents.review")}
      >
        <Show when={state.permission}>
          {(request) => (
            <div role="group" aria-label={language.t("vxs.agents.review.approval")}>
              <div data-slot="heading">
                <span data-slot="needs" aria-hidden="true">
                  <DiamondGlyph size={10} />
                </span>
                {language.t("vxs.agents.review.required")}
              </div>
              <div data-slot="question">{language.t("vxs.agents.review.question")}</div>
              <Show when={connectConsentDetails(request())}>{(text) => <div data-slot="details">{text()}</div>}</Show>
              <div data-slot="actions">
                <VxsButton
                  kind="ghost"
                  size={24}
                  disabled={held()}
                  onClick={() => review.reply(request().id, "reject")}
                >
                  {language.t("vxs.agents.review.notNow")}
                </VxsButton>
                <VxsButton
                  kind="primary"
                  size={24}
                  disabled={held()}
                  onClick={() => review.reply(request().id, "once")}
                >
                  {language.t("vxs.agents.review.allow")}
                </VxsButton>
              </div>
            </div>
          )}
        </Show>
        <Show when={!state.permission && working()}>
          <div data-slot="line">
            <span data-slot="status" role="status">
              <span data-slot="running" aria-hidden="true">
                <Orbit size={10} />
              </span>
              {state.run?.progress?.message ?? language.t("vxs.agents.review.queued")}
            </span>
            <VxsButton kind="ghost" size={24} disabled={held()} onClick={() => review.cancel()}>
              {language.t("vxs.agents.review.cancel")}
            </VxsButton>
          </div>
        </Show>
        <Show when={!working() && state.run?.result}>
          {(result) => (
            <div data-slot="result">
              <div data-slot="heading" role="status">
                {verdictLabel(result())}
              </div>
              <p>{result().summary}</p>
              <p>
                {language.t("vxs.agents.review.sends", {
                  place: destinationLabel(result().sendsTo),
                  cost: costLabel(result()),
                })}
              </p>
              <For each={result().notes}>{(note) => <p>{note}</p>}</For>
              <For each={result().findings}>
                {(finding) => (
                  <div data-slot="finding">
                    <div data-slot="heading">
                      {finding.severity}: {finding.title}
                    </div>
                    <div data-slot="path">
                      {finding.path}
                      {finding.line ? `:${finding.line}` : ""}
                    </div>
                    <p data-slot="body">{finding.body}</p>
                  </div>
                )}
              </For>
              <Show when={result().findings.length}>
                <p>{language.t("vxs.agents.review.next")}</p>
              </Show>
            </div>
          )}
        </Show>
        <Show when={state.error}>
          <p role="alert">{state.error}</p>
        </Show>
        <Show when={consumed() && !working()}>
          <p role="status">{state.admissionAnswer?.message}</p>
        </Show>
        <Show when={uncertain()}>
          <p role="status">
            <Switch fallback={language.t("vxs.agents.review.unconfirmed")}>
              <Match when={state.admissionAnswer?.code === "pending"}>{state.admissionAnswer?.message}</Match>
              <Match when={consumed()}>{language.t("vxs.agents.review.lost")}</Match>
            </Switch>
          </p>
          <Show when={!consumed() && review.retryWarning()}>{(warning) => <p role="status">{warning()}</p>}</Show>
        </Show>
        {/* While the question waits, Allow and Not now are the only ways on, as on the board. */}
        <Show when={!state.permission && (!working() || state.admissionUncertain || state.error)}>
          <div data-slot="actions">
            <VxsButton kind="ghost" size={24} disabled={state.busy} onClick={() => review.refresh()}>
              {language.t("vxs.agents.review.refresh")}
            </VxsButton>
            {/* A consumed key whose marker another view replaced can only fail a retry here. */}
            <Show when={uncertain() && !consumed()}>
              <VxsButton kind="secondary" size={24} disabled={held()} onClick={() => review.start(true)}>
                {language.t("vxs.agents.review.retry")}
              </VxsButton>
            </Show>
            <Show when={!working()}>
              <VxsButton
                kind="secondary"
                size={24}
                disabled={held() || state.admissionUncertain}
                onClick={() => review.start()}
              >
                {language.t(
                  state.busy
                    ? "vxs.agents.review.starting"
                    : consumed()
                      ? "vxs.agents.review.again"
                      : "vxs.agents.review.start",
                )}
              </VxsButton>
            </Show>
          </div>
        </Show>
      </section>
    </Show>
  )
}
