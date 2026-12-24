import { expect, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { revertSession } from "../../src/routes/session/revert"

// /undo, /redo and a message's Revert went through a client that resolves a refusal instead of throwing, and no call
// read the result: a refused revert looked done while the composer was refilled. revertSession is what they use now.
function fixture(refusal?: { status: number; body: unknown }, changed?: () => Response) {
  const events: string[] = []
  const client = createVectorClient({
    baseUrl: "http://fixture.test",
    fetch: Object.assign(
      async (source: RequestInfo | URL, init?: RequestInit) => {
        const request = source instanceof Request ? source : new Request(source, init)
        events.push(`${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`)
        if (changed && new URL(request.url).pathname.endsWith("/revert/changed")) return changed()
        if (new URL(request.url).pathname.endsWith("/abort")) return Response.json(true)
        if (refusal) return Response.json(refusal.body, { status: refusal.status })
        return Response.json({ id: "ses_fixture" })
      },
      { preconnect() {} },
    ),
  })
  return {
    client,
    events,
    toast: { show: (options: { message: string }) => void events.push(`toast ${options.message}`) },
    done: () => void events.push("done"),
  }
}

const WORKFLOW = "Workflow runs cannot be reverted; resume them with the workflow tool."

test("a refused revert shows the server's reason and never hands the message back", async () => {
  const current = fixture({ status: 409, body: { _tag: "ConflictError", resource: "workflow", message: WORKFLOW } })
  await revertSession(current.client, {
    sessionID: "ses_fixture",
    messageID: "msg_1",
    busy: false,
    toast: current.toast,
    done: current.done,
  })
  expect(current.events).toEqual(["POST /session/ses_fixture/revert", `toast ${WORKFLOW}`])
})

test("a refused redo shows the server's reason and leaves the composer alone", async () => {
  const message = "The snapshot for this change is no longer available, so your files were left as they are."
  const current = fixture({ status: 409, body: { _tag: "ConflictError", message } })
  await revertSession(current.client, {
    sessionID: "ses_fixture",
    busy: false,
    toast: current.toast,
    done: current.done,
  })
  expect(current.events).toEqual(["POST /session/ses_fixture/unrevert", `toast ${message}`])
})

test("the message is handed back only once the revert is done", async () => {
  const current = fixture()
  await revertSession(current.client, {
    sessionID: "ses_fixture",
    messageID: "msg_1",
    busy: false,
    toast: current.toast,
    done: current.done,
  })
  expect(current.events).toEqual(["POST /session/ses_fixture/revert", "done"])
})

test("a running session is stopped before it is reverted", async () => {
  const current = fixture()
  await revertSession(current.client, {
    sessionID: "ses_fixture",
    messageID: "msg_1",
    busy: true,
    toast: current.toast,
    done: current.done,
  })
  expect(current.events).toEqual(["POST /session/ses_fixture/abort", "POST /session/ses_fixture/revert", "done"])
})

test("a busy refusal is still reported", async () => {
  const message = "Session is busy: ses_fixture"
  const current = fixture({ status: 409, body: { _tag: "SessionBusyError", sessionID: "ses_fixture", message } })
  await revertSession(current.client, {
    sessionID: "ses_fixture",
    messageID: "msg_1",
    busy: true,
    toast: current.toast,
    done: current.done,
  })
  expect(current.events).toEqual([
    "POST /session/ses_fixture/abort",
    "POST /session/ses_fixture/revert",
    `toast ${message}`,
  ])
})

const files = (...names: string[]) => Response.json({ files: names.map((file) => ({ file, removed: false })) })

test("an undo further up and a redo name the files that changed since the undo and were kept", async () => {
  const current = fixture(undefined, () => files("a.txt", "src/b c.ts"))
  const input = { sessionID: "ses_fixture", busy: false, pending: true, toast: current.toast, done: current.done }
  await revertSession(current.client, { ...input, messageID: "msg_1" })
  await revertSession(current.client, input)
  const kept = "toast Changed since the undo, so kept as is: a.txt, src/b c.ts"
  expect(current.events).toEqual([
    "GET /session/ses_fixture/revert/changed?messageID=msg_1",
    "POST /session/ses_fixture/revert",
    "done",
    kept,
    "GET /session/ses_fixture/revert/changed",
    "POST /session/ses_fixture/unrevert",
    "done",
    kept,
  ])
})

test("a long list of kept files ends with how many more there are", async () => {
  const current = fixture(undefined, () => files("1", "2", "3", "4", "5", "6", "7"))
  await revertSession(current.client, { sessionID: "ses_fixture", busy: false, pending: true, toast: current.toast })
  expect(current.events.at(-1)).toBe("toast Changed since the undo, so kept as is: 1, 2, 3, 4, 5 and 2 more")
})

for (const item of [
  { name: "no file changed", answer: () => files() },
  { name: "an older engine has no such address", answer: () => Response.json({}, { status: 404 }) },
  { name: "an older engine answers it with a page", answer: () => new Response("<!doctype html>") },
])
  test(`a redo says nothing about files when ${item.name}`, async () => {
    const current = fixture(undefined, item.answer)
    await revertSession(current.client, {
      sessionID: "ses_fixture",
      busy: false,
      pending: true,
      toast: current.toast,
      done: current.done,
    })
    expect(current.events).toEqual([
      "GET /session/ses_fixture/revert/changed",
      "POST /session/ses_fixture/unrevert",
      "done",
    ])
  })

test("a refused redo names no kept files", async () => {
  const message = "The snapshot for this change is no longer available, so your files were left as they are."
  const current = fixture({ status: 409, body: { _tag: "ConflictError", message } }, () => files("a.txt"))
  await revertSession(current.client, { sessionID: "ses_fixture", busy: false, pending: true, toast: current.toast })
  expect(current.events.at(-1)).toBe(`toast ${message}`)
})
