import { expect, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { shareEnds } from "./share-until"

const user = (id: string, ...parts: Partial<Part>[]) => ({ id, role: "user", parts })
const answer = (id: string, parentID: string) => ({ id, role: "assistant", parentID, parts: [] })
const words = (text: string, synthetic = false) => ({ type: "text", text, synthetic }) as Partial<Part>
const picture = { type: "file", mime: "image/png", url: "data:image/png;base64,", filename: "a.png" } as Partial<Part>

const ends = (list: (ReturnType<typeof user> | ReturnType<typeof answer>)[], undone?: string) =>
  shareEnds({
    data: {
      message: {
        ses: list.map((item) => ({ ...item, sessionID: "ses", time: { created: 1 } }) as unknown as Message),
      },
      part: Object.fromEntries(list.map((item) => [item.id, item.parts as Part[]])),
    },
    sessionID: "ses",
    undone,
    attachment: "[attachment]",
  })

const chat = [
  user("m1", words("First question")),
  answer("m2", "m1"),
  // An automatic summary, and the engine's own message to go on.
  user("m3", { type: "compaction" } as Partial<Part>),
  answer("m4", "m3"),
  user("m5", words("Continue if you have next steps", true)),
  answer("m6", "m5"),
  user("m7", words(""), picture),
  answer("m8", "m7"),
  user("m9", words("Newest question")),
  answer("n1", "m9"),
]

test("lists the questions oldest first, and one that holds only files by its name", () => {
  expect(ends(chat).questions.map((message) => [message.id, message.text])).toEqual([
    ["m1", "First question"],
    ["m7", "[attachment]"],
    ["m9", "Newest question"],
  ])
})

test("the question being read is the one the message in view belongs to, never a later one", () => {
  expect(["m1", "m3", "m5", "m7", "m9"].map((id) => ends(chat).reading(id)?.id)).toEqual(["m1", "m1", "m1", "m7", "m9"])
  expect(ends(chat).reading(undefined)?.id).toBe("m9")
  // Nothing of the user's own stands before it: the first question, which holds the least.
  expect(ends(chat).reading("m0")?.id).toBe("m1")
  expect(ends([]).reading("m1")).toBeUndefined()
})

test("an answer ends after the part that follows an automatic summary", () => {
  expect(ends(chat).end("m1")).toBe("m6")
  expect(ends(chat).end("m7")).toBe("m8")
  expect(ends(chat).end("m9")).toBe("n1")
})

test("a question without an answer ends at itself, and one sent early keeps its own", () => {
  const queued = [
    user("m1", words("First")),
    answer("m2", "m1"),
    user("m3", words("Sent while the answer was written")),
    answer("m4", "m1"),
    answer("m5", "m3"),
    user("m6", words("Not answered yet")),
  ]
  expect(ends(queued).end("m1")).toBe("m4")
  expect(ends(queued).end("m3")).toBe("m5")
  expect(ends(queued).end("m6")).toBe("m6")
})

test("what an undo took back is not offered and never an end", () => {
  expect(ends(chat, "m9").questions.map((message) => message.id)).toEqual(["m1", "m7"])
  expect(ends(chat, "m9").reading("m9")?.id).toBe("m7")
  expect(ends(chat, "m6").end("m1")).toBe("m4")
})
