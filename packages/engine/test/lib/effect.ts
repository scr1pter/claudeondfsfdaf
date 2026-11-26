import { test, type TestOptions } from "bun:test"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { Cause, Duration, Effect, Exit, Layer } from "effect"
import * as Scope from "effect/Scope"
import * as TestClock from "effect/testing/TestClock"
import * as TestConsole from "effect/testing/TestConsole"
import { memoMap } from "@vectordevai/core/effect/memo-map"
import type { Config } from "@/config/config"
import { TestInstance, withTmpdirInstance } from "../fixture/fixture"
import { InstanceStore } from "@/project/instance-store"

type Body<A, E, R> = Effect.Effect<A, E, R> | (() => Effect.Effect<A, E, R>)
type InstanceOptions<E, R> = {
  git?: boolean
  config?: Partial<ConfigV1.Info> | (() => Partial<ConfigV1.Info>)
  trusted?: boolean
  init?: (directory: string) => Effect.Effect<void, E, R>
}

function isInstanceOptions<E, R>(
  options: InstanceOptions<E, R> | number | TestOptions | undefined,
): options is InstanceOptions<E, R> {
  return (
    !!options &&
    typeof options === "object" &&
    ("git" in options || "config" in options || "trusted" in options || "init" in options)
  )
}

function instanceArgs<E, R>(
  options?: InstanceOptions<E, R> | number | TestOptions,
  testOptions?: number | TestOptions,
): { instanceOptions: InstanceOptions<E, R> | undefined; testOptions: number | TestOptions | undefined } {
  if (typeof options === "number") return { instanceOptions: undefined, testOptions: options }
  if (isInstanceOptions(options)) return { instanceOptions: options, testOptions }
  return { instanceOptions: undefined, testOptions: options }
}

const body = <A, E, R>(value: Body<A, E, R>) => Effect.suspend(() => (typeof value === "function" ? value() : value))

type Runner = <A, E, R, E2>(
  value: Body<A, E, R | Scope.Scope>,
  layer: Layer.Layer<R, E2>,
  signal?: AbortSignal,
) => Promise<A>

// Without a signal, exactly the run it always was.
const runPromise = <A, E>(effect: Effect.Effect<A, E>, signal: AbortSignal | undefined) =>
  signal ? Effect.runPromise(effect, { signal }) : Effect.runPromise(effect)

const isolatedRun: Runner = (value, layer, signal) =>
  runPromise(
    Effect.gen(function* () {
      const exit = yield* body(value).pipe(Effect.scoped, Effect.provide(layer), Effect.exit)
      if (Exit.isFailure(exit)) {
        for (const err of Cause.prettyErrors(exit.cause)) {
          yield* Effect.logError(err)
        }
      }
      return yield* exit
    }),
    signal,
  )

// Builds the test layer through the shared process-wide memoMap so cached
// services (Bus, Session, …) match Server.Default's instances. Use for tests
// that publish to an in-process HTTP server and need pub/sub identity with
// the server's handlers.
const sharedRun: Runner = (value, layer, signal) =>
  runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make()
      const ctx = yield* Layer.buildWithMemoMap(layer, memoMap, scope)
      const exit = yield* body(value).pipe(Effect.scoped, Effect.provide(ctx), Effect.exit)
      yield* Scope.close(scope, Exit.void)
      if (Exit.isFailure(exit)) {
        for (const err of Cause.prettyErrors(exit.cause)) {
          yield* Effect.logError(err)
        }
      }
      return yield* exit
    }),
    signal,
  )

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
 * instead of the body running on into later tests (multiagent-parity-deviations.md, SE-4). A body whose deadline is
 * unknown runs as it always did.
 */
export function runTest<A, E, R, E2>(
  value: Body<A, E, R | Scope.Scope>,
  layer: Layer.Layer<R, E2>,
  opts?: number | TestOptions,
  run: Runner = isolatedRun,
): Promise<A> {
  const ms = testTimeout(opts)
  if (ms === undefined) return run(value, layer)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return run(value, layer, controller.signal).finally(() => clearTimeout(timer))
}

