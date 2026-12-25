import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { GithubAgents } from "@vectordevai/core/github-agents"
import { LocationServiceMap, locationServiceMapLayer } from "@vectordevai/core/location-services"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { PlanStepTool } from "./plan-step"
import { PlanWriteTool } from "./plan-write"
import { PlanEnterTool, PlanExitTool } from "./plan"
import { WorkflowTool } from "./workflow"
import { WorkflowRuns } from "@/orchestration/runs"
import { Session } from "@/session/session"
import { SessionStatus } from "@/session/status"
import { McpCatalog } from "@/mcp/catalog"
import { QuestionTool } from "./question"
import { ShellTool } from "./shell"
import { TerminalTool } from "./terminal"
import { EditTool } from "./edit"
import { GlobTool } from "./glob"
import { GrepTool } from "./grep"
import { ReadTool } from "./read"
import { TaskTool } from "./task"
import { SessionFork } from "@/session/fork"
import { TaskNotify } from "@/task/notify"
import { ShellJobs } from "@/task/shells"
import { TaskLimits } from "@/task/limits"
import { TaskManageTool } from "./task-manage"
import { TaskIsolation } from "@/task/isolation"
import { TaskManager } from "@/task/manager"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { Database } from "@vectordevai/core/database/database"
import { TodoWriteTool } from "./todo"
import { TEAM_MARKER_RELATIVE_PATH, TeammateMessageTool } from "./teammate"
import { WebFetchTool } from "./webfetch"
import { WriteTool } from "./write"
import { InvalidTool } from "./invalid"
import { EscalateTool } from "./escalate"
import { SkillTool } from "./skill"
import { MemoryTool } from "./memory"
import { Brain } from "@vectordevai/core/brain/brain"
import { BrainKnowledge } from "@vectordevai/core/brain/knowledge"
import { Global } from "@vectordevai/core/global"
import { FreeModelGuests } from "@vectordevai/core/free-model-guests"
import { Git } from "@/git"
import * as Tool from "./tool"
import { Config } from "@/config/config"
import { ProcessIsolation } from "@vectordevai/core/process-isolation"
import { ConfigDependencies } from "@/config/dependencies"
import { InstallationLocal } from "@vectordevai/core/installation/version"
import { PluginLoader } from "@/plugin/loader"
import { type ToolContext as PluginToolContext, type ToolDefinition } from "@vectordevai/plugin"
import type { JSONSchema7, JSONSchema7Definition } from "@ai-sdk/provider"
import { Schema } from "effect"
import z from "zod"
import { Plugin } from "../plugin"
import { Provider } from "@/provider/provider"

import { LspTool } from "./lsp"
import * as Truncate from "./truncate"
import { ApplyPatchTool } from "./apply_patch"
import { Glob } from "@vectordevai/core/util/glob"
import path from "path"
import { pathToFileURL } from "url"
import { Effect, Layer, Context } from "effect"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Format } from "../format"
import { InstanceState } from "@/effect/instance-state"
import { EffectBridge } from "@/effect/bridge"
import { Question } from "../question"
import { Todo } from "../session/todo"
import { LSP } from "@/lsp/lsp"
import { Instruction } from "../session/instruction"
import { FSUtil } from "@vectordevai/core/fs-util"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Agent } from "../agent/agent"
import { Skill } from "../skill"
import { LearnedSkill } from "../skill/learned"
import { ReviewMcp } from "@/review/mcp"
import { ZdrState } from "@/zdr/state"
import { Permission } from "@/permission"
import { BackgroundJob } from "@/background/job"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { BrowserTool } from "./browser"
import { ComputerTool } from "./computer"
import { ComputerSession } from "@/computer/session"
import { ComputerLog } from "@/computer/log"
import { ComputerTransport } from "@/computer/transport"
import { Image } from "@/image/image"
import { ComputerAvailability } from "@/computer/availability"
import { VectorCloudTool } from "./vector-cloud"
import { ResearchStore } from "@vectordevai/core/research/store"
import { ResearchRun } from "./research-run"
import { ResearchPlanTool } from "./research-plan"
import { ResearchSearchTool } from "./research-search"
import { ResearchReadTool } from "./research-read"
import { ResearchNoteTool } from "./research-note"
import { ResearchReportTool } from "./research-report"
import { ResearchBrowserTool } from "./research-browser"
import { ResearchTool } from "./research"
import { ConnectTool, beforeCommitDescription } from "./connect"
import { ConnectHub } from "@/connect/hub"

