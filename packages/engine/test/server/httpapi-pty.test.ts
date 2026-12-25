import { afterEach, describe, expect, test } from "bun:test"
import { createServer } from "node:http"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { Location } from "@vectordevai/core/location"
import { LocationServiceMap, locationServiceMapLayer } from "@vectordevai/core/location-services"
import { PtyID } from "@vectordevai/core/pty/schema"
import { AbsolutePath } from "@vectordevai/core/schema"
import { Server } from "../../src/server/server"
import { PtyPaths } from "../../src/server/routes/instance/httpapi/groups/pty"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir, tmpdirScoped } from "../fixture/fixture"
import { Config, Effect, Exit, Layer, Queue, Schema, Scope } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter, HttpServer } from "effect/unstable/http"
import * as Socket from "effect/unstable/socket/Socket"
import { HttpApiApp } from "../../src/server/routes/instance/httpapi/server"
import { Pty } from "@vectordevai/core/pty"
import { testEffect } from "../lib/effect"

const testPty = process.platform === "win32" ? test.skip : test

const testStateLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    yield* Effect.promise(() => resetDatabase())
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        await resetDatabase()
      }),
    )
  }),
)

const servedRoutes: Layer.Layer<never, Config.ConfigError, HttpServer.HttpServer> = HttpRouter.serve(
  HttpApiApp.routes,
  { disableListenLog: true, disableLogger: true },
)

// The legacy handlers provide this same layer, so one build shares its location services (and their terminals)
// between the served routes and the test.
const effectIt = testEffect(
  Layer.mergeAll(
    testStateLayer,
    locationServiceMapLayer,
    Socket.layerWebSocketConstructorGlobal,
    servedRoutes.pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
      Layer.provideMerge(NodeHttpServer.layerTest),
      Layer.provideMerge(NodeServices.layer),
    ),
  ),
)

function app() {
  return Server.Default().app
}

function serverUrl() {
  return HttpServer.HttpServer.use((server) => Effect.succeed(HttpServer.formatAddress(server.address)))
}

// Bun's node:http server never finishes close() once it has itself closed an upgraded WebSocket, as the replay of an
// exited terminal does, so the test server's teardown would stall. Replays go to a second server, let go after a
// short grace. It needs its own layer value: the test's build shares layers by identity, so servedRoutes would not
// be served again.
const replayRoutes: Layer.Layer<never, Config.ConfigError, HttpServer.HttpServer> = HttpRouter.serve(
  HttpApiApp.routes,
  { disableListenLog: true, disableLogger: true },
)

const withReplayServer = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const server = yield* Layer.buildWithScope(
      replayRoutes.pipe(
        Layer.provideMerge(NodeHttpServer.layer(createServer, { port: 0, gracefulShutdownTimeout: "50 millis" })),
      ),
      scope,
    )
    const exit = yield* body.pipe(Effect.provide(server), Effect.exit)
    yield* Scope.close(scope, Exit.void).pipe(Effect.exit)
    return yield* exit
  })

const directoryHeader = (dir: string) => HttpClientRequest.setHeader("x-vector-directory", dir)

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

