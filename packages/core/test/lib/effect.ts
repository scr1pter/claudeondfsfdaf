import { test, type TestOptions } from "bun:test"
import { Cause, Effect, Exit, Layer } from "effect"
import type * as Scope from "effect/Scope"
import * as TestClock from "effect/testing/TestClock"
import * as TestConsole from "effect/testing/TestConsole"

type Body<A, E, R> = Effect.Effect<A, E, R> | (() => Effect.Effect<A, E, R>)

const body = <A, E, R>(value: Body<A, E, R>) => Effect.suspend(() => (typeof value === "function" ? value() : value))

const run = <A, E, R, E2>(value: Body<A, E, R | Scope.Scope>, layer: Layer.Layer<R, E2>, signal?: AbortSignal) => {
  const effect = Effect.gen(function* () {
    const exit = yield* body(value).pipe(Effect.scoped, Effect.provide(layer), Effect.exit)
    if (Exit.isFailure(exit)) {
      for (const err of Cause.prettyErrors(exit.cause)) {
        yield* Effect.logError(err)
      }
    }
    return yield* exit
  })
  // Without a signal, exactly the run it always was.
  return signal ? Effect.runPromise(effect, { signal }) : Effect.runPromise(effect)
}

/** The run's `--timeout` (either spelling) in these process arguments, or undefined when they do not carry one. */
export function cliTimeout(argv: readonly string[]) {
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    const value =
      arg === "--timeout" ? argv[index + 1] : arg.startsWith("--timeout=") ? arg.slice("--timeout=".length) : undefined
    if (value === undefined) continue
    const ms = Number(value)
    if (Number.isFinite(ms) && ms > 0) return ms
  }
  return undefined
}

/**
 * The deadline Bun gives a test, in milliseconds: its own timeout (a number or `{ timeout }`), else the run's
 * `--timeout` when this process's arguments carry it (package.json's test script and CI pass --timeout 30000; Bun does
 * not read a timeout from bunfig.toml). Undefined when neither is known. Bun's own 5000 ms default is never assumed: a
 * run started with --timeout 30000 would then cut its tests at 5000 ms.
 */
export function testTimeout(opts: number | TestOptions | undefined, argv: readonly string[] = process.argv) {
  const own = typeof opts === "number" ? opts : opts?.timeout
  if (own !== undefined) return Number.isFinite(own) && own > 0 ? own : undefined
  return cliTimeout(argv)
}

/**
 * Runs one test body as the helpers below do. When Bun gives up on the test at its deadline (testTimeout), the body is
 * interrupted at that same deadline, never earlier: its finalizers run and the processes its scopes own are stopped,
 * instead of the body running on into later tests. A body whose deadline is unknown runs as it always did. The engine's
 * test/lib/effect.ts does the same.
 */
export function runTest<A, E, R, E2>(
  value: Body<A, E, R | Scope.Scope>,
  layer: Layer.Layer<R, E2>,
  opts?: number | TestOptions,
): Promise<A> {
  const ms = testTimeout(opts)
  if (ms === undefined) return run(value, layer)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return run(value, layer, controller.signal).finally(() => clearTimeout(timer))
}

const make = <R, E>(testLayer: Layer.Layer<R, E>, liveLayer: Layer.Layer<R, E>) => {
  const effect = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test(name, () => runTest(value, testLayer, opts), opts)

  effect.only = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.only(name, () => runTest(value, testLayer, opts), opts)

  effect.skip = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.skip(name, () => runTest(value, testLayer, opts), opts)

  const live = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test(name, () => runTest(value, liveLayer, opts), opts)

  live.only = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.only(name, () => runTest(value, liveLayer, opts), opts)

  live.skip = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.skip(name, () => runTest(value, liveLayer, opts), opts)

  return { effect, live }
}

// Test environment with TestClock and TestConsole
const testEnv = Layer.mergeAll(TestConsole.layer, TestClock.layer())

// Live environment - uses real clock, but keeps TestConsole for output capture
const liveEnv = TestConsole.layer

export const it = make(testEnv, liveEnv)

export const testEffect = <R, E>(layer: Layer.Layer<R, E>) =>
  make(Layer.provideMerge(layer, testEnv), Layer.provideMerge(layer, liveEnv))
