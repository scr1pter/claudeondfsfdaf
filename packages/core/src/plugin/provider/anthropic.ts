import { Effect } from "effect"
import { ProviderV2 } from "../../provider"
import { define } from "../internal"

export const AnthropicPlugin = define({
  id: "anthropic",
  effect: Effect.fn(function* (ctx) {
    yield* ctx.catalog.transform(
      Effect.fn(function* (evt) {
        // As in a chat, only Anthropic itself is told these names, not each provider that speaks its API.
        if (!evt.provider.get(ProviderV2.ID.anthropic)) return
        evt.provider.update(ProviderV2.ID.anthropic, (provider) => {
          provider.request.headers["anthropic-beta"] =
            "interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14"
        })
      }),
    )
    yield* ctx.aisdk.sdk(
      Effect.fn(function* (evt) {
        if (evt.package !== "@ai-sdk/anthropic") return
        const mod = yield* Effect.promise(() => import("@ai-sdk/anthropic"))
        evt.sdk = mod.createAnthropic(evt.options)
      }),
    )
  }),
})
