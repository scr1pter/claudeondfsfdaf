import { expect, test } from "bun:test"
import { startedUnderZdr } from "./started"

test("the engine's mark holds a conversation and every one under it", () => {
  const sessions: Record<string, Parameters<typeof startedUnderZdr>[1] extends (id: string) => infer S ? S : never> = {
    plain: { metadata: { vector: {} } },
    marked: { metadata: { "vector.zdr": { since: 1 } } },
    child: { parentID: "marked" },
    grandchild: { parentID: "child", metadata: {} },
    other: { parentID: "plain" },
    lost: { parentID: "gone" },
  }
  const started = (id?: string) => startedUnderZdr(id, (key) => sessions[key])
  expect(["marked", "child", "grandchild"].map(started)).toEqual([true, true, true])
  expect(["plain", "other", "lost", "gone", undefined].map(started)).toEqual([false, false, false, false, false])
})
