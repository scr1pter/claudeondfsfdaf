import { randomUUID } from "node:crypto"
import { Effect, Schema } from "effect"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { InstanceState } from "@/effect/instance-state"
import { PlanFile } from "@/session/plan-file"
import { PlanSummary } from "@/session/plan-summary"
import { Session } from "@/session/session"
import * as Tool from "./tool"
import DESCRIPTION from "./plan-write.txt"

// The limits are checked when the tool runs, so a plan past one gets an answer that says which.
export const Parameters = Schema.Struct({
  title: Schema.String.annotate({ description: "A short name for the whole plan" }),
  goal: Schema.optional(Schema.String).annotate({ description: "What the user gets, in one or two sentences" }),
  steps: Schema.Array(
    Schema.Struct({
      id: Schema.optional(Schema.String).annotate({
        description: "The id of an existing step you keep. Leave it out of a new step",
      }),
      title: Schema.String.annotate({ description: "What the step does, in a few words" }),
      description: Schema.optional(Schema.String).annotate({ description: "What changes and why" }),
      files: Schema.optional(
        Schema.Array(
          Schema.Struct({
            path: Schema.String.annotate({ description: "Path relative to the project" }),
            isNew: Schema.optional(Schema.Boolean).annotate({ description: "true for a file this step creates" }),
          }),
        ),
      ).annotate({ description: "The files the step touches" }),
      substeps: Schema.optional(
        Schema.Array(
          Schema.Struct({
            text: Schema.String,
            command: Schema.optional(Schema.Boolean).annotate({ description: "true for a command to run" }),
          }),
        ),
      ).annotate({ description: "Short parts of the step, in order" }),
    }),
  ).annotate({ description: "The steps, in the order they are done" }),
})

export const PlanWriteTool = Tool.define<typeof Parameters, SessionPlan.Written, Session.Service>(
  "plan_write",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<SessionPlan.Written>) =>
        Effect.gen(function* () {
          const instance = yield* InstanceState.context
          const session = yield* sessions.get(ctx.sessionID)
          const messages = yield* sessions.messages({ sessionID: ctx.sessionID })
          const view = PlanSummary.fold(session, messages)
          const known = new Set(view.plan?.steps.map((step) => step.id))
          const problem = problems(params, instance.directory).at(0)
          if (problem)
            return yield* Effect.fail(new Error(`${problem} The plan was not saved. Send the whole plan again.`))
          const plan: SessionPlan.Plan = {
            version: `plan_${randomUUID()}`,
            title: params.title.trim(),
            goal: params.goal?.trim() ?? "",
            steps: params.steps.map((step) => ({
              id: step.id !== undefined && known.has(step.id) ? step.id : `step_${randomUUID().slice(0, 8)}`,
              title: step.title.trim(),
              description: step.description?.trim() ?? "",
              files: (step.files ?? []).flatMap((file) => {
                const path = PlanFile.inside(file.path, instance.directory)
                return path ? [{ path, isNew: file.isNew === true }] : []
              }),
              substeps: (step.substeps ?? []).map((item) => ({
                text: item.text.trim(),
                ...(item.command ? { command: true } : {}),
              })),
            })),
          }
          const name = PlanFile.named(view, messages)
          const file = yield* PlanFile.write({ plan, instance, ...(name ? { name } : {}) })
          return {
            title: plan.title,
            output: "Plan saved. Stop here; the person decides.",
            metadata: { plan, ...(file ? { file } : {}) },
          }
        }).pipe(Effect.orDie),
    }
  }),
)

/** What keeps a plan from being saved, in words the agent can act on. */
export function problems(plan: Schema.Schema.Type<typeof Parameters>, directory: string) {
  const limits = SessionPlan.LIMITS
  const long = (name: string, text: string | undefined, limit: number) =>
    text && text.trim().length > limit
      ? [`${name} is ${text.trim().length} characters long; the limit is ${limit}.`]
      : []
  const ids = plan.steps.flatMap((step) => (step.id === undefined ? [] : [step.id]))
  const twice = ids.find((id, index) => ids.indexOf(id) !== index)
  return [
    ...(plan.title.trim() ? [] : ["The plan needs a title."]),
    ...long("The title", plan.title, limits.title),
    ...long("The goal", plan.goal, limits.text),
    ...(plan.steps.length ? [] : ["The plan needs at least one step."]),
    ...(plan.steps.length > limits.steps
      ? [`The plan has ${plan.steps.length} steps; the limit is ${limits.steps}. Join steps that belong together.`]
      : []),
    ...(twice === undefined ? [] : [`Two steps have the id "${twice}"; every step needs its own.`]),
    ...plan.steps.flatMap((step, index) => {
      const name = `Step ${index + 1}`
      return [
        ...(step.title.trim() ? [] : [`${name} needs a title.`]),
        ...long(`${name}'s title`, step.title, limits.title),
        ...long(`${name}'s description`, step.description, limits.text),
        ...((step.files?.length ?? 0) > limits.files
          ? [`${name} names ${step.files?.length} files; the limit is ${limits.files}.`]
          : []),
        ...((step.substeps?.length ?? 0) > limits.substeps
          ? [`${name} has ${step.substeps?.length} sub-steps; the limit is ${limits.substeps}.`]
          : []),
        ...(step.files ?? []).flatMap((file) => [
          ...long(`A file path in step ${index + 1}`, file.path, limits.text),
          ...(PlanFile.inside(file.path, directory)
            ? []
            : [
                `${name} names "${file.path.slice(0, 200)}", which is not a file in the project. Use a path relative to it.`,
              ]),
        ]),
        ...(step.substeps ?? []).flatMap((item) => long(`A sub-step of step ${index + 1}`, item.text, limits.text)),
      ]
    }),
  ]
}