describe("pty HttpApi bridge", () => {
  test("serves available shell list through experimental Effect routes", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const response = await app().request(PtyPaths.shells, { headers: { "x-vector-directory": tmp.path } })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: expect.any(String),
          name: expect.any(String),
          acceptable: expect.any(Boolean),
        }),
      ]),
    )
  })

  testPty("serves PTY JSON routes through experimental Effect routes", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const headers = { "x-vector-directory": tmp.path }
    const list = await app().request(PtyPaths.list, { headers })
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([])

    const created = await app().request(PtyPaths.create, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ command: "/usr/bin/env", args: ["sh", "-c", "sleep 5"], title: "demo" }),
    })
    expect(created.status).toBe(200)
    const info = await created.json()

    try {
      expect(info).toMatchObject({ title: "demo", command: "/usr/bin/env", status: "running" })

      const found = await app().request(PtyPaths.get.replace(":ptyID", info.id), { headers })
      expect(found.status).toBe(200)
      expect(await found.json()).toMatchObject({ id: info.id, title: "demo" })

      const updated = await app().request(PtyPaths.update.replace(":ptyID", info.id), {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ title: "renamed", size: { cols: 80, rows: 24 } }),
      })
      expect(updated.status).toBe(200)
      expect(await updated.json()).toMatchObject({ id: info.id, title: "renamed" })
    } finally {
      await app().request(PtyPaths.remove.replace(":ptyID", info.id), { method: "DELETE", headers })
    }

    const missing = await app().request(PtyPaths.get.replace(":ptyID", info.id), { headers })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({
      _tag: "PtyNotFoundError",
      ptyID: info.id,
      message: `PTY session not found: ${info.id}`,
    })

    const missingUpdate = await app().request(PtyPaths.update.replace(":ptyID", info.id), {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ title: "missing" }),
    })
    expect(missingUpdate.status).toBe(404)
    expect(await missingUpdate.json()).toEqual({
      _tag: "PtyNotFoundError",
      ptyID: info.id,
      message: `PTY session not found: ${info.id}`,
    })

    const missingRemove = await app().request(PtyPaths.remove.replace(":ptyID", info.id), { method: "DELETE", headers })
    expect(missingRemove.status).toBe(404)
    expect(await missingRemove.json()).toEqual({
      _tag: "PtyNotFoundError",
      ptyID: info.id,
      message: `PTY session not found: ${info.id}`,
    })
  })

  testPty("hides exited sessions on the legacy surface", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const headers = { "x-vector-directory": tmp.path }
    const created = await app().request(PtyPaths.create, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ command: "/usr/bin/env", args: ["sh", "-c", "exit 0"] }),
    })
    expect(created.status).toBe(200)
    const info = await created.json()

    // Exited sessions are retained by core for the canonical surface, but the legacy
    // routes preserve pre-retention behavior: exited sessions are invisible here.
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      const found = await app().request(PtyPaths.get.replace(":ptyID", info.id), { headers })
      if (found.status === 404) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    const found = await app().request(PtyPaths.get.replace(":ptyID", info.id), { headers })
    expect(found.status).toBe(404)

    const list = await app().request(PtyPaths.list, { headers })
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([])
  })

  testPty("disposes PTY sessions with their legacy instance", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const headers = { "x-vector-directory": tmp.path }
    const created = await app().request(PtyPaths.create, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ command: "/usr/bin/env", args: ["sh", "-c", "sleep 5"] }),
    })
    expect(created.status).toBe(200)

    await disposeAllInstances()

    const list = await app().request(PtyPaths.list, { headers })
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual([])
  })

  test("returns 404 for missing PTY websocket before upgrade", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const response = await app().request(PtyPaths.connect.replace(":ptyID", PtyID.ascending()), {
      headers: { "x-vector-directory": tmp.path },
    })
    expect(response.status).toBe(404)
  })

  test("returns 404 for missing PTY websocket before decoding cursor query", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const response = await app().request(`${PtyPaths.connect.replace(":ptyID", PtyID.ascending())}?cursor=a&cursor=b`, {
      headers: { "x-vector-directory": tmp.path },
    })
    expect(response.status).toBe(404)
  })

  test("returns typed not found errors for missing PTY HTTP resources", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const headers = { "x-vector-directory": tmp.path }
    const missingID = String(PtyID.ascending())
    const expected = {
      _tag: "PtyNotFoundError",
      ptyID: missingID,
      message: `PTY session not found: ${missingID}`,
    }

    const found = await app().request(PtyPaths.get.replace(":ptyID", missingID), { headers })
    expect(found.status).toBe(404)
    expect(await found.json()).toEqual(expected)

    const updated = await app().request(PtyPaths.update.replace(":ptyID", missingID), {
      method: "PUT",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ title: "missing" }),
    })
    expect(updated.status).toBe(404)
    expect(await updated.json()).toEqual(expected)

    const removed = await app().request(PtyPaths.remove.replace(":ptyID", missingID), { method: "DELETE", headers })
    expect(removed.status).toBe(404)
    expect(await removed.json()).toEqual(expected)
  })

  test("returns typed errors for PTY connect token failures", async () => {
    await using tmp = await tmpdir({ trusted: true, git: true, config: { formatter: false, lsp: false } })
    const headers = { "x-vector-directory": tmp.path }
    const missingID = String(PtyID.ascending())

    const forbidden = await app().request(PtyPaths.connectToken.replace(":ptyID", missingID), {
      method: "POST",
      headers,
    })
    expect(forbidden.status).toBe(403)
    expect(await forbidden.json()).toEqual({
      _tag: "PtyForbiddenError",
      message: "Invalid PTY connect token request",
    })

    for (const name of ["x-vector-ticket"]) {
      const missing = await app().request(PtyPaths.connectToken.replace(":ptyID", missingID), {
        method: "POST",
        headers: { ...headers, [name]: "1" },
      })
      expect(missing.status).toBe(404)
      expect(await missing.json()).toEqual({
        _tag: "PtyNotFoundError",
        ptyID: missingID,
        message: `PTY session not found: ${missingID}`,
      })
    }
    const conflicting = await app().request(PtyPaths.connectToken.replace(":ptyID", missingID), {
      method: "POST",
      headers: { ...headers, "x-vector-ticket": "invalid", "x-unrelated-ticket": "1" },
    })
    expect(conflicting.status).toBe(403)
  })
  ;(process.platform === "win32" ? effectIt.live.skip : effectIt.live)(
    "serves PTY websocket output and input through Effect routes",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped({ trusted: true, git: true, config: { formatter: false, lsp: false } })
        const created = yield* HttpClientRequest.post(PtyPaths.create).pipe(
          directoryHeader(dir),
          HttpClientRequest.bodyJson({ command: "/bin/cat", title: "websocket" }),
          Effect.flatMap(HttpClient.execute),
        )
        expect(created.status).toBe(200)
        const info = yield* Schema.decodeUnknownEffect(Pty.Info)(yield* created.json)

        const socket = yield* Socket.makeWebSocket(
          `${(yield* serverUrl()).replace(/^http/, "ws")}${PtyPaths.connect.replace(":ptyID", info.id)}?cursor=-1&directory=${encodeURIComponent(dir)}`,
          { closeCodeIsError: () => false },
        )
        const messages = yield* Queue.unbounded<string>()
        yield* socket
          .runRaw((message) =>
            Queue.offer(messages, typeof message === "string" ? message : new TextDecoder().decode(message)),
          )
          .pipe(Effect.catch(() => Effect.void))
          .pipe(Effect.forkScoped)
        const write = yield* socket.writer

        const takeUntil = (expected: string, seen = ""): Effect.Effect<string, unknown> =>
          Effect.gen(function* () {
            const next = seen + (yield* Queue.take(messages).pipe(Effect.timeout("5 seconds")))
            if (next.includes(expected)) return next
            return yield* takeUntil(expected, next)
          })

        yield* write("ping-route\n")
        expect(yield* takeUntil("ping-route")).toContain("ping-route")
        yield* write(new Socket.CloseEvent(1000, "done")).pipe(Effect.catch(() => Effect.void))

        const removed = yield* HttpClientRequest.delete(PtyPaths.remove.replace(":ptyID", info.id)).pipe(
          directoryHeader(dir),
          HttpClient.execute,
        )
        expect(removed.status).toBe(200)
      }),
  )
  ;(process.platform === "win32" ? effectIt.live.skip : effectIt.live)(
    "keeps an exited agent terminal listed and replayable until it is removed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped({ trusted: true, git: true, config: { formatter: false, lsp: false } })
        const locations = yield* LocationServiceMap.Service
        const inLocation = <A, E>(effect: Effect.Effect<A, E, Pty.Service>) =>
          effect.pipe(Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(dir) }))))
        const owner = { kind: "agent" as const, sessionID: "ses_agent" }
        const agent = yield* inLocation(
          Pty.Service.use((service) =>
            service.create(
              { command: "/usr/bin/env", args: ["sh", "-c", 'printf "agent-output\\n"; exit 5'], cwd: dir },
              owner,
            ),
          ),
        )
        const created = yield* HttpClientRequest.post(PtyPaths.create).pipe(
          directoryHeader(dir),
          HttpClientRequest.bodyJson({ command: "/usr/bin/env", args: ["sh", "-c", "exit 0"] }),
          Effect.flatMap(HttpClient.execute),
        )
        expect(created.status).toBe(200)
        const user = yield* Schema.decodeUnknownEffect(Pty.Info)(yield* created.json)
        expect("owner" in user).toBe(false)

        const exited = (id: PtyID) =>
          Effect.gen(function* () {
            while ((yield* inLocation(Pty.Service.use((service) => service.get(id)))).status !== "exited")
              yield* Effect.sleep("20 millis")
          }).pipe(Effect.timeout("5 seconds"))
        yield* exited(agent.id)
        yield* exited(user.id)

        const get = (id: string) =>
          HttpClientRequest.get(PtyPaths.get.replace(":ptyID", id)).pipe(directoryHeader(dir), HttpClient.execute)
        const list = yield* HttpClientRequest.get(PtyPaths.list).pipe(directoryHeader(dir), HttpClient.execute)
        expect(
          (yield* Schema.decodeUnknownEffect(Schema.Array(Pty.Info))(yield* list.json)).map((info) => info.id),
        ).toEqual([agent.id])
        const found = yield* get(agent.id)
        expect(found.status).toBe(200)
        expect(yield* found.json).toMatchObject({ id: agent.id, status: "exited", exitCode: 5, owner })
        expect((yield* get(user.id)).status).toBe(404)
        const token = (id: string) =>
          HttpClientRequest.post(PtyPaths.connectToken.replace(":ptyID", id)).pipe(
            directoryHeader(dir),
            HttpClientRequest.setHeader("x-vector-ticket", "1"),
            HttpClient.execute,
          )
        expect((yield* token(agent.id)).status).toBe(200)
        expect((yield* token(user.id)).status).toBe(404)

        const renamed = yield* HttpClientRequest.put(PtyPaths.update.replace(":ptyID", agent.id)).pipe(
          directoryHeader(dir),
          HttpClientRequest.bodyJson({ title: "finished", size: { cols: 80, rows: 24 } }),
          Effect.flatMap(HttpClient.execute),
        )
        expect(renamed.status).toBe(200)
        expect(yield* renamed.json).toMatchObject({ id: agent.id, title: "finished", status: "exited" })

        // Connecting replays what the terminal kept, sends the cursor, then closes normally.
        const end = (yield* inLocation(Pty.Service.use((service) => service.read(agent.id)))).end
        const replay = (query: string) =>
          Effect.gen(function* () {
            const socket = yield* Socket.makeWebSocket(
              `${(yield* serverUrl()).replace(/^http/, "ws")}${PtyPaths.connect.replace(":ptyID", agent.id)}?${query}directory=${encodeURIComponent(dir)}`,
            )
            const frames: Array<string | Uint8Array> = []
            const code = yield* socket
              .runRaw((message) => {
                frames.push(message)
              })
              .pipe(
                Effect.as(undefined),
                Effect.catchReason("SocketError", "SocketCloseError", (reason) => Effect.succeed(reason.code)),
                Effect.timeout("5 seconds"),
              )
            return {
              code,
              output: frames.filter((frame) => typeof frame === "string").join(""),
              meta: frames
                .filter((frame): frame is Uint8Array => typeof frame !== "string" && frame[0] === 0)
                .map((frame) => JSON.parse(new TextDecoder().decode(frame.slice(1)))),
            }
          })
        expect(yield* withReplayServer(Effect.all([replay(""), replay("cursor=-1&")]))).toEqual([
          { code: 1000, output: "agent-output\r\n", meta: [{ cursor: end }] },
          { code: 1000, output: "", meta: [{ cursor: end }] },
        ])

        const removed = yield* HttpClientRequest.delete(PtyPaths.remove.replace(":ptyID", agent.id)).pipe(
          directoryHeader(dir),
          HttpClient.execute,
        )
        expect(removed.status).toBe(200)
        expect((yield* get(agent.id)).status).toBe(404)
      }),
  )
  // macOS ships a bash too old to say what its commands did.
  ;(process.platform === "linux" && Bun.which("bash") ? effectIt.live : effectIt.live.skip)(
    "serves the command that failed in the user's terminal until it is dismissed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped({
          trusted: true,
          git: true,
          config: { formatter: false, lsp: false, shell: Bun.which("bash")! },
        })
        const locations = yield* LocationServiceMap.Service
        const created = yield* HttpClientRequest.post(PtyPaths.create).pipe(
          directoryHeader(dir),
          HttpClientRequest.bodyJson({ title: "Terminal 1", env: { HOME: dir } }),
          Effect.flatMap(HttpClient.execute),
        )
        expect(created.status).toBe(200)
        const info = yield* Schema.decodeUnknownEffect(Pty.Info)(yield* created.json)
        const failure = HttpClientRequest.get(PtyPaths.failure.replace(":ptyID", info.id)).pipe(
          directoryHeader(dir),
          HttpClient.execute,
        )
        expect((yield* failure).status).toBe(404)

        yield* Pty.Service.use((service) => service.write(info.id, "printf 'one\\ntwo\\n'; ls /no-such-folder\r")).pipe(
          Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(dir) }))),
        )
        const get = HttpClientRequest.get(PtyPaths.get.replace(":ptyID", info.id)).pipe(
          directoryHeader(dir),
          HttpClient.execute,
          Effect.flatMap((response) => response.json),
          Effect.flatMap(Schema.decodeUnknownEffect(Pty.Info)),
        )
        const failed = yield* Effect.gen(function* () {
          while (true) {
            const found = (yield* get).failure
            if (found) return found
            yield* Effect.sleep("20 millis")
          }
        }).pipe(Effect.timeout("20 seconds"))
        expect(failed).toEqual({
          id: 1,
          command: "printf 'one\\ntwo\\n'; ls /no-such-folder",
          cwd: dir,
          exitCode: 2,
        })
        const found = yield* failure
        expect(found.status).toBe(200)
        const report = yield* Schema.decodeUnknownEffect(Pty.FailureOutput)(yield* found.json)
        expect(report).toMatchObject({ ...failed, truncated: false })
        expect(report.output).toMatch(/^one\ntwo\nls: .*no-such-folder/)

        const dismissed = yield* HttpClientRequest.put(PtyPaths.update.replace(":ptyID", info.id)).pipe(
          directoryHeader(dir),
          HttpClientRequest.bodyJson({ dismissedFailure: failed.id }),
          Effect.flatMap(HttpClient.execute),
        )
        expect(dismissed.status).toBe(200)
        expect((yield* get).failure).toBeUndefined()
        const gone = yield* failure
        expect(gone.status).toBe(404)
        expect(yield* gone.json).toEqual({
          _tag: "PtyNotFoundError",
          ptyID: info.id,
          message: `PTY session has no failed command: ${info.id}`,
        })
        yield* HttpClientRequest.delete(PtyPaths.remove.replace(":ptyID", info.id)).pipe(
          directoryHeader(dir),
          HttpClient.execute,
        )
      }),
  )

  // Saving a setting renews the folder's location services. The terminal keeps running in the ones that opened it.
  ;(process.platform === "linux" && Bun.which("bash") ? effectIt.live : effectIt.live.skip)(
    "serves a terminal and its failed command by id after its folder's services were renewed, to that folder only",
    () =>
      Effect.gen(function* () {
        const options = {
          trusted: true,
          git: true,
          config: { formatter: false, lsp: false, shell: Bun.which("bash")! },
        } as const
        const dir = yield* tmpdirScoped(options)
        const other = yield* tmpdirScoped(options)
        const locations = yield* LocationServiceMap.Service
        const created = yield* HttpClientRequest.post(PtyPaths.create).pipe(
          directoryHeader(dir),
          HttpClientRequest.bodyJson({ title: "Terminal 1", env: { HOME: dir } }),
          Effect.flatMap(HttpClient.execute),
        )
        const info = yield* Schema.decodeUnknownEffect(Pty.Info)(yield* created.json)
        const at = (route: string, directory = dir) =>
          HttpClientRequest.get(route.replace(":ptyID", info.id)).pipe(directoryHeader(directory), HttpClient.execute)
        const ref = Location.Ref.make({ directory: AbsolutePath.make(dir) })
        const run = (command: string) =>
          Pty.Service.use((service) => service.write(info.id, `${command}\r`)).pipe(Effect.provide(locations.get(ref)))
        const failed = (exitCode: number) =>
          Effect.gen(function* () {
            while (true) {
              const found = yield* at(PtyPaths.failure)
              const report = found.status === 200 ? ((yield* found.json) as { exitCode: number }) : undefined
              if (report?.exitCode === exitCode) return report
              yield* Effect.sleep("20 millis")
            }
          }).pipe(Effect.timeout("20 seconds"))

        yield* run("echo before; (exit 3)")
        yield* failed(3)
        yield* locations.invalidate(ref)

        expect((yield* at(PtyPaths.get)).status).toBe(200)
        expect(yield* failed(3)).toMatchObject({ command: "echo before; (exit 3)", output: "before" })
        yield* run("echo after; (exit 4)")
        expect(yield* failed(4)).toMatchObject({ command: "echo after; (exit 4)", output: "after" })
        expect((yield* at(PtyPaths.get, other)).status).toBe(404)
        expect((yield* at(PtyPaths.failure, other)).status).toBe(404)

        const removed = yield* HttpClientRequest.delete(PtyPaths.remove.replace(":ptyID", info.id)).pipe(
          directoryHeader(dir),
          HttpClient.execute,
        )
        expect(removed.status).toBe(200)
        expect((yield* at(PtyPaths.get)).status).toBe(404)
      }),
  )
})
