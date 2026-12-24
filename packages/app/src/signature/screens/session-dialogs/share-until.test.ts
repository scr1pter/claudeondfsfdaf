import { expect, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { shareEnds } from "./share-until"

const user = (id: string, ...parts: Partial<Part>[]) => ({ id, role: "user", parts })
const answer = (id: string, parentID: string, ...parts: Partial<Part>[]) => ({ id, role: "assistant", parentID, parts })
const at = <Item>(created: number, item: Item) => ({ ...item, time: { created } })
const words = (text: string, synthetic = false) => ({ type: "text", text, synthetic }) as Partial<Part>
const picture = { type: "file", mime: "image/png", url: "data:image/png;base64,", filename: "a.png" } as Partial<Part>

const summary = { type: "compaction", auto: true } as Partial<Part>
const bash = { type: "tool", tool: "bash", state: { input: { command: "bun test" } } } as unknown as Partial<Part>
const GO_ON = words("Continue if you have next steps", true)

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
  user("m3", summary),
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

test("an answer to what an undo took back is no end either, whatever its id", () => {
  const list = [
    user("m1", words("First question")),
    answer("m2", "m1"),
    answer("m3", "m9"),
    user("m9", words("Taken back")),
  ]
  expect(ends(list, "m9").questions.map((message) => message.id)).toEqual(["m1"])
  expect(ends(list, "m9").end("m1")).toBe("m2")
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
    at(22, user("m4", summary)),
    at(23, answer("m5", "m4")),
    at(24, user("m6", words("Continue if you have next steps", true))),
    at(25, answer("m7", "m6")),
    at(20, user("m9", words("Sent at 20, with an id of later"))),
  ]
  expect(ends(list).end("m1")).toBe("m2")
  expect(ends(list).end("m9")).toBe("m3")
})

test("a later question with an older id, and what may answer it, are never in the copy", () => {
  // Sent before the first question, still uploading its picture until 110.
  const late = at(110, user("m0", words("Late question"), picture))
  const list = [
    late,
    at(100, user("m1", words("First question"))),
    at(101, answer("m2", "m1")),
    at(111, answer("m3", "m1")),
  ]
  expect(ends(list).end("m1")).toBe("m2")
  expect(ends(list).end("m0")).toBe("m0")
  // The same after an automatic summary: the answer that follows it stays with the first question.
  const summed = [
    at(100, user("m1", words("First question"))),
    at(101, answer("m2", "m1")),
    at(110, user("m3", words("Late question"))),
    at(103, user("m4", summary)),
    at(104, answer("m5", "m4")),
    at(105, user("m6", GO_ON)),
    at(106, answer("m7", "m6")),
    at(111, answer("m8", "m6")),
  ]
  expect(ends(summed).end("m1")).toBe("m7")
  expect(ends(summed).end("m3")).toBe("m8")
})

test("a summary the person asked for is not part of the answer before it", () => {
  const list = [
    user("m1", words("First question")),
    answer("m2", "m1"),
    user("m3", { type: "compaction", auto: false } as Partial<Part>),
    answer("m4", "m3"),
  ]
  expect(ends(list).questions.map((message) => message.id)).toEqual(["m1"])
  expect(ends(list).end("m1")).toBe("m2")
})

test("an answer that goes on with a command is not taken for a command line of the person's", () => {
  const list = [
    user("m1", words("First question")),
    answer("m2", "m1"),
    user("m3", summary),
    answer("m4", "m3"),
    user("m5", GO_ON),
    answer("m6", "m5", bash),
    answer("m7", "m5", words("Done")),
  ]
  expect(ends(list).questions.map((message) => message.text)).toEqual(["First question"])
  expect(ends(list).end("m1")).toBe("m7")
})

// A question that no longer fit: the engine writes a summary and asks it once more itself.
const overflow = { type: "compaction", auto: true, overflow: true } as Partial<Part>
const summarized = (id: string, parentID: string) => ({
  ...answer(id, parentID, words("What was said so far")),
  summary: true,
})
const repeat = (id: string, of: string, ...texts: string[]) =>
  user(id, ...texts.map((text) => ({ ...words(text), metadata: { compaction_replay: of } }) as Partial<Part>))
const listed = (list: Parameters<typeof ends>[0]) => ends(list).questions.map((message) => message.id)

