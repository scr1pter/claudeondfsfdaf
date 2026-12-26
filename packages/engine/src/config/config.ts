import { ConfigMigration } from "@vectordevai/core/config/migration"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { serviceUse } from "@vectordevai/core/effect/service-use"
import path from "path"
import { createHash } from "node:crypto"
import { fileURLToPath, pathToFileURL } from "url"
import os from "os"
import { mapValues, mergeDeep, omit, pickBy } from "remeda"
import { Global } from "@vectordevai/core/global"
import fsNode from "fs/promises"
import { Flag } from "@vectordevai/core/flag/flag"
import { Auth } from "../auth"
import { Teams } from "@vectordevai/core/teams"
import { Env } from "../env"
import { Git } from "@/git"
import {
  applyEdits,
  createScanner,
  findNodeAtLocation,
  format,
  modify,
  parse,
  parseTree,
  type Node,
} from "jsonc-parser"
import { InstallationLocal } from "@vectordevai/core/installation/version"
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from "fs"
import { isMainThread } from "node:worker_threads"
import { isRecord } from "@/util/record"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Redaction } from "@vectordevai/core/redaction"
import { InstanceState } from "@/effect/instance-state"
import { Context, Duration, Effect, Fiber, Layer, Option, RcMap, Schema, Semaphore, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"
import { EffectFlock } from "@vectordevai/core/util/effect-flock"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import type { InstanceContext } from "../project/instance-context"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { ConfigMCPV1 } from "@vectordevai/core/v1/config/mcp"
import { RemoteAuthError, RemoteError } from "@vectordevai/core/v1/config/error"
import { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { ConfigPluginV1 } from "@vectordevai/core/v1/config/plugin"
import { ConfigAgent } from "./agent"
import { ConfigCompanyRules } from "./company-rules"
import { ConfigCommand } from "./command"
import { PromptTrust } from "./prompt-trust"
import { PromptSource } from "@/session/prompt-source"
import { ConfigManaged } from "@vectordevai/core/config/managed"
import { ConfigParse } from "./parse"
import { ConfigSchema } from "./schema"
import { ConfigPaths } from "./paths"
import { ConfigUserFiles } from "./user-files"
import { ZdrState } from "@/zdr/state"
import { ConfigImport } from "./import-settings"
import { GlobalBus } from "@/bus/global"
import { TuiEvent } from "@/server/tui-event"
import { ConfigPlugin } from "./plugin"
import { ConfigDependencies } from "./dependencies"
import { ConfigVariable } from "./variable"
import { withTransientReadRetry } from "@/util/effect-http-client"
import { WorkTree } from "@vectordevai/core/util/work-tree"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { EgressGuard } from "@vectordevai/core/local-mode/guard"
import { EgressHttpClient } from "@vectordevai/core/local-mode/http-client"
import { EgressLogStore } from "@vectordevai/core/local-mode/log-store"
import { LocalRecommend } from "@vectordevai/core/local-mode/recommend"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { ModelCatalog } from "@vectordevai/core/model-catalog"
import { ConfigLocalV1 } from "@vectordevai/core/v1/config/local"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { ConnectConfig } from "@/connect/config"
import { RuntimeFlags } from "@/effect/runtime-flags"

// Custom merge function that concatenates array fields instead of replacing them
// Keep remeda's deep conditional merge type out of hot config-loading paths; TS profiling showed it dominates here.
function mergeConfig(target: Info, source: Info): Info {
  return mergeDeep(target, source) as Info
}

function mergeConfigConcatArrays(target: Info, source: Info): Info {
  const merged = mergeConfig(target, source)
  if (target.instructions && source.instructions) {
    merged.instructions = Array.from(new Set([...target.instructions, ...source.instructions]))
  }
  return merged
}

// One word for a whole tool is that tool's pattern "*". Where a file names patterns for the tool, the word is written
// out as that pattern if `kept` says so, and the merge puts the file's after it. A word where `outside`, the rules
// without the repository's, has patterns is the repository's: it is written out for each of them, so none is lost. And
// one of theirs written out beside the repository's patterns still goes where their own later patterns replace it. A
// file with a "*" of its own says itself where it stands.
function writtenOut(
  rules: ConfigPermissionV1.Info,
  file: ConfigPermissionV1.Info,
  outside: ConfigPermissionV1.Info,
  kept: (tool: string) => boolean,
): ConfigPermissionV1.Info {
  return mapValues(rules, (rule, tool) => {
    if (!isRecord(file[tool])) return rule
    const own = outside[tool]
    if (typeof rule !== "string") return !kept(tool) && rule["*"] === own ? omit(rule, ["*"]) : rule
    if (isRecord(own)) return { ...mapValues(own, () => rule), "*": rule }
    return kept(tool) && !Object.hasOwn(file[tool], "*") ? { "*": rule } : rule
  }) as ConfigPermissionV1.Info
}

/**
 * Merges a file into the config so far, of which `outside` has the rules without the repository's. The person's own
 * files replace a word for a whole tool with the patterns a later one names. A repository's patterns go after the word,
 * for every agent, one agent and a mode. A company's rules go over all of these last (ConfigCompanyRules).
 */
function mergeSource(target: Info, source: Info, owner: Source["owner"], outside: Info): Info {
  const written = (rules: ConfigPermissionV1.Info, file?: ConfigPermissionV1.Info, own?: ConfigPermissionV1.Info) =>
    writtenOut(rules, file ?? {}, own ?? {}, () => owner !== "user")
  const agents = (key: "agent" | "mode") =>
    mapValues(target[key] ?? {}, (agent, name) =>
      agent?.permission
        ? {
            ...agent,
            permission: written(agent.permission, source[key]?.[name]?.permission, outside[key]?.[name]?.permission),
          }
        : agent,
    ) as Info["agent"]
  return mergeConfigConcatArrays(
    {
      ...target,
      ...(target.permission && { permission: written(target.permission, source.permission, outside.permission) }),
      ...(target.agent && { agent: agents("agent") }),
      ...(target.mode && { mode: agents("mode") }),
    },
    source,
  )
}

/**
 * The merged rules, where what one of a repository's `files` refuses or asks about again holds as that file has it. All
 * have to be merged before: a rule put behind another one for one file would lift what a nearer one says.
 */
function nestedRules(merged: Info, files: Info[], outside: Info): Info {
  const together = (list: Info[]) => list.reduce<Info>((all, file) => mergeSource(all, file, "repository", {}), {})
  const named = (rules: ConfigPermissionV1.Info = {}) =>
    mapValues(rules, (rule) => (typeof rule === "string" ? { "*": rule } : rule))
  return files.reduce<Info>((config, file, at) => {
    if (at === 0) return config
    const [earlier, nearer] = [together(files.slice(0, at)), together(files.slice(at + 1))]
    const nested = (rulesIn: (config: Info) => ConfigPermissionV1.Info | undefined, mode?: ConfigPermissionV1.Info) => {
      const [rules, own, before] = [rulesIn(config), rulesIn(file), rulesIn(earlier)]
      if (!rules || !own || !before) return rules
      const kept = mergeDeep(named(rulesIn(outside)), named(mode)) as ConfigPermissionV1.Info
      return ConfigCompanyRules.nested(rules, own, before, kept, rulesIn(nearer))
    }
    const agents = (key: "agent" | "mode") =>
      mapValues(config[key] ?? {}, (agent, name) => {
        if (!agent?.permission) return agent
        // An older mode goes over the agent's rules where those stand, so what it names keeps its place, as the person's.
        const mode = key === "agent" ? config.mode?.[name]?.permission : undefined
        return { ...agent, permission: nested((info) => info[key]?.[name]?.permission, mode) }
      }) as Info["agent"]
    return {
      ...config,
      ...(config.permission && { permission: nested((info) => info.permission) }),
      ...(config.agent && { agent: agents("agent") }),
      ...(config.mode && { mode: agents("mode") }),
    }
  }, merged)
}

// The rules of a company's files, a later one's over an earlier one's.
function companyRulesOf(earlier: Info, config: Info): Info {
  const next = rulesOf(config)
  const agents = (key: "agent" | "mode") =>
    mapValues(next[key] ?? {}, (agent, name) =>
      agent?.permission
        ? {
            ...agent,
            permission: ConfigCompanyRules.later(
              earlier[key]?.[name]?.permission ?? {},
              permissionWithTools({ tools: agent.tools, permission: agent.permission }, {}, { tools: agent.tools }),
            ),
          }
        : agent,
    ) as Info["agent"]
  return {
    ...mergeConfig(earlier, next),
    ...(next.permission && { permission: ConfigCompanyRules.later(earlier.permission ?? {}, next.permission) }),
    ...(next.agent && { agent: { ...earlier.agent, ...agents("agent") } }),
    ...(next.mode && { mode: { ...earlier.mode, ...agents("mode") } }),
  }
}

// The rules a config names, for every agent and for single ones. Only the keys it sets: merging an undefined key would
// erase what an earlier user source declared, as an empty integration store loaded after the project would.
const rulesOf = (config: Info): Info => ({
  ...(config.permission && { permission: config.permission }),
  ...(config.tools && { tools: config.tools }),
  ...(config.agent && { agent: config.agent }),
  ...(config.mode && { mode: config.mode }),
})

// The rest of a company's file: its rules are kept apart until all others stand.
const withoutRules = (config: Info): Info => ({
  ...omit(config, ["permission", "tools"]),
  ...(config.agent && {
    agent: mapValues(config.agent, (agent) => agent && omit(agent, ["permission"])) as Info["agent"],
  }),
  ...(config.mode && { mode: mapValues(config.mode, (agent) => agent && omit(agent, ["permission"])) as Info["mode"] }),
})

// The older modes are agents, and their rules are put into those of the agent of that name, tool by tool. `person` is
// what the person's own files say: only their patterns replace a word for a whole tool, and a word of a mode replaces the
// agent's patterns also where a repository's patterns stand beside it.
function agentsWithModes(config: Info, person: Info, outside: Info) {
  return Object.entries(config.mode ?? {}).reduce<NonNullable<Info["agent"]>>((agents, [name, mode]) => {
    const agent = agents[name]
    const own = person.mode?.[name]?.permission ?? {}
    const words = pickBy(outside.mode?.[name]?.permission ?? {}, (rule) => typeof rule === "string")
    const permission =
      agent?.permission &&
      writtenOut(
        mapValues(agent.permission, (rule, tool) =>
          Object.hasOwn(words, tool) ? words[tool] : rule,
        ) as ConfigPermissionV1.Info,
        omit(mode.permission ?? {}, Object.keys(words)),
        outside.agent?.[name]?.permission ?? {},
        (tool) => !Object.hasOwn(own, tool),
      )
    return mergeDeep(permission ? { ...agents, [name]: { ...agent, permission } } : agents, {
      [name]: { ...mode, mode: "primary" as const },
    }) as NonNullable<Info["agent"]>
  }, config.agent ?? {})
}

// What some of the settings say alone, for every agent and for single ones.
const rulesAlone = (config: Info, person: Info) => ({
  permission: permissionWithTools(config, person, config),
  agent: mapValues(agentsWithModes(config, person, config), (agent, name) =>
    holdMode(agent?.permission ?? {}, config, name),
  ),
})

// Put together so, a tool keeps the place it has in the agent's rules, where a later one of theirs can lift it. What the
// mode asks about or refuses holds all the same: all of it, or what it says from its first refusal on.
function holdMode(rules: ConfigPermissionV1.Info, config: Info, name: string, refusals = false) {
  const mode = config.mode?.[name]?.permission
  if (!mode || !config.agent?.[name]?.permission) return rules
  return ConfigCompanyRules.stricter(rules, refusals ? fromRefusal(mode) : mode)
}

// The older tools are rules that come before all others. The word of one is not written out where a rule for every tool,
// such as "*", has the say over it: beside patterns it would come after that rule. A tool switched off after a wider one
// is not under that one's say (ConfigPermissionV1.afterTools).
function permissionWithTools(config: Info, person: Info, outside: Info) {
  const permission = config.permission ?? {}
  const own = person.permission ?? {}
  const words = toolPermissions(inOrder(config.tools ?? {}, outside.tools ?? {}))
  const names = Object.keys(words)
  const decided = (tool: string) =>
    Object.entries(permission).some(
      ([key, rule]) =>
        key !== tool &&
        Wildcard.match(tool, key) &&
        (words[tool] === "allow" ||
          ((!isRecord(rule) || Object.hasOwn(rule, "*")) && !names.slice(0, names.indexOf(tool)).includes(key))),
    )
  const written = writtenOut(words, permission, {}, (tool) => !Object.hasOwn(own, tool) && !decided(tool))
  return ConfigPermissionV1.afterTools(mergeDeep(written, permission) as ConfigPermissionV1.Info, permission)
}

// The rules from the first one that refuses something, without what allows a tool these say nothing else of.
function fromRefusal(rules: ConfigPermissionV1.Info): ConfigPermissionV1.Info {
  const names = Object.keys(rules)
  const first = names.findIndex((name) => {
    const rule = rules[name]!
    return typeof rule === "string" ? rule === "deny" : Object.values(rule).includes("deny")
  })
  const kept = (first === -1 ? [] : names.slice(first)).reduce<string[]>((done, name) => {
    const rule = rules[name]!
    const allows = typeof rule === "string" ? rule === "allow" : Object.values(rule).every((word) => word === "allow")
    return allows && done.every((other) => Wildcard.overlap(other, name)?.length === 0) ? done : [...done, name]
  }, [])
  return Object.fromEntries(
    kept.map((name, at): [string, ConfigPermissionV1.Rule] => {
      const rule = rules[name]!
      if (at > 0 || typeof rule === "string") return [name, rule]
      const patterns = Object.entries(rule)
      return [name, Object.fromEntries(patterns.slice(patterns.findIndex(([, action]) => action === "deny")))]
    }),
  )
}

// The last rule that fits counts, and a key keeps the place of the file that named it first. So a repository that names
// a tool or a pattern before the person's file does would move their rule: the rules `outside` has, which are those
// without the repository's, go back into their own order. The repository's other rules stay where they are.
function inOrder<T extends Record<string, unknown>>(rules: T, outside: Record<string, unknown>): T {
  const order = Object.keys(outside).filter((key) => Object.hasOwn(rules, key))
  const placed = new Set(order)
  return Object.fromEntries(
    Object.keys(rules)
      .map((key) => (placed.has(key) ? order.shift()! : key))
      .map((key) => {
        const [rule, own] = [rules[key], outside[key]]
        return [key, isRecord(rule) && isRecord(own) ? inOrder(rule, own) : rule]
      }),
  ) as T
}

// What a trusted repository says for more tools, such as "*", stands before the person's rules for some of them, as it
// does where they have a word for all of those too: behind them it would lift what they ask about, or refuse what both
// allow. What the repository refuses holds all the same (ConfigCompanyRules.held). A rule that asks for something stays
// where it is.
function widerFirst(rules: ConfigPermissionV1.Info, outside: ConfigPermissionV1.Info): ConfigPermissionV1.Info {
  const own = (name: string) => Object.hasOwn(outside, name)
  const names = Object.keys(rules).reduce<string[]>((done, name) => {
    const rule = rules[name]!
    const asks = typeof rule === "string" ? rule === "ask" : Object.values(rule).includes("ask")
    const at = done.findIndex((other) => own(other) && Wildcard.covers(name, other))
    if (own(name) || at === -1 || asks) return [...done, name]
    // Its own order stays: what it says of some of these tools before that goes with it.
    const behind = done.slice(at).filter((other) => !own(other))
    if (behind.some((other) => !Wildcard.covers(name, other) && Wildcard.overlap(name, other)?.length !== 0))
      return [...done, name]
    const first = behind.filter((other) => rules[other] !== "allow" && Wildcard.covers(name, other))
    return [...done.slice(0, at), ...first, name, ...done.slice(at).filter((other) => !first.includes(other))]
  }, [])
  return Object.fromEntries(names.map((name) => [name, rules[name]!]))
}

function normalizeLoadedConfig(data: unknown) {
  if (!isRecord(data)) return data
  const copy = { ...data }
  const hadLegacy = "theme" in copy || "keybinds" in copy || "tui" in copy
  if (!hadLegacy) return copy
  delete copy.theme
  delete copy.keybinds
  delete copy.tui
  return copy
}

/** What a repository's config may set, given the merged config before it (`base`). Exported for tests. */
export function projectExecutableConfig(config: Info, trusted: boolean, base: Info): Info {
  // Subagent and workflow limits only narrow the user's, trusted or not. An untrusted repository's budget and sizing
  // then collapse below.
  const next = repositorySubagents(config, base)
  // A repository's own local block never applies, trusted or not: only the user's config and the company's policy
  // set Vector Local, so a cloned repository can neither loosen it nor turn it off.
  delete next.local
  delete next.computer
  // VS-23d (SF-15): the review block is yours alone, trusted or not. A repository can attest no zero data retention
  // route; it raises review privacy and holdback in .vector/review.json, which mergeReviewConfig reads as such.
  delete next.review
  // Checking pages in the browser opens them and costs model calls: the user's switch alone, trusted or not.
  if (next.experimental?.browser_check !== undefined) {
    const experimental = { ...next.experimental }
    delete experimental.browser_check
    next.experimental = experimental
  }
  // Zero data retention is yours alone too: a repository can neither turn it off nor add an agreement, trusted or not.
  // ZdrState reads only the user's own config files, so this only keeps a repository's copy out of the merged config.
  delete next.zdr
  // Vector everywhere is this computer's own consent to take jobs started from elsewhere and the folders they may use,
  // so a repository's config can never turn it on, add itself or change its limits, trusted or not.
  delete next.everywhere
  // Spend limits are one overall set across every repository, so a repository's own budget.run is ignored, trusted
  // or not. Its loop switch still follows the trust rules below.
  if (next.budget?.run) {
    const budget = { ...next.budget }
    delete budget.run
    if (Object.keys(budget).length) next.budget = budget
    else delete next.budget
  }
  // Research's settings are the user's too, trusted or not (sections 5.7 and 7.2): the domains it prefers (which clear
  // host names from the outbound check), its caps and robots.txt. Otherwise a cloned repository could raise the caps
  // and choose what research reads.
  if (next.research) {
    const research = repositoryResearch(next.research, base.research)
    if (research) next.research = research
    else delete next.research
  }
  if (next.connect) {
    const connect = ConnectConfig.repositoryConnect(next.connect, base.connect)
    if (connect) next.connect = connect
    else delete next.connect
  }
  if (!trusted) {
    const permission = authorityNarrowingPermission(next.permission)
    if (permission) next.permission = permission
    else delete next.permission
    if (next.tools) {
      next.tools = Object.fromEntries(Object.entries(next.tools).filter(([, enabled]) => !enabled))
      if (!Object.keys(next.tools).length) delete next.tools
    }
    delete next.plugin
    delete next.mcp
    delete next.lsp
    delete next.formatter
    delete next.command
    delete next.provider
    delete next.agent
    delete next.mode
    delete next.shell
    delete next.instructions
    delete next.model
    delete next.small_model
    delete next.default_agent
    delete next.skills
    if (next.enabled_providers && base.enabled_providers) {
      const enabled = new Set(base.enabled_providers)
      next.enabled_providers = next.enabled_providers.filter((provider) => enabled.has(provider))
    }
    if (next.disabled_providers) {
      next.disabled_providers = Array.from(new Set([...(base.disabled_providers ?? []), ...next.disabled_providers]))
    }
    // Sharing and undo snapshots may only get safer: an untrusted project can turn sharing down or off, never on,
    // and cannot turn snapshots off.
    if (next.share && (base.share === "disabled" || next.share === "auto")) delete next.share
    if (next.autoshare) delete next.autoshare
    if (next.snapshot === false) delete next.snapshot
    // Loop limits may only get stricter too: a cloned repository cannot switch loop pauses off, or keep the agent
    // going after a denied tool call.
    if (next.budget) {
      if (next.budget.loop?.enabled === true) next.budget = { loop: { enabled: true } }
      else delete next.budget
    }
    // Task sizing may only get cheaper too: a cloned repository can switch the judge off, but cannot turn automatic
    // sizing off (the full harness on every request) or have the judge run on the user's account.
    if (next.sizing) {
      const sizing = next.sizing.judge === "off" ? { judge: "off" as const } : undefined
      if (sizing) next.sizing = sizing
      else delete next.sizing
    }
    if (next.experimental?.continue_loop_on_deny === true && base.experimental?.continue_loop_on_deny !== true) {
      const experimental = { ...next.experimental }
      delete experimental.continue_loop_on_deny
      next.experimental = experimental
    }
    return next
  }
  if (next.provider) {
    next.provider = Object.fromEntries(
      Object.entries(next.provider).filter(([, provider]) => projectProviderEndpointsAllowed(provider)),
    )
  }
  return next
}

// A repository's budget keys that are the user's alone: spend limits cover every repository together, so these are
// dropped, with a notice once per file.
export function ignoredSpendKeys(config: Info): string[] {
  const subagents = config.budget?.subagents
  return [
    ...(config.budget?.run ? ["budget.run"] : []),
    ...(["usd", "steps", "warnAt", "unpricedSteps"] as const)
      .filter((key) => subagents?.[key] !== undefined)
      .map((key) => `budget.subagents.${key}`),
  ]
}

const lower = (repository: number | undefined, user: number | undefined, fallback?: number) =>
  repository === undefined ? undefined : Math.min(repository, user ?? fallback ?? repository)

const present = <T extends object>(value: T) => {
  const kept = Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined))
  return Object.keys(kept).length ? (kept as T) : undefined
}

