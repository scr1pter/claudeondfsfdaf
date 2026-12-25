// What the person is writing in the Plan pane and has not saved: an edit of the plan, or comments on its steps. Kept
// per session outside the pane, so another pane, another session or a new version of the plan does not lose it, and on
// disk, so a reload or a restart does not either.
import { base64Encode } from "@vectordevai/core/util/encode"
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { Option, Schema } from "effect"
import { batch, createEffect, createMemo, onCleanup, untrack } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { usePrompt } from "@/context/prompt"
import { useServerSDK } from "@/context/server-sdk"
import { Persist, storageOf } from "@/utils/persist"
import { showToast } from "@/utils/toast"
import { useFrameContext } from "../../frame/frame-context"
import type { PlanActions } from "./plan-actions"
import { addFile, finishEdit, moveStep, placeOf, sameSteps } from "./plan-model"
import type { UsePlan } from "./use-plan"

type Edit = {
  base: SessionPlan.Plan
  steps: SessionPlan.Step[]
  /** File paths being typed, by step id. */
  paths: Record<string, { text: string; problem?: string } | undefined>
  problem?: { text: string; step?: string }
  /** The plan is no longer the one this edit started from. */
  newer?: boolean
}
/** The step whose comment box is open, and what is written for each step so far. */
type Notes = { open?: string; texts: Record<string, string | undefined> }

const [edits, setEdits] = createStore<Record<string, Edit | undefined>>({})
const [notes, setNotes] = createStore<Record<string, Notes | undefined>>({})
/** Comments that went with their steps when this version arrived, until the person has seen it said. */
const [gone, setGone] = createStore<Record<string, { version: string; count: number } | undefined>>({})

/** The sessions whose entry on disk is read; what is on its way for the others. */
const [read, setRead] = createStore<Record<string, true | undefined>>({})
const reading = new Map<string, Promise<void>>()
/** What stands on disk for a session now. */
const stored = new Map<string, string>()

// A step under edit may have no title yet, or one too long to save, so it is not a `SessionPlan.Step`.
const decodeKept = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      edit: Schema.optional(
        Schema.Struct({
          base: SessionPlan.Plan,
          steps: Schema.Array(
            Schema.Struct({
              id: Schema.String,
              title: Schema.String,
              description: Schema.String,
              files: Schema.Array(Schema.Struct({ path: Schema.String, isNew: Schema.Boolean })),
              substeps: Schema.Array(SessionPlan.Substep),
            }),
          ),
          paths: Schema.Record(Schema.String, Schema.String),
        }),
      ),
      notes: Schema.optional(
        Schema.Struct({
          open: Schema.optional(Schema.String),
          texts: Schema.Record(Schema.String, Schema.String),
        }),
      ),
    }),
  ),
)

const copy = (step: SessionPlan.Step): SessionPlan.Step => ({
  ...step,
  files: step.files.map((file) => ({ ...file })),
  substeps: step.substeps.map((item) => ({ ...item })),
})

/** Whether an edit of this session's plan holds changes that are not saved: the plan without them must not run. */
export function planUnsaved(session: string | undefined) {
  const edit = session ? edits[session] : undefined
  if (!edit) return false
  return !sameSteps(edit.base.steps, edit.steps) || Object.values(edit.paths).some((path) => !!path?.text.trim())
}

/** What was kept of this session is on its way from disk: whether an edit is open is not known before. */
export const planReading = (session: string) => reading.get(session)

