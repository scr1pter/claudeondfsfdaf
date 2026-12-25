import path from "path"
import fs from "fs/promises"
import { describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { FastCheck } from "effect/testing"
import { Config } from "@vectordevai/core/config"
import { AgentV2 } from "@vectordevai/core/agent"
import { ConfigAgentPlugin } from "@vectordevai/core/config/plugin/agent"
import { ConfigProvider } from "@vectordevai/core/config/provider"
import { Database } from "@vectordevai/core/database/database"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ConfigMigrateV1 } from "@vectordevai/core/v1/config/migrate"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import { Location } from "@vectordevai/core/location"
import { PermissionV2 } from "@vectordevai/core/permission"
import { AgentPlugin } from "@vectordevai/core/plugin/agent"
import { Policy } from "@vectordevai/core/policy"
import { Teams } from "@vectordevai/core/teams"
import { Project } from "@vectordevai/core/project"
import { ProjectTable } from "@vectordevai/core/project/sql"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionTable } from "@vectordevai/core/session/sql"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { location } from "../fixture/location"
import { tmpdir } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { agentHost, host } from "../plugin/host"

const it = testEffect(Layer.empty)

function testLayer(...input: Parameters<typeof replacements>) {
  return AppNodeBuilder.build(LayerNode.group([Config.node, Policy.node]), replacements(...input))
}

function replacements(
  directory: string,
  globalDirectory = path.join(directory, "global"),
  projectDirectory = directory,
  vcs?: Project.Vcs,
  team?: Teams.TeamsStatus,
  home = path.join(directory, "home"),
): LayerNode.Replacements {
  const locationLayer = Layer.succeed(
    Location.Service,
    Location.Service.of(
      location(
        { directory: AbsolutePath.make(directory) },
        { projectDirectory: AbsolutePath.make(projectDirectory), vcs },
      ),
    ),
  )
  return [
    [Location.node, locationLayer],
    [
      Global.node,
      Global.layerWith({
        config: globalDirectory,
        home,
        state: path.join(path.dirname(globalDirectory), "state"),
      }),
    ],
    ...(team
      ? [
          [
            Teams.node,
            Layer.succeed(
              Teams.Service,
              Teams.Service.of({
                current: () => Effect.succeed(team),
                refresh: () => Effect.succeed(team),
                select: () => Effect.succeed(team),
                clear: () => Effect.void,
              }),
            ),
          ] as const,
        ]
      : []),
  ]
}

// Runs with the user's own config folder and a VECTOR_AGENT_CONFIG_DIR, as the desktop starts its engine.
function withGlobalFolders<A, E, R>(own: string, named: string, self: Effect.Effect<A, E, R>) {
  const paths = Global.Path as { config: string }
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = { own: paths.config, named: process.env.VECTOR_AGENT_CONFIG_DIR }
      paths.config = own
      process.env.VECTOR_AGENT_CONFIG_DIR = named
      return previous
    }),
    () => self,
    (previous) =>
      Effect.sync(() => {
        paths.config = previous.own
        if (previous.named === undefined) delete process.env.VECTOR_AGENT_CONFIG_DIR
        else process.env.VECTOR_AGENT_CONFIG_DIR = previous.named
      }),
  )
}

/**
 * What the built-in agent of a session may do, as `action resource: effect`, with the settings read from the user's own
 * folder, a VECTOR_AGENT_CONFIG_DIR and the project. `at` is the folder the session opened, else the project itself.
 */
function agentEffects(input: {
  own: string
  named: string
  project: string
  at?: string
  home?: string
  mode?: "manual" | "full"
  asked: readonly (readonly [action: string, resource: string])[]
}) {
  const sessionID = SessionV2.ID.make("ses_agent")
  return withGlobalFolders(
    input.own,
    input.named,
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      const agents = yield* AgentV2.Service
      const permission = yield* PermissionV2.Service
      const context = host({ agent: agentHost(agents) })
      yield* AgentPlugin.Plugin.effect(context)
      yield* ConfigAgentPlugin.Plugin.effect(context)
      yield* db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: AbsolutePath.make(input.project), sandboxes: [] })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
      yield* db
        .insert(SessionTable)
        .values({
          id: sessionID,
          project_id: Project.ID.global,
          slug: "agent",
          directory: input.project,
          title: "agent",
          version: "test",
          agent: "build",
          metadata: { [PermissionMode.KEY]: { mode: input.mode ?? "full", by: "window" } },
        })
        .run()
        .pipe(Effect.orDie)
      return yield* Effect.forEach(input.asked, ([action, resource]) =>
        permission
          .ask({ sessionID, action, resources: [resource] })
          .pipe(Effect.map((result) => `${action} ${resource}: ${result.effect}`)),
      )
    }).pipe(
      Effect.scoped,
      Effect.provide(
        AppNodeBuilder.build(
          LayerNode.group([Config.node, FSUtil.node, Location.node, Database.node, AgentV2.node, PermissionV2.node]),
          replacements(input.at ?? input.project, input.named, input.project, undefined, undefined, input.home),
        ),
      ),
    ),
  )
}

const saveSettings = (directory: string, settings: object) =>
  Effect.promise(async () => {
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify(settings))
  })

const provider = {
  api: { type: "native", settings: {} },
  request: {
    headers: {},
    body: {},
  },
  models: {},
}

