export * as ConfigProviderPlugin from "./provider"

import { define } from "../../plugin/internal"
import { Effect, Option, Schema } from "effect"
import { Catalog } from "../../catalog"
import { Config } from "../../config"
import { ModelV2 } from "../../model"
import { ProviderV2 } from "../../provider"
import { ConfigProvider } from "../provider"
import { ConfigMigrateV1 } from "../../v1/config/migrate"

export const Plugin = define({
  id: "config-provider",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const catalogs = yield* Catalog.Service
    yield* ctx.integration.transform(
      Effect.fn(function* (integrations) {
        const files = (yield* config.entries()).filter(
          (entry): entry is Config.Document => entry.type === "document" && config.executable?.(entry) !== false,
        )
        for (const file of files) {
          for (const [id, item] of Object.entries(file.info.providers ?? {})) {
            // Named here, a provider the catalog does not know may use the key saved for it (providerCredentialAllowed).
            const integrationID = id
            integrations.update(integrationID, (integration) => {
              integration.name = item.name ?? integration.name
            })
            if (item.env !== undefined && config.scope?.(file) !== "project") {
              integrations.method.update({
                integrationID,
                method: { type: "env", names: [...item.env] },
              })
            }
          }
        }
      }),
    )

    yield* ctx.catalog.transform(
      Effect.fn(function* (catalog) {
        const entries = yield* config.entries()
        const files = entries.filter(
          (entry): entry is Config.Document => entry.type === "document" && config.executable?.(entry) !== false,
        )
        const configuredDefault = Config.latest(files, "model")
        if (configuredDefault !== undefined) {
          const model = ModelV2.parse(configuredDefault)
          catalog.model.default.set(model.providerID, model.modelID)
        }
        const addresses = new Map<string, Address>()
        for (const file of files) {
          for (const [id, written] of Object.entries(file.info.providers ?? {})) {
            const older = file.older?.[id]
            const record = catalog.provider.get(id)
            const item = older
              ? Option.getOrElse(
                  decodeProvider(
                    ConfigMigrateV1.migrateProvider(older, {
                      package: record && packageOf(record.provider.api),
                      model: (model) => {
                        const api = record?.models.get(model)?.api
                        return api && packageOf(api)
                      },
                    }),
                  ),
                  () => written,
                )
              : written
            const project = config.scope?.(file) === "project"
            // A project may not point a provider, and the user's key for it, at plain HTTP off this machine. The
            // user's own config may, for an Ollama or LM Studio host on their network.
            if (project && !ConfigProvider.endpointsAllowed(item)) continue
            const providerID = id
            addresses.set(id, addressOf(item, older?.options?.baseURL, addresses.get(id)))
            catalog.provider.update(providerID, (provider) => {
              if (item.name !== undefined) provider.name = item.name
              if (older && item.api) {
                // The older settings change what they name and leave the catalog the rest: its address, and what a
                // provider with a route of its own is.
                const known = record && provider.api.type === "native" && !older.npm && !item.api.url
                provider.api = {
                  ...provider.api,
                  ...(known ? {} : item.api),
                  settings: {
                    ...provider.api.settings,
                    ...item.api.settings,
                    // For the models with a package of their own, which send the key another way than the provider's.
                    ...(!project && older.options?.apiKey ? { apiKey: older.options.apiKey } : {}),
                  },
                }
              }
              if (!older && item.api !== undefined) provider.api = { ...item.api }
              if (item.request !== undefined) {
                Object.assign(
                  provider.request.headers,
                  project ? ConfigProvider.projectHeaders(item.request.headers) : item.request.headers,
                )
                Object.assign(
                  provider.request.body,
                  project ? ConfigProvider.projectBody(item.request.body) : item.request.body,
                )
              }
            })
            for (const [id, config] of Object.entries(item.models ?? {})) {
              // A model of the catalog under a name of the person's own keeps what the catalog says about it.
              const renamed = older?.models?.[id]?.id
              const source = renamed === undefined ? undefined : catalog.model.get(providerID, renamed)
              if (source && !catalog.model.get(providerID, id))
                catalog.model.update(providerID, id, (model) => Object.assign(model, structuredClone(source)))
              catalog.model.update(providerID, id, (model) => {
                if (config.family !== undefined) model.family = config.family
                if (config.name !== undefined) model.name = config.name
                if (config.api !== undefined) model.api = { ...model.api, ...config.api }
                if (config.capabilities !== undefined) {
                  model.capabilities = {
                    tools: config.capabilities.tools,
                    input: [...config.capabilities.input],
                    output: [...config.capabilities.output],
                  }
                }
                if (config.request !== undefined) {
                  Object.assign(
                    model.request.headers,
                    project ? ConfigProvider.projectHeaders(config.request.headers) : config.request.headers,
                  )
                  Object.assign(
                    model.request.body,
                    project ? ConfigProvider.projectBody(config.request.body) : config.request.body,
                  )
                  if (config.request.variant !== undefined) model.request.variant = config.request.variant
                }
                if (config.variants !== undefined) {
                  for (const variant of config.variants) {
                    let existing = model.variants.find((item) => item.id === variant.id)
                    if (!existing) {
                      existing = {
                        id: variant.id,
                        headers: {},
                        body: {},
                      }
                      model.variants.push(existing)
                    }
                    Object.assign(
                      existing.headers,
                      project ? ConfigProvider.projectHeaders(variant.headers) : variant.headers,
                    )
                    Object.assign(existing.body, project ? ConfigProvider.projectBody(variant.body) : variant.body)
                  }
                }
                if (config.cost !== undefined) {
                  model.cost = (Array.isArray(config.cost) ? config.cost : [config.cost]).map((cost) => ({
                    tier: cost.tier && { ...cost.tier },
                    input: cost.input,
                    output: cost.output,
                    cache: {
                      read: cost.cache?.read ?? 0,
                      write: cost.cache?.write ?? 0,
                    },
                  }))
                }
                if (config.disabled !== undefined) model.enabled = !config.disabled
                if (config.limit !== undefined) model.limit = { ...model.limit, ...config.limit }
              })
            }
            // As on the other engine, the lists leave models of the catalog out of use, and name them by their own ID.
            if (older?.whitelist || older?.blacklist)
              for (const model of catalog.provider.get(id)?.models.keys() ?? []) {
                if (!older.blacklist?.includes(model) && older.whitelist?.includes(model) !== false) continue
                catalog.model.update(providerID, model, (draft) => (draft.enabled = false))
              }
          }
        }
        // The address the settings give a provider is where its key and the person's words go. Some of its models have
        // one of their own in the catalog, which would send them past it.
        for (const [id, address] of addresses) {
          for (const model of catalog.provider.get(id)?.models.values() ?? []) {
            if (!address.url || !model.api.url || (!address.every && address.own.has(model.id))) continue
            catalog.model.update(id, model.id, (draft) => (draft.api.url = address.url))
          }
        }
      }),
    )

    // Every provider the transform above loaded is listed with or without a key, as V1 lists it: a local server such
    // as LM Studio's needs none, though it shares a built-in integration's ID. The plugin API has no way to say so, so
    // this runs on the catalog itself, straight after that transform.
    yield* catalogs.transform(
      Effect.fn(function* (catalog) {
        const files = (yield* config.entries()).filter(
          (entry): entry is Config.Document => entry.type === "document" && config.executable?.(entry) !== false,
        )
        for (const file of files) {
          for (const [id, item] of Object.entries(file.info.providers ?? {})) {
            if (config.scope?.(file) === "project" && !ConfigProvider.endpointsAllowed(item)) continue
            catalog.provider.configure(ProviderV2.ID.make(id))
          }
        }
      }),
    )
  }),
})

const decodeProvider = Schema.decodeUnknownOption(ConfigProvider.Info, { onExcessProperty: "ignore" })

/**
 * Where the settings send a provider's requests, and the models they give an address of their own. An older
 * `options.baseURL` holds for every model, as on the other engine.
 */
type Address = { readonly url?: string; readonly every: boolean; readonly own: ReadonlySet<string> }

function addressOf(item: ConfigProvider.Info, baseURL: string | undefined, before: Address | undefined): Address {
  const url = endpoint(item)
  return {
    url: url ?? before?.url,
    every: url === undefined ? before?.every === true : Boolean(baseURL),
    own: new Set([
      ...(before?.own ?? []),
      ...Object.entries(item.models ?? {}).flatMap(([id, model]) => (endpoint(model) === undefined ? [] : [id])),
    ]),
  }
}

// The catalog also takes a baseURL in the request body as the address.
function endpoint(item: Pick<ConfigProvider.Info, "request"> & { readonly api?: object }) {
  const url = item.request?.body?.baseURL ?? (item.api && "url" in item.api ? item.api.url : undefined)
  return typeof url === "string" && url ? url : undefined
}

const packageOf = (api: ProviderV2.Api) => (api.type === "aisdk" ? api.package : undefined)
