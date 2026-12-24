// One finding of a review: what it is, how good the evidence behind it is, the code it is about, and what to do with
// it. Applying, asking, handing it to a workspace and dismissing are today's functions (features/pull-requests).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { REMEMBER_COPY, type ReviewFindingView } from "@/features/pull-requests/ai-review"
import { REMEMBER, REMEMBERED, rulesApi } from "@/features/pull-requests/finding-actions"
import { oneKey } from "@/utils/one-press"
import type { VxsKey } from "../../../i18n"
import { useFrameContext } from "../../../frame/frame-context"
import { CheckMark, CheckRing, ChevronRight, Diamond, Lens } from "../icons"
import type { VectorscopeState } from "../state"
import { ASK_BOX } from "./ask"
import { codeRead, type Evidence } from "./compare"
import { FindingActionRow, followFinding, Suggestion, Ticked } from "./finding-parts"

/** The seven characters a commit is named by. */
export const short = (head: string | undefined) => head?.slice(0, 7) ?? ""

export function EvidenceMark(props: { evidence: Evidence }) {
  return (
    <span data-vxs-part="vr-mark" data-evidence={props.evidence} aria-hidden="true">
      <Switch fallback={<span data-vxs-part="vs-ring" />}>
        <Match when={props.evidence === "checked"}>
          <CheckMark />
        </Match>
        <Match when={props.evidence === "stale"}>
          <Diamond size={10} />
        </Match>
      </Switch>
    </span>
  )
}

export function FixedTag(props: { tip: string }) {
  const language = useLanguage()
  return (
    <span data-vxs-part="vr-tag" title={props.tip}>
      <span data-vxs-part="vr-mark" data-evidence="checked" aria-hidden="true">
        <CheckRing />
      </span>
      {language.t("vxs.vectorscope.finding.fixed")}
    </span>
  )
}

