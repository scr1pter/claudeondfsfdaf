import { For } from "solid-js"
import { ceilingsLine, stageLine, type Plan } from "./workflow-model"

/*
 * The plan as the workflow permission dock and the /workflow form show it (5.I.4): title, every ceiling, one line per
 * stage. Plain text only: a model may have written every string in it (I13).
 */
export function WorkflowPlanView(props: { plan: Plan; delegated?: { usd?: number } }) {
  return (
    <div data-component="workflow-plan" class="flex min-w-0 flex-col gap-1">
      <div class="text-13-medium text-text-strong break-words">{props.plan.title}</div>
      <div data-slot="workflow-plan-ceilings" class="text-12-regular text-text-weak break-words">
        {ceilingsLine(props.plan, props.delegated)}
      </div>
      <ol class="flex min-w-0 flex-col gap-0.5 pl-4 list-decimal text-12-regular text-text-base">
        <For each={props.plan.stages}>{(stage) => <li class="break-words">{stageLine(stage)}</li>}</For>
      </ol>
    </div>
  )
}
