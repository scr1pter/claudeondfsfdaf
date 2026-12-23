import { expect, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { shareEnds } from "./share-until"

const user = (id: string, ...parts: Partial<Part>[]) => ({ id, role: "user", parts })
const answer = (id: string, parentID: string, ...parts: Partial<Part>[]) => ({ id, role: "assistant", parentID, parts })
const at = <Item>(created: number, item: Item) => ({ ...item, time: { created } })
const words = (text: string, synthetic = false) => ({ type: "text", text, synthetic }) as Partial<Part>
const picture = { type: "file", mime: "image/png", url: "data:image/png;base64,", filename: "a.png" } as Partial<Part>

const ends = (list: (ReturnType<typeof user> | ReturnType<typeof answer>)[], undone?: string) =>
  shareEnds({
    data: {
      message: {
        ses: list.map((item) => ({ time: { created: 1 }, ...item, sessionID: "ses" }) as unknown as Message),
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

test("a command and a command line are entries of their own, and the answer before them stops there", () => {
  const review = { type: "subtask", command: "review", description: "Review changes", prompt: "…" } as Partial<Part>
  const run = { type: "tool", tool: "bash", state: { input: { command: "git status" } } } as unknown as Partial<Part>
  const list = [
    user("m1", words("First question")),
    answer("m2", "m1", { type: "step-start" }, run),
    user("m3", review),
    answer("m4", "m3"),
    // The engine asks for a summary of the command's result.
    user("m5", words("Summarize the task tool output above and continue with your task.", true)),
    answer("m6", "m5"),
    user("m7", words("The following tool was executed by the user", true)),
    answer("m8", "m7", run),
  ]
  expect(ends(list).questions.map((message) => [message.id, message.text])).toEqual([
    ["m1", "First question"],
    ["m3", "/review"],
    ["m7", "$ git status"],
  ])
  expect(ends(list).end("m1")).toBe("m2")
  expect(ends(list).end("m3")).toBe("m6")
  expect(ends(list).end("m7")).toBe("m8")
})

test("a message nobody can name ends the answer before it", () => {
  const list = (part?: Partial<Part>) => [
    user("m1", words("First question")),
    answer("m2", "m1"),
    user("m3", ...(part ? [part] : [])),
    answer("m4", "m3"),
  ]
  for (const part of [undefined, words("The following tool was executed by the user", true), words(" ")]) {
    expect(ends(list(part)).questions.map((message) => message.id)).toEqual(["m1"])
    expect(ends(list(part)).end("m1")).toBe("m2")
  }
})

test("when the sender's clock runs ahead, no answer takes along what follows a later question", () => {
  const list = [
    at(10, user("m1", words("First question"))),
    at(11, answer("m2", "m1")),
    at(21, answer("m3", "m9")),
    at(22, user("m4", { type: "compaction" } as Partial<Part>)),
    at(23, answer("m5", "m4")),
    at(24, user("m6", words("Continue if you have next steps", true))),
    at(25, answer("m7", "m6")),
    at(20, user("m9", words("Sent at 20, with an id of later"))),
  ]
  expect(ends(list).end("m1")).toBe("m2")
  expect(ends(list).end("m9")).toBe("m3")
})
