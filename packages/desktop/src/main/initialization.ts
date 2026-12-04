import { Deferred, type Duration, Effect } from "effect"
import { broadcastToTrustedWindows, type TrustedWindow } from "./trusted-broadcast"

export function forwardInitializationFailure<A>(initialization: Deferred.Deferred<A, unknown>) {
  return <B, E, R>(effect: Effect.Effect<B, E, R>) =>
    effect.pipe(Effect.tapCause((cause) => Deferred.failCause(initialization, cause)))
}

/**
 * Whether the engine passed its health check within `timeout`. A sidecar that exits first rejects `wait`, and that is a
 * typed failure here like the timeout: a rejection through Effect.promise would be a defect that Effect.catch skips,
 * ending the loading task before Vector Local, the account restore, Remote, Vault and WSL start.
 */
export function sidecarHealthy(
  wait: () => PromiseLike<unknown>,
  failed: (error: unknown) => void,
  timeout: Duration.Input = "30 seconds",
) {
  return Effect.tryPromise({ try: wait, catch: (error) => error }).pipe(
    Effect.timeout(timeout),
    Effect.as(true),
    Effect.catch((error) =>
      Effect.sync(() => {
        failed(error)
        return false
      }),
    ),
  )
}

export const ENGINE_EXITED_CHANNEL = "engine-exited"

/**
 * The engine exited after it passed its health check and nothing stopped it: tell Vector's own windows, never an
 * overlay or another page, so each shows that the engine stopped and offers Restart rather than failing every request.
 * An exit while Vector quits or restarts, or after the renderer stopped it on purpose to restart, is expected. One before
 * the first health check passed is sidecarHealthy's to report. Returns whether the windows were told.
 */
export function reportEngineExit(
  engine: { healthy: boolean; stopping: boolean; stoppedOnPurpose: boolean },
  windows: () => readonly TrustedWindow[],
  trustedUrl: (url?: string) => boolean,
) {
  if (!engine.healthy || engine.stopping || engine.stoppedOnPurpose) return false
  broadcastToTrustedWindows(ENGINE_EXITED_CHANNEL, undefined, windows, trustedUrl)
  return true
}