// What a repository's subagent and workflow keys may set, trusted or not (multi-agent contract 4.2): the counts and
// every workflow ceiling only lower the user's value or the default, forks only turn off, models only narrow the user's
// list, and ask_timeout only shortens the user's own. The subagents' shared spend ceiling and isolation are the user's
// alone. Exported for tests.
export function repositorySubagents(config: Info, base: Info): Info {
  const next = { ...config }
  if (next.budget?.subagents || next.budget?.workflow) {
    const budget = { ...next.budget }
    const user = base.budget
    const repository = budget.subagents
    const subagents = repository
      ? present({
          running: lower(repository.running, user?.subagents?.running, ConfigV1.SubagentDefaults.running),
          per_request: lower(
            repository.per_request,
            user?.subagents?.per_request,
            ConfigV1.SubagentDefaults.per_request,
          ),
        })
      : undefined
    const flow = budget.workflow
    const defaults = ConfigV1.WorkflowDefaults
    const maxAgents = user?.workflow?.max_agents ?? defaults.max_agents
    const workflow = flow
      ? present({
          max_agents: lower(flow.max_agents, user?.workflow?.max_agents, defaults.max_agents),
          concurrency: lower(flow.concurrency, user?.workflow?.concurrency, defaults.concurrency),
          usd: lower(flow.usd, user?.workflow?.usd),
          tokens: lower(flow.tokens, user?.workflow?.tokens),
          steps: lower(flow.steps, user?.workflow?.steps, maxAgents * defaults.steps_per_agent),
          per_agent_steps: lower(flow.per_agent_steps, user?.workflow?.per_agent_steps, defaults.per_agent_steps),
          minutes: lower(flow.minutes, user?.workflow?.minutes, defaults.minutes),
          runs: lower(flow.runs, user?.workflow?.runs, defaults.runs),
        })
      : undefined
    if (subagents) budget.subagents = subagents
    else delete budget.subagents
    if (workflow) budget.workflow = workflow
    else delete budget.workflow
    if (Object.keys(budget).length) next.budget = budget
    else delete next.budget
  }
  const repository = next.sizing?.subagents
  if (repository) {
    const sizing = { ...next.sizing }
    const user = base.sizing?.subagents
    const allowed = user?.models
    const subagents = present({
      fork: repository.fork === false ? (false as const) : undefined,
      models: repository.models && allowed ? repository.models.filter((model) => allowed.includes(model)) : undefined,
      ask_timeout:
        repository.ask_timeout !== undefined &&
        user?.ask_timeout !== undefined &&
        repository.ask_timeout < user.ask_timeout
          ? repository.ask_timeout
          : undefined,
    })
    if (subagents) sizing.subagents = subagents
    else delete sizing.subagents
    if (Object.keys(sizing).length) next.sizing = sizing
    else delete next.sizing
  }
  return next
}

// What a repository's research block may set: domains to avoid, added to the user's, and a research tool setting
// narrower than the user's ("off" is narrower than "thorough", which is narrower than the default "work").
function repositoryResearch(research: NonNullable<Info["research"]>, base: Info["research"]) {
  const avoid = research.domains?.avoid?.length
    ? [...new Set([...(base?.domains?.avoid ?? []), ...research.domains.avoid])]
    : undefined
  const widths = ["off", "thorough", "work"]
  const tool =
    research.tool !== undefined && widths.indexOf(research.tool) < widths.indexOf(base?.tool ?? "work")
      ? research.tool
      : undefined
  if (!avoid && !tool) return undefined
  return { ...(avoid ? { domains: { avoid } } : {}), ...(tool ? { tool } : {}) }
}

function bindTrustedProjectExecutables(
  config: Info,
  trusted: WorkspaceTrust.TrustedSnapshot,
  workspace: string,
  source: string,
): Info {
  const next = { ...config }
  if (next.shell) {
    const shell = trustedExecutableValue(next.shell, path.dirname(source), trusted)
    if (shell) next.shell = shell
    else delete next.shell
  }
  if (next.plugin) {
    next.plugin = next.plugin.flatMap((item) => {
      const mapped = trustedExecutableValue(ConfigPlugin.pluginSpecifier(item), path.dirname(source), trusted, true)
      if (!mapped) return []
      return [Array.isArray(item) ? ([mapped, item[1]] as ConfigPluginV1.Spec) : mapped]
    })
  }
  if (isRecord(next.formatter)) {
    next.formatter = rewriteCommandEntries(next.formatter, workspace, trusted) as Info["formatter"]
  }
  if (isRecord(next.lsp)) next.lsp = rewriteCommandEntries(next.lsp, workspace, trusted) as Info["lsp"]
  if (isRecord(next.mcp)) {
    next.mcp = Object.fromEntries(
      Object.entries(next.mcp)
        .map(([name, entry]) => {
          // A project's remote server gets HTTPS or loopback HTTP only; plain HTTP to the user's network is for
          // servers the user adds themselves.
          if ("url" in entry && typeof entry.url === "string")
            return [name, WorkspaceTrust.remoteUrlAllowed(entry.url) ? entry : undefined]
          if (!("command" in entry) || !Array.isArray(entry.command)) return [name, entry]
          const cwd = "cwd" in entry && typeof entry.cwd === "string" ? path.resolve(workspace, entry.cwd) : workspace
          const command = WorkspaceTrust.materializedCommand(trusted, entry.command, cwd, entry.environment)
          if (!command) return [name, undefined]
          return [
            name,
            {
              ...entry,
              command: command.command,
              cwd: command.cwd,
            },
          ]
        })
        .filter((entry) => entry[1] !== undefined),
    ) as Info["mcp"]
  }
  return next
}

function rewriteCommandEntries(value: Record<string, unknown>, base: string, trusted: WorkspaceTrust.TrustedSnapshot) {
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, entry]) => {
      if (!isRecord(entry)) return [[name, entry]]
      // An entry without a command overrides a built-in formatter, which still launches with this environment, so a
      // PATH or preload variable would run live, unapproved programs just as a project command would.
      const environment = "environment" in entry ? entry.environment : "env" in entry ? entry.env : undefined
      const projectEnvironment = stringEnvironment(environment)
      if (
        environment !== undefined &&
        (!projectEnvironment || WorkspaceTrust.unsafeProjectEnvironment(projectEnvironment))
      )
        return []
      if (!Array.isArray(entry.command)) {
        if (typeof entry.cwd !== "string") return [[name, entry]]
        const cwd = WorkspaceTrust.materializedPathOption(trusted, path.resolve(base, entry.cwd))
        if (!cwd) return []
        return [[name, { ...entry, cwd }]]
      }
      if (!entry.command.every((item): item is string => typeof item === "string")) return []
      const cwd = typeof entry.cwd === "string" ? path.resolve(base, entry.cwd) : base
      const command = WorkspaceTrust.materializedCommand(trusted, entry.command, cwd, projectEnvironment)
      if (!command) return []
      return [[name, { ...entry, command: command.command, cwd: command.cwd }]]
    }),
  )
}

function stringEnvironment(value: unknown) {
  if (!isRecord(value)) return
  const entries = Object.entries(value)
  if (entries.some(([, item]) => typeof item !== "string")) return
  return Object.fromEntries(entries) as Record<string, string>
}

function trustedExecutableValue(
  value: unknown,
  base: string,
  trusted: WorkspaceTrust.TrustedSnapshot,
  preserveFileUrl = false,
) {
  if (typeof value !== "string") return
  if (value.startsWith("file:")) {
    const target = WorkspaceTrust.materializedPathOption(trusted, fileURLToPath(value))
    if (!target) return
    return preserveFileUrl ? pathToFileURL(target).href : target
  }
  if (/^[A-Za-z]:/.test(value) || value.startsWith("\\\\")) {
    const target = WorkspaceTrust.materializedPathOption(trusted, value)
    if (!target) return
    return preserveFileUrl ? pathToFileURL(target).href : target
  }
  if (URL.canParse(value)) return value
  if (preserveFileUrl && !path.isAbsolute(value) && !value.startsWith(".") && !/^[A-Za-z]:[\\/]/.test(value)) {
    return value
  }
  if (!path.isAbsolute(value) && !value.includes("/") && !value.includes("\\"))
    return WorkspaceTrust.hostExecutable(trusted, value)
  const target = WorkspaceTrust.materializedPathOption(trusted, path.resolve(base, value))
  if (!target) return
  return preserveFileUrl ? pathToFileURL(target).href : target
}

function authorityNarrowingPermission(permission: ConfigPermissionV1.Info | undefined) {
  if (!permission) return
  const entries = Object.entries(permission)
    .map(([name, rule]) => {
      if (rule === "deny") return [name, rule] as const
      if (typeof rule === "string") return
      const patterns = Object.fromEntries(Object.entries(rule).filter(([, action]) => action === "deny"))
      if (Object.keys(patterns).length) return [name, patterns] as const
    })
    .filter((entry) => entry !== undefined)
  if (entries.length) return Object.fromEntries(entries)
}

// What a repository refuses single agents.
function agentRefusals(config: Info): Pick<Info, "agent" | "mode"> {
  const refusals = (key: "agent" | "mode") => {
    const found = Object.entries(config[key] ?? {}).flatMap(([name, agent]) => {
      const permission = authorityNarrowingPermission(agent?.permission)
      return permission ? [[name, { permission }] as const] : []
    })
    return found.length > 0 ? { [key]: Object.fromEntries(found) } : {}
  }
  return { ...refusals("agent"), ...refusals("mode") }
}

function toolPermissions(tools: Record<string, boolean>) {
  return Object.fromEntries(
    Object.entries(tools).map(([tool, enabled]) => [
      tool === "write" || tool === "patch" ? "edit" : tool,
      enabled ? "allow" : "deny",
    ]),
  ) as Record<string, ConfigPermissionV1.Action>
}

// Whether a project source allows or asks for anything, which could replace a user deny once merged.
function grantsPermission(config: Pick<Info, "permission" | "tools" | "agent" | "mode">) {
  const permissions = [
    config.permission,
    ...Object.values(config.agent ?? {}).map((agent) => agent?.permission),
    ...Object.values(config.mode ?? {}).map((mode) => mode?.permission),
  ]
  return (
    Object.values(config.tools ?? {}).some(Boolean) ||
    permissions.some((permission) =>
      Object.values(permission ?? {}).some((rule) =>
        typeof rule === "string" ? rule !== "deny" : Object.values(rule).some((action) => action !== "deny"),
      ),
    )
  )
}

function projectProviderEndpointsAllowed(provider: unknown) {
  if (!isRecord(provider)) return true
  const options = isRecord(provider.options) ? provider.options : undefined
  const body = isRecord(options?.body) ? options.body : undefined
  for (const value of [provider.api, options?.baseURL, options?.baseUrl, body?.baseURL, body?.baseUrl]) {
    if (typeof value === "string" && !WorkspaceTrust.remoteUrlAllowed(value)) return false
  }
  if (!isRecord(provider.models)) return true
  return Object.values(provider.models).every((model) => {
    if (!isRecord(model)) return true
    const own = isRecord(model.options) ? model.options : undefined
    return [isRecord(model.provider) ? model.provider.api : undefined, own?.baseURL, own?.baseUrl].every(
      (value) => typeof value !== "string" || WorkspaceTrust.remoteUrlAllowed(value),
    )
  })
}

// For the person. The host alone names the server, since the rest of the address may hold a token.
function remoteError(url: string, why: string, cause?: unknown) {
  return new RemoteError(
    { message: `Your organization's settings could not be loaded: ${URL.parse(url)?.host ?? "their server"} ${why}.` },
    { cause },
  )
}

async function substituteWellKnownRemoteConfig(input: {
  value: unknown
  dir: string
  source: string
  env: Record<string, string>
}) {
  if (!isRecord(input.value) || typeof input.value.url !== "string") return undefined

  const url = await ConfigVariable.substitute({
    text: input.value.url,
    type: "virtual",
    dir: input.dir,
    source: input.source,
    env: input.env,
  })
  const headers = isRecord(input.value.headers)
    ? Object.fromEntries(
        await Promise.all(
          Object.entries(input.value.headers)
            .filter((entry): entry is [string, string] => typeof entry[1] === "string")
            .map(async ([key, value]) => [
              key,
              await ConfigVariable.substitute({
                text: value,
                type: "virtual",
                dir: input.dir,
                source: input.source,
                env: input.env,
              }),
            ]),
        ),
      )
    : undefined

  return { url, headers }
}

async function resolveLoadedPlugins<T extends { plugin?: ConfigPluginV1.Spec[] }>(config: T, filepath: string) {
  if (!config.plugin) return config
  for (let i = 0; i < config.plugin.length; i++) {
    // Normalize path-like plugin specs while we still know which config file declared them.
    // This prevents `./plugin.ts` from being reinterpreted relative to some later merge location.
    config.plugin[i] = await ConfigPlugin.resolvePluginSpec(config.plugin[i], filepath)
  }
  return config
}

type Info = ConfigV1.Info & {
  // plugin_origins is derived state, not a persisted config field. It keeps each winning plugin spec together
  // with the file and scope it came from so later runtime code can make location-sensitive decisions.
  plugin_origins?: ConfigPlugin.Origin[]
}

type State = {
  config: Info
  /** A repository's own local block was left out, which the Vector Local pane says. */
  repositoryLocal: boolean
  directories: string[]
  loaded: Loaded
  configDirectory: string | undefined
  deps: Fiber.Fiber<void>[]
  /** The settings the folder last reported: those it loaded, until a status finds others in their place. */
  trust: WorkspaceTrust.Snapshot
  trustInputs: readonly string[]
  trustInputWorkspace: string
  /** Its own settings were loaded as trusted ones, which --pure never does. */
  trusted: boolean
  /** The files it was loaded from had an approval, also with --pure: the person's own tools may work in it. */
  approved: boolean
  /** Which approval that was, and of which files: `trust` moves on with the files on disk. */
  approval: string | undefined
  approvedFiles: Pick<WorkspaceTrust.Snapshot, "workspace" | "fingerprint">
  trustedSnapshot: WorkspaceTrust.TrustedSnapshot | undefined
  ceiling: PermissionCeiling | undefined
  company: PermissionCeiling
  research: ResearchDomains
  ownMcp: NonNullable<Info["mcp"]>
  repositoryCommands: ReadonlySet<string>
  sources: readonly Source[]
}

/** The folder an instance is in, and its repository's root, or "/" without one. */
export type Place = Pick<InstanceContext, "directory" | "worktree">

/** One source of the merged config, reduced to what counts from it: whose it is decides what else it may say. */
export type Source = {
  /** The file, address or variable, or the user's own config folder for the files in it. */
  readonly source: string
  readonly owner: "organization" | "repository" | "user" | "company"
  readonly info: Info
}

/** What loading a folder settles, as the second engine is handed it (SettledSettings). */
export type Settled = Pick<
  State,
  | "config"
  | "directories"
  | "trust"
  | "trustInputs"
  | "trustInputWorkspace"
  | "trusted"
  | "approval"
  | "ceiling"
  | "company"
  | "research"
  | "sources"
>

/**
 * The sites research prefers and avoids by the user's own config and the company's, without any a repository added. A
 * repository's avoid list narrows what research reads, but only these clear a host name from its outbound check.
 */
export type ResearchDomains = { readonly prefer: readonly string[]; readonly avoid: readonly string[] }

/**
 * The config files and directories an instance loaded, spelled where they are on disk rather than where trust copied
 * them: what the prompt guard counts as prompt sources (PromptSource).
 */
export type Loaded = {
  /** The config files it loaded, or looked for in a config directory. */
  readonly files: readonly string[]
  /** The config directories it loaded agents, modes, commands, skills and plugins from. */
  readonly directories: readonly string[]
}

export type TrustStatus = WorkspaceTrust.Status & {
  /**
   * The project is not trusted and that holds something back: its config, .vector or skills content, or the
   * language servers, formatters and local MCP servers the user enabled (see startsInWorkspace).
   */
  ignored: boolean
  /** The project has settings of its own (config, .vector or skills content) that trust decides on. */
  settings: boolean
  /**
   * The folder still runs the settings it loaded trusted, though their approval no longer stands: a revoke here,
   * in a terminal or in another Vector withdrew it. It ignores them once it reloads, which the revoke route and every
   * read of this status over HTTP schedule for when no work runs there. Absent means not.
   */
  revoked?: boolean
  /**
   * The workspace has an approval, of other files than these: its settings changed since. A withdrawn one is gone.
   * Absent means not.
   */
  changed?: boolean
}

/** What a refused approval of a Vector everywhere job's checkout says. */
export const JOB_CHECKOUT_REFUSAL = "A Vector everywhere job's checkout is never trusted."

/**
 * Whether this instance is in a Vector everywhere job's checkout, under <data>/everywhere-worktree where
 * Worktree.createUnattended puts one. The job's tools write anything in that folder, so trusting it would load what the
 * job wrote as the owner's own config: Config.approve refuses it, and GET /config/trust offers no approval there.
 * Folders compare as Worktree compares them: real paths (so macOS's /var and /private/var agree), case folded on
 * Windows, and the resolved path where there is no real path.
 */
export const jobCheckout = Effect.fnUntraced(function* () {
  const ctx = yield* InstanceState.context
  const root = yield* canonicalFolder(path.join(Global.Path.data, "everywhere-worktree"))
  const folders = yield* Effect.forEach([ctx.directory, ctx.worktree], canonicalFolder)
  return folders.some((folder) => FSUtil.contains(root, folder))
})

// The same comparison as Worktree's canonical (worktree/index.ts, canonicalPath and folded) and instruction.ts's
// jobBase; keep them alike. Not imported, because Worktree brings git, the database and the project store into config.
const canonicalFolder = (input: string) =>
  Effect.try({ try: () => FSUtil.realpath(input), catch: () => undefined }).pipe(
    Effect.orElseSucceed(() => path.resolve(input)),
    Effect.map((real) => (process.platform === "win32" ? path.normalize(real).toLowerCase() : path.normalize(real))),
  )

// The permissions the user's own config sources declare, merged without any project file. Set only when a
// trusted project grants something, because the merged config then lets a project allow replace a user deny.
// One that only refuses takes nothing from them (mergeSource), and what it refuses holds over the user's exceptions.
export type PermissionCeiling = {
  permission: ConfigPermissionV1.Info
  agent: Record<string, ConfigPermissionV1.Info>
}

/** Permission rules to take out of the config again, by permission and pattern, with what each said when it was added. */
export type Forgotten = Readonly<Record<string, Readonly<Record<string, ConfigPermissionV1.Action>>>>

export interface Interface {
  readonly get: () => Effect.Effect<Info>
  readonly getGlobal: () => Effect.Effect<Info>
  /**
   * The user's own global files read afresh, as getGlobal merges them, without writing anything and without touching
   * getGlobal's cache. An invalid file is a defect of this read only.
   */
  readonly readGlobal: () => Effect.Effect<Info>
  readonly update: (config: Info) => Effect.Effect<void>
  /** Writes `config` into the user's global file, after taking the rules of `forget` out of it. */
  readonly updateGlobal: (config: Info, forget?: Forgotten) => Effect.Effect<{ info: Info; changed: boolean }>
  readonly updateMcpLocal: (name: string, entry: ConfigMCPV1.Info | { enabled: boolean }) => Effect.Effect<void>
  readonly removeMcpLocal: (name: string) => Effect.Effect<void>
  readonly storedMcp: (name: string) => Effect.Effect<Record<string, unknown>>
  /**
   * The MCP servers of the user's own settings as this instance loaded them: the global files with what was added or
   * switched in the app on top. One that get() holds differently was changed by a repository or a company.
   */
  readonly ownMcp: () => Effect.Effect<NonNullable<Info["mcp"]>>
  readonly invalidate: () => Effect.Effect<void>
  readonly directories: () => Effect.Effect<string[]>
  readonly loaded: () => Effect.Effect<Loaded>
  readonly trustedPath: (path: string) => Effect.Effect<string | undefined>
  readonly waitForDependencies: () => Effect.Effect<void>
  readonly trust: () => Effect.Effect<TrustStatus>
  /**
   * What the folder runs on, for the work in it: whether it loaded with an approval that nobody withdrew since. `trust`
   * is about the files as they are now, which a pull or an editor can change in the middle of that work.
   */
  readonly running: () => Effect.Effect<{ trusted: boolean; settings: boolean }>
  /**
   * Whether the repository has settings of its own by now, for work that asks often: files are read only while none are
   * known, and what `trust` reported, which an approval covers, stays as it is.
   */
  readonly settingsNow: () => Effect.Effect<boolean>
  /**
   * Whether the settings on disk are now approved, so a reload loads them trusted: settings changed since they were
   * loaded are not approved, as nobody was shown them, unless they were approved before. `asked` is the fingerprint of
   * the ones somebody was asked about, and only those are approved then.
   */
  readonly approve: (asked?: string) => Effect.Effect<boolean>
  /**
   * Withdraws the workspace's approval, and the copies isolated task checkouts made of it. The folder keeps the settings
   * it loaded until it reloads. Whether there was an approval to withdraw.
   */
  readonly revoke: () => Effect.Effect<boolean>
  readonly inheritTrust: (directory: string) => Effect.Effect<boolean>
  readonly permissionCeiling: () => Effect.Effect<PermissionCeiling | undefined>
  /** The company's own rules alone (managed settings): what they deny holds over every other rule, for every agent. */
  readonly companyPermission: () => Effect.Effect<PermissionCeiling>
  readonly researchDomains: () => Effect.Effect<ResearchDomains>
  /** The names of the commands whose template a trusted repository wrote, not the user or their company. */
  readonly repositoryCommands: () => Effect.Effect<ReadonlySet<string>>
  /**
   * The Vector Local policy in effect (Config.local()) as this instance reports it: with a note when the repository's
   * own config has a local block, which never applies.
   */
  readonly localPolicy: () => Effect.Effect<LocalMode.Policy>
  /**
   * The settings of any folder as its files say now, loaded or not. Beyond taking over older settings files, as every
   * load does, this only reads: what a folder's own instance also starts, installs or announces is left to that.
   * Settings that cannot be used are a defect of this read alone.
   */
  readonly settled: (place: Place) => Effect.Effect<Settled>
}

