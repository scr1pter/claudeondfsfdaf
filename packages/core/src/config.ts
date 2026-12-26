export * as Config from "./config"

import { makeLocationNode } from "./effect/app-node"
import path from "path"
import { fileURLToPath } from "node:url"
import { type ParseError, parse } from "jsonc-parser"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Permission } from "@vectordevai/schema/permission"
import { RunBudget } from "@vectordevai/schema/run-budget"
import { FSUtil } from "./fs-util"
import { Global } from "./global"
import { Location } from "./location"
import { NetworkPath } from "./network-path"
import { Policy } from "./policy"
import { AbsolutePath } from "./schema"
import { ConfigAgent } from "./config/agent"
import { ConfigAttachments } from "./config/attachments"
import { ConfigCompaction } from "./config/compaction"
import { ConfigCommand } from "./config/command"
import { ConfigExperimental } from "./config/experimental"
import { ConfigFormatter } from "./config/formatter"
import { ConfigLSP } from "./config/lsp"
import { ConfigMCP } from "./config/mcp"
import { ConfigPlugin } from "./config/plugin"
import { ConfigProvider } from "./config/provider"
import { ConfigReference } from "./config/reference"
import { ConfigSettled } from "./config/settled"
import { ConfigToolOutput } from "./config/tool-output"
import { ConfigWatcher } from "./config/watcher"
import { ConfigV1 } from "./v1/config/config"
import { ConfigResearchV1 } from "./v1/config/research"
import { ConfigMigrateV1 } from "./v1/config/migrate"
import type { ConfigProviderV1 } from "./v1/config/provider"
import { ConfigMigration } from "./config/migration"
import { Flag } from "./flag/flag"
import { EffectFlock } from "./util/effect-flock"
import { Teams } from "./teams"
import { WorkspaceTrust } from "./workspace-trust/workspace-trust"

export class Info extends Schema.Class<Info>("Config.Info")({
  $schema: Schema.optional(Schema.String).annotate({
    description: "JSON schema reference for configuration validation",
  }),
  shell: Schema.String.pipe(Schema.optional).annotate({
    description: "Default shell to use for terminal and shell tool execution",
  }),
  model: Schema.String.pipe(Schema.optional).annotate({
    description: "Default model to use when no session or agent model is selected",
  }),
  default_agent: Schema.String.pipe(Schema.optional).annotate({
    description: "Default primary agent to use when no session agent is selected",
  }),
  autoupdate: Schema.Union([Schema.Boolean, Schema.Literal("notify")])
    .pipe(Schema.optional)
    .annotate({
      description: "Automatically update or notify when a new version is available",
    }),
  share: Schema.Literals(["manual", "auto", "disabled"]).pipe(Schema.optional).annotate({
    description: "Control whether sessions may be shared manually, automatically, or not at all",
  }),
  enterprise: Schema.Struct({
    url: Schema.String.pipe(Schema.optional),
  })
    .pipe(Schema.optional)
    .annotate({
      description: "Enterprise sharing service configuration",
    }),
  username: Schema.String.pipe(Schema.optional).annotate({
    description: "Username displayed in conversations and used for telemetry identity",
  }),
  permissions: Permission.Ruleset.pipe(Schema.optional).annotate({
    description: "Ordered tool permission rules applied to agent tool use",
  }),
  agents: Schema.Record(Schema.String, ConfigAgent.Info).pipe(Schema.optional).annotate({
    description: "Named built-in agent overrides and custom agent definitions",
  }),
  snapshots: Schema.Boolean.pipe(Schema.optional).annotate({
    description: "Enable snapshots used for undo and revert behavior",
  }),
  watcher: ConfigWatcher.Info.pipe(Schema.optional).annotate({
    description: "Filesystem watcher configuration",
  }),
  formatter: ConfigFormatter.Info.pipe(Schema.optional).annotate({
    description: "Enable built-in formatters or configure formatter overrides",
  }),
  lsp: ConfigLSP.Info.pipe(Schema.optional).annotate({
    description: "Enable built-in language servers or configure server overrides",
  }),
  attachments: ConfigAttachments.Info.pipe(Schema.optional).annotate({
    description: "Attachment processing configuration",
  }),
  tool_output: ConfigToolOutput.Info.pipe(Schema.optional).annotate({
    description: "Tool output truncation thresholds",
  }),
  mcp: ConfigMCP.Info.pipe(Schema.optional).annotate({
    description: "MCP server configuration",
  }),
  compaction: ConfigCompaction.Info.pipe(Schema.optional).annotate({
    description: "Conversation compaction behavior",
  }),
  skills: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Additional paths or URLs to discover skills from",
  }),
  commands: Schema.Record(Schema.String, ConfigCommand.Info).pipe(Schema.optional).annotate({
    description: "Named slash command definitions",
  }),
  instructions: Schema.String.pipe(Schema.Array, Schema.optional).annotate({
    description: "Additional paths or URLs supplying ambient instructions",
  }),
  references: ConfigReference.Info.pipe(Schema.optional).annotate({
    description: "Named local directories or Git repositories available as external context",
  }),
  plugins: ConfigPlugin.Plugins.pipe(Schema.optional).annotate({
    description: "Ordered external plugin packages to load",
  }),
  experimental: ConfigExperimental.Experimental.pipe(Schema.optional),
  providers: Schema.Record(Schema.String, ConfigProvider.Info).pipe(Schema.optional),
  budget: Schema.Struct({
    run: RunBudget.Info.pipe(Schema.optional),
  })
    .pipe(Schema.optional)
    .annotate({
      description:
        "Spend and runaway limits. run applies to every run in every repository: set it in your user config, because a repository's own budget.run is ignored. A prompt's own budget overrides run.",
    }),
  research: ConfigResearchV1.Info.pipe(Schema.optional).annotate({
    description:
      "Deep research's settings. Where it searches, its caps and robots.txt are read from your own config only; a repository's may only add sites to avoid. Not on the V2 session runner yet: the build agent's research tool (tool), Deep's researchers and judge, and pages on your own computer or network. There research runs Focused with its lead alone.",
  }),
}) {}

