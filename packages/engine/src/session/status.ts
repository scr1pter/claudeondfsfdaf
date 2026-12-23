import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { InstanceState } from "@/effect/instance-state"
import { SessionID } from "./schema"
import { Effect, Layer, Context } from "effect"
import { EventV2Bridge } from "@/event-v2-bridge"
import { SessionStatusEvent } from "@vectordevai/schema/session-status-event"
import { TaskPlace } from "@/task/place"

export const Info = SessionStatusEvent.Info
export type Info = SessionStatusEvent.Info

export const Event = SessionStatusEvent

export interface Interface {
  readonly get: (sessionID: SessionID) => Effect.Effect<Info>
  readonly list: () => Effect.Effect<Map<SessionID, Info>>
  /** Whether a session is at work in any open folder of this checkout, a subfolder opened on its own among them. */
  readonly working: (worktree: string) => Effect.Effect<boolean>
  readonly set: (sessionID: SessionID, status: Info) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vector/SessionStatus") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service

    // Every open folder's statuses, idle ones left out.
    const folders = new Set<{ readonly worktree: string; readonly data: Map<SessionID, Info> }>()

    const state = yield* InstanceState.make(
      Effect.fn("SessionStatus.state")(function* (ctx) {
        const folder = { worktree: ctx.worktree, data: new Map<SessionID, Info>() }
        folders.add(folder)
        yield* Effect.addFinalizer(() => Effect.sync(() => folders.delete(folder)))
        return folder.data
      }),
    )

    const get = Effect.fn("SessionStatus.get")(
      function* (sessionID: SessionID) {
        const data = yield* InstanceState.get(state)
        return data.get(sessionID) ?? { type: "idle" as const }
      },
      (effect, sessionID) => TaskPlace.atHome(sessionID)(effect),
    )

    const list = Effect.fn("SessionStatus.list")(function* () {
      return new Map(yield* InstanceState.get(state))
    }, TaskPlace.atHome())

    const working = (worktree: string) =>
      Effect.sync(() => [...folders].some((folder) => folder.worktree === worktree && folder.data.size > 0))

    const set = Effect.fn("SessionStatus.set")(
      function* (sessionID: SessionID, status: Info) {
        const data = yield* InstanceState.get(state)
        yield* events.publish(Event.Status, { sessionID, status })
        if (status.type === "idle") {
          yield* events.publish(Event.Idle, { sessionID })
          data.delete(sessionID)
          return
        }
        data.set(sessionID, status)
      },
      (effect, sessionID) => TaskPlace.atHome(sessionID)(effect),
    )

    return Service.of({ get, list, working, set })
  }),
)

export const node = LayerNode.make({ service: Service, layer: layer, deps: [EventV2Bridge.node] })

export * as SessionStatus from "./status"
