import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Deferred, Effect, Layer, Schema, Context } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { SessionID } from "@/session/schema"
import { QuestionID } from "./schema"
import { EventV2Bridge } from "@/event-v2-bridge"
import { QuestionV1 } from "@vectordevai/schema/question-v1"
import { TaskPlace } from "@/task/place"

export const Option = QuestionV1.Option
export type Option = typeof Option.Type
export const Info = QuestionV1.Info
export type Info = typeof Info.Type
export const Prompt = QuestionV1.Prompt
export type Prompt = typeof Prompt.Type
export const Tool = QuestionV1.Tool
export type Tool = typeof Tool.Type
export const Request = QuestionV1.Request
export type Request = typeof Request.Type
export const Answer = QuestionV1.Answer
export type Answer = typeof Answer.Type
export const Reply = QuestionV1.Reply
export type Reply = typeof Reply.Type
export const Replied = QuestionV1.Replied
export const Rejected = QuestionV1.Rejected
export const Event = QuestionV1.Event

/** What a caller tells its model when no one answered a question in time (`sizing.subagents.ask_timeout`). */
export const TIMED_OUT =
  "No one answered within the time limit. Continue with your best judgement and state your assumption in your report."

export class RejectedError extends Schema.TaggedErrorClass<RejectedError>()("QuestionRejectedError", {
  /** No one answered in time: the caller carries on with its own judgement rather than stopping its turn. */
  timedOut: Schema.optional(Schema.Boolean),
}) {
  override get message() {
    return this.timedOut ? TIMED_OUT : "The user dismissed this question"
  }
}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("Question.NotFoundError", {
  requestID: QuestionID,
}) {}

interface PendingEntry {
  info: Request
  deferred: Deferred.Deferred<ReadonlyArray<Answer>, RejectedError>
}

interface State {
  pending: Map<QuestionID, PendingEntry>
}

// Service

export interface Interface {
  readonly ask: (input: {
    sessionID: SessionID
    questions: ReadonlyArray<Info>
    tool?: Tool
    metadata?: Request["metadata"]
  }) => Effect.Effect<ReadonlyArray<Answer>, RejectedError>
  readonly reply: (input: {
    requestID: QuestionID
    answers: ReadonlyArray<Answer>
  }) => Effect.Effect<void, NotFoundError>
  readonly reject: (requestID: QuestionID) => Effect.Effect<void, NotFoundError>
  /**
   * Withdraws an unanswered question as timed out, failing only its asker with `RejectedError({ timedOut: true })`.
   * Returns whether it was still pending.
   */
  readonly expire: (requestID: string) => Effect.Effect<boolean>
  readonly list: () => Effect.Effect<ReadonlyArray<Request>>
}

export class Service extends Context.Service<Service, Interface>()("@vector/Question") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const state = yield* InstanceState.make<State>(
      Effect.fn("Question.state")(function* () {
        const state = {
          pending: new Map<QuestionID, PendingEntry>(),
        }

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            for (const item of state.pending.values()) {
              yield* Deferred.fail(item.deferred, new RejectedError())
            }
            state.pending.clear()
          }),
        )

        return state
      }),
    )

    const ask = Effect.fn("Question.ask")(
      function* (input: {
        sessionID: SessionID
        questions: ReadonlyArray<Info>
        tool?: Tool
        metadata?: Request["metadata"]
      }) {
        const pending = (yield* InstanceState.get(state)).pending
        const id = QuestionID.ascending()
        yield* Effect.logInfo("asking", { id, questions: input.questions.length })
        const deferred = yield* Deferred.make<ReadonlyArray<Answer>, RejectedError>()
        const info: Request = {
          id,
          sessionID: input.sessionID,
          questions: input.questions,
          tool: input.tool,
          ...(input.metadata ? { metadata: input.metadata } : {}),
        }
        pending.set(id, { info, deferred })
        yield* events.publish(Event.Asked, info)

        return yield* Deferred.await(deferred).pipe(
          // A question whose asker stopped waiting is withdrawn, so clients stop showing it.
          Effect.onInterrupt(() =>
            pending.has(id)
              ? events.publish(Event.Rejected, { sessionID: info.sessionID, requestID: id })
              : Effect.void,
          ),
          Effect.ensuring(
            Effect.sync(() => {
              pending.delete(id)
            }),
          ),
        )
      },
      (effect, input) => TaskPlace.atHome(input.sessionID)(effect),
    )

    const reply = Effect.fn("Question.reply")(function* (input: {
      requestID: QuestionID
      answers: ReadonlyArray<Answer>
    }) {
      const pending = (yield* InstanceState.get(state)).pending
      const existing = pending.get(input.requestID)
      if (!existing) {
        yield* Effect.logWarning("reply for unknown request", { requestID: input.requestID })
        return yield* new NotFoundError({ requestID: input.requestID })
      }
      pending.delete(input.requestID)
      yield* Effect.logInfo("replied", { requestID: input.requestID, answers: input.answers.length })
      yield* events.publish(Event.Replied, {
        sessionID: existing.info.sessionID,
        requestID: existing.info.id,
        answers: input.answers.map((a) => [...a]),
      })
      yield* Deferred.succeed(existing.deferred, input.answers)
    })

    const reject = Effect.fn("Question.reject")(function* (requestID: QuestionID) {
      const pending = (yield* InstanceState.get(state)).pending
      const existing = pending.get(requestID)
      if (!existing) {
        yield* Effect.logWarning("reject for unknown request", { requestID })
        return yield* new NotFoundError({ requestID })
      }
      pending.delete(requestID)
      yield* Effect.logInfo("rejected", { requestID })
      yield* events.publish(Event.Rejected, {
        sessionID: existing.info.sessionID,
        requestID: existing.info.id,
      })
      yield* Deferred.fail(existing.deferred, new RejectedError())
    })

    const expire = Effect.fn("Question.expire")(function* (requestID: string) {
      const pending = (yield* InstanceState.get(state)).pending
      const existing = pending.get(requestID as QuestionID)
      if (!existing) return false
      pending.delete(existing.info.id)
      yield* Effect.logInfo("expired", { requestID })
      yield* events.publish(Event.Rejected, { sessionID: existing.info.sessionID, requestID: existing.info.id })
      yield* Deferred.fail(existing.deferred, new RejectedError({ timedOut: true }))
      return true
    })

    const list = Effect.fn("Question.list")(function* () {
      const pending = (yield* InstanceState.get(state)).pending
      return Array.from(pending.values(), (x) => x.info)
    })

    return Service.of({ ask, reply, reject, expire, list })
  }),
)

export const node = LayerNode.make({ service: Service, layer: layer, deps: [EventV2Bridge.node] })

export * as Question from "."
