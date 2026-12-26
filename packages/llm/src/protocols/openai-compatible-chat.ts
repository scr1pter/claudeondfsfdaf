import { Effect, Schema, Struct } from "effect"
import { Route, type RouteRoutedModelInput } from "../route/client"
import { Endpoint } from "../route/endpoint"
import { Framing } from "../route/framing"
import { Protocol } from "../route/protocol"
import * as OpenAIChat from "./openai-chat"

const ADAPTER = "openai-compatible-chat"

export type OpenAICompatibleChatModelInput = RouteRoutedModelInput

// What makes the request the conversation it is. No option replaces it.
const own = Struct.pick(OpenAIChat.bodyFields, [
  "model",
  "messages",
  "tools",
  "tool_choice",
  "stream",
  "stream_options",
])
const OWN = new Set([...Object.keys(own), "system"])

// Every other field is the server's to judge: some take shapes that OpenAI's own API does not.
const OpenAICompatibleChatBody = Schema.StructWithRest(Schema.Struct(own), [Schema.Record(Schema.String, Schema.Any)])
export type OpenAICompatibleChatBody = Schema.Schema.Type<typeof OpenAICompatibleChatBody>

/**
 * `OpenAIChat.protocol`, and `providerOptions.compatible`: request fields as the server spells them. Many compatible
 * servers take fields OpenAI's own API does not, such as `thinking` and `top_k`. They win over the generation options.
 */
export const protocol = Protocol.make({
  id: OpenAIChat.protocol.id,
  body: {
    schema: OpenAICompatibleChatBody,
    from: (request) =>
      OpenAIChat.protocol.body.from(request).pipe(
        Effect.map(
          (body): OpenAICompatibleChatBody => ({
            ...body,
            ...Object.fromEntries(
              Object.entries(request.providerOptions?.compatible ?? {}).filter(([key]) => !OWN.has(key)),
            ),
          }),
        ),
      ),
  },
  stream: OpenAIChat.protocol.stream,
})

/**
 * Route for non-OpenAI providers that expose an OpenAI Chat-compatible
 * `/chat/completions` endpoint. Reuses `OpenAIChat.protocol`'s messages and
 * stream, with a route id of its own so providers can be resolved per-family without
 * colliding with native OpenAI. Provider helpers configure the route endpoint
 * before model selection.
 */
export const route = Route.make({
  id: ADAPTER,
  protocol,
  endpoint: Endpoint.path("/chat/completions"),
  framing: Framing.sse,
})

export * as OpenAICompatibleChat from "./openai-compatible-chat"