const make = <R, E>(testLayer: Layer.Layer<R, E>, liveLayer: Layer.Layer<R, E>, run: Runner = isolatedRun) => {
  const effect = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test(name, () => runTest(value, testLayer, opts, run), opts)

  effect.only = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.only(name, () => runTest(value, testLayer, opts, run), opts)

  effect.skip = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.skip(name, () => runTest(value, testLayer, opts, run), opts)

  const live = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test(name, () => runTest(value, liveLayer, opts, run), opts)

  live.only = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.only(name, () => runTest(value, liveLayer, opts, run), opts)

  live.skip = <A, E2>(name: string, value: Body<A, E2, R | Scope.Scope>, opts?: number | TestOptions) =>
    test.skip(name, () => runTest(value, liveLayer, opts, run), opts)

  const instance = <A, E2, E3 = never>(
    name: string,
    value: Body<A, E2, R | InstanceStore.Service | TestInstance | Scope.Scope>,
    options?: InstanceOptions<E3, R | Scope.Scope> | number | TestOptions,
    opts?: number | TestOptions,
  ) => {
    const args = instanceArgs(options, opts)
    return test(
      name,
      () => runTest(body(value).pipe(withTmpdirInstance(args.instanceOptions)), liveLayer, args.testOptions, run),
      args.testOptions,
    )
  }

  instance.only = <A, E2, E3 = never>(
    name: string,
    value: Body<A, E2, R | InstanceStore.Service | TestInstance | Scope.Scope>,
    options?: InstanceOptions<E3, R | Scope.Scope> | number | TestOptions,
    opts?: number | TestOptions,
  ) => {
    const args = instanceArgs(options, opts)
    return test.only(
      name,
      () => runTest(body(value).pipe(withTmpdirInstance(args.instanceOptions)), liveLayer, args.testOptions, run),
      args.testOptions,
    )
  }

  instance.skip = <A, E2, E3 = never>(
    name: string,
    value: Body<A, E2, R | InstanceStore.Service | TestInstance | Scope.Scope>,
    options?: InstanceOptions<E3, R | Scope.Scope> | number | TestOptions,
    opts?: number | TestOptions,
  ) => {
    const args = instanceArgs(options, opts)
    return test.skip(
      name,
      () => runTest(body(value).pipe(withTmpdirInstance(args.instanceOptions)), liveLayer, args.testOptions, run),
      args.testOptions,
    )
  }

  return { effect, live, instance }
}

// Test environment with TestClock and TestConsole
const testEnv = Layer.mergeAll(TestConsole.layer, TestClock.layer())

// Live environment - uses real clock, but keeps TestConsole for output capture
const liveEnv = TestConsole.layer

export const it = make<never, never>(testEnv, liveEnv)

export const testEffect = <R, E>(layer: Layer.Layer<R, E>) =>
  make<R, E>(Layer.provideMerge(layer, testEnv), Layer.provideMerge(layer, liveEnv))

// Variant of `testEffect` that builds the test layer through the shared
// process-wide memoMap so services like Bus/Session resolve to the same
// instances Server.Default uses. Use when a test needs pub/sub identity with
// an in-process HTTP server — most tests should stick with `testEffect`.
export const testEffectShared = <R, E>(layer: Layer.Layer<R, E>) =>
  make<R, E>(Layer.provideMerge(layer, testEnv), Layer.provideMerge(layer, liveEnv), sharedRun)

export const awaitWithTimeout = <A, E, R>(
  self: Effect.Effect<A, E, R>,
  message: string,
  duration: Duration.Input = "2 seconds",
) =>
  self.pipe(
    Effect.timeoutOrElse({
      duration,
      orElse: () => Effect.fail(new Error(message)),
    }),
  )

export const pollWithTimeout = <A, E, R>(
  self: Effect.Effect<A | undefined, E, R>,
  message: string,
  duration: Duration.Input = "5 seconds",
) =>
  Effect.gen(function* () {
    while (true) {
      const result = yield* self
      if (result !== undefined) return result
      yield* Effect.sleep("20 millis")
    }
  }).pipe(
    Effect.timeoutOrElse({
      duration,
      orElse: () => Effect.fail(new Error(message)),
    }),
  )
