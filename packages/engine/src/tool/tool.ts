import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Effect, Schema } from "effect"
import { SessionV1 } from "@vectordevai/core/v1/session"
import type { JSONSchema7 } from "@ai-sdk/provider"
import type { MessageV2 } from "../session/message-v2"
import type { Permission } from "../permission"
import type { SessionID, MessageID } from "../session/schema"
import * as Truncate from "./truncate"
import type { GitMutation } from "./shell/git-mutation"
import { Agent } from "@/agent/agent"

interface Metadata {
  [key: string]: any
}

// TODO: remove this hack
export type DynamicDescription = (agent: Agent.Info) => Effect.Effect<string>

/**
 * Raised when the LLM calls a tool with arguments that fail the parameter
 * schema. This is the canonical "rewrite the input" tool error: the typed
 * error class makes it matchable upstream, and its `message` getter produces
 * the model-facing prose that the AI SDK feeds back as the tool result.
 */
export class InvalidArgumentsError extends Schema.TaggedErrorClass<InvalidArgumentsError>()(
  "ToolInvalidArgumentsError",
  {
    tool: Schema.String,
    detail: Schema.String,
  },
) {
  override get message() {
    return `The ${this.tool} tool was called with invalid arguments: ${this.detail}.\nPlease rewrite the input so it satisfies the expected schema.`
  }
}

export type WritableInput = {
  files: readonly string[]
  /** Detected shell targets that may replace/remove a directory and everything beneath it. */
  recursive?: readonly string[]
  git?: readonly GitMutation.Result[]
  via?: "shell" | "file"
}

export type Context<M extends Metadata = Metadata> = {
  sessionID: SessionID
  /** The session that launched this one, when it is a subagent: its user messages are a brief another agent wrote. */
  parentID?: SessionID
  messageID: MessageID
  agent: string
  abort: AbortSignal
  /** The attended prompt run, spanning provider requests; absent for standalone tool callers. */
  taskAbort?: AbortSignal
  callID?: string
  extra?: { [key: string]: unknown }
  /** Assignment scope supplied by the session runtime, never by model arguments. */
  ownedPaths?: readonly string[]
  getOwnedPaths?: () => Effect.Effect<readonly string[] | undefined>
  /** Runtime ownership check, repeated inside file locks. */
  assertWritable?(input: WritableInput): Effect.Effect<void>
  /**
   * Whether that session is in this conversation's family, supplied by the session runtime and never by model
   * arguments. Refusals name another conversation's subagent or session only when it is; absent, or when the answer
   * cannot be read, they name none.
   */
  inFamily?: (sessionID: string) => Effect.Effect<boolean>
  /** Verified guest disclosure checks supplied by the runtime, before filesystem access and before output. */
  assertReadable?(input: { files: readonly string[]; recursive?: boolean }): Effect.Effect<void>
  assertGitReadable?(input: { cwd: string; args?: string[]; env?: Record<string, string> }): Effect.Effect<void>
  assertOutput?(value: unknown): Effect.Effect<void>
  messages: SessionV1.WithParts[]
  /**
   * The whole conversation, with what a compaction folded away: the messages the session stored, then this step's.
   * `messages` is only what the model sees now. Absent, `messages` is all there is.
   */
  history?: () => Effect.Effect<SessionV1.WithParts[]>
  metadata(input: { title?: string; metadata?: M }): Effect.Effect<void>
  deniedResources?(input: Pick<PermissionV1.Request, "permission" | "patterns">): Effect.Effect<ReadonlyArray<string>>
  /** The patterns an `ask` for this permission would let through without a question. Never prompts. */
  allowedResources?(input: Pick<PermissionV1.Request, "permission" | "patterns">): Effect.Effect<ReadonlyArray<string>>
  /** Whether the conversation is in Manual now (session/manual.ts), where every command asks. Absent: it is not. */
  manual?(): Effect.Effect<boolean>
  /** Every deny rule that matches, from the agent, its configuration and the session. Never prompts. */
  denyRules?(permission: string, pattern: string): Effect.Effect<ReadonlyArray<PermissionV1.Rule>>
  /** Every rule that denies this permission, or that asks about something it names. Never prompts. */
  heldRules?(permission: string): Effect.Effect<ReadonlyArray<PermissionV1.Rule>>
  /**
   * Resolves with the person's answer, "once" or "always", so a tool can tell them apart; nothing when a rule allowed
   * the request without a prompt. A context that only checks rules may still return `Effect.void`.
   * A caller may choose the request ID when another process must verify this exact ask and reply.
   */
  ask(
    input: Omit<PermissionV1.Request, "id" | "sessionID" | "tool"> & { id?: PermissionV1.Request["id"] },
  ): Effect.Effect<void | "once" | "always">
}