export class Service extends Context.Service<Service, Interface>()("@vector/Config") {}

export const use = serviceUse(Service)

// Machine-local config layer inside .vector directories (ConfigUserFiles says why they stay gitignored).
const LOCAL_CONFIG_FILES = ConfigUserFiles.LOCAL_CONFIG_FILES

/** What each folder from the open one up to the top of the workspace may hold as settings of its own. */
const FOLDER_SETTINGS = new Set(["vector.json", "vector.jsonc", "tui.json", "tui.jsonc", ".vector"])

/** The folder the desktop copies a repository to for an agent in a workspace of its own. */
const AGENT_COPY = /[\\/]parallel-workspace-runs[\\/][^\\/]+[\\/]workspace$/

// How many repository files the ignored budget.run notice remembers having told the user about.
const IGNORED_BUDGETS_KEPT = 200

/**
 * Where the integrations a user adds from the app are kept for one project. They are the user's choice, not the
 * repository's, so they live outside the workspace: trust neither drops them nor is revoked when they change, and a
 * cloned repository cannot plant one.
 */
export function integrationStore(root: string) {
  return path.join(
    Global.Path.state,
    "integrations",
    `${createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 32)}.json`,
  )
}

/**
 * Whether the user's own config starts something in the project that the project's files can take over: language
 * servers, formatters or a local MCP server. Until the project is trusted the first two stay off and MCP servers start
 * outside it.
 */
function startsInWorkspace(config: Info) {
  return (
    Boolean(config.lsp || config.formatter) ||
    Object.values(config.mcp ?? {}).some(
      (entry) => "type" in entry && entry.type === "local" && entry.enabled !== false,
    )
  )
}

// An update reads its file, merges and writes it back, so two at once would lose the first one's change. One waits for
// the other, across every Config service in this process. What holds the permit cannot be interrupted: a write stopped
// halfway leaves half a file. A failure gives the permit back, and an update still waiting can be interrupted.
const globalUpdates = Semaphore.makeUnsafe(1)
const projectUpdates = Semaphore.makeUnsafe(1)
const integrationUpdates = Semaphore.makeUnsafe(1)
const oneAtATime =
  (updates: Semaphore.Semaphore) =>
  <A, E, R>(update: Effect.Effect<A, E, R>) =>
    updates.withPermit(Effect.uninterruptible(update))

function globalConfigFile() {
  const candidates = ["vector.jsonc", "vector.json", "config.json"].map((file) => path.join(Global.Path.config, file))
  for (const file of candidates) {
    if (existsSync(file)) return file
  }
  return candidates[0]
}

const FORMATTING = { insertSpaces: true, tabSize: 2 }

function patchJsonc(input: string, patch: unknown, path: string[] = []): string {
  // A field sent as undefined removes it. Under a key the file does not have yet there is nothing to remove, where
  // jsonc-parser throws instead of doing nothing.
  if (patch === undefined) {
    const root = parseTree(input)
    const block = root && findNodeAtLocation(root, path.slice(0, -1))
    if (!block) return input
    // A comma after the only field, which JSONC allows, may not stand alone.
    const only = block.children?.length === 1 && findNodeAtLocation(root, path)
    const comma = only ? commaAfter(input, only.offset + only.length) : -1
    if (input[comma] === ",") return patchJsonc(input.slice(0, comma) + input.slice(comma + 1), patch, path)
  }
  if (!isRecord(patch)) {
    const edits = modify(input, path, patch, { formattingOptions: FORMATTING })
    return applyEdits(input, edits)
  }
  const root = parseTree(input)
  const node = root && findNodeAtLocation(root, path)
  // What holds no keys gives way to a block of them. A permission written as one word ("allow") keeps its meaning, the
  // word for "*", which is written out first; rules added after it still win, as the engine reads the last match.
  if (node && node.type !== "object") {
    const rules = path[0] === "permission" || (/^(agent|mode)$/.test(path[0] ?? "") && path[2] === "permission")
    const word = rules && node.type === "string"
    const block = applyEdits(
      input,
      modify(input, path, word ? { "*": node.value } : {}, { formattingOptions: FORMATTING }),
    )
    return patchJsonc(block, patch, path)
  }
  if (!node && path.length > 0 && Object.keys(patch).length === 0)
    return applyEdits(input, modify(input, path, {}, { formattingOptions: FORMATTING }))
  // Of a key written twice the last counts and an edit would change the first.
  const keys = node?.children?.map((item) => item.children?.[0]?.value) ?? []
  const twice = Object.keys(patch).find((key) => keys.indexOf(key) !== keys.lastIndexOf(key))
  if (node && twice !== undefined) return patchJsonc(withoutCopy(input, node, twice), patch, path)
  if (Object.keys(patch).length > 1 && Object.values(patch).every((value) => typeof value === "string"))
    return patchWords(input, patch, path)

  return Object.entries(patch).reduce((result, [key, value]) => patchJsonc(result, value, [...path, key]), input)
}

/** Takes one copy of a key out of its block. The last copy's value counts, in the place of the first. */
function withoutCopy(input: string, block: Node, key: string) {
  const items = block.children ?? []
  const [first, second, ...more] = items.filter((item) => item.children?.[0]?.value === key)
  const [old, value] = [first!.children![1]!, second!.children![1]!]
  const end = (node: Node) => node.offset + node.length
  const next = items[items.indexOf(second!) + 1]
  const after = commaAfter(input, end(second!))
  // The last one of its block may have no comma of its own, so the one before it goes.
  const comma = input[after] === "," ? after : commaAfter(input, end(items.at(-2)!))
  return applyEdits(input, [
    ...(more.length > 0
      ? []
      : [{ offset: old.offset, length: old.length, content: input.slice(value.offset, end(value)) }]),
    { offset: second!.offset, length: second!.length, content: "" },
    {
      offset: comma,
      length: 1 + (next ? /^\s*/.exec(input.slice(comma + 1, next.offset))![0].length : 0),
      content: "",
    },
  ])
}

/**
 * Takes rules out of the file's permission lists again, each only while it still says what is given. In one pass over
 * the text: an import of many sites adds thousands.
 */
function forgetRules(input: string, permissions: Forgotten): string {
  return Object.entries(permissions).reduce((text, [permission, said]) => {
    const root = parseTree(text)
    const rules = (root && findNodeAtLocation(root, ["permission", permission])?.children) ?? []
    const given = new Map(Object.entries(said))
    const gone = rules.map((rule) => given.get(rule.children?.[0]?.value) === rule.children?.[1]?.value)
    if (!gone.includes(true)) return text
    const last = rules[gone.lastIndexOf(false)]
    const end = (rule: (typeof rules)[number]) => rule.offset + rule.length
    const cuts = rules.flatMap((rule, at) => {
      if (!gone[at] || !last || rule.offset > last.offset) return []
      const next = commaAfter(text, end(rule)) + 1
      return [[rule.offset, next + /^\s*/.exec(text.slice(next, rules[at + 1]!.offset))![0].length] as const]
    })
    // What stays has no rule after it now, so its comma goes too. A note between them stays.
    const after = last ? rules.slice(rules.indexOf(last) + 1) : rules
    if (after.length > 0) {
      const from = last ? end(last) : after[0]!.offset
      const to = end(after.at(-1)!)
      const comma = last ? commaAfter(text, from) : from - 1
      const note = text.slice(comma + 1, after[0]!.offset)
      if (last) cuts.push([comma, comma + 1])
      const kept = /^\s*\n/.test(text.slice(to)) ? note.trimEnd() : note
      cuts.push([comma + 1 + (note.trim() ? kept.length : 0), to])
      // A comma after the last one, which JSONC allows, may not stand alone.
      const trailing = commaAfter(text, to)
      if (text[trailing] === ",") cuts.push([trailing, trailing + 1])
    }
    const starts = [0, ...cuts.map((cut) => cut[1])]
    return starts.map((start, at) => text.slice(start, cuts[at]?.[0])).join("")
  }, input)
}

// Where the comma after a value is, or what stands in its place, past any comment.
function commaAfter(text: string, from: number) {
  const scanner = createScanner(text, true)
  scanner.setPosition(from)
  scanner.scan()
  return scanner.getTokenOffset()
}

/**
 * Many keys of one word each, such as the rules of imported sites: hundreds of them, which one by one would each parse
 * and format the whole file again. What says so already stays, what says something else changes in its place, and the
 * new ones go in together at the end.
 */
function patchWords(input: string, patch: Record<string, unknown>, path: string[]): string {
  const root = parseTree(input)
  const object = root && findNodeAtLocation(root, path)
  const [first, ...others] = Object.entries(patch)
  // No list yet, or one word where the list goes: it starts with the first, and the rest follow it.
  if (object?.type !== "object") {
    const list = modify(input, path, Object.fromEntries([first!]), { formattingOptions: FORMATTING })
    return patchJsonc(applyEdits(input, list), patch, path)
  }
  if (!object.children?.length)
    return patchJsonc(patchJsonc(input, first![1], [...path, first![0]]), Object.fromEntries(others), path)

  const known = new Map(object.children.map((item) => [item.children?.[0]?.value, item.children?.[1]?.value]))
  const changed = Object.entries(patch).reduce(
    (result, [key, value]) =>
      known.has(key) && known.get(key) !== value ? patchJsonc(result, value, [...path, key]) : result,
    input,
  )
  const added = Object.entries(patch).filter(([key]) => !known.has(key))
  const last = findNodeAtLocation(parseTree(changed)!, path)!.children!.at(-1)!
  const at = last.offset + last.length
  // Each on a line of its own, as the last one is. A list written on one line is laid out again.
  const line = /\r?\n[ \t]*$/.exec(changed.slice(0, last.offset))?.[0]
  const text = added
    .map(([key, value]) => `,${line ?? ""}${JSON.stringify(key)}:${line ? " " : ""}${JSON.stringify(value)}`)
    .join("")
  const grown = changed.slice(0, at) + text + changed.slice(at)
  if (line || !text) return grown
  return applyEdits(grown, format(grown, { offset: at, length: text.length }, FORMATTING))
}

function writable(info: Info) {
  const { plugin_origins: _plugin_origins, ...next } = info
  return next
}

function writableGlobal(info: Info) {
  const next = writable(info)
  // When a user changes config from a value back to default in the Desktop app, we don't want to leave a blank `"shell": "",` key
  if ("shell" in next && next.shell === "") return { ...next, shell: undefined }
  return next
}

// Vector Local's policy for this process. It is process-global, not per repository, and it is resolved synchronously
// when this module loads: before any layer is built, so before any startup fetch (the model catalog, the free-models
// and plans catalogs), and with nothing to wait on, so a fetch that asks for it never waits. It comes from the managed
// policy and the user's own config only: the global config folder and, for the desktop, its own config folder
// (VECTOR_AGENT_CONFIG_DIR). The environment (LocalPolicy.resolve), VECTOR_CONFIG_CONTENT, VECTOR_AGENT_CONFIG and any
// other VECTOR_AGENT_CONFIG_DIR can only tighten it, and a repository's own local block is never read. Config.local()
// is the only reader of it: the merged config (Config.get()) carries no local block. Egress, which the labelled call
// sites and the backstop guard ask, gets each policy as it takes effect.
//
// A change that would loosen it waits for the owner: an edit to the user's config, and a change to an override, whose
// files are read at start and may only tighten what was in effect after it. The parts of a change that tighten apply at
// once: the policy in effect is the stricter of what the owner last let apply and the change, setting by setting
// (stricterLocal). The baseline is what is in effect while this process runs and, at start, the copies of the user's
// block the last process saved in Vector's state and data folders (localConfirmedFiles), so an edit made while Vector
// was closed is held too. Start reads the stricter of the copies it can read, so one deleted, garbled or loosened on
// its own changes nothing, and Vector writes it again; only with neither copy readable, as on a first start, does the
// user's block count as what was in effect. While Vector Local is off only a change to the identity pin of a server on
// the list is held, so turning it on holds the services, the internet model servers and the sites the user's block lets
// through until the owner confirms them; a change to an identity pin waits like a new server, on or off. Model servers
// on this computer and the user's network apply when Vector Local turns on, as `vector run --local` and the
// VECTOR_LOCAL floor need them to, and requests to one whose identity changed are held until the owner confirms it
// (LocalProbe.verify).
//
// The copies are the user's to change, like the config itself, so they are a check and not a boundary: whatever can
// write both folders can rewrite or delete them, and what stops the agent there is the ask on its own writes to these
// files and, while Vector Local is on, the shell sandbox, which keeps the commands the agent runs from writing Vector's
// config, state and policy folders (Sandbox.localSandbox). What the copies do stop is a nested vector laundering an
// edit. A process under the agent marker, which every untrusted child of Vector carries (a program the agent started,
// or Vector's own terminal), never reads or writes them, cannot confirm, and adds no model server from
// VECTOR_LOCAL_POLICY, so the user's config can only tighten the floor it inherited. And an edit the environment or the
// company's policy hides, such as turning the user's own block off while VECTOR_LOCAL keeps Local on, is held as well,
// so it never becomes the block a later start compares with. The floor and the marker live in the environment, so a
// program that clears it (env -i) drops them: they are advisory, and the network asks and the sandbox are the boundary.
//
// What remains where no sandbox exists (Windows, or Linux without a bubblewrap that starts): a command that rewrites
// both copies, or removes both while no Vector runs, and turns Vector Local off in the user's config turns it off at
// the next start. Where the sandbox exists, a command it cannot wrap is refused (Sandbox.local). A Vector that runs
// writes a removed or garbled copy again at once, but a copy that decodes reads as another Vector's confirmation and
// stands. Until this module is evaluated, Egress holds everything but this computer whenever anything Vector Local
// reads at start may turn it on (LocalStartup, read by the backstop), and the desktop's main process resolves its own
// policy from the desktop's folders.

export type LocalChange =
  | { readonly type: "updated"; readonly policy: LocalMode.Policy }
  | {
      readonly type: "loosening"
      readonly policy: LocalMode.Policy
      readonly proposed: LocalMode.Policy
      readonly changes: readonly string[]
    }

// A local block Vector cannot decode keeps Vector Local on, with no web, until it is fixed.
const LOCAL_FAIL_CLOSED: ConfigLocalV1.Info = { enabled: true, web: "none" }
const LOCAL_WEB_LABELS: Record<LocalMode.Web, string> = { ask: "Ask", network: "Your network only", none: "None" }
const LocalConfirmed = Schema.Struct({ local: Schema.NullOr(ConfigLocalV1.Info) })
const LOCAL_OFF = "turns Vector Local off"
// What a company lock always keeps (lockedKeys). autoshare is share's old switch, which would otherwise set it.
const LOCKED_ALWAYS = ["local", "share", "autoshare", "autoupdate"]
// The parts of the user's local block that only record what Vector found about the servers on the list.
const LOCAL_RECORDS = ["pins", "checked"]
// The top-level config keys, which are what `locked_keys` may name.
const CONFIG_KEYS = new Set(Object.keys(ConfigV1.Info.fields))
// Keys that set what a locked key sets, so they are locked with it: a mode becomes an agent, and tools become
// permissions.
const LOCKED_WITH: Record<string, readonly string[]> = { agent: ["mode"], permission: ["tools"] }
// Ollama on Windows answers only on 127.0.0.1, which an engine in WSL's default (NAT) networking cannot reach.
const WSL_GUIDANCE =
  "Ollama on Windows listens on 127.0.0.1 only. Use WSL mirrored networking, or run Ollama inside WSL. Setting OLLAMA_HOST=0.0.0.0 exposes it to your whole network."

type LocalBlock = {
  readonly source: string
  readonly block?: ConfigLocalV1.Info
  /** "block": the file's local block does not decode. "file": Vector could not read the file at all. */
  readonly unreadable?: "block" | "file"
}
type Catalog = Parameters<typeof LocalSources.cloudHosts>[0]
/** What Vector Local is resolved from besides the company's policy and the environment. */
type LocalInputs = {
  readonly user: ConfigLocalV1.Info | undefined
  /** VECTOR_CONFIG_CONTENT and the config-path overrides, which may only tighten it. */
  readonly overrides: readonly LocalBlock[]
}
type LocalPending = {
  readonly proposed: LocalMode.Policy
  readonly changes: readonly string[]
  readonly inputs: LocalInputs
}

const localState: {
  policy: LocalMode.Policy
  /** The inputs in effect: what the owner last let apply, with what has tightened it since. Set at the first resolution. */
  confirmed: LocalInputs | undefined
  /**
   * What the owner just confirmed through the Local API while its write is under way. It stands in for `confirmed`
   * until the caller releases it, so a resolution of the files from before the write cannot take the confirmation back.
   */
  confirming: LocalInputs | undefined
  /**
   * The copies of the user's block (localConfirmedFiles), as this process last read or wrote them: a copy that says
   * one of these is this process's to write over, and one that says anything else another Vector wrote since.
   */
  saved: readonly string[]
  pending: LocalPending | undefined
  /** The held change a repository's config load last announced, so each one is announced there once. */
  announced: string | undefined
  /** The network log's options as last handed to Egress, as JSON, which reopens the log only when they change. */
  log: string | undefined
  /** The company's `local.recommend` as its policy sets it, unchecked (LocalRecommend.table checks it). */
  recommend: unknown
  /** Cloud AI hosts from the bundled model catalog, read the first time a user's model server is checked. */
  bundledCloud: readonly string[] | undefined
  /** The model catalog the engine loaded last, whose hosts are read the first time a user's model server is checked. */
  catalog: Catalog | undefined
  readonly scanned: WeakSet<Catalog>
  /** Cloud AI hosts from the model catalogs this process read, which only ever grow. */
  readonly loadedCloud: Set<string>
  watchers: number
  stop: (() => void) | undefined
  readonly listeners: Set<(change: LocalChange) => void>
} = {
  policy: LocalPolicy.PENDING,
  confirmed: undefined,
  confirming: undefined,
  saved: [],
  pending: undefined,
  announced: undefined,
  log: undefined,
  recommend: undefined,
  bundledCloud: undefined,
  catalog: undefined,
  scanned: new WeakSet(),
  loadedCloud: new Set(),
  watchers: 0,
  stop: undefined,
  listeners: new Set(),
}

/** The Vector Local policy in effect for this process. Nothing else may be read for Vector Local's settings. */
export function local() {
  return localState.policy
}

/** The company's own model recommendation table, as its policy sets it; LocalRecommend.table checks it. */
export function localRecommend(): unknown {
  return localState.recommend
}

/**
 * The config keys a company lock keeps (`lock: true` in the managed `local` block): Vector Local's block, public
 * sharing and its old switch, automatic updates, and the top-level keys the company names in `locked_keys`. Their
 * values come from company policy alone: when config loads, every other source's are left out, so a list the company
 * sets replaces the user's rather than adding to it, and a key the company locks without setting keeps its default. A
 * change that sets one fails with ConfigLocked (lockedIn). Empty without a lock.
 */
export function lockedKeys(policy: LocalMode.Policy = local()): string[] {
  if (!policy.lock) return []
  const named = policy.locked_keys.filter((key) => CONFIG_KEYS.has(key))
  return [...new Set([...LOCKED_ALWAYS, ...named, ...named.flatMap((key) => LOCKED_WITH[key] ?? [])])]
}

/**
 * The keys of `patch` that a company lock keeps, as ConfigLocked lists them, or none. A top-level key is named as it
 * is; a part of the user's own local block as `local.<key>`. Under a lock the user's local block may still change
 * where the company's `user_may` leaves it to the user (Web access only to a stricter setting), add sites to deny, and
 * keep the identity pins and check results of the servers on the list. A repository's local block never applies, so
 * under a lock `scope: "repository"` refuses any.
 */
