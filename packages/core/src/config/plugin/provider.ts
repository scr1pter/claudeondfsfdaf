export * as ConfigProviderPlugin from "./provider"

import { define } from "../../plugin/internal"
import { Effect } from "effect"
import { Catalog } from "../../catalog"
import { Config } from "../../config"
import { ModelV2 } from "../../model"
import { ProviderV2 } from "../../provider"
import { ConfigProvider } from "../provider"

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
        const configuredIntegrations = new Set(
          files.flatMap((file) =>
            Object.entries(file.info.providers ?? {}).flatMap(([id, provider]) =>
              provider.env === undefined || config.scope?.(file) === "project" ? [] : [id],
            ),
          ),
        )
        for (const file of files) {
          for (const [id, item] of Object.entries(file.info.providers ?? {})) {
            const integrationID = id
            if (!configuredIntegrations.has(id) && !integrations.get(integrationID)) continue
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
        for (const file of files) {
          for (const [id, item] of Object.entries(file.info.providers ?? {})) {
            const project = config.scope?.(file) === "project"
            // A project may not point a provider, and the user's key for it, at plain HTTP off this machine. The
            // user's own config may, for an Ollama or LM Studio host on their network.
            if (project && !ConfigProvider.endpointsAllowed(item)) continue
            const providerID = id
            catalog.provider.update(providerID, (provider) => {
              if (item.name !== undefined) provider.name = item.name
              if (item.api !== undefined) provider.api = { ...item.api }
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
