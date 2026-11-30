import { Deferred, type Duration, Effect } from "effect"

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
