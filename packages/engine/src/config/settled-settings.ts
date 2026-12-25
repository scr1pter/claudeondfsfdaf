export * as SettledSettings from "./settled-settings"

import path from "path"
import os from "os"
import { Cause, Effect, Layer } from "effect"
import { isDeepEqual, mapValues, omit, omitBy } from "remeda"
import type { Permission } from "@vectordevai/schema/permission"
import { NATIVE_SPECIALISTS } from "@vectordevai/core/agent/specialists"
import { AgentApi } from "@vectordevai/core/agent-api"
import { ConfigSettled } from "@vectordevai/core/config/settled"
import { ConnectPolicy } from "@vectordevai/core/connect/policy"
import { makeGlobalNode } from "@vectordevai/core/effect/app-node"
import { Global } from "@vectordevai/core/global"
import type { Location } from "@vectordevai/core/location"
import { ModelCatalog } from "@vectordevai/core/model-catalog"
import { VECTORSCOPE_AGENT } from "@vectordevai/core/review/prompt"
import { sha256 } from "@vectordevai/core/util/sha256"
import { ConfigErrorV1 } from "@vectordevai/core/v1/config/error"
import type { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { Auth } from "@/auth"
import { Permission as Rules } from "@/permission"
import { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import { ConfigAgent } from "./agent"
import { Config } from "./config"
import { ConfigPlugin } from "./plugin"
import { PromptTrust } from "./prompt-trust"

/**
 * This engine's own agents the second engine does not have. Their settings stay here: there the name alone would make
 * a new agent, with that engine's defaults instead of the narrow rules it has here.
 */
export const ONLY_HERE: ReadonlySet<string> = new Set([
  ...NATIVE_SPECIALISTS.filter((name) => name !== "explore"),
  ...ConfigAgent.RESERVED,
  ConnectPolicy.FIX_AGENT,
  VECTORSCOPE_AGENT,
  "quick",
  "autocomplete",
  "distill",
  "researcher",
  "research-judge",
])

// What the settings of a folder come to, for the second engine, which agents in their own workspace run on. It has a
// reader of its own for settings files, which knows neither all the places they may be in nor what waits for the
// person's approval, so here it is handed what this engine settled and reads nothing itself.
const layer = Layer.effect(
  ConfigSettled.Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const auth = yield* Auth.Service
    const catalog = yield* ModelCatalog.Service

    const read = Effect.fnUntraced(function* (location: Location.Interface) {
      return yield* config
        .settled({ directory: location.directory, worktree: location.vcs ? location.project.directory : "/" })
        .pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.fail(new ConfigSettled.InvalidError({ message: explain(Cause.squash(cause)) })),
          ),
        )
    })

    const savedKeys = auth.all().pipe(
      Effect.map((all) =>
        Object.entries(all).flatMap(([id, info]) => (info.type === "api" ? [[id, sha256(info.key)] as const] : [])),
      ),
      Effect.orElseSucceed(() => []),
    )

    return ConfigSettled.Service.of({
      allowed: PromptTrust.allowed,
      load: Effect.fn("SettledSettings.load")(function* (location) {
        // Before the settings, so a key saved while they are read counts as saved after them.
        const known = new Map(yield* savedKeys)
        const settled = yield* read(location)
        return {
          info: info(settled, location.directory),
          rules: rules(
            settled.config.permission,
            mapValues(settled.config.agent ?? {}, (agent) => agent?.permission),
          ),
          ceiling: settled.ceiling && rules(settled.ceiling.permission, settled.ceiling.agent),
          company: rules(settled.company.permission, settled.company.agent),
          avoid: settled.config.research?.domains?.avoid?.filter((site) => !settled.research.avoid.includes(site)),
          policies: policies(settled),
          plugins: (settled.config.plugin_origins ?? []).map((origin) => ({
            package: ConfigPlugin.pluginSpecifier(origin.spec),
            options: ConfigPlugin.pluginOptions(origin.spec),
            project: origin.scope === "local" && origin.source !== "VECTOR_CONFIG_CONTENT",
          })),
          trust: settled.trust,
          trustInputs: settled.trustInputs,
          trustInputWorkspace: settled.trustInputWorkspace,
          trusted: settled.trusted,
          approval: settled.approval,
          current: Effect.fn("SettledSettings.current")(function* (input) {
            const key = sha256(input.key)
            if (known.get(input.integrationID) === key) return true
            const now = yield* read(location)
            if (!isDeepEqual(about(settled, input.providerID), about(now, input.providerID))) return false
            known.set(input.integrationID, key)
            return true
          }),
          model: Effect.fn("SettledSettings.model")(function* (input) {
            const own = settled.config.provider?.[input.providerID]?.models?.[input.id]
            const listed = (yield* catalog.get())[input.providerID]
            const known = listed && Provider.fromModelCatalogProvider(listed).models[own?.id ?? input.id]
            const reasoning = own?.reasoning ?? known?.capabilities.reasoning ?? false
            const model = {
              id: input.id,
              providerID: input.providerID,
              api: { id: input.api.id, npm: input.api.package },
              capabilities: { reasoning },
              release_date: own?.release_date ?? known?.release_date ?? "",
              limit: { output: input.output },
            }
            return {
              // The catalog lists none of Vector's own models, and each of them takes one.
              temperature: own?.temperature ?? known?.capabilities.temperature ?? AgentApi.OWN.has(input.providerID),
              reasoning,
              levels: Provider.configuredVariants(ProviderTransform.variants(model), own?.variants),
              defaults: {
                temperature: ProviderTransform.temperature(model),
                topP: ProviderTransform.topP(model),
                topK: ProviderTransform.topK(model),
                // The other engine names its sessions' caches itself.
                options: omit(ProviderTransform.options({ model, sessionID: "" }), [
                  "promptCacheKey",
                  "prompt_cache_key",
                ]),
              },
            }
          }),
        }
      }),
    })
  }),
)

