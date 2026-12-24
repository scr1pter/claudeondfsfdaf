import { EffectBridge } from "@/effect/bridge"
import type { InstanceContext } from "@/project/instance-context"
import { InstanceStore } from "@/project/instance-store"
import { GlobalLifecycle } from "@/server/global-lifecycle"
import { Effect } from "effect"
import { HttpEffect, HttpMiddleware, HttpServerRequest } from "effect/unstable/http"

type MarkedInstance = {
  ctx: InstanceContext
  store: InstanceStore.Interface
  bridge: EffectBridge.Shape
  idle: boolean
}

// Disposal is requested by an endpoint handler, but must run from the outer
// server middleware after the response has been produced. The original Request
// object is the stable handoff key between those two phases. A handler may mark
// more than one folder, such as every folder a trust approval covers.
const disposeAfterResponse = new WeakMap<object, MarkedInstance[]>()

const mark = (ctx: InstanceContext, idle = false) =>
  Effect.gen(function* () {
    return { ctx, store: yield* InstanceStore.Service, bridge: yield* EffectBridge.make(), idle }
  })

/**
 * Disposes the folder after the response. With `idle`, a folder with a session or subagent still running keeps its
 * instance until that work ends, as a global reload does: disposing stops the turns running there and fails their
 * pending asks as if the user had rejected them, for a request that only brings new settings.
 */
export const markInstanceForDisposal = (ctx: InstanceContext, options?: { idle?: boolean }) =>
  Effect.gen(function* () {
    const marked = yield* mark(ctx, options?.idle)
    return yield* HttpEffect.appendPreResponseHandler((request, response) =>
      Effect.sync(() => {
        // The response is sent before disposeMiddleware performs the teardown.
        disposeAfterResponse.set(request.source, [...(disposeAfterResponse.get(request.source) ?? []), marked])
        return response
      }),
    )
  })

export const markInstanceForReload = (ctx: InstanceContext, next: InstanceStore.LoadInput) =>
  Effect.gen(function* () {
    const marked = yield* mark(ctx)
    return yield* HttpEffect.appendPreResponseHandler((_request, response) =>
      Effect.suspend(() => {
        GlobalLifecycle.keepTerminals(ctx.directory)
        return Effect.as(Effect.uninterruptible(marked.bridge.run(marked.store.reload(next))), response)
      }),
    )
  })

export const disposeMiddleware: HttpMiddleware.HttpMiddleware = (effect) =>
  Effect.gen(function* () {
    const response = yield* effect
    const request = yield* HttpServerRequest.HttpServerRequest
    const marked = disposeAfterResponse.get(request.source)
    if (!marked) return response
    disposeAfterResponse.delete(request.source)
    yield* Effect.forEach(
      marked,
      (item) =>
        Effect.uninterruptible(
          item.bridge.run(
            item.idle
              ? GlobalLifecycle.disposeWhenIdle(item.store, item.ctx)
              : Effect.suspend(() => {
                  GlobalLifecycle.keepTerminals(item.ctx.directory)
                  return item.store.dispose(item.ctx)
                }),
          ),
        ).pipe(Effect.catchCause((cause) => Effect.logWarning("instance disposal failed", { cause }))),
      { discard: true },
    )
    return response
  })
