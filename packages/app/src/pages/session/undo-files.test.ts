import { expect, test } from "bun:test"
import { createVectorClient, type SessionRevertChanged } from "@vectordevai/sdk/v2/client"
import { undoFiles } from "./undo-files"

const changed: SessionRevertChanged = {
  files: [
    { file: "a file.txt", removed: false },
    { file: "new.txt", removed: true },
  ],
  uncovered: false,
}

// The real client on an engine that answers the one address, and the question as a person would answer it.
function setup(answer: () => Response | Promise<Response>, picked: string[] | undefined) {
  const asked: string[] = []
  const questions: SessionRevertChanged[] = []
  const client = createVectorClient({
    baseUrl: "http://localhost",
    throwOnError: true,
    fetch: async (request) => {
      asked.push(`${request.method} ${request.url.slice("http://localhost".length)}`)
      return answer()
    },
  })
  return {
    asked,
    questions,
    run: (input: { pending: boolean; messageID?: string }) =>
      undoFiles({
        client,
        sessionID: "ses_1",
        ...input,
        ask: async (question) => {
          questions.push(question)
          return picked
        },
      }),
  }
}

test("the first undo asks nothing", async () => {
  const app = setup(() => Response.json(changed), ["a file.txt"])
  expect(await app.run({ pending: false, messageID: "msg_1" })).toEqual({})
  expect(app.asked).toEqual([])
  expect(app.questions).toEqual([])
})

test("without a changed file it goes on without a question", async () => {
  const app = setup(() => Response.json({ files: [], uncovered: true }), ["a file.txt"])
  expect(await app.run({ pending: true })).toEqual({})
  expect(await app.run({ pending: true, messageID: "msg_1" })).toEqual({})
  expect(app.asked).toEqual(["GET /session/ses_1/revert/changed", "GET /session/ses_1/revert/changed?messageID=msg_1"])
  expect(app.questions).toEqual([])
})

for (const item of [
  { picked: ["new.txt"], result: { overwrite: ["new.txt"] }, name: "the picked files go along" },
  { picked: [], result: {}, name: "nothing picked sends no list" },
  { picked: undefined, result: undefined, name: "Cancel ends it" },
])
  test(`changed files are asked about: ${item.name}`, async () => {
    const app = setup(() => Response.json(changed), item.picked)
    expect(await app.run({ pending: true })).toEqual(item.result)
    expect(app.questions).toEqual([changed])
  })

for (const item of [
  { name: "an engine without the address", answer: () => Response.json({ name: "NotFound" }, { status: 404 }) },
  {
    name: "an engine that answers it with a page",
    answer: () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } }),
  },
  { name: "an engine that cannot be reached", answer: () => Promise.reject(new TypeError("Failed to fetch")) },
])
  test(`${item.name} decides itself`, async () => {
    const app = setup(item.answer, ["a file.txt"])
    expect(await app.run({ pending: true })).toEqual({})
    expect(app.questions).toEqual([])
  })
