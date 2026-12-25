export * as ConfigMigrateV1 from "./migrate"

import { Schema } from "effect"
import { RunBudget } from "@vectordevai/schema/run-budget"
import { ConfigV1 } from "./config"
import { ConfigAgentV1 } from "./agent"
import { ConfigMCPV1 } from "./mcp"
import { ConfigPermissionV1 } from "./permission"
import { ConfigProviderV1 } from "./provider"
import { ConfigProviderOptionsV1 } from "./provider-options"

const keys = new Set([
  "logLevel",
  "server",
  "command",
  "reference",
  "snapshot",
  "plugin",
  "autoshare",
  "disabled_providers",
  "enabled_providers",
  "small_model",
  "mode",
  "agent",
  "provider",
  "permission",
  "tools",
  "attachment",
  "layout",
])

export function isV1(input: unknown) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false
  return Object.keys(input).some((key) => keys.has(key))
}

// Only `budget.run` is carried over: the V2 runner holds a run without a budget of its own to it, as the V1 runner
// does. Subagent and workflow limits have no V2 runner to read them yet.
export function migrate(info: typeof ConfigV1.Info.Type) {
  return {
    $schema: info.$schema,
    shell: info.shell,
    model: info.model,
    default_agent: info.default_agent,
    autoupdate: info.autoupdate,
    share: info.share ?? (info.autoshare ? "auto" : undefined),
    enterprise: info.enterprise,
    username: info.username,
    permissions: permissions(info.permission, info.tools),
    agents: agents(info),
    snapshots: info.snapshot,
    watcher: info.watcher,
    formatter: info.formatter,
    lsp: info.lsp,
    attachments: info.attachment,
    tool_output: info.tool_output,
    mcp: mcp(info),
    compaction: info.compaction && {
      auto: info.compaction.auto,
      prune: info.compaction.prune,
      keep: {
        tokens: info.compaction.preserve_recent_tokens,
      },
      buffer: info.compaction.reserved,
      max_context: info.compaction.max_context,
    },
    skills: info.skills && [...(info.skills.paths ?? []), ...(info.skills.urls ?? [])],
    commands: info.command,
    instructions: info.instructions,
    references: info.references ?? info.reference,
    plugins: info.plugin?.map((plugin) =>
      typeof plugin === "string" ? plugin : { package: plugin[0], options: plugin[1] },
    ),
    experimental: info.experimental?.policies && { policies: info.experimental.policies },
    providers: providers(info.provider),
    research: info.research,
    // Encoded, as the V2 Info decoder reads it: a decoded V1 budget may hold keys set to undefined.
    budget: info.budget?.run && { run: Schema.encodeSync(RunBudget.Info)(info.budget.run) },
  }
}

function permissions(info?: ConfigPermissionV1.Info, tools?: Readonly<Record<string, boolean>>) {
  const rules: Array<{ action: string; resource: string; effect: ConfigPermissionV1.Action }> = Object.entries(
    tools ?? {},
  ).map(([action, enabled]) => ({
    action: normalizeAction(action),
    resource: "*",
    effect: enabled ? ("allow" as const) : ("deny" as const),
  }))
  for (const [action, rule] of Object.entries(info ?? {})) {
    if (!rule) continue
    if (typeof rule === "string") {
      rules.push({ action, resource: "*", effect: rule })
      continue
    }
    rules.push(...Object.entries(rule).map(([resource, effect]) => ({ action, resource, effect })))
  }
  return rules.length ? rules : undefined
}

function normalizeAction(action: string) {
  return action === "write" || action === "patch" ? "edit" : action
}

function agents(info: typeof ConfigV1.Info.Type) {
  const entries = [
    ...Object.entries(info.agent ?? {}),
    ...Object.entries(info.mode ?? {}).map(([name, agent]) => [name, { ...agent, mode: "primary" as const }] as const),
  ]
  if (!entries.length) return undefined
  return Object.fromEntries(entries.flatMap(([name, agent]) => (agent ? [[name, migrateAgent(agent)]] : [])))
}

const SAMPLING: ReadonlySet<string> = new Set(["temperature", "top_p"])

export function migrateAgent(info: ConfigAgentV1.Info) {
  const options = Object.entries(info.options ?? {})
  // Among an agent's options these are told to a compatible server alone, so they stand apart from the agent's own.
  const sampling = options.filter(([key]) => SAMPLING.has(key))
  const body = {
    ...Object.fromEntries(options.filter(([key]) => !SAMPLING.has(key))),
    ...(sampling.length ? { option_sampling: Object.fromEntries(sampling) } : {}),
    ...(info.temperature === undefined ? {} : { temperature: info.temperature }),
    ...(info.top_p === undefined ? {} : { top_p: info.top_p }),
  }
  return {
    model: info.model,
    variant: info.variant,
    request: Object.keys(body).length ? { body } : undefined,
    system: info.prompt,
    description: info.description,
    mode: info.mode,
    hidden: info.hidden,
    color: info.color,
    steps: info.steps,
    disabled: info.disable,
    permissions: permissions(info.permission),
  }
}

