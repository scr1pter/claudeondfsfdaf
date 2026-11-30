import { expect, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { revertSession } from "../../src/routes/session/revert"

// /undo, /redo and a message's Revert went through a client that resolves a refusal instead of throwing, and no call
// read the result: a refused revert looked done while the composer was refilled. revertSession is what they use now.
function fixture(refusal?: { status: number; body: unknown }) {
  const requests: Request[] = []
  const client = createVectorClient({
    baseUrl: "http://fixture.test",
    fetch: Object.assign(
      async (source: RequestInfo | URL, init?: RequestInit) => {
        const request = source instanceof Request ? source : new Request(source, init)
        requests.push(request)
        if (new URL(request.url).pathname.endsWith("/abort")) return Response.json(true)
        if (refusal) return Response.json(refusal.body, { status: refusal.status })
        return Response.json({ id: "ses_fixture" })
      },
      { preconnect() {} },
    ),
  })
  const sent = () => requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)
  return { client, sent }
}

const WORKFLOW = "Workflow runs cannot be reverted; resume them with the workflow tool."

test("a refused revert resolves to the server's reason", async () => {
  const current = fixture({ status: 409, body: { _tag: "ConflictError", resource: "workflow", message: WORKFLOW } })
  expect(await revertSession(current.client, { sessionID: "ses_fixture", messageID: "msg_1", busy: false })).toBe(
    WORKFLOW,
  )
  expect(current.sent()).toEqual(["POST /session/ses_fixture/revert"])
})

test("a refused redo resolves to the server's reason", async () => {
  const message = "The snapshot for this change is no longer available, so your files were left as they are."
  const current = fixture({ status: 409, body: { _tag: "ConflictError", message } })
  expect(await revertSession(current.client, { sessionID: "ses_fixture", busy: false })).toBe(message)
  expect(current.sent()).toEqual(["POST /session/ses_fixture/unrevert"])
})

test("a running session is stopped before it is reverted", async () => {
  const current = fixture()
  expect(await revertSession(current.client, { sessionID: "ses_fixture", messageID: "msg_1", busy: true })).toBe(
    undefined,
  )
  expect(current.sent()).toEqual(["POST /session/ses_fixture/abort", "POST /session/ses_fixture/revert"])
})

test("a busy refusal is still reported", async () => {
  const message = "Session is busy: ses_fixture"
  const current = fixture({ status: 409, body: { _tag: "SessionBusyError", sessionID: "ses_fixture", message } })
  expect(await revertSession(current.client, { sessionID: "ses_fixture", messageID: "msg_1", busy: true })).toBe(
    message,
  )
})