export class Document extends Schema.Class<Document>("Config.Document")({
  type: Schema.Literal("document"),
  path: Schema.String.pipe(Schema.optional),
  info: Info,
  // The older settings' enabled_providers and disabled_providers, which these settings do not have. The app writes
  // the second one when a provider is disconnected.
  providers: Schema.Struct({
    enabled: Schema.String.pipe(Schema.Array, Schema.optional),
    disabled: Schema.String.pipe(Schema.Array, Schema.optional),
  }).pipe(Schema.optional),
}) {
  /** The older settings' providers as written. ConfigProviderPlugin reads them with what the catalog knows. */
  older?: Readonly<Record<string, ConfigProviderV1.Info>>
}

export class Directory extends Schema.Class<Directory>("Config.Directory")({
  type: Schema.Literal("directory"),
  path: AbsolutePath,
}) {}

export type Entry = Document | Directory
export type Scope = "global" | "project"

export function latest<K extends keyof Info>(entries: readonly Entry[], key: K): Info[K] | undefined {
  return entries
    .filter((entry): entry is Document => entry.type === "document")
    .findLast((entry) => entry.info[key] !== undefined)?.info[key]
}

export interface Interface {
  /** Returns location config documents and supplemental directories from lowest to highest priority. */
  readonly entries: () => Effect.Effect<Entry[]>
  /** Returns where a loaded entry came from. Unknown injected entries are treated as global. */
  readonly scope?: (entry: Entry) => Scope
  /** Project executable entries require an unchanged explicit workspace approval. */
  readonly executable?: (entry: Entry) => boolean
  /** Resolves approved project executable content to its private captured copy. */
  readonly executablePath?: (entry: Entry, input: string) => string
  readonly trust?: () => Effect.Effect<WorkspaceTrust.Status>
  /** Whether the workspace's approval was given or withdrawn since this location read the settings. */
  readonly outdated?: () => Effect.Effect<boolean>
  readonly approve?: () => Effect.Effect<void>
  /** The rules that hold again after everything else in an agent's permissions (ConfigSettled.Settings.ceiling). */
  readonly ceiling?: (agent: string) => Permission.Ruleset
  /** The company's rules for an agent, of which each deny holds (ConfigSettled.Settings.company). */
  readonly company?: (agent: string) => Permission.Ruleset
  /** Whether a file read into prompts may be used (ConfigSettled.Interface.allowed). */
  readonly allowed?: (file: string) => boolean
  /**
   * Whether a saved key may be sent where these settings send it: it was saved when they were read, or they say the
   * same about that provider now. A person who moves a provider changes the address and then saves the new key.
   */
  readonly current?: ConfigSettled.Settings["current"]
  readonly model?: ConfigSettled.Settings["model"]
  /** Why no agent may work on these settings: a file of them cannot be read, or says something Vector does not take. */
  readonly problem?: string
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/Config") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const location = yield* Location.Service
    const policy = yield* Policy.Service
    const teams = yield* Teams.Service
    const handover = Option.getOrUndefined(yield* Effect.serviceOption(ConfigSettled.Service))
    const settled = yield* handover?.load(location).pipe(Effect.catch((error) => Effect.succeed(error))) ??
      Effect.succeed(undefined)
    if (settled instanceof ConfigSettled.InvalidError) return unusable(settled.message)
    if (handover && settled) {
      const documents = settledDocuments(settled)
      if (!documents) return unusable("The settings in this folder cannot be used by an agent in its own workspace.")
      yield* policy.load([...settled.policies], documents.merged.providers)
      return Service.of({
        entries: () => Effect.succeed([documents.merged, documents.project]),
        scope: (entry) => (entry === documents.project ? "project" : "global"),
        executable: () => true,
        executablePath: (_entry, input) => input,
        trust: () => Effect.promise(() => WorkspaceTrust.status(global.state, settled.trust)),
        outdated: outdated(global.state, {
          trust: settled.trust,
          trusted: settled.trusted,
          approval: settled.approval,
          workspace: settled.trustInputWorkspace,
          inputs: settled.trustInputs,
          directory: Flag.VECTOR_DISABLE_PROJECT_CONFIG ? undefined : location.directory,
        }),
        approve: () => Effect.promise(() => WorkspaceTrust.approve(global.state, settled.trust)),
        ceiling: (agent) => ceiling(settled.ceiling, agent),
        company: (agent) => [...(settled.company?.every ?? []), ...(settled.company?.agents[agent] ?? [])],
        allowed: handover.allowed,
        current: settled.current,
        model: settled.model,
      })
    }
    const scopes = new WeakMap<Entry, Scope>()
    yield* ConfigMigration.discover({
      directory: location.directory,
      worktree: location.project.directory,
      global: global.config,
      home: global.home,
      disableProject: Flag.VECTOR_DISABLE_PROJECT_CONFIG,
    }).pipe(Effect.orDie)
    const names = ["vector.json", "vector.jsonc"]

