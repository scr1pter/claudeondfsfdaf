// What the conversation says about the plan: a row where a version was written, one where it was approved, and one
// where the run was stopped. An edit is an ordinary message. The steps themselves show in the pane, not here.
import { Plan } from "@vectordevai/core/session/plan"
import { getFilename } from "@vectordevai/core/util/path"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import type { Part } from "@vectordevai/sdk/v2"
import { BasicTool } from "@vectordevai/session-ui/basic-tool"
import { ToolRegistry } from "@vectordevai/session-ui/message-part"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { Option } from "effect"
import { createMemo, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { useSignature } from "@/signature/flag"
import { LiveOrbit } from "@/signature/header/live-popover"
import { askedPlanFile } from "./plan-links"
import { plural, shownPlan } from "./plan-shown"

function Row(props: { kind: string; glyph: JSX.Element; name: string; text?: string }) {
  return (
    <div data-vxs-plan="row" data-kind={props.kind}>
      <span data-slot="glyph" aria-hidden="true">
        {props.glyph}
      </span>
      <span data-slot="name">{props.name}</span>
      <Show when={props.text}>
        <span data-slot="text">{props.text}</span>
      </Show>
    </div>
  )
}

/** Draws `plan_write` as the "Plan" row. */
export function registerPlanRow() {
  ToolRegistry.register({
    name: "plan_write",
    render: (props) => {
      const language = useLanguage()
      const signature = useSignature()
      const written = createMemo(() => Option.getOrUndefined(SessionPlan.decodeWritten(props.metadata))?.plan)
      const waits = () => {
        const view = shownPlan(props.sessionID)?.view
        return view?.state === "ready" && view.plan?.version === written()?.version
      }
      const text = () => {
        const plan = written()
        if (!plan) return props.status === "completed" ? undefined : language.t("vxs.plan.work")
        const files = Plan.files(plan).length
        return [
          ...(waits() ? [language.t("vxs.plan.chip.ready")] : []),
          language.t(plural("vxs.plan.meta.steps", plan.steps.length), { count: plan.steps.length }),
          ...(files > 0 ? [language.t(plural("vxs.plan.dock.files", files), { count: files })] : []),
        ].join(" · ")
      }
      return (
        <Show
          when={signature()}
          fallback={
            <BasicTool
              icon="checklist"
              status={props.status}
              trigger={{ title: language.t("vxs.plan.chat.plan"), subtitle: text() }}
              hideDetails
            />
          }
        >
          <Row
            kind="plan"
            glyph={
              <Show
                when={props.status === "pending" || props.status === "running"}
                fallback={<VxsIcon name="checklist" size={14} />}
              >
                <LiveOrbit size={12} spin />
              </Show>
            }
            name={language.t("vxs.plan.chat.plan")}
            text={text()}
          />
        </Show>
      )
    },
  })
}

/** A message that approved the plan is a row; any other message is drawn as always. */
export function PlanMessage(props: { sessionID: string; parts: Part[]; children: JSX.Element }) {
  const signature = useSignature()
  const language = useLanguage()
  const approved = createMemo(() => {
    if (!signature()) return undefined
    const op = Plan.opOf(props.parts)
    return op?.op === "approve" ? op : undefined
  })
  const text = (op: Extract<SessionPlan.Op, { op: "approve" }>) => {
    const steps = shownPlan(props.sessionID)?.view.versions.find((item) => item.version === op.version)?.plan.steps
      .length
    const mode = language.t(op.mode === "full" ? "vxs.plan.mode.full" : "vxs.plan.mode.manual")
    if (!steps) return language.t("vxs.plan.chat.runInMode", { mode })
    return language.t("vxs.plan.chat.runIn", {
      mode,
      steps: language.t(plural("vxs.plan.meta.steps", steps), { count: steps }),
    })
  }
  return (
    <Show when={approved()} fallback={props.children}>
      {(op) => (
        <Row
          kind="approved"
          glyph={
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5">
              <circle cx="6" cy="6" r="4.75" />
              <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          }
          name={language.t("vxs.plan.chat.approved")}
          text={text(op())}
        />
      )}
    </Show>
  )
}

/** The mark a stopped reply leaves names the step when it was the plan's run that stopped, and it has not gone on. */
export function PlanStopped(props: { sessionID: string | undefined; messageID: string; children: JSX.Element }) {
  const signature = useSignature()
  const language = useLanguage()
  const stopped = createMemo(() => {
    const view = signature() ? shownPlan(props.sessionID)?.view : undefined
    if (view?.state !== "stopped" || !view.plan || !view.approved) return undefined
    // Message ids grow with time: a reply stopped before the approval is not this run.
    if (props.messageID < view.approved.messageID) return undefined
    const step = view.plan.steps.findIndex((item) => item.id === view.current) + 1
    return step > 0 ? { step, total: view.plan.steps.length } : undefined
  })
  return (
    <Show when={stopped()} fallback={props.children}>
      {(at) => (
        <Row
          kind="stopped"
          glyph={
            <svg width="12" height="12" viewBox="0 0 12 12">
              <rect x="2.75" y="2.75" width="6.5" height="6.5" rx="1.5" fill="currentColor" />
            </svg>
          }
          name={language.t("vxs.plan.chat.stoppedBy")}
          text={language.t("vxs.plan.chat.stoppedAt", at())}
        />
      )}
    </Show>
  )
}

/** The Changes pane before the plan has changed anything says when files will change. */
export function PlanChanges(props: { sessionID: string | undefined; children: JSX.Element }) {
  const signature = useSignature()
  const language = useLanguage()
  const waits = () => {
    const state = signature() ? shownPlan(props.sessionID)?.view.state : undefined
    return state === "ready" || state === "drafting"
  }
  // A step's file chip asked for one file: say that one has not changed.
  const text = () => {
    const asked = askedPlanFile()
    if (!asked || asked.session !== props.sessionID) return language.t("vxs.plan.changes.waiting")
    return language.t("vxs.plan.changes.file", { file: getFilename(asked.path) })
  }
  return (
    <Show when={waits()} fallback={props.children}>
      <div data-vxs-plan="changes">
        <p data-slot="title">{language.t("vxs.plan.changes.none")}</p>
        <p>{text()}</p>
      </div>
    </Show>
  )
}
