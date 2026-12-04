/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import type { EventMemoryLearned, GlobalEvent } from "@vectordevai/sdk/v2"
import { tmpdir } from "../../../fixture/fixture"
import { directory, mount, wait } from "./sync-fixture"

function learnedEvent(id: string, properties: EventMemoryLearned["properties"]): GlobalEvent {
  return { directory, project: "proj_test", payload: { id, type: "memory.learned", properties } }
}

test("memory.learned keeps what Vector learned per session and message, each entry once", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const { app, emit, sync } = await mount(undefined, tmp.path)
  try {
    emit(learnedEvent("evt_learned_1", { sessionID: "ses_a", messageID: "msg_1", entryIDs: ["m1"] }))
    await wait(() => sync.data.session_learned.ses_a?.msg_1?.length === 1)
    // A later event for the same request adds to it; a replay of the first adds nothing.
    emit(learnedEvent("evt_learned_2", { sessionID: "ses_a", messageID: "msg_1", entryIDs: ["m1", "m2"] }))
    emit(learnedEvent("evt_learned_3", { sessionID: "ses_a", messageID: "msg_2", entryIDs: ["m3"] }))
    // With no message to show it under, or nothing learned, there is nothing to keep.
    emit(learnedEvent("evt_learned_4", { sessionID: "ses_b", entryIDs: ["m4"] }))
    emit(learnedEvent("evt_learned_5", { sessionID: "ses_b", messageID: "msg_9", entryIDs: [] }))
    await wait(() => sync.data.session_learned.ses_a?.msg_2?.length === 1)
    expect(sync.data.session_learned).toEqual({ ses_a: { msg_1: ["m1", "m2"], msg_2: ["m3"] } })
  } finally {
    app.renderer.destroy()
  }
})
