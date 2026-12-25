import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Effect, Layer, Context, Schema, Struct } from "effect"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Snapshot } from "../snapshot"
import { Session } from "./session"
import { MessageV2 } from "./message-v2"
import { SessionID, MessageID, PartID } from "./schema"
import { SessionRunState } from "./run-state"
import { SessionSummary } from "./summary"
import { BackgroundJob } from "@/background/job"
import { BrainKnowledge } from "@vectordevai/core/brain/knowledge"
import { BrainSkill } from "@vectordevai/core/brain/skill"
import { BrainWorkflow } from "@vectordevai/core/brain/workflow"
import { FreeModelGuests } from "@vectordevai/core/free-model-guests"
import { Instruction } from "./instruction"
import { FileState } from "@/tool/file-state"
import { PlanSummary } from "./plan-summary"
import { TaskIsolation } from "@/task/isolation"

export class IsolatedError extends Schema.TaggedErrorClass<IsolatedError>()("SessionRevert.IsolatedError", {
  message: Schema.String,
}) {}

export class WorkflowError extends Schema.TaggedErrorClass<WorkflowError>()("SessionRevert.WorkflowError", {
  message: Schema.String,
}) {}

export const RevertInput = Schema.Struct({
  sessionID: SessionID,
  messageID: MessageID,
  partID: Schema.optional(PartID),
  overwrite: Schema.optional(Schema.Array(Schema.String)).annotate({
    description:
      "Files that get their old version although they changed since the pending undo, as the changed list names them. Every other file that changed stays as it is.",
  }),
})
export type RevertInput = Schema.Schema.Type<typeof RevertInput>

export const UnrevertInput = Schema.Struct(Struct.pick(RevertInput.fields, ["sessionID", "overwrite"]))
export type UnrevertInput = Schema.Schema.Type<typeof UnrevertInput>

export const ChangedInput = Schema.Struct({ sessionID: SessionID, messageID: Schema.optional(MessageID) })
export type ChangedInput = Schema.Schema.Type<typeof ChangedInput>

export const Changed = Schema.Struct({
  files: Schema.Array(Snapshot.Changed),
  uncovered: Schema.Boolean.annotate({
    description:
      "The undo changed files Vector keeps no copy of: ones the repository ignores, or ones too large for a snapshot",
  }),
}).annotate({ identifier: "SessionRevertChanged" })
export type Changed = Schema.Schema.Type<typeof Changed>

export interface Interface {
  // SnapshotUnavailableError surfaces when the snapshot a revert needs has been
  // collected from the shadow repo. It must reach the caller: the alternative is
  // reporting a successful undo that restored nothing.
  readonly revert: (
    input: RevertInput,
  ) => Effect.Effect<
    Session.Info,
    Session.BusyError | Snapshot.SnapshotUnavailableError | IsolatedError | WorkflowError
  >
  readonly unrevert: (
    input: UnrevertInput,
  ) => Effect.Effect<
    Session.Info,
    Session.BusyError | Snapshot.SnapshotUnavailableError | IsolatedError | WorkflowError
  >
  /**
   * The files that changed since the pending undo: the ones a restore keeps, or, with a message, the ones an undo to it
   * keeps.
   */
  readonly changed: (
    input: ChangedInput,
  ) => Effect.Effect<Changed, Session.BusyError | Snapshot.SnapshotUnavailableError | IsolatedError | WorkflowError>
  /** Completes the session's pending undo, if it still has one: the undone messages go for good. */
  readonly cleanup: (session: Session.Info) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vector/SessionRevert") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const snap = yield* Snapshot.Service
    const events = yield* EventV2Bridge.Service
    const summary = yield* SessionSummary.Service
    const state = yield* SessionRunState.Service
    const background = yield* BackgroundJob.Service
    const knowledge = yield* BrainKnowledge.Service
    const skills = yield* BrainSkill.Service
    const workflow = yield* BrainWorkflow.Service
    const instruction = yield* Instruction.Service
    const guests = yield* FreeModelGuests.Service
    const isolation = yield* TaskIsolation.Service
    const refuseProtected = Effect.fn("SessionRevert.refuseProtected")(function* (sessionID: SessionID) {
      if ((yield* sessions.get(sessionID).pipe(Effect.orDie)).agent === "workflow")
        return yield* new WorkflowError({
          message: "Workflow runs cannot be reverted; resume them with the workflow tool.",
        })
      if (yield* isolation.find(sessionID).pipe(Effect.orDie))
        return yield* new IsolatedError({
          message:
            "Review isolated changes with task_manage inspect (diff: true), then merge or discard them; session revert cannot change this checkout.",
        })
    })

