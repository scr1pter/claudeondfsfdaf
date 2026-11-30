import { afterEach, describe, expect, test } from "bun:test"
import { EventV2 } from "@vectordevai/core/event"
import { Location } from "@vectordevai/core/location"
import { Context, Schema } from "effect"
import { HttpApiApp } from "../../src/server/routes/instance/httpapi/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

const context = Context.empty() as Context.Context<unknown>

test("V2 rejects a foreign directory header before selecting a location", async () => {
  const response = await HttpApiApp.webHandler().handler(
    new Request("http://localhost/api/command", { headers: { "x-previous-directory": "/unselected-project" } }),
    context,
  )
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ kind: "client_outdated", field: "x-previous-directory" })
})

function request(route: string, directory: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (!headers.has("x-vector-directory")) headers.set("x-vector-directory", directory)
  return HttpApiApp.webHandler().handler(
    new Request(`http://localhost${route}`, {
      ...init,
      headers,
    }),
    context,
  )
}

const Event = Schema.Struct({
  id: EventV2.ID,
  type: Schema.String,
  location: Schema.optional(Location.Ref),
  data: Schema.Unknown,
})

async function* eventStream(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    while (true) {
      const boundary = buffer.match(/(?:\r\n|\r|\n){2}/)
      if (!boundary || boundary.index === undefined) {
        const value = await reader.read()
        if (value.done) return
        buffer += decoder.decode(value.value, { stream: true })
        continue
      }

      const record = buffer.slice(0, boundary.index)
      buffer = buffer.slice(boundary.index + boundary[0].length)
      const data = record
        .split(/\r\n|\r|\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
      if (data.length) yield Schema.decodeUnknownSync(Event)(JSON.parse(data.join("\n")))
    }
  } finally {
    try {
      await reader.cancel()
    } finally {
      reader.releaseLock()
    }
  }
}

async function readEvent(reader: AsyncIterator<typeof Event.Type>) {
  const value = await reader.next()
  if (value.done) throw new Error("event stream closed")
  return value.value
}

async function readEventType(reader: AsyncIterator<typeof Event.Type>, type: string) {
  for (let index = 0; index < 20; index++) {
    const event = await readEvent(reader)
    if (event.type === type) return event
  }
  throw new Error(`timed out waiting for ${type}`)
}

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

describe("v2 location HttpApi", () => {
  test("decodes EventV2 location refs without resolved project metadata", () => {
    expect(
      Schema.decodeUnknownSync(Event)({
        id: "evt_test",
        type: "file.watcher.updated",
        location: { directory: "/tmp/project" },
        data: {},
      }),
    ).toMatchObject({ location: { directory: "/tmp/project" } })
  })

  test("returns command and skill snapshots with resolved locations", async () => {
    await using tmp = await tmpdir({ git: true })

    for (const route of ["/api/command", "/api/skill"]) {
      const response = await request(route, tmp.path)
      expect(response.status).toBe(200)
      const body = (await response.json()) as {
        location: { directory: string; project: { id: string } }
        data: unknown
      }
      expect(body.data).toBeArray()
      expect(body.location.directory).toBe(tmp.path)
      expect(body.location.project.id).toBeTruthy()
    }
  })

  test("resolves Vector headers and prefers explicit location queries", async () => {
    await using tmp = await tmpdir({ git: true })
    const fromHeaders = await request("/api/command", tmp.path, {
      headers: {
        "x-vector-directory": encodeURIComponent(tmp.path),
        "x-vector-workspace": "wrk_header",
      },
    })
    expect(fromHeaders.status).toBe(200)
    expect((await fromHeaders.json()).location).toMatchObject({ directory: tmp.path, workspaceID: "wrk_header" })
    const response = await request(
      `/api/command?location[directory]=${encodeURIComponent(tmp.path)}&location[workspace]=wrk_query`,
      tmp.path,
      {
        headers: {
          "x-vector-directory": "/wrong",
          "x-vector-workspace": "wrk_vector",
          "x-unrelated-workspace": "wrk_unrelated",
        },
      },
    )
    expect(response.status).toBe(200)
    expect((await response.json()).location).toMatchObject({ directory: tmp.path, workspaceID: "wrk_query" })
  })

  test("streams native EventV2 payloads across locations", async () => {
    await using subscriber = await tmpdir({ git: true })
    await using publisher = await tmpdir({ git: true })
    const response = await request("/api/event", subscriber.path)
    const reader = eventStream(response.body!)
    const connected = await readEvent(reader)
    expect(connected.type).toBe("server.connected")
    expect(connected.location).toBeUndefined()

    const created = await request("/session", publisher.path, { method: "POST" })
    expect(created.status).toBe(200)
    expect(await readEventType(reader, "session.created")).toMatchObject({
      type: "session.created",
      location: { directory: publisher.path },
      data: { sessionID: expect.any(String) },
    })
    await reader.return(undefined)
  })

  test("streams the engine's own events, as its API documents them, and keeps streaming after them", async () => {
    await using tmp = await tmpdir({ git: true })
    const response = await request("/api/event", tmp.path)
    const reader = eventStream(response.body!)
    expect((await readEvent(reader)).type).toBe("server.connected")

    // A toast is an engine event the server package's own union does not list.
    const toast = await request("/tui/show-toast", tmp.path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello from the engine", variant: "info" }),
    })
    expect(toast.status).toBe(200)
    expect(await readEventType(reader, "tui.toast.show")).toMatchObject({
      type: "tui.toast.show",
      data: { message: "hello from the engine", variant: "info" },
    })

    const created = await request("/session", tmp.path, { method: "POST" })
    expect(created.status).toBe(200)
    expect(await readEventType(reader, "session.created")).toMatchObject({ type: "session.created" })
    await reader.return(undefined)
  })
})
