// The Plan pane's rules that need no screen: what each marker says, and what an edit may do to a plan.
import type { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"

export type StepLook = SessionPlan.StepStatus | "stopped"

/** A step's marker. Only a stopped run has a stopped step: the one it ended at. */
export function stepLook(view: Pick<Plan.View, "state" | "status" | "current">, id: string): StepLook {
  const status = view.status[id] ?? "pending"
  if (view.state === "stopped" && view.current === id && status !== "failed") return "stopped"
  return status
}

/**
 * The plan call that is being written, and the newest line the engine sent of it. It is in the agent's newest message,
 * also when the person has sent another request since. A call that was saved or went wrong is not being written.
 */
export function writing(
  messages: readonly { id: string; role: string; time: { created: number; completed?: number } }[],
  parts: (message: string) => readonly { id: string; type: string; tool?: string; state?: { status: string } }[],
  drafts: Record<string, string | undefined>,
) {
  const message = messages.findLast((item) => item.role === "assistant")
  if (!message || message.time.completed) return undefined
  const call = parts(message.id).findLast((part) => part.type === "tool" && part.tool === "plan_write")
  if (!call || !["pending", "running"].includes(call.state?.status ?? "")) return undefined
  return { id: call.id, line: drafts[call.id]?.trimEnd().split("\n").at(-1) }
}

export type SubstepLook = "pending" | "running" | "done"

/** Sub-steps follow their step: struck through with it, and in a step that began, up to the one it has reached. */
export function substepLook(step: StepLook, index: number, reached: number | undefined): SubstepLook {
  if (step === "done") return "done"
  if (step === "pending" || step === "skipped") return "pending"
  if (index < (reached ?? 0)) return "done"
  return step === "running" && index === (reached ?? 0) ? "running" : "pending"
}

/** The files a run changed that the plan did not name. */
export function alsoChanged(view: Pick<Plan.View, "plan" | "changed">) {
  const named = new Set(view.plan?.steps.flatMap((step) => step.files.map((file) => file.path)))
  return view.changed.filter((path) => !named.has(path))
}

/** A file of this project as a plan writes it. Undefined when the path leaves the project or names no file. */
export function projectPath(input: string) {
  const path = input.trim().replaceAll("\\", "/")
  if (!path || path.length > SessionPlan.LIMITS.text) return undefined
  if (path.startsWith("/") || path.startsWith("~") || /^[a-z][a-z\d+.-]*:/i.test(path)) return undefined
  if (path.endsWith("/") || /[\u0000-\u001f]/.test(path)) return undefined
  const parts = path.split("/").filter((part) => part !== "" && part !== ".")
  if (parts.length === 0 || parts.includes("..")) return undefined
  return parts.join("/")
}

export type FileProblem = "outside" | "twice" | "filesFull"

export function addFile(step: SessionPlan.Step, input: string): SessionPlan.Step | FileProblem {
  if (step.files.length >= SessionPlan.LIMITS.files) return "filesFull"
  const path = projectPath(input)
  if (!path) return "outside"
  if (step.files.some((file) => file.path === path)) return "twice"
  return { ...step, files: [...step.files, { path, isNew: false }] }
}

export function moveStep(steps: readonly SessionPlan.Step[], from: number, to: number) {
  const step = steps[from]
  const place = Math.max(0, Math.min(to, steps.length - 1))
  if (!step || place === from) return steps
  return steps.toSpliced(from, 1).toSpliced(place, 0, step)
}

/** The place a dragged step takes: it passes a neighbour once the pointer passes that neighbour's middle. */
export function dragPlace(middles: readonly number[], from: number, pointer: number) {
  const above = middles.findIndex((middle, index) => index < from && pointer < middle)
  if (above >= 0) return above
  const below = middles.findLastIndex((middle, index) => index > from && pointer > middle)
  return below >= 0 ? below : from
}

/** What a waiting comment says about its step in this version of the plan. Undefined when the step is gone. */
export function placeOf(steps: readonly SessionPlan.Step[], id: string) {
  const index = steps.findIndex((step) => step.id === id)
  const step = steps[index]
  return step && { step: id, number: index + 1, title: step.title }
}

/** Whether saving these steps would change nothing. Spaces around the words do not count. */
export function sameSteps(before: readonly SessionPlan.Step[], after: readonly SessionPlan.Step[]) {
  const words = (steps: readonly SessionPlan.Step[]) =>
    JSON.stringify(
      steps.map((step) => [
        step.id,
        step.title.trim(),
        step.description.trim(),
        step.files.map((file) => [file.path, file.isNew]),
        step.substeps.map((item) => [item.text, item.command === true]),
      ]),
    )
  return words(before) === words(after)
}

/** The plan an edit saves, or what keeps it from being one. */
export function finishEdit(
  base: SessionPlan.Plan,
  steps: readonly SessionPlan.Step[],
): { problem: "none" } | { problem: "untitled"; step: string } | { plan: Omit<SessionPlan.Plan, "version"> } {
  if (steps.length === 0) return { problem: "none" }
  const untitled = steps.find((step) => !step.title.trim())
  if (untitled) return { problem: "untitled", step: untitled.id }
  return {
    plan: {
      title: base.title,
      goal: base.goal,
      steps: steps.map((step) => ({ ...step, title: step.title.trim(), description: step.description.trim() })),
    },
  }
}