/** Reads what this session kept, once, and keeps on disk what is being written now. */
function usePlanKept(plan: UsePlan) {
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const place = createMemo(() => {
    const session = plan.session()
    if (!session) return undefined
    const target = Persist.serverSession(serverSDK().scope, base64Encode(session.directory), session.id, "plan-drafts")
    return { id: session.id, key: target.key, storage: storageOf(target, platform) }
  })
  createEffect(() => {
    const at = place()
    if (!at || untrack(() => read[at.id]) || reading.has(at.id)) return
    const take = (value: string | null | undefined) =>
      batch(() => {
        reading.delete(at.id)
        if (value) stored.set(at.id, value)
        const kept = Option.getOrUndefined(decodeKept(value))
        if (kept?.edit && !edits[at.id])
          setEdits(at.id, {
            base: kept.edit.base,
            steps: kept.edit.steps.map(copy),
            paths: Object.fromEntries(Object.entries(kept.edit.paths).map(([step, text]) => [step, { text }])),
          })
        if (kept?.notes && !notes[at.id]) setNotes(at.id, { open: kept.notes.open, texts: { ...kept.notes.texts } })
        setRead(at.id, true)
      })
    const value = at.storage.getItem(at.key)
    if (!(value instanceof Promise)) return untrack(() => take(value))
    reading.set(
      at.id,
      value.then(take, () => take(undefined)),
    )
  })
  createEffect(() => {
    const at = place()
    if (!at || !read[at.id]) return
    const edit = edits[at.id]
    const texts = Object.fromEntries(
      Object.entries(notes[at.id]?.texts ?? {}).flatMap(([step, text]) => (text?.trim() ? [[step, text]] : [])),
    )
    const open = notes[at.id]?.open
    const paths = Object.entries(edit?.paths ?? {}).flatMap(([step, path]) => (path ? [[step, path.text]] : []))
    const value =
      edit || Object.keys(texts).length > 0
        ? JSON.stringify({
            edit: edit && { base: edit.base, steps: edit.steps, paths: Object.fromEntries(paths) },
            notes: { open: open && texts[open] ? open : undefined, texts },
          })
        : undefined
    if (value === stored.get(at.id)) return
    if (value) {
      stored.set(at.id, value)
      return void at.storage.setItem(at.key, value)
    }
    // Another window on this plan keeps its words in the same place. Those are not this one's to remove.
    const mine = stored.get(at.id)
    stored.delete(at.id)
    void Promise.resolve(at.storage.getItem(at.key)).then((now) => {
      if (now === mine && !stored.has(at.id)) return at.storage.removeItem(at.key)
    })
  })
}

/**
 * Keeps what waits for the plan true to the plan, wherever it changes: a plan that is gone takes its drafts and
 * comments along, and a new version renumbers the comments and drops those whose step it no longer has.
 */
export function usePlanTidy(plan: UsePlan) {
  usePlanKept(plan)
  const waiting = usePlanComments(plan)
  const language = useLanguage()
  // The notice goes with its button, so a copy that failed offers the words again.
  const offer = (words: string) =>
    showToast({
      title: language.t("vxs.plan.edit.unsaved"),
      persistent: true,
      actions: [
        {
          label: language.t("vxs.plan.edit.unsaved.copy"),
          onClick: () =>
            void navigator.clipboard.writeText(words).then(
              () => showToast({ title: language.t("vxs.plan.copied"), variant: "success" }),
              () => offer(words),
            ),
        },
      ],
    })
  createEffect(() => {
    const session = plan.session()?.id
    if (!session || !read[session] || plan.loading() || plan.failed()) return
    const view = plan.view()
    const whole = plan.whole()
    const comments = waiting()
    if (!comments) return
    untrack(() =>
      batch(() => {
        const edit = edits[session]
        // Approved in another window: this one does not approve over an edit. The words are the person's, so they can
        // still have them.
        if (edit && view.approved && planUnsaved(session)) {
          const words = Plan.markdown({
            ...edit.base,
            steps: edit.steps.map((step) => {
              const typed = edit.paths[step.id]?.text.trim()
              return typed ? { ...step, files: [...step.files, { path: typed, isNew: false }] } : step
            }),
          })
          offer(words)
        }
        // A reload reads the newest messages, and the version an edit began from may lie before them. Save says that
        // the plan has changed since.
        const dropped = whole && !view.versions.some((item) => item.version === edit?.base.version)
        if (edit && (view.approved || !view.plan || dropped)) setEdits(session, undefined)
        if (!view.plan) {
          comments.items.forEach((item) => comments.remove(item.key))
          setNotes(session, undefined)
          setGone(session, undefined)
          return
        }
        const steps = view.plan.steps
        const written = Object.entries(notes[session]?.texts ?? {}).filter(([step]) => !placeOf(steps, step))
        const lost = comments.items.filter((item) => !placeOf(steps, item.plan.step))
        lost.forEach((item) => comments.remove(item.key))
        written.forEach(([step]) => setNotes(session, "texts", step, undefined))
        const open = notes[session]?.open
        if (open && !placeOf(steps, open)) setNotes(session, "open", undefined)
        // A step the person took out themselves needs no word about its comment.
        const removed = (step: string) => !!edit && !placeOf(edit.steps, step)
        const count = new Set(
          [
            ...lost.map((item) => item.plan.step),
            ...written.flatMap(([step, text]) => (text?.trim() ? [step] : [])),
          ].filter((step) => !removed(step)),
        ).size
        const said = gone[session]?.version === view.plan.version ? (gone[session]?.count ?? 0) : 0
        if (count + said > 0) setGone(session, { version: view.plan.version, count: count + said })
        if (count + said === 0 && gone[session]) setGone(session, undefined)
        comments.items.forEach((item) => {
          const place = placeOf(steps, item.plan.step)
          if (!place || !item.commentID) return
          if (place.number === item.plan.number && place.title === item.plan.title) return
          comments.update(item.path, item.commentID, {
            path: language.t("vxs.plan.comment.label", { step: place.number }),
            plan: place,
          })
        })
      }),
    )
  })
}

