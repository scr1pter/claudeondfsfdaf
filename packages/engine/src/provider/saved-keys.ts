export * as SavedKeys from "./saved-keys"

import { Effect, Layer } from "effect"
import { pickBy } from "remeda"
import { AgentApi } from "@vectordevai/core/agent-api"
import { Credential } from "@vectordevai/core/credential"
import { makeGlobalNode } from "@vectordevai/core/effect/app-node"
import { ProviderV2 } from "@vectordevai/core/provider"
import { Integration } from "@vectordevai/schema/integration"
import { Auth } from "@/auth"
import { ZdrState } from "@/zdr/state"

// The provider keys saved in the app, for the second engine, which agents in their own workspace run on. It keeps
// credentials in a table of its own that nothing in the app writes. The saved keys are read beside that table each time
// it is asked and never copied into it, so one replaced or removed in the app counts for an agent's next model call.
//
// Only API keys are handed over. A sign-in is renewed by the engine that made it, and two engines renewing one token
// would lose the sign-in, so sign-ins and the keys they issue stay with the ordinary engine. So does the Vector
// account, which has a way of its own (FreeModels.CredentialsService). Whether and where a key may be sent is for the
// settings to say, which that engine is handed too (SettledSettings).
const layer = Layer.effect(
  Credential.Service,
  Effect.gen(function* () {
    const auth = yield* Auth.Service
    const table = yield* Credential.Table

    const saved = Effect.fn("SavedKeys.saved")(function* () {
      // This engine has no zero data retention route, so while that is on it gets no key to send with.
      if (ZdrState.current().enabled) return []
      const all = yield* auth.all().pipe(
        // A store that cannot be opened leaves the models that need no key usable. The message never holds a key.
        Effect.tapError((error) =>
          Effect.logWarning("could not read the saved provider keys", { reason: error.message }),
        ),
        Effect.orElseSucceed((): Record<string, Auth.Info> => ({})),
      )
      return Object.entries(all).flatMap(([id, info]) => {
        if (info.type !== "api" || id === ProviderV2.ID.vector || issuedBySignIn(info)) return []
        const integrationID = Integration.ID.make(id)
        // Only what an address asks for. Whatever else was saved beside a key would go to the model's server.
        const metadata = pickBy(info.metadata ?? {}, (_, name) => ACCOUNT_VALUES.has(name))
        return [
          new Credential.Info({
            id: Credential.appKeyID(integrationID),
            integrationID,
            label: "default",
            value: Credential.Key.make({
              type: "key",
              key: info.key,
              ...(Object.keys(metadata).length ? { metadata } : {}),
            }),
          }),
        ]
      })
    })

    return Credential.Service.of({
      // The last one counts (Integration.resolveConnections). Nothing says when a key was saved in the app, so it goes
      // last: it is the one the person sees in Settings.
      all: () => Effect.zipWith(table.all(), saved(), (rows, keys) => [...rows, ...keys]),
      list: (integrationID) =>
        Effect.zipWith(table.list(integrationID), saved(), (rows, keys) => [
          ...rows,
          ...keys.filter((item) => item.integrationID === integrationID),
        ]),
      get: (id) =>
        Credential.isAppKey(id)
          ? saved().pipe(Effect.map((keys) => keys.find((item) => item.id === id)))
          : table.get(id),
      create: table.create,
      // The app's store has no labels.
      update: (id, updates) => (Credential.isAppKey(id) ? Effect.void : table.update(id, updates)),
      remove: (id) =>
        Credential.isAppKey(id)
          ? Effect.gen(function* () {
              const key = (yield* saved()).find((item) => item.id === id)
              if (key) yield* auth.remove(key.integrationID).pipe(Effect.orDie)
            })
          : table.remove(id),
    })
  }),
)

export const node = makeGlobalNode({
  service: Credential.Service,
  layer,
  deps: [Auth.node, Credential.tableNode],
})

const issuedBySignIn = (info: Auth.Api) =>
  info.metadata?.vector_plugin_oauth !== undefined || info.metadata?.oauth_access !== undefined

const ACCOUNT_VALUES = new Set(Object.values(AgentApi.ACCOUNT_VALUES))
