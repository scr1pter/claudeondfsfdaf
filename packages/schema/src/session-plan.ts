export * as SessionPlan from "./session-plan"

import { Schema } from "effect"

/** What one plan may hold. A plan past any of these is refused when it is written and skipped when it is read. */
export const LIMITS = { steps: 20, title: 120, text: 1_000, files: 20, substeps: 12 } as const

/** Metadata key of the text part a plan message starts with. Its value is an `Op`. */
export const KEY = "vector.plan"

const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(LIMITS.title))
const Text = Schema.String.check(Schema.isMaxLength(LIMITS.text))
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))

export const File = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(LIMITS.text)),
  isNew: Schema.Boolean,
}).annotate({ identifier: "SessionPlan.File" })
export interface File extends Schema.Schema.Type<typeof File> {}

export const Substep = Schema.Struct({
  text: Text,
  /** Drawn in the code font: the sub-step is a command to run. */
  command: Schema.optional(Schema.Boolean),
}).annotate({ identifier: "SessionPlan.Substep" })
export interface Substep extends Schema.Schema.Type<typeof Substep> {}

export const Step = Schema.Struct({
  id: Id,
  title: Title,
  description: Text,
  files: Schema.Array(File).check(Schema.isMaxLength(LIMITS.files)),
  substeps: Schema.Array(Substep).check(Schema.isMaxLength(LIMITS.substeps)),
}).annotate({ identifier: "SessionPlan.Step" })
export interface Step extends Schema.Schema.Type<typeof Step> {}

export const Plan = Schema.Struct({
  /** Changes with every write and every edit. An approval names the one version the person saw. */
  version: Id,
  title: Title,
  goal: Text,
  steps: Schema.Array(Step).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(LIMITS.steps),
    Schema.makeFilter((steps: readonly Step[]) => new Set(steps.map((step) => step.id)).size === steps.length, {
      message: "Every step needs its own id",
    }),
  ),
}).annotate({ identifier: "SessionPlan.Plan" })
export interface Plan extends Schema.Schema.Type<typeof Plan> {}

/**
 * What is finished of a plan that is still being written. The engine sends it to whoever watches, each time a title, a
 * goal or a step is complete, as one line of JSON in a `message.part.delta` of the field DRAFT_FIELD: the newest line
 * says everything so far. It is never stored, and nothing can be approved from it.
 */
export const Draft = Schema.Struct({
  title: Schema.optional(Title),
  goal: Schema.optional(Text),
  steps: Schema.Array(Step).check(Schema.isMaxLength(LIMITS.steps)),
}).annotate({ identifier: "SessionPlan.Draft" })
export interface Draft extends Schema.Schema.Type<typeof Draft> {}
export const DRAFT_FIELD = "draft"

export const StepStatus = Schema.Literals(["pending", "running", "done", "skipped", "failed"])
export type StepStatus = typeof StepStatus.Type

export const Mode = Schema.Literals(["manual", "full"])
export type Mode = typeof Mode.Type

/**
 * What a user message does to the session's plan, at `metadata[KEY]` of its first text part. The engine writes `typed`
 * itself, on the owner's own message sent straight after a ready plan: the first `plan_step` after it starts the run.
 */
export const Op = Schema.Union([
  Schema.Struct({ op: Schema.Literal("request") }),
  Schema.Struct({ op: Schema.Literal("edit"), base: Id, plan: Plan }),
  Schema.Struct({ op: Schema.Literal("approve"), version: Id, mode: Mode }),
  Schema.Struct({ op: Schema.Literal("continue"), step: Id }),
  Schema.Struct({ op: Schema.Literal("discard") }),
  Schema.Struct({ op: Schema.Literal("typed"), version: Id }),
]).annotate({ identifier: "SessionPlan.Op" })
export type Op = typeof Op.Type

/** `metadata` of a completed `plan_write` part. */
export const Written = Schema.Struct({ plan: Plan, file: Schema.optional(Schema.String) })
export interface Written extends Schema.Schema.Type<typeof Written> {}

/** `metadata.planStep` of a completed `plan_step` part. */
export const Progress = Schema.Struct({
  version: Id,
  step: Id,
  status: StepStatus,
  /** Index of the sub-step a running step has reached. */
  substep: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  note: Schema.optional(Text),
})
export interface Progress extends Schema.Schema.Type<typeof Progress> {}

/**
 * `session.metadata.plan`, for screens that have not loaded the messages. Only the engine writes it. It cannot say
 * whether the session is working: `drafting` or `running` on an idle session means the work ended early. `drafting`
 * with a `version` then means that plan waits as before.
 */
export const Summary = Schema.Struct({
  state: Schema.Literals(["drafting", "ready", "running", "done"]),
  version: Schema.optional(Id),
  title: Schema.optional(Title),
  steps: Schema.Int,
  files: Schema.Int,
  done: Schema.Int,
  /** The message that holds the plan; the request while there is none. */
  messageID: Schema.String,
  file: Schema.optional(Schema.String),
}).annotate({ identifier: "SessionPlan.Summary" })
export interface Summary extends Schema.Schema.Type<typeof Summary> {}

export const decodePlan = Schema.decodeUnknownOption(Plan)
export const decodeDraft = Schema.decodeUnknownOption(Schema.fromJsonString(Draft))
export const decodeOp = Schema.decodeUnknownOption(Op)
export const decodeWritten = Schema.decodeUnknownOption(Written)
export const decodeProgress = Schema.decodeUnknownOption(Progress)
export const decodeSummary = Schema.decodeUnknownOption(Summary)