    const loadFile = Effect.fnUntraced(function* (
      filepath: string,
      snapshot?: WorkspaceTrust.Snapshot,
      trusted?: WorkspaceTrust.TrustedSnapshot,
      workspace?: string,
    ) {
      const text = snapshot ? WorkspaceTrust.readFileString(snapshot, filepath) : yield* fs.readFileStringSafe(filepath)
      if (!text) return

      const errors: ParseError[] = []
      const input: unknown = parse(text, errors, { allowTrailingComma: true })
      if (errors.length) return

      const info = Option.getOrUndefined(
        ConfigMigrateV1.isV1(input)
          ? decodeV1Info(input).pipe(Option.map(ConfigMigrateV1.migrate), Option.flatMap(decodeInfo))
          : decodeInfo(input),
      )
      if (!info) return
      const document = new Document({
        type: "document",
        path: filepath,
        info: trusted && workspace ? bindTrustedProjectExecutables(info, trusted, filepath, workspace) : info,
        providers: providerLists(input),
      })
      document.older = olderProviders(input)
      return document
    })

    const loadDirectory = Effect.fnUntraced(function* (
      directory: AbsolutePath,
      snapshot?: WorkspaceTrust.Snapshot,
      trusted?: WorkspaceTrust.TrustedSnapshot,
      workspace?: string,
      runtimeDirectory = directory,
    ) {
      return [
        ...(yield* Effect.forEach(names, (file) =>
          loadFile(path.join(directory, file), snapshot, trusted, workspace),
        ).pipe(Effect.map((configs) => configs.filter((config): config is Document => config !== undefined)))),
        new Directory({ type: "directory", path: runtimeDirectory }),
      ]
    })