// Which research tool each research agent is offered (section 5.3). The agents' permissions say the same; offering
// them only here keeps every other agent's tool list, and its provider cache, as it was.
const RESEARCH_TOOLS: Record<string, readonly string[]> = {
  [ResearchRun.LEAD]: [
    "research_plan",
    "research_search",
    "research_read",
    "research_browser",
    "research_note",
    "research_report",
  ],
  [ResearchRun.RESEARCHER]: ["research_search", "research_read", "research_browser", "research_note"],
}
const RESEARCH_TOOL_IDS = new Set(Object.values(RESEARCH_TOOLS).flat())
const PLAN_TOOL_IDS = new Set([PlanWriteTool.id, PlanStepTool.id])
// The tools that reach the web or a service that is not a model, offered to no agent while zero data retention holds
// its session and the owner has not let the agent use the web (ZdrState.webOff). Research's own go by
// ResearchRun.withheld. Vector Cloud sends the project and what the agent asks for to Vercel and Supabase, which zero
// data retention does not cover.
const WEB_TOOL_IDS: readonly string[] = [WebFetchTool.id, BrowserTool.id, ConnectTool.id, VectorCloudTool.id]

type TaskDef = Tool.InferDef<typeof TaskTool>
type ReadDef = Tool.InferDef<typeof ReadTool>
const builtinPatches = new WeakSet<Tool.Def>()
const builtinTasks = new WeakSet<Tool.Def>()
const pluginTools = new WeakSet<Tool.Def>()

export function isPluginToolDef(tool: Tool.Def) {
  return pluginTools.has(tool)
}

export function isBuiltinTask(tool: Tool.Def) {
  return builtinTasks.has(tool)
}

export function isBuiltinPatch(tool: Tool.Def) {
  return builtinPatches.has(tool)
}

/**
 * On GitHub Actions no tool that drives the user's browser, the Vector Cloud bridge or a computer is offered, whatever
 * bridge variables are set (INV-S13). Read on every call, so a registry built before the variable was set is filtered
 * too. MCP tools never pass through the registry: SessionTools.resolve asks `actionsWithheldMcpTool` of each one.
 */
export function actionsWithheld(id: string) {
  return GithubAgents.onActionsRunner(process.env) && GithubAgents.withheldOnActions(id)
}

/**
 * Of the connected MCP `servers`, those a run on GitHub Actions withholds whole, with their tools, resources and
 * instructions (INV-S13): each whose own name, or the name of a tool it lists, is computer use. Such a server's
 * resources (a screenshot, say) and instructions reach the model too, and its other tools act on the same computer. A
 * server that only shares a bridged tool's name (a `browser` server) is not computer use, so its tools, resources and
 * instructions stay together. `keys` are tool keys (`McpCatalog.toolName`) of any of the servers. Read on every call, as
 * `actionsWithheld` is. SessionTools.resolve leaves these servers' tools out and keeps them from the resource tools, and
 * SystemPrompt.mcp leaves out their instructions.
 */
export function actionsWithheldServers(servers: readonly string[], keys: readonly string[]) {
  if (!GithubAgents.onActionsRunner(process.env)) return []
  return servers.filter((name) => {
    const server = McpCatalog.sanitize(name)
    // A key does not say where the server's name ends, so a server `a` beside an `a_computer` that lists a tool is
    // withheld too.
    return (
      GithubAgents.computerUse(server) ||
      keys.some((key) => key.startsWith(`${server}_`) && GithubAgents.computerUse(key.slice(server.length + 1)))
    )
  })
}

/**
 * Whether a run on GitHub Actions withholds the MCP tool `key`: an id `actionsWithheld` withholds, or a tool of one of
 * the `withheld` servers (`actionsWithheldServers`), found by its prefix.
 */
