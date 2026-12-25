// What the Plan pane's and the plan dock's buttons do. Everything that starts the agent goes through the composer's own
// submit (components/prompt-input/plan-send.ts); an edit or a discard is a note in the conversation that starts nothing.
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { createSignal } from "solid-js"
import { planComposer } from "@/components/prompt-input/plan-send"
import { useLanguage } from "@/context/language"
import { usePermission } from "@/context/permission"
import { usePlanMode } from "@/context/plan-mode"
import { usePlatform } from "@/context/platform"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { stopComputer } from "@/features/computer/stop-computer"
import { stopSignal, stopWaits } from "@/utils/stop-signal"
import { showToast } from "@/utils/toast"
import { readPlan, type PlanSession, type UsePlan } from "./use-plan"
import { planReading, planUnsaved } from "./use-plan-drafts"

// The mode chosen for a version, shared by the pane and the dock. Every new version starts at Manual again.
const [chosen, setChosen] = createSignal<{ version: string; mode: SessionPlan.Mode }>()
// The sessions whose plan an action is on its way for.
const [pending, setPending] = createSignal<readonly string[]>([])

/** Milliseconds a refused approval or edit waits for the conversation. */
const REREAD_WAITS = 4_000

export function usePlanActions(plan: UsePlan) {
  const sdk = useSDK()
  const sync = useSync()
  const language = useLanguage()
  const planMode = usePlanMode()
  const permission = usePermission()
  const prompt = usePrompt()
  const platform = usePlatform()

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

  // One at a time in a session: a second press while the first is on its way would send twice.
  const once = async (run: () => Promise<boolean>) => {
    const id = plan.session()?.id
    if (!id || pending().includes(id)) return false
    setPending((list) => [...list, id])
    return run().finally(() => setPending((list) => list.filter((item) => item !== id)))
  }
  // A note in the conversation: no model reads it now, and it uses nothing.
  const note = async (
    to: { session: PlanSession; client: ReturnType<typeof sdk>["client"] },
    text: string,
    op: SessionPlan.Op,
    hidden: boolean,
  ) =>
    to.client.session
      .prompt({
        sessionID: to.session.id,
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
  // What was refused may be about a plan that another window has changed since, which this one has not heard of yet.
  // The pane can be closed by now, so the answer is the conversation's, not the pane's. No answer holds nothing up.
  const reread = async (session: PlanSession) => {
    const from = sync()
    await Promise.race([
      from.session.sync(session.id, { force: true }).catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, REREAD_WAITS)),
    ])
    return readPlan(from, session)
  }
  // Plan mode belongs to the session on screen, and another can be by the time a message is sent or refused.
  const onScreen = (session: PlanSession) => planComposer(session.id) !== undefined
  // Resolves to whether the engine has the mode; when not, the person was told why.
  const access = (session: PlanSession, value: SessionPlan.Mode) => {
    if (value === "full") return permission.enableAutoAccept(session.id, session.directory)
    return permission.disableAutoAccept(session.id, session.directory)
  }

  return {
    /** An action is on its way; the buttons wait. */
    pending: () => pending().includes(plan.session()?.id ?? ""),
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
        const session = plan.session()
        const waits = session && planReading(session.id)
        if (waits) await waits
        const held = plan.view().plan
        const target = composer()
        if (!session || !held || !target || !onScreen(session)) return false
        if (plan.view().state !== "ready" || planUnsaved(session.id)) return false
        const value = mode()
        const notes = comments()
        const draft = prompt.capture()
        const stop = stopSignal(session.id)
        planMode.setEnabled(false)
        // The run and its helpers go by the conversation's mode, so nothing is sent until the engine has it.
        const taken = await access(session, value)
        // The composer sends with the model and the agent on screen, which are another session's by now if one was
        // opened meanwhile. Stopped or undone since, there is nothing to start.
        const still = onScreen(session) && !stop.aborted
        if (taken && !still) failed()
        const sent =
          taken &&
          still &&
          (await target.send({
            sessionID: session.id,
            text: language.t(value === "full" ? "vxs.plan.approve.full" : "vxs.plan.approve.manual"),
            op: { op: "approve", version: held.version, mode: value },
            context: notes,
          }))
        if (sent) {
          for (const item of notes) draft.context.remove(item.key)
          return true
        }
        // Another window may have approved it first, and this one may not have heard of it yet.
        const approved = taken ? (await reread(session)).approved : undefined
        // Not sent: back to Plan mode, with nothing accepted on its own. A run that was given Full access there, as it
        // would have been here, keeps it.
        if (approved?.mode !== "full" || value !== "full") await access(session, "manual")
        if (onScreen(session) && !approved) planMode.setEnabled(true)
        return false
      }),
    /** Sends the comments and the draft for a new version, or takes the person to the composer. */
    keepPlanning: () =>
      once(async () => {
        planMode.setEnabled(true)
        const target = composer()
        await (comments().length > 0 ? target?.submit() : target?.focus())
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
    /**
     * Saves the person's own changes as a new version. `base` is the version they started from; `changed` is called
     * when they were refused and the plan is no longer that version.
     */
    async save(base: SessionPlan.Plan, next: Omit<SessionPlan.Plan, "version">, changed: () => void) {
      const edited = { ...next, version: `edit_${crypto.randomUUID()}` }
      const session = plan.session()
      if (!session) return false
      const to = { session, client: sdk().client }
      return once(async () => {
        const op = { op: "edit", base: base.version, plan: edited } as const
        const saved = await note(to, Plan.describeEdit(base, edited), op, false)
        if (!saved && (await reread(session)).plan?.version !== base.version) changed()
        return saved
      })
    },
    /** Picks an approved plan up at the step it stopped at, in the composer's mode. */
    resume: () =>
      once(async () => {
        const session = plan.session()
        const view = plan.view()
        const target = composer()
        if (!session || !view.plan || !view.current || !target) return false
        const planning = planMode.enabled()
        const number = view.plan.steps.findIndex((step) => step.id === view.current) + 1
        planMode.setEnabled(false)
        const sent = await target.send({
          sessionID: session.id,
          text: language.t("vxs.plan.continue.message", { step: number }),
          op: { op: "continue", step: view.current },
          context: [],
        })
        if (!sent && planning && onScreen(session)) planMode.setEnabled(true)
        return sent
      }),
    /** Empties the pane, and stops the run that carries the plan out. Finished work stays. */
    discard: () =>
      once(async () => {
        // A run that goes on needs its plan, and one that writes would write another: without the stop there is no
        // discard either. A question of Vector's stands in the composer's place, so there may be none to stop it with.
        const session = plan.session()
        if (!session) return false
        // Sent later, after the discard, it would start the planning again: a typed message, or one from the queue.
        stopWaits(session.id)
        const busy = ["running", "drafting"].includes(plan.view().state)
        const client = sdk().client
        const stop = () => {
          const box = composer()
          if (box) return box.stop()
          stopComputer(platform, session.id)
          return client.session.abort({ sessionID: session.id }).then(
            () => true,
            () => false,
          )
        }
        if (busy && !(await stop())) {
          failed()
          return false
        }
        return note({ session, client }, language.t("vxs.plan.discard.message"), { op: "discard" }, true)
      }),
    /** The next message is a plan request. */
    planNext() {
      planMode.setEnabled(true)
      composer()?.focus()
    },
  }
}

export type PlanActions = ReturnType<typeof usePlanActions>
