export * as Policy from "./policy"

import { makeLocationNode } from "./effect/app-node"
import { Context, Effect as EffectRuntime, Layer, Schema } from "effect"
import { Wildcard } from "./util/wildcard"
import { Location } from "./location"

export const Effect = Schema.Literals(["allow", "deny"]).annotate({ identifier: "Policy.Effect" })
export type Effect = typeof Effect.Type

export class Info extends Schema.Class<Info>("Policy.Info")({
  action: Schema.String,
  effect: Effect,
  resource: Schema.String,
}) {}

/** The providers the settings leave in use: all but `disabled`, and with `enabled` none but those. */
export type Providers = { readonly enabled?: readonly string[]; readonly disabled?: readonly string[] }

export interface Interface {
  readonly load: (statements: Info[], providers?: Providers) => EffectRuntime.Effect<void>
  readonly evaluate: (action: string, resource: string, fallback: Effect) => EffectRuntime.Effect<Effect>
  readonly hasStatements: () => boolean
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/Policy") {}

const layer = Layer.effect(
  Service,
  EffectRuntime.gen(function* () {
    let statements: Info[] = []
    let providers: Providers = {}
    yield* Location.Service

    return Service.of({
      load: EffectRuntime.fn("Policy.load")(function* (input, lists = {}) {
        statements = input
        providers = lists
      }),
      hasStatements: () => statements.length > 0 || providers.enabled !== undefined || providers.disabled !== undefined,
      evaluate: EffectRuntime.fn("Policy.evaluate")(function* (action, resource, fallback) {
        // No statement brings back a provider the lists leave out.
        if (
          action === "provider.use" &&
          (providers.disabled?.includes(resource) || (providers.enabled && !providers.enabled.includes(resource)))
        )
          return "deny"
        return (
          statements.findLast(
            (statement) => Wildcard.match(action, statement.action) && Wildcard.match(resource, statement.resource),
          )?.effect ?? fallback
        )
      }),
    })
  }),
)

export const locationLayer = layer

export const node = makeLocationNode({ service: Service, layer, deps: [Location.node] })
