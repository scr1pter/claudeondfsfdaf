import { Effect, Exit, MutableHashMap, Option, RcMap, Scope } from "effect"
import type { Location } from "../location"
import type { LocationServiceMap } from "../location-service-map"
import { Pty } from "../pty"
import type { PtyID } from "./schema"

export * as PtyHold from "./hold"

/** What a holder hears from a terminal while it runs: its output, and its end (exit or removal). */
export type Watch = {
  readonly onData?: (chunk: string) => void
  readonly onEnd?: (event: { exitCode?: number }) => void
}

// The held terminals. `carried` marks those of a folder that was reloaded: the folder's new services do not know them,
// so whoever lists or stops terminals asks here too.
const held = new Map<
  PtyID,
  {
    ref: Location.Ref
    locations: LocationServiceMap.Service["Service"]
    pty: Pty.Interface
    carried: boolean
    release: () => void
  }
>()
const same = (a: Location.Ref, b: Location.Ref) => a.directory === b.directory && a.workspaceID === b.workspaceID

/** Call before a reload ends a folder's services (every folder's when none is named): its terminals stay reachable. */
export function carry(ref?: Location.Ref) {
  for (const entry of held.values()) if (!ref || same(entry.ref, ref)) entry.carried = true
}

/**
 * The folder's terminals that outlived a reload, each with the service that runs it. Only those made through this
 * service map: another surface's terminals are not this one's to list or stop.
 */
export function carried(locations: LocationServiceMap.Service["Service"], ref: Location.Ref) {
  return [...held].flatMap(([id, entry]) =>
    entry.carried && entry.locations.rcMap === locations.rcMap && same(entry.ref, ref)
      ? [{ id, pty: entry.pty, release: entry.release }]
      : [],
  )
}

// Each wrapper made by `over`, and the folder's own service inside it.
const wrapped = new WeakMap<Pty.Interface, Pty.Interface>()

/**
 * The folder's terminal service together with the terminals that outlived a reload: they are listed, and everything
 * asked about one goes to the service that runs it. Use it wherever terminals are found, read, typed into or stopped.
 */
export function over(locations: LocationServiceMap.Service["Service"], ref: Location.Ref, pty: Pty.Interface) {
  const kept = (id: PtyID) => carried(locations, ref).find((entry) => entry.id === id)
  const runs = (id: PtyID) => kept(id)?.pty ?? pty
  const service: Pty.Interface = {
    create: pty.create,
    list: Effect.fnUntraced(function* () {
      const kept = (yield* Effect.forEach(carried(locations, ref), (entry) =>
        entry.pty.get(entry.id).pipe(Effect.option),
      )).flatMap(Option.toArray)
      // While a reload still waits, the folder's service lists a carried terminal itself.
      return [...kept, ...(yield* pty.list()).filter((info) => !kept.some((other) => other.id === info.id))]
    }),
    get: (id) => Effect.suspend(() => runs(id).get(id)),
    update: (id, input) => Effect.suspend(() => runs(id).update(id, input)),
    remove: (id) =>
      Effect.suspend(() => {
        const entry = kept(id)
        // One that had already exited says nothing more, so it is let go here.
        return (entry?.pty ?? pty).remove(id).pipe(Effect.tap(() => Effect.sync(() => entry?.release())))
      }),
    write: (id, data) => Effect.suspend(() => runs(id).write(id, data)),
    typed: (id) => Effect.suspend(() => runs(id).typed(id)),
    attach: (id, input) => Effect.suspend(() => runs(id).attach(id, input)),
    read: (id, input) => Effect.suspend(() => runs(id).read(id, input)),
    failure: (id) => Effect.suspend(() => runs(id).failure(id)),
    reveal: (id, input) => Effect.suspend(() => runs(id).reveal(id, input)),
  }
  wrapped.set(service, pty)
  return service
}

/**
 * Keeps a terminal's location services alive while the terminal runs. Terminals live in their location's services,
 * which core ends an hour after their last use (location-services.ts): a dev server the user is testing in the
 * browser, in a project nothing else touched for an hour, would be killed with them, with no word. Each running
 * terminal holds a reference of its own, released when its program exits or the terminal is removed. Call it with the
 * terminal's own Pty service in context, right after creating it. Returns whether the terminal still ran: one already
 * gone holds nothing, and its watch hears nothing.
 */
export const whileRunning = Effect.fn("PtyHold.whileRunning")(function* (
  locations: LocationServiceMap.Service["Service"],
  ref: Location.Ref,
  id: PtyID,
  watch: Watch = {},
) {
  const current = yield* Pty.Service
  // A terminal is held by the service that runs it, never by a wrapper that would look itself up.
  const pty = wrapped.get(current) ?? current
  // The release runs from the terminal's end callback, with the services (and clock) of the caller.
  const run = Effect.runForkWith(yield* Effect.context<never>())
  const scope = yield* Scope.make()
  yield* RcMap.get(locations.rcMap, ref).pipe(
    Scope.provide(scope),
    Effect.catchCause((cause) =>
      Effect.logWarning("a terminal's location could not be held; it ends with the location", { id, cause }),
    ),
  )
  const entry = find(locations, ref)
  let released = false
  const release = () => {
    if (released) return
    released = true
    held.delete(id)
    const now = find(locations, ref)
    if (!entry || !now || now === entry) return void run(Scope.close(scope, Exit.void))
    // The folder was reloaded and has been used since. Closing our scope would let go by folder, which drops the new
    // services from the map (effect 4.0.0-beta.83, RcMap), so the earlier ones are ended here and ours is left alone.
    if (--entry.refCount <= 0) run(Scope.close(entry.scope, Exit.void))
  }
  const attached = yield* pty
    .attach(id, {
      onData: (chunk) => watch.onData?.(chunk),
      onEnd: (event) => {
        // After a reload only this reference keeps an exited terminal's last output and exit code readable, so it is
        // kept as long as an unused location would be, or until the terminal is removed.
        if (event.exitCode !== undefined && held.get(id)?.carried)
          run(Effect.sleep("1 hour").pipe(Effect.andThen(Effect.sync(release))))
        else release()
        watch.onEnd?.(event)
      },
    })
    .pipe(Effect.option)
  if (Option.isNone(attached)) {
    release()
    return false
  }
  if (!released) held.set(id, { ref, locations, pty, carried: false, release })
  attached.value.activate()
  return true
})

/** The map's own record of a folder's services, or none once the folder has been dropped from it. */
function find(locations: LocationServiceMap.Service["Service"], ref: Location.Ref) {
  const state = locations.rcMap.state
  return state._tag === "Open" ? Option.getOrUndefined(MutableHashMap.get(state.map, ref)) : undefined
}
