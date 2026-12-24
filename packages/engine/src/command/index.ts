import { LayerNode } from "@vectordevai/core/effect/layer-node"
import path from "path"
import { InstanceState } from "@/effect/instance-state"
import { EffectBridge } from "@/effect/bridge"
import type { InstanceContext } from "@/project/instance-context"
import { Effect, Layer, Context, Schema, SynchronizedRef } from "effect"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ReviewMcp } from "@/review/mcp"
import { MCP } from "../mcp"
import { Skill } from "../skill"
import { Global } from "@vectordevai/core/global"
import PROMPT_INITIALIZE from "./template/initialize.txt"
import PROMPT_REVIEW from "./template/review.txt"
import PROMPT_VECTORSCOPE from "./template/vectorscope.txt"
import { LegacyEvent } from "@vectordevai/schema/legacy-event"
import { TaskSize } from "@vectordevai/schema/task-size"

type State = {
  /** The MCP servers connected when the commands were read, by name. */
  clients: Effect.Success<ReturnType<MCP.Interface["clients"]>>
  commands: Record<string, Info>
}

export const Event = {
  Executed: LegacyEvent.CommandExecuted,
}

export const Info = Schema.Struct({
  name: Schema.String,
  description: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  source: Schema.optional(Schema.Literals(["command", "mcp", "skill"])),
  // Some command templates are lazy promises from MCP prompt resolution.
  template: Schema.Unknown,
  subtask: Schema.optional(Schema.Boolean),
  // How much harness the command's run gets; when unset, it is Standard unless the user's arguments ask for Thorough.
  size: Schema.optional(TaskSize.Tier),
  hints: Schema.Array(Schema.String),
}).annotate({ identifier: "Command" })

export type Info = Omit<Schema.Schema.Type<typeof Info>, "template"> & {
  template: Promise<string> | string
  /** A skill pulled from a skills URL: its text came from the web. */
  remote?: boolean
  /** A command whose template the repository wrote. */
  repository?: boolean
}

export function hints(template: string) {
  const result: string[] = []
  const numbered = template.match(/\$\d+/g)
  if (numbered) {
    for (const match of [...new Set(numbered)].sort()) result.push(match)
  }
  if (template.includes("$ARGUMENTS")) result.push("$ARGUMENTS")
  return result
}

export const Default = {
  INIT: "init",
  REVIEW: "review",
  VECTORSCOPE: "vectorscope",
} as const

export interface Interface {
  readonly get: (name: string, internal?: string) => Effect.Effect<Info | undefined>
  readonly list: (internal?: string) => Effect.Effect<Info[]>
}

