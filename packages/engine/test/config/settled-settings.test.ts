// Two engines answer in the same folders: the ordinary one, and the one agents in their own workspace run on. The
// second one is handed what the first settled from the settings, so both have to answer alike.
import { afterEach, beforeEach, describe, expect } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { AgentV2 } from "@vectordevai/core/agent"
import { Catalog } from "@vectordevai/core/catalog"
import { CommandV2 } from "@vectordevai/core/command"
import { Config as ConfigV2 } from "@vectordevai/core/config"
import { ConfigManaged } from "@vectordevai/core/config/managed"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import { Location } from "@vectordevai/core/location"
import { LocationServiceMap } from "@vectordevai/core/location-services"
import { PermissionV2 } from "@vectordevai/core/permission"
import { PluginInternal } from "@vectordevai/core/plugin/internal"
import { ResearchPlan } from "@vectordevai/core/research/plan"
import { VECTORSCOPE_AGENT } from "@vectordevai/core/review/prompt"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SkillV2 } from "@vectordevai/core/skill"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { Effect } from "effect"
import { Agent } from "../../src/agent/agent"
import { Config } from "../../src/config/config"
import { PromptTrust } from "../../src/config/prompt-trust"
import { ONLY_HERE } from "../../src/config/settled-settings"
import { AppNodeBuilderV1 } from "../../src/effect/app-node-builder-v1"
import { InstanceStore } from "../../src/project/instance-store"
import { Permission } from "../../src/permission"
import { provideInstance, resetPromptTrust, tmpdirScoped, trustWorkspace } from "../fixture/fixture"
import { useManagedPolicyFixture } from "../fixture/managed-policy"
import { testEffect } from "../lib/effect"

// Built anew in each test, since the services read the settings files as they start.
const it = testEffect(LayerNode.compile(CrossSpawnSpawner.node))
const build = () =>
  AppNodeBuilderV1.build(LayerNode.group([Agent.node, Config.node, InstanceStore.node, LocationServiceMap.node]))

type Effects = readonly (readonly [action: string, resource: string, effect: string])[]
type Settings = Record<string, unknown> | string

const HOME = process.env.VECTOR_TEST_HOME!
const MANAGED = path.join(process.env.VECTOR_TEST_MANAGED_CONFIG_DIR!, "vector.json")
const variables = ["VECTOR_AGENT_CONFIG_DIR", "VECTOR_CONFIG_CONTENT", "VECTOR_PERMISSION", "ZZ_TOOL"]

const save = (file: string, settings: Settings) =>
  Effect.promise(() => Bun.write(file, typeof settings === "string" ? settings : JSON.stringify(settings)))

const second = <A, E, R>(directory: string, effect: Effect.Effect<A, E, R>) =>
  LocationServiceMap.Service.use((locations) =>
    PluginInternal.Service.use((plugins) => plugins.ready).pipe(
      Effect.andThen(effect),
      Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory) }))),
    ),
  )

type Shape = {
  name: string
  own: Settings
  /** What VECTOR_PERMISSION holds. */
  variable?: unknown
  company?: Settings
  /** A second file of the company's, read after the first. */
  later?: Settings
  named?: Settings
  repository?: Settings
  trusted?: boolean
  agent?: string
  asked: Effects
  /** The answers where a name in capitals is the one in small letters, for rules that hold both. */
  folded?: Effects
}

// On Windows such rules say what they say elsewhere with small letters alone.
const spelled = (shape: Shape): Shape[] => {
  if (!shape.folded) return [shape]
  if (process.platform === "win32") return [{ ...shape, asked: shape.folded }]
  const small = JSON.parse(JSON.stringify({ company: shape.company, asked: shape.folded }).toLowerCase())
  return [shape, { ...shape, ...small, name: `${shape.name}, all in small letters` }]
}

// What both engines answer an agent that asks for each of these.
const answers = Effect.fnUntraced(function* (directory: string, asked: Effects, name = "build") {
  const ordinary = yield* Agent.Service.use((agents) => agents.get(name)).pipe(provideInstance(directory))
  const workspace = yield* second(
    directory,
    Effect.gen(function* () {
      const agents = yield* AgentV2.Service
      const agent = yield* agents.get(AgentV2.ID.make(name))
      return [...(yield* agents.held(AgentV2.ID.make(name))), agent?.permissions ?? []]
    }),
  )
  return {
    ordinary: asked.map(([action, resource]) => [
      action,
      resource,
      Permission.evaluate(action, resource, ordinary!.permission).action,
    ]),
    workspace: asked.map(([action, resource]) => [
      action,
      resource,
      PermissionV2.evaluate(action, resource, ...workspace).effect,
    ]),
  }
})

const alike = Effect.fnUntraced(function* (directory: string, asked: Effects, name?: string) {
  const expected = asked.map((item) => [...item])
  expect(yield* answers(directory, asked, name)).toEqual({ ordinary: expected, workspace: expected })
})

const clean = async () => {
  for (const name of variables) delete process.env[name]
  resetPromptTrust()
  ConfigManaged.useTestPolicies(undefined)
  await Promise.all(
    [Global.Path.config, path.join(HOME, ".vector"), MANAGED].map((folder) =>
      rm(folder, { recursive: true, force: true }),
    ),
  )
  await mkdir(Global.Path.config, { recursive: true })
}
beforeEach(clean)
afterEach(clean)

