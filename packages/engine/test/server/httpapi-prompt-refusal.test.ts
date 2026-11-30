import { afterEach, describe, expect } from "bun:test"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Effect, Queue, Schema, Stream } from "effect"
import { Identifier } from "../../src/id/id"
import { EventPaths } from "../../src/server/routes/instance/httpapi/groups/event"
import { SessionPaths } from "../../src/server/routes/instance/httpapi/groups/session"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, TestInstance, tmpdirScoped } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { httpApiLayer, requestInDirectory } from "./httpapi-layer"

const it = testEffect(httpApiLayer)

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const model = { providerID: "lmstudio", modelID: "test-model" }
const hello = [{ type: "text", text: "hello" }]
// No request in these instance tests reaches a model, so this provider's URL is never dialed.
const offline = { trusted: true, git: true, config: testProviderConfig("http://127.0.0.1:9/v1") }

const path = (route: string, params: Record<string, string>) =>
  Object.entries(params).reduce((result, [key, value]) => result.replace(`:${key}`, value), route)

const send = (directory: string, route: string, body: unknown, method = "POST") =>
  requestInDirectory(route, directory, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

const createSession = (directory: string) =>
  send(directory, SessionPaths.create, {}).pipe(
    Effect.flatMap((response) => response.json),
    Effect.map((body) => (body as { id: string }).id),
  )

type Stored = { info: { id: string; role: string }; parts: { id: string; type: string }[] }

const messages = (directory: string, sessionID: string) =>
  requestInDirectory(path(SessionPaths.messages, { sessionID }), directory).pipe(
    Effect.flatMap((response) => response.json),
    Effect.map((body) => body as Stored[]),
  )

const status = (directory: string, sessionID: string) =>
  requestInDirectory(SessionPaths.status, directory).pipe(
    Effect.flatMap((response) => response.json),
    Effect.map((body) => (body as Record<string, { type: string } | undefined>)[sessionID]?.type ?? "idle"),
  )

const EventData = Schema.Struct({ type: Schema.String, properties: Schema.Record(Schema.String, Schema.Any) })

// Every event the client's stream carries until `last` matches one, in order.
const eventsUntil = (reader: Queue.Dequeue<Uint8Array>, last: (event: typeof EventData.Type) => boolean) =>
  Effect.gen(function* () {
    const seen: (typeof EventData.Type)[] = []
    while (!seen.some(last)) {
      const value = yield* Queue.take(reader).pipe(
        Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.fail(new Error("timed out on events")) }),
      )
      seen.push(
        ...new TextDecoder()
          .decode(value)
          .split("\n\n")
          .filter((chunk) => chunk.startsWith("data: "))
          .map((chunk) => Schema.decodeUnknownSync(EventData)(JSON.parse(chunk.slice("data: ".length)))),
      )
    }
    return seen
  })