test("a question the engine asked again after an overflow is listed once, and its answer is the later one", () => {
  const list = [
    user("m1", words("First question")),
    answer("m2", "m1"),
    user("m3", words("Look at this"), picture),
    answer("m4", "m3"),
    user("m5", overflow),
    summarized("m6", "m5"),
    repeat("m7", "m3", "Look at this", "[Attached image/png: a.png]"),
    answer("m8", "m7"),
    user("m9", words("Look at this")),
    answer("n1", "m9"),
  ]
  const found = ends(list)
  expect(listed(list)).toEqual(["m1", "m3", "m9"])
  expect(found.end("m1")).toBe("m2")
  expect(found.end("m3")).toBe("m8")
  expect(found.end("m9")).toBe("n1")
  expect(found.reading("m7")?.id).toBe("m3")
  // It can overflow again: the second repeat is the same question too.
  const twice = [
    ...list.slice(0, 7),
    user("m8", overflow),
    summarized("m9", "m8"),
    repeat("n1", "m7", "Look at this", "[Attached image/png: a.png]"),
    answer("n2", "n1"),
  ]
  expect(listed(twice)).toEqual(["m1", "m3"])
  expect(ends(twice).end("m3")).toBe("n2")
})

test("after an undo took the repeat back, the same words from the person are a question of their own", () => {
  const list = [
    user("a1", words("First question")),
    answer("a2", "a1"),
    user("a3", words("continue")),
    answer("a4", "a3"),
    user("a5", overflow),
    summarized("a6", "a5"),
    // The repeat, a7, was taken back here.
    user("a9", words("Fix the login instead")),
    answer("b1", "a9"),
    user("b2", words("continue")),
    answer("b3", "b2"),
    user("b4", words("last")),
  ]
  expect(listed(list)).toEqual(["a1", "a3", "a9", "b2", "b4"])
  // A copy that ends at the login must not hold the question after it.
  expect(ends(list).end("a9")).toBe("b1")
  expect(ends(list).end("b2")).toBe("b3")
})

test("a question sent while the engine made room stays one of its own, and never comes along", () => {
  const list = (queued: string) => [
    user("m1", words("First question")),
    answer("m2", "m1"),
    user("m3", words("Long question")),
    answer("m4", "m3"),
    user("m5", overflow),
    user("m6", words(queued)),
    summarized("m7", "m5"),
    repeat("m8", "m3", "Long question"),
    answer("m9", "m8"),
  ]
  // Also when it says the same.
  for (const queued of ["And one more thing", "Long question"]) {
    expect(listed(list(queued))).toEqual(["m1", "m3", "m6"])
    expect(ends(list(queued)).end("m3") < "m6").toBe(true)
    expect(ends(list(queued)).end("m6")).toBe("m9")
  }
})

test("an answer to the repeat stays whole when another question waits behind it", () => {
  const list = [
    user("a1", words("First question")),
    answer("a2", "a1"),
    user("a3", words("Long question")),
    answer("a4", "a3"),
    user("a5", overflow),
    summarized("a6", "a5"),
    repeat("a7", "a3", "Long question"),
    answer("a8", "a7"),
    user("a9", words("Sent while it answers")),
    answer("b1", "a7"),
    answer("b2", "a9"),
  ].map((item, index) => at(index, item))
  expect(ends(list).end("a3")).toBe("b1")
  expect(ends(list).end("a9")).toBe("b2")
})

test("a message counts as a repeat only behind the message it names and the summary in between", () => {
  const start = [
    user("m1", words("First question")),
    answer("m2", "m1"),
    user("m3", words("Go on")),
    answer("m4", "m3"),
  ]
  const room = [user("m5", overflow), summarized("m6", "m5")]
  // The one it names is gone (a fork gives new ids), stands behind it, or no room was made.
  expect(listed([...start, ...room, repeat("m7", "gone", "Go on"), answer("m8", "m7")])).toEqual(["m1", "m3", "m7"])
  expect(listed([...start, ...room, repeat("m7", "m9", "Go on"), user("m9", words("Go on"))])).toEqual([
    "m1",
    "m3",
    "m7",
    "m9",
  ])
  expect(listed([...start, repeat("m7", "m3", "Go on"), answer("m8", "m7")])).toEqual(["m1", "m3", "m7"])
})

test("a question with only a picture, asked again after an overflow, is offered with its answer", () => {
  const list = [
    user("m1", words(""), picture),
    user("m2", summary),
    answer("m3", "m2"),
    user("m4", words(""), words("[Attached image/png: a.png]")),
    answer("m5", "m4"),
  ]
  expect(ends(list).questions.map((message) => message.text)).toEqual(["[attachment]", "[Attached image/png: a.png]"])
  expect(ends(list).end("m4")).toBe("m5")
})
