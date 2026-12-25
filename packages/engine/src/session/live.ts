import { SessionV1 } from "@vectordevai/core/v1/session"
import { MessageV2 } from "./message-v2"
import type { PartID } from "./schema"

/*
 * What a window reads of a conversation beyond its stored rows. While an answer is written its words are only sent,
 * and stored once at the end, so a window that opens in between would miss everything before it. And an answer whose
 * engine died is left open for good, as if it were still being written. The rows stay as they are.
 */

// The words of each part being written in this process, whichever instance or window asks for them.
const writing = new Map<PartID, string>()

/** Adds the next words of a part, and answers where in its text they stand. */
export function add(partID: PartID, words: string) {
  const text = writing.get(partID) ?? ""
  writing.set(partID, text + words)
  return text.length
}

/** A part was stored: from its end on, its row holds every word. */
export function stored(part: SessionV1.Part) {
  if (!writing.has(part.id) || (part.type !== "text" && part.type !== "reasoning")) return
  if (part.time && part.time.end === undefined) writing.set(part.id, part.text)
  else writing.delete(part.id)
}

// When this process started: an answer begun before it that is still open died with an earlier engine.
const BOOT = performance.timeOrigin

/** The messages with the words written so far, and a turn that an earlier engine left open as stopped where it was. */
export function read(messages: SessionV1.WithParts[]) {
  return messages.map((message): SessionV1.WithParts => {
    const info = message.info
    if (info.role !== "assistant" || info.time.completed !== undefined) return message
    if (info.time.created >= BOOT)
      return {
        info,
        parts: message.parts.map((part) => {
          const text = part.type === "text" || part.type === "reasoning" ? writing.get(part.id) : undefined
          return text === undefined ? part : { ...part, text }
        }),
      }
    const end = Math.max(info.time.created, ...message.parts.flatMap(times))
    // It died after its last word was stored, just before the message was closed.
    const finished = info.finish !== undefined && info.finish !== "tool-calls" && info.finish !== "unknown"
    return {
      info: {
        ...info,
        ...(finished || info.error
          ? {}
          : {
              error: MessageV2.fromError(new DOMException("Aborted", "AbortError"), {
                providerID: info.providerID,
                aborted: true,
              }),
            }),
        time: { ...info.time, completed: end },
      },
      parts: message.parts.map((part) => close(part, end)),
    }
  })
}

function times(part: SessionV1.Part) {
  if (part.type === "tool" && part.state.status !== "pending") {
    const time = part.state.time
    return ["end" in time ? time.end : time.start]
  }
  if (part.type !== "text" && part.type !== "reasoning") return []
  return part.time ? [part.time.end ?? part.time.start] : []
}

// The same endings a Stop gives the parts it cuts off (SessionProcessor's cleanup).
function close(part: SessionV1.Part, end: number): SessionV1.Part {
  if (part.type === "text") return part.time ? { ...part, time: { ...part.time, end: part.time.end ?? end } } : part
  if (part.type === "reasoning") return { ...part, time: { ...part.time, end: part.time.end ?? end } }
  if (part.type !== "tool" || (part.state.status !== "running" && part.state.status !== "pending")) return part
  return {
    ...part,
    state: {
      status: "error",
      input: part.state.input,
      error: "Tool execution aborted",
      metadata: { ...(part.state.status === "running" ? part.state.metadata : {}), interrupted: true },
      time: { start: part.state.status === "running" ? part.state.time.start : end, end },
    },
  }
}

export * as SessionLive from "./live"