export function FindingCard(props: {
  state: VectorscopeState
  finding: ReviewFindingView
  codeOpen: boolean
  onCode: (open: boolean) => void
}) {
  const language = useLanguage()
  const ctx = useFrameContext()
  const model = () => props.state.model
  const finding = () => props.finding
  const changes = () => model().review()?.pr === undefined
  const earlier = () => props.state.earlier()
  const readOnly = () => props.state.readOnly()
  const compared = () => props.state.comparison()
  const reason = () => model().dismissed()[finding().id]
  const severity = () => language.t(`vxs.vectorscope.finding.${finding().severity}`)
  const name = () =>
    language.t(reason() ? "vxs.vectorscope.finding.dismissed" : "vxs.vectorscope.finding", {
      severity: severity(),
      title: finding().title.replaceAll("`", ""),
    })
  let card: HTMLElement | undefined
  // Under an evidence filter the whole card goes, and that filter is what is left of it.
  const follow = (part: string) =>
    followFinding(
      () => card,
      part,
      () => document.querySelector('[data-vxs-vectorscope] [data-vxs-part="vr-evidence"] [aria-pressed="true"]'),
    )

  const evidence = () => compared()?.evidence(finding()) ?? (finding().verified ? "checked" : "missing")
  const evidenceTip = () => {
    const at = short(compared()?.readAt(finding()) ?? model().review()?.head)
    if (evidence() === "missing") return language.t("vxs.vectorscope.finding.missing.tip")
    if (evidence() === "checked")
      return changes()
        ? language.t("vxs.vectorscope.finding.checked.tipChanges")
        : language.t("vxs.vectorscope.finding.checked.tip", { head: at })
    return changes()
      ? language.t("vxs.vectorscope.finding.stale.tipChanges")
      : language.t("vxs.vectorscope.finding.stale.tip", { at, head: short(model().selected()?.headRefOid) })
  }
  const tag = () => (earlier() ? undefined : compared()?.tag(finding()))
  const tagTip = () => {
    if (tag() === "new") return language.t("vxs.vectorscope.finding.new.tip")
    return changes()
      ? language.t("vxs.vectorscope.finding.still.tipLast")
      : language.t("vxs.vectorscope.finding.still.tip", { head: short(compared()?.before) })
  }
  const place = () =>
    [
      ...(compared()?.carried(finding()) ? [language.t("vxs.vectorscope.finding.carried")] : []),
      ...(finding().place === "outside" ? [language.t("vxs.vectorscope.finding.outside")] : []),
      ...(finding().place === "elsewhere"
        ? [language.t(changes() ? "vxs.vectorscope.finding.elsewhere.changes" : "vxs.vectorscope.finding.elsewhere")]
        : []),
    ].join(" · ")

  const code = () =>
    props.state.shownRun()?.code?.[finding().id] ?? codeRead(finding().line, model().review()?.anchored[finding().id])
  const codeNote = () => {
    if (changes()) return language.t("vxs.vectorscope.finding.code.changes")
    const head = short(compared()?.readAt(finding()) ?? model().review()?.head)
    return language.t(
      compared()?.carried(finding()) ? "vxs.vectorscope.finding.code.since" : "vxs.vectorscope.finding.code.at",
      { head },
    )
  }
  const location = () => `${finding().path}:${finding().line}`

  const apply = () =>
    finding().apply && props.state.props.onApplyFix ? (model().applied()[finding().id] ?? "idle") : undefined
  // Today's rule: a finding on a pull request goes to the agent in the person's own checkout only once the
  // double-check confirmed it, and only while that checkout is what was reviewed.
  const askable = () => {
    if (!props.state.props.onAskAgent || model().review()?.checkout.mode !== "in-place") return undefined
    return finding().ask ? "on" : "off"
  }
  const dismiss = (why: string) => {
    void props.state.dismiss(finding(), why)
    follow("vr-undo")
  }

  return (
    <article
      ref={(el) => (card = el)}
      aria-label={name()}
      data-vxs-part="vr-finding"
      data-severity={finding().severity}
      data-dismissed={reason() ? "" : undefined}
    >
      <Show
        when={!reason()}
        fallback={
          <>
            <span data-vxs-part="vr-severity" aria-hidden="true" />
            <span data-vxs-part="vr-struck">
              <Ticked text={finding().title} />
            </span>
            <span data-vxs-part="vr-reason">
              {reason() === REMEMBER
                ? REMEMBER_COPY.saving
                : reason() === REMEMBERED
                  ? language.t("vxs.vectorscope.finding.remembered")
                  : reason()}
            </span>
            {/* Another window of Vector saved the rule, or this one before it was closed. */}
            <Show when={!readOnly() && !props.state.canRestore(finding().id)}>
              <span data-vxs-part="vs-note">{language.t("vxs.vectorscope.finding.rule")}</span>
            </Show>
            <Show when={!readOnly() && props.state.canRestore(finding().id)}>
              <VxsButton
                kind="ghost"
                size={24}
                data-vxs-part="vr-undo"
                onKeyDown={oneKey}
                onClick={() => {
                  model().restore(finding())
                  follow("vr-dismiss")
                }}
              >
                {language.t("vxs.vectorscope.finding.undo")}
              </VxsButton>
            </Show>
          </>
        }
      >
        <div data-vxs-part="vr-finding-head">
          <span data-vxs-part="vr-by" aria-hidden="true">
            <Lens size={14} />
          </span>
          <span data-vxs-part="vr-by-name">{language.t("vxs.vectorscope")}</span>
          <span data-vxs-part="vs-strip-dot" aria-hidden="true">
            ·
          </span>
          <span data-vxs-part="vr-word">
            <span data-vxs-part="vr-severity" aria-hidden="true" />
            {severity()}
          </span>
          <Show when={tag()}>
            {(value) => (
              <span data-vxs-part="vr-tag" data-tag={value()} title={tagTip()}>
                <span data-vxs-part="vr-tag-dot" aria-hidden="true" />
                {language.t(`vxs.vectorscope.finding.${value()}`)}
              </span>
            )}
          </Show>
          <span data-vxs-part="vs-gap" />
          <span data-vxs-part="vr-category">{finding().category}</span>
          <span data-vxs-part="vr-tag" data-evidence={evidence()} title={evidenceTip()}>
            <EvidenceMark evidence={evidence()} />
            {language.t(`vxs.vectorscope.finding.${evidence()}`)}
          </span>
        </div>

        <h5 data-vxs-part="vr-title">
          <Ticked text={finding().title} />
        </h5>

        <div data-vxs-part="vr-place">
          <Show when={code()} fallback={<span data-vxs-part="vr-location">{location()}</span>}>
            <button
              type="button"
              data-vxs-part="vr-location"
              aria-expanded={props.codeOpen}
              title={
                props.codeOpen
                  ? language.t("vxs.vectorscope.finding.code.hide")
                  : language.t("vxs.vectorscope.finding.code.show", { line: finding().line })
              }
              onClick={() => props.onCode(!props.codeOpen)}
            >
              <span>{location()}</span>
              <span data-vxs-part="vr-chevron" aria-hidden="true">
                <ChevronRight />
              </span>
            </button>
          </Show>
          <Show when={place()}>
            <span data-vxs-part="vs-note">{place()}</span>
          </Show>
        </div>

        <Show when={props.codeOpen && code()}>
          {(shown) => (
            <div data-vxs-part="vr-peek">
              {/* Long lines scroll, so the box takes the keyboard. */}
              <div data-vxs-part="vr-lines" role="region" aria-label={location()} tabindex="0">
                <For each={shown().lines}>
                  {(text, index) => {
                    const number = () => shown().from + index()
                    return (
                      <div data-anchor={number() >= shown().start && number() <= shown().end ? "" : undefined}>
                        <span>{number()}</span>
                        <span>{text || " "}</span>
                      </div>
                    )
                  }}
                </For>
              </div>
              <div data-vxs-part="vr-peek-foot">{codeNote()}</div>
            </div>
          )}
        </Show>

        <Show when={finding().body}>
          <p data-vxs-part="vr-body">
            <Ticked text={finding().body} />
          </p>
        </Show>

        <Show when={finding().fix}>{(fix) => <Suggestion fix={fix()} />}</Show>

        <Show when={!readOnly()}>
          <FindingActionRow
            changes={changes()}
            apply={apply()}
            onApply={() => void props.state.applyFix(finding())}
            ask={askable()}
            askBox={props.state.ask.open()?.finding.id === finding().id ? ASK_BOX : "closed"}
            onAsk={() =>
              props.state.ask.open()?.finding.id === finding().id
                ? props.state.ask.close()
                : props.state.ask.start(finding())
            }
            onWorkspace={
              props.state.thisComputer() && model().canFix() ? () => model().fixWithAgent(finding()) : undefined
            }
            remember={Boolean(props.state.thisComputer() && rulesApi() && props.state.repository())}
            onDismiss={dismiss}
          />
          <Show when={props.state.ask.sent(finding().id)}>
            {(task) => (
              <div data-vxs-part="vr-went" role="status">
                <span aria-hidden="true">
                  <CheckRing size={12} />
                </span>
                <span>{language.t("vxs.vectorscope.finding.sent")}</span>
                <span>{task().title}</span>
                <VxsButton
                  kind="ghost"
                  size={24}
                  title={language.t("vxs.vectorscope.finding.sent.tip", { title: task().title })}
                  onClick={() => ctx.navigate(task().path)}
                >
                  {language.t("vxs.vectorscope.finding.sent.open")}
                </VxsButton>
              </div>
            )}
          </Show>
        </Show>
      </Show>
    </article>
  )
}

export const severityKey = (severity: ReviewFindingView["severity"]) => `vxs.vectorscope.findings.${severity}` as VxsKey
