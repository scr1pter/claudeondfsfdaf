import { afterEach, expect, test } from "bun:test"
import { Flag } from "@vectordevai/core/flag/flag"
import { Server } from "../../src/server/server"
import { withTimeout } from "../../src/util/timeout"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

const original = {
  VECTOR_SERVER_PASSWORD: Flag.VECTOR_SERVER_PASSWORD,
  VECTOR_SERVER_USERNAME: Flag.VECTOR_SERVER_USERNAME,
  envPassword: process.env.VECTOR_SERVER_PASSWORD,
  envUsername: process.env.VECTOR_SERVER_USERNAME,
}
const auth = { username: "vector", password: "v2-pty-shutdown-secret" }
const testPty = process.platform === "win32" ? test.skip : test

afterEach(async () => {
  Flag.VECTOR_SERVER_PASSWORD = original.VECTOR_SERVER_PASSWORD
  Flag.VECTOR_SERVER_USERNAME = original.VECTOR_SERVER_USERNAME
  if (original.envPassword === undefined) delete process.env.VECTOR_SERVER_PASSWORD
  else process.env.VECTOR_SERVER_PASSWORD = original.envPassword
  if (original.envUsername === undefined) delete process.env.VECTOR_SERVER_USERNAME
  else process.env.VECTOR_SERVER_USERNAME = original.envUsername
  await disposeAllInstances()
  await resetDatabase()
})

// The canonical terminal socket is tracked for shutdown as the legacy /pty/{id}/connect socket is: stopping the
// server tells the client it is closing instead of dropping the connection.
testPty("a terminal socket on /api/pty/{id}/connect closes with 'server closing' when the server stops", async () => {
  await using tmp = await tmpdir({ trusted: true, config: { formatter: false, lsp: false } })
  Flag.VECTOR_SERVER_PASSWORD = auth.password
  Flag.VECTOR_SERVER_USERNAME = auth.username
  process.env.VECTOR_SERVER_PASSWORD = auth.password
  process.env.VECTOR_SERVER_USERNAME = auth.username
  const listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
  const headers = {
    authorization: `Basic ${btoa(`${auth.username}:${auth.password}`)}`,
    "x-vector-directory": tmp.path,
  }
  let stopped = false
  try {
    const created = await fetch(new URL("/api/pty", listener.url), {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ command: "/bin/cat", title: "v2-shutdown" }),
    })
    expect(created.status).toBe(200)
    const id = ((await created.json()) as { data: { id: string } }).data.id
    const minted = await fetch(new URL(`/api/pty/${id}/connect-token`, listener.url), {
      method: "POST",
      headers: { ...headers, "x-vector-ticket": "1" },
    })
    expect(minted.status).toBe(200)
    const ticket = ((await minted.json()) as { data: { ticket: string } }).data.ticket

    const url = new URL(`/api/pty/${id}/connect`, listener.url)
    url.protocol = "ws:"
    url.searchParams.set("cursor", "-1")
    url.searchParams.set("location[directory]", tmp.path)
    url.searchParams.set("ticket", ticket)
    const ws = new WebSocket(url)
    const closed = new Promise<CloseEvent>((resolve) => ws.addEventListener("close", resolve, { once: true }))
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        ws.addEventListener("open", () => resolve(), { once: true })
        ws.addEventListener("error", () => reject(new Error("websocket failed before open")), { once: true })
      }),
      5_000,
      "timed out waiting for websocket open",
    )

    await withTimeout(listener.stop(true), 10_000, "timed out waiting for listener.stop(true)")
    stopped = true
    const event = await withTimeout(closed, 5_000, "timed out waiting for websocket close")
    // The server sends 1001 "server closing". Bun's client reports this listener's close codes as 1000, on the legacy
    // route too, so the reason is what tells a shutdown close from the terminal ending, which closes with no reason.
    expect(event.reason).toBe("server closing")
  } finally {
    if (!stopped) await listener.stop(true).catch(() => undefined)
  }
})