export interface ExecuteResult<M extends Metadata = Metadata> {
  title: string
  metadata: M
  output: string
  attachments?: Omit<SessionV1.FilePart, "id" | "sessionID" | "messageID">[]
}

export interface Def<
  Parameters extends Schema.Decoder<unknown> = Schema.Decoder<unknown>,
  M extends Metadata = Metadata,
> {
  id: string
  description: string
  parameters: Parameters
  jsonSchema?: JSONSchema7
  execute(args: Schema.Schema.Type<Parameters>, ctx: Context): Effect.Effect<ExecuteResult<M>>
  formatValidationError?(error: unknown): string
}
export type DefWithoutID<
  Parameters extends Schema.Decoder<unknown> = Schema.Decoder<unknown>,
  M extends Metadata = Metadata,
> = Omit<Def<Parameters, M>, "id">

export interface Info<
  Parameters extends Schema.Decoder<unknown> = Schema.Decoder<unknown>,
  M extends Metadata = Metadata,
> {
  id: string
  init: () => Effect.Effect<DefWithoutID<Parameters, M>>
}

type Init<Parameters extends Schema.Decoder<unknown>, M extends Metadata> =
  | DefWithoutID<Parameters, M>
  | (() => Effect.Effect<DefWithoutID<Parameters, M>>)

export type InferParameters<T> =
  T extends Info<infer P, any>
    ? Schema.Schema.Type<P>
    : T extends Effect.Effect<Info<infer P, any>, any, any>
      ? Schema.Schema.Type<P>
      : never
export type InferMetadata<T> =
  T extends Info<any, infer M> ? M : T extends Effect.Effect<Info<any, infer M>, any, any> ? M : never

export type InferDef<T> =
  T extends Info<infer P, infer M>
    ? Def<P, M>
    : T extends Effect.Effect<Info<infer P, infer M>, any, any>
      ? Def<P, M>
      : never

function wrap<Parameters extends Schema.Decoder<unknown>, Result extends Metadata>(
  id: string,
  init: Init<Parameters, Result>,
  truncate: Truncate.Interface,
  agents: Agent.Interface,
) {
  return () =>
    Effect.gen(function* () {
      const toolInfo = typeof init === "function" ? { ...(yield* init()) } : { ...init }
      // Compile the parser closure once per tool init; `decodeUnknownEffect`
      // allocates a new closure per call, so hoisting avoids re-closing it for
      // every LLM tool invocation.
      const decode = Schema.decodeUnknownEffect(toolInfo.parameters)
      const execute = toolInfo.execute
      toolInfo.execute = (args, ctx) => {
        const attrs = {
          "tool.name": id,
          "session.id": ctx.sessionID,
          "message.id": ctx.messageID,
          ...(ctx.callID ? { "tool.call_id": ctx.callID } : {}),
        }
        return Effect.gen(function* () {
          const decoded = yield* decode(args).pipe(
            Effect.mapError(
              (error) =>
                new InvalidArgumentsError({
                  tool: id,
                  detail: toolInfo.formatValidationError ? toolInfo.formatValidationError(error) : String(error),
                }),
            ),
          )
          const result = yield* execute(decoded as Schema.Schema.Type<Parameters>, ctx)
          // Private raw output is refused before truncation can save it to a file the model may read later.
          if (ctx.assertOutput) yield* ctx.assertOutput(result)
          if (result.metadata.truncated !== undefined) {
            return result
          }
          const agent = yield* agents.get(ctx.agent)
          const truncated = yield* truncate.output(result.output, {}, agent)
          return {
            ...result,
            output: truncated.content,
            metadata: {
              ...result.metadata,
              truncated: truncated.truncated,
              ...(truncated.truncated && { outputPath: truncated.outputPath }),
            },
          }
        }).pipe(Effect.orDie, Effect.withSpan("Tool.execute", { attributes: attrs }))
      }
      return toolInfo
    })
}

export function define<
  Parameters extends Schema.Decoder<unknown>,
  Result extends Metadata,
  R,
  ID extends string = string,
>(
  id: ID,
  init: Effect.Effect<Init<Parameters, Result>, never, R>,
): Effect.Effect<Info<Parameters, Result>, never, R | Truncate.Service | Agent.Service> & { id: ID } {
  return Object.assign(
    Effect.gen(function* () {
      const resolved = yield* init
      const truncate = yield* Truncate.Service
      const agents = yield* Agent.Service
      return { id, init: wrap(id, resolved, truncate, agents) }
    }),
    { id },
  )
}

export function init<P extends Schema.Decoder<unknown>, M extends Metadata>(
  info: Info<P, M>,
): Effect.Effect<Def<P, M>> {
  return Effect.gen(function* () {
    const init = yield* info.init()
    return {
      ...init,
      id: info.id,
    }
  })
}

export * as Tool from "./tool"
