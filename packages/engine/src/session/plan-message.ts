export * as PlanMessage from "./plan-message"

import { Option } from "effect"
import { isDeepEqual } from "remeda"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import type { InstanceContext } from "@/project/instance-context"
import { problems } from "@/tool/plan-write"
import { PlanFile } from "./plan-file"

type Text = {
  readonly type: "text"
  readonly text: string
  readonly synthetic?: boolean
  readonly metadata?: Readonly<Record<string, unknown>>
}
type Input = Text | { readonly type: "file" | "agent" | "subtask" }

const OWNER_ONLY = {
  edit: "change",
  approve: "approve",
  continue: "continue",
  discard: "discard",
} as const

/** Whether a marked message runs on the plan agent, whichever its sender named, and not on one that carries plans out. */
export function plans(op: SessionPlan.Op) {
  return op.op === "request" || op.op === "edit" || op.op === "discard"
}

/** Whether any part carries a plan marker, readable or not. */
export function carries(parts: readonly { readonly type: string; readonly metadata?: unknown }[]) {
  return parts.some((part) => part.type === "text" && has(part.metadata))
}

/** The marker of a message as its sender may set it: an unreadable one is nothing, and `typed` is the engine's own. */
export function opOf(parts: readonly Input[]) {
  const op = parts
    .flatMap((part) =>
      part.type === "text" && has(part.metadata)
        ? Option.toArray(SessionPlan.decodeOp(part.metadata[SessionPlan.KEY]))
        : [],
    )
    .at(0)
  return op?.op === "typed" ? undefined : op
}

/** Whether a sender's marker says nothing it could mean: one that cannot be read, or one only Vector itself sets. */
export function unreadable(parts: readonly Input[]) {
  return parts.some((part) => {
    if (part.type !== "text" || !has(part.metadata)) return false
    const op = SessionPlan.decodeOp(part.metadata[SessionPlan.KEY])
    return Option.isNone(op) || op.value.op === "typed"
  })
}

/** Whether a message only records something about the plan. It starts no turn, so it reaches no model. */
export function records(op: SessionPlan.Op | undefined, noReply: boolean | undefined) {
  return noReply === true && (op?.op === "edit" || op?.op === "discard")
}

/** Why this marked message may not be saved, or undefined when it may. */
export function refusal(input: {
  op: SessionPlan.Op
  owner: boolean
  view: Plan.View
  instance: InstanceContext
  /** The agent works, so a plan that is asked for is being written. */
  working: boolean
}): string | undefined {
  const { op, view } = input
  if (op.op === "request" || op.op === "typed") return undefined
  if (!input.owner) return `Only the owner of this conversation can ${OWNER_ONLY[op.op]} its plan.`
  if (op.op === "discard") return undefined
  if (!view.plan) return "This conversation has no plan. Nothing was sent."
  if (op.op === "continue") {
    if (!view.approved) return "This plan is not approved yet, so there is nothing to continue. Nothing was sent."
    if (Plan.finished(view.plan, view.status)) return "Every step of this plan is finished. Nothing was sent."
    return view.plan.steps.some((step) => step.id === op.step)
      ? undefined
      : "The plan has changed and no longer has that step. Look at it again. Nothing was sent."
  }
  if (view.approved) return "This plan is already approved. Nothing was sent."
  if (input.working && view.state === "drafting")
    return "Vector is changing this plan. Wait for the new version. Nothing was sent."
  if (view.plan.version !== (op.op === "edit" ? op.base : op.version))
    return "The plan has changed since you opened it. Look at the new version first. Nothing was sent."
  if (op.op === "approve") return undefined
  if (view.versions.some((item) => item.version === op.plan.version))
    return "This edit needs a version of its own. Nothing was sent."
  const problem = problems(op.plan, input.instance.directory).at(0)
  return problem && `${problem} The plan was not changed.`
}

/** `op` as it is stored: an edit's files are written the way plan_write writes them. */
export function normalized(op: SessionPlan.Op, instance: InstanceContext): SessionPlan.Op {
  if (op.op !== "edit") return op
  return {
    ...op,
    plan: {
      ...op.plan,
      steps: op.plan.steps.map((step) => ({
        ...step,
        files: step.files.flatMap((file) => {
          const path = PlanFile.inside(file.path, instance.directory)
          return path ? [{ ...file, path }] : []
        }),
      })),
    },
  }
}

/**
 * Whether the owner's unmarked message comes straight after a ready plan, so it may be their go-ahead ("ok, go"). Only
 * what the agent does next says whether it was: its first `plan_step` starts the run.
 */
