import { expect, test } from "bun:test"
import { EventV2 } from "@vectordevai/core/event"
import { FileSystemWatcher } from "@vectordevai/schema/filesystem-watcher"
import { TuiEvent } from "@vectordevai/schema/tui-event"
import { createEmbeddedRoutes } from "@vectordevai/server/routes"
import { Context, Deferred, Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { tmpdir } from "../fixture/fixture"

// The server package's own GET /api/event sends the events its union lists. An event a host publishes beyond them is
// left out, and the stream goes on: before, encoding it failed and ended the response for every later event.

test("the server package's event stream skips an event its union does not list and keeps streaming", async () => {
  await using dir = await tmpdir()
  // The real event service, captured so the test can publish on the bus the routes read.
  const captured = Deferred.makeUnsafe<EventV2.Interface>()
  const events = EventV2.layerWith().pipe(
    Layer.tap((context) => Deferred.succeed(captured, Context.get(context, EventV2.Service))),
  )
  const web = HttpRouter.toWebHandler(
    createEmbeddedRoutes([[EventV2.node, events]]).pipe(Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
  try {
    const response = await web.handler(
      new Request("http://localhost/api/event", { headers: { "x-vector-directory": dir.path } }),
      Context.empty() as Context.Context<unknown>,
    )
    expect(response.status).toBe(200)
    const reader = frames(response.body!)
    expect((await reader.next()).value).toMatchObject({ type: "server.connected" })

    const bus = await Effect.runPromise(Deferred.await(captured))
    // A toast is an engine event; the server package's own union does not list it.
    await Effect.runPromise(bus.publish(TuiEvent.ToastShow, { message: "not listed", variant: "info", duration: 1 }))
    await Effect.runPromise(bus.publish(FileSystemWatcher.Event.Updated, { file: "a.ts", event: "change" }))

    expect((await reader.next()).value).toMatchObject({
      type: "file.watcher.updated",
      data: { file: "a.ts", event: "change" },
    })
    await reader.return(undefined)
  } finally {
    await web.dispose()
  }
})

// The JSON of each SSE `data:` frame, in order.
async function* frames(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  try {
    while (true) {
      const boundary = buffer.indexOf("\n\n")
      if (boundary === -1) {
        const value = await reader.read()
        if (value.done) return
        buffer += decoder.decode(value.value, { stream: true })
        continue
      }
      const record = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      const data = record
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
      if (data.length) yield JSON.parse(data.join("\n")) as unknown
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}
