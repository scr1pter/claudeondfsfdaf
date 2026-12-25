import { GlobalBus } from "@/bus/global"
import { BackgroundJob } from "@/background/job"
import { InstanceRef } from "@/effect/instance-ref"
import type { InstanceContext } from "@/project/instance-context"
import { InstanceStore } from "@/project/instance-store"
import { SessionStatus } from "@/session/status"
import { Clock, Deferred, Effect, Option, RcMap } from "effect"
import { Config } from "@vectordevai/core/config"
import { Location } from "@vectordevai/core/location"
import { PtyHold } from "@vectordevai/core/pty/hold"
import { AbsolutePath } from "@vectordevai/core/schema"
import { LocationServiceMap } from "@vectordevai/core/location-service-map"
import { SessionV2 } from "@vectordevai/core/session"
import { Event } from "./event"

export const emitGlobalDisposed = Effect.sync(() =>
  GlobalBus.emit("event", {
    directory: "global",
    payload: {
      type: Event.Disposed.type,
      properties: {},
    },
  }),
)

export const disposeAllInstancesAndEmitGlobalDisposed = Effect.fn("Server.disposeAllInstancesAndEmitGlobalDisposed")(
  function* (options?: { swallowErrors?: boolean }) {
    const store = yield* InstanceStore.Service
    const busy = yield* busyCheck
    // Before anything that waits: a handler forks this and answers, and a fork runs up to its first wait at once. A
    // prompt sent after the answer then finds its folder marked, however many folders reload before it (see current).
    if (busy) yield* store.outdate()
    yield* Effect.gen(function* () {
      // A running terminal (a dev server) outlives the reload, so it must stay listed and stoppable after it.
      PtyHold.carry()
      const locations = yield* Effect.serviceOption(LocationServiceMap.Service)
      if (Option.isSome(locations)) {
        const keys = yield* RcMap.keys(locations.value.rcMap)
        // All at once: each leaves the map as its invalidation starts, so none waits for another to close.
        yield* Effect.forEach(keys, (ref) => locations.value.invalidate(ref), {
          concurrency: "unbounded",
          discard: true,
        })
      }
      yield* options?.swallowErrors
        ? disposeIdleInstances(store, busy).pipe(
            Effect.catchCause((cause) => Effect.logWarning("global disposal failed", { cause })),
          )
        : disposeIdleInstances(store, busy)
      yield* emitGlobalDisposed
    }).pipe(Effect.uninterruptible)
  },
)

// A global reload follows a settings change, such as a provider key, and disposing an instance stops the subagents and
// turns running in it. An instance with work still running keeps its services until that work ends, and reloads then.
// Background commands are not such work: the reload stops them.
const disposeIdleInstances = Effect.fnUntraced(function* (store: InstanceStore.Interface, busy: Busy | undefined) {
  if (!busy) return yield* store.disposeAll()
  yield* Effect.forEach(
    yield* store.loaded(),
    // A folder a prompt reloaded meanwhile is on the new settings already.
    (ctx) =>
      store
        .outdated(ctx)
        .pipe(Effect.flatMap((outdated) => (outdated ? reloadWhenIdle(store, ctx, busy) : Effect.void))),
    { discard: true },
  )
})

// The same wait for one instance, for a reload that only brings new settings to its folder, such as approving its trust.
export const disposeWhenIdle = Effect.fnUntraced(function* (store: InstanceStore.Interface, ctx: InstanceContext) {
  keepTerminals(ctx.directory)
  const busy = yield* busyCheck
  if (!busy) return yield* store.dispose(ctx)
  yield* store.outdate(ctx)
  yield* reloadWhenIdle(store, ctx, busy)
})

const reloadWhenIdle = Effect.fnUntraced(function* (store: InstanceStore.Interface, ctx: InstanceContext, busy: Busy) {
  if (yield* busy(ctx)) return yield* deferDispose(store, ctx, busy)
  yield* reload(store, ctx)
})

