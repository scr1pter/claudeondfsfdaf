import os from "node:os"
import { Clock, Context, Effect, FileSystem, Layer, Option, Schema, Semaphore } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { LayerNodePlatform } from "@vectordevai/core/effect/app-node-platform"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { FreeModelGuests } from "@vectordevai/core/free-model-guests"
import { Billing } from "@vectordevai/schema/billing"
import { isFreeModelRef } from "@vectordevai/schema/free-model"
import { WorkflowPlan } from "@vectordevai/core/orchestration/plan"
import { WorkflowSpec } from "@vectordevai/core/orchestration/spec"
import { Playbooks } from "@vectordevai/schema/playbooks"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { Token } from "@/util/token"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { WorkflowCheckpointStore } from "@vectordevai/core/workflow-checkpoint-store"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { Workflow } from "@vectordevai/schema/workflow"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { Agent } from "@/agent/agent"
import { SubagentModel } from "@/agent/subagent-model"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Permission } from "@/permission"
import { Provider } from "@/provider/provider"
import { SessionCodiumAuto } from "@/session/codium-auto"
import { SessionMemory } from "@/session/memory"
import { Session } from "@/session/session"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { TaskLimits } from "@/task/limits"
import { TaskManager } from "@/task/manager"
import type { TaskSizeContext } from "@/tool/escalate"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import type { TaskPromptOps, TaskTool } from "@/tool/task"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { WorkflowCheckpoint } from "./checkpoint"
import { WorkflowMarkers } from "./constants"
import { WorkflowLibrary } from "./library"
import { WorkflowRunner } from "./runner"
import { WorkflowSources } from "./sources"
import { WorkflowState } from "./state"

