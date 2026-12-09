import { describe, expect, test } from "bun:test"
import { Cause, Deferred, Effect, Exit, Fiber } from "effect"
import { forwardInitializationFailure, sidecarHealthy } from "./initialization"

describe("desktop initialization", () => {
  const failure = new Error("sidecar startup failed")
  const expectFailure = (exit: Exit.Exit<unknown, unknown>) => {
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isSuccess(exit)) return
    expect(Cause.squash(exit.cause)).toBe(failure)
  }

  test("forwards loading task failures before renderer initialization", () => {
    const exit = Effect.runSync(
      Effect.gen(function* () {
        const initialization = yield* Deferred.make<never, unknown>()
        yield* forwardInitializationFailure(initialization)(Effect.die(failure)).pipe(Effect.exit)
        return yield* Deferred.await(initialization).pipe(Effect.exit)
      }),
    )

    expectFailure(exit)
  })

  test("forwards loading task failures while renderer initialization waits", () => {
    const exit = Effect.runSync(
      Effect.gen(function* () {
        const initialization = yield* Deferred.make<never, unknown>()
        const waiting = yield* Deferred.await(initialization).pipe(Effect.exit, Effect.forkChild)
        yield* forwardInitializationFailure(initialization)(Effect.die(failure)).pipe(Effect.exit)
        return yield* Fiber.join(waiting)
      }),
    )

    expectFailure(exit)
  })

  test("an engine that exits before its first health check passes is unhealthy, and loading carries on", async () => {
    const failures: unknown[] = []
    const exit = await Effect.runPromise(
      sidecarHealthy(
        () => Promise.reject(new Error("Sidecar exited before health check passed")),
        (error) => failures.push(error),
      ).pipe(Effect.exit),
    )
    expect(Exit.isSuccess(exit) && exit.value).toBe(false)
    expect(failures).toHaveLength(1)
    expect(String(failures[0])).toContain("Sidecar exited before health check passed")
  })

  test("an engine that never answers is unhealthy after the timeout; one that answers is healthy", async () => {
    const failures: unknown[] = []
    expect(
      await Effect.runPromise(
        sidecarHealthy(
          () => new Promise(() => {}),
          (error) => failures.push(error),
          "10 millis",
        ),
      ),
    ).toBe(false)
    expect(failures).toHaveLength(1)
    expect(
      await Effect.runPromise(
        sidecarHealthy(
          () => Promise.resolve(),
          (error) => failures.push(error),
        ),
      ),
    ).toBe(true)
    expect(failures).toHaveLength(1)
  })
})
