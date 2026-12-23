import { describe, expect, test } from "bun:test"
import type { Part } from "@vectordevai/sdk/v2"
import { Hands } from "@vectordevai/core/computer/hands"
import { computerMentions, mentionRanges } from "./computer-mentions"

const part = (text: string, extra: object = {}) =>
  ({ id: "p", sessionID: "s", messageID: "m", type: "text", text, ...extra }) as Part
const marker = (value: unknown) => part("", { synthetic: true, metadata: { [Hands.MARKER]: value } })

describe("computerMentions", () => {
  test("only the composer's synthetic marker makes a pill", () => {
    expect(computerMentions([part("@Hands open Notes")])).toEqual([])
    expect(computerMentions([part("@Hands", { metadata: { [Hands.MARKER]: { kind: "feature" } } })])).toEqual([])
    expect(computerMentions([marker({ kind: "feature" }), marker({ kind: "app", key: "k", name: "Notes" })])).toEqual([
      "@Hands",
      "@Notes",
    ])
    expect(computerMentions([marker(null), marker({ kind: "app" }), marker("feature")])).toEqual([])
  })
})

describe("mentionRanges", () => {
  const cut = (text: string, mentions: string[], taken: { start: number; end: number }[] = []) =>
    mentionRanges(text, mentions, taken).map((range) => [range.start, text.slice(range.start, range.end)])

  test("each takes the next whole word, so one marker never colours two", () => {
    expect(cut("@Hands and @Hands", ["@Hands"])).toEqual([[0, "@Hands"]])
    expect(cut("@Hands and @Hands", ["@Hands", "@Hands"])).toEqual([
      [0, "@Hands"],
      [11, "@Hands"],
    ])
    expect(cut("@Handsome me@Hands @Hands", ["@Hands"])).toEqual([[19, "@Hands"]])
  })

  test("text another pill holds is skipped, and a mention that is not there is left out", () => {
    expect(cut("@Notes @Notes", ["@Notes"], [{ start: 0, end: 6 }])).toEqual([[7, "@Notes"]])
    expect(cut("nothing here", ["@Hands"])).toEqual([])
  })
})
