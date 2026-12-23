// The checked plan as the board draws it (workflow=form): its title, every ceiling, and one numbered line per stage.
import { For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import type { Plan, PlanStage } from "@/features/background-tasks/workflow-model"
import { ceilings } from "./model"

export function PlanCard(props: {
  title: string
  plan: Plan
  line: (stage: PlanStage, index: number) => string
  detail: (stage: PlanStage) => string | undefined
}) {
  const language = useLanguage()
  return (
    <div
      ref={(el) => queueMicrotask(() => el.scrollIntoView({ block: "nearest" }))}
      data-component="workflow-plan"
    >
      <div data-part="plan-title">{props.title}</div>
      <div data-slot="workflow-plan-ceilings">{ceilings(props.plan, language.t)}</div>
      <ol>
        <For each={props.plan.stages}>
          {(stage, index) => (
            <li>
              {props.line(stage, index())}
              <Show when={props.detail(stage)}>
                <span data-part="plan-detail">{props.detail(stage)}</span>
              </Show>
            </li>
          )}
        </For>
      </ol>
    </div>
  )
}
