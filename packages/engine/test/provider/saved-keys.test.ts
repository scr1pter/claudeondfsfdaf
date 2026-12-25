import { afterEach, describe, expect } from "bun:test"
import { rm } from "node:fs/promises"
import path from "node:path"
import { Credential } from "@vectordevai/core/credential"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FreeModels } from "@vectordevai/core/free-models"
import { Global } from "@vectordevai/core/global"
import { Integration } from "@vectordevai/schema/integration"
import { Effect } from "effect"
import { Auth } from "../../src/auth"
import { AppNodeBuilderV1 } from "../../src/effect/app-node-builder-v1"
import { testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([Credential.node, Credential.tableNode, FreeModels.credentialsNode, Auth.node]),
    AppNodeBuilderV1.accountReplacements,
  ),
)

const openai = Integration.ID.make("openai")
const key = (value: string) => Credential.Key.make({ type: "key", key: value })

afterEach(() => rm(path.join(Global.Path.data, "auth.json"), { force: true }))

describe("SavedKeys", () => {
  it.instance("answers with the keys saved in the app and copies none into the table", () =>
    Effect.gen(function* () {
      const auth = yield* Auth.Service
      const credentials = yield* Credential.Service
      const table = yield* Credential.Table
      yield* auth.set("openai", { type: "api", key: "one" })
      // Of what was saved beside a key only the account an address asks for goes over: the rest would be sent along.
      yield* auth.set("cloudflare-workers-ai", {
        type: "api",
        key: "two",
        metadata: { accountId: "account", gatewayId: "gateway" },
      })

      expect((yield* credentials.all()).map((item) => [item.integrationID, item.value])).toEqual([
        [openai, key("one")],
        [
          Integration.ID.make("cloudflare-workers-ai"),
          Credential.Key.make({ type: "key", key: "two", metadata: { accountId: "account" } }),
        ],
      ])
      const saved = (yield* credentials.list(openai))[0]
      expect(saved?.id).toBe(Credential.appKeyID(openai))
      expect(yield* table.all()).toEqual([])

      // Read as it is now each time.
      yield* auth.set("openai", { type: "api", key: "three" })
      expect((yield* credentials.get(saved!.id))?.value).toEqual(key("three"))
      yield* credentials.remove(saved!.id)
      expect(yield* auth.get("openai")).toBeUndefined()
      expect(yield* credentials.get(saved!.id)).toBeUndefined()
      expect(yield* credentials.list(openai)).toEqual([])
    }),
  )

  it.instance("puts the key saved in the app after the table's, so it is the one that counts", () =>
    Effect.gen(function* () {
      const auth = yield* Auth.Service
      const credentials = yield* Credential.Service
      yield* auth.set("openai", { type: "api", key: "from the app" })
      yield* credentials.create({ integrationID: openai, value: key("from the table") })

      expect((yield* credentials.list(openai)).map((item) => item.value)).toEqual([
        key("from the table"),
        key("from the app"),
      ])
      yield* auth.remove("openai")
      const left = yield* credentials.list(openai)
      expect(left.map((item) => item.value)).toEqual([key("from the table")])
      yield* credentials.remove(left[0]!.id)
      expect(yield* credentials.list(openai)).toEqual([])
    }),
  )

  it.instance("hands over no sign-in, no key a sign-in issued and not the Vector account", () =>
    Effect.gen(function* () {
      const auth = yield* Auth.Service
      const credentials = yield* Credential.Service
      const account = yield* FreeModels.CredentialsService
      yield* auth.set("openai", { type: "oauth", access: "access", refresh: "refresh", expires: 1 })
      yield* auth.set("digitalocean", { type: "api", key: "issued", metadata: { oauth_access: "yes" } })
      yield* auth.set("fixture", { type: "api", key: "issued", metadata: { vector_plugin_oauth: "yes" } })
      yield* auth.set("vector", { type: "api", key: "account" })
      yield* auth.set("groq", { type: "api", key: "own" })

      expect((yield* credentials.all()).map((item) => item.integrationID)).toEqual([Integration.ID.make("groq")])
      expect(yield* credentials.get(Credential.appKeyID(openai))).toBeUndefined()
      // The account reaches the free and Codium routes, which know what may be sent with it.
      expect(yield* account.get("vector")).toBe("account")

      // An organization's sign-in is none of a provider's keys. What it says about providers is in the settings.
      yield* auth.set("https://example.test", { type: "wellknown", key: "TOKEN", token: "token" })
      expect((yield* credentials.all()).map((item) => item.integrationID)).toEqual([Integration.ID.make("groq")])
    }),
  )
})