/**
 * The folder's instance for new work, on the settings saved so far: one still waiting for a reload reloads first. While
 * other work runs there it is kept, since that work would stop, and the new work shares its settings.
 */
export const current = Effect.fnUntraced(function* (store: InstanceStore.Interface, ctx: InstanceContext) {
  if (!(yield* store.outdated(ctx))) return ctx
  if (!reloads.has(ctx.directory)) {
    const busy = yield* busyCheck
    if (!busy || (yield* busy(ctx))) return ctx
  }
  // A folder that is slow to close holds its own new work for so long, then no more.
  yield* reload(store, ctx).pipe(Effect.timeoutOption(RELOAD_WAIT))
  return yield* store.load({ directory: ctx.directory })
})

const RELOAD_WAIT = "10 seconds"

// The reload under way in each folder. There is one at a time: a second disposal would stop what the first one's
// waiters have started since.
const reloads = new Map<string, Deferred.Deferred<void>>()

// Disposing by directory reloads whatever instance is there by then, which publishes server.instance.disposed so
// clients refetch it. It runs on its own, so a caller that stops waiting does not leave a folder half closed.
const reload = (store: InstanceStore.Interface, ctx: InstanceContext) =>
  Effect.suspend(() => {
    const running = reloads.get(ctx.directory)
    if (running) return Deferred.await(running)
    const done = Deferred.makeUnsafe<void>()
    reloads.set(ctx.directory, done)
    // Also the terminals started while the reload waited.
    keepTerminals(ctx.directory)
    return store.disposeDirectory(ctx.directory).pipe(
      Effect.exit,
      Effect.flatMap((exit) => {
        reloads.delete(ctx.directory)
        return Deferred.done(done, exit)
      }),
      Effect.forkDetach({ startImmediately: true }),
      Effect.andThen(Deferred.await(done)),
    )
  })

/** Before a folder reloads: its running terminals stay listed and stoppable afterwards. */
export const keepTerminals = (directory: string) =>
  PtyHold.carry(Location.Ref.make({ directory: AbsolutePath.make(directory) }))

/** Whether disposeWhenIdle would wait for work running in the folder instead of disposing it now. */
export const working = (ctx: InstanceContext) =>
  busyCheck.pipe(Effect.flatMap((busy) => (busy ? busy(ctx) : Effect.succeed(false))))

type Busy = (ctx: InstanceContext) => Effect.Effect<boolean>

// The check for work a reload waits on, or none where these services are missing and nothing waits.
const busyCheck = Effect.gen(function* () {
  const background = yield* Effect.serviceOption(BackgroundJob.Service)
  const statuses = yield* Effect.serviceOption(SessionStatus.Service)
  if (Option.isNone(background) || Option.isNone(statuses)) return
  return (ctx: InstanceContext) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      // A background subagent that finished moments ago is still sending its report, which starts its parent's turn.
      // A running background command does not hold the reload off: a dev server has no end, and the settings this
      // reload brings, a lowered spend ceiling among them, would never apply. Disposal stops its process tree and the
      // agent is told (5.H); one that just exited still gets its note out first.
      const runs = (job: BackgroundJob.Info) =>
        (job.status === "running" && job.type !== "shell") ||
        (job.metadata?.background === true && (job.completed_at ?? 0) > now - REPORT_IN_FLIGHT_MS)
      if ((yield* background.value.list()).some(runs)) return true
      // A session waiting to retry a failed provider call is waiting on settings like the ones this reload brings.
      return [...(yield* statuses.value.list()).values()].some((status) => status.type !== "retry")
    }).pipe(Effect.provideService(InstanceRef, ctx))
})

// How long a finished background subagent's report takes to reach its parent session: the batching window for reports
// that finish together, then admitting the report as a prompt, which marks the session busy.
const REPORT_IN_FLIGHT_MS = 3_000

// Directories whose reload waits on their running work, so a second reload does not wait twice.
const deferred = new Set<string>()