    // VECTOR_AGENT_CONFIG_DIR sets global.config, and it can name a folder of the project's under any spelling
    // (as written, through an alias of the workspace, or through a workspace link that points out), the opened folder
    // itself included: a repository's .envrc can set `VECTOR_AGENT_CONFIG_DIR=.`. Such a folder is the project's: it
    // loads under project trust after the project's own .vector folders, and not as global. The user's own config
    // folders stay global wherever the location opens, so what the user denies there holds in every project.
    const fromEnvironment =
      Flag.VECTOR_AGENT_CONFIG_DIR !== undefined &&
      path.resolve(Flag.VECTOR_AGENT_CONFIG_DIR) === path.resolve(global.config)
    const projectGlobal =
      !fromEnvironment ||
      [Global.Path.config, path.join(global.home, ".vector")].some((root) => FSUtil.contains(root, global.config))
        ? undefined
        : projectSpelling(
            location.project.directory === path.parse(location.project.directory).root
              ? [location.directory]
              : [location.directory, location.project.directory],
            global.config,
          )
    // Vector saves the user's settings in their own folder whatever VECTOR_AGENT_CONFIG_DIR names: the desktop always
    // names its own, mostly empty one. So the user's folder loads first, then the .vector folder of their home, then
    // the named one, all as global, as on the other engine.
    const home = path.join(global.home, ".vector")
    const globalDirectories = Array.from(
      new Set(
        [
          fromEnvironment ? Global.Path.config : global.config,
          ...((yield* fs.isDir(home)) ? [home] : []),
          ...(fromEnvironment && !projectGlobal ? [global.config] : []),
        ].map((directory) => path.resolve(directory)),
      ),
    ).map((directory) => AbsolutePath.make(directory))
    const locationIsGlobal = globalDirectories.some(
      (directory) => path.resolve(location.directory) === path.resolve(directory),
    )
    const skip = NetworkPath.skip([location.directory, location.project.directory])
    // Read configuration once when this location opens. Later calls reuse these
    // values until the location is reopened.
    const discovered =
      locationIsGlobal || Flag.VECTOR_DISABLE_PROJECT_CONFIG
        ? []
        : yield* fs
            .up({
              targets: [".vector", ...names.toReversed()],
              start: location.directory,
              stop: location.project.directory,
              skip,
            })
            .pipe(Effect.orDie)
    const projectDirectories = Array.from(
      new Set([
        ...discovered
          .filter((item) => path.basename(item) === ".vector" && path.resolve(item) !== path.resolve(home))
          .toReversed(),
        // A folder that does not exist holds nothing, and has nothing for trust to capture.
        ...(projectGlobal && (yield* fs.isDir(projectGlobal)) ? [projectGlobal] : []),
      ]),
    ).map((directory) => AbsolutePath.make(directory))
    // A config closer to the opened directory should win over one higher up.
    // Search starts nearby, so reverse the results before applying them. A file in the env-named folder loads with that
    // folder, last, so it is not loaded twice when the search passes through it.
    const directPaths = discovered
      .filter((item) => path.basename(item) !== ".vector" && path.dirname(item) !== projectGlobal)
      .toReversed()
    const tuiPaths =
      locationIsGlobal || Flag.VECTOR_DISABLE_PROJECT_CONFIG
        ? []
        : yield* fs
            .up({
              targets: ["tui.jsonc", "tui.json"],
              start: location.directory,
              stop: location.project.directory,
              skip,
            })
            .pipe(Effect.orDie)
    const workspace =
      location.project.directory === path.parse(location.project.directory).root
        ? location.directory
        : location.project.directory
    const trustInputs = [...directPaths, ...tuiPaths, ...projectDirectories]
    const trustSnapshot = yield* Effect.promise(() =>
      WorkspaceTrust.snapshot(workspace, trustInputs).catch((cause) =>
        WorkspaceTrust.unavailableSnapshot(workspace, cause),
      ),
    )
    const snapshotFailure = WorkspaceTrust.unavailableReason(trustSnapshot)
    if (snapshotFailure) {
      yield* Effect.logWarning("disabling project config because workspace trust capture failed", {
        workspace,
        reason: snapshotFailure,
      })
    }
    const trustStatus = yield* Effect.promise(() => WorkspaceTrust.status(global.state, trustSnapshot))
    const approval = yield* Effect.promise(() => WorkspaceTrust.approvalID(global.state, trustSnapshot))
    const trustedSnapshot =
      !snapshotFailure && !Flag.VECTOR_PURE && trustStatus.trusted
        ? yield* Effect.promise(() => WorkspaceTrust.materialize(global.state, trustSnapshot))
        : undefined
    const direct = yield* Effect.forEach(directPaths, (file) =>
      loadFile(file, trustSnapshot, trustedSnapshot, workspace),
    ).pipe(
      Effect.orDie,
      Effect.map((configs) => configs.filter((config): config is Document => config !== undefined)),
    )
    const globals = yield* Effect.forEach(globalDirectories, (directory) => loadDirectory(directory)).pipe(Effect.orDie)
    const supplementary = yield* Effect.forEach(projectDirectories, (directory) =>
      loadDirectory(
        directory,
        trustSnapshot,
        trustedSnapshot,
        workspace,
        trustedSnapshot ? AbsolutePath.make(WorkspaceTrust.materializedPath(trustedSnapshot, directory)) : directory,
      ),
    ).pipe(Effect.orDie)
    const projectConfigs = [...direct, ...supplementary.flat()]
    for (const entry of globals.flat()) scopes.set(entry, "global")
    for (const entry of projectConfigs) scopes.set(entry, "project")

