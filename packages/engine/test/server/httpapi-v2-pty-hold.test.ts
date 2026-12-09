import { expect, test } from "bun:test"
import { makeLocationNode } from "@vectordevai/core/effect/app-node"
import { Location } from "@vectordevai/core/location"
import { buildLocationServiceMap, LocationServiceMap } from "@vectordevai/core/location-services"
import { Pty } from "@vectordevai/core/pty"
import { PtyID } from "@vectordevai/core/pty/schema"
import { AbsolutePath } from "@vectordevai/core/schema"
import { createEmbeddedRoutes } from "@vectordevai/server/routes"
import { Context, Effect, Layer, RcMap } from "effect"
import { HttpRouter, HttpServer } from "effect/unstable/http"
import { tmpdir } from "../fixture/fixture"

// A terminal service that records each watch and when its location's services end, so the test can end the terminal
// and see whether the services outlived the request that created it.
const state = { ended: 0, ends: [] as ((event: { exitCode?: number }) => void)[] }
const terminals = makeLocationNode({
  service: Pty.Service,
  layer: Layer.effect(
    Pty.Service,
    Effect.acquireRelease(
      Effect.sync(() =>
        Pty.Service.of({
          create: (input: Pty.CreateInput) =>
            Effect.succeed({
              id: PtyID.make("pty_canonical_hold"),
              title: input.title ?? "Terminal",
              command: input.command ?? "/bin/sh",
              args: input.args ?? [],
              cwd: input.cwd ?? "/",
              status: "running",
              pid: 1,
            }),
          attach: (_id: PtyID, input: Pty.AttachInput) =>
            Effect.sync(() => {
              state.ends.push(input.onEnd)
              return { replay: "", cursor: 0, write: () => {}, activate: () => {}, detach: () => {} }
            }),
        } as unknown as Pty.Interface),
      ),
      () => Effect.sync(() => void state.ended++),
    ),
  ),
  deps: [],
})

test("a terminal created through /api/pty keeps its location's services up until it ends", async () => {
  await using dir = await tmpdir()
  const captured: { locations?: LocationServiceMap.Service["Service"] } = {}
  const web = HttpRouter.toWebHandler(
    createEmbeddedRoutes([
      [
        LocationServiceMap.node,
        buildLocationServiceMap([[Pty.node, terminals]]).pipe(
          Layer.tap((context) =>
            Effect.sync(() => {
              captured.locations = Context.get(context, LocationServiceMap.Service)
            }),
          ),
        ),
      ],
    ]).pipe(Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
  try {
    const created = await web.handler(
      new Request("http://localhost/api/pty", {
        method: "POST",
        body: JSON.stringify({ command: "/bin/sh", title: "dev server" }),
        headers: { "content-type": "application/json", "x-vector-directory": dir.path },
      }),
      Context.empty() as Context.Context<unknown>,
    )
    expect(created.status).toBe(200)
    expect(((await created.json()) as { data: { id: string } }).data.id).toBe("pty_canonical_hold")
    const locations = captured.locations!
    // Retire the location's services as their idle time would. Only a hold taken for the running terminal keeps them,
    // and the terminal in them, alive.
    await Effect.runPromise(
      RcMap.invalidate(
        locations.rcMap,
        Location.Ref.make({ directory: AbsolutePath.make(dir.path), workspaceID: undefined }),
      ),
    )
    expect(state.ended).toBe(0)
    expect(state.ends).toHaveLength(1)
    // The program exits: the hold is let go and the retired services end.
    state.ends[0]({ exitCode: 0 })
    const deadline = Date.now() + 5_000
    while (state.ended === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(state.ended).toBe(1)
  } finally {
    await web.dispose()
  }
})
