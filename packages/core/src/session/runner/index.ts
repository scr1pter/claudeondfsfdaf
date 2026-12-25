export * as SessionRunner from "./index"

import type { FreeModelsResume } from "../free-model-resume"
import type { LLMError } from "@vectordevai/llm"
import { Context, Effect, Schema } from "effect"
import { SessionSchema } from "../schema"
import type { ContextSnapshotDecodeError, MessageDecodeError } from "../error"
import { SessionRunnerModel } from "./model"
import type { SystemContext } from "../../system-context/index"
import type { ToolOutputStore } from "../../tool-output-store"
import type { ReviewMemoryFence } from "../../review/memory-fence"

export type RunError =
  | LLMError
  | FreeModelsResume.Rejected
  | SessionRunnerModel.Error
  | MessageDecodeError
  | ContextSnapshotDecodeError
  | SystemContext.InitializationBlocked
  | ToolOutputStore.Error
  | ReviewMemoryFence.Refused

/**
 * The settings this folder was opened with hold no longer, so the message about to be answered was not sent. It stays
 * recorded: the folder has to open anew and run the Session again there.
 */
export class OutdatedError extends Schema.TaggedErrorClass<OutdatedError>()("SessionRunner.OutdatedError", {
  /** The turn had begun: its message is out of the queue, and the next run answers it before it takes another. */
  began: Schema.Boolean,
}) {}

/** Runs one local continuation from already-recorded Session history. */
export interface Interface {
  /** Drains eligible durable work. Explicit runs perform one provider attempt even when no work is eligible. */
  readonly run: (input: {
    readonly sessionID: SessionSchema.ID
    readonly force: boolean
    /**
     * The folder was opened anew for this run, which goes on from the one an OutdatedError ended. What is still wrong
     * with its settings is the answer then.
     */
    readonly reopened?: Pick<OutdatedError, "began">
  }) => Effect.Effect<void, RunError | OutdatedError>
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/SessionRunner") {}