    const executable = (entry: Entry) => scopes.get(entry) !== "project" || trustedSnapshot !== undefined
    const executablePath = (entry: Entry, input: string) =>
      scopes.get(entry) === "project" && trustedSnapshot
        ? WorkspaceTrust.materializedPath(trustedSnapshot, input)
        : input
    // Apply general settings first and more specific settings last:
    // global config, project files, then `.vector` files.
    const team = yield* teams.current().pipe(Effect.orDie)
    const teamInfo = team.active
      ? Option.getOrUndefined(
          ConfigMigrateV1.isV1(team.active.config)
            ? decodeV1Info(team.active.config).pipe(Option.map(ConfigMigrateV1.migrate), Option.flatMap(decodeInfo))
            : decodeInfo(team.active.config),
        )
      : undefined
    if (team.active && !teamInfo)
      return yield* Effect.die(
        new Error(
          "The selected team's configuration is invalid. Ask its administrator to update it before continuing.",
        ),
      )
    // Team defaults have the same precedence as customer-hosted configuration:
    // personal and project settings remain authoritative on this machine.
    const teamConfig = teamInfo
      ? new Document({ type: "document", info: teamInfo, providers: providerLists(team.active?.config) })
      : undefined
    if (teamConfig) teamConfig.older = olderProviders(team.active?.config)
    if (teamConfig) scopes.set(teamConfig, "global")
    const configs = [...(teamConfig ? [teamConfig] : []), ...globals.flat(), ...projectConfigs]
    // Rules use the opposite order so a user-global rule can override a
    // repository rule. Statement order inside each file stays unchanged, and
    // of the global folders the later one still wins.
    yield* policy.load(
      [
        ...(teamInfo?.experimental?.policies ?? []),
        ...[projectConfigs, ...globals]
          .flatMap((group) => group.toReversed())
          .filter((config): config is Document => config.type === "document")
          .flatMap((config) => {
            const statements = config.info.experimental?.policies ?? []
            if (scopes.get(config) !== "project" || trustStatus.trusted) return statements
            return statements.filter((statement) => statement.effect === "deny")
          }),
      ],
      // As on the other engine: a later document's lists replace an earlier one's, and those of a project nobody
      // trusted only leave out more.
      configs.reduce<Policy.Providers>((base, entry) => {
        const lists = entry.type === "document" ? entry.providers : undefined
        if (!lists) return base
        if (executable(entry))
          return { enabled: lists.enabled ?? base.enabled, disabled: lists.disabled ?? base.disabled }
        const allowed = base.enabled
        return {
          enabled:
            allowed && lists.enabled ? lists.enabled.filter((id) => allowed.includes(id)) : (lists.enabled ?? allowed),
          disabled: lists.disabled ? [...(base.disabled ?? []), ...lists.disabled] : base.disabled,
        }
      }, {}),
    )