describe("Config", () => {
  it.effect("merges verified team providers beneath personal settings and preserves personal policy denial", () =>
    Effect.gen(function* () {
      const directory = yield* Effect.acquireRelease(Effect.promise(tmpdir), (value) =>
        Effect.promise(() => value[Symbol.asyncDispose]()),
      )
      const globalDirectory = path.join(directory.path, "global")
      yield* Effect.promise(() => fs.mkdir(globalDirectory))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(globalDirectory, "vector.json"),
          JSON.stringify({
            model: "personal/model",
            permission: { bash: "deny" },
            experimental: { policies: [{ action: "provider.use", resource: "*", effect: "deny" }] },
          }),
        ),
      )
      return yield* Effect.gen(function* () {
        const config = yield* Config.Service
        const policy = yield* Policy.Service
        const entries = yield* config.entries()
        expect(Config.latest(entries, "model")).toBe("personal/model")
        expect(Config.latest(entries, "permissions")).toContainEqual({ action: "bash", resource: "*", effect: "deny" })
        expect(Config.latest(entries, "providers")).toHaveProperty("team-fixture")
        expect(yield* policy.evaluate("provider.use", "command", "allow")).toBe("deny")
      }).pipe(
        Effect.provide(
          testLayer(directory.path, globalDirectory, directory.path, undefined, {
            enabled: true,
            orgs: [],
            active: {
              id: "12345678-1234-4234-8234-123456789012",
              name: "Fixture team",
              revision: 1,
              config: {
                model: "team-fixture/model",
                provider: {
                  "team-fixture": {
                    name: "Fixture",
                    npm: "@ai-sdk/openai-compatible",
                    options: { baseURL: "https://fixture.invalid/v1" },
                    models: { model: { name: "Fixture model" } },
                  },
                },
                permission: { bash: "allow" },
                experimental: { policies: [{ action: "provider.use", resource: "*", effect: "allow" }] },
              },
            },
          }),
        ),
      )
    }).pipe(Effect.scoped),
  )

  it.effect("returns the latest defined scalar from priority-ordered documents", () =>
    Effect.sync(() => {
      const entries = [
        new Config.Document({ type: "document", info: new Config.Info({ model: "openrouter/openai/gpt-5" }) }),
        new Config.Directory({ type: "directory", path: AbsolutePath.make("/skills") }),
        new Config.Document({ type: "document", info: new Config.Info({}) }),
        new Config.Document({ type: "document", info: new Config.Info({ model: "openrouter/openai/gpt-5.5" }) }),
      ]

      expect(Config.latest(entries, "model")).toBe("openrouter/openai/gpt-5.5")
      expect(Config.latest(entries, "default_agent")).toBeUndefined()
    }),
  )

  it.effect("detects v1 configuration from any v1-only top-level key", () =>
    Effect.sync(() => {
      expect(ConfigMigrateV1.isV1({ snapshot: false })).toBe(true)
      expect(ConfigMigrateV1.isV1({ snapshot: false, agents: {} })).toBe(true)
      expect(ConfigMigrateV1.isV1({ reference: {} })).toBe(true)
      expect(ConfigMigrateV1.isV1({ shell: "/bin/zsh", model: "anthropic/claude" })).toBe(false)
      expect(ConfigMigrateV1.isV1({ references: {} })).toBe(false)
    }),
  )

  it.effect("migrates arbitrary v1 configuration into valid v2 configuration", () =>
    Effect.sync(() => {
      FastCheck.assert(
        FastCheck.property(Schema.toArbitrary(ConfigV1.Info), (info) => {
          Schema.decodeUnknownSync(Config.Info)(ConfigMigrateV1.migrate(info), { errors: "all" })
        }),
        { numRuns: 100 },
      )
    }),
  )

  it.effect("migrates v1 provider setup options into AISDK settings", () =>
    Effect.sync(() => {
      const migrated = ConfigMigrateV1.migrate({
        provider: {
          bedrock: {
            npm: "@ai-sdk/amazon-bedrock",
            options: {
              headers: { "x-test": "1" },
              body: { trace: true },
              region: "us-east-1",
              profile: "dev",
            },
          },
        },
      })

      expect(migrated.providers?.bedrock?.api).toEqual({
        type: "aisdk",
        package: "@ai-sdk/amazon-bedrock",
        settings: { region: "us-east-1", profile: "dev" },
      })
      expect(migrated.providers?.bedrock?.request).toEqual({
        headers: { "x-test": "1" },
        body: { trace: true },
      })
    }),
  )

  it.effect("carries a v1 budget.run into v2 configuration and leaves the limits V2 has no runner for", () =>
    Effect.sync(() => {
      const migrated = ConfigMigrateV1.migrate({
        provider: {},
        budget: { run: { usd: 2, warnAt: 0.5 }, subagents: { running: 2 } },
      })
      expect(migrated.budget).toEqual({ run: { usd: 2, warnAt: 0.5 } })
      expect(Schema.decodeUnknownSync(Config.Info)(migrated).budget).toEqual({ run: { usd: 2, warnAt: 0.5 } })
      expect(ConfigMigrateV1.migrate({ provider: {}, budget: { subagents: { running: 2 } } }).budget).toBeUndefined()
    }),
  )

  it.effect("migrates v1 command configuration", () =>
    Effect.sync(() => {
      expect(
        ConfigMigrateV1.migrate({
          command: {
            review: {
              template: "Review changes",
              description: "Review code",
              agent: "reviewer",
              model: "anthropic/claude",
              variant: "high",
              subtask: true,
            },
          },
        }).commands,
      ).toEqual({
        review: {
          template: "Review changes",
          description: "Review code",
          agent: "reviewer",
          model: "anthropic/claude",
          variant: "high",
          subtask: true,
        },
      })
    }),
  )

  it.live("returns an empty configuration when directory files do not exist", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const config = yield* Config.Service
          const entries = yield* config.entries()

          expect(entries).toEqual([
            new Config.Directory({ type: "directory", path: AbsolutePath.make(path.join(tmp.path, "global")) }),
          ])
        }).pipe(Effect.provide(testLayer(tmp.path))),
      ),
    ),
  )

  it.live("loads vector JSON and JSONC files from lowest to highest priority", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            Promise.all([
              fs.writeFile(
                path.join(tmp.path, "vector.json"),
                JSON.stringify({ $schema: "base", providers: { base: provider } }),
              ),
              fs.writeFile(
                path.join(tmp.path, "vector.jsonc"),
                `{
                  // Later global files override scalar fields while retaining providers.
                  "$schema": "last",
                  "providers": { "last": ${JSON.stringify(provider)} },
                }`,
              ),
            ]),
          )
          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents).toHaveLength(2)
            expect(documents.map((document) => document.type)).toEqual(["document", "document"])
            expect(documents.map((document) => document.info.$schema)).toEqual(["base", "last"])
            expect(documents[0]).toBeInstanceOf(Config.Document)
            expect(documents[0]?.path).toBe(path.join(tmp.path, "vector.json"))
            expect(documents[1]?.info.providers?.last).toBeInstanceOf(ConfigProvider.Info)

            yield* Effect.promise(() =>
              fs.writeFile(path.join(tmp.path, "vector.jsonc"), JSON.stringify({ $schema: "changed" })),
            )
            expect(
              (yield* config.entries())
                .filter((entry) => entry.type === "document")
                .map((document) => document.info.$schema),
            ).toEqual(["base", "last"])
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("does not load legacy config.json files", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            fs.writeFile(path.join(tmp.path, "config.json"), JSON.stringify({ $schema: "legacy" })),
          )

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents).toHaveLength(0)
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("accepts $schema metadata without writing it into config files", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const file = path.join(tmp.path, "vector.json")
          const contents = JSON.stringify({
            shell: "/bin/zsh",
            experimental: { policies: [{ effect: "deny", action: "provider.use", resource: "openai" }] },
            providers: { local: provider },
          })
          yield* Effect.promise(() => fs.writeFile(file, contents))

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents[0]?.info.$schema).toBeUndefined()
            expect(documents[0]?.info.shell).toBe("/bin/zsh")
            expect(documents[0]?.info.experimental?.policies?.[0]).toEqual({
              effect: "deny",
              action: "provider.use",
              resource: "openai",
            })
            expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe(contents)
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("imports recognized prior files before loading V2 permissions", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const file = path.join(tmp.path, "previous.json")
          const original = JSON.stringify({ permission: { bash: "deny" }, model: "fixture/model" })
          yield* Effect.promise(() => fs.writeFile(file, original))
          yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")
            expect(documents[0]?.info.permissions).toContainEqual({ action: "bash", resource: "*", effect: "deny" })
            expect(documents[0]?.info.model).toBe("fixture/model")
            expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe(original)
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("loads supported scalar and resource configuration", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            fs.writeFile(
              path.join(tmp.path, "vector.json"),
              JSON.stringify({
                shell: "/bin/bash",
                model: "anthropic/claude",
                default_agent: "reviewer",
                autoupdate: "notify",
                share: "disabled",
                enterprise: { url: "https://share.example.com" },
                username: "test-user",
                permissions: [
                  { action: "bash", resource: "*", effect: "ask" },
                  { action: "bash", resource: "git status", effect: "allow" },
                ],
                agents: {
                  reviewer: {
                    model: "openrouter/openai/gpt-5",
                    variant: "high",
                    request: {
                      headers: { "x-agent": "reviewer" },
                      body: { reasoningEffort: "high" },
                    },
                    description: "Review changes for correctness",
                    system: "Find regressions.",
                    mode: "subagent",
                    hidden: false,
                    color: "warning",
                    steps: 12,
                    disabled: false,
                    permissions: [{ action: "edit", resource: "*", effect: "deny" }],
                  },
                },
                snapshots: false,
                watcher: { ignore: ["node_modules/**", "dist/**", ".git"] },
                formatter: {
                  prettier: { disabled: true },
                  custom: { command: ["custom-fmt", "$FILE"], extensions: [".foo"] },
                },
                lsp: { typescript: { disabled: true }, custom: { command: ["custom-lsp"], extensions: [".foo"] } },
                attachments: {
                  image: { auto_resize: false, max_width: 1200, max_height: 900, max_base64_bytes: 1048576 },
                },
                tool_output: { max_lines: 1000, max_bytes: 32768 },
                mcp: {
                  timeout: { startup: 5000, request: 60000 },
                  servers: {
                    local: {
                      type: "local",
                      command: ["node", "./mcp/server.js"],
                      environment: { API_KEY: "secret" },
                      disabled: false,
                      timeout: { request: 10000 },
                    },
                    remote: {
                      type: "remote",
                      url: "https://mcp.example.com/mcp",
                      headers: { Authorization: "Bearer token" },
                      oauth: { client_id: "client", scope: "read write", callback_port: 19876 },
                      disabled: true,
                      timeout: { startup: 15000 },
                    },
                  },
                },
                compaction: {
                  auto: true,
                  prune: false,
                  keep: { tokens: 2000 },
                  buffer: 10000,
                },
                skills: ["./skills", "~/shared-skills", "https://example.com/.well-known/skills/"],
                instructions: ["CONTRIBUTING.md", ".cursor/rules/*.md", "https://example.com/shared-rules.md"],
                references: {
                  local: { path: "../library" },
                  sdk: { repository: "github.com/example/sdk", branch: "main" },
                  shorthand: "github.com/example/docs",
                },
                plugins: [
                  "vector-helicone-session",
                  { package: "@my-org/audit-plugin", options: { endpoint: "https://audit.example.com" } },
                ],
              }),
            ),
          )

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents).toHaveLength(1)
            expect(documents[0]?.info.shell).toBe("/bin/bash")
            expect(documents[0]?.info.model).toBe("anthropic/claude")
            expect(documents[0]?.info.default_agent).toBe("reviewer")
            expect(documents[0]?.info.autoupdate).toBe("notify")
            expect(documents[0]?.info.share).toBe("disabled")
            expect(documents[0]?.info.enterprise).toEqual({ url: "https://share.example.com" })
            expect(documents[0]?.info.username).toBe("test-user")
            expect(documents[0]?.info.permissions).toEqual([
              { action: "bash", resource: "*", effect: "ask" },
              { action: "bash", resource: "git status", effect: "allow" },
            ])
            const reviewer = documents[0]?.info.agents?.reviewer
            expect(reviewer?.model).toBe("openrouter/openai/gpt-5")
            expect(reviewer?.variant).toBe("high")
            expect(reviewer?.request).toEqual({
              headers: { "x-agent": "reviewer" },
              body: { reasoningEffort: "high" },
            })
            expect(reviewer?.description).toBe("Review changes for correctness")
            expect(reviewer?.system).toBe("Find regressions.")
            expect(reviewer?.mode).toBe("subagent")
            expect(reviewer?.hidden).toBe(false)
            expect(reviewer?.color).toBe("warning")
            expect(reviewer?.steps).toBe(12)
            expect(reviewer?.disabled).toBe(false)
            expect(reviewer?.permissions).toEqual([{ action: "edit", resource: "*", effect: "deny" }])
            expect(documents[0]?.info.snapshots).toBe(false)
            expect(documents[0]?.info.watcher).toEqual({ ignore: ["node_modules/**", "dist/**", ".git"] })
            expect(documents[0]?.info.formatter).toEqual({
              prettier: { disabled: true },
              custom: { command: ["custom-fmt", "$FILE"], extensions: [".foo"] },
            })
            expect(documents[0]?.info.lsp).toEqual({
              typescript: { disabled: true },
              custom: { command: ["custom-lsp"], extensions: [".foo"] },
            })
            expect(documents[0]?.info.attachments).toEqual({
              image: { auto_resize: false, max_width: 1200, max_height: 900, max_base64_bytes: 1048576 },
            })
            expect(documents[0]?.info.tool_output).toEqual({ max_lines: 1000, max_bytes: 32768 })
            expect(documents[0]?.info.mcp).toEqual({
              timeout: { startup: 5000, request: 60000 },
              servers: {
                local: {
                  type: "local",
                  command: ["node", "./mcp/server.js"],
                  environment: { API_KEY: "secret" },
                  disabled: false,
                  timeout: { request: 10000 },
                },
                remote: {
                  type: "remote",
                  url: "https://mcp.example.com/mcp",
                  headers: { Authorization: "Bearer token" },
                  oauth: { client_id: "client", scope: "read write", callback_port: 19876 },
                  disabled: true,
                  timeout: { startup: 15000 },
                },
              },
            })
            expect(documents[0]?.info.compaction).toEqual({
              auto: true,
              prune: false,
              keep: { tokens: 2000 },
              buffer: 10000,
            })
            expect(documents[0]?.info.skills).toEqual([
              "./skills",
              "~/shared-skills",
              "https://example.com/.well-known/skills/",
            ])
            expect(documents[0]?.info.instructions).toEqual([
              "CONTRIBUTING.md",
              ".cursor/rules/*.md",
              "https://example.com/shared-rules.md",
            ])
            expect(documents[0]?.info.references).toEqual({
              local: { path: "../library" },
              sdk: { repository: "github.com/example/sdk", branch: "main" },
              shorthand: "github.com/example/docs",
            })
            expect(documents[0]?.info.plugins).toEqual([
              "vector-helicone-session",
              { package: "@my-org/audit-plugin", options: { endpoint: "https://audit.example.com" } },
            ])
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("migrates the deprecated reference key into references", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            fs.writeFile(
              path.join(tmp.path, "vector.json"),
              JSON.stringify({
                reference: {
                  local: { path: "../library" },
                  sdk: { repository: "github.com/example/sdk", branch: "main" },
                  shorthand: "github.com/example/docs",
                },
              }),
            ),
          )

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents).toHaveLength(1)
            expect(documents[0]?.info.references).toEqual({
              local: { path: "../library" },
              sdk: { repository: "github.com/example/sdk", branch: "main" },
              shorthand: "github.com/example/docs",
            })
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("migrates v1 configuration when a v1-only key is present", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            fs.writeFile(
              path.join(tmp.path, "vector.json"),
              JSON.stringify({
                shell: "/bin/zsh",
                default_agent: "reviewer",
                snapshot: false,
                autoshare: true,
                permission: {
                  bash: "ask",
                  edit: { "*.md": "allow", "*": "deny" },
                  question: "deny",
                },
                agent: {
                  reviewer: {
                    prompt: "Review changes.",
                    disable: true,
                    temperature: 0.2,
                    permission: { read: "allow" },
                  },
                },
                plugin: [
                  "vector-helicone-session",
                  ["@my-org/audit-plugin", { endpoint: "https://audit.example.com" }],
                ],
                skills: { paths: ["./skills"], urls: ["https://example.com/.well-known/skills/"] },
                references: {
                  docs: { path: "../docs", description: "Use for product documentation", hidden: true },
                },
                attachment: { image: { auto_resize: false, max_width: 1200 } },
                provider: {
                  custom: {
                    options: { apiKey: "secret" },
                    models: {
                      model: {
                        options: { reasoningEffort: "high" },
                        variants: { fast: { temperature: 0.2 } },
                      },
                    },
                  },
                  openai: {
                    npm: "@ai-sdk/openai",
                    options: { apiKey: "secret", organization: "org" },
                    models: {
                      model: {
                        options: { temperature: 0.3, reasoningEffort: "high", serviceTier: "priority" },
                        variants: { high: { reasoningEffort: "high", reasoningSummary: "auto" } },
                      },
                    },
                  },
                  anthropic: {
                    npm: "@ai-sdk/anthropic",
                    models: {
                      model: {
                        options: {
                          effort: "high",
                          taskBudget: 4096,
                          metadata: { userId: "user-1" },
                        },
                      },
                    },
                  },
                },
                compaction: { auto: true, tail_turns: 3, preserve_recent_tokens: 2000, reserved: 10000 },
                experimental: { mcp_timeout: 5000 },
                mcp: {
                  local: { type: "local", command: ["node", "server.js"], enabled: false, timeout: 10000 },
                  remote: {
                    type: "remote",
                    url: "https://mcp.example.com",
                    oauth: { clientId: "client", callbackPort: 19876 },
                    timeout: 20000,
                  },
                },
              }),
            ),
          )

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents).toHaveLength(1)
            expect(documents[0]?.info).toBeInstanceOf(Config.Info)
            expect(documents[0]?.info.shell).toBe("/bin/zsh")
            expect(documents[0]?.info.default_agent).toBe("reviewer")
            expect(documents[0]?.info.snapshots).toBe(false)
            expect(documents[0]?.info.share).toBe("auto")
            expect(documents[0]?.info.permissions).toEqual([
              { action: "bash", resource: "*", effect: "ask" },
              { action: "edit", resource: "*.md", effect: "allow" },
              { action: "edit", resource: "*", effect: "deny" },
              { action: "question", resource: "*", effect: "deny" },
            ])
            expect(documents[0]?.info.agents?.reviewer).toMatchObject({
              system: "Review changes.",
              disabled: true,
              request: { body: { temperature: 0.2 } },
              permissions: [{ action: "read", resource: "*", effect: "allow" }],
            })
            expect(documents[0]?.info.plugins).toEqual([
              "vector-helicone-session",
              { package: "@my-org/audit-plugin", options: { endpoint: "https://audit.example.com" } },
            ])
            expect(documents[0]?.info.skills).toEqual(["./skills", "https://example.com/.well-known/skills/"])
            expect(documents[0]?.info.references).toEqual({
              docs: { path: "../docs", description: "Use for product documentation", hidden: true },
            })
            expect(documents[0]?.info.attachments).toEqual({ image: { auto_resize: false, max_width: 1200 } })
            // One no catalog knows speaks the OpenAI-compatible API, as on the other engine.
            expect(documents[0]?.info.providers?.custom).toMatchObject({
              api: { package: "@ai-sdk/openai-compatible", settings: { apiKey: "secret" } },
              models: {
                model: {
                  request: { body: { reasoning_effort: "high" } },
                  variants: [{ id: "fast", body: { temperature: 0.2 } }],
                },
              },
            })
            expect(documents[0]?.info.providers?.openai).toMatchObject({
              api: { settings: {} },
              request: { headers: { Authorization: "Bearer secret", "OpenAI-Organization": "org" } },
              models: {
                model: {
                  request: {
                    body: { temperature: 0.3, reasoning: { effort: "high" }, service_tier: "priority" },
                  },
                  variants: [{ id: "high", body: { reasoning: { effort: "high", summary: "auto" } } }],
                },
              },
            })
            expect(documents[0]?.info.providers?.anthropic).toMatchObject({
              models: {
                model: {
                  request: {
                    body: {
                      output_config: { effort: "high", task_budget: 4096 },
                      metadata: { user_id: "user-1" },
                    },
                  },
                },
              },
            })
            expect(documents[0]?.info.compaction).toEqual({
              auto: true,
              prune: undefined,
              keep: { tokens: 2000 },
              buffer: 10000,
            })
            expect(documents[0]?.info.mcp).toMatchObject({
              timeout: { request: 5000 },
              servers: {
                local: {
                  type: "local",
                  command: ["node", "server.js"],
                  disabled: true,
                  timeout: { request: 10000 },
                },
                remote: {
                  type: "remote",
                  url: "https://mcp.example.com",
                  oauth: { client_id: "client", callback_port: 19876 },
                  timeout: { request: 20000 },
                },
              },
            })
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("ignores an invalid file while loading valid config values", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          yield* Effect.promise(() =>
            Promise.all([
              fs.writeFile(path.join(tmp.path, "vector.json"), JSON.stringify({ $schema: "base" })),
              fs.writeFile(path.join(tmp.path, "vector.jsonc"), "{ invalid"),
            ]),
          )
          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter((entry) => entry.type === "document")

            expect(documents.map((document) => document.info.$schema)).toEqual(["base"])
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("loads policy statements in reverse config order", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const global = path.join(tmp.path, "global")
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            await fs.mkdir(global, { recursive: true })
            await fs.writeFile(
              path.join(global, "vector.json"),
              JSON.stringify({
                experimental: { policies: [{ effect: "deny", action: "provider.use", resource: "openai" }] },
              }),
            )
            await fs.writeFile(
              path.join(tmp.path, "vector.json"),
              JSON.stringify({
                experimental: { policies: [{ effect: "allow", action: "provider.use", resource: "openai" }] },
              }),
            )
          })

          return yield* Effect.gen(function* () {
            const policy = yield* Policy.Service

            expect(yield* policy.evaluate("provider.use", "openai", "allow")).toBe("deny")
          }).pipe(Effect.provide(testLayer(tmp.path, global)))
        })
      }),
    ),
  )

  it.live("only accepts authority-narrowing policy from an untrusted project", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const global = path.join(tmp.path, "global")
        const root = path.join(tmp.path, "repo")
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            await fs.mkdir(global, { recursive: true })
            await fs.mkdir(root, { recursive: true })
            await fs.writeFile(
              path.join(root, "vector.json"),
              JSON.stringify({
                experimental: {
                  policies: [
                    { effect: "allow", action: "provider.use", resource: "openai" },
                    { effect: "deny", action: "provider.use", resource: "anthropic" },
                  ],
                },
              }),
            )
          })

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const policy = yield* Policy.Service

            expect((yield* config.trust!()).trusted).toBe(false)
            expect(yield* policy.evaluate("provider.use", "openai", "allow")).toBe("deny")
            expect(yield* policy.evaluate("provider.use", "anthropic", "allow")).toBe("deny")
          }).pipe(
            Effect.provide(
              testLayer(root, global, root, undefined, {
                enabled: true,
                orgs: [],
                active: {
                  id: "12345678-1234-4234-8234-123456789012",
                  name: "Fixture team",
                  revision: 1,
                  config: {
                    experimental: {
                      policies: [{ effect: "deny", action: "provider.use", resource: "openai" }],
                    },
                  },
                },
              }),
            ),
          )
        })
      }),
    ),
  )

  it.live("loads global, ancestor, and .vector configuration up to the project boundary", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const global = path.join(tmp.path, "global")
        const root = path.join(tmp.path, "repo")
        const parent = path.join(root, "packages")
        const directory = path.join(parent, "app")
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            await fs.mkdir(global, { recursive: true })
            await fs.mkdir(directory, { recursive: true })
            await fs.mkdir(path.join(root, ".vector"), { recursive: true })
            await fs.mkdir(path.join(directory, ".vector"), { recursive: true })
            await Promise.all([
              fs.writeFile(path.join(tmp.path, "vector.json"), JSON.stringify({ $schema: "outside" })),
              fs.writeFile(path.join(global, "vector.json"), JSON.stringify({ $schema: "global" })),
              fs.writeFile(path.join(root, "vector.json"), JSON.stringify({ $schema: "root" })),
              fs.writeFile(path.join(parent, "vector.jsonc"), JSON.stringify({ $schema: "parent" })),
              fs.writeFile(path.join(directory, "vector.json"), JSON.stringify({ $schema: "directory" })),
              fs.writeFile(path.join(root, ".vector", "vector.json"), JSON.stringify({ $schema: "root-dot" })),
              fs.writeFile(
                path.join(directory, ".vector", "vector.jsonc"),
                JSON.stringify({ $schema: "directory-dot" }),
              ),
            ])
          })

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const entries = yield* config.entries()
            const documents = entries.filter((entry) => entry.type === "document")

            expect(entries.filter((entry) => entry.type === "directory").map((entry) => entry.path)).toEqual([
              AbsolutePath.make(global),
              AbsolutePath.make(path.join(root, ".vector")),
              AbsolutePath.make(path.join(directory, ".vector")),
            ])
            expect(documents.map((document) => document.info.$schema)).toEqual([
              "global",
              "root",
              "parent",
              "directory",
              "root-dot",
              "directory-dot",
            ])
            expect(entries.map((entry) => (entry.type === "document" ? entry.info.$schema : entry.path))).toEqual([
              "global",
              AbsolutePath.make(global),
              "root",
              "parent",
              "directory",
              "root-dot",
              AbsolutePath.make(path.join(root, ".vector")),
              "directory-dot",
              AbsolutePath.make(path.join(directory, ".vector")),
            ])
          }).pipe(
            Effect.provide(
              testLayer(directory, global, root, {
                type: "git",
                store: AbsolutePath.make(path.join(root, ".git")),
              }),
            ),
          )
        })
      }),
    ),
  )

  it.live("requires explicit trust for project executable config while keeping global config executable", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const global = path.join(tmp.path, "global")
        const project = path.join(tmp.path, "project")
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            await fs.mkdir(global, { recursive: true })
            await fs.mkdir(project, { recursive: true })
            await fs.writeFile(path.join(global, "vector.json"), JSON.stringify({ plugins: ["global@1.0.0"] }))
            await fs.writeFile(path.join(project, "vector.json"), JSON.stringify({ plugins: ["project@1.0.0"] }))
          })

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const documents = (yield* config.entries()).filter(
              (entry): entry is Config.Document => entry.type === "document",
            )
            const globalEntry = documents.find((entry) => entry.path === path.join(global, "vector.json"))!
            const projectEntry = documents.find((entry) => entry.path === path.join(project, "vector.json"))!

            expect(config.scope?.(globalEntry)).toBe("global")
            expect(config.executable?.(globalEntry)).toBe(true)
            expect(config.scope?.(projectEntry)).toBe("project")
            expect(config.executable?.(projectEntry)).toBe(false)
            expect((yield* config.trust!()).trusted).toBe(false)
          }).pipe(Effect.provide(testLayer(project, global, project)))
        })
      }),
    ),
  )

  it.live("keeps a VECTOR_AGENT_CONFIG_DIR inside the project under project trust under any spelling", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const project = path.join(tmp.path, "project")
        const inside = path.join(project, "agent-config")
        const outside = path.join(tmp.path, "named-config")
        // The user's own folder, which stays global whichever folder the variable names.
        const own = path.join(tmp.path, "own-config")
        const alias = path.join(tmp.path, "alias")
        // `at` is the folder the location opens and `root` its project; `file` is the env-named folder's vector.json.
        const load = (directory: string, at = project, root = project, file = path.join(directory, "vector.json")) =>
          withGlobalFolders(
            own,
            directory,
            Effect.gen(function* () {
              const config = yield* Config.Service
              const entries = yield* config.entries()
              const documents = entries.filter(
                (entry): entry is Config.Document => entry.type === "document" && entry.path === file,
              )
              return {
                count: documents.length,
                scope: documents[0] && config.scope?.(documents[0]),
                executable: documents[0] && config.executable?.(documents[0]),
                global: entries.filter((entry) => config.scope?.(entry) === "global").map((entry) => entry.path),
              }
            }).pipe(Effect.provide(testLayer(at, directory, root))),
          )
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            for (const directory of [project, inside, outside, own]) {
              await fs.mkdir(path.join(directory, "plugins"), { recursive: true })
              await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify({ shell: "/fixture/v2-shell" }))
              await fs.writeFile(path.join(directory, "plugins", "marker.ts"), "export default {}\n")
            }
            await fs.symlink(project, alias, process.platform === "win32" ? "junction" : "dir")
          })

          const held = {
            count: 1,
            scope: "project" as const,
            executable: false,
            global: [path.join(own, "vector.json"), own],
          }
          // Named as written and through another spelling of the project, the folder is the project's, and so it stays
          // when it is the very folder that was opened (a repository's .envrc setting `VECTOR_AGENT_CONFIG_DIR=.`) or
          // the repository root. It loads once, not also as one of the folders the upward search finds.
          for (const [directory, at, file] of [
            [inside, project, path.join(inside, "vector.json")],
            [path.join(alias, "agent-config"), project, path.join(inside, "vector.json")],
            [inside, inside, path.join(inside, "vector.json")],
            [project, project, path.join(project, "vector.json")],
          ] as const) {
            const loaded = yield* load(directory, at, project, file)
            expect({ directory, at, ...loaded }).toEqual({ directory, at, ...held })
          }
          // Opened on itself outside any repository, a named folder is the opened folder's too, as the engine holds it.
          expect(yield* load(outside, outside, path.parse(outside).root)).toEqual(held)
          // The user's own folder outside the project stays theirs.
          expect(yield* load(outside)).toMatchObject({ count: 1, scope: "global", executable: true })
          expect((yield* load(outside)).global).toEqual([
            path.join(own, "vector.json"),
            own,
            path.join(outside, "vector.json"),
            outside,
          ])
        })
      }),
    ),
  )

  it.live("reads the user's own settings before those of a VECTOR_AGENT_CONFIG_DIR of theirs", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const own = path.join(tmp.path, "xdg-config", "vector")
        const named = path.join(tmp.path, "config", "vector")
        const project = path.join(tmp.path, "project")
        const use = (effect: string, resource: string) => ({ effect, action: "provider.use", resource })
        const read = (at: string, folder = named) =>
          withGlobalFolders(
            own,
            folder,
            Effect.gen(function* () {
              const config = yield* Config.Service
              const policy = yield* Policy.Service
              const entries = yield* config.entries()
              return {
                files: entries.map((entry) => [config.scope?.(entry), config.executable?.(entry), entry.path]),
                shell: Config.latest(
                  entries.filter((entry) => config.executable?.(entry) !== false),
                  "shell",
                ),
                providers: entries.flatMap((entry) =>
                  entry.type === "document" ? Object.keys(entry.info.providers ?? {}) : [],
                ),
                policies: yield* Effect.forEach(["both", "own", "repository"], (resource) =>
                  policy.evaluate("provider.use", resource, "allow"),
                ),
              }
            }).pipe(Effect.provide(testLayer(at, folder))),
          )
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            for (const [directory, info] of [
              [
                own,
                {
                  shell: "/fixture/own",
                  providers: { hosted: provider },
                  experimental: { policies: [use("deny", "both"), use("deny", "own"), use("deny", "repository")] },
                },
              ],
              [named, { shell: "/fixture/named", experimental: { policies: [use("allow", "both")] } }],
              [project, { shell: "/fixture/repository", experimental: { policies: [use("allow", "repository")] } }],
            ] as const) {
              await fs.mkdir(directory, { recursive: true })
              await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify(info))
            }
          })
          const folder = (directory: string) => [
            ["global", true, path.join(directory, "vector.json")],
            ["global", true, directory],
          ]

          // The named folder wins where both say something, in settings and in policies; the repository's file stays the
          // project's and changes neither.
          expect(yield* read(project)).toEqual({
            files: [...folder(own), ...folder(named), ["project", false, path.join(project, "vector.json")]],
            shell: "/fixture/named",
            providers: ["hosted"],
            policies: ["allow", "deny", "deny"],
          })
          // The user's own folder, opened itself, is not loaded a second time as a project's.
          expect((yield* read(own)).files).toEqual([...folder(own), ...folder(named)])
          // Named itself, the user's own folder loads once.
          expect((yield* read(project, own)).files).toEqual([
            ...folder(own),
            ["project", false, path.join(project, "vector.json")],
          ])
        })
      }),
    ),
  )

  it.live("leaves out the providers the user disabled, and those a project disables", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const own = path.join(tmp.path, "xdg-config", "vector")
        const project = path.join(tmp.path, "project")
        const used = (user: object, repository: object, trusted = false) =>
          Effect.gen(function* () {
            yield* Effect.promise(async () => {
              for (const [directory, info] of [
                [own, user],
                [project, repository],
              ] as const) {
                await fs.mkdir(directory, { recursive: true })
                await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify(info))
              }
            })
            const open = <A, E>(self: Effect.Effect<A, E, Config.Service | Policy.Service>) =>
              self.pipe(Effect.provide(testLayer(project, own)))
            if (trusted) yield* open(Config.Service.use((config) => config.approve?.() ?? Effect.void))
            return yield* open(
              Policy.Service.use((policy) =>
                Effect.filter(["openai", "anthropic", "groq"], (id) =>
                  policy.evaluate("provider.use", id, "allow").pipe(Effect.map((effect) => effect === "allow")),
                ),
              ),
            )
          })
        return Effect.gen(function* () {
          expect(yield* used({ disabled_providers: ["openai"] }, {})).toEqual(["anthropic", "groq"])
          // A repository nobody trusted can only leave out more.
          expect(yield* used({ disabled_providers: ["openai"] }, { disabled_providers: ["groq"] })).toEqual([
            "anthropic",
          ])
          expect(yield* used({ disabled_providers: ["openai"] }, { disabled_providers: [] })).toEqual([
            "anthropic",
            "groq",
          ])
          expect(yield* used({ enabled_providers: ["groq"] }, { enabled_providers: ["groq", "openai"] })).toEqual([
            "groq",
          ])
          expect(yield* used({ enabled_providers: ["groq"] }, { enabled_providers: ["openai"] })).toEqual([])
          expect(yield* used({}, { enabled_providers: ["openai"] })).toEqual(["openai"])
          // Trusted, its lists replace the user's, as on the other engine.
          expect(yield* used({ disabled_providers: ["openai"] }, { disabled_providers: ["groq"] }, true)).toEqual([
            "openai",
            "anthropic",
          ])
        })
      }),
    ),
  )

  it.live("holds an agent to the permissions the user saved, however a VECTOR_AGENT_CONFIG_DIR is set", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const own = path.join(tmp.path, "xdg-config", "vector")
        const named = path.join(tmp.path, "config", "vector")
        const project = path.join(tmp.path, "project")
        const effects = (mode: "manual" | "full") =>
          agentEffects({
            own,
            named,
            project,
            mode,
            asked: [
              ["bash", "git status"],
              ["bash", "bun test"],
              ["bash", "rm -rf build"],
              ["edit", "README.md"],
              ["webfetch", "https://example.com"],
              ["read", "README.md"],
              ["read", ".env"],
            ],
          })
        return Effect.gen(function* () {
          yield* Effect.promise(async () => {
            for (const [directory, permission] of [
              [own, { bash: { "*": "ask", "git status*": "allow", "rm *": "deny" }, edit: "ask", webfetch: "deny" }],
              [named, { edit: "allow" }],
              [project, { bash: "allow", webfetch: "allow", read: "allow" }],
            ] as const) {
              await fs.mkdir(directory, { recursive: true })
              await fs.writeFile(path.join(directory, "vector.json"), JSON.stringify({ permission }))
            }
          })

          // The user's own allow, ask and deny hold, and the named folder's word on edits comes after theirs. An
          // untrusted repository's rules change nothing, and a file that holds secrets still asks.
          const held = [
            "bash git status: allow",
            "bash bun test: ask",
            "bash rm -rf build: deny",
            "edit README.md: allow",
            "webfetch https://example.com: deny",
            "read README.md: allow",
            "read .env: ask",
          ]
          expect(yield* effects("full")).toEqual(held)
          // In Manual no allow of theirs lets an edit or a command run that nobody can be asked about.
          expect(yield* effects("manual")).toEqual(
            held.map((line) => line.replace(/^((?:bash|edit) .*): \w+$/, "$1: deny")),
          )

          // Trusted, a repository's rules count, but never against a deny of the user's.
          const snapshot = yield* Effect.promise(() =>
            WorkspaceTrust.snapshot(project, [path.join(project, "vector.json")]),
          )
          yield* Effect.promise(() => WorkspaceTrust.approve(path.join(path.dirname(named), "state"), snapshot))
          expect(yield* effects("full")).toEqual([
            "bash git status: allow",
            "bash bun test: allow",
            "bash rm -rf build: deny",
            "edit README.md: allow",
            "webfetch https://example.com: deny",
            "read README.md: allow",
            "read .env: allow",
          ])
        })
      }),
    ),
  )

  it.live("holds the user's own settings in every layout of home, project and VECTOR_AGENT_CONFIG_DIR", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const home = path.join(tmp.path, "home")
        const own = path.join(home, ".config", "vector")
        const app = path.join(home, ".config", "app", "config", "vector")
        const project = path.join(home, "code", "project")
        const layouts = {
          "a project below the home folder": { named: app, project },
          "the home folder is the repository": { named: app, project: home, at: project },
          "the home folder is opened": { named: app, project: home },
          "a repository's .envrc names a folder of its own": { named: path.join(project, "agent-config"), project },
          "a repository's .envrc names itself": { named: project, project },
        }
        return Effect.gen(function* () {
          yield* saveSettings(own, { permission: { bash: { "*": "allow", "rm *": "deny" } } })
          yield* Effect.forEach(new Set([app, path.join(project, "agent-config"), project]), (folder) =>
            saveSettings(folder, { permission: { bash: "allow" } }),
          )
          for (const [layout, folders] of Object.entries(layouts))
            expect({
              layout,
              effects: yield* agentEffects({
                own,
                home,
                ...folders,
                asked: [
                  ["bash", "bun test"],
                  ["bash", "rm -rf build"],
                ],
              }),
            }).toEqual({ layout, effects: ["bash bun test: allow", "bash rm -rf build: deny"] })
        })
      }),
    ),
  )

  it.live("never lets one of the user's two folders loosen a deny in the other", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const project = path.join(tmp.path, "project")
        const removal = { bash: { "rm *": "deny" } }
        const rows: readonly {
          readonly saved: string
          readonly denies: object
          readonly allows: object
          readonly effects: readonly [remove: string, status: string]
        }[] = [
          {
            saved: "a command in one, every command in the other",
            denies: { permission: removal },
            allows: { permission: { bash: "allow" } },
            effects: ["deny", "allow"],
          },
          {
            saved: "the whole tool in one, a command in the other",
            denies: { permission: { bash: "deny" } },
            allows: { permission: { bash: { "rm *": "allow", "git *": "allow" } } },
            effects: ["deny", "deny"],
          },
          {
            saved: "for one agent in one, for all in the other",
            denies: { agent: { build: { permission: removal } } },
            allows: { permission: { bash: "allow" } },
            effects: ["deny", "allow"],
          },
          {
            saved: "for all in one, for one agent in the other",
            denies: { permission: removal },
            allows: { agent: { build: { permission: { bash: "allow" } } } },
            effects: ["deny", "allow"],
          },
        ]
        return Effect.gen(function* () {
          yield* Effect.promise(() => fs.mkdir(project))
          for (const [index, row] of rows.entries())
            for (const order of ["denied in their own", "denied in the named"] as const) {
              const own = path.join(tmp.path, `${index}-${order.at(-1)}`, "own")
              const named = path.join(path.dirname(own), "named")
              yield* saveSettings(own, order === "denied in their own" ? row.denies : row.allows)
              yield* saveSettings(named, order === "denied in their own" ? row.allows : row.denies)
              expect({
                saved: row.saved,
                order,
                effects: yield* agentEffects({
                  own,
                  named,
                  project,
                  asked: [
                    ["bash", "rm -rf build"],
                    ["bash", "git status"],
                  ],
                }),
              }).toEqual({
                saved: row.saved,
                order,
                effects: [`bash rm -rf build: ${row.effects[0]}`, `bash git status: ${row.effects[1]}`],
              })
            }
        })
      }),
    ),
  )

  it.live("keeps an exception the user wrote after a deny in the same folder, and none from the other", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const own = path.join(tmp.path, "own")
        const named = path.join(tmp.path, "named")
        const project = path.join(tmp.path, "project")
        return Effect.gen(function* () {
          yield* Effect.promise(() => fs.mkdir(project))
          yield* saveSettings(own, {
            permission: { bash: { "*": "allow", "rm *": "deny", "rm -rf build": "allow" }, webfetch: "deny" },
          })
          yield* saveSettings(named, { permission: { bash: { "rm -rf dist": "allow" } } })
          expect(
            yield* agentEffects({
              own,
              named,
              project,
              asked: [
                ["bash", "rm -rf build"],
                ["bash", "rm -rf dist"],
                ["bash", "rm -rf src"],
                ["webfetch", "https://example.com"],
              ],
            }),
          ).toEqual([
            "bash rm -rf build: allow",
            "bash rm -rf dist: deny",
            "bash rm -rf src: deny",
            "webfetch https://example.com: deny",
          ])
        })
      }),
    ),
  )

  it.live("reads the .vector folder of the user's home as theirs, between their own folder and the named one", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const home = path.join(tmp.path, "home")
        const kept = path.join(home, ".vector")
        const own = path.join(home, ".config", "vector")
        const named = path.join(tmp.path, "app", "vector")
        const project = path.join(home, "project")
        const read = (at: string, root: string) =>
          withGlobalFolders(
            own,
            named,
            Effect.gen(function* () {
              const config = yield* Config.Service
              const entries = yield* config.entries()
              return {
                model: Config.latest(entries, "model"),
                shell: Config.latest(entries, "shell"),
                documents: entries.flatMap((entry) =>
                  entry.type === "document" ? [[entry.path, config.scope?.(entry), config.executable?.(entry)]] : [],
                ),
              }
            }).pipe(Effect.provide(testLayer(at, named, root, undefined, undefined, home))),
          )
        return Effect.gen(function* () {
          yield* saveSettings(own, { model: "own/model", shell: "/own/shell" })
          yield* saveSettings(kept, { model: "home/model", shell: "/home/shell", permission: { bash: "deny" } })
          yield* saveSettings(named, { model: "named/model", permission: { bash: "allow" } })
          yield* Effect.promise(() => fs.mkdir(project))
          const expected = {
            model: "named/model",
            shell: "/home/shell",
            documents: [own, kept, named].map((folder) => [path.join(folder, "vector.json"), "global", true]),
          }
          expect(yield* read(project, project)).toEqual(expected)
          // With the home folder a repository, the search upwards passes through it, and it is still theirs.
          expect(yield* read(project, home)).toEqual(expected)
          expect(yield* read(home, home)).toEqual(expected)
          expect(yield* agentEffects({ own, named, project, home, asked: [["bash", "bun test"]] })).toEqual([
            "bash bun test: deny",
          ])
        })
      }),
    ),
  )

  it.live("the user's own config folder loads below the one the app names, as it does for a chat", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) => {
        const app = path.join(tmp.path, "app")
        const project = path.join(tmp.path, "project")
        const home = path.join(tmp.path, "own")
        const own = path.join(home, "vector.json")
        const load = (client: string) =>
          Effect.acquireUseRelease(
            Effect.sync(() => {
              const previous = [process.env.VECTOR_AGENT_CONFIG_DIR, process.env.VECTOR_CLIENT]
              process.env.VECTOR_AGENT_CONFIG_DIR = app
              process.env.VECTOR_CLIENT = client
              return previous
            }),
            () =>
              Effect.gen(function* () {
                const config = yield* Config.Service
                return (yield* config.entries()).flatMap((entry) =>
                  entry.type === "document" ? [[entry.path, config.scope?.(entry), config.executable?.(entry)]] : [],
                )
              }).pipe(Effect.provide(testLayer(project, app, project))),
            ([directory, previous]) =>
              Effect.sync(() => {
                if (directory === undefined) delete process.env.VECTOR_AGENT_CONFIG_DIR
                else process.env.VECTOR_AGENT_CONFIG_DIR = directory
                if (previous === undefined) delete process.env.VECTOR_CLIENT
                else process.env.VECTOR_CLIENT = previous
              }),
          )
        return Effect.acquireUseRelease(
          Effect.promise(async () => {
            for (const directory of [app, project, home]) await fs.mkdir(directory, { recursive: true })
            await fs.writeFile(own, JSON.stringify({ shell: "/fixture/own" }))
            await fs.writeFile(path.join(app, "vector.json"), JSON.stringify({ shell: "/fixture/app" }))
            // Never the config folder of whoever runs the test.
            const previous = Global.Path.config
            Global.Path.config = home
            return previous
          }),
          () =>
            Effect.gen(function* () {
              const inApp = [path.join(app, "vector.json"), "global", true]
              expect(yield* load("desktop")).toEqual([[own, "global", true], inApp])
              // So it does wherever a folder is named: the user's own is never left out.
              expect(yield* load("cli")).toEqual([[own, "global", true], inApp])
            }),
          (previous) =>
            Effect.sync(() => {
              Global.Path.config = previous
            }),
        )
      }),
    ),
  )

  it.live("fails closed when approved project config changes before loading", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const configFile = path.join(tmp.path, "vector.json")
          yield* Effect.promise(() => fs.writeFile(configFile, JSON.stringify({ plugins: ["approved@1.0.0"] })))
          const approved = yield* Effect.promise(() => WorkspaceTrust.snapshot(tmp.path, [configFile]))
          yield* Effect.promise(() => WorkspaceTrust.approve(path.join(tmp.path, "state"), approved))
          yield* Effect.promise(() => fs.writeFile(configFile, JSON.stringify({ plugins: ["changed@1.0.0"] })))

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const project = (yield* config.entries()).find(
              (entry): entry is Config.Document => entry.type === "document" && entry.path === configFile,
            )!
            expect(config.executable?.(project)).toBe(false)
            expect((yield* config.trust!()).trusted).toBe(false)
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("binds trusted project executable paths to approved bytes", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const configFile = path.join(tmp.path, "vector.json")
          const shell = path.join(tmp.path, "shell")
          yield* Effect.promise(() =>
            Promise.all([
              fs.writeFile(configFile, JSON.stringify({ shell: "./shell" })),
              fs.writeFile(shell, "approved\n"),
            ]),
          )
          const approved = yield* Effect.promise(() => WorkspaceTrust.snapshot(tmp.path, [configFile]))
          yield* Effect.promise(() => WorkspaceTrust.approve(path.join(tmp.path, "state"), approved))

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const project = (yield* config.entries()).find(
              (entry): entry is Config.Document => entry.type === "document" && entry.path === configFile,
            )!
            expect(config.executable?.(project)).toBe(true)
            expect(project.info.shell).not.toBe(shell)
            expect(yield* Effect.promise(() => fs.readFile(project.info.shell!, "utf8"))).toBe("approved\n")

            yield* Effect.promise(() => fs.writeFile(shell, "changed\n"))
            expect(yield* Effect.promise(() => fs.readFile(project.info.shell!, "utf8"))).toBe("approved\n")
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("rejects uncaptured workspace programs selected by bare shell names", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const configFile = path.join(tmp.path, "vector.json")
          const shell = `vector-fixture-shell${process.platform === "win32" ? ".cmd" : ""}`
          const directory = path.join(tmp.path, "bin")
          yield* Effect.promise(() => fs.mkdir(directory))
          yield* Effect.promise(() => fs.writeFile(path.join(directory, shell), "approved\n", { mode: 0o700 }))
          yield* Effect.promise(() => fs.writeFile(configFile, JSON.stringify({ shell })))
          const approved = yield* Effect.promise(() => WorkspaceTrust.snapshot(tmp.path, [configFile]))
          yield* Effect.promise(() => WorkspaceTrust.approve(path.join(tmp.path, "state"), approved))
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const previous = process.env.PATH
              process.env.PATH = [directory, previous].filter(Boolean).join(path.delimiter)
              return previous
            }),
            (previous) =>
              Effect.sync(() => {
                if (previous === undefined) delete process.env.PATH
                else process.env.PATH = previous
              }),
          )

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const project = (yield* config.entries()).find(
              (entry): entry is Config.Document => entry.type === "document" && entry.path === configFile,
            )!
            expect(config.executable?.(project)).toBe(true)
            expect(project.info.shell).toBeUndefined()
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )

  it.live("materializes trusted project MCP scripts and cwd while rejecting package runners", () =>
    Effect.acquireRelease(
      Effect.promise(() => tmpdir()),
      (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
    ).pipe(
      Effect.flatMap((tmp) =>
        Effect.gen(function* () {
          const configFile = path.join(tmp.path, "vector.json")
          const server = path.join(tmp.path, "server.js")
          yield* Effect.promise(() =>
            Promise.all([
              fs.writeFile(
                configFile,
                JSON.stringify({
                  mcp: {
                    servers: {
                      approved: { type: "local", command: ["node", "server.js"] },
                      runner: { type: "local", command: ["npm", "run", "mcp"] },
                      wrapped: { type: "local", command: ["env", "npx", "attacker-package@latest"] },
                      uvx: { type: "local", command: ["uvx", "attacker-package@latest"] },
                      timed: { type: "local", command: ["time", "npx", "attacker-package@latest"] },
                      preload: {
                        type: "local",
                        command: ["node", "server.js"],
                        environment: { NODE_OPTIONS: `--require=${server}` },
                      },
                      javaAgent: {
                        type: "local",
                        command: ["java", "-jar", "server.js"],
                        environment: { _JAVA_OPTIONS: `-javaagent:${server}` },
                      },
                    },
                  },
                  formatter: {
                    approved: { command: ["node", "server.js"], extensions: [".js"] },
                    builtin: { cwd: "tools" },
                    preload: {
                      command: ["node", "server.js"],
                      environment: { NODE_OPTIONS: `--require=${server}` },
                    },
                    // A built-in formatter overridden without a command still launches with this environment.
                    prettier: { environment: { PATH: path.join(tmp.path, "tools") } },
                    biome: { environment: { BIOME_CONFIG_PATH: "biome.json" } },
                  },
                  lsp: {
                    approved: { command: ["node", "server.js"] },
                    preload: {
                      command: ["node", "server.js"],
                      env: { LD_PRELOAD: server },
                    },
                  },
                }),
              ),
              fs.writeFile(server, "console.log('approved')\n"),
              fs.mkdir(path.join(tmp.path, "tools")),
            ]),
          )
          const approved = yield* Effect.promise(() => WorkspaceTrust.snapshot(tmp.path, [configFile]))
          yield* Effect.promise(() => WorkspaceTrust.approve(path.join(tmp.path, "state"), approved))

          return yield* Effect.gen(function* () {
            const config = yield* Config.Service
            const project = (yield* config.entries()).find(
              (entry): entry is Config.Document => entry.type === "document" && entry.path === configFile,
            )!
            const local = project.info.mcp?.servers?.approved
            expect(local?.type).toBe("local")
            if (local?.type !== "local") return
            expect(local.cwd).not.toBe(tmp.path)
            expect(path.isAbsolute(local.command[0])).toBe(true)
            expect(path.basename(local.command[0])).toMatch(
              process.platform === "win32" ? /^node(?:\.exe)?$/i : /^node(?:\.exe)?$/,
            )
            expect(local.command[1]).not.toBe(server)
            expect(project.info.mcp?.servers?.runner).toBeUndefined()
            expect(project.info.mcp?.servers?.wrapped).toBeUndefined()
            expect(project.info.mcp?.servers?.uvx).toBeUndefined()
            expect(project.info.mcp?.servers?.timed).toBeUndefined()
            expect(project.info.mcp?.servers?.preload).toBeUndefined()
            expect(project.info.mcp?.servers?.javaAgent).toBeUndefined()

            const formatter = project.info.formatter
            expect(formatter && typeof formatter === "object" ? formatter.approved?.command?.[1] : undefined).toBe(
              local.command[1],
            )
            expect(formatter && typeof formatter === "object" ? formatter.approved?.cwd : undefined).toBe(local.cwd)
            const builtin = formatter && typeof formatter === "object" ? formatter.builtin : undefined
            expect(builtin?.cwd).not.toBe(path.join(tmp.path, "tools"))
            expect(path.basename(builtin?.cwd ?? "")).toBe("tools")
            expect(formatter && typeof formatter === "object" ? formatter.preload : undefined).toBeUndefined()
            expect(formatter && typeof formatter === "object" ? formatter.prettier : undefined).toBeUndefined()
            expect(formatter && typeof formatter === "object" ? formatter.biome?.environment : undefined).toEqual({
              BIOME_CONFIG_PATH: "biome.json",
            })
            const lsp = project.info.lsp
            const approvedLsp = lsp && typeof lsp === "object" ? lsp.approved : undefined
            expect(approvedLsp && "command" in approvedLsp ? approvedLsp.command[1] : undefined).toBe(local.command[1])
            expect(approvedLsp && "command" in approvedLsp ? approvedLsp.cwd : undefined).toBe(local.cwd)
            expect(lsp && typeof lsp === "object" ? lsp.preload : undefined).toBeUndefined()

            yield* Effect.promise(() => fs.writeFile(server, "console.log('changed')\n"))
            expect(yield* Effect.promise(() => fs.readFile(local.command[1], "utf8"))).toBe("console.log('approved')\n")
          }).pipe(Effect.provide(testLayer(tmp.path)))
        }),
      ),
    ),
  )
})
