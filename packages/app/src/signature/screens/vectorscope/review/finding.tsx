// One finding of a review: what it is, how good the evidence behind it is, the code it is about, and what to do with
// it. Applying, asking, handing it to a workspace and dismissing are today's functions (features/pull-requests).
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuGroup,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { REMEMBER_COPY, type ReviewFindingView } from "@/features/pull-requests/ai-review"
import { DISMISS_REASONS, REMEMBER, REMEMBERED, rulesApi } from "@/features/pull-requests/pull-requests"
import type { VxsKey } from "../../../i18n"
import {
  Check,
  CheckMark,
  CheckRing,
  ChevronRight,
  Comment,
  Diamond,
  Lens,
  Orbit,
  Rules,
  Wand,
  Workspace,
} from "../icons"
import type { VectorscopeState } from "../state"
import { codeRead, type Evidence } from "./compare"

/** The seven characters a commit is named by. */
export const short = (head: string | undefined) => head?.slice(0, 7) ?? ""

/** Text a reviewer wrote, with its `code` set apart. */
export function Ticked(props: { text: string }) {
  return (
    <For each={props.text.split("`")}>
      {(part, index) =>
        index() % 2 ? (
          <code data-vxs-part="vr-code">{part}</code>
        ) : (
          <Show when={part}>{(text) => <span>{text()}</span>}</Show>
        )
      }
    </For>
  )
}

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
  // The card changes its shape, so the button that was pressed is gone: the keyboard goes on from the one in its place.
  // Under an evidence filter the whole card goes, and that filter is what is left of it. A person who has gone on to
  // something else by then stays there.
  const follow = (part: string) =>
    requestAnimationFrame(() => {
      const at = document.activeElement
      if (at && at !== document.body && !card?.contains(at) && !at.closest('[role="menu"]')) return
      const next = card?.isConnected
        ? card.querySelector<HTMLElement>(`[data-vxs-part="${part}"]`)
        : document.querySelector<HTMLElement>(
            '[data-vxs-vectorscope] [data-vxs-part="vr-evidence"] [aria-pressed="true"]',
          )
      next?.focus({ preventScroll: true })
    })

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
              <Show when={reason() === REMEMBER || reason() === REMEMBERED}>
                <Rules />
              </Show>
              {reason() === REMEMBER ? REMEMBER_COPY.saving : reason()}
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

        <Show when={finding().fix}>
          {(fix) => (
            <div data-vxs-part="vr-suggestion">
              <div>{language.t("vxs.vectorscope.finding.suggestion")}</div>
              <div role="region" aria-label={language.t("vxs.vectorscope.finding.suggestion")} tabindex="0">
                <For each={fix().removed}>{(line) => <div data-del="">−{line}</div>}</For>
                <For each={fix().added}>{(line) => <div data-add="">+{line}</div>}</For>
              </div>
            </div>
          )}
        </Show>

        <Show when={!readOnly()}>
          <Show when={apply() === "changed" || apply() === "failed"}>
            <p data-vxs-part="vr-apply-note" role="status">
              {language.t(
                apply() === "changed" ? "vxs.vectorscope.finding.moved" : "vxs.vectorscope.finding.applyFailed",
              )}
            </p>
          </Show>
          <div data-vxs-part="vr-actions">
            <Show when={apply()}>
              {(status) => (
                <>
                  <VxsButton
                    kind={status() === "applied" ? "secondary" : "primary"}
                    data-vxs-part="vr-apply"
                    data-status={status()}
                    aria-disabled={status() === "applying" || status() === "applied" ? "true" : undefined}
                    title={language.t("vxs.vectorscope.finding.apply.tip")}
                    onClick={() => void props.state.applyFix(finding())}
                  >
                    <Switch fallback={<Wand />}>
                      <Match when={status() === "applying"}>
                        <Orbit />
                      </Match>
                      <Match when={status() === "applied"}>
                        <Check size={12} stroke={2.25} />
                      </Match>
                    </Switch>
                    {language.t(
                      status() === "applying"
                        ? "vxs.vectorscope.finding.applying"
                        : status() === "applied"
                          ? "vxs.vectorscope.finding.applied"
                          : "vxs.vectorscope.finding.apply",
                    )}
                  </VxsButton>
                  <Show when={status() === "applied"}>
                    <span data-vxs-part="vs-note" role="status">
                      {language.t("vxs.vectorscope.finding.applied.note")}
                    </span>
                  </Show>
                </>
              )}
            </Show>
            <Show when={askable()}>
              {(can) => (
                <VxsButton
                  data-vxs-part="vr-ask"
                  aria-disabled={can() === "off" ? "true" : undefined}
                  title={language.t(
                    can() === "off" ? "vxs.vectorscope.finding.ask.off" : "vxs.vectorscope.finding.ask.tip",
                  )}
                  onClick={() => {
                    if (can() === "on") model().askAgent(finding())
                  }}
                >
                  <Comment />
                  {language.t("vxs.vectorscope.finding.ask")}
                </VxsButton>
              )}
            </Show>
            <Show when={model().canFix()}>
              <VxsButton
                data-vxs-part="vr-workspace"
                title={language.t("vxs.vectorscope.finding.workspace.tip")}
                onClick={() => model().fixWithAgent(finding())}
              >
                <Workspace />
                {language.t("vxs.vectorscope.finding.workspace")}
              </VxsButton>
            </Show>
            <span data-vxs-part="vs-gap" />
            <VxsMenu placement="top-end" modal={false}>
              <VxsMenuTrigger as={VxsButton} kind="ghost" data-vxs-part="vr-dismiss">
                {language.t("vxs.vectorscope.finding.dismiss")}
              </VxsMenuTrigger>
              <VxsMenuContent
                width={240}
                label={language.t("vxs.vectorscope.finding.dismiss.menu")}
                data-vxs-vectorscope-surface
                data-vxs-part="vr-dismiss-menu"
              >
                <VxsMenuGroup>
                  <VxsMenuHeading>
                    {language.t(
                      changes()
                        ? "vxs.vectorscope.finding.dismiss.note.changes"
                        : "vxs.vectorscope.finding.dismiss.note",
                    )}
                  </VxsMenuHeading>
                  <For each={[...DISMISS_REASONS, changes() ? "Won't fix now" : "Won't fix in this pull request"]}>
                    {(why) => <VxsMenuItem onSelect={() => dismiss(why)}>{why}</VxsMenuItem>}
                  </For>
                </VxsMenuGroup>
                <Show when={rulesApi() && props.state.repository()}>
                  <VxsMenuSeparator />
                  <VxsMenuItem data-lines="" icon={<Rules size={14} />} onSelect={() => dismiss(REMEMBER)}>
                    <span>{REMEMBER}</span>
                    <span>{REMEMBER_COPY.hint}</span>
                  </VxsMenuItem>
                </Show>
              </VxsMenuContent>
            </VxsMenu>
          </div>
        </Show>
      </Show>
    </article>
  )
}

export const severityKey = (severity: ReviewFindingView["severity"]) => `vxs.vectorscope.findings.${severity}` as VxsKey
