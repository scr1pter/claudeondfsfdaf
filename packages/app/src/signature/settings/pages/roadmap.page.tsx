// Settings › Roadmap vote (Settings-More page=roadmap). The requests, their checks and the words for dates and
// refusals are today's (components/settings-v2/use-roadmap-vote.ts and roadmap-model.ts); vectordev.ai decides who may vote.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createMemo, For, Show } from "solid-js"
import { createRoadmapVote } from "@/components/settings-v2/use-roadmap-vote"
import {
  ballotLine,
  choiceTitle,
  nominationReady,
  refusalText,
  resultsLine,
  ROADMAP_DETAIL_MAX,
  ROADMAP_TITLE_MAX,
  totalShare,
} from "@/components/settings-v2/roadmap-model"
import { sampleRoadmapAsk, signatureSample } from "../../data/sample"
import { usePlatform } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage, SettingsSection } from "../parts"
import { settingsEntry } from "../search-index"
import "./roadmap.page.css"

function RoadmapPage() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const sample = signatureSample().roadmap
  const page = createRoadmapVote(() => (sample ? sampleRoadmapAsk(sample) : platform.vectorAccount?.roadmap))
  const format = ModelPlanStatus.formatDate
  const vote = async () => {
    if (await page.vote()) showVxsToast({ variant: "pill", title: ctx.t("vxs.settings.roadmap.voteIn") })
  }

  // A radio group is one Tab stop; the arrows move inside it and pick.
  const arrows = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')]
    const next = radios[(radios.indexOf(event.target as HTMLButtonElement) + step + radios.length) % radios.length]
    next?.focus()
    next?.click()
  }

  return (
    <SettingsPage
      eyebrow={ctx.t("vxs.settings.roadmap.eyebrow")}
      title={ctx.t("vxs.settings.roadmap.title")}
      subtitle={ctx.t("vxs.settings.roadmap.subtitle")}
    >
      <Show when={page.loading()}>
        <p data-vxs-roadmap="note" role="status">
          {ctx.t("vxs.settings.roadmap.loading")}
        </p>
      </Show>
      <Show when={page.error()}>
        {(message) => (
          <p data-vxs-roadmap="error" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <Show when={page.roadmap()}>
        {(current) => (
          <>
            <SettingsSection
              title="vxs.settings.roadmap.ballot"
              body="plain"
              description={current().ballot ? ballotLine(current().ballot!, format) : undefined}
            >
              <Show
                when={current().ballot}
                fallback={<p data-vxs-roadmap="note">{ctx.t("vxs.settings.roadmap.ballot.none")}</p>}
              >
                {(open) => (
                  <>
                    <div
                      data-vxs-roadmap="options"
                      role="radiogroup"
                      onKeyDown={arrows}
                      aria-label={ctx.t("vxs.settings.roadmap.ballot.label")}
                    >
                      <For each={open().candidates}>
                        {(candidate) => (
                          <button
                            type="button"
                            role="radio"
                            aria-checked={page.choice() === candidate.id}
                            tabIndex={(page.choice() ?? open().candidates[0]?.id) === candidate.id ? 0 : -1}
                            disabled={!current().vote.allowed || !open().open || page.busy()}
                            onClick={() => page.setPicked(candidate.id)}
                          >
                            <span data-part="ring" aria-hidden="true">
                              <span data-part="dot" />
                            </span>
                            <span data-part="words">
                              <span data-part="line">
                                <span data-part="title">{candidate.title}</span>
                                <Show when={open().choice === candidate.id}>
                                  <span data-part="badge">{ctx.t("vxs.settings.roadmap.yours")}</span>
                                </Show>
                              </span>
                              <Show when={candidate.detail}>
                                {(about) => <span data-part="detail">{about()}</span>}
                              </Show>
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                    <Show
                      when={current().vote.allowed}
                      fallback={<p data-vxs-roadmap="note">{refusalText(current().vote.reason)}</p>}
                    >
                      <Show when={open().open}>
                        <div data-vxs-roadmap="actions">
                          <VxsButton
                            kind="primary"
                            disabled={!page.canVote() || page.busy()}
                            onClick={() => void vote()}
                          >
                            {ctx.t(open().choice ? "vxs.settings.roadmap.change" : "vxs.settings.roadmap.vote")}
                          </VxsButton>
                        </div>
                      </Show>
                    </Show>
                  </>
                )}
              </Show>
            </SettingsSection>

            <Show when={current().results}>
              {(closed) => {
                const winner = createMemo(() => {
                  const current = closed()
                  if (current.published && current.tied && !current.winner) return ctx.t("vxs.settings.roadmap.tied")
                  return resultsLine(current)
                })
                return (
                  <SettingsSection
                    title="vxs.settings.roadmap.results"
                    description={ctx.t("vxs.settings.roadmap.closed", { date: format(closed().closedAt) })}
                  >
                    <div data-vxs-roadmap="results">
                      <For each={closed().published ? closed().totals : []}>
                        {(total) => {
                          const share = () => totalShare(total, closed().counted)
                          return (
                            <div data-part="total">
                              <span data-part="title">{total.title}</span>
                              <span
                                data-part="bar"
                                role="img"
                                aria-label={ctx.t("vxs.settings.roadmap.share", {
                                  title: total.title,
                                  percent: share(),
                                })}
                              >
                                <span style={{ width: `${share()}%` }} />
                              </span>
                              <span data-part="percent">{share()}%</span>
                            </div>
                          )
                        }}
                      </For>
                      <Show when={winner()}>{(line) => <p data-part="result">{line()}</p>}</Show>
                      <Show when={choiceTitle(closed())}>
                        {(title) => <p data-part="result">{ctx.t("vxs.settings.roadmap.voted", { title: title() })}</p>}
                      </Show>
                      <p data-part="free">{ctx.t("vxs.settings.roadmap.free")}</p>
                    </div>
                  </SettingsSection>
                )
              }}
            </Show>

            <Show when={current().nominate.allowed || current().nominate.nomination}>
              <SettingsSection
                title="vxs.settings.roadmap.nominate"
                description={ctx.t("vxs.settings.roadmap.nominate.text")}
              >
                <div data-vxs-roadmap="form">
                  <Show
                    when={current().nominate.nomination}
                    fallback={
                      <>
                        <label for="vxs-nominate-title">{ctx.t("vxs.settings.roadmap.feature")}</label>
                        <input
                          id="vxs-nominate-title"
                          type="text"
                          autocomplete="off"
                          maxLength={ROADMAP_TITLE_MAX}
                          value={page.title()}
                          onInput={(event) => page.setTitle(event.currentTarget.value)}
                        />
                        <label for="vxs-nominate-detail">{ctx.t("vxs.settings.roadmap.detail")}</label>
                        <textarea
                          id="vxs-nominate-detail"
                          rows={3}
                          maxLength={ROADMAP_DETAIL_MAX}
                          value={page.detail()}
                          onInput={(event) => page.setDetail(event.currentTarget.value)}
                        />
                        <div data-vxs-roadmap="actions">
                          <VxsButton
                            kind="primary"
                            disabled={page.busy() || !nominationReady(page.title(), page.detail())}
                            onClick={() => void page.nominate()}
                          >
                            {ctx.t("vxs.settings.roadmap.send")}
                          </VxsButton>
                        </div>
                      </>
                    }
                  >
                    {(nomination) => (
                      <p data-vxs-roadmap="note" role="status">
                        {ctx.t("vxs.settings.roadmap.sent", { title: nomination().title })}
                      </p>
                    )}
                  </Show>
                </div>
              </SettingsSection>
            </Show>
          </>
        )}
      </Show>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("roadmap"),
  component: RoadmapPage,
  search: [
    { section: "vxs.settings.roadmap.ballot", keywords: ["vote", "features"] },
    { section: "vxs.settings.roadmap.results", keywords: ["votes", "winner"] },
    { section: "vxs.settings.roadmap.nominate", keywords: ["idea", "suggest", "request"] },
  ],
})