function mcp(info: typeof ConfigV1.Info.Type) {
  const servers = Object.fromEntries(
    Object.entries(info.mcp ?? {}).flatMap(([name, server]) =>
      "type" in server ? [[name, migrateMcp(server)] as const] : [],
    ),
  )
  const timeout = info.experimental?.mcp_timeout
  if (!timeout && !Object.keys(servers).length) return undefined
  return { timeout: timeout === undefined ? undefined : { request: timeout }, servers }
}

function migrateMcp(info: ConfigMCPV1.Info) {
  const disabled = info.enabled === undefined ? undefined : !info.enabled
  if (info.type === "local")
    return {
      type: info.type,
      command: info.command,
      cwd: info.cwd,
      environment: info.environment,
      disabled,
      timeout: info.timeout === undefined ? undefined : { request: info.timeout },
    }
  return {
    type: info.type,
    url: info.url,
    headers: info.headers,
    oauth: info.oauth && {
      client_id: info.oauth.clientId,
      client_secret: info.oauth.clientSecret,
      scope: info.oauth.scope,
      callback_port: info.oauth.callbackPort,
      redirect_uri: info.oauth.redirectUri,
    },
    disabled,
    timeout: info.timeout === undefined ? undefined : { request: info.timeout },
  }
}

function providers(info?: Readonly<Record<string, ConfigProviderV1.Info>>) {
  if (!info) return undefined
  return Object.fromEntries(Object.entries(info).map(([name, provider]) => [name, migrateProvider(provider)]))
}

const COMPATIBLE = "@ai-sdk/openai-compatible"

// The catalog takes a baseURL in a request body as the address. The older settings name one in `options.baseURL` or
// `api` alone, on the other engine too.
const unaddressed = (body: Readonly<Record<string, unknown>> | undefined) =>
  body && Object.fromEntries(Object.entries(body).filter(([key]) => key !== "baseURL"))

/**
 * One provider of the older settings. They name no package for a provider the catalog lists, and the package decides
 * what each option becomes, so `known` says what the catalog has for the provider and for its models.
 */
export function migrateProvider(
  info: ConfigProviderV1.Info,
  known: { readonly package?: string; readonly model?: (id: string) => string | undefined } = {},
) {
  const packageName = info.npm ?? known.package ?? COMPATIBLE
  const options = ConfigProviderOptionsV1.get(packageName).provider(info.options ?? {})
  const url = options.url ?? info.api
  return {
    name: info.name,
    env: info.env,
    api: {
      type: "aisdk" as const,
      package: packageName,
      ...(url === undefined ? {} : { url }),
      settings: options.settings ?? {},
    },
    request: info.options && { headers: options.headers, body: unaddressed(options.body) },
    models:
      info.models &&
      Object.fromEntries(
        Object.entries(info.models).map(([name, model]) => [
          name,
          migrateModel(model, info.npm, known.model?.(model.id ?? name) ?? packageName),
        ]),
      ),
  }
}

function migrateModel(info: typeof ConfigProviderV1.Model.Type, providerPackage: string | undefined, known: string) {
  const packageID = info.provider?.npm ?? providerPackage ?? known
  const lowerer = ConfigProviderOptionsV1.get(packageID)
  const request = info.options && unaddressed(lowerer.request(ConfigProviderOptionsV1.told(info.options, packageID)))
  const costs = info.cost && [
    {
      input: info.cost.input,
      output: info.cost.output,
      cache: { read: info.cost.cache_read, write: info.cost.cache_write },
    },
    ...(info.cost.context_over_200k
      ? [
          {
            tier: { type: "context" as const, size: 200_000 },
            input: info.cost.context_over_200k.input,
            output: info.cost.context_over_200k.output,
            cache: { read: info.cost.context_over_200k.cache_read, write: info.cost.context_over_200k.cache_write },
          },
        ]
      : []),
  ]
  const capabilities =
    info.tool_call !== undefined || info.modalities?.input !== undefined || info.modalities?.output !== undefined
      ? { tools: info.tool_call ?? false, input: info.modalities?.input ?? [], output: info.modalities?.output ?? [] }
      : undefined
  return {
    family: info.family,
    name: info.name,
    api:
      info.provider?.api !== undefined || packageID !== known
        ? {
            ...(info.id === undefined ? {} : { id: info.id }),
            type: "aisdk" as const,
            package: packageID,
            ...(info.provider?.api === undefined ? {} : { url: info.provider.api }),
            settings: {},
          }
        : info.id === undefined
          ? undefined
          : { id: info.id },
    capabilities,
    request: (info.headers || request) && {
      headers: info.headers,
      body: request,
    },
    variants:
      info.variants &&
      Object.entries(info.variants).flatMap(([id, { disabled, ...options }]) =>
        disabled ? [] : [{ id, body: lowerer.request(ConfigProviderOptionsV1.told(options, packageID)) }],
      ),
    cost: costs,
    disabled: info.status === "deprecated" ? true : undefined,
    limit: info.limit && {
      context: int(info.limit.context),
      input: info.limit.input === undefined ? undefined : int(info.limit.input),
      output: int(info.limit.output),
    },
  }
}

function int(value: number) {
  return Math.max(Number.MIN_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(value)))
}