/** The plan comments in this session's own message box, also while the app moves to another session. */
function usePlanComments(plan: UsePlan) {
  const prompt = usePrompt()
  return createMemo(() => {
    const session = plan.session()
    if (!session) return undefined
    const context = prompt.capture({ dir: base64Encode(session.directory), id: session.id }).context
    return {
      items: context.items().flatMap((item) => (item.plan ? [{ ...item, plan: item.plan }] : [])),
      remove: context.remove,
      update: context.updateComment,
    }
  })
}

export function usePlanDrafts(session: string, plan: UsePlan, actions: PlanActions) {
  const ctx = useFrameContext()
  const waiting = usePlanComments(plan)
  const edit = () => edits[session]
  const steps = () => edit()?.steps ?? []
  // A plan is only edited while it waits. An edit stays open while Vector writes the next version.
  const editing = () => (["ready", "drafting"].includes(plan.view().state) ? edit() : undefined)
  // While it is being saved the edit stands still: what came after the press would be lost with the closed edit.
  const change = (next: readonly SessionPlan.Step[]) =>
    batch(() => {
      if (actions.pending()) return
      setEdits(session, "problem", undefined)
      setEdits(session, "steps", [...next])
    })
  const close = () => setEdits(session, undefined)
  const drop = (keep: (step: string) => boolean) =>
    waiting()?.items.forEach((item) => {
      if (!keep(item.plan.step)) waiting()?.remove(item.key)
    })
  const count = () => {
    const held = gone[session]
    return held && held.version === plan.view().plan?.version ? held.count : undefined
  }
  const heard = () => setGone(session, undefined)
  onCleanup(() => {
    if (untrack(count)) heard()
  })

  /** Gives the step the file typed for it and closes the field. False when the path is wrong; the field says why. */
  const addPath = (step: string) => {
    const typed = edit()?.paths[step]
    if (!typed) return true
    const held = steps().find((item) => item.id === step)
    if (!held || !typed.text.trim()) {
      setEdits(session, "paths", step, undefined)
      return true
    }
    const next = addFile(held, typed.text)
    if (typeof next === "string") {
      const problem = ctx.t(`vxs.plan.edit.${next}`, { count: SessionPlan.LIMITS.files })
      setEdits(session, "paths", step, { text: typed.text, problem })
      return false
    }
    batch(() => {
      change(steps().map((item) => (item.id === step ? next : item)))
      setEdits(session, "paths", step, undefined)
    })
    return true
  }

  return {
    /** The comment box that is open, and its words. */
    note: () => {
      const step = notes[session]?.open
      return step === undefined ? undefined : { step, text: notes[session]?.texts[step] ?? "" }
    },
    openNote(step: string) {
      heard()
      setNotes(session, (held) => ({
        open: step,
        texts: { ...held?.texts, [step]: held?.texts[step] ?? plan.comments()[step] ?? "" },
      }))
    },
    typeNote(text: string) {
      const step = notes[session]?.open
      if (step) setNotes(session, "texts", step, text)
    },
    /** Closes the box and forgets its words: they are saved, or not wanted. */
    closeNote(step: string) {
      if (!notes[session]) return
      batch(() => {
        setNotes(session, "texts", step, undefined)
        if (notes[session]?.open === step) setNotes(session, "open", undefined)
      })
    },
    /** How many comments the version on screen left without a step. Said until the person goes on. */
    gone: count,

    editing,
    problem: () => edit()?.problem,
    saving: actions.pending,
    newer: () => !!edit()?.newer && plan.view().plan?.version !== edit()?.base.version,
    /** The newer version is the person's own, saved in another window. */
    newerOwn: () => !!plan.view().versions.at(-1)?.edit,
    start() {
      const held = plan.view().plan
      if (!held) return
      heard()
      if (notes[session]) setNotes(session, "open", undefined)
      setEdits(session, { base: held, steps: held.steps.map(copy), paths: {} })
    },
    cancel: close,
    write: (step: string, text: { title?: string; description?: string }) =>
      batch(() => {
        if (actions.pending()) return
        setEdits(session, "problem", undefined)
        setEdits(session, "steps", (item) => item.id === step, text)
      }),
    move: (from: number, to: number) => change(moveStep(steps(), from, to)),
    remove: (step: string) => change(steps().filter((item) => item.id !== step)),
    add() {
      if (actions.pending()) return undefined
      if (steps().length >= SessionPlan.LIMITS.steps) {
        setEdits(session, "problem", {
          text: ctx.t("vxs.plan.edit.stepsFull", { count: SessionPlan.LIMITS.steps }),
          step: undefined,
        })
        return undefined
      }
      const id = `step_${crypto.randomUUID()}`
      change([...steps(), { id, title: ctx.t("vxs.plan.edit.newStep"), description: "", files: [], substeps: [] }])
      return id
    },
    /** The path being typed for a step; undefined while its field is closed. */
    path: (step: string) => edit()?.paths[step],
    openPath: (step: string) => setEdits(session, "paths", step, (held) => held ?? { text: "" }),
    typePath: (step: string, text: string) => setEdits(session, "paths", step, { text, problem: undefined }),
    closePath: (step: string) => setEdits(session, "paths", step, undefined),
    addPath,
    removeFile: (step: string, path: string) =>
      change(
        steps().map((item) =>
          item.id === step ? { ...item, files: item.files.filter((file) => file.path !== path) } : item,
        ),
      ),
    /** True once the new version is saved, or there was nothing to save, and the edit is closed. */
    async save() {
      if (!edit()) return false
      if (steps().filter((step) => !addPath(step.id)).length > 0) return false
      const held = edit()
      if (!held) return false
      if (sameSteps(held.base.steps, held.steps)) {
        close()
        return true
      }
      if (plan.view().plan?.version !== held.base.version) {
        setEdits(session, "newer", true)
        return false
      }
      // Vector is answering, and may still write another version.
      if (plan.view().state !== "ready") return false
      const result = finishEdit(held.base, held.steps)
      if ("problem" in result) {
        setEdits(session, "problem", {
          text: ctx.t(`vxs.plan.edit.${result.problem}`),
          step: result.problem === "untitled" ? result.step : undefined,
        })
        return false
      }
      const changed = () => edits[session] && setEdits(session, "newer", true)
      if (!(await actions.save(held.base, result.plan, changed))) return false
      // A comment on a step the person took out has nothing left to change. The others are renumbered by the tidy-up
      // once the new version is here.
      const kept = (step: string) => !!placeOf(result.plan.steps, step)
      drop(kept)
      Object.keys(notes[session]?.texts ?? {})
        .filter((step) => !kept(step))
        .forEach((step) => setNotes(session, "texts", step, undefined))
      close()
      return true
    },
    /** Discards the plan with all that waits for it. When it cannot be sent, everything stays. */
    async discard() {
      if (!(await actions.discard())) return false
      batch(() => {
        close()
        drop(() => false)
        setNotes(session, undefined)
        heard()
      })
      return true
    },
  }
}

export type PlanDrafts = ReturnType<typeof usePlanDrafts>