    return Service.of({
      entries: Effect.fn("Config.entries")(function* () {
        return configs
      }),
      scope: (entry) => scopes.get(entry) ?? "global",
      executable,
      executablePath,
      trust: Effect.fn("Config.trust")(function* () {
        return yield* Effect.promise(() => WorkspaceTrust.status(global.state, trustSnapshot))
      }),
      outdated: outdated(global.state, {
        trust: trustSnapshot,
        trusted: trustedSnapshot !== undefined,
        approval,
        workspace,
        inputs: trustInputs,
        directory: Flag.VECTOR_DISABLE_PROJECT_CONFIG ? undefined : location.directory,
      }),
      approve: Effect.fn("Config.approve")(function* () {
        yield* Effect.promise(() => WorkspaceTrust.approve(global.state, trustSnapshot))
      }),
    })
  }),
)

export const locationLayer = layer.pipe(Layer.provideMerge(Policy.locationLayer))

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Global.node, Location.node, Policy.node, EffectFlock.node, Teams.node, ConfigSettled.node],
})

const decodeOptions = { errors: "all", onExcessProperty: "ignore", propertyOrder: "original" } as const
const decodeInfo = Schema.decodeUnknownOption(Info, decodeOptions)
const decodeV1Info = Schema.decodeUnknownOption(ConfigV1.Info, decodeOptions)

const outdated = (state: string, read: WorkspaceTrust.Reading) => {
  // No approval counts there.
  if (Flag.VECTOR_PURE) return () => Effect.succeed(false)
  const changed = WorkspaceTrust.approvalWatch(state, read)
  return () => Effect.promise(changed)
}

// A folder whose settings cannot be used still opens, for its files and terminals. An agent that went on there without
// them would lose the person's denies, and send their key and words to a provider's own address instead of theirs.
function unusable(problem: string) {
  const denied = new Document({
    type: "document",
    info: new Info({ permissions: [{ action: "*", resource: "*", effect: "deny" }] }),
  })
  return Service.of({ entries: () => Effect.succeed([denied]), outdated: () => Effect.succeed(true), problem })
}

// What the other engine settled, as documents: everything merged, and the plugins a trusted repository names, which
// have to name an exact version.
function settledDocuments(settled: ConfigSettled.Settings) {
  const plugins = (project: boolean) =>
    settled.plugins
      .filter((plugin) => plugin.project === project)
      .map((plugin) => ({ package: plugin.package, options: plugin.options }))
  const migrated = ConfigMigrateV1.migrate(settled.info)
  const info = Option.getOrUndefined(
    decodeInfo({
      ...migrated,
      permissions: settled.rules.every,
      agents:
        migrated.agents &&
        Object.fromEntries(
          Object.entries(migrated.agents).map(([name, agent]) => [
            name,
            { ...agent, permissions: settled.rules.agents[name] },
          ]),
        ),
      plugins: plugins(false),
    }),
  )
  const project = Option.getOrUndefined(
    decodeInfo({
      plugins: plugins(true),
      ...(settled.avoid?.length && { research: { domains: { avoid: settled.avoid } } }),
    }),
  )
  if (!info || !project) return
  const merged = new Document({ type: "document", info, providers: providerLists(settled.info) })
  merged.older = settled.info.provider
  return { merged, project: new Document({ type: "document", info: project }) }
}

function ceiling(rules: ConfigSettled.Rules | undefined, agent: string) {
  return [...(rules?.every ?? []), ...(rules?.agents[agent] ?? [])]
}

const decodeProviderLists = Schema.decodeUnknownOption(
  Schema.Struct({
    enabled_providers: Schema.String.pipe(Schema.Array, Schema.optional),
    disabled_providers: Schema.String.pipe(Schema.Array, Schema.optional),
  }),
)

function providerLists(input: unknown) {
  const lists = Option.getOrUndefined(decodeProviderLists(input))
  if (!lists?.enabled_providers && !lists?.disabled_providers) return
  return { enabled: lists.enabled_providers, disabled: lists.disabled_providers }
}

function olderProviders(input: unknown) {
  return ConfigMigrateV1.isV1(input) ? Option.getOrUndefined(decodeV1Info(input))?.provider : undefined
}

// The project's spelling of a folder that passes through it, or undefined. One that cannot be resolved is held back
// as the project's.
function projectSpelling(roots: string[], directory: string) {
  try {
    return FSUtil.within(roots, directory)
  } catch {
    return directory
  }
}