export type Input = {
  readonly spec?: string
  readonly name?: string
  readonly inputs?: Readonly<Record<string, unknown>>
  readonly title?: string
  readonly runID?: string
  readonly retryFailed?: boolean
  /** Owner API option only; the model-facing workflow tool rejects this field. */
  readonly quiet?: boolean
  /** Private durable source identity, reconstructed only from this run's engine-marked source part. */
  readonly playbook?: { readonly name: string; readonly hash: string }
}
export type Call = { readonly ctx: Tool.Context; readonly input: Input }
/** Trusted engine planning context; global owner validation never creates a Session or transcript. */
export type PlanContext = {
  readonly agent: string
  readonly permission?: Session.Info["permission"]
  readonly model: Pick<SessionV1.Assistant, "providerID" | "modelID" | "variant">
  readonly guest?: boolean
  readonly effort?: unknown
  readonly passdown?: unknown
}
export interface Interface {
  readonly preview: (input: Input, context: PlanContext, stored?: boolean) => Effect.Effect<Workflow.Validation, Error>
  readonly resolve: (sessionID: SessionID, input: Input) => Effect.Effect<{ input: Input; stored: boolean }, Error>
  readonly validate: (call: Call) => Effect.Effect<Workflow.Validation, Error>
  readonly launch: (
    call: Call & { readonly task: () => Effect.Effect<Tool.InferDef<typeof TaskTool>> },
  ) => Effect.Effect<Workflow.Started, Error>
}
export class Service extends Context.Service<Service, Interface>()("@vector/WorkflowRuns") {}
export class Error extends Schema.TaggedErrorClass<Error>()("WorkflowRuns.Error", {
  code: Schema.Literals(["invalid", "forbidden", "running", "limit", "not_found"]),
  message: Schema.String,
  /** Structured validation failures of an invalid start or resume, passed through to the owner API (4.9). */
  issues: Schema.optional(Schema.Array(Workflow.Issue)),
}) {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const config = yield* Config.Service
    const provider = yield* Provider.Service
    const guests = yield* FreeModelGuests.Service
    const flags = yield* RuntimeFlags.Service
    const library = yield* WorkflowLibrary.Service
    const tasks = yield* TaskManager.Service
    const guard = yield* SpendGuard.Service
    const events = yield* EventV2Bridge.Service
    const sources = yield* WorkflowSources.Service
    const truncate = yield* Truncate.Service
    const fs = yield* FileSystem.FileSystem
    const checkpoints = yield* WorkflowCheckpointStore.Service
    const locks = yield* InstanceState.make(() => Effect.succeed(new Map<SessionID, Semaphore.Semaphore>()))

    const plan = Effect.fn("WorkflowRuns.plan")(
      function* (input: Input, context: PlanContext, sourceKind: "model" | "owner", stored = false) {
        const cfg = yield* config.get()
        const caller = yield* agents.get(context.agent)
        const catalog = yield* agents.list()
        const entries = yield* library.list()
        const saved = Object.fromEntries(entries.filter((entry) => entry.spec).map((entry) => [entry.name, entry.spec]))
        const named = input.name === undefined && !input.playbook ? undefined :
          yield* WorkflowLibrary.select(entries, input.name ?? input.playbook!.name)
        if (input.playbook && (named?.source !== "user" || !named.spec ||
          WorkflowPlan.key(named.spec) !== input.playbook.hash))
          return yield* new Error({ code: "invalid", message: "This Playbook changed. Select its saved name and approve it again." })
        if (input.name !== undefined && (!named?.spec || input.spec !== undefined))
          return yield* new Error({
            code: "invalid",
            message:
              named?.issues?.map((issue) => issue.message).join(" ") || "Use one valid saved workflow name or spec.",
            ...(named?.issues?.length ? { issues: named.issues } : {}),
          })
        const source = named || stored ? "saved" : sourceKind
        const value = named?.spec ?? input.spec
        const parsed = WorkflowSpec.parse(value, { source })
        const bashPatterns = (permission: ReturnType<typeof Permission.merge>) => [
          "*",
          ...permission.filter((rule) => rule.permission === "bash").map((rule) => rule.pattern),
        ]
        const planAgents: WorkflowPlan.Agent[] = catalog.map((item) => {
          const permission = Permission.joined(item.permission, context.permission)
          const actions = (tool: string) =>
            ["*", ...permission.filter((rule) => rule.permission === tool).map((rule) => rule.pattern)].map(
              (pattern) => Permission.evaluate(tool, pattern, permission).action,
            )
          return {
            name: item.name,
            allowed:
              Permission.evaluate("task", item.name, caller?.permission ?? []).action !== "deny" &&
              Permission.evaluate("task", item.name, Permission.joined(caller?.permission ?? [], context.permission)).action !==
                "deny",
            primary: item.mode === "primary",
            hidden: item.native === true && item.hidden === true,
            research: Agent.researchTools(item.name) !== undefined,
            // A writer may edit, or may run a shell command beyond the read-only verification set. The read-only
            // specialists allow `git diff*` and ask for `bun test*`; counting those as writes would serialize them.
            writes:
              actions("edit").some((action) => action !== "deny") ||
              bashPatterns(permission).some(
                (pattern) =>
                  !Agent.verificationCommand(pattern) &&
                  Permission.evaluate("bash", pattern, permission).action !== "deny",
              ),
            asks: ["webfetch", "websearch", "bash", "edit", "external_directory"].filter((tool) =>
              actions(tool).includes("ask"),
            ),
          }
        })
        const built = WorkflowPlan.build(value, {
          agents: planAgents,
          inputs: input.inputs,
          saved,
          limits: cfg.budget?.workflow,
          cpus: os.availableParallelism(),
          source,
          // Structural planning is pure; selected models/effort are checked with the real provider below.
          modelAllowed: () => true,
        })
        if (!built.ok || !parsed.ok) return { built, agents: planAgents, spec: undefined }
        const model = context.model
        const guest = context.guest === true
        const issues = [...built.issues]
        const playbookWarnings: Workflow.Issue[] = []
        const roleModels = new Set<string>()
        const roleStages: Record<string, { producer?: string; verifier?: string }> = {}
        const models: Record<
          string,
          { producer?: string; verifier?: string; effort?: string; verifierEffort?: string }
        > = {}
        for (const expanded of built.stages ?? []) {
          const stage = expanded.stage
          if (!("prompt" in stage)) continue
          for (const target of [
            {
              agent: stage.agent ?? "general",
              model: stage.model,
              effort: stage.effort,
              verifier: false,
              path: `${expanded.path}/model`,
            },
            ...(stage.verify
              ? [
                  {
                    agent: stage.verify.agent ?? stage.agent ?? "general",
                    model: stage.verify.model ?? stage.model,
                    effort: stage.verify.effort ?? stage.effort,
                    verifier: true,
                    path: `${expanded.path}/verify/model`,
                  },
                ]
              : []),
          ]) {
            const next = catalog.find((item) => item.name === target.agent)
            if (!next) continue
            const role = Playbooks.modelRole(target.model)
            const trustedPlaybook = named?.source === "user" && Playbooks.validName(named.name)
            if ((target.model ?? "").startsWith("codium:") &&
              (!role || !trustedPlaybook || !provider.playbookModel || guest || Config.local().enabled)) {
              issues.push({ path: target.path, message: "Codium roles require a personal Vector Playbook and an available Codium plan." })
              continue
            }
            const resolved = role && provider.playbookModel ? yield* provider.playbookModel(
              role, Token.estimate(target.verifier ? stage.verify!.prompt : stage.prompt),
            ) : undefined
            const chosenModel = resolved ? `${resolved.providerID}/${resolved.modelID}` : target.model
            if (resolved) {
              roleModels.add(chosenModel!)
              roleStages[stage.id] = { ...roleStages[stage.id], [target.verifier ? "verifier" : "producer"]: chosenModel }
            }
            if (resolved?.estimate) playbookWarnings.push({ path: target.path,
              message: `Codium ceiling: one request with this prompt and a long answer is estimated at ${resolved.estimate} of your month. Tool steps, added context and repeated items use more.` })
            const choice = yield* SubagentModel.choose({
              parent: {
                model: { providerID: model.providerID, modelID: model.modelID },
                variant: model.variant,
                free: isFreeModelRef({ providerID: model.providerID, modelID: model.modelID }),
                learnedSmall: false,
                guest,
                ...(context.effort === "off" || context.effort === "default" || context.effort === "high"
                  ? { sized: context.effort }
                  : {}),
                ...(context.passdown === "off" || context.passdown === "default" || context.passdown === "high"
                  ? { passdown: context.passdown }
                  : {}),
              },
              next,
              ask: { model: chosenModel, effort: target.effort, fork: false },
              allow: resolved ? [...(cfg.sizing?.subagents?.models ?? []), chosenModel!] : cfg.sizing?.subagents?.models,
              local: Config.local().enabled,
            }).pipe(Effect.provideService(Provider.Service, provider), Effect.result)
            if (choice._tag === "Failure") issues.push({ path: target.path, message: choice.failure.message })
            else {
              if (!resolved && target.model !== undefined && choice.success.model.providerID === ModelPlanStatus.PROVIDER_ID) {
                if (!provider.codiumEstimate) {
                  issues.push({ path: target.path, message: "Update Vector to preview this Codium model's usage before running." })
                  continue
                }
                const band = yield* provider.codiumEstimate(choice.success.model.modelID, Token.estimate(target.verifier ? stage.verify!.prompt : stage.prompt))
                playbookWarnings.push({ path: target.path, message: `Codium: one request on ${choice.success.model.modelID} with this prompt and a long answer is estimated at ${band} of your month. Tool steps, added context and repeated items use more.` })
              }
              models[stage.id] = {
                ...models[stage.id],
                [target.verifier ? "verifier" : "producer"]:
                  `${choice.success.model.providerID}/${choice.success.model.modelID}`,
                [target.verifier ? "verifierEffort" : "effort"]: choice.success.effort ?? "default",
              }
            }
          }
        }
        const plan = built.plan && {
          ...built.plan,
          stages: built.plan.stages.map((stage) => {
            if (stage.kind === "connect") return stage
            const model = models[stage.id]?.producer ?? stage.model
            const checker = models[stage.id]?.verifier
            return {
              ...stage,
              model,
              effort: models[stage.id]?.effort ?? stage.effort,
              ...(stage.verify && checker && checker !== model ? { verify: { ...stage.verify, model: checker } } : {}),
            }
          }),
          ...(named ? { saved: { name: named.name, source: named.source } } : {}),
        }
        return {
          built: {
            ...built,
            stages: built.stages?.map((entry) => {
              const stage = entry.stage
              if ("connect" in stage) return entry
              return {
                ...entry,
                stage: {
                  ...stage,
                  ...(roleStages[stage.id]?.producer ? { model: roleStages[stage.id]!.producer } : {}),
                  ...(stage.verify && roleStages[stage.id]?.verifier
                    ? { verify: { ...stage.verify, model: roleStages[stage.id]!.verifier } }
                    : {}),
                },
              }
            }),
            ok: issues.length === 0,
            issues,
            plan,
            warnings: [
              ...built.warnings,
              ...playbookWarnings,
              ...(SessionCodiumAuto.isAuto(context.model)
                ? [
                    {
                      path: "/defaults/model",
                      message:
                        "Codium Auto stays selected. Children that inherit Auto resolve their concrete Codium model from their own request size and context before inference; this preview shows the dynamic selection.",
                    },
                  ]
                : []),
            ],
          },
          agents: planAgents,
          spec: parsed.spec,
          ceiling: playbookWarnings.length > 0,
          roleModels: [...roleModels],
          playbook: named?.source === "user" && Playbooks.validName(named.name) && roleModels.size
            ? { name: named.name, hash: WorkflowPlan.key(named.spec) } : undefined,
          models,
        }
      },
      Effect.mapError((cause) =>
        cause instanceof Error ? cause : new Error({ code: "invalid", message: cause.message }),
      ),
    )

    const prepare = Effect.fn("WorkflowRuns.prepare")(
      function* (call: Call, stored = false) {
        const parent = yield* sessions.get(call.ctx.sessionID)
        const message = yield* sessions.findMessage(parent.id, (message) => message.info.id === call.ctx.messageID)
        if (Option.isNone(message) || message.value.info.role !== "assistant")
          return yield* new Error({
            code: "invalid",
            message: "Workflow validation requires the calling assistant's model.",
          })
        const model = message.value.info
        const prepared = yield* plan(
          call.input,
          {
            agent: call.ctx.agent,
            permission: parent.permission,
            model,
            guest: yield* guests.marked(parent.id),
            effort: call.ctx.extra?.effort,
            passdown: call.ctx.extra?.passdown,
          },
          call.ctx.extra?.[WorkflowMarkers.USER_START] === true ? "owner" : "model",
          stored,
        )
        return { ...prepared, parent, model }
      },
      Effect.mapError((cause) =>
        cause instanceof Error ? cause : new Error({ code: "invalid", message: cause.message }),
      ),
    )

    const resolve: Interface["resolve"] = Effect.fn("WorkflowRuns.resolve")(
      function* (sessionID, original) {
        if (original.runID) {
          const prior = yield* sessions.get(SessionID.make(original.runID))
          if (prior.parentID !== sessionID || SubagentLifecycle.read(prior)?.workflow?.role !== "run")
            return yield* new Error({
              code: "not_found",
              message: "That workflow does not belong to this conversation.",
            })
        }
        const saved = original.runID
          ? yield* sessions.findMessage(
              SessionID.make(original.runID!),
              (message) =>
                message.info.role === "user" &&
                message.parts.some((part) => part.type === "text" && part.metadata?.[WorkflowMarkers.SPEC] === true),
            )
          : Option.none()
        const text = Option.isSome(saved)
          ? saved.value.parts.find((part) => part.type === "text" && part.metadata?.[WorkflowMarkers.SPEC] === true)
          : undefined
        const old =
          text?.type === "text" ? Schema.decodeUnknownOption(Schema.UnknownFromJsonString)(text.text) : Option.none()
        const oldInput = Option.isSome(old)
          ? Schema.decodeUnknownOption(
              Schema.Struct({
                spec: Schema.String,
                inputs: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
                playbook: Schema.optional(Schema.Struct({ name: Schema.String, hash: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)) })),
              }),
            )(old.value)
          : Option.none()
        if (original.runID && original.spec === undefined && original.name === undefined && Option.isNone(oldInput))
          return yield* new Error({ code: "invalid", message: "The saved workflow spec is missing or invalid." })
        const input = { ...(Option.isSome(oldInput) ? oldInput.value : {}), ...original }
        if (original.name !== undefined) delete input.spec
        return {
          input,
          stored: original.runID !== undefined && original.spec === undefined && original.name === undefined,
        }
      },
      Effect.mapError((cause) =>
        cause instanceof Error ? cause : new Error({ code: "invalid", message: cause.message }),
      ),
    )

    const preview: Interface["preview"] = Effect.fn("WorkflowRuns.preview")(function* (input, context, stored = false) {
      const result = yield* plan(input, context, "owner", stored)
      return {
        ok: result.built.ok,
        issues: result.built.issues,
        warnings: result.built.warnings,
        ...(result.built.plan ? { plan: result.built.plan } : {}),
      }
    })

    const validate: Interface["validate"] = Effect.fn("WorkflowRuns.validate")(function* (call) {
      const result = yield* prepare(call)
      return {
        ok: result.built.ok,
        issues: result.built.issues,
        warnings: result.built.warnings,
        ...(result.built.plan ? { plan: result.built.plan } : {}),
      }
    })

    const launch: Interface["launch"] = Effect.fn("WorkflowRuns.launch")(
      function* (call) {
        const parent = yield* sessions.get(call.ctx.sessionID)
        if (parent.parentID)
          return yield* new Error({ code: "forbidden", message: "Workflows start from the main agent." })
        if (yield* guests.marked(parent.id))
          return yield* new Error({ code: "forbidden", message: "Workflows are unavailable in guest conversations." })
        if (!flags.backgroundSubagents)
          return yield* new Error({
            code: "forbidden",
            message: "Background subagents are turned off; workflows cannot start.",
          })
        const size = call.ctx.extra?.taskSize as TaskSizeContext | undefined
        if (size?.capped || size?.tier === "light" || size?.tier === "chat")
          return yield* new Error({
            code: "forbidden",
            message: "Workflows cannot start on a capped or Light request.",
          })
        if (call.ctx.extra?.[WorkflowMarkers.TASK_OFFERED] !== true)
          return yield* new Error({
            code: "forbidden",
            message: "Workflows require task to be offered in this request.",
          })
        const map = yield* InstanceState.get(locks)
        const lock = map.get(parent.id) ?? Semaphore.makeUnsafe(1)
        map.set(parent.id, lock)
        return yield* Effect.gen(function* () {
          const prior = call.input.runID ? yield* sessions.get(SessionID.make(call.input.runID)) : undefined
          const previous = prior && SubagentLifecycle.read(prior)
          if (prior && (prior.parentID !== parent.id || previous?.workflow?.role !== "run"))
            return yield* new Error({
              code: "not_found",
              message: "That workflow does not belong to this conversation.",
            })
          // Observation reconciles abandoned coordinators before counting the conversation's live runs.
          const board = yield* tasks.list({ sessionID: parent.id, active: true, limit: 1000 })
          if (
            prior &&
            board.tasks.some(
              (task) => task.id === prior.id && ["running", "queued", "waiting_on_user"].includes(task.status),
            )
          )
            return yield* new Error({ code: "running", message: "This workflow is already running." })
          const { input, stored } = yield* resolve(parent.id, call.input)
          const prepared = yield* prepare({ ...call, input }, stored)
          if (!prepared.built.ok || !prepared.built.plan || !prepared.built.limits || !prepared.spec || !prepared.model)
            return yield* new Error({
              code: "invalid",
              message:
                prepared.built.issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n") ||
                "Invalid workflow.",
              ...(prepared.built.issues.length ? { issues: prepared.built.issues } : {}),
            })
          const live = board.tasks.filter((task) => task.workflow?.role === "run")
          if (board.truncated || live.length >= prepared.built.limits.runs)
            return yield* new Error({
              code: "limit",
              message: TaskLimits.workflowRuns(live[0]?.id ?? "another run").message,
            })
          const cfg = yield* config.get()
          const histories = call.ctx.history
            ? yield* call.ctx.history()
            : yield* sessions.messages({ sessionID: parent.id })
          // A settled child's web or MCP hold already rides on the parent's task part or note (G.3). Only a child whose
          // result has not reached the parent yet is read itself, and only its recent messages: loading every child's
          // whole history (earlier runs hold hundreds of briefs) inside this lock would not scale.
          const taints = [SessionMemory.taint(histories)]
          let pending = 0
          for (const child of yield* sessions.children(parent.id)) {
            const record = SubagentLifecycle.read(child)
            if (!record || record.workflow || pending >= WorkflowMarkers.MAX_READY) continue
            if (!SubagentLifecycle.open(record) && (!record.notification || record.notification.messageID)) continue
            pending += 1
            taints.push(SessionMemory.taint(yield* sessions.messages({ sessionID: child.id, limit: 50 })))
          }
          const reason = taints.includes("web")
            ? "web"
            : taints.includes("mcp")
              ? "mcp"
              : process.env[ChildEnvironment.AGENT_MARKER] !== undefined
                ? "agent"
                : prepared.built.large || prepared.ceiling
                  ? "large"
                  : undefined
          // Owner forms already display the checked plan and share bands before Run. Model-facing launches still ask
          // every time when a Codium estimate is present, even under the ordinary workflow allow setting.
          if (call.ctx.extra?.[WorkflowMarkers.USER_START] !== true)
            yield* call.ctx.ask({
              permission: "workflow",
              patterns: [PermissionPolicy.workflowPattern(reason)],
              always: reason ? [] : ["run"],
              metadata: {
                ...prepared.built.plan,
                delegated: TaskLimits.resolve(cfg, false).budget,
                models: prepared.models,
                warnings: prepared.built.warnings,
              },
            })
          if (yield* guests.marked(parent.id))
            return yield* new Error({
              code: "forbidden",
              message:
                "A guest joined while the workflow was being approved. Workflows are unavailable in guest conversations.",
            })
          const current = yield* prepare({ ...call, input }, stored)
          if (
            !current.built.ok ||
            WorkflowPlan.canonical(current.parent.permission ?? []) !==
              WorkflowPlan.canonical(prepared.parent.permission ?? []) ||
            WorkflowPlan.canonical(current.built.plan) !== WorkflowPlan.canonical(prepared.built.plan) ||
            WorkflowPlan.canonical(current.models) !== WorkflowPlan.canonical(prepared.models)
          )
            return yield* new Error({
              code: "forbidden",
              message:
                "The workflow's agent permissions or plan changed while approval was pending. Validate and approve the current plan again.",
            })
          const real = call.ctx.extra?.promptOps as TaskPromptOps | undefined
          if (!real)
            return yield* new Error({ code: "invalid", message: "Workflow requires the session prompt operations." })
          const task = yield* call.task()
          const state: { runID?: SessionID } = { runID: prior?.id }
          const title = input.title ?? prepared.spec.title
          const spec = prepared.spec
          const built = prepared.built
          const model = prepared.model
          const revision =
            previous?.workflow?.role === "run"
              ? previous.workflow.revision + Number(call.input.spec !== undefined || call.input.name !== undefined)
              : 1
          const marker: WorkflowMarkers.Run = {
            title,
            revision,
            callerAgent: call.ctx.agent,
            permissionKey: WorkflowPlan.key(prepared.parent.permission ?? []),
            codium: Billing.onlyCodium(prepared.built.plan.stages),
            // A run the owner starts finishes quietly. One the owner resumes reports as it did before: the main agent
            // that started it was told a report would come.
            ...(call.ctx.extra?.[WorkflowMarkers.USER_START] === true
              ? { quiet: input.quiet ?? (previous?.workflow?.role === "run" ? previous.workflow.quiet === true : true) }
              : previous?.workflow?.role === "run" && previous.workflow.quiet
                ? { quiet: true }
                : {}),
          }
          const ops: TaskPromptOps = {
            cancel: real.cancel,
            resolvePromptParts: real.resolvePromptParts,
            prompt: (prompt) =>
              Effect.gen(function* () {
                if (prompt.sessionID !== state.runID || prompt.agent !== WorkflowMarkers.WORKFLOW_AGENT)
                  return yield* real.prompt(prompt)
                const now = yield* Clock.currentTimeMillis
                const userID = prompt.messageID ?? MessageID.after(yield* sessions.newestMessageID(prompt.sessionID))
                yield* sessions.updateMessage({
                  id: userID,
                  sessionID: prompt.sessionID,
                  role: "user",
                  agent: WorkflowMarkers.WORKFLOW_AGENT,
                  model: { providerID: model.providerID, modelID: model.modelID },
                  time: { created: now },
                })
                yield* sessions.updatePart({
                  id: PartID.ascending(),
                  messageID: userID,
                  sessionID: prompt.sessionID,
                  type: "text",
                  synthetic: true,
                  text: JSON.stringify({ spec: JSON.stringify(spec), inputs: input.inputs ?? {}, ...(prepared.playbook ? { playbook: prepared.playbook } : {}) }),
                  metadata: { [WorkflowMarkers.SPEC]: true },
                })
                const result = yield* WorkflowRunner.run({
                  runID: prompt.sessionID,
                  rootID: parent.id,
                  spec,
                  built,
                  agents: prepared.agents,
                  retryFailed: input.retryFailed,
                  sessions,
                  task,
                  ops: real,
                  ask: call.ctx.ask,
                  extra: {
                    ...call.ctx.extra,
                    [WorkflowMarkers.RUN]: undefined,
                    [WorkflowMarkers.USER_START]: undefined,
                    [WorkflowMarkers.PLAYBOOK_MODELS]: prepared.roleModels,
                  },
                  message: {
                    parentID: userID,
                    providerID: model.providerID,
                    modelID: model.modelID,
                    path: model.path,
                    ...(model.variant ? { variant: model.variant } : {}),
                  },
                  events,
                  guard,
                  sources,
                  truncate,
                  fs,
                  checkpoints,
                })
                const last = yield* sessions.findMessage(
                  prompt.sessionID,
                  (message) => message.info.role === "assistant",
                )
                if (Option.isNone(last) || last.value.info.role !== "assistant")
                  return yield* Effect.die(new globalThis.Error("Workflow produced no report message."))
                if (result.outcome === "failed") {
                  const info = yield* sessions.updateMessage({
                    ...last.value.info,
                    error: { name: "APIError", data: { message: result.report.split("\n")[0], isRetryable: false } },
                  })
                  return { ...last.value, info }
                }
                return last.value
              }).pipe(Effect.orDie),
          }
          const savedValue =
            prior && previous?.workflow?.role === "run"
              ? yield* WorkflowCheckpoint.load(checkpoints, prior.id, previous)
              : undefined
          const savedState = savedValue === undefined ? undefined : yield* WorkflowState.decode(savedValue)
          const used = savedState?.usage
          const steps = built.limits!.steps - (used?.steps ?? 0)
          const usd = built.limits!.usd === undefined ? undefined : built.limits!.usd - (used?.spentUsd ?? 0)
          if (steps <= 0 || (usd !== undefined && usd <= 0))
            return yield* new Error({
              code: "limit",
              message: "This workflow has used its step or spend budget; raise its limits before resuming.",
            })
          yield* task.execute(
            {
              description: title,
              prompt: JSON.stringify(spec),
              subagent_type: WorkflowMarkers.WORKFLOW_AGENT,
              background: true,
              ...(prior ? { task_id: prior.id } : {}),
              budget: { steps, ...(usd === undefined ? {} : { usd }) },
            },
            {
              ...call.ctx,
              extra: { ...call.ctx.extra, promptOps: ops, [WorkflowMarkers.RUN]: marker },
              metadata: (value) =>
                Effect.gen(function* () {
                  if (typeof value.metadata?.sessionId === "string")
                    state.runID = SessionID.make(value.metadata.sessionId)
                  yield* call.ctx.metadata(value)
                }),
            },
          )
          if (!state.runID)
            return yield* new Error({ code: "invalid", message: "Workflow did not create a run session." })
          return { runID: state.runID, title, plan: built.plan! }
        }).pipe(lock.withPermits(1))
      },
      Effect.mapError((cause) =>
        cause instanceof Error ? cause : new Error({ code: "invalid", message: cause.message }),
      ),
    )
    return Service.of({ preview, resolve, validate, launch })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Session.node,
    Agent.node,
    Config.node,
    Provider.node,
    FreeModelGuests.node,
    RuntimeFlags.node,
    WorkflowLibrary.node,
    TaskManager.node,
    SpendGuard.node,
    EventV2Bridge.node,
    WorkflowSources.node,
    Truncate.node,
    LayerNodePlatform.filesystem,
    WorkflowCheckpointStore.node,
  ],
})
export * as WorkflowRuns from "./runs"
