import { describe, expect, test } from "bun:test"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { SessionLive } from "@/session/live"
import { MessageID, PartID, SessionID } from "@/session/schema"

const sessionID = SessionID.descending()

/** An answer the engine stored and never closed, begun at `created`, with these parts. */
function open(
  created: number,
  input: Partial<SessionV1.Assistant> = {},
  parts: (base: { id: PartID; sessionID: SessionID; messageID: MessageID }) => SessionV1.Part[] = () => [],
): SessionV1.WithParts {
  const id = MessageID.ascending()
  return {
    info: {
      id,
      sessionID,
      parentID: MessageID.ascending(),
      role: "assistant",
      mode: "build",
      agent: "build",
      path: { cwd: "/repo", root: "/repo" },
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      modelID: ModelV2.ID.make("m"),
      providerID: ProviderV2.ID.make("p"),
      time: { created },
      ...input,
    },
    parts: parts({ id: PartID.ascending(), sessionID, messageID: id }),
  }
}

const before = performance.timeOrigin - 60_000

describe("a turn whose engine died", () => {
  test("reads as stopped where it was, with every open part closed", () => {
    const [read] = SessionLive.read([
      open(before, {}, (base) => [
        { ...base, type: "text", text: "Stored words", time: { start: before + 1, end: before + 5 } },
        { ...base, id: PartID.ascending(), type: "text", text: "", time: { start: before + 20 } },
        {
          ...base,
          id: PartID.ascending(),
          type: "tool",
          tool: "bash",
          callID: "call_1",
          state: { status: "running", input: { command: "sleep 9" }, time: { start: before + 10 } },
        },
      ]),
    ])
    expect(read.info).toMatchObject({
      error: { name: "MessageAbortedError" },
      time: { created: before, completed: before + 20 },
    })
    expect(read.parts).toMatchObject([
      { type: "text", text: "Stored words", time: { end: before + 5 } },
      { type: "text", text: "", time: { end: before + 20 } },
      {
        type: "tool",
        state: {
          status: "error",
          input: { command: "sleep 9" },
          metadata: { interrupted: true },
          time: { start: before + 10, end: before + 20 },
        },
      },
    ])
  })

  test("that had already said its last word reads as finished", () => {
    const [read] = SessionLive.read([open(before, { finish: "stop" })])
    expect(read.info).toMatchObject({ time: { completed: before } })
    expect("error" in read.info && read.info.error).toBeFalsy()
  })

  test("leaves alone what is closed, what this engine writes now, and the person's own messages", () => {
    const messages = [
      open(before, { time: { created: before, completed: before + 1 } }),
      open(Date.now()),
      {
        info: {
          id: MessageID.ascending(),
          sessionID,
          role: "user" as const,
          time: { created: before },
          agent: "build",
          model: { providerID: ProviderV2.ID.make("p"), modelID: ModelV2.ID.make("m") },
        },
        parts: [],
      },
    ]
    expect(SessionLive.read(messages)).toEqual(messages)
  })
})
