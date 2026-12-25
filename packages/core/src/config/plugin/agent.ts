export * as ConfigAgentPlugin from "./agent"

import { define } from "../../plugin/internal"
import path from "path"
import { Effect } from "effect"
import { AgentV2 } from "../../agent"
import { Config } from "../../config"
import { ConfigAgentFiles } from "../agent-files"
import { FSUtil } from "../../fs-util"
import { ModelV2 } from "../../model"
import { PermissionV2 } from "../../permission"

export const Plugin = define({
  id: "config-agent",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const fs = yield* FSUtil.Service
    const agents = yield* AgentV2.Service
    const load = Effect.fnUntraced(function* () {
      return (yield* Effect.forEach(yield* config.entries(), (entry) => {
        if (config.executable?.(entry) === false) return Effect.succeed([])
        const scope = config.scope?.(entry) ?? "global"
        const folder = entry.type === "directory" ? entry.path : entry.path && path.dirname(entry.path)
        if (entry.type === "document") return Effect.succeed([{ document: entry, scope, folder }])
        return ConfigAgentFiles.documents(fs, entry.path).pipe(
          Effect.map((documents) => documents.map((document) => ({ document, scope, folder }))),
        )
      })).flat()
    })
    yield* ctx.agent.transform(
      Effect.fn(function* (draft) {
        const documents = yield* load()
        const permissions = documents.flatMap((item) => item.document.info.permissions ?? [])
        const globalDenials = documents
          .filter((item) => item.scope === "global")
          .flatMap((item) => item.document.info.permissions ?? [])
          .filter((rule) => rule.effect === "deny")
        const hasProjectOverrides = documents.some(
          (item) =>
            item.scope === "project" && item.document.info.permissions?.some((rule) => rule.effect !== "deny") === true,
        )
        const configuredDefault = Config.latest(
          documents.map((item) => item.document),
          "default_agent",
        )
        if (configuredDefault !== undefined) draft.default(AgentV2.ID.make(configuredDefault))
        for (const current of draft.list()) {
          draft.update(current.id, (agent) => agent.permissions.push(...permissions))
        }

        for (const source of documents) {
          const document = source.document
          for (const [id, item] of Object.entries(document.info.agents ?? {})) {
            const agentID = AgentV2.ID.make(id)
            if (item.disabled) {
              draft.remove(agentID)
              continue
            }

            const exists = draft.get(agentID) !== undefined
            draft.update(agentID, (agent) => {
              if (!exists) agent.permissions.push(...AgentV2.defaults, ...permissions)
              if (item.model !== undefined) {
                const model = ModelV2.parse(item.model)
                agent.model = { id: model.modelID, providerID: model.providerID, variant: agent.model?.variant }
              }
              if (item.variant !== undefined && agent.model !== undefined) {
                agent.model.variant = ModelV2.VariantID.make(item.variant)
              }
              if (item.request !== undefined) {
                Object.assign(agent.request.headers, item.request.headers ?? {})
                Object.assign(agent.request.body, item.request.body ?? {})
              }
              if (item.system !== undefined) agent.system = item.system
              if (item.description !== undefined) agent.description = item.description
              if (item.mode !== undefined) agent.mode = item.mode
              if (item.hidden !== undefined) agent.hidden = item.hidden
              if (item.color !== undefined) agent.color = item.color
              if (item.steps !== undefined) agent.steps = item.steps
              if (item.permissions !== undefined) agent.permissions.push(...item.permissions)
            })
          }
        }

        // Flat agent rules cannot retain trust tiers, so replay global denials after project overrides.
        for (const current of draft.list()) {
          const hasProjectAgentOverrides = documents.some(
            (item) =>
              item.scope === "project" &&
              item.document.info.agents?.[current.id]?.permissions?.some((rule) => rule.effect !== "deny") === true,
          )
          if (!hasProjectOverrides && !hasProjectAgentOverrides) continue
          const denials = [
            ...globalDenials,
            ...documents
              .filter((item) => item.scope === "global")
              .flatMap((item) => item.document.info.agents?.[current.id]?.permissions ?? [])
              .filter((rule) => rule.effect === "deny"),
          ]
          if (denials.length === 0) continue
          draft.update(current.id, (agent) => agent.permissions.push(...denials))
        }
        if (config.ceiling)
          for (const current of draft.list()) {
            const rules = config.ceiling(current.id)
            draft.update(current.id, (agent) => agent.permissions.push(...rules))
          }
        for (const current of draft.list())
          draft.update(current.id, (agent) => agent.permissions.push(...savedOutput(agent.permissions)))
      }),
    )

    // With VECTOR_AGENT_CONFIG_DIR set the user has two global folders, and the later one's rules win in an agent's
    // permissions. Each folder is held on its own too, so a deny in one is never loosened by the other. The company's
    // rules are held the same way. The plugin API has no way to say so, so this runs on the agents themselves.
    yield* agents.transform(
      Effect.fn(function* (draft) {
        const documents = (yield* load()).filter((item) => item.scope === "global" && item.folder !== undefined)
        const folders = [...new Set(documents.map((item) => item.folder))]
        for (const current of draft.list())
          draft.hold(
            current.id,
            [
              ...(config.company ? [config.company(current.id)] : []),
              ...(folders.length < 2 ? [] : folders).map((folder) => {
                const own = documents.filter((item) => item.folder === folder)
                return [
                  ...own.flatMap((item) => item.document.info.permissions ?? []),
                  ...own.flatMap((item) => item.document.info.agents?.[current.id]?.permissions ?? []),
                ]
              }),
            ].map((rules) => [...rules, ...savedOutput(rules)]),
          )
      }),
    )
  }),
})

// An agent reads its own long output back wherever that is saved, unless a rule denies exactly that folder, as in the
// engine.
const savedOutput = (rules: PermissionV2.Ruleset) =>
  rules.some(
    (rule) =>
      rule.action === AgentV2.savedOutput.action &&
      rule.effect === "deny" &&
      path.relative(rule.resource, AgentV2.savedOutput.resource) === "",
  )
    ? []
    : [AgentV2.savedOutput]
