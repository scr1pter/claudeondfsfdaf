import { expect, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { revertSession } from "../../src/routes/session/revert"

// /undo, /redo and a message's Revert went through a client that resolves a refusal instead of throwing, and no call
// read the result: a refused revert looked done while the composer was refilled. revertSession is what they use now.
function fixture(refusal?: { status: number; body: unknown }) {
  const events: string[] = []
  const client = createVectorClient({
    baseUrl: "http://fixture.test",
    fetch: Object.assign(
      async (source: RequestInfo | URL, init?: RequestInit) => {
        const request = source instanceof Request ? source : new Request(source, init)
        events.push(`${request.method} ${new URL(request.url).pathname}`)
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