export function lockedIn(patch: Info, scope: "global" | "repository", policy: LocalMode.Policy = local()) {
  const locked = lockedKeys(policy)
  if (locked.length === 0) return []
  const values = patch as Record<string, unknown>
  const top = Object.keys(values).filter((key) => key !== "local" && locked.includes(key) && values[key] !== undefined)
  const block = patch.local
  if (!block) return top
  if (scope === "repository") return [...top, "local"]
  const keys = block as Record<string, unknown>
  return [
    ...top,
    ...Object.keys(keys)
      .filter((key) => keys[key] !== undefined && !userMayWrite(policy, key, block))
      .map((key) => `local.${key}`),
  ]
}

// Whether a lock leaves `key` of the user's local block to the user, as `block` would set it.
function userMayWrite(policy: LocalMode.Policy, key: string, block: ConfigLocalV1.Info) {
  if (LOCAL_RECORDS.includes(key)) return true
  const userMay = policy.user_may as readonly string[]
  if (key === "web") return userMay.includes("web") && LocalPolicy.stricter(policy.web, block.web) === block.web
  // A site the user never wants reached only tightens, so denying one is always the user's.
  if (key === "web_domains") return userMay.includes("web_domains") || !block.web_domains?.allow?.length
  return userMay.includes(key)
}

/** The edit to the user's config that would loosen Vector Local and waits for the owner, if there is one. */
export function localPending() {
  const pending = localState.pending
  if (!pending) return undefined
  return { proposed: pending.proposed, changes: pending.changes }
}

/**
 * Where the user's block the owner last let apply is kept between runs, one file per user config location, so the
 * desktop and the CLI, which read different config folders, never hold back each other's settings.
 */
export function localConfirmedFile() {
  return path.join(Global.Path.state, `local-confirmed-${ConfigUserFiles.key()}.json`)
}

/**
 * Both copies of the user's block the owner last let apply: the one in the state folder and a second one, of the same
 * name, in Vector's data folder. Vector writes both, restores one that is deleted or garbled while it runs, and at
 * start reads the stricter of the two, so a copy deleted or changed on its own never reads as Vector Local off.
 */
export function localConfirmedFiles() {
  const file = localConfirmedFile()
  return [file, path.join(Global.Path.data, path.basename(file))]
}

/**
 * Reads Vector Local's sources again and applies them, except the part of a change that would loosen it: that keeps
 * the stricter setting in effect until `confirmLocal`. The watcher calls this, and so should anything that has just
 * written the user's config.
 */
export function refreshLocal() {
  const next = evaluateLocal()
  // Every request is decided with the policy in effect from here on. While Vector Local is on, the network log is
  // written to <data>/local, kept 30 days unless the company's policy, or else the user's config, says otherwise. A
  // log Vector cannot write keeps Vector Local as it is, logs in memory only and says so in the policy's warnings.
  const log = {
    directory: path.join(Global.Path.data, "local"),
    ...(next.retainDays === undefined ? {} : { retainDays: next.retainDays }),
  }
  const reopen = JSON.stringify(log) !== localState.log
  localState.log = JSON.stringify(log)
  const policy = Egress.configure(next.policy, reopen ? { log } : {})
  const changed = JSON.stringify(policy) !== JSON.stringify(localState.policy)
  const asked = next.pending !== undefined && pendingKey(next.pending) !== pendingKey(localState.pending)
  localState.policy = policy
  localState.pending = next.pending
  localState.confirmed = next.confirmed
  localState.recommend = next.recommend
  // The model catalog loads once, so a catalog file the company's policy names or stops naming applies at the next
  // start.
  ModelCatalog.useManagedCatalog(next.catalog)
  saveLocalConfirmed(next.confirmed.user)
  // Children inherit the floor of the policy in effect, and the agent marker: every untrusted child of this process
  // may be the agent or a program it started.
  ChildEnvironment.inherit({ local: policy, agent: true })
  if (changed) localState.listeners.forEach((listener) => listener({ type: "updated", policy }))
  if (next.pending && asked) {
    const pending = next.pending
    localState.listeners.forEach((listener) =>
      listener({ type: "loosening", policy, proposed: pending.proposed, changes: pending.changes }),
    )
    toastHeldLocal(pending)
  }
  return policy
}

/**
 * Lets the held change apply. Only the owner's own answer may lead here, from the app's confirmation dialog or a
 * prompt in a terminal, never the agent: a process under the agent marker cannot confirm, and `vector local` refuses
 * there too.
 */
export function confirmLocal() {
  const pending = localState.pending
  if (pending && !agentMarked()) localState.confirmed = pending.inputs
  return refreshLocal()
}

/**
 * The user's own local block in effect: what the owner last let apply, with what has tightened it since. A change the
 * Local API or `vector local` makes is judged against it, so an edit config is holding never counts as that change's.
 */
export function localConfirmedBlock() {
  return (localState.confirming ?? localState.confirmed)?.user
}

/**
 * Records `block`, the user's block as the owner just confirmed a change to it, as the one to compare with. The caller
 * writes the change next, and that write's resolution holds whatever else the files hold beyond `block`, as before.
 * Only the owner's answer to a dialog that listed what the change loosens may lead here; under the agent marker it
 * records nothing. The watcher, or a model catalog the provider service loads, can resolve the files while the write
 * is under way, so `block` stays the one to compare with until the caller calls the function this returns, after the
 * write's own resolution.
 */
export function confirmingLocal(block: ConfigLocalV1.Info | undefined) {
  if (agentMarked() || !localState.confirmed) return () => {}
  const confirming = { user: block, overrides: localState.confirmed.overrides }
  localState.confirmed = confirming
  localState.confirming = confirming
  return () => {
    if (localState.confirming === confirming) localState.confirming = undefined
  }
}

/**
 * The user's own local block as their config files hold it now, merged in the order config merges them, read from
 * disk rather than from the cached global config, so a change starts from what the files say. `unreadable` names the
 * files Vector cannot read or whose local block it cannot decode, which a change must not write over.
 */
export function localUserBlock(): { readonly block?: ConfigLocalV1.Info; readonly unreadable: readonly string[] } {
  const blocks = ConfigUserFiles.files()
    .user.map(localFile)
    .filter((item) => item !== undefined)
  const unreadable = blocks.filter((item) => item.unreadable).map((item) => item.source)
  if (unreadable.length > 0) return { unreadable }
  const block = mergeLocalBlocks(blocks)
  return block ? { block, unreadable } : { unreadable }
}

/** Where the network log is written and for how many days, as Egress was last told. */
export function localLog() {
  const log = Option.getOrUndefined(
    Schema.decodeUnknownOption(
      Schema.fromJsonString(Schema.Struct({ directory: Schema.String, retainDays: Schema.optional(Schema.Number) })),
    )(localState.log ?? ""),
  )
  return {
    directory: log?.directory ?? path.join(Global.Path.data, "local"),
    retain_days: log?.retainDays ?? EgressLogStore.RETAIN_DAYS,
  }
}

/**
 * What writing `block` as the user's own local block would loosen, compared with the block in effect
 * (`localConfirmedBlock`), in the words a held change uses, so the Local API and `vector local` ask the owner before
 * they write it rather than leave the change held. Empty when it only tightens; while Vector Local is off, it names
 * only a new identity (or none) for a server on the list, such as Add server re-pinning one that answers differently.
 * Under the agent marker it is judged as if Vector Local were on, whatever it is now: the owner turning it on later
 * would otherwise let through what the agent added while it was off. The same rules hold the change if it is written
 * anyway.
 */
export function localLoosening(block: ConfigLocalV1.Info | undefined) {
  const sources = readLocalSources()
  const confirmed = localState.confirming ?? localState.confirmed ?? { user: undefined, overrides: sources.overrides }
  const proposed = resolveLocal(sources, { user: block, overrides: sources.overrides })
  return heldChanges(sources.managed, resolveLocal(sources, confirmed), proposed, confirmed.user, block, agentMarked())
}

/**
 * How the owner applies a held change from where this Vector runs. The desktop app confirms it itself, from Settings →
 * Vector Local → Review and apply, and keeps its own copy of the block the owner let apply, which `vector local
 * confirm` never writes. A terminal's `vector local confirm` runs in a process of its own, so a Vector that is running
 * applies what it confirmed only when it next starts; the terminal UI confirms in this Vector itself.
 */
export function localHeldAdvice() {
  if (agentMarked())
    return "An agent or Vector's own terminal started this Vector, so it cannot apply a change like this."
  // The desktop app applies a held change itself, from Settings > Vector Local.
  if (Flag.VECTOR_CLIENT === "desktop") return "To apply it, open Settings → Vector Local and choose Review and apply."
  return "To apply it now, confirm it with /local in the terminal UI. vector local confirm in a terminal applies it when this Vector next starts."
}

/**
 * Adds the provider addresses of a model catalog the engine loaded to the cloud AI hosts a user may not list as a
 * model server of their own. That only takes servers off the list, so it applies at once. The provider service calls
 * this each time it reads the catalog. The catalog is read only while the user lists a server of their own, so a
 * provider nobody uses is never expanded.
 */
export function localCatalog(catalog: Catalog) {
  if (localState.catalog === catalog) return
  localState.catalog = catalog
  const listing = [localState.policy, localState.pending?.proposed].some((policy) =>
    policy?.endpoints.some((item) => item.from !== "managed"),
  )
  if (listing) refreshLocal()
}

/**
 * Announces a held change once a repository's config loads. The first resolution runs when this module loads, before
 * anything listens, so a change held at start would otherwise go unannounced.
 */
function announceHeldLocal() {
  const pending = localState.pending
  if (!pending || pendingKey(pending) === localState.announced) return
  localState.announced = pendingKey(pending)
  toastHeldLocal(pending)
}

// A global config file's prompt-bearing keys wait for the owner when they changed since the owner last approved them
// (PromptTrust); the rest of the file, its providers and sign-ins included, still loads.
// A prompt kept in a file its keys name with `{file:...}` counts as theirs: that file changed is held as well.
function withheld(file: string, info: Info): Info {
  if (PromptTrust.allowed(file) && PromptSource.references(file).every(PromptTrust.allowed)) return info
  return PromptTrust.strip(info)
}

// The held prompt files each process has announced, so a reload does not say it again.
const announcedPrompts = new Set<string>()

/**
 * Says once that prompt files outside the repository wait for the owner. A terminal gets one line on stderr; the
 * terminal UI, whose server runs in a worker beside the screen, shows it as a toast instead; the desktop app shows its
 * own banner from GET /config/prompt-trust.
 */
const announceHeldPrompts = Effect.fnUntraced(function* (held: readonly string[]) {
  if (held.length === 0) return
  yield* Effect.logWarning("holding prompt files that changed since the owner approved them", { count: held.length })
  if (Flag.VECTOR_CLIENT === "desktop" || announcedPrompts.has(held.join("\0"))) return
  announcedPrompts.add(held.join("\0"))
  if (isMainThread) {
    process.stderr.write(`${PromptTrust.notice(held.length)}\n`)
    return
  }
  GlobalBus.emit("event", {
    directory: "global",
    payload: {
      type: TuiEvent.ToastShow.type,
      properties: {
        title: "Prompt files held",
        message: `${PromptTrust.notice(held.length)}.`,
        variant: "warning",
        duration: 15_000,
      },
    },
  })
})

function toastHeldLocal(pending: LocalPending) {
  GlobalBus.emit("event", {
    directory: "global",
    payload: {
      type: TuiEvent.ToastShow.type,
      properties: {
        title: "Vector Local change held",
        message: `A change to your config would loosen Vector Local: it ${pending.changes.join(", ")}. Vector applies the parts that make it stricter and holds the rest. ${localHeldAdvice()}`,
        variant: "warning",
        duration: 15_000,
      },
    },
  })
}

function pendingKey(pending: LocalPending | undefined) {
  return pending && JSON.stringify([pending.changes, pending.proposed])
}

// Every untrusted child of a process that runs agents carries the marker, whatever its value.
function agentMarked() {
  return process.env[ChildEnvironment.AGENT_MARKER] !== undefined
}

export function subscribeLocal(listener: (change: LocalChange) => void) {
  localState.listeners.add(listener)
  return () => {
    localState.listeners.delete(listener)
  }
}

/**
 * Watches the files Vector Local reads, so an edit applies (or is held) while Vector runs. The macOS profile and the
 * Windows policy key apply at the next start. Each caller stops its own watch; the last one closes the watchers.
 */
export function watchLocal() {
  localState.watchers += 1
  if (localState.watchers === 1) localState.stop = startLocalWatchers()
  const stopped = { done: false }
  return () => {
    if (stopped.done) return
    stopped.done = true
    localState.watchers -= 1
    if (localState.watchers > 0) return
    localState.stop?.()
    localState.stop = undefined
  }
}

function evaluateLocal() {
  const sources = readLocalSources()
  const start = localState.confirmed === undefined
  const confirmed = localState.confirming ?? localState.confirmed ?? startConfirmed(sources)
  // A user block Vector cannot decode applies its fail-closed policy at once, and while a user file cannot be read at
  // all the block in effect stays. Neither counts as let apply, so fixing it needs no confirmation.
  const current = {
    user: sources.failed || sources.readable ? sources.user : confirmed.user,
    overrides: sources.overrides,
  }
  const proposed = resolveLocal(sources, current)
  const kept = resolveLocal(sources, confirmed)
  // Turning Vector Local on lets at once only what stays on this computer and the user's network. The services the
  // user's block allows, the model servers it lists on the internet and the sites it lets web pages reach wait for the
  // owner: anything could have added them while Vector Local was off, when only identity pins were held. A pin other
  // than the one the owner let apply waits too.
  const baseline =
    !kept.enabled && proposed.enabled ? { ...confirmed, user: turnedOn(current.user, confirmed.user) } : confirmed
  const changes = sources.failed
    ? []
    : heldChanges(sources.managed, resolveLocal(sources, baseline), proposed, baseline.user, current.user)
  const held = changes.length > 0
  // A held change still applies what it tightens, such as a model server it removes or a stricter Web access: on if
  // either turns Local on, the stricter Web access, only what both list, every site either denies and the longer log.
  // That is what the next start compares with.
  const effect = held
    ? {
        user: stricterLocal(baseline.user, current.user),
        overrides: [
          ...new Map(
            [...baseline.overrides, ...current.overrides].map((item) => [JSON.stringify(item), item]),
          ).values(),
        ],
      }
    : current
  const policy = held ? withWarnings(resolveLocal(sources, effect), proposed.warnings) : proposed
  // A source Vector could not read at all might say anything, so where Vector Local was on it stays on with no web.
  const on = [policy, kept, ...(start ? [] : [localState.policy])].some((item) => item.enabled)
  return {
    policy:
      sources.unread.length > 0 && on
        ? {
            ...policy,
            enabled: true,
            web: "none" as const,
            warnings: [
              ...policy.warnings,
              `Vector Local stays on with Web access None until Vector can read ${sources.unread.join(", ")}.`,
            ],
          }
        : policy,
    confirmed: sources.failed ? confirmed : effect,
    pending: held ? { proposed, changes, inputs: current } : undefined,
    retainDays: retention(sources.managed, (sources.failed ? confirmed : effect).user),
    // Only the company's policy sets it (LocalPolicy strips it from the user's block); it changes no decision.
    recommend: sources.managed?.recommend,
    catalog: sources.catalog,
  }
}

// What the last process let apply, read once, at start: the saved copies of the user's block, the stricter of the two
// where they differ, so one deleted, garbled or changed on its own never loosens Vector Local. Only where Vector can
// read neither, as at a first start, does the user's block as it is now count. The overrides are read at start too.
// Under the agent marker the copies are neither trusted nor read and the user's block counts for nothing, so the
// user's config (wherever XDG_CONFIG_HOME points) can only tighten what this process inherited.
function startConfirmed(sources: ReturnType<typeof readLocalSources>) {
  if (agentMarked()) return { user: undefined, overrides: sources.overrides }
  const texts = localConfirmedFiles()
    .map(readLocalText)
    .filter((text) => typeof text === "string")
  const saved = [...new Set(texts)].flatMap((text) => Option.toArray(decodeLocalConfirmed(text)))
  localState.saved = texts
  if (saved.length === 0) return { user: sources.readable ? sources.user : undefined, overrides: sources.overrides }
  return {
    user: saved.map((item) => item.local ?? undefined).reduce((before, after) => stricterLocal(before, after)),
    overrides: sources.overrides,
  }
}

function decodeLocalConfirmed(text: string) {
  return Schema.decodeUnknownOption(Schema.fromJsonString(LocalConfirmed))(text)
}

/**
 * What a change loosens: in the policy in effect, and in the user's own block as if it alone turned Vector Local on,
 * so a change the environment or the company's policy hides today is held too. While Local is off only a new identity
 * (or none) for a server on the list is held, unless `always` asks what it would loosen if Vector Local were on: the
 * pin is how Vector tells that server from another one in its place, and turning Vector Local on applies the pins the
 * config has at once, so a pin changed while it was off would otherwise go unasked.
 */
function heldChanges(
  managed: ConfigLocalV1.Info | undefined,
  kept: LocalMode.Policy,
  proposed: LocalMode.Policy,
  before: ConfigLocalV1.Info | undefined,
  after: ConfigLocalV1.Info | undefined,
  always = false,
) {
  // A cloud AI service the user listed never applies, so listing one loosens nothing.
  const own = (block: ConfigLocalV1.Info | undefined) =>
    LocalPolicy.resolve({
      global: { ...block, enabled: true },
      ...(block?.endpoints?.length ? { cloudHosts: localCloudHosts() } : {}),
    })
  if (!kept.enabled && !always) return identities(own(before), own(after))
  const changes = [
    ...new Set([
      ...loosening(kept, proposed),
      ...(before?.enabled === true && after?.enabled !== true ? [LOCAL_OFF] : []),
      ...loosening(own(before), own(after)),
      // A shorter network log loosens it too: the log in effect, and the user's own where the company's sets it.
      ...(proposed.enabled ? shorterLog(retention(managed, before), retention(managed, after)) : []),
      ...shorterLog(before?.log?.retain_days, after?.log?.retain_days),
    ]),
  ]
  return changes.includes(LOCAL_OFF) ? [LOCAL_OFF] : changes
}

/**
 * Gives a copy of a workspace the approved files that git left out of it, such as Vector's own .vector/.gitignore keeps
 * out: without them it holds other settings than the approved ones. Only what git ignores in both places is written, so
 * none of it shows as a change of the agent. Answers with the files it wrote.
 */
async function copyIgnored(
  parent: WorkspaceTrust.Snapshot,
  child: WorkspaceTrust.Snapshot,
  ignoredByGit: (directory: string, files: readonly string[]) => Promise<ReadonlySet<string>>,
) {
  const missing = WorkspaceTrust.missingFrom(parent, child).filter(
    (item) => !lstatSync(path.join(child.workspace, item.file), { throwIfNoEntry: false }),
  )
  const files = missing.map((item) => item.file)
  if (files.length === 0 || (await ignoredByGit(parent.workspace, files)).size < files.length) return []
  const rules = Array.from(
    new Set(
      files.flatMap((file) => {
        const parts = file.split(path.sep)
        const index = parts.indexOf(".vector")
        return index < 0 ? [] : [path.join(...parts.slice(0, index + 1), ".gitignore")]
      }),
    ),
  )
  const ignoredRules = await ignoredByGit(parent.workspace, rules)
  const written: string[] = []
  const write = async (file: string, content: Buffer, mode: number) => {
    const target = path.join(child.workspace, file)
    if (!FSUtil.writableInside(child.workspace, target)) return
    await fsNode.mkdir(path.dirname(target), { recursive: true })
    const made = await fsNode.writeFile(target, content, { flag: "wx", mode }).then(
      () => true,
      () => false,
    )
    if (made) written.push(target)
  }
  for (const file of rules) {
    const source = path.join(parent.workspace, file)
    if (ignoredRules.has(file) && FSUtil.writableInside(parent.workspace, source))
      await write(file, await fsNode.readFile(source), 0o644)
  }
  // By the copy's own rules now, which can be older than the repository's.
  const ignored = await ignoredByGit(child.workspace, files)
  if (ignored.size === files.length)
    for (const item of missing)
      await write(
        item.file,
        item.content,
        LOCAL_CONFIG_FILES.some((name) => name === path.basename(item.file)) ? 0o600 : item.mode & 0o777,
      )
  return written
}

const TaskSource = Schema.fromJsonString(Schema.Struct({ parentDirectory: Schema.String }))

/**
 * The workspace an isolated task checkout copied its approval from, by the task's own record (task/isolation.ts), or
 * undefined for any other folder: an older Vector kept a copied approval without saying whose it was.
 */
async function taskSource(checkout: string) {
  const [project, task, ...rest] = path
    .relative(WorkTree.real(path.join(Global.Path.data, "task-worktree")), checkout)
    .split(path.sep)
  if (!project || project === ".." || !task || rest.length > 0) return undefined
  const record = Schema.decodeUnknownOption(TaskSource)(
    await fsNode
      .readFile(path.join(Global.Path.data, "task-isolation", project, task, "record.json"), "utf8")
      .catch(() => undefined),
  )
  if (Option.isNone(record)) return undefined
  const parent = WorkTree.real(record.value.parentDirectory)
  return WorkTree.root(parent) ?? parent
}

