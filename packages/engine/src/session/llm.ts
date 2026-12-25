import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { llmClient } from "@vectordevai/core/effect/app-node-platform"
import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Provider } from "@/provider/provider"
import { ModelSlots } from "@vectordevai/core/local-mode/model-slots"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { serviceUse } from "@vectordevai/core/effect/service-use"
import { providerCredentialAllowed, providerUsable } from "@vectordevai/core/provider-policy"
import { Context, Effect, Exit, Layer, Schema } from "effect"
import * as Stream from "effect/Stream"
import { streamText, wrapLanguageModel, type ModelMessage, type Tool } from "ai"
import type { LLMEvent, UsageInput } from "@vectordevai/llm"
import type { TaskSize } from "@vectordevai/core/task-size"
import { LLMClient } from "@vectordevai/llm/route"
import type { LLMClientService } from "@vectordevai/llm/route"
import type { GitLabWorkflowLanguageModel } from "gitlab-ai-provider"
import { ProviderTransform } from "@/provider/transform"
import { Config } from "@/config/config"
import type { Agent } from "@/agent/agent"
import type { MessageV2 } from "./message-v2"
import { Plugin } from "@/plugin"
import { Permission } from "@/permission"
import { EventV2Bridge } from "@/event-v2-bridge"
import { EventV2 } from "@vectordevai/core/event"
import { Wildcard } from "@/util/wildcard"
import { SessionID } from "@/session/schema"
import { Auth } from "@/auth"
import { EffectBridge } from "@/effect/bridge"
import { RuntimeFlags } from "@/effect/runtime-flags"
import * as Option from "effect/Option"
import { LLMAISDK } from "./llm/ai-sdk"
import { LLMNativeRuntime } from "./llm/native-runtime"
import { LLMRequestPrep } from "./llm/request"
import { reviewRequestProjection } from "./review-request-size"
import { SessionAdmission } from "./admission"
import { LLMTiming } from "./llm/timing"
import { NativePatch } from "./llm/native-patch"
import { Session } from "./session"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { EgressAttribution } from "@vectordevai/core/local-mode/attribution"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { ToolOrder } from "./llm/tool-order"
import { REQUEST_ID_HEADER } from "@/plugin/openai/transport"
import { Database } from "@vectordevai/core/database/database"
import { ReviewMemoryFence } from "@vectordevai/core/review/memory-fence"
import { ComputerNative } from "@/computer/native"
import { ComputerModels } from "@/computer/models"
import { ComputerGeneric } from "@/computer/generic"
import { ZdrLog } from "@/zdr/log"
import { ReviewRoutes } from "@/review/route"

export const OUTPUT_TOKEN_MAX = ProviderTransform.OUTPUT_TOKEN_MAX

const INHERITED = Symbol("vector.computer-inherited-message")

