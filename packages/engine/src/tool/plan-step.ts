import { Effect, Schema } from "effect"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { Plan } from "@vectordevai/core/session/plan"
import { PlanMessage } from "@/session/plan-message"
import { PlanSummary } from "@/session/plan-summary"
import { Session } from "@/session/session"
import * as Tool from "./tool"
import DESCRIPTION from "./plan-step.txt"

const Status = Schema.Literals(["running", "done", "skipped", "failed"])

export const Parameters = Schema.Struct({
  step: Schema.String.annotate({ description: "The id of the step" }),
  status: Status.annotate({ description: "Where the step is now" }),
  substep: Schema.optional(Schema.Int).annotate({ description: "The sub-step reached, counted from 0" }),
  note: Schema.optional(Schema.String).annotate({ description: "Why a step was skipped or failed, in a sentence" }),
})

export const PlanStepTool = Tool.define<typeof Parameters, { planStep: SessionPlan.Progress }, Session.Service>(
  "plan_step",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        Effect.gen(function* () {
          const session = yield* sessions.get(ctx.sessionID)
          const messages = yield* sessions.messages({ sessionID: ctx.sessionID })
          const view = PlanSummary.fold(session, messages)
          const plan = view.plan
          const offered = PlanSummary.offer({ agent: ctx.agent, session, messages }).tool === "plan_step"
          if (!plan || !offered)
            return yield* Effect.fail(new Error("No approved plan is running, so there is no step to report."))
          const index = plan.steps.findIndex((step) => step.id === params.step)
          const step = plan.steps[index]
          if (!step)
            return yield* Effect.fail(
              new Error(
                `The plan has no step "${params.step.slice(0, 64)}". Its steps are:\n${plan.steps.map((item) => `- ${item.id}: ${item.title}`).join("\n")}`,
              ),
            )
          if (params.substep !== undefined && !step.substeps[params.substep])
            return yield* Effect.fail(
              new Error(
                step.substeps.length
                  ? `Step ${index + 1} has sub-steps 0 to ${step.substeps.length - 1}.`
                  : `Step ${index + 1} has no sub-steps; leave substep out.`,
              ),
            )
          const running = params.status === "running"
          // Starting a step closes the one before it, as the plan reads it later.
          const status = Object.fromEntries([
            ...Object.entries(view.status).map(
              ([id, value]) => [id, running && value === "running" ? "done" : value] as const,
            ),
            [step.id, params.status] as const,
          ])
          const next = running
            ? index
            : plan.steps.findIndex((item) => !["done", "skipped", "failed"].includes(status[item.id] ?? ""))
          return {
            title: `Step ${index + 1} of ${plan.steps.length}: ${params.status}`,
            output: [
              `Step ${index + 1} of ${plan.steps.length} is ${params.status}.`,
              ...(next >= 0
                ? [running ? "The step:" : "Next step:", PlanMessage.step(plan.steps[next], next, status)]
                : Plan.finished(plan, status)
                  ? ["Every step is finished. End with a short summary of what changed."]
                  : ["No step is left to start, but some failed. Tell the user which, and why."]),
            ].join("\n\n"),
            metadata: {
              planStep: {
                version: plan.version,
                step: step.id,
                status: params.status,
                ...(params.substep === undefined ? {} : { substep: params.substep }),
                ...(params.note ? { note: params.note.slice(0, SessionPlan.LIMITS.text) } : {}),
              },
            },
          }
        }).pipe(Effect.orDie),
    }
  }),
)