export function actionsWithheldMcpTool(key: string, withheld: readonly string[]) {
  return (
    GithubAgents.onActionsRunner(process.env) &&
    (GithubAgents.withheldOnActions(key) || withheld.some((name) => key.startsWith(`${McpCatalog.sanitize(name)}_`)))
  )
}

type State = {
  custom: Tool.Def[]
  builtin: Tool.Def[]
  task: TaskDef
  taskSchema: string
  read: ReadDef
  patch: Tool.Def
}

export interface Interface {
  /** Definitions a fresh review helper can be offered, without starting unrelated tools or importing extensions. */
  readonly reviewDefinitions?: () => Effect.Effect<Tool.Def[] | undefined>
  readonly ids: () => Effect.Effect<string[]>
  readonly all: () => Effect.Effect<Tool.Def[]>
  readonly named: (review?: boolean) => Effect.Effect<{ task: TaskDef; read: ReadDef }>
  readonly tools: (model: {
    providerID: ProviderV2.ID
    modelID: ModelV2.ID
    agent: Agent.Info
    review?: boolean
    /** The plan tool this step is offered. The session runtime decides; without it nobody is offered one. */
    plan?: string
    /** The session the tools are for, which zero data retention may keep off the web though it is off now. */
    sessionID?: string
  }) => Effect.Effect<Tool.Def[]>
}