export class Service extends Context.Service<Service, Interface>()("@vector/Command") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const mcp = yield* MCP.Service
    const skill = yield* Skill.Service
    const global = yield* Global.Service
    const flags = yield* RuntimeFlags.Service

    const init = Effect.fn("Command.state")(function* (ctx: InstanceContext, restricted = false) {
      const cfg = yield* config.get()
      const repository = yield* config.repositoryCommands()
      const bridge = yield* EffectBridge.make()
      const commands: Record<string, Info> = {}

      commands[Default.INIT] = {
        name: Default.INIT,
        description: "guided AGENTS.md setup",
        source: "command",
        get template() {
          return PROMPT_INITIALIZE.replace("${path}", ctx.worktree)
        },
        hints: hints(PROMPT_INITIALIZE),
      }
      commands[Default.REVIEW] = {
        name: Default.REVIEW,
        description: "review changes [commit|branch|pr], defaults to uncommitted",
        source: "command",
        get template() {
          return PROMPT_REVIEW.replace("${path}", ctx.worktree)
        },
        subtask: true,
        hints: hints(PROMPT_REVIEW),
      }
      // Connected tools: asks the build agent to hand a review to VectorScope with the connect tool. Never a subtask,
      // since a subagent cannot call connect, and sized Work, since reviews run on Work and Thorough requests.
      if (flags.experimentalConnect)
        commands[Default.VECTORSCOPE] = {
          name: Default.VECTORSCOPE,
          description: "review changes with VectorScope [uncommitted|staged|branch <base>], defaults to uncommitted",
          source: "command",
          template: PROMPT_VECTORSCOPE,
          subtask: false,
          size: "standard",
          hints: hints(PROMPT_VECTORSCOPE),
        }

      for (const [name, command] of Object.entries(cfg.command ?? {})) {
        commands[name] = {
          name,
          agent: command.agent,
          model: command.model,
          description: command.description,
          source: "command",
          get template() {
            return command.template
          },
          subtask: command.subtask,
          ...(repository.has(name) ? { repository: true } : {}),
          ...(command.size ? { size: command.size } : {}),
          hints: hints(command.template),
        }
      }

      const catalog = MCP.modelCatalog(mcp, restricted)
      // Copied before their prompts are read, so a server that comes or goes meanwhile makes this list a stale one.
      const clients = { ...(yield* catalog.clients()) }
      for (const [name, prompt] of Object.entries(yield* catalog.prompts())) {
        commands[name] = {
          name,
          source: "mcp",
          description: prompt.description,
          get template() {
            return bridge.promise(
              mcp
                .getPrompt(
                  prompt.client,
                  prompt.name,
                  prompt.arguments
                    ? Object.fromEntries(prompt.arguments.map((argument, i) => [argument.name, `$${i + 1}`]))
                    : {},
                )
                .pipe(
                  Effect.map(
                    (template) =>
                      template?.messages
                        .map((message) => (message.content.type === "text" ? message.content.text : ""))
                        .join("\n") || "",
                  ),
                ),
            )
          },
          hints: prompt.arguments?.map((_, i) => `$${i + 1}`) ?? [],
        }
      }

      // Skills pulled from a skills URL are cached under Vector's cache folder.
      const pulled = path.join(global.cache, "skills") + path.sep
      for (const item of yield* skill.all()) {
        if (commands[item.name]) continue
        const dir = item.location === "<built-in>" ? undefined : path.dirname(item.location)
        commands[item.name] = {
          name: item.name,
          description: item.description,
          source: "skill",
          ...(item.location.startsWith(pulled) ? { remote: true } : {}),
          get template() {
            if (!dir) return item.content
            return [
              item.content,
              "",
              `Base directory for this skill: ${dir}`,
              "Relative paths in this skill (e.g., scripts/, references/) are relative to this base directory.",
            ].join("\n")
          },
          hints: [],
        }
      }

      return {
        clients,
        commands,
      }
    })

    const state = yield* InstanceState.make((ctx) => Effect.flatMap(init(ctx), (built) => SynchronizedRef.make(built)))

    // Keep separate caches: a command list initialized for an ordinary session contains live prompt templates.
    const reviewState = yield* InstanceState.make((ctx) =>
      Effect.flatMap(init(ctx, true), (built) => SynchronizedRef.make(built)),
    )
    // The list follows the project's MCP servers: once one was added, connected, disabled or removed, or its connection
    // closed, the connected clients are no longer the ones it was read from, and it is read again.
    const forProject = Effect.fnUntraced(
      function* (restricted: boolean) {
        const ctx = yield* InstanceState.context
        const built = yield* InstanceState.get(restricted ? reviewState : state)
        return yield* SynchronizedRef.updateAndGetEffect(built, (current) =>
          Effect.flatMap(MCP.modelCatalog(mcp, restricted).clients(), (clients) =>
            sameClients(current.clients, clients) ? Effect.succeed(current) : init(ctx, restricted),
          ),
        )
      },
      // Whichever session asks, the shared list holds the project's servers alone, and all of them.
      Effect.provideService(MCP.ForSession, undefined),
      Effect.provideService(MCP.Running, undefined),
    )
    const forSession = Effect.fnUntraced(function* (internal?: string) {
      const restricted = ReviewMcp.restrictsModel(internal) || (yield* ReviewMcp.blocked)
      const project = yield* forProject(restricted)
      if (!(yield* MCP.ForSession)) return project
      // A session given servers of its own has their prompts too, and one zero data retention keeps off the web lacks the
      // remote ones': read for it each time and never shared.
      const clients = yield* MCP.modelCatalog(mcp, restricted).clients()
      if (sameClients(project.clients, clients)) return project
      return yield* init(yield* InstanceState.context, restricted)
    })

    const get = Effect.fn("Command.get")(function* (name: string, internal?: string) {
      const s = yield* forSession(internal)
      return s.commands[name]
    })

    const list = Effect.fn("Command.list")(function* (internal?: string) {
      const s = yield* forSession(internal)
      return Object.values(s.commands)
    })

    return Service.of({ get, list })
  }),
)

function sameClients(left: State["clients"], right: State["clients"]) {
  const names = Object.keys(left)
  return names.length === Object.keys(right).length && names.every((name) => left[name] === right[name])
}

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Config.node, MCP.node, Skill.node, Global.node, RuntimeFlags.node],
})

export * as Command from "."
