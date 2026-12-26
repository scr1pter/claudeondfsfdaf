import { InstanceRef, WorkspaceRef } from "@/effect/instance-ref"
import type { InstanceContext } from "@/project/instance-context"
import { InstanceStore } from "@/project/instance-store"
import { GlobalLifecycle } from "@/server/global-lifecycle"
import { Effect, Layer } from "effect"
import { HttpServerResponse } from "effect/unstable/http"
import { HttpApiMiddleware } from "effect/unstable/httpapi"
import { WorkspaceRouteContext } from "./workspace-routing"
import { stat } from "node:fs/promises"

export class InstanceContextMiddleware extends HttpApiMiddleware.Service<
  InstanceContextMiddleware,
  {
    requires: WorkspaceRouteContext
  }
>()("@vector/ExperimentalHttpApiInstanceContext") {}

// The requests that start a model's work in a folder, by group. Settings may have been saved since the folder's instance
// loaded, and this work must run on them. No other request waits for a reload: a plugin may call the server while its
// folder is being closed, and would wait for itself.
const STARTS_WORK: Record<string, readonly string[]> = {
  session: ["resumeFreeModels", "init", "summarize", "prompt", "promptAsync", "command", "shell"],
  experimental: ["taskMessage", "taskResume", "workflowStart", "workflowResume"],
  review: ["start"],
}

function provideInstanceContext<E>(
  effect: Effect.Effect<HttpServerResponse.HttpServerResponse, E>,
  store: InstanceStore.Interface,
  current: (ctx: InstanceContext) => Effect.Effect<InstanceContext>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, WorkspaceRouteContext> {
  return Effect.gen(function* () {
    const route = yield* WorkspaceRouteContext
    // Discovery can fall back to a global project and bootstrap can create files. HTTP routing must verify the
    // selected directory before either runs; a failed decode still refers to its literal raw path, never cwd.
    const available = yield* Effect.promise(() =>
      stat(route.directory).then(
        (entry) => entry.isDirectory(),
        () => false,
      ),
    )
    // Named, so that an app stops asking for a folder that was deleted. No path: the caller knows which one it asked for.
    if (!available)
      return HttpServerResponse.jsonUnsafe(
        { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } },
        { status: 500 },
      )
    const ctx = yield* store.load({ directory: route.directory }).pipe(Effect.flatMap(current))
    return yield* effect.pipe(
      Effect.provideService(InstanceRef, ctx),
      Effect.provideService(WorkspaceRef, route.workspaceID),
    )
  })
}

export const instanceContextLayer = Layer.effect(
  InstanceContextMiddleware,
  Effect.gen(function* () {
    const store = yield* InstanceStore.Service
    // A request's own context holds none of the services that tell whether work is running in the folder.
    const services = yield* Effect.context()
    return InstanceContextMiddleware.of((effect, options) =>
      provideInstanceContext(effect, store, (ctx) =>
        STARTS_WORK[options.group.identifier]?.includes(options.endpoint.name)
          ? GlobalLifecycle.current(store, ctx).pipe(Effect.provide(services))
          : Effect.succeed(ctx),
      ),
    )
  }),
)