function bindTrustedProjectExecutables(
  info: Info,
  trusted: WorkspaceTrust.TrustedSnapshot,
  source: string,
  workspace: string,
) {
  const shell = info.shell ? trustedExecutableValue(info.shell, path.dirname(source), trusted) : undefined
  const formatter =
    info.formatter && typeof info.formatter === "object"
      ? rewriteCommandEntries(
          info.formatter,
          workspace,
          trusted,
          (entry, command) =>
            new ConfigFormatter.Entry({
              ...entry,
              ...(command ? { command: command.command, cwd: command.cwd } : {}),
            }),
        )
      : info.formatter
  const lsp =
    info.lsp && typeof info.lsp === "object"
      ? rewriteCommandEntries(info.lsp, workspace, trusted, (entry, command) =>
          command ? new ConfigLSP.Server({ ...entry, command: command.command, cwd: command.cwd }) : entry,
        )
      : info.lsp
  const mcp = info.mcp
    ? new ConfigMCP.Info({
        ...info.mcp,
        servers: info.mcp.servers
          ? Object.fromEntries(
              Object.entries(info.mcp.servers)
                .map(([name, server]): [string, ConfigMCP.Local | ConfigMCP.Remote | undefined] => {
                  if (server.type !== "local") return [name, server]
                  const cwd = server.cwd ? path.resolve(workspace, server.cwd) : workspace
                  const command = WorkspaceTrust.materializedCommand(trusted, server.command, cwd, server.environment)
                  if (!command) return [name, undefined]
                  return [
                    name,
                    new ConfigMCP.Local({
                      ...server,
                      command: command.command,
                      cwd: command.cwd,
                    }),
                  ]
                })
                .filter((entry): entry is [string, ConfigMCP.Local | ConfigMCP.Remote] => entry[1] !== undefined),
            )
          : undefined,
      })
    : undefined
  return new Info({ ...info, shell, formatter, lsp, mcp })
}

function rewriteCommandEntries<T extends Record<string, object>>(
  value: T,
  base: string,
  trusted: WorkspaceTrust.TrustedSnapshot,
  bind: (entry: Record<string, unknown>, command?: { command: string[]; cwd: string }) => object,
): T {
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, entry]) => {
      if (!entry || typeof entry !== "object") return [[name, entry]]
      // An entry without a command overrides a built-in formatter, which still launches with this environment, so a
      // PATH or preload variable would run live, unapproved programs just as a project command would.
      const environment = "environment" in entry ? entry.environment : "env" in entry ? entry.env : undefined
      const projectEnvironment = stringEnvironment(environment)
      if (
        environment !== undefined &&
        (!projectEnvironment || WorkspaceTrust.unsafeProjectEnvironment(projectEnvironment))
      )
        return []
      if (!("command" in entry) || !Array.isArray(entry.command)) {
        if (!("cwd" in entry) || typeof entry.cwd !== "string") return [[name, entry]]
        const cwd = WorkspaceTrust.materializedPathOption(trusted, path.resolve(base, entry.cwd))
        if (!cwd) return []
        return [[name, bind({ ...entry, cwd })]]
      }
      if (!entry.command.every((item): item is string => typeof item === "string")) return []
      const cwd = "cwd" in entry && typeof entry.cwd === "string" ? path.resolve(base, entry.cwd) : base
      const command = WorkspaceTrust.materializedCommand(trusted, entry.command, cwd, projectEnvironment)
      if (!command) return []
      return [[name, bind(entry as Record<string, unknown>, command)]]
    }),
  ) as T
}

function stringEnvironment(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  const entries = Object.entries(value)
  if (entries.some(([, item]) => typeof item !== "string")) return
  return Object.fromEntries(entries) as Record<string, string>
}

function trustedExecutableValue(value: unknown, base: string, trusted: WorkspaceTrust.TrustedSnapshot) {
  if (typeof value !== "string") return
  if (value.startsWith("file:")) return WorkspaceTrust.materializedPathOption(trusted, fileURLToPath(value))
  if (/^[A-Za-z]:/.test(value) || value.startsWith("\\\\")) {
    return WorkspaceTrust.materializedPathOption(trusted, value)
  }
  if (URL.canParse(value)) return value
  if (!path.isAbsolute(value) && !value.includes("/") && !value.includes("\\"))
    return WorkspaceTrust.hostExecutable(trusted, value)
  return WorkspaceTrust.materializedPathOption(trusted, path.resolve(base, value))
}