export type StreamInput = {
  reviewFirstRequest?: SessionAdmission.ReviewFirstRequest
  user: SessionV1.User
  sessionID: string
  parentSessionID?: string
  // Set only from the user's validated mention marker, not model or screen text.
  computerRequested?: boolean
  model: Provider.Model
  agent: Agent.Info
  permission?: PermissionV1.Ruleset
  // False when the agent may not launch the explore specialist, so the provider prompt does not suggest it.
  explore?: boolean
  // System parts that are the same for every session of the agent on the model. They are sent with the provider prompt
  // as a block of their own, ahead of `system`, so the provider's prompt cache can reuse that block across sessions.
  stableSystem?: string[]
  system: string[]
  messages: ModelMessage[]
  small?: boolean
  // The longest reply there is room for, where that is less than the model's own limit.
  room?: number
  // The longest reply to ask for before a provider has counted anything, not counting thinking that comes on top of it.
  most?: number
  // Hears what became of the limit of this request's reply: whether it was cut to `room` or `most`, and whether it is the
  // shortest there is (or none is named), so that the same request with less room would be the same again.
  limited?: (reply: { cut: boolean; shortest: boolean }) => void
  // Reasoning effort from the request's task size (LLMRequestPrep.prepare).
  effort?: TaskSize.Effort
  tools: Record<string, Tool>
  // What a Vector Codium request is for (X-Vector-Purpose): "title", "brain", a Vectorscope review's "review"; without
  // one, a judge agent's request is "judge" and anything else "chat".
  purpose?: ModelPlanStatus.Purpose
  /** Server-derived pinned review context; model/provider options may not replace it. */
  pinnedContext?: true
  retries?: number
  // "required" is sent as "auto" where the provider refuses forced tool use with thinking on
  // (ProviderTransform.toolChoice); `chose` hears what was sent.
  toolChoice?: "auto" | "required" | "none"
  chose?: (toolChoice: "auto" | "required" | "none" | undefined) => void
  // false turns Anthropic thinking off, for a closing step that must force a tool call.
  thinking?: false
  // false for a request whose prefix is never sent again, such as a compaction summary: cache breakpoints would only
  // make the provider bill its whole input at the cache-write premium.
  cache?: boolean
  // The prompt cache key to send instead of the session's (promptCacheKey, prompt_cache_key), such as a fork's root's
  // on its first request. Affinity and session headers keep the session's own IDs.
  cacheKey?: string
  // The index in `messages` of a fork's last inherited message, which takes the non-final cache breakpoint.
  boundary?: number
  // Runs with the request's system blocks and tool definitions as they are about to be sent.
  prepared?: (request: { readonly system: string[]; readonly tools: Record<string, Tool> }) => Effect.Effect<void>
  // Called with usage the provider reports as it starts a response, before the step finishes. Interrupted streams
  // may report nothing more, so these counters remain a known subtotal with incomplete final usage.
  started?: (usage: UsageInput) => void
  // The SDK accepted a streaming response, even when no usage or content chunk has arrived yet.
  accepted?: () => void
  // Called at the first event of the response, once the provider has the request and is answering it.
  answering?: () => void
  // Asked before each attempt, so also before one that waited: why these messages may no longer go to this model.
  withheld?: Effect.Effect<string | undefined>
  // What the request carries out of the brain (personal memory, private document passages, repository excerpts), for
  // Vector Local's network log. It travels in the request's attribution, never in a header.
  carried?: LocalMode.Carried
}

export type StreamRequest = StreamInput & {
  abort: AbortSignal
  requestID: string
}

export interface Interface {
  readonly stream: (input: StreamInput) => Stream.Stream<LLMEvent, unknown>
}

export class Service extends Context.Service<Service, Interface>()("@vector/LLM") {}

export const use = serviceUse(Service)

const live: Layer.Layer<
  Service,
  never,
  | Auth.Service
  | Config.Service
  | Provider.Service
  | Plugin.Service
  | Permission.Service
  | EventV2Bridge.Service
  | LLMClientService
  | RuntimeFlags.Service
  | ModelSlots.Service
  | Session.Service
  | Database.Service
> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const auth = yield* Auth.Service
    const config = yield* Config.Service
    const provider = yield* Provider.Service
    const plugin = yield* Plugin.Service
    const perm = yield* Permission.Service
    const events = yield* EventV2Bridge.Service
    const llmClient = yield* LLMClient.Service
    const flags = yield* RuntimeFlags.Service
    const slots = yield* ModelSlots.Service
    const sessions = yield* Session.Service
    const database = yield* Database.Service
    const memory = ReviewMemoryFence.make(database.db)
    const ordinary = (sessionID: string) =>
      Effect.gen(function* () {
        const parsed = Schema.decodeUnknownOption(SessionID)(sessionID)
        if (Option.isNone(parsed) || (yield* memory.requiresLease(parsed.value)))
          return yield* new ReviewMemoryFence.Refused({
            message: "The review memory history boundary is unavailable.",
          })
      })
    const computerNative = ComputerNative.make()
    const computerGeneric = ComputerGeneric.make()
    const unsubscribeComputer = yield* events.listen((event) => {
      if (event.type !== SessionV1.Event.Deleted.type) return Effect.void
      const data = event.data
      if (typeof data !== "object" || data === null || !("sessionID" in data) || typeof data.sessionID !== "string")
        return Effect.void
      const sessionID = data.sessionID
      return Effect.sync(() => {
        computerNative.forget(sessionID)
        computerGeneric.forget(sessionID)
      })
    })
    yield* Effect.addFinalizer(() => unsubscribeComputer)

    // The top of a session's parent chain, or the last ancestor that could still be read.
    const rootOf = (session: Session.Info): Effect.Effect<Session.Info> =>
      session.parentID
        ? sessions.get(session.parentID).pipe(
            Effect.flatMap(rootOf),
            Effect.catch(() => Effect.succeed(session)),
          )
        : Effect.succeed(session)

    // Who a model call is for, for the network log: the session, the root of its chain (so a subagent, a title,
    // a compaction, the judge and Vectorscope's helpers count in the session that started them), the agent, or a helper
    // session's internal name, and what the call carried out of the brain. It is read only while Vector Local or zero data
    // retention is on.
    const attribution = Effect.fnUntraced(function* (input: StreamRequest) {
      if (!Egress.recording()) return undefined
      const session = yield* sessions.get(SessionID.make(input.sessionID)).pipe(Effect.option)
      const root = Option.isSome(session) ? yield* rootOf(session.value) : undefined
      return {
        sessionID: input.sessionID,
        rootID: root?.id ?? input.parentSessionID ?? input.sessionID,
        agent: (Option.isSome(session) ? session.value.internal : undefined) ?? input.agent.name,
        purpose: "inference",
        carried: input.carried,
      } satisfies EgressAttribution.Info
    })

    const run = Effect.fn("LLM.run")(function* (input: StreamRequest) {
      yield* Effect.logInfo("stream", {
        providerID: input.model.providerID,
        modelID: input.model.id,
        "session.id": input.sessionID,
        "request.id": input.requestID,
        small: (input.small ?? false).toString(),
        agent: input.agent.name,
        mode: input.agent.mode,
      })

      // VS-23c (SF-12b): a "zdr" review session's call is decided before anything is read or a runtime chosen
      // (ReviewRoutes.turn): only its pass's own turns go on, and only on the AI SDK runtime below, whose fetch is
      // provider.ts's and holds the call; every other call of it or of its child is refused here. While zero data
      // retention is on for this computer, every call of every session goes on the AI SDK runtime only. Every other
      // call gets undefined and takes the path it took before.
      const zdr = ReviewRoutes.turn({
        sessionID: input.sessionID,
        parentSessionID: input.parentSessionID,
        agent: input.agent.name,
        small: input.small,
      })
      if (zdr && "refusal" in zdr) {
        ZdrLog.refusedCall({
          providerID: input.model.providerID,
          refusal: zdr.refusal,
          reason: "A review under zero data retention sends only its own turns.",
          session: yield* attribution(input),
        })
        return yield* Effect.fail(new ReviewRoutes.Refused(zdr.refusal, "session"))
      }

      // A small request is a title or a name: on a model server someone hosts, its reply stays short.
      const laned = input.small ? Provider.brief(input.model) : input.model
      const [language, cfg, item, info] = yield* Effect.all(
        [
          provider.getLanguage(laned),
          config.get(),
          provider.getProvider(input.model.providerID),
          auth
            .get(input.model.providerID)
            .pipe(
              Effect.map((stored) =>
                stored &&
                providerCredentialAllowed(
                  input.model.providerID,
                  stored,
                  providerUsable(input.model.providerID, { npm: input.model.api.npm, api: input.model.api.url }),
                )
                  ? stored
                  : undefined,
              ),
            ),
        ],
        { concurrency: "unbounded" },
      )

      // The GitLab provider package is large. Its workflow models come only from its bundled SDK, which the provider
      // loads for this npm name, so other models never load it here.
      const gitlab =
        input.model.api.npm === "gitlab-ai-provider"
          ? yield* Effect.promise(() => import("gitlab-ai-provider"))
          : undefined
      const isWorkflow = gitlab !== undefined && language instanceof gitlab.GitLabWorkflowLanguageModel
      // A workflow model sends over a connection of its own (the GitLab Duo workflow service's), which provider.ts's
      // fetch never sees, so a "zdr" review session never sends on one, nor does anything while zero data retention is
      // on for this computer.
      if (zdr && isWorkflow) {
        ZdrLog.refusedCall({
          providerID: input.model.providerID,
          refusal: "forwarding-provider",
          url: input.model.api.url,
          session: yield* attribution(input),
        })
        return yield* Effect.fail(
          zdr.site === "global"
            ? new ReviewRoutes.Refused("forwarding-provider", "global", { provider: input.model.providerID })
            : new ReviewRoutes.Refused("unknown-destination", "session"),
        )
      }
      const prepared = yield* LLMRequestPrep.prepare({
        ...input,
        provider: item,
        auth: info,
        plugin,
        flags,
        isWorkflow,
      })
      // The repository instructions, definitions or model revision may have changed after dispatch planning.
      // Check this exact, prepared invocation before constructing its provider stream or executing any of its tools.
      if (input.reviewFirstRequest) {
        const { maxTokens, checked } = input.reviewFirstRequest
        const stockHooks = plugin.reviewRequestHooks && (yield* plugin.reviewRequestHooks())
        const measured =
          !stockHooks ||
          (!flags.pure && cfg.plugin_origins?.length) ||
          isWorkflow ||
          (!zdr && flags.experimentalNativeLlm) ||
          input.computerRequested
            ? undefined
            : yield* reviewRequestProjection({ prepared, model: input.model })
        const tokens = measured?.promptTokens
        checked(tokens)
        if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0 || tokens === undefined || tokens > maxTokens)
          return yield* Effect.fail(new SessionAdmission.ReviewFirstRequestBudget())
      }
      if (input.prepared) yield* input.prepared(prepared)
      if (
        input.model.providerID === "openai" &&
        info &&
        !flags.disableDefaultPlugins &&
        typeof item.options.fetch === "function"
      )
        Object.assign(prepared.headers, { [REQUEST_ID_HEADER]: input.requestID })
      const options =
        input.thinking === false
          ? ProviderTransform.withoutThinking(prepared.params.options, input.model)
          : prepared.params.options
      const toolChoice = ProviderTransform.toolChoice(input.model, options, input.toolChoice)
      input.chose?.(toolChoice)

      // Wire up toolExecutor for DWS workflow models so that tool calls
      // from the workflow service are executed via vector's tool system
      // and results sent back over the WebSocket.
      const bridge = yield* EffectBridge.make()
      if (isWorkflow) {
        const workflowModel = language as GitLabWorkflowLanguageModel & {
          sessionID?: string
          sessionPreapprovedTools?: string[]
          approvalHandler?: (approvalTools: { name: string; args: string }[]) => Promise<{ approved: boolean }>
        }
        workflowModel.sessionID = input.sessionID
        workflowModel.systemPrompt = prepared.system.join("\n")
        workflowModel.toolExecutor = async (toolName, argsJson, _requestID) => {
          const t = prepared.tools[toolName]
          if (!t || !t.execute) {
            return { result: "", error: `Unknown tool: ${toolName}` }
          }
          try {
            const result = await t.execute!(JSON.parse(argsJson), {
              toolCallId: _requestID,
              messages: input.messages,
              abortSignal: input.abort,
            })
            const output = typeof result === "string" ? result : (result?.output ?? JSON.stringify(result))
            return {
              result: output,
              metadata: typeof result === "object" ? result?.metadata : undefined,
              title: typeof result === "object" ? result?.title : undefined,
            }
          } catch (e: any) {
            return { result: "", error: e.message ?? String(e) }
          }
        }

        const ruleset = Permission.joined(input.agent.permission ?? [], input.permission)
        workflowModel.sessionPreapprovedTools = Object.keys(prepared.tools).filter((name) => {
          const match = ruleset.findLast((rule) => Wildcard.match(name, rule.permission))
          return !match || match.action !== "ask"
        })

        const approvedToolsForSession = new Set<string>()
        workflowModel.approvalHandler = bridge.bind(async (approvalTools) => {
          const uniqueNames = [...new Set(approvalTools.map((t: { name: string }) => t.name))] as string[]
          // Auto-approve tools that were already approved in this session
          // (prevents infinite approval loops for server-side MCP tools)
          if (uniqueNames.every((name) => approvedToolsForSession.has(name))) {
            return { approved: true }
          }

          const id = PermissionV1.ID.ascending()
          let unsub: EventV2.Unsubscribe | undefined
          try {
            unsub = await bridge.promise(
              events.listen((event) => {
                if (event.type !== Permission.Event.Replied.type) return Effect.void
                const data = event.data as EventV2.Data<typeof Permission.Event.Replied>
                if (data.requestID !== id) return Effect.void
                void data.reply
                return Effect.void
              }),
            )
            const toolPatterns = approvalTools.map((t: { name: string; args: string }) => {
              try {
                const parsed = JSON.parse(t.args) as Record<string, unknown>
                const title = (parsed?.title ?? parsed?.name ?? "") as string
                return title ? `${t.name}: ${title}` : t.name
              } catch {
                return t.name
              }
            })
            const uniquePatterns = [...new Set(toolPatterns)] as string[]
            await bridge.promise(
              perm.ask({
                id,
                sessionID: SessionID.make(input.sessionID),
                permission: "workflow_tool_approval",
                patterns: uniquePatterns,
                metadata: { tools: approvalTools },
                always: uniquePatterns,
                ruleset: [],
              }),
            )
            for (const name of uniqueNames) approvedToolsForSession.add(name)
            workflowModel.sessionPreapprovedTools = [...(workflowModel.sessionPreapprovedTools ?? []), ...uniqueNames]
            return { approved: true }
          } catch {
            return { approved: false }
          } finally {
            if (unsub) await bridge.promise(unsub)
          }
        })
      }

      // The OpenTelemetry tracer package loads only when the experimental exporter is configured.
      const tracer = yield* Effect.gen(function* () {
        if (!cfg.experimental?.openTelemetry) return undefined
        const { OtelTracer } = yield* Effect.promise(() => import("@effect/opentelemetry/Tracer"))
        return Option.getOrUndefined(yield* Effect.serviceOption(OtelTracer))
      })
      const telemetryTracer = tracer
        ? new Proxy(tracer, {
            get(target, prop, receiver) {
              if (prop !== "startSpan") return Reflect.get(target, prop, receiver)
              return (...args: Parameters<typeof target.startSpan>) => {
                const span = target.startSpan(...args)
                span.setAttribute("session.id", input.sessionID)
                return span
              }
            },
          })
        : undefined

      const scope = yield* attribution(input)
      // The AI SDK starts its request inside streamText, so the request and everything it waits on (its place at a model
      // server, the provider's fetch) run inside the attribution scope.
      const send = (options: Parameters<typeof streamText>[0]) =>
        scope ? EgressAttribution.run(scope, () => streamText(options)) : streamText(options)

      // Runtime seam: native is an opt-in adapter over @vectordevai/llm. It
      // either returns a ready LLMEvent stream or a concrete fallback reason.
      // VS-23c: it sends through @vectordevai/llm, not provider.ts's fetch, so the route rules could not hold its
      // requests: a "zdr" review session's turn never takes it, and never asks the computer adapter, whose choice
      // would select it.
      const nativeComputer =
        !zdr &&
        computerNative.wants({
          sessionID: input.sessionID,
          model: input.model,
          provider: item,
          auth: info,
          tools: prepared.tools,
          messages: prepared.messages,
          config: cfg,
          requested: input.computerRequested,
        })
      // Generic Anthropic replay can remove a whole old signed-reasoning message. Mark the inherited prefix before
      // that normalization so a fork's cache boundary still ends at its last surviving inherited message.
      const inheritedEnd =
        input.boundary === undefined ? undefined : prepared.messages.length - input.messages.length + input.boundary
      const tagged =
        inheritedEnd === undefined
          ? prepared.messages
          : prepared.messages.map((message, index) =>
              index <= inheritedEnd ? Object.assign({ ...message }, { [INHERITED]: true }) : message,
            )
      const prepareGeneric = () =>
        computerGeneric.prepare({
          sessionID: input.sessionID,
          model: input.model,
          messages: tagged,
          tools: prepared.tools,
          options,
          config: cfg,
        })
      // Generic computer tools need the same stable definition and context clearing on either LLM runtime.
      // A native computer turn must not create a generic snapshot that was never sent to the provider.
      const genericComputer = nativeComputer ? undefined : prepareGeneric()
      if (!zdr && (flags.experimentalNativeLlm || nativeComputer)) {
        const nativeMessages = genericComputer?.messages ?? tagged
        const boundary = inheritedEnd === undefined ? undefined : inheritedBoundary(nativeMessages)
        yield* ordinary(input.sessionID)
        const native = LLMNativeRuntime.stream({
          model: input.model,
          provider: item,
          auth: info,
          llmClient,
          messages: nativeMessages,
          tools: genericComputer?.tools ?? prepared.tools,
          toolChoice,
          temperature: prepared.params.temperature,
          topP: prepared.params.topP,
          topK: prepared.params.topK,
          maxOutputTokens: prepared.params.maxOutputTokens,
          providerOptions:
            nativeComputer && ComputerModels.native(input.model) === "anthropic"
              ? ComputerGeneric.clearing({
                  model: input.model,
                  messages: prepared.messages,
                  tools: prepared.tools,
                  options,
                  config: cfg,
                })
              : (genericComputer?.options ?? options),
          headers: prepared.headers,
          abort: input.abort,
          computer: nativeComputer ? ComputerModels.native(input.model) : undefined,
          ...(input.cache === false ? { cache: false } : {}),
          // Native messages are not merged as the AI SDK's prompt is, so the boundary needs no promptIndex.
          ...(boundary === undefined ? {} : { boundary }),
        })
        if (native.type === "supported") {
          yield* Effect.logInfo("llm runtime selected", {
            "llm.runtime": "native",
            "llm.provider": input.model.providerID,
            "llm.model": input.model.id,
          })
          // The native runtime sends its requests itself, so on a server with a line (Provider.line) the stream holds
          // a permit in it, as getLanguage's requests do, until the reply ends.
          const line = yield* provider.line(input.model)
          const held = Stream.unwrap(
            Effect.gen(function* () {
              if (line)
                yield* slots.take({
                  origin: line.origin,
                  permits: line.permits,
                  priority: Provider.priorityOf(laned),
                  waits: Provider.waitsOf(laned),
                })
              // The native request is deferred. Its actual consumption can
              // follow a line/permit wait after the pure request lowerer ran.
              yield* ordinary(input.sessionID)
              return native.stream
            }),
          )
          return {
            type: "native" as const,
            stream: scope ? held.pipe(Stream.provideService(EgressAttribution.Reference, scope)) : held,
          }
        }
        yield* Effect.logInfo("llm runtime selected", {
          "llm.runtime": "ai-sdk",
          "llm.provider": input.model.providerID,
          "llm.model": input.model.id,
          "llm.native_unsupported_reason": native.reason,
        })
        yield* Effect.logInfo("native runtime unavailable; falling back to ai-sdk", {
          providerID: input.model.providerID,
          modelID: input.model.id,
          "session.id": input.sessionID,
          small: (input.small ?? false).toString(),
          agent: input.agent.name,
          mode: input.agent.mode,
          reason: native.reason,
        })
      }

      yield* Effect.logInfo("llm runtime selected", {
        "llm.runtime": "ai-sdk",
        "llm.provider": input.model.providerID,
        "llm.model": input.model.id,
      })
      const generic = genericComputer ?? prepareGeneric()
      const boundary = inheritedEnd === undefined ? undefined : inheritedBoundary(generic.messages)
      // Default runtime path: AI SDK owns provider execution and tool dispatch;
      // LLMAISDK.toLLMEvents below normalizes fullStream parts for the processor.
      yield* ordinary(input.sessionID)
      return {
        type: "ai-sdk" as const,
        result: send({
          onError(error) {
            bridge.fork(
              Effect.logError("stream error", {
                providerID: input.model.providerID,
                modelID: input.model.id,
                "session.id": input.sessionID,
                small: (input.small ?? false).toString(),
                agent: input.agent.name,
                mode: input.agent.mode,
                error,
              }),
            )
          },
          // Copilot returns the authoritative billed amount only in provider-specific response fields, and Anthropic
          // reports a response's input usage in message_start, which the SDK holds back until the response finishes.
          includeRawChunks:
            input.model.providerID.includes("github-copilot") ||
            input.model.api.npm === "@ai-sdk/openai" ||
            input.model.api.npm === "@ai-sdk/anthropic" ||
            input.model.api.npm === "@ai-sdk/google-vertex/anthropic",
          async experimental_repairToolCall(failed) {
            const lower = failed.toolCall.toolName.toLowerCase()
            if (lower !== failed.toolCall.toolName && generic.tools[lower]) {
              return {
                ...failed.toolCall,
                toolName: lower,
              }
            }
            return {
              ...failed.toolCall,
              input: JSON.stringify({
                tool: failed.toolCall.toolName,
                error: failed.error.message,
              }),
              toolName: "invalid",
            }
          },
          temperature: prepared.params.temperature,
          topP: prepared.params.topP,
          topK: prepared.params.topK,
          providerOptions: ProviderTransform.providerOptions(input.model, generic.options),
          activeTools: Object.keys(generic.tools).filter((x) => x !== "invalid"),
          // A workflow model runs its tools inside its own stream, so holding a shell call back to the end would wait
          // on itself.
          tools: isWorkflow ? generic.tools : ToolOrder.tools(generic.tools, input.abort),
          toolChoice,
          maxOutputTokens: prepared.params.maxOutputTokens,
          abortSignal: input.abort,
          headers: prepared.headers,
          maxRetries: input.retries ?? 0,
          messages: generic.messages,
          model: wrapLanguageModel({
            model: language,
            middleware: [
              {
                specificationVersion: "v3" as const,
                async transformParams(args) {
                  if (args.type === "stream") {
                    // @ts-expect-error
                    args.params.prompt = ProviderTransform.message(
                      args.params.prompt,
                      input.model,
                      prepared.messageTransformOptions,
                      input.cache !== false,
                      boundary === undefined ? undefined : LLMRequestPrep.promptIndex(generic.messages, boundary),
                    )
                  }
                  return args.params
                },
                async wrapStream({ doStream }) {
                  // The SDK defers language transport creation until this
                  // middleware runs, after streamText has returned.
                  await bridge.promise(ordinary(input.sessionID))
                  const response = await doStream()
                  input.accepted?.()
                  return response
                },
              },
              NativePatch.middleware({
                model: input.model,
                options,
                tool: prepared.tools.apply_patch,
              }),
              ...(isWorkflow ? [] : [ToolOrder.middleware()]),
            ],
          }),
          // A held call's prompt and reply never go into a span, which an exporter may send anywhere.
          experimental_telemetry: {
            isEnabled: cfg.experimental?.openTelemetry,
            recordInputs: !zdr,
            recordOutputs: !zdr,
            functionId: "session.llm",
            tracer: telemetryTracer,
            metadata: {
              userId: cfg.username ?? "unknown",
              sessionId: input.sessionID,
            },
          },
        }),
      }
    })

    const stream: Interface["stream"] = (input) => {
      // Pin the primitive Session ID with this request when its Stream is
      // constructed; deferred consumption never rereads a caller-owned ID.
      const request = Object.freeze({ ...input })
      return Stream.scoped(
        Stream.unwrap(
          Effect.gen(function* () {
            yield* ordinary(request.sessionID)
            const timing = LLMTiming.create()
            const requestID = crypto.randomUUID()
            const ctrl = yield* Effect.acquireRelease(
              Effect.sync(() => new AbortController()),
              (ctrl) => Effect.sync(() => ctrl.abort()),
            )
            yield* Effect.addFinalizer((exit) =>
              Effect.logInfo("llm request timing", {
                "session.id": request.sessionID,
                "request.id": requestID,
                providerID: request.model.providerID,
                modelID: request.model.id,
                agent: request.agent.name,
                small: request.small ?? false,
                ...timing.summary(
                  Exit.hasInterrupts(exit) ? "interrupted" : Exit.isFailure(exit) ? "failure" : "success",
                ),
              }),
            )

            const result = yield* run({ ...request, abort: ctrl.signal, requestID })
            timing.ready()
            let answered = false
            const observe = (event: LLMEvent) =>
              Effect.sync(() => {
                timing.observe(event)
                if (answered || event.type === "provider-error" || event.type === "finish") return
                answered = true
                request.answering?.()
              })

            if (result.type === "native") return result.stream.pipe(Stream.tap(observe))

            // Adapter seam: both runtimes expose the same LLMEvent stream. Native
            // already returns one; AI SDK streams are converted here.
            const state = LLMAISDK.adapterState()
            return Stream.fromAsyncIterable(result.result.fullStream, (e) =>
              e instanceof Error ? e : new Error(String(e)),
            ).pipe(
              Stream.tap((event) =>
                Effect.sync(() => {
                  const usage = event.type === "raw" ? LLMAISDK.startedUsage(event.rawValue) : undefined
                  if (usage) request.started?.(usage)
                }),
              ),
              Stream.mapEffect((event) => LLMAISDK.toLLMEvents(state, event)),
              Stream.flatMap((events) => Stream.fromIterable(events)),
              Stream.tap(observe),
            )
          }),
        ),
      )
    }

    return Service.of({ stream })
  }),
)

function inheritedBoundary(messages: readonly ModelMessage[]) {
  const index = messages.findLastIndex((message) => INHERITED in message)
  return index < 0 ? undefined : index
}

export const hasToolCalls = LLMRequestPrep.hasToolCalls

export const node = LayerNode.make({
  service: Service,
  layer: live,
  deps: [
    Auth.node,
    Config.node,
    Provider.node,
    Plugin.node,
    Permission.node,
    EventV2Bridge.node,
    llmClient,
    RuntimeFlags.node,
    ModelSlots.node,
    Session.node,
    Database.node,
  ],
})

export * as LLM from "./llm"