export class Service extends Context.Service<Service, Interface>()("@vector/ToolRegistry") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const dependencies = yield* ConfigDependencies.Service
    const plugin = yield* Plugin.Service
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const truncate = yield* Truncate.Service
    const flags = yield* RuntimeFlags.Service
    const fsutil = yield* FSUtil.Service
    const computerAvailability = yield* ComputerAvailability.Service

    const invalid = yield* InvalidTool
    const escalate = yield* EscalateTool
    const task = yield* TaskTool
    const taskManage = yield* TaskManageTool
    const workflow = yield* WorkflowTool.make(() => Tool.init(task))
    const read = yield* ReadTool
    const question = yield* QuestionTool
    const todo = yield* TodoWriteTool
    const teammate = yield* TeammateMessageTool
    const lsptool = yield* LspTool
    const plan = yield* PlanExitTool
    const planwrite = yield* PlanWriteTool
    const planstep = yield* PlanStepTool
    const planEnter = yield* PlanEnterTool
    const webfetch = yield* WebFetchTool
    const shell = yield* ShellTool
    const terminaltool = yield* TerminalTool
    const globtool = yield* GlobTool
    const writetool = yield* WriteTool
    const edit = yield* EditTool
    const greptool = yield* GrepTool
    const patchtool = yield* ApplyPatchTool
    const skilltool = yield* SkillTool
    const memorytool = yield* MemoryTool
    const browsertool = yield* BrowserTool
    const computertool = yield* ComputerTool
    const vectorcloudtool = yield* VectorCloudTool
    const researchplan = yield* ResearchPlanTool
    const researchsearch = yield* ResearchSearchTool
    const researchread = yield* ResearchReadTool
    const researchnote = yield* ResearchNoteTool
    const researchreport = yield* ResearchReportTool
    const researchbrowser = yield* ResearchBrowserTool
    const researchtool = yield* ResearchTool
    const connecttool = yield* ConnectTool
    const agent = yield* Agent.Service

    const makeState = (restricted: boolean) =>
      InstanceState.make<State>(
        Effect.fn("ToolRegistry.state")(function* (ctx) {
          const custom: Tool.Def[] = []

          function fromPlugin(id: string, def: ToolDefinition): Tool.Def {
            ProcessIsolation.assertExternalCodeAllowed()
            // Plugin tools still expose Zod args publicly; keep that compatibility
            // boxed at the registry boundary and give the LLM the original JSON Schema.
            // Normalize missing args to `{}` once — pre-1.14.49 the code was
            // `z.object(def.args)` and Zod silently tolerated undefined (#27451, #27630).
            const args = def.args ?? {}
            const entries = Object.entries(args)
            const allZod = entries.every((entry) => isZodType(entry[1]))
            const zodParams = allZod ? z.object(args) : undefined
            const jsonSchema = zodParams ? zodJsonSchema(zodParams) : legacyJsonSchema(entries)
            const parameters = zodParams
              ? Schema.declare<unknown>((u): u is unknown => {
                  ProcessIsolation.assertExternalCodeAllowed()
                  return zodParams.safeParse(u).success
                })
              : Schema.Unknown
            return {
              id,
              parameters,
              jsonSchema,
              description: def.description,
              execute: (args, toolCtx) =>
                Effect.gen(function* () {
                  if (yield* ReviewMcp.blocked) throw new Error(ReviewMcp.unavailable)
                  // A stock tool can also be called directly, outside SessionPrompt. Check an existing session's
                  // persisted lineage before invoking any plugin code, preserving sessionless manual invocations.
                  const session = yield* sessions
                    .get(toolCtx.sessionID)
                    .pipe(Effect.catch(() => Effect.succeed(undefined)))
                  if (session && (yield* ReviewMcp.restrictedFamily(session, sessions.get)))
                    throw new Error(ReviewMcp.unavailable)
                  ProcessIsolation.assertExternalCodeAllowed()
                  // Bridge the host's Effect-based `ask` into a Promise-returning
                  // function for the plugin to make sure context persists
                  const bridge = yield* EffectBridge.make()
                  const pluginCtx: PluginToolContext = {
                    ...toolCtx,
                    // A plugin's ask resolves with nothing: its API does not report how the person answered.
                    ask: (req) => bridge.promise(toolCtx.ask(req).pipe(Effect.asVoid)),
                    directory: ctx.directory,
                    worktree: ctx.worktree,
                  }
                  const value = yield* Effect.promise(() => {
                    ProcessIsolation.assertExternalCodeAllowed()
                    return def.execute(args as any, pluginCtx)
                  })
                  ProcessIsolation.assertExternalCodeAllowed()
                  // The real output screen awaits audience policy before JSON.stringify. Keep its later traversal
                  // behind the same authority, including toJSON/then/ownKeys and nested metadata entry points.
                  const result =
                    typeof value === "string"
                      ? value
                      : ProcessIsolation.guardExternalObject(ProcessIsolation.markExternalCode(value))
                  const output = typeof result === "string" ? result : result.output
                  const metadata = typeof result === "string" ? {} : (result.metadata ?? {})
                  const attachments = typeof result === "string" ? undefined : result.attachments
                  // Private raw output is refused before truncation can save it to a file the model may read later.
                  if (toolCtx.assertOutput) yield* toolCtx.assertOutput(result)
                  ProcessIsolation.assertExternalCodeAllowed()
                  const info = yield* agent.get(toolCtx.agent)
                  ProcessIsolation.assertExternalCodeAllowed()
                  const out = yield* truncate.output(output, {}, info)
                  ProcessIsolation.assertExternalCodeAllowed()
                  return {
                    title: typeof result === "string" ? "" : (result.title ?? ""),
                    output: out.truncated ? out.content : output,
                    attachments,
                    metadata: {
                      ...metadata,
                      truncated: out.truncated,
                      ...(out.truncated && { outputPath: out.outputPath }),
                    },
                  }
                }).pipe(
                  Effect.withSpan("Tool.execute", {
                    attributes: {
                      "tool.name": id,
                      "session.id": toolCtx.sessionID,
                      "message.id": toolCtx.messageID,
                      ...(toolCtx.callID ? { "tool.call_id": toolCtx.callID } : {}),
                    },
                  }),
                ),
            }
          }

          const dirs = restricted || ProcessIsolation.required() ? [] : yield* config.directories()
          if (dirs.length) ProcessIsolation.assertExternalCodeAllowed()
          const matches = customToolFiles(dirs)
          if (matches.length && !InstallationLocal) yield* dependencies.prepare().pipe(Effect.forkDetach)
          for (const match of matches) {
            const namespace = path.basename(match, path.extname(match))
            // `match` is an absolute filesystem path from `Glob.scanSync(..., { absolute: true })`.
            // Import it as `file://` so Node on Windows accepts the dynamic import.
            const loaded = yield* Effect.promise(() =>
              PluginLoader.load({
                spec: match,
                target: match,
                entry: pathToFileURL(match).href,
                source: "file",
                options: undefined,
                deprecated: false,
              }),
            )
            if (!loaded.ok) {
              yield* Effect.logWarning("Custom tool could not load", { path: match, error: String(loaded.error) })
              continue
            }
            ProcessIsolation.assertExternalCodeAllowed()
            for (const [id, def] of Object.entries(loaded.value.mod)) {
              if (!isPluginTool(def)) continue
              custom.push(fromPlugin(id === "default" ? namespace : `${namespace}_${id}`, def))
            }
          }

          const plugins = restricted || ProcessIsolation.required() ? [] : yield* plugin.list()
          for (const p of plugins) {
            ProcessIsolation.assertExternalCodeAllowed()
            for (const [id, def] of Object.entries(p.tool ?? {})) {
              custom.push(fromPlugin(id, def))
            }
          }

          yield* config.get()
          const questionEnabled = ["app", "cli", "desktop"].includes(flags.client) || flags.enableQuestionTool
          // A Parallel Workspace writes its team marker while it is provisioned, before any session runs there, so
          // a directory without one never has teammates and the tool would only cost tokens on every request.
          const team = yield* fsutil.isFile(path.join(ctx.directory, TEAM_MARKER_RELATIVE_PATH))

          const tool = yield* Effect.all({
            invalid: Tool.init(invalid),
            escalate: Tool.init(escalate),
            shell: Tool.init(shell),
            terminal: Tool.init(terminaltool),
            read: Tool.init(read),
            glob: Tool.init(globtool),
            grep: Tool.init(greptool),
            edit: Tool.init(edit),
            write: Tool.init(writetool),
            task: Tool.init(task),
            taskManage: Tool.init(taskManage),
            workflow: Tool.init(workflow),
            fetch: Tool.init(webfetch),
            todo: Tool.init(todo),
            teammate: Tool.init(teammate),
            skill: Tool.init(skilltool),
            memory: Tool.init(memorytool),
            patch: Tool.init(patchtool),
            question: Tool.init(question),
            lsp: Tool.init(lsptool),
            plan: Tool.init(plan),
            planwrite: Tool.init(planwrite),
            planstep: Tool.init(planstep),
            planEnter: Tool.init(planEnter),
            browser: Tool.init(browsertool),
            computer: Tool.init(computertool),
            vectorcloud: Tool.init(vectorcloudtool),
            researchplan: Tool.init(researchplan),
            researchsearch: Tool.init(researchsearch),
            researchread: Tool.init(researchread),
            researchnote: Tool.init(researchnote),
            researchreport: Tool.init(researchreport),
            researchbrowser: Tool.init(researchbrowser),
            research: Tool.init(researchtool),
            connect: Tool.init(connecttool),
          })

          return {
            custom,
            builtin: [
              tool.invalid,
              ...(questionEnabled ? [tool.question] : []),
              tool.shell,
              tool.terminal,
              tool.read,
              tool.glob,
              tool.grep,
              tool.edit,
              tool.write,
              tool.task,
              tool.taskManage,
              tool.workflow,
              tool.fetch,
              tool.todo,
              ...(team ? [tool.teammate] : []),
              tool.skill,
              // The session runtime removes it from subagents and the quick lane, which leave memory to the main agent.
              tool.memory,
              tool.patch,
              // Offered only to a sized request below Thorough; the session runtime removes it everywhere else.
              tool.escalate,
              ...(process.env.VECTOR_BROWSER_BRIDGE_URL && process.env.VECTOR_BROWSER_BRIDGE_TOKEN
                ? [tool.browser]
                : []),
              ...(process.env.VECTOR_COMPUTER_BRIDGE_URL && process.env.VECTOR_COMPUTER_BRIDGE_TOKEN
                ? [tool.computer]
                : []),
              ...(process.env.VECTOR_CLOUD_BRIDGE_URL && process.env.VECTOR_CLOUD_BRIDGE_TOKEN
                ? [tool.vectorcloud]
                : []),
              ...(flags.experimentalLspTool ? [tool.lsp] : []),
              ...(flags.experimentalPlanMode && flags.client === "cli" ? [tool.planEnter, tool.plan] : []),
              // The steps of Vector's Plan pane. Offered only when the session runtime names one (below).
              tool.planwrite,
              tool.planstep,
              // Deep research's tools, offered to the research agents alone (below), and the build agent's research tool.
              tool.researchplan,
              tool.researchsearch,
              tool.researchread,
              tool.researchnote,
              tool.researchreport,
              // Each research agent's own browser. It is offered outside the desktop app too, and says there that it
              // needs the desktop browser.
              tool.researchbrowser,
              tool.research,
              ...(flags.experimentalConnect ? [tool.connect] : []),
            ],
            task: tool.task,
            taskSchema: JSON.stringify(tool.task.jsonSchema),
            read: tool.read,
            patch: tool.patch,
          }
        }),
      )

    const state = yield* makeState(false)
    // A cold review must not initialize extensions while deciding which tools to withhold.
    const reviewState = yield* makeState(true)
    const listed = (s: State, restricted: boolean) =>
      [...s.builtin, ...(restricted || ProcessIsolation.required() ? [] : s.custom)].filter(
        (tool) => !actionsWithheld(tool.id) && !(restricted && tool.id === TaskTool.id),
      )
    const all: Interface["all"] = Effect.fn("ToolRegistry.all")(function* () {
      const restricted = yield* ReviewMcp.blocked
      return listed(yield* InstanceState.get(restricted ? reviewState : state), restricted)
    })

    const ids: Interface["ids"] = Effect.fn("ToolRegistry.ids")(function* () {
      return (yield* all()).map((tool) => tool.id)
    })

    const describeTask = Effect.fn("ToolRegistry.describeTask")(function* (agent: Agent.Info) {
      // A hidden built-in subagent (the research judge) is Vector's to launch, so no model is told about it.
      const items = (yield* agents.list()).filter(
        (item) => item.mode !== "primary" && !(item.native && item.hidden && item.mode === "subagent"),
      )
      const filtered = items.filter(
        (item) => Permission.evaluate("task", item.name, agent.permission).action !== "deny",
      )
      const list = filtered.toSorted((a, b) => a.name.localeCompare(b.name))
      const description = list
        .map(
          (item) =>
            `- ${item.name}: ${item.description ?? "This subagent should only be called manually by the user."}`,
        )
        .join("\n")
      return ["Available agent types:", description].join("\n")
    })

    const tools: Interface["tools"] = Effect.fn("ToolRegistry.tools")(function* (input) {
      const restricted = input.review || (yield* ReviewMcp.blocked)
      const builtin = yield* InstanceState.get(restricted ? reviewState : state)
      const settings = yield* config.get()
      const researchSetting = settings.research?.tool
      const computerUnavailable = yield* computerAvailability.unavailable()
      const computerDenied = Permission.disabled([ComputerTool.id], input.agent.permission).has(ComputerTool.id)
      const connectSetting = settings.connect
      // Language servers start only with `lsp` set, outside an isolated task workspace (unless its setting allows them)
      // and in a trusted project (lsp/lsp.ts), so the lsp tool, whose flag the desktop app always sets, is offered only
      // then: elsewhere every call would fail.
      const lspOn =
        flags.experimentalLspTool && settings.lsp && !LSP.offInTaskWorkspace(settings, yield* InstanceState.context)
          ? (yield* config.running()).trusted
          : false
      // A research agent is offered its own tools and nothing else, whatever a session's or the user's rules allow:
      // no edit, shell, plugin or custom tool reaches Deep research (RC1).
      const own = Agent.researchTools(input.agent.name)
      const webOff = ZdrState.webOff(input.sessionID)
      const filtered = listed(builtin, restricted).filter((tool) => {
        if (
          tool.id === ComputerTool.id &&
          (computerUnavailable || computerDenied || settings.tools?.computer === false)
        )
          return false
        if (own && tool.id !== InvalidTool.id && !own.includes(tool.id)) return false
        if (webOff && WEB_TOOL_IDS.includes(tool.id)) return false
        // With Vector Local's Web access None, research is offered no tool that reaches the web (section 5.9).
        if (ResearchRun.withheld(tool.id, input.sessionID)) return false
        if (RESEARCH_TOOL_IDS.has(tool.id)) return RESEARCH_TOOLS[input.agent.name]?.includes(tool.id) ?? false
        // A project's own tool of the same name stays offered, except on the steps that need Vector's.
        if (PLAN_TOOL_IDS.has(tool.id))
          return builtin.custom.includes(tool) ? tool.id !== input.plan : tool.id === input.plan
        // The build agent researches as a tool on its own requests unless the user turned that off; the session
        // runtime's size decides the rest when the tool runs.
        if (tool.id === ResearchTool.id) return input.agent.name === "build" && researchSetting !== "off"
        // Connected tools on: the built-in to build alone, and a custom or plugin tool named connect to nobody.
        if (tool.id === ConnectTool.id && flags.experimentalConnect)
          return input.agent.name === "build" && !builtin.custom.includes(tool)
        // The built-in alone: a custom or plugin tool named lsp is the project's own and stays offered.
        if (tool.id === LspTool.id && !builtin.custom.includes(tool)) return lspOn

        const usePatch =
          input.modelID.includes("gpt-") && !input.modelID.includes("oss") && !input.modelID.includes("gpt-4")
        if (tool.id === ApplyPatchTool.id) return usePatch
        if (tool.id === EditTool.id || tool.id === WriteTool.id) return !usePatch

        return true
      })

      return yield* Effect.forEach(
        filtered,
        Effect.fnUntraced(function* (listed: Tool.Def) {
          // A failed initial probe may recover after the capability cache expires. Refresh its decoder together
          // with its advertised schema before offering it, so both use the currently supported action list.
          const tool = listed.id === ComputerTool.id ? yield* Tool.init(computertool) : listed
          // Task's compatibility validator must distinguish untouched definitions
          // from in-place plugin edits without mutating the cached builtin schema.
          const initialSchema = tool === builtin.task ? structuredClone(tool.jsonSchema) : tool.jsonSchema
          const output = {
            description:
              tool.id === ConnectTool.id && flags.experimentalConnect
                ? beforeCommitDescription(tool.description, connectSetting)
                : tool.description,
            parameters: tool.parameters,
            jsonSchema: initialSchema,
          }
          if (!restricted) yield* plugin.trigger("tool.definition", { toolID: tool.id }, output)
          const jsonSchema =
            output.parameters === tool.parameters || output.jsonSchema !== initialSchema ? output.jsonSchema : undefined
          const result = {
            id: tool.id,
            description: [output.description, tool.id === TaskTool.id ? yield* describeTask(input.agent) : undefined]
              .filter(Boolean)
              .join("\n"),
            parameters: output.parameters,
            jsonSchema,
            execute: tool.execute,
            formatValidationError: tool.formatValidationError,
          }
          if (builtin.custom.includes(tool)) pluginTools.add(result)
          if (tool === builtin.patch && output.parameters === tool.parameters && output.jsonSchema === tool.jsonSchema)
            builtinPatches.add(result)
          if (
            tool === builtin.task &&
            output.parameters === tool.parameters &&
            output.jsonSchema === initialSchema &&
            JSON.stringify(jsonSchema) === builtin.taskSchema
          )
            builtinTasks.add(result)
          return result
        }),
        { concurrency: "unbounded" },
      )
    })

    const named: Interface["named"] = Effect.fn("ToolRegistry.named")(function* (review = false) {
      const s = yield* InstanceState.get(review || (yield* ReviewMcp.blocked) ? reviewState : state)
      return { task: s.task, read: s.read }
    })

    const reviewDefinitions = Effect.fn("ToolRegistry.reviewDefinitions")(function* () {
      if (!ProcessIsolation.required() && customToolFiles(yield* config.directories()).length) return
      const settings = yield* config.get()
      if (!flags.pure && settings.plugin_origins?.length) return
      // These are the same Tool.Info objects in the ordinary registry. Vector reviews deny every other
      // registered tool. No computer probe, MCP connection, custom module or executor is needed here.
      return yield* Effect.all([Tool.init(read), Tool.init(globtool), Tool.init(greptool), Tool.init(shell)])
    })

    return Service.of({ ids, all, named, tools, reviewDefinitions })
  }),
)

