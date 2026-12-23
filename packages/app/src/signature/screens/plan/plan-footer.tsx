// The bar under the plan: what state it is in, and what the person can do about it.
import { Plan } from "@vectordevai/core/session/plan"
import type { SessionPlan } from "@vectordevai/schema/session-plan"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton, type VxsButtonKind } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { createSignal, Match, onCleanup, Show, Switch, type JSX } from "solid-js"
import { formatDuration } from "@/features/background-tasks/subagent-model"
import { useFrameContext } from "../../frame/frame-context"
import type { PlanActions } from "./plan-actions"
import { DoneGlyph, OrbitGlyph, StopGlyph } from "./plan-glyphs"
import type { UsePlan } from "./use-plan"
import type { PlanDrafts } from "./use-plan-drafts"

/** A button that can be off for a reason: it keeps its place in the tab order and says why. */
function Action(props: {
  kind: VxsButtonKind
  action: string
  /** Why it is off. */
  off?: string
  busy?: boolean
  tip?: string
  onPress(): void
  children: JSX.Element
}) {
  return (
    <VxsTooltip label={props.off ?? props.tip} disabled={!props.off && !props.tip} placement="top">
      <VxsButton
        kind={props.kind}
        data-plan-action={props.action}
        aria-disabled={props.off || props.busy ? true : undefined}
        onClick={() => {
          if (!props.off && !props.busy) props.onPress()
        }}
      >
        {props.children}
      </VxsButton>
    </VxsTooltip>
  )
}

function Elapsed(props: { step: number; total: number; since?: number }) {
  const ctx = useFrameContext()
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  return (
    <span data-slot="say" data-tone="quiet">
      {ctx.t("vxs.plan.footer.running", {
        step: props.step,
        total: props.total,
        time: formatDuration(props.since === undefined ? undefined : now() - props.since),
      })}
    </span>
  )
}

