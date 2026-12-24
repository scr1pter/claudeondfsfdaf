// What the two dialogs say about a workflow and its plan (Workflows board). The plan itself, the inputs and the requests
// are today's (features/background-tasks/workflow-model.ts). Everything here is plain text: a model may have written
// every string in a plan.
import { Billing } from "@vectordevai/schema/billing"
import { Playbooks } from "@vectordevai/schema/playbooks"
import { savedEntries, type Plan, type PlanStage, type Saved } from "@/features/background-tasks/workflow-model"
import type { VxsKey } from "@/signature/i18n"

type Translate = (key: VxsKey, params?: Record<string, string | number>) => string

/** The board's order: this repository's workflows, then your own, then the ones that cannot run. */
export function boardOrder(list: readonly Saved[]) {
  const place = (item: Saved) => (item.issues?.length ? 2 : item.source === "repository" ? 0 : 1)
  return savedEntries(list).sort((a, b) => place(a) - place(b))
}

/** A Playbook's name is reserved: the engine lists no repository file under it. */
export const isPlaybook = (item: Pick<Saved, "name" | "source">) =>
  item.source === "user" && Playbooks.validName(item.name)

const number = (value: number) => value.toLocaleString("en-US")

/** Codium's usage is shown as a share of the month, never in tokens or dollars. */
const onlyCodium = (plan: Plan) => {
  const agents = plan.stages.flatMap((stage) => (stage.kind === "connect" ? [] : [stage]))
  return agents.length > 0 && agents.every((stage) => Billing.isCodium(stage.model?.split("/")[0]))
}

/** The ceilings the run is held to, as `ceilingsLine` lists them, in the board's words. */
export function ceilings(plan: Plan, t: Translate) {
  const codium = onlyCodium(plan)
  return [
    t(plan.maxAgents === 1 ? "vxs.workflows.plan.agents.one" : "vxs.workflows.plan.agents.other", {
      count: number(plan.maxAgents),
      concurrency: number(plan.concurrency),
    }),
    t(plan.steps === 1 ? "vxs.workflows.plan.steps.one" : "vxs.workflows.plan.steps.other", {
      count: number(plan.steps),
      each: number(plan.perAgentSteps),
    }),
    t(plan.minutes === 1 ? "vxs.workflows.plan.minutes.one" : "vxs.workflows.plan.minutes.other", {
      count: number(plan.minutes),
    }),
    ...(codium || plan.tokens === undefined
      ? []
      : [
          t(plan.tokens === 1 ? "vxs.workflows.plan.tokens.one" : "vxs.workflows.plan.tokens.other", {
            count: number(plan.tokens),
          }),
        ]),
    ...(codium || plan.usd === undefined ? [] : [t("vxs.workflows.plan.usd", { amount: `$${plan.usd.toFixed(2)}` })]),
  ].join(" · ")
}

/** "Bump versions in 6 packages · 1 agent": the board's line for a stage. A connector's stage starts no agent. */
export function stageLine(stage: PlanStage, t: Translate) {
  const unit = stage.kind === "connect" ? "items" : "stage"
  const many = stage.items === "dynamic" ? "dynamic" : stage.items === 1 ? "one" : "other"
  return [
    stage.title,
    ...(stage.kind === "connect" ? [`${stage.connect.to}.${stage.connect.action}`] : []),
    t(`vxs.workflows.plan.${unit}.${many}`, { count: stage.items === "dynamic" ? "" : number(stage.items) }),
  ].join(" · ")
}

/**
 * What else today's plan says about a stage and the board does not draw: who runs it, on which model, where it writes,
 * who checks it and what it asks. A second, quieter line; none when the engine says only who runs it.
 */
export function stageDetail(stage: PlanStage, t: Translate, model: (ref: string) => string) {
  const place = stage.writes ? [stage.writes] : []
  const asks = stage.asks.length ? [t("vxs.workflows.plan.asks", { tools: stage.asks.join(", ") })] : []
  const facts =
    stage.kind === "connect"
      ? [...place, ...asks]
      : [
          ...(stage.model ? [model(stage.model)] : []),
          ...(stage.effort && stage.effort !== "default" ? [stage.effort] : []),
          ...place,
          ...(stage.verify
            ? [
                t(stage.verify.maxRounds === 1 ? "vxs.workflows.plan.verify.one" : "vxs.workflows.plan.verify.other", {
                  agent: stage.verify.agent,
                  count: number(stage.verify.maxRounds),
                }),
              ]
            : []),
          ...asks,
        ]
  if (!facts.length) return
  return (stage.kind === "connect" ? facts : [stage.agent, ...facts]).join(" · ")
}
