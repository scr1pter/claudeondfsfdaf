import { VectorEvent } from "@vectordevai/protocol/groups/event"
import { Context, Schema } from "effect"

/**
 * The events GET /api/event sends: the server's own union unless the host serving these routes publishes more and
 * documents them, as the engine does. An event the union does not list is left out of the stream.
 */
export const EventSchema = Context.Reference<Schema.Encoder<unknown>>("@vector/ServerEventSchema", {
  defaultValue: () => VectorEvent,
})