export function PlanFooter(props: {
  plan: UsePlan
  actions: PlanActions
  drafts: PlanDrafts
  /** Vector cannot be reached. */
  offline?: string
  /** No model can answer. */
  noModel?: string
  /** An earlier version is on screen, by its number. */
  viewing?: number
  onLatest(): void
  onStartEdit(): void
  onEndEdit(): void
  onSaveEdit(): void
  onShowInChat(messageID: string): void
  onReview(): void
}) {
  const ctx = useFrameContext()
  const view = props.plan.view
  const total = () => view().plan?.steps.length ?? 0
  const at = () => (view().plan?.steps.findIndex((step) => step.id === view().current) ?? -1) + 1
  const comments = () => Object.keys(props.plan.comments()).length
  const count = (key: "vxs.plan.footer.send" | "vxs.plan.footer.done", number: number, more = {}) =>
    ctx.t(`${key}.${number === 1 ? "one" : "other"}`, { count: number, ...more })
  const agent = () => props.offline ?? props.noModel
  const full = () => props.actions.mode() === "full"

  return (
    <Switch>
      <Match when={props.viewing}>
        {(number) => (
          <>
            <span data-slot="say" data-tone="quiet">
              {ctx.t("vxs.plan.version.viewing", { number: number() })}
            </span>
            <Action kind="secondary" action="latest" onPress={props.onLatest}>
              {ctx.t("vxs.plan.version.back")}
            </Action>
          </>
        )}
      </Match>
      <Match when={props.drafts.editing()}>
        <Show
          when={props.drafts.newer()}
          fallback={
            <Show
              when={props.drafts.problem()}
              fallback={
                <span data-slot="say" data-tone="quiet">
                  {ctx.t("vxs.plan.footer.editing")}
                </span>
              }
            >
              {(problem) => (
                <span role="alert" data-slot="say" data-tone="plain">
                  {problem().text}
                </span>
              )}
            </Show>
          }
        >
          <span role="alert" data-slot="say" data-tone="plain">
            {ctx.t("vxs.plan.edit.newer")}
          </span>
        </Show>
        <Action kind="ghost" action="cancel" onPress={props.onEndEdit}>
          {ctx.t("vxs.plan.footer.cancel")}
        </Action>
        <Show when={!props.drafts.newer()}>
          <Action kind="primary" action="save" off={props.offline} busy={props.actions.pending()} onPress={props.onSaveEdit}>
            {ctx.t("vxs.plan.footer.save")}
          </Action>
        </Show>
      </Match>
      <Match when={view().state === "drafting"}>
        <span aria-hidden="true" data-slot="glyph" data-tone="running">
          <OrbitGlyph size={10} />
        </span>
        <span data-slot="say" data-tone="quiet">
          {ctx.t("vxs.plan.footer.drafting")}
        </span>
      </Match>
      <Match when={view().state === "ready"}>
        <span data-slot="run-in">
          <span data-slot="label">{ctx.t("vxs.plan.footer.runIn")}</span>
          <VxsMenu placement="top-start" gutter={6}>
            <VxsMenuTrigger
              type="button"
              data-component="vxs-plan-mode"
              data-mode={props.actions.mode()}
              aria-label={ctx.t("vxs.plan.footer.runInMode", {
                mode: ctx.t(full() ? "vxs.plan.footer.full" : "vxs.plan.footer.manual"),
              })}
            >
              <span aria-hidden="true" data-slot="dot" />
              {ctx.t(full() ? "vxs.plan.footer.full" : "vxs.plan.footer.manual")}
              <span aria-hidden="true" data-slot="chevron">
                <VxsIcon name="chevron-down" size={12} />
              </span>
            </VxsMenuTrigger>
            <VxsMenuContent width={248} label={ctx.t("vxs.plan.footer.runIn")} data-vxs-plan-surface="">
              <VxsMenuRadioGroup
                value={props.actions.mode()}
                onChange={(value) => props.actions.setMode(value as SessionPlan.Mode)}
              >
                <ModeRow value="manual" />
                <ModeRow value="full" />
              </VxsMenuRadioGroup>
            </VxsMenuContent>
          </VxsMenu>
        </span>
        <span data-slot="space" />
        <Action
          kind="ghost"
          action="keep"
          off={comments() > 0 ? agent() : props.offline}
          busy={props.actions.pending()}
          tip={ctx.t("vxs.plan.footer.keepTip")}
          onPress={() => void props.actions.keepPlanning()}
        >
          {comments() > 0 ? count("vxs.plan.footer.send", comments()) : ctx.t("vxs.plan.footer.keep")}
        </Action>
        <Action kind="secondary" action="edit" off={props.offline} busy={props.actions.pending()} onPress={props.onStartEdit}>
          {ctx.t("vxs.plan.footer.edit")}
        </Action>
        <Action
          kind="primary"
          action="approve"
          off={agent()}
          busy={props.actions.pending()}
          tip={full() ? ctx.t("vxs.plan.footer.fullTip") : undefined}
          onPress={() => void props.actions.approve()}
        >
          {ctx.t("vxs.plan.footer.approve")}
        </Action>
      </Match>
      <Match when={view().state === "running"}>
        <Elapsed step={at()} total={total()} since={view().approved?.at} />
        <Show when={view().approved}>
          {(approved) => (
            <Action kind="ghost" action="show" onPress={() => props.onShowInChat(approved().messageID)}>
              {ctx.t("vxs.plan.footer.show")}
            </Action>
          )}
        </Show>
      </Match>
      <Match when={view().state === "done"}>
        <span aria-hidden="true" data-slot="glyph" data-tone="done">
          <DoneGlyph size={12} />
        </span>
        <span data-slot="say" data-tone="strong">
          {count("vxs.plan.footer.done", view().changed.length, { done: Plan.done(view()), total: total() })}
        </span>
        <Action kind="secondary" action="review" onPress={props.onReview}>
          {ctx.t("vxs.plan.footer.review")}
        </Action>
        <Action kind="ghost" action="new" off={props.offline} busy={props.actions.pending()} onPress={() => void props.actions.discard()}>
          {ctx.t("vxs.plan.footer.new")}
        </Action>
      </Match>
      <Match when={view().state === "stopped"}>
        <span aria-hidden="true" data-slot="glyph">
          <StopGlyph size={12} />
        </span>
        <span data-slot="say" data-tone="plain">
          {ctx.t("vxs.plan.footer.stopped", { step: at(), total: total() })}
        </span>
        <Action kind="ghost" action="new" off={props.offline} busy={props.actions.pending()} onPress={() => void props.actions.discard()}>
          {ctx.t("vxs.plan.footer.new")}
        </Action>
        <Action
          kind="secondary"
          action="continue"
          off={agent()}
          busy={props.actions.pending()}
          tip={ctx.t("vxs.plan.footer.continueTip", { step: at() })}
          onPress={() => void props.actions.resume()}
        >
          {ctx.t("vxs.plan.footer.continue")}
        </Action>
      </Match>
    </Switch>
  )
}

function ModeRow(props: { value: SessionPlan.Mode }) {
  const ctx = useFrameContext()
  return (
    <VxsMenuRadioItem
      value={props.value}
      data-row="described"
      icon={<span data-slot="dot" style={{ "--vxs-chip-dot": `var(--vxs-dot-${props.value === "full" ? "full" : "neutral"})` }} />}
    >
      <span data-slot="name">{ctx.t(`vxs.plan.footer.${props.value}`)}</span>
      <span data-slot="about">{ctx.t(`vxs.plan.footer.${props.value}About`)}</span>
    </VxsMenuRadioItem>
  )
}
