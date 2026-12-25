import { expect, test } from "bun:test"
import { AgentV2 } from "@vectordevai/core/agent"
import { makeLocationNode } from "@vectordevai/core/effect/app-node"
import { PermissionV2 } from "@vectordevai/core/permission"
import { PluginInternal } from "@vectordevai/core/plugin/internal"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionRunner } from "@vectordevai/core/session/runner"
import { node } from "@vectordevai/core/session/runner/llm"
import { SessionRunnerModel } from "@vectordevai/core/session/runner/model"
import { createEmbeddedRoutes } from "@vectordevai/server/routes"
import { Context, Deferred, Effect, Exit, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { tmpdir } from "../fixture/fixture"

for (const reply of ["once", "always", "reject"] as const) {
  test(`"${reply}" is taken as the first request of a folder that opened anew while its agent asked`, async () => {
    await using dir = await tmpdir()
    // The folder's built-in plugins: there at once at first, and when the test says so once it opened anew.
    const folder = { opened: 0, slow: false }
    const release = Deferred.makeUnsafe<void>()
    const waiting = Deferred.makeUnsafe<void>()
    const plugins = makeLocationNode({
      service: PluginInternal.Service,
      layer: Layer.effect(
        PluginInternal.Service,
        Effect.gen(function* () {
          const agents = yield* AgentV2.Service
          const load = agents.transform((draft) =>
            draft.update(AgentV2.defaultID, (agent) => {
              agent.mode = "primary"
              agent.permissions.push({ action: "*", resource: "*", effect: "ask" })
            }),
          )
          folder.opened++
          if (!folder.slow) {
            yield* load
            return PluginInternal.Service.of({ ready: Effect.void })
          }
          const booted = yield* Deferred.make<void>()
          yield* Deferred.await(release).pipe(
            Effect.andThen(load),
            Effect.andThen(Deferred.succeed(booted, undefined)),
            Effect.forkScoped,
          )
          return PluginInternal.Service.of({
            ready: Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(booted))),
          })
        }),
      ),
      deps: [AgentV2.node],
    })
    // An agent that asks before its command, and one whose model has other settings by now, which opens the folder anew.
    const ended = Promise.withResolvers<string>()
    const roles = { asks: "", changed: "" }
    const runner = makeLocationNode({
      service: SessionRunner.Service,
      layer: Layer.effect(
        SessionRunner.Service,
        Effect.gen(function* () {
          const permission = yield* PermissionV2.Service
          return SessionRunner.Service.of({
            run: (input) =>
              input.sessionID === roles.changed
                ? new SessionRunnerModel.SettingsChangedError({
                    providerID: ProviderV2.ID.make("house"),
                    name: "House",
                  })
                : permission
                    .assert({ sessionID: input.sessionID, action: "bash", resources: ["ls"], save: ["ls"] })
                    .pipe(
                      Effect.exit,
                      Effect.map((exit) => ended.resolve(Exit.isSuccess(exit) ? "goes on" : exit.cause.toString())),
                    ),
          })
        }),
      ),
      deps: [PermissionV2.node],
    })
    const web = HttpRouter.toWebHandler(
      createEmbeddedRoutes([
        [PluginInternal.node, plugins],
        [node, runner],
      ]).pipe(Layer.provide(HttpServer.layerServices)),
      { disableLogger: true },
    )
    const call = (route: string, payload?: object) =>
      web.handler(
        new Request(`http://localhost${route}`, {
          ...(payload && { method: "POST", body: JSON.stringify(payload) }),
          headers: { "content-type": "application/json", "x-vector-directory": dir.path },
        }),
        Context.empty() as Context.Context<unknown>,
      )
    const create = async () => {
      const created = await call("/api/session", { agent: "build", location: { directory: dir.path } })
      return ((await created.json()) as { data: { id: string } }).data.id
    }
    const say = (session: string) => call(`/api/session/${session}/prompt`, { prompt: { text: "Go" } })
    try {
      roles.asks = await create()
      roles.changed = await create()
      const route = `/api/session/${roles.asks}/permission`
      const requests = async () => ((await (await call(route)).json()) as { data: { id: string }[] }).data
      expect((await say(roles.asks)).status).toBe(200)
      while (!(await requests()).length) await Bun.sleep(10)
      const [request] = await requests()
      expect((await say(roles.changed)).status).toBe(200)
      while (Object.keys(((await (await call("/api/session/active")).json()) as { data: object }).data).length > 1)
        await Bun.sleep(10)
      const before = folder.opened
      folder.slow = true

      const answered = call(`${route}/${request!.id}/reply`, { reply })
      if (reply !== "reject") {
        const first = await Promise.race([
          Effect.runPromise(Deferred.await(waiting)).then(() => "waits for the folder's agents"),
          ended.promise,
        ])
        expect(first).toBe("waits for the folder's agents")
        Deferred.doneUnsafe(release, Effect.void)
      }
      expect((await answered).status).toBe(204)
      expect(folder.opened).toBe(before + 1)
      expect(await ended.promise).toContain(reply === "reject" ? "RejectedError" : "goes on")
      expect(await requests()).toEqual([])
    } finally {
      await web.dispose()
    }
  }, 30_000)
}