export const node = makeGlobalNode({
  service: ConfigSettled.Service,
  layer,
  deps: [Config.node, Auth.node, ModelCatalog.node],
})

// Everything that decides whether and where a provider's requests go.
const about = (settled: Config.Settled, providerID: string) => ({
  provider: settled.config.provider?.[providerID],
  enabled: settled.config.enabled_providers,
  disabled: settled.config.disabled_providers,
  policies: policies(settled),
})

function info(settled: Config.Settled, directory: string) {
  const unnamed = repositoryEnvironment(settled)
  return {
    // The modes are among the agents by now, and the rest goes over as what it was settled to.
    ...omit(settled.config, ["mode", "plugin", "plugin_origins", "permission", "tools", "reference"]),
    agent: omitBy(settled.config.agent ?? {}, (_, name) => ONLY_HERE.has(name)),
    provider:
      settled.config.provider &&
      mapValues(settled.config.provider, (provider, id) => (unnamed.has(id) ? omit(provider, ["env"]) : provider)),
    references: references(settled, directory),
    // Without the sites only a repository avoids, which go over beside it.
    research: settled.config.research?.domains?.avoid
      ? {
          ...settled.config.research,
          domains: { ...settled.config.research.domains, avoid: [...settled.research.avoid] },
        }
      : settled.config.research,
    skills: {
      ...settled.config.skills,
      paths: [
        ...settled.directories.flatMap((folder) => [path.join(folder, "skill"), path.join(folder, "skills")]),
        ...(settled.config.skills?.paths ?? []).map((item) => absolute(item, directory)),
      ],
    },
  }
}

// A repository the person approved may name a variable for a provider's key or a header (`{env:NAME}`), in both engines,
// and the value goes over filled in. Only a provider's own list of variables (`env`) is left out there when it is a
// repository's.
function repositoryEnvironment(settled: Config.Settled) {
  const owners = new Map(
    settled.sources.flatMap((item) =>
      Object.entries(item.info.provider ?? {}).flatMap(([id, provider]) =>
        provider.env === undefined ? [] : [[id, item.owner] as const],
      ),
    ),
  )
  return new Set([...owners].flatMap(([id, owner]) => (owner === "repository" ? [id] : [])))
}

