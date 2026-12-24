// What the Plan pane's and the plan dock's buttons do. Everything that starts the agent goes through the composer's own
// submit (components/prompt-input/plan-send.ts); an edit or a discard is a note in the conversation that starts nothing.
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { createSignal } from "solid-js"
import { planComposer } from "@/components/prompt-input/plan-send"
import { useLanguage } from "@/context/language"
import { usePermission } from "@/context/permission"
import { usePlanMode } from "@/context/plan-mode"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { showToast } from "@/utils/toast"
import type { UsePlan } from "./use-plan"

// The mode chosen for a version, shared by the pane and the dock. Every new version starts at Manual again.
const [chosen, setChosen] = createSignal<{ version: string; mode: SessionPlan.Mode }>()
const [pending, setPending] = createSignal(false)

export function usePlanActions(plan: UsePlan) {
  const sdk = useSDK()
  const language = useLanguage()
  const planMode = usePlanMode()
  const permission = usePermission()
  const prompt = usePrompt()

  const mode = (): SessionPlan.Mode => {
    const held = chosen()
    return held && held.version === plan.view().plan?.version ? held.mode : "manual"
  }
  const composer = () => {
    const id = plan.session()?.id
    return id ? planComposer(id) : undefined
  }
  const comments = () => prompt.context.items().filter((item) => !!item.plan)
  const failed = () => showToast({ title: language.t("vxs.plan.sendFailed"), variant: "error" })

  // One at a time: a second press while the first is on its way would send twice.
  const once = async (run: () => Promise<boolean>) => {
    if (pending()) return false
    setPending(true)
    return run().finally(() => setPending(false))
  }
  // A note in the conversation: no model reads it now, and it uses nothing.
  const note = async (text: string, op: SessionPlan.Op, hidden: boolean) => {
    const session = plan.session()
    if (!session) return false
    return sdk()
      .client.session.prompt({
        sessionID: session.id,
        agent: "plan",
        noReply: true,
        parts: [{ type: "text", text, metadata: { [SessionPlan.KEY]: op }, ...(hidden ? { synthetic: true } : {}) }],
      })
      .then(
        () => true,
        () => {
          failed()
          return false
        },
      )
  }
  const access = (value: SessionPlan.Mode) => {
    const session = plan.session()
    if (!session) return Promise.resolve(false)
    planMode.setEnabled(false)
    if (value === "full") return permission.enableAutoAccept(session.id, session.directory)
    return permission.disableAutoAccept(session.id, session.directory)
  }

  return {
    /** An action is on its way; the buttons wait. */
    pending,
    manualAsks: permission.manualAsks,
    /** "Run in", for this version of the plan. */
    mode,
    setMode(value: SessionPlan.Mode) {
      const version = plan.view().plan?.version
      if (version) setChosen({ version, mode: value })
    },
    /** Approves the version on screen, with the comments that wait, and starts it. */
    approve: () =>
      once(async () => {
        const held = plan.view().plan
        const target = composer()
        if (!held || !target || plan.view().state !== "ready") return false
        const value = mode()
        const notes = comments()
        // The run and its helpers go by the conversation's mode, so nothing is sent until the engine has it.
        const sent =
          (await access(value)) &&
          (await target.send({
            text: language.t(value === "full" ? "vxs.plan.approve.full" : "vxs.plan.approve.manual"),
            op: { op: "approve", version: held.version, mode: value },
            context: notes,
          }))
        if (sent) {
          for (const item of notes) prompt.context.remove(item.key)
          return true
        }
        // Not sent: back to Plan mode, with nothing accepted on its own.
        await access("manual")
        planMode.setEnabled(true)
        return false
      }),
    /** Sends the comments and the draft for a new version, or takes the person to the composer. */
    keepPlanning: () =>
      once(async () => {
        planMode.setEnabled(true)
        const target = composer()
        if (comments().length > 0) return target ? target.submit() : false
        target?.focus()
        return true
      }),
    /** Sets the one comment a step can hold; an empty text removes it. */
    comment(step: SessionPlan.Step, text: string) {
      const number = (plan.view().plan?.steps.findIndex((item) => item.id === step.id) ?? -1) + 1
      if (number === 0) return
      for (const item of comments()) if (item.plan?.step === step.id) prompt.context.remove(item.key)
      const comment = text.trim().slice(0, SessionPlan.LIMITS.text)
      if (!comment) return
      prompt.context.add({
        type: "file",
        path: language.t("vxs.plan.comment.label", { step: number }),
        comment,
        commentID: `plan-${step.id}`,
        plan: { step: step.id, number, title: step.title },
      })
    },
    /** Saves the person's own changes as a new version. `base` is the version they started from. */
    async save(base: SessionPlan.Plan, next: Omit<SessionPlan.Plan, "version">) {
      const edited = { ...next, version: `edit_${crypto.randomUUID()}` }
      return once(() => note(Plan.describeEdit(base, edited), { op: "edit", base: base.version, plan: edited }, false))
    },
    /** Picks an approved plan up at the step it stopped at, in the composer's mode. */
    resume: () =>
      once(async () => {
        const view = plan.view()
        const target = composer()
        if (!view.plan || !view.current || !target) return false
        const number = view.plan.steps.findIndex((step) => step.id === view.current) + 1
        planMode.setEnabled(false)
        return target.send({
          text: language.t("vxs.plan.continue.message", { step: number }),
          op: { op: "continue", step: view.current },
          context: [],
        })
      }),
    /** Empties the pane, and stops the run that carries the plan out. Finished work stays. */
    discard: () =>
      once(async () => {
        // A run that goes on needs its plan, and one that writes would write another: without the stop there is no
        // discard either.
        if (["running", "drafting"].includes(plan.view().state) && (await composer()?.stop()) === false) {
          failed()
          return false
        }
        return note(language.t("vxs.plan.discard.message"), { op: "discard" }, true)
      }),
    /** The next message is a plan request. */
    planNext() {
      planMode.setEnabled(true)
      composer()?.focus()
    },
  }
}

export type PlanActions = ReturnType<typeof usePlanActions>
