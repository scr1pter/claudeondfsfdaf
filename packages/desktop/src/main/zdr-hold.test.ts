import { expect, test } from "bun:test"
import { zdrHold } from "./zdr-hold"

// The main process asks the app's own engine before it sends a person's words anywhere: a loopback server answers here.

type Answer = { status?: number; body?: unknown }

async function hold(answers: Record<string, Answer>, session?: string) {
  const authorization: (string | null)[] = []
  await using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      authorization.push(request.headers.get("authorization"))
      const answer = answers[new URL(request.url).pathname]
      if (!answer) return Response.json({}, { status: 404 })
      return Response.json(answer.body ?? {}, { status: answer.status ?? 200 })
    },
  })
  const held = await zdrHold(
    async () => ({ url: server.url.origin, username: "vector", password: "fixture" }),
    session,
  )
  expect(new Set(authorization)).toEqual(new Set([`Basic ${btoa("vector:fixture")}`]))
  return held
}

const conversation = (metadata?: Record<string, unknown>) => ({ body: { id: "ses_1", metadata } })

test("only the engine's own off lets words go", async () => {
  expect(await hold({ "/global/zdr": { body: { enabled: false } } })).toBeUndefined()
  expect(await hold({ "/global/zdr": { body: { enabled: true } } })).toBe("on")
  for (const answer of [
    { status: 500 },
    { status: 401, body: { enabled: false } },
    { body: {} },
    { body: [] },
    { body: { enabled: "false" } },
  ])
    expect(await hold({ "/global/zdr": answer })).toBe("unknown")
  expect(await hold({})).toBe("unknown")
  expect(await zdrHold(() => Promise.reject(new Error("The engine did not start.")))).toBe("unknown")
  expect(await zdrHold(async () => ({ url: "http://127.0.0.1:1", username: null, password: null }))).toBe("unknown")
})

test("a conversation that started under it stays held after it is off", async () => {
  const off = { "/global/zdr": { body: { enabled: false } } }
  const started = conversation({ "vector.zdr": { at: 1 } })
  expect(await hold({ ...off, "/session/ses_1": started }, "ses_1")).toBe("started")
  expect(await hold({ "/session/ses_1": started }, "ses_1")).toBe("started")
  expect(await hold({ ...off, "/session/ses_1": conversation({ other: true }) }, "ses_1")).toBeUndefined()
  expect(await hold({ ...off, "/session/ses_1": conversation() }, "ses_1")).toBeUndefined()
  // Another server's conversation: the app asked that server.
  expect(await hold(off, "ses_1")).toBeUndefined()
  expect(await hold({ ...off, "/session/ses_1": { status: 500 } }, "ses_1")).toBe("unknown")
  expect(await hold({ ...off, "/session/ses_1": { body: { id: "ses_2" } } }, "ses_1")).toBe("unknown")
})
