export * as SavedKeys from "./saved-keys"

import { Effect, Layer, Option, Schema } from "effect"
import { parse, type ParseError } from "jsonc-parser"
import { ConfigManaged } from "@vectordevai/core/config/managed"
import { Credential } from "@vectordevai/core/credential"
import { makeGlobalNode } from "@vectordevai/core/effect/app-node"
import { Flag } from "@vectordevai/core/flag/flag"
import { FSUtil } from "@vectordevai/core/fs-util"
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
// account, which has a way of its own (FreeModels.CredentialsService).
const layer = Layer.effect(
  Credential.Service,
  Effect.gen(function* () {
    const auth = yield* Auth.Service
    const table = yield* Credential.Table
    const restricted = yield* restrictedElsewhere()

    const saved = Effect.fn("SavedKeys.saved")(function* () {
      // This engine has no zero data retention route, so while that is on it gets no key to send with.
      if (restricted || ZdrState.current().enabled) return []
      const all = yield* auth.all().pipe(
        // A store that cannot be opened leaves the models that need no key usable. The message never holds a key.
        Effect.tapError((error) =>
          Effect.logWarning("could not read the saved provider keys", { reason: error.message }),
        ),
        Effect.orElseSucceed((): Record<string, Auth.Info> => ({})),
      )
      // An organization's sign-in brings settings that only the ordinary engine fetches, such as which providers to use.
      if (Object.values(all).some((info) => info.type === "wellknown")) return []
      return Object.entries(all).flatMap(([id, info]) => {
        if (info.type !== "api" || id === ProviderV2.ID.vector || issuedBySignIn(info)) return []
        const integrationID = Integration.ID.make(id)
        return [
          new Credential.Info({
            id: Credential.appKeyID(integrationID),
            integrationID,
            label: "default",
            value: Credential.Key.make({
              type: "key",
              key: info.key,
              ...(info.metadata ? { metadata: info.metadata } : {}),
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
  deps: [Auth.node, Credential.tableNode, FSUtil.node],
})

const issuedBySignIn = (info: Auth.Api) =>
  info.metadata?.vector_plugin_oauth !== undefined || info.metadata?.oauth_access !== undefined

const LISTS = ["enabled_providers", "disabled_providers"]
const COMPANY = [...LISTS, "provider", "providers"]

// Settings this engine does not read may say which providers may be used, or where their requests go: the company's
// policy on this computer, and the settings named in the environment. Where they do, no key is handed over, rather than
// one used in a way they rule out.
const restrictedElsewhere = Effect.fnUntraced(function* () {
  const fs = yield* FSUtil.Service
  const read = (file: string) =>
    fs.readFileStringSafe(file).pipe(
      Effect.map((text) => text ?? "{}"),
      Effect.orElseSucceed(() => ""),
    )
  const managed = ConfigManaged.read()
  const company = [...(yield* Effect.forEach(managed.files, read)), ...managed.policies.map((policy) => policy.text)]
  const named = [
    ...(Flag.VECTOR_CONFIG_CONTENT ? [Flag.VECTOR_CONFIG_CONTENT] : []),
    ...(Flag.VECTOR_AGENT_CONFIG ? [yield* read(Flag.VECTOR_AGENT_CONFIG)] : []),
  ]
  return company.some((text) => mentions(text, COMPANY)) || named.some((text) => mentions(text, LISTS))
})

const decodeSettings = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))
const decodeLock = Schema.decodeUnknownOption(Schema.Struct({ locked_keys: Schema.Array(Schema.String) }))
const decodePolicies = Schema.decodeUnknownOption(Schema.Struct({ policies: Schema.Unknown }))

// Text that cannot be read or parsed counts as mentioning them.
function mentions(text: string, keys: readonly string[]) {
  const errors: ParseError[] = []
  const settings = Option.getOrUndefined(decodeSettings(parse(text, errors, { allowTrailingComma: true })))
  if (!settings || errors.length) return true
  const locked = Option.getOrUndefined(decodeLock(settings.local))?.locked_keys ?? []
  return (
    keys.some((key) => settings[key] !== undefined || locked.includes(key)) ||
    Option.isSome(decodePolicies(settings.experimental))
  )
}