    // Uninterruptible: once files changed, what brings them back is stored too, also when the window that asked is gone.
    const revert = Effect.fn("SessionRevert.revert")(function* (input: RevertInput) {
      yield* refuseProtected(input.sessionID)
      yield* state.assertNotBusy(input.sessionID)
      const all = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)
      const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      const to = locate(all, input)
      if (!to) return session

      const rev: Session.Info["revert"] = {
        ...to.point,
        ...(yield* snap.undo(to.patches, pending(session, all), input.overwrite)),
      }
      if (rev.snapshot) rev.diff = yield* snap.diff(rev.snapshot)
      const diff = SessionSummary.total(yield* SessionSummary.left(snap, all, rev))
      yield* sessions.setRevert({
        sessionID: input.sessionID,
        revert: rev,
        summary: SessionSummary.counts(diff),
      })
      yield* SessionSummary.publish(sessions, events, { sessionID: input.sessionID, diff })
      // Files went back, so what the session read or wrote is seeded again from the messages that remain.
      FileState.forget(input.sessionID)
      yield* PlanSummary.sync(sessions, input.sessionID)
      return yield* sessions.get(input.sessionID).pipe(Effect.orDie)
    }, Effect.uninterruptible)

    const unrevert = Effect.fn("SessionRevert.unrevert")(function* (input: UnrevertInput) {
      yield* refuseProtected(input.sessionID)
      yield* Effect.logInfo("unreverting", { sessionID: input.sessionID })
      yield* state.assertNotBusy(input.sessionID)
      const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      if (!session.revert) return session
      const all = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)
      const undone = pending(session, all)
      if (undone) yield* snap.restore(undone, input.overwrite)
      yield* sessions.clearRevert(input.sessionID)
      yield* SessionSummary.publish(sessions, events, {
        sessionID: input.sessionID,
        diff: SessionSummary.total(SessionSummary.requests(all)),
      })
      FileState.forget(input.sessionID)
      yield* PlanSummary.sync(sessions, input.sessionID)
      return yield* sessions.get(input.sessionID).pipe(Effect.orDie)
    })

    const changed = Effect.fn("SessionRevert.changed")(function* (input: ChangedInput) {
      yield* refuseProtected(input.sessionID)
      yield* state.assertNotBusy(input.sessionID)
      const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      const all = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)
      const undone = pending(session, all)
      const to = input.messageID && locate(all, { messageID: input.messageID })
      if (!undone || (input.messageID && !to)) return { files: [], uncovered: false }
      return { files: yield* snap.changed(undone, to ? to.patches : []), uncovered: undone.uncovered ?? false }
    })

    const cleanup = Effect.fn("SessionRevert.cleanup")(function* (session: Session.Info) {
      if (!session.revert) return
      const sessionID = session.id
      const msgs = yield* sessions.messages({ sessionID }).pipe(Effect.orDie)
      // The copy handed in may be older than a message that has completed this undo since. This is read after the
      // messages, so an undo still pending here has none among them that was sent once it was complete.
      const undo = (yield* sessions.get(sessionID).pipe(Effect.orDie)).revert
      if (!undo) return
      const order = MessageOrder.to(msgs, undo.messageID)
      const target = undo.partID ? msgs.find((msg) => order(msg) === 0) : undefined
      const remove = msgs.filter((msg) => order(msg) >= 0 && msg !== target)
      const partID = undo.partID
      const idx = target && partID ? target.parts.findIndex((part) => part.id === partID) : -1
      const removeParts = target && idx >= 0 ? target.parts.slice(idx) : []
      // A background task or command launched by a call the commit removes would keep spending and editing on top of
      // the undo, and its result has nowhere to go. While the revert was pending it ran on, so a redo still got its
      // result.
      const removed = new Set<string>(remove.map((msg) => msg.info.id))
      const calls = new Set(removeParts.flatMap((part) => (part.type === "tool" ? [part.callID] : [])))
      const launched = (job: BackgroundJob.Info) => {
        const messageID = job.metadata?.parentMessageId
        if (typeof messageID !== "string") return false
        if (removed.has(messageID)) return true
        return (
          messageID === target?.info.id && typeof job.metadata?.callID === "string" && calls.has(job.metadata.callID)
        )
      }
      const jobs = yield* background.list()
      yield* Effect.forEach(
        jobs.filter(
          (job) =>
            (job.type === "task" || job.type === "shell" || job.type === "connect") &&
            job.status === "running" &&
            job.metadata?.parentSessionId === sessionID &&
            launched(job),
        ),
        (job) => background.cancel(job.id),
        { concurrency: "unbounded", discard: true },
      )
      // What the reverted runs cited loses the credit they gave it: the undo says they did not work out. So do the
      // learned skills they passed, what they drafted is withdrawn, and their workflow runs count as failures. A session
      // a guest is in takes no credit back, as it gives none: a guest's undo cannot lower the owner's records.
      const requests = [
        ...remove.flatMap((msg) => (msg.info.role === "user" ? [msg.info.id] : [])),
        ...(target && removeParts.length > 0
          ? [target.info.role === "user" ? target.info.id : target.info.parentID]
          : []),
      ]
      if (requests.length > 0 && !(yield* guests.marked(sessionID)))
        yield* instruction.place().pipe(
          Effect.flatMap((place) =>
            Effect.all([
              knowledge.reverted(place, { sessionID, requests }),
              skills.reverted(place, { sessionID, requests }),
              workflow.reverted(place, { sessionID, requests }),
            ]),
          ),
          Effect.catchCause((cause) => Effect.logWarning("brain revert credit failed", { cause })),
        )
      // A compaction that failed or was stopped does not come back either.
      const reopened = MessageV2.reopened(
        msgs,
        msgs.filter((msg) => !removed.has(msg.info.id)),
      )
      for (const msg of [...remove, ...reopened]) {
        yield* sessions.removeMessage({ sessionID, messageID: msg.info.id })
      }
      if (target && removeParts.length > 0) {
        target.parts = target.parts.slice(0, idx)
        for (const part of removeParts) {
          yield* sessions.removePart({ sessionID, messageID: target.info.id, partID: part.id })
        }
      }
      yield* sessions.clearRevert(sessionID)
      // The request that was cut keeps only what its remaining steps changed.
      if (target && removeParts.length > 0)
        yield* summary
          .summarize({
            sessionID,
            messageID: target.info.role === "user" ? target.info.id : target.info.parentID,
          })
          .pipe(Effect.ignore)
      yield* PlanSummary.sync(sessions, sessionID)
    })

    return Service.of({ revert, unrevert, changed, cleanup })
  }),
)