function customToolFiles(dirs: readonly string[]) {
  return dirs.flatMap((dir) =>
    Glob.scanSync("{tool,tools}/*.{js,ts}", { cwd: dir, absolute: true, dot: true, symlink: true }),
  )
}

function isZodType(value: unknown): value is z.ZodType {
  return typeof value === "object" && value !== null && "_zod" in value
}

function isPluginTool(value: unknown): value is ToolDefinition {
  return typeof value === "object" && value !== null && "args" in value && "description" in value && "execute" in value
}

function isJsonSchemaDefinition(value: unknown): value is JSONSchema7Definition {
  return typeof value === "boolean" || (typeof value === "object" && value !== null && !Array.isArray(value))
}

function legacyJsonSchema(entries: [string, unknown][]): JSONSchema7 {
  const properties = Object.fromEntries(
    entries.filter((entry): entry is [string, JSONSchema7Definition] => isJsonSchemaDefinition(entry[1])),
  )
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
  }
}

function zodJsonSchema(schema: z.ZodType): JSONSchema7 {
  const result = normalizeZodJsonSchema(z.toJSONSchema(schema, { io: "input", metadata: zodMetadataRegistry(schema) }))
  if (!isJsonSchemaObject(result)) throw new Error("plugin tool Zod schema produced a non-object JSON Schema")
  const { $defs, ...rest } = result
  return (
    $defs && isJsonSchemaObject($defs) ? { ...rest, definitions: $defs as JSONSchema7["definitions"] } : rest
  ) as JSONSchema7
}

