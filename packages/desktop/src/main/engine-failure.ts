import { Option, Schema } from "effect"

const decodeReason = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ message: Schema.String })))

/**
 * The error a desktop run shows in its status when the engine refuses one of its requests. A 403 carries the engine's
 * own reason (its ForbiddenError message), such as zero data retention refusing the session API, and is shown as
 * written. Any other failure keeps its status and the start of its body.
 */
export function engineFailure(status: number, body: string) {
  const reason = status === 403 ? Option.getOrUndefined(decodeReason(body))?.message.trim().slice(0, 500) : undefined
  return new Error(reason || `Vector engine request failed (${status})${body ? `: ${body.slice(0, 500)}` : ""}`)
}