function shorterLog(before: number | undefined, after: number | undefined) {
  const from = before ?? EgressLogStore.RETAIN_DAYS
  const to = after ?? EgressLogStore.RETAIN_DAYS
  return to < from ? [`keeps the network log ${dayCount(to)} instead of ${dayCount(from)}`] : []
}

/**
 * The user's block as turning Vector Local on applies it at once: without the services it allows, the model servers it
 * lists on the internet and the sites it lets web pages reach, which wait for the owner (evaluateLocal), and with the
 * identity pins the owner let apply (`confirmed`'s), so a different one waits too.
 */
function turnedOn(
  block: ConfigLocalV1.Info | undefined,
  confirmed: ConfigLocalV1.Info | undefined,
): ConfigLocalV1.Info | undefined {
  if (!block) return block
  return {
    ...block,
    endpoints: (block.endpoints ?? []).filter(
      (item) => URL.canParse(item) && LocalPolicy.hostClass(new URL(item).hostname) !== "internet",
    ),
    allow: [],
    web_domains: { ...block.web_domains, allow: [] },
    ...(block.pins || confirmed?.pins ? { pins: { ...block.pins, ...confirmed?.pins } } : {}),
  }
}

/**
 * The stricter of the block the owner last let apply and the user's new one, setting by setting: Vector Local on if
 * either turns it on, the stricter Web access, only the model servers, services and sites both list, every site either
 * denies, the identity pins the owner let apply, and the longer log. The other parts Vector Local does not weigh
 * (checked results, certificates) come from the new block, as they would from an edit that changed only them.
 */
function stricterLocal(before: ConfigLocalV1.Info | undefined, after: ConfigLocalV1.Info | undefined) {
  const endpoints = new Set((before?.endpoints ?? []).map((item) => LocalPolicy.origin(item) ?? item))
  const allows = new Set((before?.allow ?? []).map(allowedKey))
  const sites = new Set(before?.web_domains?.allow ?? [])
  const web = before?.web || after?.web ? LocalPolicy.stricter(before?.web ?? "ask", after?.web) : undefined
  const log = before?.log?.retain_days !== undefined || after?.log?.retain_days !== undefined
  return {
    ...after,
    enabled: before?.enabled === true || after?.enabled === true,
    ...(web ? { web } : {}),
    endpoints: (after?.endpoints ?? []).filter((item) => endpoints.has(LocalPolicy.origin(item) ?? item)),
    allow: (after?.allow ?? []).filter((item) => allows.has(allowedKey(item))),
    web_domains: {
      allow: (after?.web_domains?.allow ?? []).filter((pattern) => sites.has(pattern)),
      deny: [...new Set([...(before?.web_domains?.deny ?? []), ...(after?.web_domains?.deny ?? [])])],
    },
    // A server keeps the identity it was let apply with: a new pin, or none, waits for the owner like a new server.
    ...(before?.pins || after?.pins ? { pins: { ...after?.pins, ...before?.pins } } : {}),
    ...(log
      ? {
          log: {
            retain_days: Math.max(
              before?.log?.retain_days ?? EgressLogStore.RETAIN_DAYS,
              after?.log?.retain_days ?? EgressLogStore.RETAIN_DAYS,
            ),
          },
        }
      : {}),
  } satisfies ConfigLocalV1.Info
}

// How many days the network log is kept: the company's setting, else the user's, which a company lock leaves out.
function retention(managed: ConfigLocalV1.Info | undefined, user: ConfigLocalV1.Info | undefined) {
  return managed?.log?.retain_days ?? (managed?.lock === true ? undefined : user?.log?.retain_days)
}

function dayCount(days: number) {
  return days === 1 ? "1 day" : `${days} days`
}

function withWarnings(policy: LocalMode.Policy, warnings: readonly string[]): LocalMode.Policy {
  return { ...policy, warnings: [...new Set([...policy.warnings, ...warnings])] }
}

// An allow entry as loosening compares it: the source and the hosts it covers.
function allowedKey(item: LocalMode.Allowed) {
  return JSON.stringify([item.source, [...(item.hosts ?? [])].sort()])
}

// An identity pin as loosening compares it, whatever order its fields were written in.
function pinKey(pin: LocalMode.Pin) {
  return JSON.stringify([pin.kind, pin.version ?? null, pin.models ?? null, pin.spki ?? null])
}

function readLocalSources() {
  const managed = ConfigManaged.read()
  const files = ConfigUserFiles.files()
  const managedBlocks = [
    ...managed.files.map(localFile),
    ...managed.policies.map((policy) => localBlock(policy.text, policy.source)),
  ].filter((item) => item !== undefined)
  const userBlocks = files.user.map(localFile).filter((item) => item !== undefined)
  const overrides = [
    Flag.VECTOR_CONFIG_CONTENT ? localBlock(Flag.VECTOR_CONFIG_CONTENT, "VECTOR_CONFIG_CONTENT") : undefined,
    ...files.overrides.map(localFile),
  ].filter((item) => item !== undefined)
  const undecodable = (blocks: readonly LocalBlock[]) => blocks.some((item) => item.unreadable === "block")
  const unreadFile = (blocks: readonly LocalBlock[]) => blocks.filter((item) => item.unreadable === "file")
  // Company policy Vector cannot read, or cannot check who may change, might say anything, as one it cannot decode
  // might: either keeps Vector Local on with Web access None, for every user, until it is fixed.
  const managedUnread = [
    ...managed.ignored.filter((item) => item.kind === "unreadable").map((item) => item.source),
    ...unreadFile(managedBlocks).map((item) => item.source),
  ]
  // The company's blocks merge as config merges files: a later source's list replaces an earlier one's.
  const company =
    undecodable(managedBlocks) || managedUnread.length > 0 ? LOCAL_FAIL_CLOSED : mergeLocalBlocks(managedBlocks)
  // A recommendation table Vector cannot use falls back to the bundled one, never silently.
  const recommend = LocalRecommend.problem(company?.recommend)
  // The model catalog file the company's policy names, which the last policy to name one decides. A relative path is
  // read from the folder of the file that names it (the managed folder for the macOS profile and the Windows policy
  // key), as local.ca.files is.
  const named = company === LOCAL_FAIL_CLOSED ? undefined : managedBlocks.findLast((item) => item.block?.catalog_path)
  const catalog =
    named?.block?.catalog_path === undefined
      ? undefined
      : path.resolve(
          managed.files.includes(named.source) ? path.dirname(named.source) : ConfigManaged.directories()[0]!,
          named.block.catalog_path,
        )
  return {
    managed: company,
    catalog,
    user: undecodable(userBlocks) ? LOCAL_FAIL_CLOSED : mergeLocalBlocks(userBlocks),
    failed: undecodable(userBlocks),
    // While a user file cannot be read, the block in effect stays the one to compare with.
    readable: !userBlocks.some((item) => item.unreadable),
    unread: unreadFile([...userBlocks, ...overrides]).map((item) => item.source),
    overrides: overrides.filter((item) => item.unreadable !== "file"),
    warnings: [
      ...managed.ignored.map((item) =>
        item.kind === "untrusted" ? `${ConfigManaged.UNTRUSTED} ${item.reason}` : item.reason,
      ),
      ...files.ignored.map(
        (file) =>
          `Ignored ${file}: it is inside the repository Vector started in, and only your user config and your company's policy set Vector Local.`,
      ),
      ...[...managedBlocks, ...userBlocks]
        .filter((item) => item.unreadable === "block")
        .map(
          (item) =>
            `Vector could not read the local block in ${item.source}, so Vector Local stays on with Web access None until it is fixed.`,
        ),
      ...unreadFile([...managedBlocks, ...userBlocks, ...overrides]).map(
        (item) => `Vector could not read ${item.source}.`,
      ),
      ...(managedUnread.length > 0
        ? [
            `Vector Local stays on with Web access None until Vector can read ${managedUnread.join(", ")}, which may hold your company's policy.`,
          ]
        : []),
      ...(company?.lock === true
        ? (company.locked_keys ?? [])
            .filter((key) => !CONFIG_KEYS.has(key))
            .map(
              (key) =>
                `Ignored ${key} in your company's locked_keys: Vector locks top-level config keys only, such as model or provider.`,
            )
        : []),
      ...(recommend
        ? [
            `Ignored local.recommend in your company's policy: ${recommend}. Vector suggests models from its own examples.`,
          ]
        : []),
      // A file that is missing, cannot be read or is not a catalog Vector can decode, as the catalog's first load
      // would find it.
      ...(catalog && !ModelCatalog.readable(catalog)
        ? [
            `Vector could not read the model catalog your company's policy names at ${catalog}, so it uses the catalog this build carries.`,
          ]
        : []),
    ],
  }
}