function zodMetadataRegistry(schema: z.ZodType) {
  const registry = z.registry<Record<string, unknown>>()
  const seen = new WeakSet<object>()
  const collect = (value: unknown) => {
    if (typeof value !== "object" || value === null) return
    if (seen.has(value)) return
    seen.add(value)

    if (isZodType(value)) {
      const metadata = typeof value.meta === "function" ? value.meta() : undefined
      const description = typeof value.description === "string" ? value.description : undefined
      const merged = {
        ...(metadata && typeof metadata === "object" ? metadata : {}),
        ...(description ? { description } : {}),
      }
      if (Object.keys(merged).length) registry.add(value, merged)
      collect(value._zod.def)
      return
    }

    for (const item of Object.values(value)) collect(item)
  }
  collect(schema)
  return registry
}

function normalizeZodJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeZodJsonSchema(item))
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry) =>
        (entry[0] === "exclusiveMaximum" || entry[0] === "exclusiveMinimum") && typeof entry[1] === "boolean"
          ? false
          : true,
      )
      .map(([key, item]) => [key, normalizeZodJsonSchema(item)]),
  )
}

function isJsonSchemaObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// The same location services the app's terminal routes reach, so the terminal tool sees the terminals the panel shows.
const locationServiceMapNode = LayerNode.make({
  service: LocationServiceMap.Service,
  layer: locationServiceMapLayer,
  deps: [],
})

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Config.node,
    ComputerAvailability.node,
    ComputerSession.node,
    ComputerLog.node,
    ComputerTransport.node,
    Image.node,
    ConfigDependencies.node,
    Plugin.node,
    Question.node,
    Todo.node,
    Agent.node,
    Skill.node,
    Session.node,
    SessionStatus.node,
    BackgroundJob.node,
    Provider.node,
    LSP.node,
    Instruction.node,
    Brain.node,
    BrainKnowledge.node,
    FreeModelGuests.node,
    Git.node,
    FSUtil.node,
    EventV2Bridge.node,
    httpClient,
    CrossSpawnSpawner.node,
    Format.node,
    Truncate.node,
    RuntimeFlags.node,
    Database.node,
    Ripgrep.node,
    SpendGuard.node,
    TaskManager.node,
    WorkflowRuns.node,
    TaskNotify.node,
    // The shell tool starts background commands through it (Effect.serviceOption); without it they are refused.
    ShellJobs.node,
    TaskLimits.node,
    Global.node,
    ResearchStore.node,
    ResearchRun.node,
    LearnedSkill.node,
    // The task tool forks through it (Effect.serviceOption), so it must be built here.
    SessionFork.node,
    // The task tool isolates through it (Effect.serviceOption); without it every isolation request is refused.
    TaskIsolation.node,
    ConnectHub.node,
    locationServiceMapNode,
  ],
})

export * as ToolRegistry from "./registry"