function deferDispose(store: InstanceStore.Interface, ctx: InstanceContext, busy: Busy) {
  if (deferred.has(ctx.directory)) return Effect.void
  deferred.add(ctx.directory)
  const settle: Effect.Effect<void> = Effect.gen(function* () {
    while (yield* store.outdated(ctx)) {
      yield* (yield* busy(ctx)) ? Effect.sleep("1 second") : reload(store, ctx)
    }
    // Right after the check, so settings saved from now on start a wait of their own.
    deferred.delete(ctx.directory)
  })
  return Effect.logInfo("reloading instance once its running work ends", { directory: ctx.directory }).pipe(
    Effect.andThen(settle),
    Effect.onError(() => Effect.sync(() => deferred.delete(ctx.directory))),
    Effect.ignore,
    Effect.forkDetach,
    Effect.asVoid,
  )
}

/**
 * Has the V2 runner (scheduled and parallel agents) follow an approval given or withdrawn. It keeps its own services for
 * each folder, with the settings they loaded, for an hour after their last use, whether or not the folder is open here
 * too. Each folder whose repository's approval changed since closes when no session runs in it, so a turn and what it
 * asks of the owner end as they started, and the next work there loads the settings anew. With `every` all folders do:
 * an approved prompt file of the owner's own counts in each of them.
 */
export const reloadOutdatedLocations = Effect.fn("Server.reloadOutdatedLocations")(function* (every = false) {
  const locations = Option.getOrUndefined(yield* Effect.serviceOption(LocationServiceMap.Service))
  const sessions = Option.getOrUndefined(yield* Effect.serviceOption(SessionV2.Service))
  if (!locations || !sessions) return
  const outdated = (ref: Location.Ref) =>
    every
      ? Effect.succeed(true)
      : Config.Service.use((config) => config.outdated?.() ?? Effect.succeed(false)).pipe(
          Effect.provide(locations.get(ref)),
          // One whose settings cannot be read closes too, since it may run the ones no longer trusted.
          Effect.catchCause(() => Effect.succeed(true)),
        )
  const running = (ref: Location.Ref) =>
    sessions.active.pipe(
      Effect.flatMap((ids) => Effect.forEach(ids, (id) => sessions.get(id).pipe(Effect.option))),
      Effect.map((active) =>
        active.some(
          (session) =>
            Option.isSome(session) &&
            session.value.location.directory === ref.directory &&
            session.value.location.workspaceID === ref.workspaceID,
        ),
      ),
    )
  // Its running terminals stay listed and stoppable, as when settings are saved.
  const close = (ref: Location.Ref) => {
    PtyHold.carry(ref)
    return locations.invalidate(ref)
  }
  yield* Effect.forEach(
    yield* RcMap.keys(locations.rcMap),
    Effect.fnUntraced(function* (ref) {
      if (!(yield* outdated(ref))) return
      // It leaves the map as its invalidation starts, so work after this request opens the folder anew.
      if (!(yield* running(ref)))
        return yield* close(ref).pipe(Effect.forkDetach({ startImmediately: true }), Effect.asVoid)
      const key = `${ref.workspaceID ?? ""}\0${ref.directory}`
      const waits = closing.has(key)
      closing.set(key, every || closing.get(key) === true)
      if (waits) return
      yield* Effect.gen(function* () {
        while (yield* running(ref)) yield* Effect.sleep("1 second")
        const always = closing.get(key) === true
        // Before the check, so an approval changed during it starts a wait of its own.
        closing.delete(key)
        // With the approval it loaded under back meanwhile, it keeps what it loaded.
        if (always || (yield* outdated(ref))) yield* close(ref)
      }).pipe(
        Effect.onError(() => Effect.sync(() => closing.delete(key))),
        Effect.forkDetach,
        Effect.asVoid,
      )
    }),
    { discard: true },
  )
})

// V2 folders whose close waits on their running sessions, so a second change does not wait twice, and whether one of
// the changes counts in every folder.
const closing = new Map<string, boolean>()

export * as GlobalLifecycle from "./global-lifecycle"
