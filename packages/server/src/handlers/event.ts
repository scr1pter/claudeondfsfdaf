import { ComputerPrivacy } from "../computer-privacy"
import { Database } from "@vectordevai/core/database/database"
import { SessionAccountingOutput } from "@vectordevai/core/session/accounting-output"
import { EventV2 } from "@vectordevai/core/event"
import { Effect, Option, Schema, Stream } from "effect"
import { HttpServerResponse } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { Sse } from "effect/unstable/encoding"
import { Api } from "../api"
import { EventSchema } from "../event-schema"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { RequestOwner } from "../request-owner"
import { SessionAudienceHttp } from "../session-audience"
import {
  allowsSession,
  guestWorkspaceDirectory,
  RequestPrincipal,
} from "@vectordevai/protocol/middleware/authorization"

const subscriberCapacity = 256

function eventData(data: unknown): Sse.Event {
  return {
    _tag: "Event",
    event: "message",
    id: undefined,
    data: JSON.stringify(data),
  }
}

export const EventHandler = HttpApiBuilder.group(Api, "server.event", (handlers) =>
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    // Read when the routes are built, so a host serving them has nothing more to provide per request.
    const audience = yield* SessionAudience.Service
    const database = yield* Database.Service
    // An event the union cannot encode is skipped: failing on it would end the stream for every event after it.
    const schema = yield* EventSchema
    const encode = Schema.encodeUnknownOption(schema)
    return handlers.handleRaw("event.subscribe", () =>
      Effect.gen(function* () {
        const principal = yield* RequestPrincipal
        const project = yield* ComputerPrivacy.projector
        const owner = yield* RequestOwner.owner
        const connected = {
          id: EventV2.ID.create(),
          type: "server.connected",
          data: {},
        }
        const output = Stream.unwrap(
          Effect.gen(function* () {
            // Acquiring the bounded stream installs its listener before readiness is observable.
            const live = yield* EventV2.allBounded(events, subscriberCapacity)
            return Stream.make(connected).pipe(
              Stream.concat(
                live.pipe(
                  Stream.filterEffect((event) =>
                    SessionAudienceHttp.envelope(event, owner).pipe(
                      Effect.provideService(SessionAudience.Service, audience),
                      Effect.map((allowed) => {
                        if (!allowed) return false
                        if (allowsSession(principal, event.durable?.aggregateID ?? "")) return true
                        if (principal.kind === "owner") return true
                        const directory = guestWorkspaceDirectory(principal, event.location?.workspaceID)
                        return directory !== undefined && directory === event.location?.directory
                      }),
                    ),
                  ),
                  Stream.mapEffect((event) => SessionAccountingOutput.project(database.db, event)),
                ),
              ),
            )
          }),
        ).pipe(
          Stream.mapEffect((event) => (owner ? Effect.succeed(event) : project(event))),
          Stream.map((event) => encode(event)),
          Stream.filter(Option.isSome),
          Stream.map((encoded) => eventData(encoded.value)),
          Stream.pipeThroughChannel(Sse.encode()),
        )
        const heartbeat = Stream.tick("15 seconds").pipe(Stream.map(() => ": heartbeat\n\n"))
        return HttpServerResponse.stream(
          output.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
          {
            contentType: "text/event-stream",
            headers: {
              "Cache-Control": "no-cache, no-transform",
              "X-Accel-Buffering": "no",
              "X-Content-Type-Options": "nosniff",
            },
          },
        )
      }),
    )
  }),
)