// A reference is a folder beside the file that names it, so it leaves that file with its full path.
function references(settled: Config.Settled, directory: string) {
  return Object.fromEntries(
    settled.sources
      .filter((item) => item.owner !== "repository" || settled.trusted)
      .flatMap((item) => {
        const base =
          item.source === Global.Path.config
            ? item.source
            : path.isAbsolute(item.source)
              ? path.dirname(item.source)
              : directory
        return Object.entries(item.info.references ?? item.info.reference ?? {}).map(([name, entry]) => {
          if (typeof entry === "string") return [name, /^[./~]/.test(entry) ? { path: absolute(entry, base) } : entry]
          return [name, "path" in entry ? { ...entry, path: absolute(entry.path, base) } : entry]
        })
      }),
  )
}

const absolute = (value: string, base: string) =>
  path.resolve(base, value.startsWith("~/") ? path.join(Global.Path.home, value.slice(2)) : value)

// The last one that speaks about a provider counts: an organization's first, then a repository's, where one nobody
// trusted may only refuse, then the user's own, and the company's over all of them.
function policies(settled: Config.Settled) {
  const of = (owner: Config.Source["owner"]) =>
    settled.sources.filter((item) => item.owner === owner).map((item) => item.info.experimental?.policies ?? [])
  return [
    ...of("organization").flat(),
    ...of("repository")
      .toReversed()
      .flat()
      .filter((policy) => settled.trusted || policy.effect === "deny"),
    ...of("user").flat(),
    ...of("company").flat(),
  ]
}

function rules(
  every: ConfigPermissionV1.Info | undefined,
  agents: Readonly<Record<string, ConfigPermissionV1.Info | undefined>>,
): ConfigSettled.Rules {
  return { every: ruleset(every), agents: mapValues(agents, ruleset) }
}

function ruleset(permission: ConfigPermissionV1.Info | undefined): Permission.Ruleset {
  return Rules.fromConfig(permission ?? {}).map((rule) => ({
    action: rule.permission,
    resource: rule.pattern,
    effect: rule.action,
  }))
}

// Where the mistake is, for the chat. It never quotes the settings, which may hold a key.
function explain(error: unknown) {
  const until = "No agent works in its own workspace until they load, and nothing was sent to a model."
  if (ConfigErrorV1.RemoteError.isInstance(error)) return `${error.data.message} ${until}`
  if (ConfigErrorV1.RemoteAuthError.isInstance(error))
    return `Your organization's settings could not be loaded: ${URL.parse(error.data.url)?.host ?? "their server"} asks you to sign in again. ${until}`
  const after = "No agent works in its own workspace until it is corrected, and nothing was sent to a model."
  if (ConfigErrorV1.JsonError.isInstance(error))
    return `Your settings file ${shown(error.data.path)} cannot be read: ${syntax(error.data.message)}. ${after}`
  if (ConfigErrorV1.InvalidError.isInstance(error))
    return `Your settings file ${shown(error.data.path)} has a value Vector does not take: ${values(error.data)}. ${after}`
  return `Vector could not load your settings. ${after}`
}

const shown = (file: string) =>
  file.startsWith(os.homedir() + path.sep) ? `~${file.slice(os.homedir().length)}` : file

// Each problem the parser names, without the line it quotes and the text it repeats.
const syntax = (message: string | undefined) =>
  (message?.slice(message.lastIndexOf("--- Errors ---")).match(/^[A-Za-z]+ at line \d+, column \d+$/gm) ?? [])
    .slice(0, 3)
    .map((problem) => problem.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())
    .join("; ") || "it has a typing error"

const values = (data: {
  readonly issues?: readonly { message: string; path: readonly string[] }[]
  message?: string
}) =>
  data.issues
    ?.slice(0, 3)
    .map((issue) => [issue.path.join("."), issue.message.replace(/,? got [\s\S]*$/, "")].filter(Boolean).join(": "))
    .join("; ") || (data.message?.startsWith("bad file reference") ? data.message : "one of its values does not fit")