export function straightAfter(view: Plan.View, messages: readonly SessionV1.WithParts[]) {
  const held = view.versions.at(-1)
  if (!view.plan || view.approved || !held) return undefined
  const order = MessageOrder.to(messages, held.messageID)
  const since = messages.some(
    (message) => message.info.role === "user" && order(message) > 0 && Plan.spoken(message.parts),
  )
  return since ? undefined : ({ op: "typed", version: view.plan.version } as const)
}

/** The parts of a message with `op` as their one marker, on the first text part the person wrote if there is one. */
export function mark<P extends Input>(parts: readonly P[], op: SessionPlan.Op | undefined): P[] {
  const text = (part: Input) => part.type === "text"
  const own = parts.findIndex((part) => part.type === "text" && !part.synthetic)
  const target = own < 0 ? parts.findIndex(text) : own
  return parts.map((part, index) => {
    if (part.type !== "text") return part
    const marked = op !== undefined && index === target
    if (!marked && !has(part.metadata)) return part
    return {
      ...part,
      metadata: {
        ...Object.fromEntries(Object.entries(part.metadata ?? {}).filter(([key]) => key !== SessionPlan.KEY)),
        ...(marked ? { [SessionPlan.KEY]: op } : {}),
      },
    }
  })
}

/**
 * What the agent reads with a marked message: the plan as the conversation holds it, so what runs is what the person
 * saw. It is stored with the message, which then reads the same on every request.
 */
export function hidden(op: SessionPlan.Op, view: Plan.View) {
  const plan = op.op === "edit" ? op.plan : view.plan
  if (!plan || op.op === "discard") return undefined
  return [
    "<vector_plan>",
    lead(op, plan),
    `Title: ${safe(plan.title)}`,
    ...(plan.goal ? [`Goal: ${safe(plan.goal)}`] : []),
    ...plan.steps.map((item, index) => step(item, index, op.op === "edit" ? {} : view.status)),
    "</vector_plan>",
  ].join("\n\n")
}

/** One step in full, as the agent reads it. */
export function step(item: SessionPlan.Step, index: number, status: Plan.View["status"]) {
  return safe(
    [
      `${index + 1}. ${item.title} (id: ${item.id}, status: ${status[item.id] ?? "pending"})`,
      ...(item.description ? [item.description] : []),
      ...(item.files.length
        ? [`Files: ${item.files.map((file) => `${file.path}${file.isNew ? " (new)" : ""}`).join(", ")}`]
        : []),
      ...item.substeps.map((sub, position) => `  ${position}: ${sub.command ? `run \`${sub.text}\`` : sub.text}`),
    ].join("\n"),
  )
}

const REPORT = "Call plan_step when you start and finish each step."

function lead(op: SessionPlan.Op, plan: SessionPlan.Plan) {
  if (op.op === "approve") return `The user approved this plan. Carry it out in order. ${REPORT}`
  if (op.op === "continue") {
    const index = plan.steps.findIndex((item) => item.id === op.step)
    return `The user wants the approved plan continued from step ${index + 1}. Steps marked done or skipped are finished. Check the state of the work, then go on in order. ${REPORT}`
  }
  if (op.op === "edit") return "The user changed the plan. It is not approved yet. This is the plan now:"
  if (op.op === "typed")
    return `This plan is ready and the user has not approved it with a button. If their message tells you to go ahead, carry the plan out in order. ${REPORT} If it asks for something else, do that and leave the plan alone.`
  return "The plan so far. When you revise it, keep the id of every step you keep:"
}

/** Whether a stored part holds some of the plan: a marker, the plan as the agent reads it, or a plan tool's call. */
export function bears(part: SessionV1.Part) {
  if (part.type === "text")
    return has(part.metadata) || (part.synthetic === true && part.text.startsWith("<vector_plan>"))
  return part.type === "tool" && (part.tool === "plan_write" || part.tool === "plan_step")
}

/**
 * Whether an edit of one stored part leaves the plan alone. A request's own words may change; nothing in a message
 * that changes, approves or continues a plan may.
 */
export function editable(input: {
  stored: SessionV1.Part | undefined
  payload: SessionV1.Part
  message: readonly SessionV1.Part[]
}) {
  const op = Plan.opOf(input.message)
  if (op && op.op !== "request") return false
  const marker = (part: SessionV1.Part | undefined) =>
    part?.type === "text" && has(part.metadata) ? part.metadata[SessionPlan.KEY] : undefined
  if (!isDeepEqual<unknown>(marker(input.stored), marker(input.payload))) return false
  return ![input.stored, input.payload].some((part) => part && bears(part) && marker(part) === undefined)
}

const has = (metadata: unknown): metadata is Record<string, unknown> =>
  typeof metadata === "object" && metadata !== null && Object.hasOwn(metadata, SessionPlan.KEY)
// The plan's own text cannot close the block it sits in.
const safe = (text: string) => text.replace(/<(\/?)vector_plan/gi, "<\\$1vector_plan")