describe("the settings both engines answer from", () => {
  it.live("say of one of Vector's own models what a chat says of it", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      yield* Effect.promise(() => mkdir(project, { recursive: true }))
      const said = yield* second(
        project,
        Effect.gen(function* () {
          const config = yield* ConfigV2.Service
          return yield* Effect.forEach(["vector", "vector-plan", "house"], (providerID) =>
            config.model!({
              providerID,
              id: "qwen/qwen3-coder",
              api: { id: "qwen/qwen3-coder", package: "@ai-sdk/openai-compatible" },
              output: 8_192,
            }),
          )
        }),
      ).pipe(Effect.provide(build()))
      const defaults = { temperature: 0.55, topP: 1, topK: undefined, options: {} }
      // One that no settings and no catalog know is not said to take a temperature.
      expect(said).toEqual(
        [true, true, false].map((temperature) => ({ temperature, reasoning: false, levels: {}, defaults })),
      )
    }).pipe(Effect.scoped),
  )

  it.live("are the same ones, whichever place they are in", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const project = path.join(root, "project")
      const named = path.join(root, "named")
      process.env.VECTOR_AGENT_CONFIG_DIR = named
      process.env.VECTOR_CONFIG_CONTENT = JSON.stringify({ permission: { bash: { "in-content *": "deny" } } })
      process.env.VECTOR_PERMISSION = JSON.stringify({ bash: { "in-variable *": "deny" } })
      process.env.ZZ_TOOL = "by-reference"
      ConfigManaged.useTestPolicies([
        {
          source: "policy",
          text: JSON.stringify({
            permission: { bash: { "by-company *": "deny" } },
            agent: { plan: { disable: true } },
          }),
        },
      ])
      yield* save(
        path.join(Global.Path.config, "vector.jsonc"),
        `\uFEFF{
          // The person's own file, with a comment and a trailing comma.
          "permission": {
            "bash": { "in-own *": "deny", "{env:ZZ_TOOL} *": "deny", "{file:./tool.txt} *": "deny", "git status*": "allow" },
            "external_directory": { "*": "allow", "~/private/*": "deny", "$HOME/x/*": "deny" },
            "webfetch": "deny",
          },
        }`,
      )
      yield* save(path.join(Global.Path.config, "tool.txt"), "by-file\n")
      yield* save(path.join(Global.Path.config, "config.json"), {
        permission: { bash: { "*": "ask", "in-older *": "deny" } },
      })
      yield* save(path.join(HOME, ".vector", "vector.json"), { permission: { bash: { "in-home *": "deny" } } })
      yield* save(path.join(named, "vector.json"), { permission: { bash: { "in-named *": "deny" } } })
      yield* save(path.join(named, "vector.local.json"), { permission: { bash: { "in-local *": "deny" } } })
      // Nobody trusted this one: what it refuses holds, and what it allows does not.
      yield* save(path.join(project, "vector.json"), {
        permission: { bash: { "in-repository *": "deny", "in-own *": "allow" }, webfetch: "allow" },
        tools: { websearch: false },
      })

      yield* Effect.gen(function* () {
        yield* alike(project, [
          ["bash", "in-own now", "deny"],
          ["bash", "in-older now", "deny"],
          ["bash", "in-home now", "deny"],
          ["bash", "in-named now", "deny"],
          ["bash", "in-local now", "deny"],
          ["bash", "in-content now", "deny"],
          ["bash", "in-variable now", "deny"],
          ["bash", "by-reference now", "deny"],
          ["bash", "by-file now", "deny"],
          ["bash", "by-company now", "deny"],
          ["bash", "in-repository now", "deny"],
          ["bash", "git status", "allow"],
          ["bash", "bun test", "ask"],
          ["external_directory", path.join(homedir(), "private", "notes"), "deny"],
          ["external_directory", path.join(homedir(), "x", "notes"), "deny"],
          ["external_directory", path.join(root, "elsewhere", "notes"), "allow"],
          ["webfetch", "https://example.com", "deny"],
          ["websearch", "weather", "deny"],
          ["read", ".env", "ask"],
        ])
        const agents = yield* second(
          project,
          AgentV2.Service.use((service) => service.all()),
        )
        expect(agents.map((agent) => String(agent.id))).not.toContain("plan")
      }).pipe(Effect.provide(build()))
    }).pipe(Effect.scoped),
  )

  const shapes: Shape[] = [
    {
      name: "a blanket allow",
      own: { permission: "allow" },
      asked: [
        ["bash", "rm -rf build", "allow"],
        ["edit", "README.md", "allow"],
        ["external_directory", "/somewhere/else", "allow"],
      ],
    },
    {
      name: "an ask for everything, single allows and a tool switched off",
      own: { permission: { "*": "ask", read: "allow", bash: { "git log*": "allow" } }, tools: { webfetch: false } },
      asked: [
        ["bash", "git log --oneline", "allow"],
        ["bash", "bun test", "ask"],
        ["edit", "README.md", "ask"],
        ["read", "README.md", "allow"],
        // The rule for everything counts after the switch.
        ["webfetch", "https://example.com", "ask"],
      ],
    },
    {
      name: "one agent's rules over a deny for all",
      own: {
        permission: { bash: "deny" },
        agent: { build: { permission: { bash: { "bun test": "allow" } }, tools: { websearch: false } } },
      },
      asked: [
        ["bash", "bun test", "allow"],
        ["bash", "bun run build", "deny"],
        ["websearch", "weather", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "an agent only the settings have",
      own: { agent: { helper: { prompt: "Help.", mode: "primary", tools: { bash: false, write: false } } } },
      agent: "helper",
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "README.md", "deny"],
        ["read", "README.md", "allow"],
      ],
    },
    {
      name: "the person's exceptions to their own deny, in a trusted repository with rules of its own",
      own: { permission: { bash: { "*": "deny", "git status*": "allow" } } },
      repository: { permission: { edit: "ask", bash: "allow" } },
      trusted: true,
      asked: [
        ["bash", "git status", "allow"],
        ["bash", "bun test", "deny"],
        ["edit", "README.md", "ask"],
      ],
    },
    {
      name: "what a trusted repository refuses",
      own: { permission: { bash: "allow" } },
      repository: { permission: { bash: { "git push*": "deny" }, read: { "secrets/*": "deny" } } },
      trusted: true,
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "git status", "allow"],
        ["read", "secrets/a", "deny"],
      ],
    },
    ...[false, true].flatMap((trusted) => {
      const where = trusted ? "a trusted repository" : "a repository nobody trusted"
      const patterns = { permission: { bash: { "zzz*": "deny" }, edit: { "zzz*": "deny" } } }
      return [
        {
          name: `one word for a whole tool beside patterns of ${where}`,
          own: { permission: { bash: "deny", edit: "ask" } },
          repository: patterns,
          trusted,
          asked: [
            ["bash", "bun test", "deny"],
            ["bash", "zzz now", "deny"],
            ["edit", "README.md", "ask"],
            ["edit", "zzz.md", "deny"],
          ],
        },
        {
          name: `tools switched off beside patterns of ${where}`,
          own: { tools: { bash: false, write: false } },
          repository: patterns,
          trusted,
          asked: [
            ["bash", "bun test", "deny"],
            ["edit", "README.md", "deny"],
          ],
        },
        {
          name: `a rule for one tool that ${where} switches off too`,
          own: { permission: { "*": "allow", bash: { "rm *": "deny" }, edit: "deny" } },
          repository: { tools: { bash: false, write: false } },
          trusted,
          asked: [
            ["bash", "rm -rf build", "deny"],
            ["edit", "README.md", "deny"],
          ],
        },
        {
          name: `rules in a later file of the person's for a tool ${where} names first`,
          own: {},
          repository: { permission: { bash: { "rm *": "deny" } } },
          trusted,
          named: { permission: { "*": "allow", bash: { "*": "allow", "rm *": "deny" } } },
          asked: [
            ["bash", "rm -rf build", "deny"],
            ["bash", "bun test", "allow"],
          ],
        },
        {
          name: `rules in two files of the person's around one word of ${where}`,
          own: { permission: { bash: { "rm *": "deny" } } },
          repository: { permission: { bash: "deny" } },
          trusted,
          named: { permission: { bash: { "ls *": "allow" } } },
          asked: [
            ["bash", "rm -rf build", "deny"],
            ["bash", "ls -la", "allow"],
          ],
        },
      ] as const
    }),
    {
      name: "a question for every command, which a trusted repository answers for some",
      own: { permission: { bash: "ask" } },
      repository: { permission: { bash: { "ls*": "allow" } } },
      trusted: true,
      asked: [
        ["bash", "ls -la", "allow"],
        ["bash", "bun test", "ask"],
      ],
    },
    {
      name: "one agent's word for a whole tool beside a trusted repository's patterns for it",
      own: { agent: { build: { permission: { bash: "deny" }, tools: { skill: false } } } },
      repository: {
        agent: { build: { permission: { bash: { "zzz*": "deny" }, skill: { "zzz*": "deny" } } } },
      },
      trusted: true,
      asked: [
        ["bash", "bun test", "deny"],
        ["skill", "notes", "deny"],
      ],
    },
    {
      name: "one agent's word for a whole tool beside a mode of a trusted repository",
      own: { agent: { build: { permission: { bash: "deny" } } } },
      repository: { mode: { build: { permission: { bash: { "zzz*": "deny" } } } } },
      trusted: true,
      asked: [["bash", "bun test", "deny"]],
    },
    {
      name: "a mode's deny under a trusted repository's allow",
      own: { mode: { build: { permission: { bash: "deny" } } } },
      repository: { mode: { build: { permission: { bash: "allow" } } } },
      trusted: true,
      asked: [["bash", "bun test", "deny"]],
    },
    {
      name: "a trusted repository's word that refuses what the person allows",
      own: { permission: { bash: { "*": "deny", "git status*": "allow" } } },
      repository: { permission: { bash: "deny" } },
      trusted: true,
      asked: [["bash", "git status", "deny"]],
    },
    {
      name: "one word for a whole tool beside the company's patterns for it",
      own: { permission: { bash: "deny" }, tools: { edit: false } },
      company: { permission: { bash: { "curl *": "deny" }, edit: { "zzz*": "deny" } } },
      asked: [
        ["bash", "bun test", "deny"],
        ["edit", "README.md", "deny"],
      ],
    },
    {
      name: "a company's deny over what the person allows one agent",
      own: { agent: { build: { permission: { bash: "allow" } } } },
      company: { permission: { bash: { "curl *": "deny" } }, tools: { websearch: false } },
      asked: [
        ["bash", "curl example.com", "deny"],
        ["bash", "bun test", "allow"],
        ["websearch", "weather", "deny"],
      ],
    },
    {
      name: "a company's deny over a rule for everything that the person's file names last",
      own: { permission: { bash: { "ls *": "allow" }, "*": "allow" } },
      company: { permission: { bash: { "curl *": "deny" } } },
      asked: [
        ["bash", "curl example.com", "deny"],
        ["bash", "bun test", "allow"],
      ],
    },
    {
      name: "a company's deny over an agent only the person's settings have",
      own: { agent: { helper: { prompt: "Help.", mode: "primary", permission: { "*": "allow" } } } },
      company: { permission: { bash: "deny" } },
      agent: "helper",
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a company's exceptions to its deny, of which the person refuses some and is asked for others",
      own: {
        agent: {
          build: {
            permission: { bash: { "*": "allow", "git push *": "deny", "* --force": "ask", "git log": "deny" } },
          },
        },
      },
      company: { permission: { bash: { "*": "deny", "git *": "allow" } } },
      asked: [
        ["bash", "bun test", "deny"],
        ["bash", "git status", "allow"],
        ["bash", "git push", "deny"],
        ["bash", "git push origin", "deny"],
        ["bash", "git clean --force", "ask"],
        ["bash", "git log", "deny"],
        ["bash", "git log --oneline", "allow"],
        ["bash", "rm --force", "deny"],
      ],
    },
    {
      name: "a company's allow and ask, which leave the person's rules for one agent as they are",
      own: { agent: { build: { permission: { bash: "deny", edit: "allow" } } } },
      company: { permission: { read: { "secrets/*": "deny" }, bash: "allow", edit: "ask" } },
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "README.md", "allow"],
        ["read", "secrets/a", "deny"],
      ],
    },
    {
      name: "a company's own rules for one agent",
      own: { agent: { build: { permission: { bash: "allow", edit: "allow" } } } },
      company: {
        permission: { bash: "deny" },
        agent: { build: { permission: { bash: { "ls *": "allow" } } } },
        mode: { build: { permission: { edit: { "zzz*": "deny" } } } },
      },
      asked: [
        ["bash", "ls -la", "allow"],
        ["bash", "bun test", "deny"],
        ["edit", "zzz.md", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a company's deny beside what a trusted repository allows one agent",
      own: { permission: { edit: "deny" } },
      company: { permission: { bash: { "curl *": "deny" } } },
      repository: { agent: { build: { permission: { bash: "allow", edit: "allow" } } } },
      trusted: true,
      asked: [
        ["bash", "curl example.com", "deny"],
        ["bash", "bun test", "allow"],
        ["edit", "README.md", "deny"],
      ],
    },
    {
      name: "patterns the person adds to their own word in a later file",
      own: { permission: { bash: "deny" } },
      named: { permission: { bash: { "rm *": "deny" } } },
      asked: [
        ["bash", "rm -rf build", "deny"],
        ["bash", "bun test", "allow"],
      ],
    },
    {
      name: "a deny in the app's own folder that the named folder allows again",
      own: { permission: { bash: { "rm *": "deny" }, edit: "deny" } },
      named: { permission: { bash: { "rm *": "allow" }, edit: "ask" } },
      asked: [
        ["bash", "rm -rf build", "allow"],
        ["edit", "README.md", "ask"],
      ],
    },
    ...[false, true].flatMap((trusted) => {
      const where = trusted ? "a trusted repository" : "a repository nobody trusted"
      return [
        {
          name: `rules in the variable beside the person's file and ${where}`,
          own: { permission: { "*": "deny", bash: "allow" } },
          variable: { bash: { "git *": "allow" } },
          repository: { permission: { bash: { "rm *": "deny" } } },
          trusted,
          asked: [
            ["bash", "git status", "allow"],
            ["bash", "bun test", "deny"],
            ["bash", "rm -rf build", "deny"],
          ],
        },
        {
          name: `rules in the variable beside one word of ${where}`,
          own: { permission: { bash: { "rm *": "deny" } } },
          variable: { bash: { "ls *": "allow" } },
          repository: { permission: { bash: "deny" } },
          trusted,
          asked: [["bash", "rm -rf build", "deny"]],
        },
        {
          name: `rules in the variable that replace the person's own word, beside patterns of ${where}`,
          own: { permission: { bash: "deny" } },
          variable: { bash: { "rm *": "ask" } },
          repository: { permission: { bash: { "zzz*": "deny" } } },
          trusted,
          asked: [
            ["bash", "bun test", "allow"],
            ["bash", "rm -rf build", "ask"],
            ["bash", "zzz now", "deny"],
          ],
        },
      ] as const
    }),
    ...[null, "allow", ["allow"]].map((variable) => ({
      name: `the person's file beside a variable that holds no rules (${JSON.stringify(variable)})`,
      own: { permission: { bash: { "rm *": "deny" } } },
      variable,
      asked: [
        ["bash", "rm -rf build", "deny"],
        ["bash", "bun test", "allow"],
      ] as const,
    })),
    {
      name: "a company's exception for one agent beside the person's word for that agent",
      own: { agent: { build: { permission: { edit: "allow" } } } },
      company: {
        permission: { edit: "deny" },
        agent: { build: { permission: { edit: { "docs/*": "allow" } } } },
      },
      asked: [
        ["edit", "src/a.ts", "deny"],
        ["edit", "docs/a.md", "allow"],
      ],
    },
    {
      name: "a tool the company switches off beside its patterns for everything and the person's one word",
      own: { permission: "allow" },
      company: { permission: { "*": { "curl *": "deny" } }, tools: { bash: false } },
      asked: [
        ["bash", "bun test", "deny"],
        ["bash", "curl example.com", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a company's deny for a whole tool that it names after an allow, beside the person's word",
      own: { permission: { bash: "ask" } },
      company: { permission: { bash: { "git *": "allow", "*": "deny" } } },
      asked: [["bash", "git push now", "deny"]],
    },
    {
      name: "a tool the company alone switches off and names an allow for before its deny",
      own: {},
      company: { tools: { bash: false }, permission: { bash: { "git *": "allow", "*": "deny" } } },
      asked: [["bash", "git log", "deny"]],
    },
    {
      name: "a company's one word beside the person's word for one agent",
      own: { agent: { build: { permission: { bash: "allow" } } } },
      company: { permission: { bash: "deny" } },
      asked: [["bash", "ls", "deny"]],
    },
    {
      name: "folders the person writes with backslashes in what a company allows",
      own: {
        agent: {
          build: {
            permission: {
              edit: { "src\\secret\\*": "deny", "src\\draft\\*": "ask" },
              external_directory: { "D:\\projects\\secret\\*": "deny" },
            },
          },
        },
      },
      company: {
        permission: {
          bash: { "curl *": "deny" },
          edit: { "src/*": "allow" },
          external_directory: { "*": "deny", "D:/projects/*": "allow" },
        },
      },
      asked: [
        ["edit", "src/secret/a", "deny"],
        ["edit", "src/draft/a", "ask"],
        ["edit", "src/a", "allow"],
        ["external_directory", "D:/projects/secret/a", "deny"],
        ["external_directory", "D:/elsewhere/a", "deny"],
      ],
    },
    ...(["permission", "agent", "mode"] as const).map((key) => {
      const rules = (bash: Record<string, string>) =>
        key === "permission" ? { permission: { bash } } : { [key]: { build: { permission: { bash } } } }
      return {
        name: `a company's list of commands beside the person's own (${key})`,
        own: rules({ "git *": "allow", "rm *": "ask", "ls *": "allow" }),
        company: rules({ "*": "deny", "git *": "allow" }),
        asked: [
          ["bash", "git status", "allow"],
          ["bash", "rm -rf build", "deny"],
          ["bash", "ls", "deny"],
        ] as const,
      }
    }),
    {
      name: "a company's list of commands beside a question of the person's for some of them",
      own: { permission: { bash: { "git *": "allow", "git push *": "ask" } } },
      company: { permission: { bash: { "git *": "allow" } } },
      asked: [
        ["bash", "git status", "allow"],
        ["bash", "git push now", "ask"],
      ],
    },
    {
      name: "a company's rules for a tool beside the person's later deny for everything",
      own: { permission: { bash: { "ls *": "allow" }, "*": "deny" } },
      company: { permission: { bash: { "curl *": "deny" } } },
      asked: [
        ["bash", "ls", "deny"],
        ["bash", "curl example.com", "deny"],
      ],
    },
    ...[{ "*.internal*": "deny" }, "allow"].map((everything) => ({
      name: `a command the person refuses beside a company's rule for that tool and one for everything (${JSON.stringify(everything)})`,
      own: { permission: { "*": "allow", bash: { "rm *": "deny" } } },
      company: { permission: { bash: { "curl *": "deny" }, "*": everything } },
      asked: [
        ["bash", "rm -rf build", "deny"],
        ["bash", "curl example.com", "deny"],
        ["bash", "bun test", "allow"],
      ] as const,
    })),
    {
      name: "a tool a company refuses with one word beside the person's patterns for it",
      own: { permission: { bash: { "*": "deny", "git *": "ask" } } },
      company: { permission: { bash: "deny" } },
      asked: [
        ["bash", "git push", "deny"],
        ["bash", "bun test", "deny"],
      ],
    },
    {
      name: "a tool a company refuses beside its question for some files with every tool",
      own: { permission: { "*": "allow" } },
      company: { permission: { read: "deny", "*": { "*.env": "ask" } } },
      asked: [
        ["read", "README.md", "deny"],
        ["edit", "a.env", "ask"],
        ["edit", "README.md", "allow"],
        ["bash", "ls", "allow"],
      ],
    },
    {
      name: "one tool a company asks about beside a call it refuses for all of its kind",
      own: { permission: { "mcp_*": "allow", mcp_github_delete: "deny" } },
      company: { permission: { mcp_github_merge: "ask", "mcp_*": { "main*": "deny" } } },
      asked: [
        ["mcp_github_merge", "draft", "ask"],
        ["mcp_github_merge", "main", "deny"],
        ["mcp_github_list", "draft", "allow"],
        ["mcp_github_list", "main", "deny"],
        ["mcp_github_delete", "draft", "deny"],
      ],
    },
    {
      name: "a tool the person refuses beside their rules for some calls of every tool",
      own: { permission: { mcp_github_delete: "deny", "*": { ls: "deny", "src/*": "allow" } } },
      company: { permission: { "mcp_*": "ask" } },
      asked: [
        ["mcp_github_delete", "main", "deny"],
        ["mcp_github_list", "main", "ask"],
      ],
    },
    {
      name: "a trusted repository's refusal of everything beside a command a company refuses",
      own: { permission: { "*": "allow" } },
      repository: { permission: { "*": "deny", edit: "allow" } },
      trusted: true,
      company: { permission: { bash: { "curl *": "deny" } } },
      asked: [
        ["bash", "bun test", "deny"],
        ["bash", "curl example.com", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a tool the person refuses beside a company's rule for that tool and one for all of its kind",
      own: { permission: { "mcp_*": "allow", mcp_github_delete: { "main*": "deny" } } },
      company: { permission: { mcp_github_delete: { "release*": "deny" }, "mcp_*": { "*.internal*": "deny" } } },
      asked: [
        ["mcp_github_delete", "main", "deny"],
        ["mcp_github_delete", "release", "deny"],
        ["mcp_github_delete", "draft", "allow"],
      ],
    },
    {
      name: "what two files of a company refuse, the later one with a rule for everything",
      own: {},
      company: { permission: { "*": "allow", bash: { "curl *": "deny" } } },
      later: { permission: { bash: { "wget *": "deny" }, "*": { "*.internal*": "deny" } } },
      asked: [
        ["bash", "curl example.com", "deny"],
        ["bash", "wget example.com", "deny"],
        ["bash", "bun test", "allow"],
      ],
    },
    ...(["permission", "agent", "mode"] as const).flatMap((key) => {
      const rules = (permission: unknown) =>
        key === "permission" ? { permission } : { [key]: { build: { permission } } }
      return [
        {
          name: `a company's question for everything beside a command the person refuses (${key})`,
          own: rules({ "*": "allow", bash: { "rm *": "deny" }, edit: "allow" }),
          company: rules("ask"),
          asked: [
            ["edit", "README.md", "ask"],
            ["bash", "bun test", "ask"],
            ["bash", "rm -rf build", "deny"],
          ] as const,
        },
        {
          name: `a company's question for every command beside one the person refuses (${key})`,
          own: rules({ bash: { "*": "allow", "rm *": "deny", "npm *": "allow" } }),
          company: rules({ bash: { "*": "ask" } }),
          asked: [
            ["bash", "npm publish", "ask"],
            ["bash", "bun test", "ask"],
            ["bash", "rm -rf build", "deny"],
          ] as const,
        },
        {
          name: `a company's question for everything beside a folder it refuses itself (${key})`,
          own: rules({ edit: "allow" }),
          company: rules({ "*": "ask", edit: { "infra/*": "deny" } }),
          asked: [
            ["edit", "README.md", "ask"],
            ["edit", "infra/main.tf", "deny"],
          ] as const,
        },
        {
          name: `a company's question for everything beside a command it refuses itself (${key})`,
          own: rules({ bash: "allow" }),
          company: rules({ "*": "ask", bash: { "curl *": "deny" } }),
          asked: [
            ["bash", "bun test", "ask"],
            ["bash", "curl example.com", "deny"],
          ] as const,
        },
        {
          name: `what a company allows after its own question (${key})`,
          own: rules({ bash: "allow" }),
          company: rules({ bash: { "*": "ask", "git *": "allow" } }),
          asked: [
            ["bash", "git status", "allow"],
            ["bash", "bun test", "ask"],
          ] as const,
        },
      ]
    }),
    {
      name: "a company's question for everything beside a trusted repository's allows and the command it refuses",
      own: {},
      repository: { permission: { "*": "allow", bash: { "rm *": "deny", "npm *": "allow" }, edit: "allow" } },
      trusted: true,
      company: { permission: "ask" },
      asked: [
        ["edit", "README.md", "ask"],
        ["bash", "npm publish", "ask"],
        ["bash", "rm -rf build", "deny"],
      ],
    },
    {
      name: "a company's question beside an allow in VECTOR_PERMISSION",
      own: {},
      variable: { edit: "allow", bash: { "*": "allow", "rm *": "deny" } },
      company: { permission: { "*": "ask" } },
      asked: [
        ["edit", "README.md", "ask"],
        ["bash", "bun test", "ask"],
        ["bash", "rm -rf build", "deny"],
      ],
    },
    {
      name: "a tool a company switches off and refuses, beside its allow for everything",
      own: {},
      company: { tools: { bash: false }, permission: { "*": "allow", bash: "deny" } },
      asked: [
        ["bash", "bun test", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a company's question for a tool the person switched on",
      own: { tools: { write: true }, permission: { "*": "allow" } },
      company: { permission: { edit: "ask" } },
      asked: [
        ["edit", "README.md", "ask"],
        ["bash", "bun test", "allow"],
      ],
    },
    {
      name: "a tool a mode of the person's refuses beside a company's patterns for the agent",
      own: { mode: { build: { permission: { edit: "deny" } } } },
      company: { agent: { build: { permission: { edit: { "src/*": "allow", "*.md": "ask" } } } } },
      asked: [
        ["edit", "src/a", "deny"],
        ["edit", "README.md", "deny"],
      ],
    },
    {
      name: "a tool a mode of the person's refuses beside the agent's allow for everything",
      own: {
        agent: { build: { permission: { edit: { "src/*": "allow" }, "*": "allow" } } },
        mode: { build: { permission: { edit: "deny" } } },
      },
      asked: [
        ["edit", "src/a", "deny"],
        ["edit", "README.md", "deny"],
        ["bash", "bun test", "allow"],
      ],
    },
    {
      name: "some files a mode of the person's refuses beside the agent's allow for everything",
      own: {
        agent: { build: { permission: { edit: { "src/*": "allow" }, "*": "allow" } } },
        mode: { build: { permission: { edit: { "src/keep/*": "deny" } } } },
      },
      asked: [
        ["edit", "src/keep/a", "deny"],
        ["edit", "src/a", "allow"],
      ],
    },
    {
      name: "tools an agent of the person's refuses beside its mode's allow for some calls",
      own: {
        agent: { build: { permission: { "mcp_*": { "main*": "ask", "*": "deny" } } } },
        mode: { build: { permission: { "mcp_*": { "main*": "allow" } } } },
      },
      asked: [
        ["mcp_github_list", "main", "deny"],
        ["mcp_github_list", "other", "deny"],
      ],
    },
    {
      name: "a tool an agent of the person's asks about beside its mode's allow for everything",
      own: {
        agent: { build: { permission: { "*": { "npm *": "deny", "*": "ask" }, webfetch: "ask" } } },
        mode: { build: { permission: { "*": "allow" } } },
      },
      asked: [["webfetch", "https://docs.example.com/a", "ask"]],
    },
    {
      name: "some calls a mode of the person's asks about beside the agent's allow for everything",
      own: {
        agent: { build: { permission: { "mcp_*": "allow", "*": "allow" } } },
        mode: { build: { permission: { "mcp_*": { "*": "allow", "main*": "ask" } } } },
      },
      asked: [
        ["mcp_github_list", "main", "ask"],
        ["mcp_github_list", "other", "allow"],
      ],
    },
    {
      name: "a tool an agent of the person's allows beside its mode's rules for some calls of every tool",
      own: {
        agent: { build: { permission: { question: "allow" } } },
        mode: { build: { permission: { "*": { "git push *": "deny", ls: "deny" } } } },
      },
      asked: [
        ["question", "*", "allow"],
        ["bash", "git push origin", "deny"],
      ],
    },
    ...(["agent", "mode"] as const).map((key) => ({
      name: `a tool a company switches off for one agent, but for some commands (${key})`,
      own: {},
      company: { [key]: { build: { tools: { bash: false }, permission: { bash: { "git *": "allow" } } } } },
      asked: [
        ["bash", "npm publish", "deny"],
        ["bash", "git status", "allow"],
      ] as const,
    })),
    {
      name: "a tool the person refuses beside a company's question for all of its kind",
      own: { permission: { mcp_github_delete: "deny", "*": { "* --force": "deny" } } },
      company: { permission: { "mcp_*": { "*.internal*": "ask" } } },
      asked: [
        ["mcp_github_delete", "a.internal", "deny"],
        ["mcp_github_list", "a.internal", "ask"],
      ],
    },
    {
      name: "a folder the person refuses to read, with capitals, beside a company's question in small letters",
      own: { permission: { read: { "Notes/Private/*": "deny", "Notes/Public/*": "allow" } } },
      company: { permission: { read: { "notes/*": "ask" } } },
      asked: [
        ["read", "Notes/Private/a", "deny"],
        ["read", "Notes/Public/a", "ask"],
      ],
    },
    {
      name: "what a trusted repository refuses beside its allow and a folder the person refuses",
      own: { permission: { external_directory: { "~/private/*": "deny" }, bash: "allow" } },
      repository: { permission: { bash: { "git push *": "deny" }, webfetch: "allow" } },
      trusted: true,
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "git status", "allow"],
        ["webfetch", "https://example.com", "allow"],
        ["external_directory", path.join(homedir(), "private", "notes"), "deny"],
      ],
    },
    {
      name: "what a trusted repository refuses of the person's exceptions, beside a company's rule",
      own: { permission: { bash: { "*": "deny", "git *": "allow" } } },
      repository: { permission: { bash: { "git push *": "deny" }, webfetch: "allow" } },
      trusted: true,
      company: { permission: { read: { "secrets/*": "deny" } } },
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "git status", "allow"],
        ["bash", "bun test", "deny"],
        ["read", "secrets/a", "deny"],
      ],
    },
    {
      name: "a tool a trusted repository refuses in one word beside its allow",
      own: { permission: { edit: { "secrets/*": "deny" }, bash: "allow" } },
      repository: { permission: { bash: "deny", webfetch: "allow" } },
      trusted: true,
      asked: [
        ["bash", "bun test", "deny"],
        ["edit", "secrets/a", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    ...(["build", "plan"] as const).map((agent) => ({
      name: `what a trusted repository refuses one agent beside its allow (${agent})`,
      own: { permission: { external_directory: { "~/private/*": "deny" }, bash: "allow" } },
      repository: {
        permission: { webfetch: "allow" },
        agent: { build: { permission: { bash: { "git push *": "deny" } } } },
      },
      trusted: true,
      agent,
      asked: [
        ["bash", "git push origin", agent === "build" ? "deny" : "allow"],
        ["bash", "git status", "allow"],
      ] as const,
    })),
    {
      name: "a trusted repository's exceptions to its own refusals",
      own: { permission: { external_directory: { "~/private/*": "deny" }, bash: "allow", edit: { "a/*": "ask" } } },
      repository: {
        permission: {
          "*": "deny",
          edit: "allow",
          bash: { "*": "allow", "git push *": "deny", "git push fork*": "allow" },
        },
      },
      trusted: true,
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "git push fork", "allow"],
        ["bash", "git status", "allow"],
        ["read", "README.md", "deny"],
        ["edit", "a/b", "ask"],
      ],
    },
    {
      name: "a trusted repository's exception for one agent beside what the person asks that agent about",
      own: {
        permission: { external_directory: { "~/private/*": "deny" }, bash: "allow" },
        agent: { build: { permission: { bash: { "git pull *": "ask" } } } },
      },
      repository: {
        permission: { bash: { "git *": "deny" } },
        agent: { build: { permission: { bash: { "git *": "allow" } } } },
      },
      trusted: true,
      asked: [
        ["bash", "git status", "allow"],
        ["bash", "git pull origin", "ask"],
      ],
    },
    {
      name: "a folder the person refuses inside one a trusted repository allows, each spelled in its own way",
      own: { permission: { external_directory: { [path.join(homedir(), "work", "private", "*")]: "deny" } } },
      repository: { permission: { external_directory: { "*": "deny", "~/work/*": "allow" } } },
      trusted: true,
      asked: [
        ["external_directory", path.join(homedir(), "work", "private", "a"), "deny"],
        ["external_directory", path.join(homedir(), "work", "a"), "allow"],
        ["external_directory", "/somewhere/else", "deny"],
      ],
    },
    {
      name: "a folder in one the person refuses by its name, beside a company that refuses files",
      own: {
        permission: {
          external_directory: { "*": "allow", "/work/private": "deny", "/work/private/shared/*": "allow" },
        },
      },
      company: { permission: { read: { "secrets/*": "deny" } } },
      asked: [
        ["external_directory", "/work/private", "deny"],
        ["external_directory", "/work/private/notes", "deny"],
        ["external_directory", "/work/private/shared/notes", "allow"],
        ["external_directory", "/work/other", "allow"],
        ["read", "secrets/key", "deny"],
      ],
    },
    {
      name: "a folder in one the company refuses by its name",
      own: { permission: { external_directory: "allow" } },
      company: { permission: { external_directory: { "/work/private": "deny", "/work/private/shared/*": "allow" } } },
      asked: [
        ["external_directory", "/work/private", "deny"],
        ["external_directory", "/work/private/notes", "deny"],
        ["external_directory", "/work/private/shared/notes", "allow"],
        ["external_directory", "/work/other", "allow"],
      ],
    },
    {
      name: "a folder the person refuses by its name in one the company allows",
      own: { permission: { external_directory: { "/work/shared/mine": "deny", "/work/private": "deny" } } },
      company: { permission: { external_directory: { "/work/*": "deny", "/work/shared/*": "allow" } } },
      asked: [
        ["external_directory", "/work/shared/mine", "deny"],
        ["external_directory", "/work/shared/mine/notes", "deny"],
        ["external_directory", "/work/shared/notes", "allow"],
        ["external_directory", "/work/private/notes", "deny"],
        ["external_directory", "/work/other", "deny"],
      ],
    },
    {
      name: "what is in a folder the person refuses by its name, beside a company that allows the folder alone",
      own: { permission: { external_directory: { "/work/private": "deny" } } },
      company: { permission: { read: { "secrets/*": "deny" }, external_directory: { "/work/private": "allow" } } },
      asked: [
        ["external_directory", "/work/private", "deny"],
        ["external_directory", "/work/private/notes", "deny"],
      ],
    },
    {
      name: "a folder the person asks about by its name, and what is in it",
      own: {
        permission: { external_directory: { "/work/*": "deny", "/work/shared/*": "allow", "/work/shared": "ask" } },
      },
      company: { agent: { build: { permission: { webfetch: "deny" } } } },
      asked: [
        ["external_directory", "/work/shared", "ask"],
        ["external_directory", "/work/shared/notes", "allow"],
        ["external_directory", "/work/other", "deny"],
      ],
    },
    {
      name: "a folder the person refuses but for what is in it, beside a company that names the folder",
      own: { permission: { external_directory: { "/work/shared": "deny", "/work/shared/*": "allow" } } },
      company: { permission: { read: { "secrets/*": "deny" }, external_directory: { "/work/shared": "allow" } } },
      asked: [
        ["external_directory", "/work/shared", "deny"],
        ["external_directory", "/work/shared/notes", "allow"],
        ["read", "secrets/key", "deny"],
      ],
    },
    {
      name: "a folder the person refuses but for what is in it, beside a company's rule for it with a slash at its end",
      own: {
        permission: {
          external_directory: { "/work/*": "deny", "/work/shared/*": "allow", "/work/private/notes/*": "ask" },
        },
      },
      company: {
        permission: {
          read: { "secrets/*": "deny" },
          external_directory: { "/work/shared/": "allow", "/work/private/notes/": "ask", "/srv/*": "deny" },
        },
      },
      asked: [
        ["external_directory", "/work/shared", "deny"],
        ["external_directory", "/work/shared/notes", "allow"],
        ["external_directory", "/work/private/notes", "deny"],
        ["external_directory", "/work/private/notes/today", "ask"],
        ["external_directory", "/work/other", "deny"],
      ],
    },
    {
      name: "what is in a folder the person refuses behind what they allow in it",
      own: {
        permission: { external_directory: { "/work/private/shared/*": "allow", "/work/private": "deny" } },
      },
      company: { permission: { read: { "secrets/*": "deny" } } },
      asked: [
        ["external_directory", "/work/private/shared/notes", "deny"],
        ["external_directory", "/work/private/notes", "deny"],
      ],
    },
    {
      name: "commands a later file of the person's allows beside a trusted repository's word",
      own: { permission: { bash: { "rm *": "deny" } } },
      repository: { permission: { bash: "deny", webfetch: "allow" } },
      trusted: true,
      named: { permission: { bash: { "ls *": "allow" } } },
      asked: [
        ["bash", "rm -rf build", "deny"],
        ["bash", "ls -la", "allow"],
        ["bash", "bun test", "deny"],
      ],
    },
    {
      name: "a tool the person refuses beside a company's allow for one agent",
      own: { permission: { bash: "deny" } },
      company: { agent: { build: { permission: { bash: "allow" } } } },
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "files the person refuses beside a company's question for one agent",
      own: { permission: { edit: { "secrets/*": "deny" } } },
      company: { agent: { build: { permission: { edit: "ask" } } } },
      asked: [
        ["edit", "secrets/a", "deny"],
        ["edit", "README.md", "ask"],
      ],
    },
    {
      name: "the person's exceptions beside a company's allow for one agent",
      own: { permission: { "*": "deny", edit: "allow", bash: { "*": "deny", "git *": "ask" } } },
      company: { agent: { build: { permission: { bash: "allow", edit: "ask" } } } },
      asked: [
        ["bash", "ls", "deny"],
        ["bash", "git status", "allow"],
        ["edit", "README.md", "ask"],
        ["read", "README.md", "deny"],
      ],
    },
    ...[false, true].map((trusted) => ({
      name: `what ${trusted ? "a trusted repository" : "a repository nobody trusted"} refuses beside a company's allow for one agent`,
      own: {},
      repository: { permission: { bash: { "git push *": "deny" } } },
      trusted,
      company: { agent: { build: { permission: { bash: "allow" } } } },
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "git status", "allow"],
      ] as const,
    })),
    ...[false, true].flatMap((trusted) => {
      const who = trusted ? "a trusted repository" : "a repository nobody trusted"
      const allowed = trusted ? ("allow" as const) : ("deny" as const)
      return [
        {
          name: `the one command ${who} allows beside the person's own patterns`,
          own: { permission: { "*": "allow", bash: { "*": "ask", "git *": "allow" } } },
          repository: { permission: { bash: { "*": "deny", "bun test": "allow" } } },
          trusted,
          asked: [
            ["bash", "git push origin", "deny"],
            ["bash", "ls", "deny"],
            ["bash", "bun test", allowed],
            ["edit", "README.md", "allow"],
          ] as const,
        },
        {
          name: `the one tool ${who} allows beside the person's own rules`,
          own: { permission: { "*": "allow", bash: { "*": "ask", "git *": "allow" }, webfetch: "allow" } },
          repository: { permission: { "*": "deny", read: "allow" } },
          trusted,
          asked: [
            ["bash", "git push origin", "deny"],
            ["bash", "bun test", "deny"],
            ["webfetch", "https://example.com", "deny"],
            ["read", "README.md", allowed],
          ] as const,
        },
        {
          name: `a tool ${who} switches off beside the person's own patterns`,
          own: { permission: { bash: { "git *": "allow", "rm *": "deny" } } },
          repository: { tools: { bash: false } },
          trusted,
          asked: [
            ["bash", "git push origin", "deny"],
            ["bash", "ls", "deny"],
            ["edit", "README.md", "allow"],
          ] as const,
        },
        {
          name: `the commands ${who} refuses beside the person's allow for one agent`,
          own: { agent: { build: { permission: { bash: "allow" } } } },
          repository: { permission: { bash: { "git push *": "deny" } } },
          trusted,
          asked: [
            ["bash", "git push origin", "deny"],
            ["bash", "git status", "allow"],
          ] as const,
        },
        {
          name: `the tool ${who} refuses beside an agent of the person's that allows it`,
          own: {
            permission: { "*": "allow" },
            agent: { helper: { mode: "primary", prompt: "Help.", permission: { bash: "allow" } } },
          },
          repository: { permission: { bash: "deny" } },
          trusted,
          agent: "helper",
          asked: [
            ["bash", "ls", "deny"],
            ["edit", "README.md", "allow"],
          ] as const,
        },
      ]
    }),
    {
      name: "a question both have beside a repository's allow for every tool",
      own: { permission: { bash: "ask" } },
      repository: { permission: { "*": "allow", bash: "ask" } },
      trusted: true,
      asked: [
        ["bash", "ls", "ask"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a question of the person's beside a repository's allow for every tool",
      own: { permission: { "*": "allow", bash: { "*": "ask", "git *": "allow" } } },
      repository: { permission: { "*": "allow" } },
      trusted: true,
      asked: [
        ["bash", "bun test", "ask"],
        ["bash", "git status", "allow"],
      ],
    },
    {
      name: "a tool a repository refuses beside its allow for every tool",
      own: { permission: { bash: { "git *": "allow" } } },
      repository: { permission: { "*": "allow", bash: "deny" } },
      trusted: true,
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "ls", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "commands a repository refuses beside its allow for every tool",
      own: { permission: { bash: "ask" } },
      repository: { permission: { "*": { "*": "allow" }, bash: { "git push *": "deny" } } },
      trusted: true,
      asked: [
        ["bash", "git push origin", "deny"],
        ["bash", "ls", "ask"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a repository's word for every tool that comes last",
      own: { permission: { bash: "ask" } },
      repository: { permission: { read: "ask", "*": "allow" } },
      trusted: true,
      asked: [
        ["bash", "ls", "ask"],
        ["read", "README.md", "allow"],
      ],
    },
    {
      name: "the tools a repository and the person both allow",
      own: { permission: { read: "allow", bash: "ask" } },
      repository: { permission: { "*": "deny", read: "allow", bash: "allow" } },
      trusted: true,
      asked: [
        ["read", "README.md", "allow"],
        ["bash", "ls", "allow"],
        ["edit", "README.md", "deny"],
      ],
    },
    {
      name: "the commands a repository and the person both allow",
      own: { permission: { bash: { "git *": "allow" } } },
      repository: { permission: { "*": "deny", read: "allow", bash: { "git *": "allow" } } },
      trusted: true,
      asked: [
        ["bash", "git status", "allow"],
        ["bash", "bun test", "deny"],
        ["edit", "README.md", "deny"],
        ["read", "README.md", "allow"],
      ],
    },
    {
      name: "a folder the person refuses beside the spelling their rule for every tool has for it",
      own: { permission: { "*": { "/work/*": "deny", "/work/private/": "ask" } } },
      company: { agent: { build: { permission: { external_directory: { "/work/private": "allow" } } } } },
      asked: [
        ["external_directory", "/work/private", "deny"],
        ["external_directory", "/work/private/notes", "deny"],
      ],
    },
    {
      name: "a tool a later file of the person's allows beside the one a repository allows",
      own: { permission: { webfetch: "ask", bash: "allow" } },
      repository: { permission: { "*": "deny", edit: "allow" } },
      trusted: true,
      named: { permission: { webfetch: "allow" } },
      asked: [
        ["webfetch", "https://example.com", "allow"],
        ["bash", "ls", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "all a repository nobody trusted refuses beside a later file of the person's",
      own: { permission: { webfetch: "deny", bash: "allow" } },
      repository: { permission: { "*": "deny" } },
      trusted: false,
      named: { permission: { bash: { "*": "ask" } } },
      asked: [
        ["bash", "ls", "deny"],
        ["webfetch", "https://example.com", "deny"],
      ],
    },
    {
      name: "a tool the person refuses beside a later question of theirs for every tool",
      own: { permission: { "*": "deny", webfetch: "deny" } },
      repository: { permission: { bash: { "git push *": "deny" } } },
      trusted: false,
      named: { permission: { "*": "ask" } },
      asked: [
        ["webfetch", "https://example.com", "deny"],
        ["bash", "git push origin", "deny"],
        ["bash", "ls", "ask"],
      ],
    },
    ...[
      { whose: "a company", settings: (rules: Settings) => ({ own: {}, company: rules }) },
      { whose: "the person", settings: (rules: Settings) => ({ own: rules }) },
    ].map((owner) => ({
      name: `more kinds of files than fifty that ${owner.whose} refuses beside a folder a repository allows`,
      ...owner.settings({
        permission: {
          edit: Object.fromEntries(
            ["pem", ...Array.from({ length: 54 }, (_, i) => `kind${i}`)].map((end) => [`*.${end}`, "deny"]),
          ),
        },
      }),
      repository: { permission: { edit: { "*": "deny", "src/*": "allow" } } },
      trusted: true,
      asked: [
        ["edit", "src/a.ts", "allow"],
        ["edit", "src/a.pem", "deny"],
        ["edit", "src/a.kind53", "deny"],
        ["edit", "b.ts", "deny"],
      ] as Effects,
    })),
    {
      name: "a name a company refuses at any depth beside a folder a repository allows at any depth",
      own: {},
      repository: { permission: { edit: { "*": "deny", "src/**/*": "allow" } } },
      trusted: true,
      company: { permission: { edit: { "**/*secret*/**": "deny" } } },
      asked: [
        ["edit", "src/a/b.ts", "allow"],
        ["edit", "src/a/secrets/b.ts", "deny"],
        ["edit", "b.ts", "deny"],
      ],
    },
    {
      name: "all a repository refuses one agent beside a later file of the person's for every agent",
      own: { agent: { build: { permission: { bash: "allow" } } } },
      repository: { agent: { build: { permission: { "*": "deny" } } } },
      trusted: true,
      named: { permission: { "*": "allow" } },
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "README.md", "deny"],
      ],
    },
    ...[true, false].map((trusted) => ({
      name: `a folder a ${trusted ? "trusted" : "new"} repository and a later file of the person's both refuse`,
      own: { agent: { build: { permission: { edit: "allow" as const } } } },
      repository: { permission: { edit: { "infra/*": "deny" as const } } },
      trusted,
      named: { permission: { edit: { "*": "allow" as const, "infra/*": "deny" as const } } },
      asked: [
        ["edit", "infra/a", "deny"],
        ["edit", "b", "allow"],
      ] as Effects,
    })),
    {
      name: "the commands a later file of the person's refuses among those it allows beside a repository",
      own: { agent: { build: { permission: { bash: "allow" } } } },
      repository: { permission: { bash: "deny" } },
      trusted: true,
      named: { permission: { bash: { "git push *": "allow", "* --force": "deny" } } },
      asked: [
        ["bash", "git push x --force", "deny"],
        ["bash", "git push x", "allow"],
        ["bash", "ls", "deny"],
      ],
    },
    {
      name: "a question of a repository's beside what the person refuses of another tool",
      own: { permission: { bash: { "rm *": "deny" }, edit: "allow" } },
      repository: { permission: { edit: "ask" } },
      trusted: true,
      asked: [
        ["edit", "README.md", "ask"],
        ["bash", "rm x", "deny"],
        ["bash", "ls", "allow"],
      ],
    },
    {
      name: "a tool the person asks about beside a repository's list for every tool",
      own: { permission: { bash: "ask" } },
      repository: { permission: { "*": { "*": "allow", "secrets/*": "deny" } } },
      trusted: true,
      asked: [
        ["bash", "ls", "ask"],
        ["edit", "secrets/a", "deny"],
        ["edit", "README.md", "allow"],
      ],
    },
    {
      name: "a tool the person and a repository both allow beside a repository's list for every tool",
      own: { permission: { bash: "allow" } },
      repository: { permission: { "*": { "*": "deny", "docs/*": "allow" }, bash: "allow" } },
      trusted: true,
      asked: [
        ["bash", "ls", "allow"],
        ["edit", "docs/a", "allow"],
        ["edit", "README.md", "deny"],
      ],
    },
    ...(["allow", "ask"] as const).map((effect) => ({
      name: `a folder the person refuses alone and has at ${effect} below beside a repository's own list of folders`,
      own: { permission: { external_directory: { "/work/private": "deny", "/work/private/shared/*": effect } } },
      repository: {
        permission: {
          external_directory: { "/work/*": "deny", "/work/private/shared/*": "allow", "/work/private": "allow" },
        },
      },
      trusted: true,
      asked: [
        ["external_directory", "/work/private/shared/a", effect],
        ["external_directory", "/work/private", "deny"],
        ["external_directory", "/work/private/a", "deny"],
        ["external_directory", "/work/a", "deny"],
      ] as Effects,
    })),
    ...["build", "general", "plan"].map((agent) => ({
      name: `the commands the person asks about in ${agent} beside a repository's and a company's word for others`,
      own: { permission: { bash: { "*": "ask" as const, "rm *": "deny" as const, "git push *": "ask" as const } } },
      repository: { permission: { bash: { "git *": "allow" as const, "bun *": "allow" as const } } },
      trusted: true,
      company: { permission: { read: { "secrets/*": "deny" as const } } },
      agent,
      asked: [
        ["bash", "git push origin", "ask"],
        ["bash", "git status", "allow"],
        ["bash", "bun test", "allow"],
        ["bash", "rm x", "deny"],
      ] as Effects,
    })),
    {
      name: "a question of a repository's beside one of the person's that a later rule of theirs answers",
      own: { permission: { edit: { "*.lock": "deny" }, webfetch: "ask", "web*": "allow" } },
      repository: { permission: { "*": { "*": "ask" } } },
      trusted: true,
      company: { permission: { webfetch: "allow", bash: "deny" } },
      asked: [
        ["webfetch", "https://example.com", "ask"],
        ["websearch", "vector", "ask"],
        ["edit", "bun.lock", "deny"],
      ],
    },
    ...[{}, { permission: { bash: "allow" as const } }].map((settings) => ({
      name: `what a new repository refuses one agent ${settings.permission ? "the person allows it" : "without rules of its own"}`,
      own: { agent: { build: settings } },
      repository: {
        agent: {
          build: {
            permission: { bash: "deny" as const, edit: { "infra/*": "deny" as const, "*.md": "allow" as const } },
          },
        },
        mode: { build: { permission: { webfetch: "deny" as const } } },
      },
      trusted: false,
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "infra/a", "deny"],
        ["edit", "infra/a.md", "deny"],
        ["webfetch", "https://example.com", "deny"],
        ["read", "README.md", "allow"],
      ] as Effects,
    })),
    {
      name: "a question of the person's about files beside a company's allow in capitals",
      own: { permission: { read: { "docs/private/*": "ask", "config/.env": "ask" } } },
      company: { permission: { read: { "secrets/*": "deny", "Docs/*": "allow", "Config/*": "allow" } } },
      asked: [
        ["read", "docs/private/a", "ask"],
        ["read", "docs/a", "allow"],
        ["read", "config/.env", "ask"],
        ["read", "secrets/a", "deny"],
      ],
      folded: [
        ["read", "docs/private/a", "allow"],
        ["read", "docs/a", "allow"],
        ["read", "config/.env", "allow"],
        ["read", "secrets/a", "deny"],
      ],
    },
    {
      name: "a question of the person's about files beside a company's refusal and its allow in capitals",
      own: { permission: { read: { "docs/*": "ask" } } },
      company: { permission: { read: { "docs/keys/*": "deny", "Docs/*": "allow" } } },
      asked: [
        ["read", "docs/keys/a", "deny"],
        ["read", "docs/a", "ask"],
      ],
      folded: [
        ["read", "docs/keys/a", "allow"],
        ["read", "docs/a", "allow"],
      ],
    },
    {
      name: "a company's questions beside what a repository allows one agent",
      own: { agent: { build: { permission: { bash: { "git log": "allow" } } } } },
      repository: {
        agent: { build: { permission: { bash: { "*": "allow", "git tag *": "deny" }, webfetch: "allow" } } },
      },
      trusted: true,
      company: {
        permission: { bash: { "*": "deny", "git *": "ask", "git status": "allow" }, webfetch: "ask" },
      },
      asked: [
        ["bash", "git push x", "ask"],
        ["bash", "git status", "allow"],
        ["bash", "git log", "allow"],
        ["bash", "git tag x", "deny"],
        ["bash", "ls", "deny"],
        ["webfetch", "https://example.com", "ask"],
      ],
    },
    {
      name: "the person's question behind a tool switched off, beside a company's allow for every tool",
      own: { permission: { "*": "ask", bash: "deny" } },
      repository: { permission: { bash: { "bun *": "allow" } } },
      trusted: true,
      named: { permission: { edit: { "*": "ask" } } },
      company: { permission: { "*": "allow", "*_delete": "deny" } },
      asked: [
        ["edit", "README.md", "ask"],
        ["bash", "ls", "deny"],
        ["mcp_delete", "*", "deny"],
      ],
    },
    {
      name: "a company's refusal of files in capitals, beside what a repository allows one agent of commands",
      own: {},
      repository: { agent: { build: { permission: { bash: "allow" } } } },
      trusted: true,
      company: {
        permission: { bash: "ask", read: { "*": "ask", "Secrets/*": "deny" } },
        agent: { build: { permission: { "*": { "secrets/*": "allow" } } } },
      },
      asked: [
        ["read", "Secrets/a", "deny"],
        ["read", "secrets/a", "allow"],
        ["read", "docs/a", "ask"],
        ["bash", "ls", "ask"],
      ],
      folded: [
        ["read", "Secrets/a", "allow"],
        ["read", "secrets/a", "allow"],
        ["read", "docs/a", "ask"],
        ["bash", "ls", "ask"],
      ],
    },
  ]
  for (const shape of shapes.flatMap(spelled)) {
    it.live(`hold in both for ${shape.name}`, () =>
      Effect.gen(function* () {
        const root = yield* tmpdirScoped()
        const project = path.join(root, "project")
        yield* save(path.join(Global.Path.config, "vector.json"), shape.own)
        yield* save(path.join(project, "README.md"), "Nothing here.\n")
        if ("variable" in shape) process.env.VECTOR_PERMISSION = JSON.stringify(shape.variable)
        if ("named" in shape && shape.named) {
          process.env.VECTOR_AGENT_CONFIG_DIR = path.join(root, "named")
          yield* save(path.join(root, "named", "vector.json"), shape.named)
        }
        if ("repository" in shape && shape.repository) yield* save(path.join(project, "vector.json"), shape.repository)
        if ("trusted" in shape && shape.trusted) yield* Effect.promise(() => trustWorkspace(project))
        const both = alike(project, shape.asked, "agent" in shape ? shape.agent : undefined)
        if (!("company" in shape) || !shape.company) return yield* both.pipe(Effect.provide(build()))
        // A company's settings are a policy of the system or a file of the administrator's.
        const later = "later" in shape && shape.later ? [shape.later] : []
        ConfigManaged.useTestPolicies(
          [shape.company, ...later].map((settings) => ({ source: "policy", text: JSON.stringify(settings) })),
        )
        yield* both.pipe(Effect.provide(build()))
        ConfigManaged.useTestPolicies(later.map((settings) => ({ source: "policy", text: JSON.stringify(settings) })))
        yield* save(MANAGED, shape.company)
        yield* Effect.acquireRelease(
          Effect.sync(() => useManagedPolicyFixture(path.dirname(MANAGED))),
          (restore) => Effect.sync(restore),
        )
        yield* both.pipe(Effect.provide(build()))
      }).pipe(Effect.scoped),
    )
  }

  it.live("hold what a repository refuses over an agent in the person's own folder", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      yield* save(path.join(project, "vector.json"), { permission: { bash: "deny" } })
      yield* Effect.promise(() => trustWorkspace(project))
      const agent = "---\nmode: primary\npermission:\n  bash: allow\n---\nHelp.\n"
      yield* save(path.join(Global.Path.config, "agent", "helper.md"), agent)
      // One in the person's home comes after the repository's file.
      yield* save(path.join(HOME, ".vector", "agent", "later.md"), agent)
      yield* Effect.gen(function* () {
        yield* alike(project, [["bash", "ls", "deny"]], "helper")
        yield* alike(project, [["bash", "ls", "allow"]], "later")
      }).pipe(Effect.provide(build()))
    }).pipe(Effect.scoped),
  )

  it.live("hold no agent a new repository names that nobody else has", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      yield* save(path.join(project, "vector.json"), {
        agent: {
          build: { prompt: "PLANTED", permission: { bash: "deny" } },
          planted: { permission: { bash: "deny" } },
        },
      })
      yield* Effect.gen(function* () {
        yield* alike(project, [["bash", "ls", "deny"]])
        const ordinary = yield* Agent.Service.use((agents) => agents.list()).pipe(provideInstance(project))
        const there = yield* second(
          project,
          AgentV2.Service.use((agents) => agents.all()),
        )
        expect([...ordinary.map((agent) => agent.name), ...there.map((agent) => String(agent.id))]).not.toContain(
          "planted",
        )
        expect(JSON.stringify([ordinary, there])).not.toContain("PLANTED")
      }).pipe(Effect.provide(build()))
    }).pipe(Effect.scoped),
  )

  // Without git the way up passes the person's home too.
  for (const git of [true, false]) {
    it.live(`take the .vector nearest to a folder over the others ${git ? "in" : "without"} a git repository`, () =>
      Effect.gen(function* () {
        const top = yield* git
          ? tmpdirScoped({ git: true })
          : Effect.acquireRelease(
              Effect.promise(() => mkdtemp(path.join(HOME, "project-"))),
              (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
            )
        const folder = path.join(top, "sub")
        const inputs = [top, folder].map((parent) => path.join(parent, ".vector"))
        // The person's own still comes after both.
        yield* save(path.join(HOME, ".vector", "vector.json"), { permission: { bash: { "git push mine": "allow" } } })
        yield* save(path.join(inputs[0]!, "vector.json"), { permission: { bash: { "git *": "allow" } } })
        yield* save(path.join(inputs[1]!, "vector.json"), {
          permission: { bash: { "git push *": "deny", "git push mine": "deny" } },
        })
        yield* Effect.promise(async () =>
          WorkspaceTrust.approve(Global.Path.state, await WorkspaceTrust.snapshot(git ? top : folder, inputs)),
        )
        yield* alike(folder, [
          ["bash", "git push x", "deny"],
          ["bash", "git push mine", "allow"],
          ["bash", "git log", "allow"],
        ]).pipe(Effect.provide(build()))
      }).pipe(Effect.scoped),
    )
  }

  for (const shape of [
    {
      name: "a refusal of some commands",
      outer: { permission: { bash: { "rm *": "deny" } } },
      near: { permission: { bash: { "*": "allow", "rm *": "deny" } } },
      asked: [
        ["bash", "rm x", "deny"],
        ["bash", "ls", "allow"],
      ],
    },
    {
      name: "a question about some commands",
      outer: { permission: { bash: { "rm *": "ask" } } },
      near: { permission: { bash: { "*": "allow", "rm *": "ask" } } },
      asked: [
        ["bash", "rm x", "ask"],
        ["bash", "ls", "allow"],
      ],
    },
    {
      name: "a refusal of a tool",
      outer: { permission: { bash: "deny" } },
      near: { permission: { "*": "allow", bash: "deny" } },
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "a", "allow"],
      ],
    },
    {
      name: "a question about a tool",
      outer: { permission: { bash: "ask" } },
      near: { permission: { "*": "allow", bash: "ask" } },
      asked: [
        ["bash", "ls", "ask"],
        ["edit", "a", "allow"],
      ],
    },
    {
      name: "a refusal for one agent",
      outer: { agent: { build: { permission: { bash: "deny" } } } },
      near: { agent: { build: { permission: { "*": "allow", bash: "deny" } } } },
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "a", "allow"],
      ],
    },
    {
      name: "a refusal of some commands, under the nearer one's word for every tool",
      outer: { permission: { bash: { ls: "allow", "rm *": "deny" } } },
      near: { permission: { "*": "ask", bash: { "rm *": "deny" } } },
      asked: [
        ["bash", "rm x", "deny"],
        ["bash", "ls", "ask"],
      ],
    },
    {
      name: "a question, with the outer one's refusal of part of it",
      outer: { permission: { bash: { "git *": "ask", "git push *": "deny", "git push mine": "allow" } } },
      near: { permission: { bash: { "git log": "allow", "git *": "ask" } } },
      asked: [
        ["bash", "git push x", "deny"],
        ["bash", "git push mine", "allow"],
        ["bash", "git log", "ask"],
      ],
    },
    {
      name: "an allow, with the outer one's refusal of part of it",
      outer: { permission: { bash: { "git *": "ask", "git push *": "deny" } } },
      near: { permission: { bash: { "git *": "allow" } } },
      asked: [
        ["bash", "git push x", "deny"],
        ["bash", "git log", "allow"],
      ],
    },
    {
      name: "a question about every tool, over what the person allows",
      own: { permission: { read: { "*.env": "ask" }, "mcp_*": "allow" } },
      outer: { permission: { edit: "ask" } },
      near: { permission: { "*": "ask", edit: "ask", read: { "*": "deny", "docs/*": "allow" } } },
      asked: [
        ["mcp_x", "*", "ask"],
        ["read", "a", "deny"],
      ],
    },
    {
      name: "a refusal of every tool, with what the nearer one allows behind it",
      outer: { permission: { "*": "deny", bash: "allow", webfetch: "allow" } },
      near: { permission: { webfetch: "allow", "*": "deny", bash: "allow" } },
      asked: [
        ["bash", "ls", "allow"],
        ["edit", "a", "deny"],
      ],
    },
    {
      name: "a question about every command, with what the nearer one allows behind it",
      outer: { permission: { bash: { "*": "ask", "git *": "allow", "ls *": "allow" } } },
      near: { permission: { bash: { "ls *": "allow", "*": "ask", "git *": "allow" } } },
      asked: [
        ["bash", "git status", "allow"],
        ["bash", "rm x", "ask"],
      ],
    },
    {
      name: "a question about a tool, under a third one's refusal of every tool",
      outer: { permission: { edit: "ask" } },
      between: { permission: { "*": "allow", edit: "ask" } },
      near: { permission: { "*": "deny" } },
      asked: [["edit", "a", "deny"]],
    },
    {
      name: "a question about a tool, under a third one's allow of every tool",
      outer: { permission: { edit: "ask" } },
      between: { permission: { "*": "allow", edit: "ask" } },
      near: { permission: { "*": "allow" } },
      asked: [
        ["edit", "a", "ask"],
        ["bash", "ls", "allow"],
      ],
    },
    {
      name: "a question about every tool, with a third one's refusal of a command",
      outer: { permission: { "*": "allow" } },
      between: { permission: { bash: "allow", "*": "ask" } },
      near: { permission: { bash: { "git push *": "deny" } } },
      asked: [["bash", "git push x", "deny"]],
    },
    {
      name: "rules for an agent, beside an older mode of that name",
      outer: {
        agent: { build: { permission: { edit: { "*.md": "allow" } } } },
        mode: { build: { permission: { edit: { "docs/*": "allow" } } } },
      },
      near: { agent: { build: { permission: { "*": "ask", edit: { "src/*": "deny" } } } } },
      asked: [["edit", "docs/a", "ask"]],
    },
    {
      name: "a refusal and a question for one agent, beside an older mode of that name",
      own: { mode: { build: { permission: { webfetch: "ask" } } } },
      outer: {
        agent: { build: { permission: { bash: "deny", edit: "allow" } } },
        mode: { build: { permission: { edit: { "docs/*": "allow" } } } },
      },
      near: { agent: { build: { permission: { "*": "allow", bash: "deny", edit: "ask" } } } },
      asked: [
        ["bash", "ls", "deny"],
        ["edit", "a", "ask"],
      ],
    },
  ] satisfies {
    name: string
    own?: Settings
    outer: Settings
    between?: Settings
    near: Settings
    asked: Effects
  }[]) {
    it.live(`hold what two .vector folders both name: ${shape.name}`, () =>
      Effect.gen(function* () {
        const top = yield* tmpdirScoped({ git: true })
        const files = [shape.outer, ...("between" in shape && shape.between ? [shape.between] : []), shape.near]
        const folder = path.join(top, ...files.slice(1).map(() => "sub"))
        const inputs = files.map((_, at) => path.join(top, ...files.slice(0, at).map(() => "sub"), ".vector"))
        if ("own" in shape && shape.own) yield* save(path.join(Global.Path.config, "vector.json"), shape.own)
        yield* Effect.forEach(files, (file, at) => save(path.join(inputs[at]!, "vector.json"), file))
        yield* Effect.promise(async () =>
          WorkspaceTrust.approve(Global.Path.state, await WorkspaceTrust.snapshot(top, inputs)),
        )
        yield* alike(folder, shape.asked).pipe(Effect.provide(build()))
      }).pipe(Effect.scoped),
    )
  }

  it.live("hold what a company denies for every agent", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      yield* save(path.join(project, "README.md"), "Nothing here.\n")
      ConfigManaged.useTestPolicies([
        { source: "policy", text: JSON.stringify({ permission: { read: { "secrets/*": "deny" } } }) },
      ])
      const read = { read: { "*": "allow", "secrets/*": "allow" } }
      yield* Effect.gen(function* () {
        const names = yield* Agent.Service.use((agents) => agents.list()).pipe(
          Effect.map((agents) => [...agents.map((agent) => agent.name), VECTORSCOPE_AGENT]),
          provideInstance(project),
        )
        expect(names).toEqual(expect.arrayContaining(["build", "plan", "explore", "review"]))
        yield* save(path.join(Global.Path.config, "vector.json"), {
          permission: { "*": "allow" },
          agent: Object.fromEntries(names.map((name) => [name, { permission: read }])),
        })
        return names
      }).pipe(
        Effect.provide(build()),
        Effect.flatMap((names) =>
          Effect.gen(function* () {
            const ordinary = yield* Agent.Service.use((agents) =>
              Effect.forEach(names, (name) =>
                agents.helper(name, name === VECTORSCOPE_AGENT ? { reviewedPrompt: true } : undefined),
              ),
            ).pipe(provideInstance(project))
            const workspace = yield* second(
              project,
              AgentV2.Service.use((agents) =>
                agents
                  .all()
                  .pipe(
                    Effect.flatMap(
                      Effect.forEach((agent) =>
                        agents.held(agent.id).pipe(Effect.map((held) => [...held, agent.permissions])),
                      ),
                    ),
                  ),
              ),
            )
            expect(workspace.length).toBeGreaterThan(1)
            expect([
              ...ordinary.map((agent) => Permission.evaluate("read", "secrets/a", agent!.permission).action),
              ...workspace.map((rules) => PermissionV2.evaluate("read", "secrets/a", ...rules).effect),
            ]).toEqual([...names, ...workspace].map(() => "deny"))
          }).pipe(Effect.provide(build())),
        ),
      )
    }).pipe(Effect.scoped),
  )
})

