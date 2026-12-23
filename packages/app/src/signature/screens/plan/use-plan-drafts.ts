// What the person is writing in the Plan pane and has not saved: an edit of the plan, or a comment on one step. Kept per
// session outside the pane, so another pane, another session or a new version of the plan does not lose it.
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { createEffect, createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { usePrompt } from "@/context/prompt"
import { useFrameContext } from "../../frame/frame-context"
import type { PlanActions } from "./plan-actions"
import { addFile, finishEdit, moveStep } from "./plan-model"
import type { UsePlan } from "./use-plan"

type Edit = { base: SessionPlan.Plan; steps: SessionPlan.Step[] }
type Note = { step: string; text: string }

const [edits, setEdits] = createStore<Record<string, Edit | undefined>>({})
const [notes, setNotes] = createStore<Record<string, Note | undefined>>({})

const copy = (step: SessionPlan.Step): SessionPlan.Step => ({
  ...step,
  files: step.files.map((file) => ({ ...file })),
  substeps: step.substeps.map((item) => ({ ...item })),
})

export function usePlanDrafts(session: string, plan: UsePlan, actions: PlanActions) {
  const ctx = useFrameContext()
  const prompt = usePrompt()
  const [problem, setProblem] = createSignal<{ text: string; step?: string }>()
  const [newer, setNewer] = createSignal(false)
  const edit = () => edits[session]
  const steps = () => edit()?.steps ?? []
  // A plan is only edited while it waits. An edit stays open while Vector writes the next version.
  const editing = () => (["ready", "drafting"].includes(plan.view().state) ? edit() : undefined)
  const change = (next: readonly SessionPlan.Step[]) => {
    setProblem(undefined)
    setEdits(session, "steps", [...next])
  }
  const close = () => {
    setProblem(undefined)
    setNewer(false)
    setEdits(session, undefined)
  }
  createEffect(() => {
    if (edit() && plan.view().approved) close()
  })

  return {
    note: () => notes[session],
    openNote: (step: string) => setNotes(session, { step, text: plan.comments()[step] ?? "" }),
    typeNote: (text: string) => setNotes(session, "text", text),
    closeNote: () => setNotes(session, undefined),

    editing,
    problem,
    /** The plan is no longer the one this edit started from. */
    newer,
    start() {
      const held = plan.view().plan
      if (!held) return
      setNotes(session, undefined)
      setEdits(session, { base: held, steps: held.steps.map(copy) })
    },
    cancel: close,
    write: (step: string, text: { title?: string; description?: string }) => {
      setProblem(undefined)
      setEdits(session, "steps", (item) => item.id === step, text)
    },
    move: (from: number, to: number) => change(moveStep(steps(), from, to)),
    remove: (step: string) => change(steps().filter((item) => item.id !== step)),
    add() {
      if (steps().length >= SessionPlan.LIMITS.steps) {
        setProblem({ text: ctx.t("vxs.plan.edit.stepsFull", { count: SessionPlan.LIMITS.steps }) })
        return undefined
      }
      const id = `step_${crypto.randomUUID()}`
      change([...steps(), { id, title: ctx.t("vxs.plan.edit.newStep"), description: "", files: [], substeps: [] }])
      return id
    },
    /** What is wrong with the path, in words; undefined when the step has the file now. */
    addFile(step: string, path: string) {
      const held = steps().find((item) => item.id === step)
      const next = held && addFile(held, path)
      if (!next) return undefined
      if (typeof next === "string") return ctx.t(`vxs.plan.edit.${next}`, { count: SessionPlan.LIMITS.files })
      change(steps().map((item) => (item.id === step ? next : item)))
      return undefined
    },
    removeFile: (step: string, path: string) =>
      change(
        steps().map((item) =>
          item.id === step ? { ...item, files: item.files.filter((file) => file.path !== path) } : item,
        ),
      ),
    /** True once the new version is saved and the edit is closed. */
    async save() {
      const held = edit()
      if (!held) return false
      if (plan.view().state !== "ready" || plan.view().plan?.version !== held.base.version) {
        setNewer(true)
        return false
      }
      const result = finishEdit(held.base, held.steps)
      if ("problem" in result) {
        setProblem({
          text: ctx.t(`vxs.plan.edit.${result.problem}`),
          ...(result.problem === "untitled" ? { step: result.step } : {}),
        })
        return false
      }
      if (!(await actions.save(held.base, result.plan))) return false
      // A comment on a step that is gone has nothing left to change.
      const kept = new Set(result.plan.steps.map((step) => step.id))
      for (const item of prompt.context.items())
        if (item.plan && !kept.has(item.plan.step)) prompt.context.remove(item.key)
      close()
      return true
    },
  }
}

export type PlanDrafts = ReturnType<typeof usePlanDrafts>