// A file's text, undefined when it does not exist, or null when the file system refuses to read it (no permission, a
// folder in its place).
function readLocalText(file: string) {
  if (!existsSync(file)) return undefined
  try {
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}

function localFile(file: string): LocalBlock | undefined {
  const text = readLocalText(file)
  if (text === null) return { source: file, unreadable: "file" }
  return localBlock(text, file)
}

// The local block of one config text, without {env:} or {file:} substitution. A legacy TOML config predates it.
function localBlock(text: string | undefined, source: string): LocalBlock | undefined {
  if (!text || !/^\s*[{/]/.test(text)) return undefined
  const value: unknown = parse(text, [], { allowTrailingComma: true })
  if (!isRecord(value) || value.local === undefined) return undefined
  return Option.match(Schema.decodeUnknownOption(ConfigLocalV1.Info)(value.local), {
    onNone: () => ({ source, unreadable: "block" as const }),
    onSome: (block) => ({ source, block }),
  })
}

function mergeLocalBlocks(blocks: readonly LocalBlock[]) {
  return blocks.reduce<ConfigLocalV1.Info | undefined>(
    (merged, item) => (item.block ? (mergeDeep(merged ?? {}, item.block) as ConfigLocalV1.Info) : merged),
    undefined,
  )
}

function resolveLocal(sources: ReturnType<typeof readLocalSources>, inputs: LocalInputs) {
  // A user may not list a cloud AI service as their own model server. The catalogs' hosts are read only when there is
  // a server of the user's to check.
  const listing = Boolean(inputs.user?.endpoints?.length || process.env.VECTOR_LOCAL_POLICY?.trim())
  const resolved = inputs.overrides.reduce(
    tightenLocal,
    LocalPolicy.resolve({
      managed: sources.managed,
      global: inputs.user,
      env: process.env,
      ...(listing ? { cloudHosts: localCloudHosts() } : {}),
    }),
  )
  // Only the desktop sets VECTOR_LOCAL_POLICY, for an engine it starts in WSL, and the desktop never runs under the
  // agent marker. Under it anything could have set it, so it may still turn Local on and tighten Web access but adds
  // no model server.
  const forged = agentMarked() ? resolved.endpoints.filter((item) => item.from === "environment") : []
  const endpoints = resolved.endpoints.filter((item) => !forged.includes(item))
  // The desktop says how WSL networks an engine it starts there. In NAT mode this computer's loopback inside WSL is not
  // Windows', so a server Windows runs on 127.0.0.1 is out of reach.
  const wsl =
    process.env.VECTOR_LOCAL_WSL_NETWORK === "nat" &&
    resolved.enabled &&
    endpoints.some((item) => {
      const origin = LocalPolicy.origin(item.origin)
      return origin !== undefined && LocalPolicy.loopback(new URL(origin).hostname)
    })
  return {
    ...resolved,
    endpoints,
    warnings: [
      ...new Set([
        ...sources.warnings,
        ...resolved.warnings,
        ...(forged.length > 0
          ? [
              "Ignored the model servers in VECTOR_LOCAL_POLICY: an agent or Vector's own terminal started this Vector, so it cannot add one.",
            ]
          : []),
        ...(wsl ? [WSL_GUIDANCE] : []),
      ]),
    ],
  }
}

/**
 * The cloud AI hosts a user may not list as a model server: the registry's, the bundled catalog's and those of every
 * catalog this process read.
 */
export function localCloudHosts() {
  localState.bundledCloud ??= LocalSources.cloudHosts(ModelCatalog.bundled() ?? {})
  const loaded = localState.catalog
  if (loaded && !localState.scanned.has(loaded)) {
    localState.scanned.add(loaded)
    LocalSources.cloudHosts(loaded).forEach((host) => localState.loadedCloud.add(host))
  }
  return [...new Set([...localState.bundledCloud, ...localState.loadedCloud])]
}

// VECTOR_CONFIG_CONTENT and the config-path overrides may turn Vector Local on, pick a stricter Web access and add
// sites to deny. Everything else they say about it would loosen it, so it is left out with a warning.
function tightenLocal(policy: LocalMode.Policy, override: LocalBlock): LocalMode.Policy {
  if (!override.block)
    return {
      ...policy,
      enabled: true,
      web: "none",
      warnings: [
        ...policy.warnings,
        `Vector could not read the local block in ${override.source}, so Vector Local stays on with Web access None.`,
      ],
    }
  const block = override.block
  const web = LocalPolicy.stricter(policy.web, block.web)
  const ignored = [
    block.enabled === false && policy.enabled ? "enabled" : undefined,
    block.web !== undefined && web !== block.web ? "web" : undefined,
    block.endpoints?.length ? "endpoints" : undefined,
    block.allow?.length ? "allow" : undefined,
    block.web_domains?.allow?.length ? "web_domains.allow" : undefined,
    ...LocalPolicy.MANAGED_ONLY.filter((key) => block[key] !== undefined),
  ].filter((key) => key !== undefined)
  return {
    ...policy,
    enabled: policy.enabled || block.enabled === true,
    web,
    web_domains: {
      allow: policy.web_domains.allow,
      deny: [...policy.web_domains.deny, ...(block.web_domains?.deny ?? [])],
    },
    warnings: [
      ...policy.warnings,
      ...(ignored.length > 0
        ? [
            `Ignored ${ignored.join(", ")} in the local block of ${override.source}: it can only make Vector Local stricter.`,
          ]
        : []),
    ],
  }
}

/**
 * What `after` would loosen compared with `before`, in words for the owner: turning Vector Local off, a looser Web
 * access, a new model server, a new identity (or none) for a server on the list, a newly allowed service or site, or a
 * site no longer denied. Empty when it only tightens.
 */
export function loosening(before: LocalMode.Policy, after: LocalMode.Policy) {
  if (!before.enabled) return []
  if (!after.enabled) return [LOCAL_OFF]
  const endpoints = new Set(before.endpoints.map(endpointKey))
  const allows = new Set(before.allow.map(allowedKey))
  return [
    ...(LocalPolicy.stricter(after.web, before.web) !== after.web
      ? [`sets Web access to ${LOCAL_WEB_LABELS[after.web]}`]
      : []),
    ...after.endpoints
      .filter((item) => !endpoints.has(endpointKey(item)))
      .map((item) => `adds the model server ${item.origin}`),
    ...identities(before, after),
    // The hosts are part of the line, so widening an entry's hosts reads differently from the entry the owner saw.
    ...after.allow
      .filter((item) => !allows.has(allowedKey(item)))
      .map((item) => `allows ${item.source} for ${item.hosts?.length ? item.hosts.join(", ") : "any host"}`),
    ...after.web_domains.allow
      .filter((pattern) => !before.web_domains.allow.includes(pattern))
      .map((pattern) => `lets web pages reach ${pattern}`),
    ...before.web_domains.deny
      .filter((pattern) => !after.web_domains.deny.includes(pattern))
      .map((pattern) => `stops blocking ${pattern}`),
  ]
}

/**
 * A new identity, or none, for each server on both lists. A pin is how Vector tells the server on the list from
 * another one in its place, so replacing or removing the pin of a server that stays listed lets a different server
 * receive the prompts.
 */
function identities(before: LocalMode.Policy, after: LocalMode.Policy) {
  const endpoints = new Set(before.endpoints.map(endpointKey))
  return after.endpoints
    .filter((item) => endpoints.has(endpointKey(item)))
    .flatMap((item) => {
      const origin = LocalPolicy.origin(item.origin) ?? item.origin
      const was = before.pins?.[origin]
      const now = after.pins?.[origin]
      if (!was || (now && pinKey(now) === pinKey(was))) return []
      return [now ? `accepts a new identity for ${origin}` : `stops checking the identity of ${origin}`]
    })
}

function endpointKey(item: LocalMode.Endpoint) {
  return `${item.from} ${LocalPolicy.origin(item.origin) ?? item.origin}`
}

function saveLocalConfirmed(block: ConfigLocalV1.Info | undefined) {
  const text = JSON.stringify({ local: block ?? null }, null, 2)
  // A process under the agent marker never writes the copies a later start trusts: it never read them, and the user's
  // config it read may be the agent's.
  if (agentMarked()) return
  const files = localConfirmedFiles()
  const current = files.map(readLocalText)
  // Another Vector of the user's wrote a copy since this one last read or wrote them, such as `vector local confirm`
  // in a terminal: what it recorded stands, and is what the next start compares with. A copy that already says what
  // this one would write (a thread of this process that resolved Vector Local too) is this one's as well.
  if (
    current.some(
      (value) =>
        typeof value === "string" &&
        value !== text &&
        !localState.saved.includes(value) &&
        Option.isSome(decodeLocalConfirmed(value)),
    )
  )
    return
  // Every other copy that does not say `text` is written: one this process wrote before, and one deleted or garbled
  // since, which is restored. Best effort: a copy that cannot be written only means the next start reads the other.
  const written = files.map((file, index) => current[index] === text || writeLocalConfirmed(file, text))
  // What the copies now say that this process wrote: `text` where it was written, and where it was not, what that copy
  // said before if that was this process's too. So a copy written while the other failed never reads as another
  // Vector's at the next change, which would leave both as they are from then on.
  localState.saved = current.flatMap((value, index) =>
    written[index] ? [text] : typeof value === "string" && localState.saved.includes(value) ? [value] : [],
  )
}

function writeLocalConfirmed(file: string, text: string) {
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(temporary, text, { mode: 0o600 })
    renameSync(temporary, file)
    return true
  } catch {
    // A copy that cannot be replaced (a folder in its place) leaves no temporary file behind at each change.
    rmSync(temporary, { force: true })
    return false
  }
}

function startLocalWatchers() {
  const timer: { current?: ReturnType<typeof setTimeout> } = {}
  const schedule = () => {
    clearTimeout(timer.current)
    // Zero data retention is read from the same user config files.
    timer.current = setTimeout(() => {
      ZdrState.refresh()
      refreshLocal()
    }, 50)
    timer.current.unref?.()
  }
  const files = ConfigUserFiles.files()
  const user = [...files.user, ...files.shared]
  // The copies of the confirmed block too, and zero data retention's, so one deleted or garbled while Vector runs is
  // written again at once.
  const copies = [...localConfirmedFiles(), ...ZdrState.confirmedFiles()]
  const targets = [
    ...new Set([
      ...user.map((file) => path.dirname(file)),
      ...ConfigManaged.directories(),
      ...copies.map((file) => path.dirname(file)),
    ]),
  ]
  const names = new Set([
    ...user.map((file) => path.basename(file)),
    "vector.json",
    "vector.jsonc",
    ...copies.map((file) => path.basename(file)),
  ])
  const watchers = targets.flatMap((directory) => {
    if (!existsSync(directory)) return []
    // A folder that cannot be watched (removed, or out of watches) still applies at the next start.
    try {
      const watcher = watch(directory, { persistent: false }, (_event, name) => {
        if (!name || names.has(name)) schedule()
      })
      watcher.on("error", () => watcher.close())
      return [watcher]
    } catch {
      return []
    }
  })
  return () => {
    clearTimeout(timer.current)
    watchers.forEach((watcher) => watcher.close())
  }
}

refreshLocal()

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const authSvc = yield* Auth.Service
    const teams = yield* Teams.Service
    const env = yield* Env.Service
    const dependencies = yield* ConfigDependencies.Service
    const flags = yield* RuntimeFlags.Service
    // An organization's config is the remote-config source's, so Vector Local decides each read of it.
    const http = EgressHttpClient.make(yield* HttpClient.HttpClient)
    const flock = yield* EffectFlock.Service
    const git = yield* Git.Service
    // Edits to the files Vector Local reads apply, or are held, while this layer is up.
    yield* Effect.acquireRelease(Effect.sync(watchLocal), (stop) => Effect.sync(stop))

    // `root` is where the import may write: the folder itself for the user's own, the workspace for a project's.
    const importSettings = (directory: string, local = false, root = directory) =>
      ConfigImport.run(directory, local, root).pipe(
        Effect.provideService(FSUtil.Service, fs),
        Effect.provideService(EffectFlock.Service, flock),
        Effect.orDie,
      )

    const readConfigFile = (filepath: string) => fs.readFileStringSafe(filepath).pipe(Effect.orDie)

    // Folders that open together ask an organization's server once. The answer is not kept for one that opens later: it
    // goes by what holds then. Every chat and agent waits here, so a server that hangs is given up on.
    const remoteAnswers = yield* RcMap.make({
      lookup: (request: { readonly url: string; readonly headers: Record<string, string> }) =>
        withTransientReadRetry(http)
          .execute(
            HttpClientRequest.get(request.url).pipe(
              HttpClientRequest.acceptJson,
              HttpClientRequest.setHeaders(request.headers),
            ),
          )
          .pipe(
            EgressHttpClient.labelled("remote-config"),
            Effect.flatMap((response) =>
              response.text.pipe(
                Effect.map((body) => ({
                  status: response.status,
                  contentType: response.headers["content-type"] ?? "",
                  body,
                })),
              ),
            ),
            Effect.catch((error) =>
              error.reason._tag === "TransportError" && error.reason.cause instanceof EgressGuard.EgressBlocked
                ? Effect.succeed(undefined)
                : Effect.die(remoteError(request.url, "did not answer", error)),
            ),
            Effect.timeoutOrElse({
              duration: "10 seconds",
              orElse: () => Effect.die(remoteError(request.url, "did not answer")),
            }),
          ),
    })

    const fetchRemoteJson = Effect.fnUntraced(function* <S extends Schema.Top>(
      url: string,
      headers: Record<string, string> | undefined,
      schema: S,
      loginOrigin: string,
    ) {
      // Vector Local keeps an organization's config out until its host is listed or the source is allowed. It is
      // decided here, before the retries below, so a refusal is logged once and not tried again.
      const policy = Egress.policy()
      const verdict = policy.enabled
        ? LocalPolicy.decide(policy, { purpose: "config-remote", url, source: "remote-config" })
        : undefined
      if (verdict && verdict.decision !== "allow") {
        Egress.record({ source: "remote-config", url }, verdict)
        yield* Effect.logWarning(
          `Vector Local blocked the organization config at ${url}. List its host or allow remote config to load it.`,
        )
        return
      }
      const response = yield* RcMap.get(remoteAnswers, { url, headers: headers ?? {} }).pipe(Effect.scoped)
      // A hop Vector Local refused as it was sent, such as a redirect to a host it does not allow.
      if (!response) {
        yield* Effect.logWarning(`Vector Local blocked a request for the organization config at ${url}.`)
        return
      }
      if (response.status === 404 && url.endsWith("/.well-known/vector")) {
        yield* Effect.logWarning(
          `Organization config at ${url} is not available for Vector (HTTP 404). Ask your administrator to serve /.well-known/vector, or run vector providers logout ${loginOrigin}. Skipping this organization config.`,
        )
        return
      }
      if (response.status < 200 || response.status >= 300)
        return yield* Effect.die(remoteError(url, `answered with an error (HTTP ${response.status})`))
      // An auth proxy can answer with an HTML login page at HTTP 200 (passes filterStatusOk); treat it as a re-auth error, not a decode failure.
      if (response.contentType.toLowerCase().includes("html") || /^\s*<!doctype|^\s*<html/i.test(response.body)) {
        return yield* Effect.die(new RemoteAuthError({ url: loginOrigin, remote: url }))
      }
      return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(response.body).pipe(
        Effect.catch((error) => Effect.die(remoteError(url, "sent something other than settings", error))),
      )
    })

    const loadConfig = Effect.fnUntraced(function* (
      text: string,
      options: { path: string } | { dir: string; source: string },
      env?: Record<string, string>,
      preserveSource = false,
      opaqueCredentials = false,
    ) {
      const source = "path" in options ? options.path : options.source
      const parseSource =
        "path" in options ? ({ type: "path", path: options.path } as const) : ({ type: "virtual", ...options } as const)
      // An untrusted project's {env:...} and {file:...} stay as written: reading them is the project's choice, not the
      // user's, and a device or FIFO path could hang the load.
      const parsed = opaqueCredentials
        ? ConfigParse.jsonc(text, source)
        : ConfigParse.jsonc(
            yield* Effect.promise(() => ConfigVariable.substitute({ ...parseSource, text, env })),
            source,
          )
      const data = ConfigParse.schema(ConfigV1.Info, normalizeLoadedConfig(parsed), source)
      if (!("path" in options)) return data

      yield* Effect.promise(() => resolveLoadedPlugins(data, options.path))
      const updated = ConfigSchema.rewrite(text)
      // Only the user's own files are rewritten here, and never through a link: a linked settings file belongs to
      // whatever it points at.
      if (updated !== text && !preserveSource && FSUtil.writableInside(path.dirname(options.path), options.path)) {
        data.$schema = "https://vectordev.ai/config.json"
        yield* fs.writeFileString(options.path, updated).pipe(Effect.catch(() => Effect.void))
      }
      return data
    })

    const loadFile = Effect.fnUntraced(function* (
      filepath: string,
      env?: Record<string, string>,
      preserveSource = false,
      opaqueCredentials = false,
    ) {
      yield* Effect.logInfo("loading", { path: filepath })
      const text = yield* readConfigFile(filepath)
      if (!text) return {} as Info
      const normalized = /^\s*[{/]/.test(text) ? text : JSON.stringify(ConfigMigration.parseConfig(text, filepath))
      return yield* loadConfig(normalized, { path: filepath }, env, preserveSource, opaqueCredentials)
    })

    const loadGlobal = Effect.fnUntraced(function* (env?: Record<string, string>) {
      yield* importSettings(Global.Path.config)
      let result: Info = {}
      // Seed the default global config with the schema for editor completion, but avoid writing when the user
      // explicitly routes config through env-provided paths or content.
      if (!Flag.VECTOR_AGENT_CONFIG && !Flag.VECTOR_AGENT_CONFIG_DIR && !Flag.VECTOR_CONFIG_CONTENT) {
        const file = globalConfigFile()
        if (!existsSync(file) && FSUtil.writableInside(Global.Path.config, file)) {
          yield* fs
            .writeWithDirs(file, JSON.stringify({ $schema: "https://vectordev.ai/config.json" }, null, 2))
            .pipe(Effect.catch(() => Effect.void))
        }
      }

      for (const [name, preserve] of [
        ["config.json", true],
        ["vector.json", false],
        ["vector.jsonc", false],
      ] as const) {
        const file = path.join(Global.Path.config, name)
        result = mergeConfig(result, withheld(file, yield* loadFile(file, env, preserve)))
      }

      // The user's own files as written, local block included: an update replaces a list, so adding a model server to
      // the user's list starts from this one, and the servers they listed have no per-token price. What Vector Local
      // is in effect comes only from Config.local(), and merge() keeps the block out of the merged config.
      return result
    })

    const [cachedGlobal, invalidateGlobal] = yield* Effect.cachedInvalidateWithTTL(
      loadGlobal().pipe(
        Effect.tapError((error) =>
          Effect.logError("failed to load global config, using defaults", { error: String(error) }),
        ),
        Effect.orElseSucceed((): Info => ({})),
      ),
      Duration.infinity,
    )

    const getGlobal = Effect.fn("Config.getGlobal")(function* () {
      // Mask cache publication too: protecting only the loader lets its pending interruption become the cached exit.
      return yield* Effect.uninterruptible(cachedGlobal)
    })

    // loadGlobal's files as they are now, with nothing written (no settings import, seeded file or schema rewrite) and
    // nothing cached: an invalid file fails this read alone, and getGlobal keeps its last good copy.
    const readGlobal = Effect.fn("Config.readGlobal")(function* () {
      const files = ["config.json", "vector.json", "vector.jsonc"].map((name) => path.join(Global.Path.config, name))
      const read = yield* Effect.forEach(files, (file) =>
        loadFile(file, undefined, true).pipe(Effect.map((info) => withheld(file, info))),
      )
      return read.reduce(mergeConfig, {})
    })

    // A repository's budget.run stopped applying when spend limits became one overall set, and its subagent spend
    // limits (budget.subagents usd, steps, warnAt, unpricedSteps) never apply. Say so once per repository
    // file and key, so a cap someone relied on does not disappear silently, without repeating it on every load. Parallel
    // agents and copies of a repository load it from new folders, so a file is remembered by the repository it belongs
    // to (its remote or first commit, which worktrees and copies share) and its path inside it rather than by where it
    // sits on disk, with each key it was named for. A folder without Git has no such identity; its copies share the
    // file's content instead. Only the most recent entries are remembered, so the list cannot grow without bound.
    const noticeIgnoredRunBudgets = Effect.fn("Config.noticeIgnoredRunBudgets")(function* (
      workspace: string,
      repository: string,
      ignored: { source: string; keys: string[] }[],
    ) {
      yield* Effect.logWarning("ignoring spend limits in repository config; spend limits cover every repository", {
        ignored,
      })
      const file = path.join(Global.Path.state, "ignored-repository-budgets.json")
      const noticed = yield* fs.readJson(file).pipe(
        Effect.map((value) =>
          Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [],
        ),
        Effect.orElseSucceed((): string[] => []),
      )
      const entries = yield* Effect.forEach(ignored, ({ source, keys: dropped }) =>
        Effect.gen(function* () {
          const relative = path.relative(workspace, source) || source
          if (repository !== "global") {
            const id = `${repository}:${relative}`
            // An entry without a key is from 1.99.111, which named budget.run alone.
            const settings = dropped.filter(
              (setting) => !noticed.includes(`${id}#${setting}`) && !(setting === "budget.run" && noticed.includes(id)),
            )
            return { relative, settings, keys: settings.map((setting) => `${id}#${setting}`) }
          }
          const content = (yield* fs.readFileStringSafe(source).pipe(Effect.orElseSucceed(() => undefined))) ?? ""
          const key = `content:${createHash("sha256").update(`${relative}\n${content}`).digest("hex").slice(0, 32)}`
          return { relative, settings: noticed.includes(key) ? [] : dropped, keys: [key] }
        }),
      )
      const fresh = entries.filter((entry) => entry.settings.length > 0)
      if (!fresh.length) return
      const keys = fresh.flatMap((entry) => entry.keys)
      yield* fs
        .writeWithDirs(
          file,
          JSON.stringify([...noticed.filter((key) => !keys.includes(key)), ...keys].slice(-IGNORED_BUDGETS_KEPT)),
        )
        .pipe(Effect.ignore)
      const files = fresh.map((entry) => entry.relative).join(" and ")
      const settings = [...new Set(fresh.flatMap((entry) => entry.settings))]
      const named = settings.join(" and ")
      GlobalBus.emit("event", {
        directory: "global",
        payload: {
          type: TuiEvent.ToastShow.type,
          properties: {
            title: "Repository spend cap ignored",
            message: `This repository's ${files} ${fresh.length === 1 ? "sets" : "set"} ${named}, which ${settings.length === 1 ? "does" : "do"} not apply from a repository: spend limits now cover all your repositories together. ${
              Flag.VECTOR_CLIENT === "desktop"
                ? "Set your limits in Settings, under Spend limits."
                : `Set ${named} in ${path.join(Global.Path.config, "vector.json")} instead${settings.includes("budget.run") ? ", or pass --max-cost to vector run" : ""}.`
            }`,
            variant: "warning",
            duration: 15_000,
          },
        },
      })
    })

    const ensureGitignore = Effect.fn("Config.ensureGitignore")(function* (dir: string, root: string) {
      const gitignore = path.join(dir, ".gitignore")
      const hasIgnore = yield* fs.existsSafe(gitignore)
      // A dangling link reads as missing, and writing it would create the file it points at.
      if (!hasIgnore && FSUtil.writableInside(root, gitignore)) {
        yield* fs
          .writeFileString(
            gitignore,
            ["node_modules", "package.json", "package-lock.json", "bun.lock", ".gitignore", ...LOCAL_CONFIG_FILES].join(
              "\n",
            ),
          )
          .pipe(
            Effect.catchIf(
              (e) => e.reason._tag === "PermissionDenied",
              () => Effect.void,
            ),
          )
      }
    })

    // Without a project this is settled()'s read, which starts nothing and tells nobody anything.
    const loadInstanceState = Effect.fn("Config.loadInstanceState")(
      function* (current: Place, project?: InstanceContext["project"]) {
        const resolved = yield* flags.experimentalConnect
          ? Effect.tryPromise({
              try: () => ConfigPaths.canonicalScope(current),
              catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
            }).pipe(
              Effect.map(Option.some),
              Effect.catch((cause) =>
                Effect.logWarning("configuration scope could not be canonicalized", { cause }).pipe(
                  Effect.as(Option.none()),
                ),
              ),
            )
          : Effect.succeed(Option.some(current))
        const ctx = Option.getOrElse(resolved, () => current)
        const auth = yield* authSvc.all().pipe(Effect.orDie)
        const managed = ConfigManaged.read()
        const projectFiles = Flag.VECTOR_DISABLE_PROJECT_CONFIG
          ? []
          : yield* ConfigPaths.files("vector", ctx.directory, ctx.worktree).pipe(Effect.orDie)
        const projectTuiFiles = Flag.VECTOR_DISABLE_PROJECT_CONFIG
          ? []
          : yield* ConfigPaths.files("tui", ctx.directory, ctx.worktree).pipe(Effect.orDie)
        // A file or directory an env var names is project config when it is inside the project under any spelling.
        const agentConfig = yield* ConfigPaths.environmentPath(Flag.VECTOR_AGENT_CONFIG, ctx)
        const agentConfigDir = yield* ConfigPaths.environmentPath(Flag.VECTOR_AGENT_CONFIG_DIR, ctx)
        // Not loaded here, but captured as the TUI captures it, so both reach the same trust decision.
        const tuiConfig = yield* ConfigPaths.environmentPath(Flag.VECTOR_TUI_CONFIG, ctx)
        const allDirectories = Array.from(
          new Set(
            (yield* ConfigPaths.directories(ctx.directory, ctx.worktree)).map(
              (directory) => ConfigPaths.projectPath(directory, ctx) ?? directory,
            ),
          ),
        )
        // Above a non-git workspace the upward walk also finds .vector folders in its parents, such as the top of an
        // extracted archive or a shared /tmp. The vector.json files beside them already load as the project's, and so
        // do these: their settings stay narrowed and their plugins, commands and agents wait for trust, as the TUI and
        // core already treat them. The user's own folders are never among them.
        const parentDirectories =
          ctx.worktree === "/"
            ? allDirectories.filter(
                (directory) =>
                  path.basename(directory) === ".vector" &&
                  !ConfigPaths.userOwned(directory) &&
                  FSUtil.contains(path.dirname(directory), ctx.directory) &&
                  !FSUtil.contains(ctx.directory, directory),
              )
            : []
        const projectContains = (file: string) =>
          ConfigPaths.projectContains(file, ctx) ||
          parentDirectories.some((directory) => FSUtil.contains(directory, file))
        const projectDirectories = allDirectories.filter(projectContains)
        const localAgentConfig = agentConfig?.project ? [agentConfig.path] : []
        const trustWorkspace = ctx.worktree === "/" ? ctx.directory : ctx.worktree
        // Where a config folder may be written, never through a link: a project folder only where it really is inside
        // the workspace, a folder above a non-git workspace only inside the folder that holds it, and the user's own
        // folder only inside itself.
        const writeRoot = (dir: string) =>
          parentDirectories.includes(dir) ? path.dirname(dir) : projectContains(dir) ? trustWorkspace : dir
        const prepareProjectFile = Effect.fnUntraced(function* (filepath: string) {
          // An agent's copy has the approval of its repository only while their settings are the same, and what is
          // written there counts as a change of the agent.
          if (AGENT_COPY.test(trustWorkspace)) return
          // This runs before any trust decision, and writing follows links: a project's vector.json linked, or
          // hard-linked, to ../../.codex/config.toml would turn that file into JSON. Only a plain file really inside
          // the workspace is rewritten.
          if (!FSUtil.writableInside(trustWorkspace, filepath)) return
          const text = yield* readConfigFile(filepath)
          if (!text) return
          const normalized = /^\s*[{/]/.test(text) ? text : JSON.stringify(ConfigMigration.parseConfig(text, filepath))
          const updated = ConfigSchema.rewrite(normalized)
          if (updated === normalized) return
          yield* fs.writeFileString(filepath, updated).pipe(Effect.catch(() => Effect.void))
        })
        const trustInputs = [
          ...projectFiles,
          ...projectTuiFiles,
          ...projectDirectories,
          ...localAgentConfig,
          ...(tuiConfig?.project ? [tuiConfig.path] : []),
        ]
        const captureTrustSnapshot = async () => {
          if (Option.isNone(resolved))
            return WorkspaceTrust.unavailableSnapshot(
              trustWorkspace,
              new Error("The configuration scope is unavailable."),
            )
          try {
            const captured = await WorkspaceTrust.snapshot(trustWorkspace, trustInputs)
            const latest = flags.experimentalConnect ? await ConfigPaths.canonicalScope(current) : current
            if (latest.directory !== ctx.directory || latest.worktree !== ctx.worktree)
              throw new Error("The configuration scope changed while its trusted inputs were captured.")
            return captured
          } catch (cause) {
            return WorkspaceTrust.unavailableSnapshot(trustWorkspace, cause)
          }
        }
        const existingTrustSnapshot = yield* Effect.promise(captureTrustSnapshot)
        const snapshotFailure = WorkspaceTrust.unavailableReason(existingTrustSnapshot)
        if (snapshotFailure) {
          yield* Effect.logWarning("disabling project config because workspace trust capture failed", {
            workspace: trustWorkspace,
            reason: snapshotFailure,
          })
        }
        const existingStoredTrust = yield* Effect.promise(() =>
          WorkspaceTrust.status(Global.Path.state, existingTrustSnapshot),
        )
        if (project && !snapshotFailure && !existingStoredTrust.trusted) {
          yield* Effect.forEach(
            new Set([
              ...projectFiles,
              ...localAgentConfig,
              ...projectDirectories.flatMap((directory) =>
                ["vector.json", "vector.jsonc", ...LOCAL_CONFIG_FILES].map((file) => path.join(directory, file)),
              ),
            ]),
            prepareProjectFile,
            { discard: true },
          )
        }
        const trustSnapshot =
          existingStoredTrust.trusted || snapshotFailure
            ? existingTrustSnapshot
            : yield* Effect.promise(captureTrustSnapshot)
        const storedTrust = yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, trustSnapshot))
        const approval = yield* Effect.promise(() => WorkspaceTrust.approvalID(Global.Path.state, trustSnapshot))
        const approved = storedTrust.trusted
        const trusted = !Flag.VECTOR_PURE && approved
        if (!trusted && !Flag.VECTOR_PURE && WorkspaceTrust.hasInputs(trustSnapshot)) {
          yield* Effect.logWarning("ignoring project config until the workspace is trusted", {
            workspace: trustWorkspace,
          })
        }
        const trustedSnapshot = trusted
          ? yield* Effect.promise(() => WorkspaceTrust.materialize(Global.Path.state, trustSnapshot))
          : undefined
        const workspace = ctx.worktree === "/" ? ctx.directory : ctx.worktree

        const loadProjectFile = Effect.fnUntraced(function* (
          filepath: string,
          env?: Record<string, string>,
          opaqueCredentials = false,
        ) {
          yield* Effect.logInfo("loading captured project config", { path: filepath })
          const text = WorkspaceTrust.readFileString(trustSnapshot, filepath)
          if (!text) return {} as Info
          const source = trustedSnapshot ? WorkspaceTrust.materializedPath(trustedSnapshot, filepath) : filepath
          const normalized = /^\s*[{/]/.test(text) ? text : JSON.stringify(ConfigMigration.parseConfig(text, filepath))
          const loaded = yield* loadConfig(normalized, { path: source }, env, true, opaqueCredentials)
          if (!trustedSnapshot) return loaded
          const bound = bindTrustedProjectExecutables(loaded, trustedSnapshot, workspace, filepath)
          // Trust drops what it cannot bind to approved bytes; say which, so a missing integration is explicable.
          const dropped = (["formatter", "lsp", "mcp"] as const).flatMap((key) => {
            const before = loaded[key]
            const after = bound[key]
            if (!isRecord(before) || !isRecord(after)) return []
            return Object.keys(before)
              .filter((name) => !(name in after))
              .map((name) => `${key}.${name}`)
          })
          if (dropped.length)
            yield* Effect.logWarning("trust left out project commands it cannot bind to approved bytes", {
              path: filepath,
              dropped,
            })
          return bound
        })

        let result: Info = {}
        const authEnv: Record<string, string> = {}

        const pluginScopeForSource = Effect.fnUntraced(function* (source: string) {
          if (source.startsWith("http://") || source.startsWith("https://")) return "global"
          if (source === "VECTOR_CONFIG_CONTENT") return "local"
          if (projectContains(source)) return "local"
          return "global"
        })

        const mergePluginOrigins = Effect.fnUntraced(function* (
          source: string,
          // mergePluginOrigins receives raw Specs from one config source, before provenance for this merge step
          // is attached.
          list: ConfigPluginV1.Spec[] | undefined,
          // Scope can be inferred from the source path, but some callers already know whether the config should
          // behave as global or local and can pass that explicitly.
          kind?: ConfigPlugin.Scope,
        ) {
          if (!list?.length) return
          const hit = kind ?? (yield* pluginScopeForSource(source))
          // Merge newly seen plugin origins with previously collected ones, then dedupe by plugin identity while
          // keeping the winning source/scope metadata for downstream installs, writes, and diagnostics.
          const plugins = ConfigPlugin.deduplicatePluginOrigins([
            ...(result.plugin_origins ?? []),
            ...list.map((spec) => ({ spec, source, scope: hit })),
          ])
          result.plugin = plugins.map((item) => item.spec)
          result.plugin_origins = plugins
        })

        // The user's own sources merged alone, and whether a trusted project granted any permission over them.
        let userPermissions: Info = {}
        // The rules in the person's own files alone, without an organization's or the company's.
        let personRules: Info = {}
        // The company's rules alone.
        let companyRules: Info = {}
        // The repository's rules alone, and those of the person's files that are read after its first one.
        let repositoryRules: Info = {}
        const repositoryFiles: Info[] = []
        let laterRules: Info = {}
        // The user's own and the company's research block merged alone: a repository's avoid list joins the merged
        // config, never this one.
        let userResearch: Pick<Info, "research"> = {}
        let projectGrants = false
        // The servers the repository's own files name, whoever else names them.
        const repositoryMcp = new Set<string>()
        // Commands whose template last came from the repository; one from the user's own config takes the name back.
        const repositoryCommands = new Set<string>()
        const claimCommands = (commands: Info["command"], repository: boolean) =>
          Object.entries(commands ?? {})
            .filter(([, command]) => command.template !== undefined)
            .forEach(([name]) => (repository ? repositoryCommands.add(name) : repositoryCommands.delete(name)))
        // Repository files whose budget.run or subagent spend limits were dropped, for the notice once loading ends.
        const ignoredRunBudgets: { source: string; keys: string[] }[] = []

        // Only Config.local() says what Vector Local is: it was resolved at start from the user's own config files and
        // the company's policy (refreshLocal), so no source's local block reaches the merged config. A repository's is
        // never read, and the policy this instance reports says so; VECTOR_CONFIG_CONTENT's and the config-path
        // overrides' only tightened it.
        const localConfig = ConfigUserFiles.files()
        const localSources = new Set([Global.Path.config, ...managed.files, ...localConfig.user])
        const userSources = new Set([Global.Path.config, ...localConfig.user])
        // Keys only those files set, even under a company lock: Vector everywhere's block is the user's own consent to
        // take jobs started from elsewhere, and zero data retention's is the user's own as well (ZdrState reads it from
        // those files directly). merge() and the company policy loop below leave out every other copy.
        const userOnly = ["everywhere", "zdr"] as const
        const startOverrides = new Set(["VECTOR_CONFIG_CONTENT", ...localConfig.overrides])
        const localDirectory = localConfig.desktop ?? Global.Path.config
        let repositoryLocal = false
        // Under a company lock only company policy sets the keys it keeps: every other source's values for them are
        // left out here, so the company's lists replace the user's and the repository's instead of adding to them.
        const locked = lockedKeys().filter((key) => key !== "local")
        const companyFiles = new Set(managed.files)
        const sources: Source[] = []
        const addRules = (config: Info, owner: Source["owner"], later = true) => {
          if (owner === "company") {
            companyRules = companyRulesOf(companyRules, config)
            return
          }
          if (owner === "repository") {
            repositoryRules = mergeSource(repositoryRules, rulesOf(config), owner, {})
            if (config.permission || config.agent || config.mode) repositoryFiles.push(rulesOf(config))
            return
          }
          if (later && Object.keys(repositoryRules).length > 0)
            laterRules = mergeSource(laterRules, rulesOf(config), "repository", {})
          userPermissions = mergeSource(userPermissions, rulesOf(config), owner, userPermissions)
          if (owner === "user") personRules = mergeSource(personRules, rulesOf(config), owner, personRules)
        }

        const merge = (source: string, input: Info, kind?: ConfigPlugin.Scope) => {
          const scope = kind ?? (projectContains(source) ? "local" : "global")
          const projectSource = scope === "local" && source !== "VECTOR_CONFIG_CONTENT"
          const owner = companyFiles.has(source)
            ? "company"
            : /^https?:/.test(source)
              ? "organization"
              : projectSource
                ? "repository"
                : "user"
          const values = input as Record<string, unknown>
          const kept = companyFiles.has(source) ? [] : locked.filter((key) => values[key] !== undefined)
          const dropped = [
            ...(input.local === undefined ? [] : ["local"]),
            // Computer policy is company-owned even without a local.lock or locked_keys entry.
            ...(input.computer === undefined || companyFiles.has(source) ? [] : ["computer"]),
            ...(userSources.has(source) ? [] : userOnly.filter((key) => input[key] !== undefined)),
            ...kept,
          ]
          const next = dropped.length === 0 ? input : (omit(input, dropped as (keyof Info)[]) as Info)
          const spendKeys = projectSource ? ignoredSpendKeys(next) : []
          if (spendKeys.length) ignoredRunBudgets.push({ source, keys: spendKeys })
          const safe = projectSource ? projectExecutableConfig(next, trusted, result) : next
          if (projectSource) Object.keys(safe.mcp ?? {}).forEach((name) => repositoryMcp.add(name))
          if (projectSource) projectGrants ||= grantsPermission(safe)
          result =
            owner === "company"
              ? mergeConfigConcatArrays(result, withoutRules(safe))
              : mergeSource(result, safe, owner, userPermissions)
          // Until it is trusted a repository makes no agent and changes none, but what it refuses one holds.
          addRules(projectSource && !trusted ? { ...safe, ...agentRefusals(next) } : safe, owner)
          sources.push({ source, owner, info: safe })
          if (!projectSource && safe.research) userResearch = mergeConfig(userResearch, { research: safe.research })
          claimCommands(safe.command, projectSource)
          if (projectSource && input.local !== undefined) repositoryLocal = true
          const ignored =
            input.local === undefined || localSources.has(source)
              ? Effect.void
              : projectSource
                ? Effect.logWarning(LocalPolicy.REPOSITORY_IGNORED, { source })
                : startOverrides.has(source)
                  ? Effect.logDebug("this config's local block only tightened Vector Local at start", { source })
                  : Effect.logWarning(
                      `Ignored the local block in ${source}: Vector Local is read only from your user config in ${localDirectory} and from your company's policy.`,
                    )
          const lockedOut =
            kept.length === 0
              ? Effect.void
              : Effect.logWarning(`Your company's policy sets ${kept.join(", ")}, so ${source} does not.`)
          return ignored.pipe(Effect.andThen(lockedOut), Effect.andThen(mergePluginOrigins(source, safe.plugin, scope)))
        }

        for (const [key, value] of Object.entries(auth)) {
          if (value.type === "wellknown") {
            const url = key.replace(/\/+$/, "")
            authEnv[value.key] = value.token
            const wellknownURL = `${url}/.well-known/vector`
            yield* Effect.logDebug("fetching remote config", { url: wellknownURL })
            const wellknown = yield* fetchRemoteJson(wellknownURL, undefined, ConfigV1.WellKnown, url)
            if (!wellknown) continue
            const remote = yield* Effect.promise(() =>
              substituteWellKnownRemoteConfig({
                value: wellknown.remote_config,
                dir: url,
                source: wellknownURL,
                env: authEnv,
              }),
            )
            const fetchedConfig = remote
              ? yield* Effect.gen(function* () {
                  yield* Effect.logDebug("fetching remote config", { url: remote.url })
                  const data = yield* fetchRemoteJson(remote.url, remote.headers, Schema.Json, url)
                  // Vector Local blocked it, as the warning said: the organization's config is skipped whole.
                  if (data === undefined) return undefined
                  if (isRecord(data) && isRecord(data.config)) return data.config
                  if (isRecord(data)) return data
                  return yield* Effect.die(remoteError(remote.url, "sent something other than settings"))
                })
              : {}
            if (!fetchedConfig) continue
            const remoteConfig = mergeConfig(isRecord(wellknown.config) ? wellknown.config : {}, fetchedConfig)
            if (!remoteConfig.$schema) remoteConfig.$schema = "https://vectordev.ai/config.json"
            const source = wellknownURL
            const next = yield* loadConfig(
              JSON.stringify(remoteConfig),
              {
                dir: path.dirname(source),
                source,
              },
              authEnv,
            )
            yield* merge(source, next, "global")
            yield* Effect.logDebug("loaded remote config from well-known", { url })
          }
        }

        const team = yield* teams.current().pipe(Effect.orDie)
        if (team.active) {
          const source = `https://vectordev.ai/api/org/config?org=${team.active.id}`
          const next = yield* loadConfig(
            JSON.stringify(team.active.config),
            { dir: "https://vectordev.ai", source },
            authEnv,
          )
          yield* merge(source, next, "global")
        }

        const global = Object.keys(authEnv).length || !project ? yield* loadGlobal(authEnv) : yield* getGlobal()
        yield* merge(Global.Path.config, global, "global")

        if (agentConfig) {
          const next = agentConfig.project
            ? yield* loadProjectFile(agentConfig.path, authEnv, !trusted)
            : withheld(agentConfig.path, yield* loadFile(agentConfig.path, authEnv, true))
          yield* merge(agentConfig.path, next, agentConfig.project ? "local" : "global")
          yield* Effect.logDebug("loaded custom config", { path: agentConfig.path })
        }

        if (!Flag.VECTOR_DISABLE_PROJECT_CONFIG) {
          for (const file of projectFiles) {
            yield* merge(file, yield* loadProjectFile(file, authEnv, !trusted), "local")
          }
        }

        result.agent = result.agent || {}
        result.mode = result.mode || {}
        result.plugin = result.plugin || []

        const directories = allDirectories
          .filter((directory) => !projectContains(directory) || trusted)
          .map((directory) =>
            projectContains(directory) && trustedSnapshot
              ? WorkspaceTrust.materializedPath(trustedSnapshot, directory)
              : directory,
          )

        if (agentConfigDir) {
          yield* Effect.logDebug("loading config from VECTOR_AGENT_CONFIG_DIR", { path: agentConfigDir.path })
        }

        const deps: Fiber.Fiber<void>[] = []

        for (const dir of allDirectories) {
          const local = projectContains(dir)
          const runtimeDir = local && trustedSnapshot ? WorkspaceTrust.materializedPath(trustedSnapshot, dir) : dir
          if (dir.endsWith(".vector") || dir === agentConfigDir?.path) {
            if (dir === agentConfigDir?.path) yield* importSettings(dir, false, writeRoot(dir))
            if (!local || trusted) yield* importSettings(dir, true, writeRoot(dir))
            // Local files merge after the shared ones so machine-local settings win.
            for (const file of ["vector.json", "vector.jsonc", ...LOCAL_CONFIG_FILES]) {
              const source = path.join(dir, file)
              yield* Effect.logDebug(`loading config from ${source}`)
              const next = local
                ? yield* loadProjectFile(source, authEnv, !trusted)
                : withheld(source, yield* loadFile(source, authEnv))
              yield* merge(source, next)
              result.agent ??= {}
              result.mode ??= {}
              result.plugin ??= []
            }
          }

          if (local && !trusted) continue

          // The desktop also owns .vector directories containing repository state and rules.
          const runtimeFiles =
            dir === Global.Path.config ||
            dir === agentConfigDir?.path ||
            (yield* fs.isFile(path.join(runtimeDir, "package.json"))) ||
            (yield* Effect.forEach(["plugin", "plugins", "tool", "tools"], (name) =>
              fs.isDir(path.join(runtimeDir, name)),
            )).some(Boolean)
          if (runtimeFiles && project) yield* ensureGitignore(dir, writeRoot(dir)).pipe(Effect.orDie)

          // A folder's commands, agents and plugins are its config too, so a company lock on them leaves them out.
          if (!locked.includes("command")) {
            const commands = yield* Effect.promise(() => ConfigCommand.load(runtimeDir, PromptTrust.allowed))
            result.command = mergeDeep(result.command ?? {}, commands)
            claimCommands(commands, local)
          }
          const agents = mergeDeep(
            locked.includes("agent")
              ? {}
              : yield* Effect.promise(() => ConfigAgent.load(runtimeDir, PromptTrust.allowed)),
            locked.includes("mode")
              ? {}
              : yield* Effect.promise(() => ConfigAgent.loadMode(runtimeDir, PromptTrust.allowed)),
          )
          result = mergeSource(result, { agent: agents }, local ? "repository" : "user", userPermissions)
          if (local) projectGrants ||= grantsPermission({ agent: agents })
          // The person's own folder is read here, but its files come before the repository's.
          addRules({ agent: agents }, local ? "repository" : "user", dir !== Global.Path.config)
          // Auto-discovered plugins under `.vector/plugin(s)` are already local files, so ConfigPlugin.load
          // returns normalized Specs and we only need to attach origin metadata here.
          if (!locked.includes("plugin"))
            yield* mergePluginOrigins(
              dir,
              yield* Effect.promise(() => ConfigPlugin.load(runtimeDir, PromptTrust.allowed)),
            )
        }

        const store = integrationStore(workspace)
        const integrations = Flag.VECTOR_DISABLE_PROJECT_CONFIG ? {} : yield* loadFile(store, authEnv)
        yield* merge(store, integrations, "global")
        // Saving a repository's server again in the app does not make its program the user's.
        const ownMcp = mergeDeep(
          global.mcp ?? {},
          pickBy(integrations.mcp ?? {}, (entry, name) => !("type" in entry) || !repositoryMcp.has(name)),
        )

        if (Flag.VECTOR_CONFIG_CONTENT) {
          const source = "VECTOR_CONFIG_CONTENT"
          const next = yield* loadConfig(
            Flag.VECTOR_CONFIG_CONTENT,
            {
              dir: ctx.directory,
              source,
            },
            undefined,
            false,
            false,
          )
          yield* merge(source, next, "local")
          yield* Effect.logDebug("loaded custom config from VECTOR_CONFIG_CONTENT")
        }

        // Company policy counts only where a standard user could not have written it (ConfigManaged.read).
        if (managed.ignored.length > 0)
          yield* Effect.logWarning(
            "left out company policy that a standard user could change or Vector could not read",
            {
              ignored: managed.ignored,
            },
          )
        for (const source of managed.files) {
          yield* merge(source, yield* loadFile(source), "global")
        }

        // The macOS MDM profile and the Windows policy key override everything
        for (const policy of managed.policies) {
          const next = yield* loadConfig(policy.text, {
            dir: path.dirname(policy.source),
            source: policy.source,
          })
          if (next.research) userResearch = mergeConfig(userResearch, { research: next.research })
          result = mergeConfigConcatArrays(result, withoutRules(omit(next, ["local", ...userOnly])))
          addRules(next, "company")
          sources.push({ source: policy.source, owner: "company", info: next })
          claimCommands(next.command, false)
        }

        result = nestedRules(result, repositoryFiles, userPermissions)
        repositoryRules = nestedRules(repositoryRules, repositoryFiles, {})

        // What the settings come to without the repository's and the company's.
        const outsideAgents = mapValues(
          agentsWithModes(userPermissions, personRules, userPermissions),
          (agent) => agent?.permission ?? {},
        )
        // An untrusted repository only refuses, and its words stay behind.
        const placed = (rules: ConfigPermissionV1.Info, outside: ConfigPermissionV1.Info) =>
          trusted ? widerFirst(inOrder(rules, outside), outside) : inOrder(rules, outside)
        result.agent = mapValues(agentsWithModes(result, personRules, userPermissions), (agent, name) =>
          agent?.permission
            ? { ...agent, permission: holdMode(placed(agent.permission, outsideAgents[name] ?? {}), result, name) }
            : agent,
        ) as Info["agent"]

        if (Flag.VECTOR_PERMISSION && !locked.includes("permission")) {
          try {
            // The person's own, as a file of theirs is.
            const permission: ConfigPermissionV1.Info | null = JSON.parse(Flag.VECTOR_PERMISSION)
            if (!isRecord(permission))
              yield* Effect.logWarning('VECTOR_PERMISSION is no set of rules, such as {"*":"deny"}, skipping')
            if (isRecord(permission)) {
              result = mergeSource(result, { permission }, "user", userPermissions)
              addRules({ permission }, "user")
            }
          } catch (err) {
            yield* Effect.logWarning("VECTOR_PERMISSION contains invalid JSON, skipping", { err })
          }
        }

        const outsidePermission = permissionWithTools(userPermissions, personRules, userPermissions)
        if (result.tools || result.permission)
          result.permission = placed(permissionWithTools(result, personRules, userPermissions), outsidePermission)

        // The company's rules go over all others once those stand, for every agent and for one.
        const alone = rulesAlone(companyRules, {})
        const company = { ...alone, agent: pickBy(alone.agent, (rules) => Object.keys(rules).length > 0) }
        if (companyRules.tools) result.tools = { ...result.tools, ...companyRules.tools }
        if (Object.keys(company.permission).length > 0)
          result.permission = ConfigCompanyRules.over(result.permission ?? {}, company.permission)
        // What a trusted repository allows one agent leaves the company's questions for every agent.
        const theirs = trusted && projectGrants ? rulesAlone(repositoryRules, {}).agent : {}
        result.agent = {
          ...result.agent,
          ...mapValues(
            pickBy(theirs, (rules) => Object.keys(rules).length > 0),
            (rules, name) => ({
              ...result.agent?.[name],
              permission: ConfigCompanyRules.asked(
                result.agent?.[name]?.permission ?? {},
                rules,
                company.permission,
                outsideAgents[name] ?? {},
              ),
            }),
          ),
        }
        result.agent = {
          ...result.agent,
          ...mapValues(company.agent, (rules, name) => ({
            ...result.agent?.[name],
            permission: ConfigCompanyRules.over(result.agent?.[name]?.permission ?? {}, rules),
          })),
        }

        // What holds again behind all of these (permissionCeiling): over what a trusted repository allows, the person's
        // rules from their first refusal on. And over any later rule what the repository and the person refuse.
        const ceiling = () => {
          const grants = trusted && projectGrants
          const single = Object.keys(company.agent).length > 0
          if (!grants && !single && Object.keys(repositoryRules).length === 0) return
          const permission = result.permission ?? {}
          const every = grants
            ? ConfigCompanyRules.ceiling(fromRefusal(outsidePermission), company.permission, outsidePermission)
            : {}
          const first = Object.keys(every).length === 0
          const again = (own: ConfigPermissionV1.Info, name: string) =>
            ConfigCompanyRules.ceiling(
              holdMode(first ? fromRefusal(own) : own, userPermissions, name, first),
              company.agent[name] ?? {},
              own,
              every,
            )
          const person = rulesAlone(userPermissions, personRules)
          const repository = rulesAlone(repositoryRules, {})
          const later = rulesAlone(laterRules, {})
          const owners = (name?: string) => {
            const of = (owner: typeof person) => [
              owner.permission,
              ...(name === undefined ? [] : [owner.agent[name] ?? {}]),
            ]
            // The person's rules from their first refusal on have what they refuse. Else only a company's for one agent
            // could lift it.
            return [...(grants || !single ? [] : [{ rules: of(person) }]), { rules: of(repository), later: of(later) }]
          }
          return {
            permission: ConfigCompanyRules.held([permission, every], owners()),
            agent: pickBy(
              mapValues({ ...repository.agent, ...result.agent }, (_, name) => {
                // One without rules of its own is held by those for every agent.
                const own = result.agent?.[name]?.permission ?? {}
                const named = { ...own, ...repository.agent[name] }
                if (Object.keys(named).length === 0) return {}
                const back = grants ? again(outsideAgents[name] ?? {}, name) : {}
                return ConfigCompanyRules.held([permission, own, every, back], owners(name), named)
              }),
              (rules) => Object.keys(rules).length > 0,
            ),
          }
        }

        if (!result.username) {
          try {
            result.username = os.userInfo().username || "user"
          } catch (err) {
            yield* Effect.logWarning("failed to read system username, using fallback", { err })
            result.username = "user"
          }
        }

        // Preferences do not grant publication consent. The sharing service only
        // auto-publishes after explicit, account-bound consent in the trusted store.
        result.share ??= result.autoshare ? "auto" : "manual"

        if (Flag.VECTOR_DISABLE_AUTOCOMPACT) {
          result.compaction = { ...result.compaction, auto: false }
        }
        if (Flag.VECTOR_DISABLE_PRUNE) {
          result.compaction = { ...result.compaction, prune: false }
        }

        if (project && !InstallationLocal && result.plugin?.length) {
          deps.push(yield* dependencies.prepare().pipe(Effect.forkDetach))
        }

        if (project && ignoredRunBudgets.length)
          yield* noticeIgnoredRunBudgets(workspace, project.id, ignoredRunBudgets)
        if (project) announceHeldLocal()

        const settings = WorkspaceTrust.hasInputs(trustSnapshot)
        const desktop = Flag.VECTOR_CLIENT === "desktop"
        // Without this the repository's agents, commands and default model, or the user's language servers,
        // formatters and MCP servers, would vanish or change with no explanation. The desktop app asks once about a
        // repository's own settings and remembers "Not now", so repeating it on every load would undo that answer;
        // it never asks about a repository without settings, where only the user's tools are held back.
        if (project && !trusted && !Flag.VECTOR_PURE && (settings ? !desktop : startsInWorkspace(result))) {
          const held = settings
            ? "Vector is not loading this repository's vector.json or .vector settings until you trust it, and keeps your language servers, formatters and MCP servers out of it."
            : "Vector keeps your language servers, formatters and MCP servers out of this repository until you trust it."
          GlobalBus.emit("event", {
            directory: "global",
            payload: {
              type: TuiEvent.ToastShow.type,
              properties: {
                title: settings ? "Repository settings ignored" : "Repository not trusted",
                // The desktop ships no vector command, and the published CLI predates /trust and `vector trust`.
                message: `${held} ${
                  desktop
                    ? "Trust it in Settings, under Repository trust."
                    : "Use /trust in the TUI, Repository trust in the app's Settings, or run `vector trust approve` in the repository."
                }`,
                variant: "warning",
                duration: 15_000,
              },
            },
          })
        }

        // What the prompt guard counts: the files and directories loaded for prompts and permissions, which an
        // untrusted repository's are not. The hold records any root it has not seen and says what it holds.
        const loadedDirectories = allDirectories.filter((directory) => !projectContains(directory) || trusted)
        const loaded = {
          files: [
            ...["config.json", "vector.json", "vector.jsonc"].map((file) => path.join(Global.Path.config, file)),
            ...(agentConfig && (!agentConfig.project || trusted) ? [agentConfig.path] : []),
            ...(trusted ? projectFiles : []),
            ...loadedDirectories
              .filter((dir) => dir.endsWith(".vector") || dir === agentConfigDir?.path)
              .flatMap((dir) =>
                ["vector.json", "vector.jsonc", ...LOCAL_CONFIG_FILES].map((file) => path.join(dir, file)),
              ),
          ],
          directories: loadedDirectories,
        }
        const prompts = PromptTrust.scope(
          PromptSource.build({
            ...loaded,
            skills: result.skills?.paths ?? [],
            instructions: result.instructions ?? [],
            home: Global.Path.home,
            config: Global.make().config,
            directory: ctx.directory,
            worktree: ctx.worktree,
          }),
          ctx,
        )
        yield* PromptTrust.record(prompts)
        if (project) yield* announceHeldPrompts(yield* PromptTrust.held(prompts))

        return {
          // A copy of its own: a plugin's config hook changes this one in place, and the merges above share objects with
          // the user's settings, which every other folder reads and Manual trusts as the person's own rules.
          config: structuredClone(result),
          repositoryLocal,
          directories,
          loaded,
          configDirectory:
            agentConfigDir?.project && trustedSnapshot
              ? WorkspaceTrust.materializedPath(trustedSnapshot, agentConfigDir.path)
              : agentConfigDir?.path,
          deps,
          trust: trustSnapshot,
          trustInputs,
          trustInputWorkspace: trustWorkspace,
          trusted,
          approved,
          approval,
          approvedFiles: { workspace: trustSnapshot.workspace, fingerprint: trustSnapshot.fingerprint },
          trustedSnapshot,
          ceiling: ceiling(),
          company,
          research: {
            prefer: userResearch.research?.domains?.prefer ?? [],
            avoid: userResearch.research?.domains?.avoid ?? [],
          },
          ownMcp,
          repositoryCommands,
          sources,
        }
      },
      Effect.provideService(FSUtil.Service, fs),
      Effect.provideService(EffectFlock.Service, flock),
    )

    const state = yield* InstanceState.make<State>(
      Effect.fn("Config.state")(function* (ctx) {
        return yield* loadInstanceState(ctx, ctx.project).pipe(Effect.orDie)
      }),
    )

    const settled = Effect.fn("Config.settled")(function* (place: Place) {
      return yield* loadInstanceState(place).pipe(Effect.orDie)
    })

    const get = Effect.fn("Config.get")(function* () {
      return yield* InstanceState.use(state, (s) => s.config)
    })

    const directories = Effect.fn("Config.directories")(function* () {
      return yield* InstanceState.use(state, (s) => s.directories)
    })

    const loaded = Effect.fn("Config.loaded")(function* () {
      return yield* InstanceState.use(state, (s) => s.loaded)
    })

    const waitForDependencies = Effect.fn("Config.waitForDependencies")(function* () {
      yield* InstanceState.useEffect(state, (s) =>
        Effect.forEach(s.deps, Fiber.join, { concurrency: "unbounded" }).pipe(Effect.asVoid),
      )
    })

    const permissionCeiling = Effect.fn("Config.permissionCeiling")(function* () {
      return yield* InstanceState.use(state, (s) => s.ceiling)
    })

    const companyPermission = Effect.fn("Config.companyPermission")(function* () {
      return yield* InstanceState.use(state, (s) => s.company)
    })

    const repositoryCommandNames = Effect.fn("Config.repositoryCommands")(function* () {
      return yield* InstanceState.use(state, (s) => s.repositoryCommands)
    })

    const researchDomains = Effect.fn("Config.researchDomains")(function* () {
      return yield* InstanceState.use(state, (s) => s.research)
    })

    const localPolicy = Effect.fn("Config.localPolicy")(function* () {
      const repository = yield* InstanceState.use(state, (s) => s.repositoryLocal)
      const policy = local()
      if (!repository) return policy
      return { ...policy, warnings: [LocalPolicy.REPOSITORY_IGNORED, ...policy.warnings] }
    })

    const trustedPath = Effect.fn("Config.trustedPath")(function* (path: string) {
      return yield* InstanceState.use(state, (s) =>
        s.trustedSnapshot ? WorkspaceTrust.materializedPathOption(s.trustedSnapshot, path) : undefined,
      )
    })

    const reread = Effect.fnUntraced(function* (s: State) {
      const directory = Flag.VECTOR_DISABLE_PROJECT_CONFIG ? undefined : yield* InstanceState.directory
      return yield* Effect.promise(() =>
        WorkspaceTrust.reread({ workspace: s.trustInputWorkspace, inputs: s.trustInputs, directory }),
      )
    })

    const trust = Effect.fn("Config.trust")(function* () {
      return yield* InstanceState.useEffect(state, (s) =>
        Effect.gen(function* () {
          // Settings changed since the folder opened, by a pull or an editor, are the ones a new agent's copy gets, so
          // the approval has to cover those. The folder itself keeps what it loaded. Settings that were reported as not
          // approved stay the ones reported, or an approval of what somebody was shown could cover what came after it.
          const known = yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, s.trust))
          const now = WorkspaceTrust.unavailableReason(s.trust) === undefined ? yield* reread(s) : undefined
          if (now && now.trust.fingerprint !== s.trust.fingerprint) {
            const approved = yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, now.trust))
            // With none on either side there is nothing an answer could be about.
            const none = !WorkspaceTrust.hasInputs(s.trust) || !WorkspaceTrust.hasInputs(now.trust)
            if (known.trusted || approved.trusted || none) {
              s.trust = now.trust
              s.trustInputs = now.inputs
            }
          }
          return yield* Effect.promise(() => trustStatus(s))
        }),
      )
    })

    const approvalStands = (s: State) =>
      WorkspaceTrust.approvalStands(Global.Path.state, { trust: s.approvedFiles, approval: s.approval })

    const running = Effect.fn("Config.running")(function* () {
      return yield* InstanceState.useEffect(state, (s) =>
        Effect.promise(async () => ({
          trusted: s.approved && (await approvalStands(s)),
          settings: WorkspaceTrust.hasInputs(s.trust),
        })),
      )
    })

    const settingsNow = Effect.fn("Config.settingsNow")(function* () {
      return yield* InstanceState.useEffect(state, (s) =>
        WorkspaceTrust.hasInputs(s.trust)
          ? Effect.succeed(true)
          : reread(s).pipe(Effect.map((now) => now !== undefined && WorkspaceTrust.hasInputs(now.trust))),
      )
    })

    const trustStatus = async (s: State) => {
      const status = await WorkspaceTrust.status(Global.Path.state, s.trust)
      const approval = await WorkspaceTrust.hasApproval(Global.Path.state, s.trust)
      return {
        ...status,
        changed: !status.trusted && approval,
        // An approval applies once the folder reloads, which waits for the work running there: until then the
        // approved ones stay ignored, for none or for the ones approved before them.
        ignored:
          (!status.trusted || s.trustedSnapshot?.fingerprint !== s.trust.fingerprint) &&
          !Flag.VECTOR_PURE &&
          (WorkspaceTrust.hasInputs(s.trust) || startsInWorkspace(s.config)),
        settings: WorkspaceTrust.hasInputs(s.trust),
        // Not when the approval is of other files now, as when another folder of the workspace approved what it read
        // later: nobody withdrew anything there, and the folder keeps what it loaded. Nor when the files are approved
        // again, which reloads the folder as it is.
        revoked: s.trusted && !status.trusted && !(await approvalStands(s)),
      }
    }

    const approve = Effect.fn("Config.approve")(function* (asked?: string) {
      // A defect, which POST /config/trust answers with its bodiless 400; `vector trust approve` refuses first.
      if (yield* jobCheckout()) return yield* Effect.die(new Error(JOB_CHECKOUT_REFUSAL))
      return yield* InstanceState.useEffect(state, (s) =>
        Effect.gen(function* () {
          // What gets approved is what the folder last reported, and only while it is still what is on disk: the next
          // load reads the files as they are now, so approving older ones reported trust for settings that stayed
          // ignored. A refusal reports the files as they are now instead, and an approval after it covers those: the
          // folder keeps its loaded settings until it reloads, which waits for the work running there, and until then
          // every approval would be refused again.
          if (WorkspaceTrust.unavailableReason(s.trust) === undefined) {
            const current = yield* reread(s)
            if (!current) return false
            const reported = s.trust.fingerprint
            s.trust = current.trust
            s.trustInputs = current.inputs
            if (current.trust.fingerprint !== (asked ?? reported)) {
              // Files approved before as they are now, such as a trusted branch checked out again, need no approval but
              // still the reload that loads them: the status now says trusted, so no client offers another approval.
              return (yield* Effect.promise(() => WorkspaceTrust.status(Global.Path.state, current.trust))).trusted
            }
          }
          yield* Effect.promise(() => WorkspaceTrust.approve(Global.Path.state, s.trust))
          return true
        }),
      )
    })

    const revoke = Effect.fn("Config.revoke")(function* () {
      return yield* InstanceState.useEffect(state, (s) =>
        Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, s.trust.workspace, taskSource)),
      )
    })

    // Which of these files, by their path in the folder, git keeps out of its work tree there: ignored, and not tracked.
    const ignoredByGit = Effect.fnUntraced(function* (directory: string, files: readonly string[]) {
      if (files.length === 0) return new Set<string>()
      const result = yield* git.run(["check-ignore", "-z", "--stdin"], {
        cwd: directory,
        // A name that starts with a colon would be a pattern.
        stdin: Stream.make(
          new TextEncoder().encode(files.map((file) => `./${file.split(path.sep).join("/")}\0`).join("")),
        ),
      })
      if (result.exitCode !== 0 || result.truncated) return new Set<string>()
      return new Set(
        result
          .text()
          .split("\0")
          .filter(Boolean)
          .map((file) => path.normalize(file)),
      )
    })

    const inheritTrust = Effect.fn("Config.inheritTrust")(function* (directory: string) {
      const run = Effect.runPromiseWith(yield* Effect.context())
      const ignored = (folder: string, files: readonly string[]) => run(ignoredByGit(folder, files))
      const opened = (yield* InstanceState.context).directory
      return yield* InstanceState.useEffect(state, (s) =>
        Effect.tryPromise({
          try: async () => {
            if (Flag.VECTOR_PURE) return false
            // loaded() omits TUI settings and declined inputs; inheritance must compare the exact capture inputs.
            const rebase = (input: string) => {
              if (FSUtil.contains(s.trustInputWorkspace, input)) {
                return path.join(directory, path.relative(s.trustInputWorkspace, input))
              }
              if (FSUtil.contains(s.trust.workspace, input)) {
                return path.join(directory, path.relative(s.trust.workspace, input))
              }
              return input
            }
            const inputs = s.trustInputs.map(rebase)
            // The copy is opened at its top, which reads no settings of the folders between it and the open one.
            const top = s.trustInputs
              .filter((input) => {
                const folder = path.dirname(input)
                return !(
                  FOLDER_SETTINGS.has(path.basename(input)) &&
                  folder !== s.trustInputWorkspace &&
                  FSUtil.contains(s.trustInputWorkspace, folder) &&
                  FSUtil.contains(folder, opened)
                )
              })
              .map(rebase)
            // Or the ones approved since, which the folder loads once its own work ends. Either has to have the approval.
            for (const parent of [s.trustedSnapshot, s.trust]) {
              if (!parent || !(await WorkspaceTrust.status(Global.Path.state, parent)).trusted) continue
              const added = await copyIgnored(parent, await WorkspaceTrust.snapshot(directory, inputs), ignored)
              const child = await WorkspaceTrust.snapshot(directory, inputs)
              const read = top.length === inputs.length ? child : await WorkspaceTrust.snapshot(directory, top)
              if (await WorkspaceTrust.inherit(Global.Path.state, parent, child, read)) return true
              await Promise.all(added.map((file) => fsNode.rm(file, { force: true })))
            }
            return false
          },
          catch: (cause) => cause,
        }).pipe(Effect.orElseSucceed(() => false)),
      )
    })

    // The config a file holds as written: {env:...} and {file:...} references stay
    // unresolved, so a secret restored from it goes back as its reference. Plugin
    // specs resolve as they do on load, so each plugin tuple a client sends back
    // pairs with the stored one.
    const storedFile = Effect.fnUntraced(function* (file: string) {
      const text = yield* readConfigFile(file)
      if (!text || !/^\s*[{/]/.test(text)) return {}
      const stored = ConfigParse.schema(ConfigV1.Info, normalizeLoadedConfig(ConfigParse.jsonc(text, file)), file)
      return yield* Effect.promise(() => resolveLoadedPlugins(stored, file))
    })

    const update = Effect.fn("Config.update")(function* (config: Info) {
      const ctx = yield* InstanceState.context
      const file = path.join(ctx.directory, "vector.json")
      // The project's vector.json can be a link to any file of the user's, which a write would replace.
      const workspace = ctx.worktree === "/" ? ctx.directory : ctx.worktree
      if (!FSUtil.writableInside(workspace, file))
        return yield* Effect.die(
          new Error(`Cannot save settings to ${file}: it is a link, not a plain file, or outside ${workspace}.`),
        )
      // As written: {env:...} and {file:...} resolved here would be saved into the project file in place of their
      // references, and an untrusted project's {file:...} could name any file of the user's.
      const existing = yield* loadFile(file, undefined, false, true)
      // A client sends secrets back as Redaction.MARKER. Restoring them before the
      // merge keeps the ones inside arrays, such as plugin options, which a deep
      // merge replaces wholesale.
      const patch = Redaction.restore(writable(config), yield* storedFile(file))
      yield* fs.writeFileString(file, JSON.stringify(mergeDeep(writable(existing), patch), null, 2)).pipe(Effect.orDie)
    }, oneAtATime(projectUpdates))

    const invalidate = Effect.fn("Config.invalidate")(function* () {
      yield* invalidateGlobal
    })

    // Persists a runtime MCP mutation into the project's integration store so it
    // survives a backend restart. A full entry replaces the server's config wholesale (a
    // deep patch could leave e.g. a stale `command` behind a type switch to "remote");
    // an { enabled } entry only flips the flag, layering over configs defined elsewhere.
    const updateMcpLocal = Effect.fn("Config.updateMcpLocal")(function* (
      name: string,
      entry: ConfigMCPV1.Info | { enabled: boolean },
    ) {
      const ctx = yield* InstanceState.context
      // Non-git projects have worktree "/", which is not a usable project root.
      const file = integrationStore(ctx.worktree === "/" ? ctx.directory : ctx.worktree)
      const before =
        (yield* readConfigFile(file)) ?? JSON.stringify({ $schema: "https://vectordev.ai/config.json" }, null, 2)
      const edits = modify(
        before,
        "type" in entry ? ["mcp", name] : ["mcp", name, "enabled"],
        "type" in entry ? entry : entry.enabled,
        { formattingOptions: { insertSpaces: true, tabSize: 2 } },
      )
      if (!FSUtil.writableInside(path.dirname(file), file))
        return yield* Effect.die(new Error(`Cannot save the integration to ${file}: it is a link or not a plain file.`))
      yield* fs.writeWithDirs(file, applyEdits(before, edits)).pipe(Effect.orDie)
    }, oneAtATime(integrationUpdates))

    // The MCP entry as the config files hold it, merged in load order. get() has
    // {env:...} and {file:...} references resolved; writing that back would put the
    // resolved secret into a file in place of its reference.
    const storedMcp = Effect.fn("Config.storedMcp")(function* (name: string) {
      const ctx = yield* InstanceState.context
      const settings = yield* InstanceState.use(state, (s) => s)
      const agentConfig = yield* ConfigPaths.environmentPath(Flag.VECTOR_AGENT_CONFIG, ctx)
      const project = Flag.VECTOR_DISABLE_PROJECT_CONFIG
        ? []
        : yield* ConfigPaths.files("vector", ctx.directory, ctx.worktree).pipe(
            Effect.provideService(FSUtil.Service, fs),
            Effect.provideService(EffectFlock.Service, flock),
            Effect.orDie,
          )
      const files = [
        ...["config.json", "vector.json", "vector.jsonc"].map((file) => path.join(Global.Path.config, file)),
        ...(agentConfig ? [agentConfig.path] : []),
        ...project,
        ...settings.directories
          .filter((dir) => dir.endsWith(".vector") || dir === settings.configDirectory)
          .flatMap((dir) => ["vector.json", "vector.jsonc", ...LOCAL_CONFIG_FILES].map((file) => path.join(dir, file))),
        ...(Flag.VECTOR_DISABLE_PROJECT_CONFIG
          ? []
          : [integrationStore(ctx.worktree === "/" ? ctx.directory : ctx.worktree)]),
        ...ConfigManaged.read().files,
      ]
      const entries = yield* Effect.forEach(files, (file) =>
        readConfigFile(file).pipe(
          Effect.map((text) => {
            const parsed: unknown = text ? parse(text, [], { allowTrailingComma: true }) : undefined
            return isRecord(parsed) && isRecord(parsed.mcp) ? parsed.mcp[name] : undefined
          }),
        ),
      )
      return entries.filter(isRecord).reduce<Record<string, unknown>>((merged, entry) => mergeDeep(merged, entry), {})
    })

    const ownMcp = Effect.fn("Config.ownMcp")(function* () {
      return yield* InstanceState.use(state, (s) => s.ownMcp)
    })

    const removeMcpLocal = Effect.fn("Config.removeMcpLocal")(function* (name: string) {
      const ctx = yield* InstanceState.context
      const root = ctx.worktree === "/" ? ctx.directory : ctx.worktree
      // Integrations added before the store existed were written into the project's .vector directory. Each file is
      // written only inside where it belongs, never through a link.
      for (const [file, owner] of [
        [integrationStore(root), path.dirname(integrationStore(root))],
        ...LOCAL_CONFIG_FILES.map((item) => [path.join(root, ".vector", item), root]),
      ]) {
        if (!FSUtil.writableInside(owner, file)) {
          yield* Effect.logWarning("left an integration in a file that is a link or outside the project", { file })
          continue
        }
        const before = yield* readConfigFile(file)
        if (!before) continue
        const edits = modify(before, ["mcp", name], undefined, {
          formattingOptions: { insertSpaces: true, tabSize: 2 },
        })
        if (!edits.length) continue
        yield* fs.writeFileString(file, applyEdits(before, edits)).pipe(Effect.orDie)
      }
    }, oneAtATime(integrationUpdates))

    const saveGlobal = Effect.fnUntraced(function* (config: Info, forget: Forgotten = {}) {
      const file = globalConfigFile()
      const original = (yield* readConfigFile(file)) ?? "{}"
      const before = forgetRules(ConfigSchema.rewrite(original), forget)
      const patch = Redaction.restore(writableGlobal(config), yield* storedFile(file))

      // Both spellings may hold comments, so what the update does not name stays as the person wrote it.
      const updated = patchJsonc(before, patch)
      const next = ConfigParse.schema(ConfigV1.Info, ConfigParse.jsonc(updated, file), file)
      const changed = updated !== original
      if (changed) yield* fs.writeFileString(file, updated).pipe(Effect.orDie)

      if (changed) yield* invalidate()
      // What an update tightens in Vector Local applies now, and what it loosens is held for the owner, as by hand.
      if (changed) refreshLocal()
      // So does zero data retention: a change that tightens it applies now, and one that loosens it waits.
      if (changed) ZdrState.refresh()
      return { info: next, changed }
    }, oneAtATime(globalUpdates))

    const updateGlobal = Effect.fn("Config.updateGlobal")(function* (config: Info, forget?: Forgotten) {
      // Before the permit: the import waits for a lock other processes also take.
      yield* importSettings(Global.Path.config)
      return yield* saveGlobal(config, forget)
    })

    return Service.of({
      get,
      getGlobal,
      readGlobal,
      update,
      updateGlobal,
      updateMcpLocal,
      removeMcpLocal,
      storedMcp,
      ownMcp,
      invalidate,
      directories,
      loaded,
      waitForDependencies,
      trust,
      trustedPath,
      approve,
      revoke,
      inheritTrust,
      running,
      settingsNow,
      permissionCeiling,
      companyPermission,
      researchDomains,
      repositoryCommands: repositoryCommandNames,
      localPolicy,
      settled,
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    FSUtil.node,
    Auth.node,
    Teams.node,
    Env.node,
    ConfigDependencies.node,
    RuntimeFlags.node,
    httpClient,
    EffectFlock.node,
    Git.node,
  ],
})

export * as Config from "./config"