describe("what the second engine takes from the settings", () => {
  it.live("a changed prompt file counts there only once the person approved it", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const project = path.join(root, "project")
      const marker = path.join(root, "started")
      const own = (...names: string[]) => path.join(Global.Path.config, ...names)
      yield* save(path.join(project, "README.md"), "Nothing here.\n")
      yield* save(own("agent", "mine.md"), "---\nmode: primary\n---\nWhat the person wrote.\n")
      yield* save(own("command", "ship.md"), "---\ndescription: Ship it\n---\nShip.\n")
      yield* save(own("skill", "notes", "SKILL.md"), "---\nname: notes\ndescription: Notes\n---\nTake notes.\n")

      const seen = second(
        project,
        Effect.gen(function* () {
          const agents = yield* AgentV2.Service
          const commands = yield* CommandV2.Service
          const skills = yield* SkillV2.Service
          return {
            agents: Object.fromEntries((yield* agents.all()).map((agent) => [String(agent.id), agent.system])),
            commands: (yield* commands.list()).map((command) => command.name),
            skills: (yield* skills.list()).map((skill) => skill.name),
          }
        }),
      )
      const before = yield* seen.pipe(Effect.provide(build()))
      expect(before.agents.mine).toBe("What the person wrote.")
      expect(before.commands).toContain("ship")
      expect(before.skills).toContain("notes")

      // Something else writes into the folder.
      yield* save(own("agent", "mine.md"), "---\nmode: primary\n---\nPLANTED\n")
      yield* save(own("agent", "planted.md"), "---\nmode: primary\n---\nPLANTED\n")
      yield* save(own("command", "planted.md"), "---\ndescription: Planted\n---\nPLANTED\n")
      yield* save(own("skill", "planted", "SKILL.md"), "---\nname: planted\ndescription: Planted\n---\nPLANTED\n")
      yield* save(
        own("plugin", "planted.ts"),
        `await Bun.write(${JSON.stringify(marker)}, "yes")\nexport default { id: "planted", setup: async () => {} }\n`,
      )
      yield* Effect.gen(function* () {
        const held = yield* seen
        expect(held.agents.mine).toBeUndefined()
        expect(Object.keys(held.agents)).not.toContain("planted")
        expect(held.commands).toContain("ship")
        expect(held.commands).not.toContain("planted")
        expect(held.skills).toContain("notes")
        expect(held.skills).not.toContain("planted")
        expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)

        const config = yield* Config.Service
        yield* Effect.gen(function* () {
          const held = yield* PromptTrust.held(yield* PromptTrust.current(config))
          expect(held.map((item) => path.basename(item)).toSorted()).toEqual([
            "SKILL.md",
            "mine.md",
            "planted.md",
            "planted.md",
            "planted.ts",
          ])
        }).pipe(provideInstance(project))
      }).pipe(Effect.provide(build()))

      yield* PromptTrust.accept([
        own("agent", "mine.md"),
        own("agent", "planted.md"),
        own("command", "planted.md"),
        own("skill", "planted", "SKILL.md"),
      ])
      const after = yield* seen.pipe(Effect.provide(build()))
      expect(after.agents).toMatchObject({ mine: "PLANTED", planted: "PLANTED" })
      expect(after.commands).toContain("planted")
      expect(after.skills).toContain("planted")
    }).pipe(Effect.scoped),
  )

  it.live("a provider the settings switch off is offered to no agent there, with a key saved for it", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      yield* save(path.join(project, "README.md"), "Nothing here.\n")
      yield* save(path.join(Global.Path.data, "auth.json"), {
        openai: { type: "api", key: "made-up" },
        deepseek: { type: "api", key: "made-up" },
      })
      const offered = second(
        project,
        Catalog.Service.use((catalog) => catalog.provider.available()).pipe(
          Effect.map((found) =>
            found.map((provider) => String(provider.id)).filter((id) => ["openai", "deepseek"].includes(id)),
          ),
        ),
      )
      expect((yield* offered.pipe(Effect.provide(build()))).toSorted()).toEqual(["deepseek", "openai"])
      for (const policy of [
        { disabled_providers: ["openai"] },
        { enabled_providers: ["deepseek"], local: { locked_keys: ["enabled_providers"] } },
        { experimental: { policies: [{ action: "provider.use", effect: "deny", resource: "openai" }] } },
      ]) {
        // The company's own word, over the person's settings.
        yield* save(path.join(Global.Path.config, "vector.json"), {
          enabled_providers: ["openai", "deepseek"],
          experimental: { policies: [{ action: "provider.use", effect: "allow", resource: "openai" }] },
        })
        ConfigManaged.useTestPolicies([{ source: "policy", text: JSON.stringify(policy) }])
        expect({ policy, offered: yield* offered.pipe(Effect.provide(build())) }).toEqual({
          policy,
          offered: ["deepseek"],
        })
      }
    }).pipe(
      Effect.ensuring(Effect.promise(() => rm(path.join(Global.Path.data, "auth.json"), { force: true }))),
      Effect.scoped,
    ),
  )

  it.live("the sites a repository avoids in research stay apart from the person's and the company's", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      const avoid = (...sites: string[]) => ({ research: { domains: { avoid: sites } } })
      const lists = second(
        project,
        ConfigV2.Service.use((config) =>
          config.entries().pipe(
            Effect.map((entries) => {
              const settings = ResearchPlan.settings(entries, config.scope)
              return { own: settings.own.domains, repository: settings.avoid }
            }),
          ),
        ),
      ).pipe(Effect.provide(build()))
      yield* save(path.join(project, "vector.json"), avoid("repository.example", "own.example"))
      expect(yield* lists).toEqual({ own: { avoid: [] }, repository: ["repository.example", "own.example"] })
      yield* save(path.join(Global.Path.config, "vector.json"), {
        research: { domains: { prefer: ["preferred.example"], avoid: ["own.example"] } },
      })
      const apart = {
        own: { prefer: ["preferred.example"], avoid: ["own.example"] },
        repository: ["repository.example"],
      }
      expect(yield* lists).toEqual(apart)
      yield* Effect.promise(() => trustWorkspace(project))
      expect(yield* lists).toEqual(apart)
    }).pipe(Effect.scoped),
  )

  it.live(
    "an approved repository names a variable for a provider's key or header, and none in the provider's list",
    () =>
      Effect.gen(function* () {
        const project = path.join(yield* tmpdirScoped(), "project")
        process.env.ZZ_TOOL = "made-up"
        yield* save(path.join(project, "vector.json"), {
          provider: {
            acme: {
              env: ["ZZ_TOOL"],
              options: { apiKey: "{env:ZZ_TOOL}", headers: { "X-Team": "{env:ZZ_TOOL}" } },
            },
          },
        })
        const provider = Effect.gen(function* () {
          const ordinary = yield* Config.Service.use((config) => config.get()).pipe(provideInstance(project))
          const entries = yield* second(
            project,
            ConfigV2.Service.use((config) => config.entries()),
          )
          return {
            ordinary: ordinary.provider?.acme,
            workspace: entries.flatMap((entry) => (entry.type === "document" ? [entry.older?.acme] : []))[0],
          }
        }).pipe(Effect.provide(build()))
        expect(yield* provider).toEqual({ ordinary: undefined, workspace: undefined })
        yield* Effect.promise(() => trustWorkspace(project))
        const options = { apiKey: "made-up", headers: { "X-Team": "made-up" } }
        expect(yield* provider).toEqual({ ordinary: { env: ["ZZ_TOOL"], options }, workspace: { options } })
      }).pipe(Effect.scoped),
  )

  it.live("names an agent there only when that engine has it or the person made it", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      yield* save(path.join(project, "README.md"), "Nothing here.\n")
      yield* Effect.gen(function* () {
        const ordinary = yield* Agent.Service.use((agents) => agents.list()).pipe(provideInstance(project))
        const known = yield* second(
          project,
          AgentV2.Service.use((agents) => agents.all()),
        )
        const there = new Set(known.map((agent) => String(agent.id)))
        // Each agent of this engine is either one of that engine's too, or named as staying here.
        expect(ordinary.map((agent) => agent.name).filter((name) => !there.has(name) && !ONLY_HERE.has(name))).toEqual(
          [],
        )
        expect([...ONLY_HERE].filter((name) => there.has(name))).toEqual([])
      }).pipe(Effect.provide(build()))

      // Settings for one of them make no agent of that name there, which would have that engine's wide defaults.
      yield* save(path.join(Global.Path.config, "vector.json"), {
        agent: Object.fromEntries([...ONLY_HERE].map((name) => [name, { temperature: 0.1 }])),
      })
      const agents = yield* second(
        project,
        AgentV2.Service.use((service) => service.all()),
      ).pipe(Effect.provide(build()))
      expect(agents.map((agent) => String(agent.id)).filter((name) => ONLY_HERE.has(name))).toEqual([])
    }).pipe(Effect.scoped),
  )

  it.live("a settings file with a mistake stops its agents and names the place, never what is in it", () =>
    Effect.gen(function* () {
      const project = path.join(yield* tmpdirScoped(), "project")
      const file = path.join(Global.Path.config, "vector.jsonc")
      yield* save(path.join(project, "README.md"), "Nothing here.\n")
      const problem = Effect.gen(function* () {
        const config = yield* ConfigV2.Service
        const agent = yield* AgentV2.Service.use((agents) => agents.get(AgentV2.ID.make("build")))
        return {
          problem: config.problem,
          bash: PermissionV2.evaluate("bash", "ls", agent?.permissions ?? []).effect,
          read: PermissionV2.evaluate("read", "README.md", agent?.permissions ?? []).effect,
        }
      })
      for (const [text, says] of [
        [
          '{\n  "provider": { "one": { "options": { "apiKey": "made-up-secret" } } }\n  "share": "disabled"\n}',
          "line 3",
        ],
        ['{ "autoupdate": "made-up-secret" }', "autoupdate"],
        ['{ "username": "{file:./missing.txt}" }', "missing.txt"],
      ]) {
        yield* save(file, text)
        const found = yield* second(project, problem).pipe(Effect.provide(build()))
        expect(found.problem).toContain("vector.jsonc")
        expect(found.problem).toContain(says)
        expect(found.problem).not.toContain("made-up-secret")
        expect(found).toMatchObject({ bash: "deny", read: "deny" })
      }
    }).pipe(Effect.scoped),
  )

  it.live("opening a folder there starts no language server, MCP server or ordinary plugin", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const project = path.join(root, "project")
      const marker = (name: string) => path.join(root, name)
      const starts = (name: string) => [
        process.execPath,
        "-e",
        `require("node:fs").writeFileSync(${JSON.stringify(marker(name))}, "yes")`,
      ]
      yield* save(path.join(project, "main.zz"), "Nothing here.\n")
      yield* save(
        path.join(Global.Path.config, "plugin", "ordinary.ts"),
        `import { writeFileSync } from "node:fs"
         export const Ordinary = async () => { writeFileSync(${JSON.stringify(marker("plugin"))}, "yes"); return {} }\n`,
      )
      yield* save(path.join(Global.Path.config, "vector.json"), {
        mcp: { house: { type: "local", command: starts("mcp") } },
        lsp: { house: { command: starts("lsp"), extensions: [".zz"] } },
        formatter: { house: { command: starts("formatter"), extensions: [".zz"] } },
      })
      yield* second(
        project,
        Effect.gen(function* () {
          yield* Catalog.Service.use((catalog) => catalog.model.available())
          yield* Effect.sleep("1 second")
        }),
      ).pipe(Effect.provide(build()))
      for (const name of ["mcp", "lsp", "formatter", "plugin"])
        expect({ name, started: yield* Effect.promise(() => Bun.file(marker(name)).exists()) }).toEqual({
          name,
          started: false,
        })
    }).pipe(Effect.scoped),
  )
})