/** Where an undo to this message or part starts, and the file changes it takes back. */
function locate(messages: readonly SessionV1.WithParts[], input: { messageID: MessageID; partID?: PartID }) {
  let lastUser: SessionV1.User | undefined
  let point: { messageID: MessageID; partID?: PartID } | undefined
  const patches: Snapshot.Patch[] = []
  for (const msg of messages) {
    if (msg.info.role === "user") lastUser = msg.info
    const remaining = []
    for (const part of msg.parts) {
      if (point) {
        if (part.type === "patch") patches.push(part)
        continue
      }

      if ((msg.info.id === input.messageID && !input.partID) || part.id === input.partID) {
        const partID = remaining.some((item) => ["text", "tool"].includes(item.type)) ? input.partID : undefined
        point = {
          messageID: !partID && lastUser ? lastUser.id : msg.info.id,
          partID,
        }
      }
      remaining.push(part)
    }
  }
  return point && { point, patches }
}

/** The session's pending undo, when it has the snapshots to take its file changes back. */
function pending(session: Session.Info, messages: readonly SessionV1.WithParts[]): Snapshot.Pending | undefined {
  if (!session.revert?.snapshot) return
  return {
    snapshot: session.revert.snapshot,
    after: session.revert.after,
    kept: session.revert.kept,
    uncovered: session.revert.uncovered,
    patches: locate(messages, session.revert)?.patches ?? [],
  }
}

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    TaskIsolation.node,
    Session.node,
    Snapshot.node,
    EventV2Bridge.node,
    SessionSummary.node,
    SessionRunState.node,
    BackgroundJob.node,
    BrainKnowledge.node,
    BrainSkill.node,
    BrainWorkflow.node,
    Instruction.node,
    FreeModelGuests.node,
  ],
})

export * as SessionRevert from "./revert"