describe("prompt refusals", () => {
  it.instance(
    "the message and command routes refuse an unknown agent or command with the reason",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const sessionID = yield* createSession(directory)

        const prompt = yield* send(directory, path(SessionPaths.prompt, { sessionID }), {
          agent: "no-such-agent",
          model,
          parts: hello,
        })
        expect(prompt.status).toBe(400)
        expect(yield* prompt.json).toMatchObject({
          _tag: "InvalidRequestError",
          message: expect.stringContaining('Agent not found: "no-such-agent"'),
        })

        const command = yield* send(directory, path(SessionPaths.command, { sessionID }), {
          command: "no-such-command",
          arguments: "",
        })
        expect(command.status).toBe(400)
        expect(yield* command.json).toMatchObject({
          _tag: "InvalidRequestError",
          message: expect.stringContaining('Command not found: "no-such-command"'),
        })
        expect(yield* messages(directory, sessionID)).toEqual([])
      }),
    offline,
  )

  it.instance(
    "prompt_async refuses an unknown agent in its reply and reports it once, without a stack",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const sessionID = yield* createSession(directory)
        const reader = yield* Queue.unbounded<Uint8Array>()
        const stream = yield* requestInDirectory(EventPaths.event, directory)
        yield* stream.stream.pipe(
          Stream.runForEach((value) => Queue.offer(reader, value)),
          Effect.forkScoped,
        )
        yield* eventsUntil(reader, (event) => event.type === "server.connected")

        const response = yield* send(directory, path(SessionPaths.promptAsync, { sessionID }), {
          agent: "no-such-agent",
          model,
          parts: hello,
        })
        expect(response.status).toBe(400)
        expect(yield* response.json).toMatchObject({
          _tag: "InvalidRequestError",
          message: expect.stringContaining('Agent not found: "no-such-agent"'),
        })

        // A rename after the refusal marks the end of what the refusal published.
        yield* send(directory, path(SessionPaths.update, { sessionID }), { title: "after" }, "PATCH")
        const events = yield* eventsUntil(
          reader,
          (event) => event.type === "session.updated" && event.properties.info?.title === "after",
        )
        const errors = events.filter(
          (event) => event.type === "session.error" && event.properties.sessionID === sessionID,
        )
        expect(errors).toHaveLength(1)
        expect(errors[0].properties.error.data.message).toContain('Agent not found: "no-such-agent"')
        expect(errors[0].properties.error.data.message).not.toContain("    at ")
        expect(yield* messages(directory, sessionID)).toEqual([])
        expect(yield* status(directory, sessionID)).toBe("idle")
      }),
    offline,
  )

  it.instance(
    "a client message ID ahead of the server's clock is refused before anything runs",
    () =>
      Effect.gen(function* () {
        const { directory } = yield* TestInstance
        const sessionID = yield* createSession(directory)
        const messageID = "msg_zzzzzzzzzzzzzzzzzzzzzzzzzz"
        const refusal = {
          _tag: "InvalidRequestError",
          message: expect.stringContaining("ahead of the server's clock"),
        }

        const queued = yield* send(directory, path(SessionPaths.promptAsync, { sessionID }), {
          model,
          messageID,
          parts: hello,
        })
        expect(queued.status).toBe(400)
        expect(yield* queued.json).toMatchObject(refusal)

        const init = yield* send(directory, path(SessionPaths.init, { sessionID }), { ...model, messageID })
        expect(init.status).toBe(400)
        expect(yield* init.json).toMatchObject(refusal)

        // An ID made like the server's, but a minute ahead of its clock.
        const later = yield* send(directory, path(SessionPaths.prompt, { sessionID }), {
          model,
          messageID: Identifier.create("msg", "ascending", Date.now() + 60_000),
          parts: hello,
        })
        expect(later.status).toBe(400)
        expect(yield* later.json).toMatchObject(refusal)
        expect(yield* messages(directory, sessionID)).toEqual([])
      }),
    offline,
  )

  it.live("a client message ID a moment ahead waits for the server's clock and is answered once", () =>
    Effect.gen(function* () {
      const llm = yield* TestLLMServer
      const directory = yield* tmpdirScoped({ trusted: true, git: true, config: testProviderConfig(llm.url) })
      const sessionID = yield* createSession(directory)
      // A first turn readies the instance, so the next reply starts well inside the clock difference below.
      const first = yield* send(directory, path(SessionPaths.prompt, { sessionID }), {
        agent: "build",
        model,
        parts: hello,
      })
      expect(first.status).toBe(200)
      yield* first.json
      const messageID = Identifier.create("msg", "ascending", Date.now() + 2_000)

      const response = yield* send(directory, path(SessionPaths.prompt, { sessionID }), {
        agent: "build",
        model,
        messageID,
        parts: hello,
      })
      expect(response.status).toBe(200)
      yield* response.json

      // One reply, written after the user's message as every later one is.
      const stored = yield* messages(directory, sessionID)
      expect(stored.map((message) => message.info.role)).toEqual(["user", "assistant", "user", "assistant"])
      expect(stored[2].info.id).toBe(messageID)
      expect(stored[3].info.id > messageID).toBe(true)
      expect(yield* llm.calls).toBe(2)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  it.live("deleting a part is refused while a run is busy", () =>
    Effect.gen(function* () {
      const llm = yield* TestLLMServer
      const directory = yield* tmpdirScoped({ trusted: true, git: true, config: testProviderConfig(llm.url) })
      const sessionID = yield* createSession(directory)
      // The model's answer waits for this, which keeps the run busy until the test lets it finish.
      const answer = Promise.withResolvers<void>()
      yield* llm.hold("done", answer.promise)

      const started = yield* send(directory, path(SessionPaths.promptAsync, { sessionID }), {
        agent: "build",
        model,
        parts: hello,
      })
      expect(started.status).toBe(204)
      yield* pollWithTimeout(
        status(directory, sessionID).pipe(Effect.map((type) => (type === "busy" ? true : undefined))),
        "the run never started",
        "10 seconds",
      )
      const user = (yield* messages(directory, sessionID)).find((message) => message.info.role === "user")!

      const removed = yield* requestInDirectory(
        path(SessionPaths.deletePart, { sessionID, messageID: user.info.id, partID: user.parts[0].id }),
        directory,
        { method: "DELETE" },
      )
      expect(removed.status).toBe(409)
      expect(yield* removed.json).toMatchObject({ _tag: "SessionBusyError", sessionID })

      answer.resolve()
      yield* pollWithTimeout(
        status(directory, sessionID).pipe(Effect.map((type) => (type === "idle" ? true : undefined))),
        "the run never finished",
        "10 seconds",
      )
      const after = yield* messages(directory, sessionID)
      expect(after.find((message) => message.info.role === "user")?.parts).toEqual(user.parts)
      expect(after.map((message) => message.info.role)).toEqual(["user", "assistant"])

      // Once the run is over, the same delete goes through.
      const idle = yield* requestInDirectory(
        path(SessionPaths.deletePart, { sessionID, messageID: user.info.id, partID: user.parts[0].id }),
        directory,
        { method: "DELETE" },
      )
      expect(idle.status).toBe(200)
      expect(
        (yield* messages(directory, sessionID)).find((message) => message.info.role === "user")?.parts,
      ).toHaveLength(user.parts.length - 1)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )
})
