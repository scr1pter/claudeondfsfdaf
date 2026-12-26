import { describe, expect } from "bun:test"
import { Effect, Exit, Layer, LayerMap, RcMap, Scope } from "effect"
import { TestClock } from "effect/testing"
import { Location } from "@vectordevai/core/location"
import { Pty } from "@vectordevai/core/pty"
import { PtyHold } from "@vectordevai/core/pty/hold"
import { PtyID } from "@vectordevai/core/pty/schema"
import { AbsolutePath } from "@vectordevai/core/schema"
import { it } from "../lib/effect"

// A location map like core's (location-services.ts): idle services end after their time to live. Its terminal service
// is a fake that records each watch, so a test can end the terminal.
const fixture = Effect.gen(function* () {
  const ends: ((event: { exitCode?: number }) => void)[] = []
  const state = { built: 0, ended: 0 }
  const map = yield* LayerMap.make(
    (_: Location.Ref) =>
      Layer.effect(
        Pty.Service,
        Effect.acquireRelease(
          Effect.sync(() => {
            const built = ++state.built
            return Pty.Service.of({
              failure: (_id: PtyID) =>
                Effect.succeed({ id: built, command: "bun test", exitCode: 1, output: "", truncated: false }),
              attach: (_id: PtyID, input: Pty.AttachInput) =>
                Effect.sync(() => {
                  ends.push(input.onEnd)
                  return { replay: "", cursor: 0, write: () => {}, activate: () => {}, detach: () => {} }
                }),
            } as unknown as Pty.Interface)
          }),
          () => Effect.sync(() => void state.ended++),
        ),
      ),
    { idleTimeToLive: "60 minutes" },
  )
  const ref = Location.Ref.make({ directory: AbsolutePath.make("/tmp/vector-pty-hold") })
  return { map, ref, ends, state }
})

describe("PtyHold", () => {
  it.effect("a running terminal keeps its location's services past their idle time, until it ends", () =>
    Effect.gen(function* () {
      const { map, ref, ends, state } = yield* fixture
      const held = yield* PtyHold.whileRunning(map as never, ref, PtyID.make("pty_held")).pipe(
        Effect.provide(map.get(ref)),
      )
      expect(held).toBe(true)
      yield* TestClock.adjust("3 hours")
      expect(yield* RcMap.has(map.rcMap, ref)).toBe(true)
      expect(state).toEqual({ built: 1, ended: 0 })
      // The program exits: the hold is let go, and the services end after their idle time, as before.
      ends[0]({ exitCode: 0 })
      ends[0]({ exitCode: 0 })
      yield* Effect.yieldNow
      yield* TestClock.adjust("61 minutes")
      expect(yield* RcMap.has(map.rcMap, ref)).toBe(false)
      expect(state).toEqual({ built: 1, ended: 1 })
    }),
  )

  it.effect("a location with no running terminal ends after its idle time", () =>
    Effect.gen(function* () {
      const { map, ref, state } = yield* fixture
      yield* Pty.Service.pipe(Effect.provide(map.get(ref)))
      yield* TestClock.adjust("61 minutes")
      expect(yield* RcMap.has(map.rcMap, ref)).toBe(false)
      expect(state.ended).toBe(1)
    }),
  )

  it.effect("letting go of a terminal from before a reload leaves the folder's new services up", () =>
    Effect.gen(function* () {
      const { map, ref, ends, state } = yield* fixture
      const hold = (id: string) =>
        PtyHold.whileRunning(map as never, ref, PtyID.make(id)).pipe(Effect.provide(map.get(ref)))
      yield* hold("pty_before")
      PtyHold.carry(ref)
      yield* RcMap.invalidate(map.rcMap, ref)
      yield* hold("pty_after")
      expect(state).toEqual({ built: 2, ended: 0 })
      // The earlier one ends: after a reload it is kept an hour, then its own services end and no others.
      ends[0]({ exitCode: 0 })
      yield* Effect.yieldNow
      yield* TestClock.adjust("3 hours")
      expect(yield* RcMap.has(map.rcMap, ref)).toBe(true)
      expect(state).toEqual({ built: 2, ended: 1 })
      ends[1]({ exitCode: 0 })
      yield* Effect.yieldNow
      yield* TestClock.adjust("61 minutes")
      expect(state).toEqual({ built: 2, ended: 2 })
    }),
  )

  it.effect("a terminal from before a reload ends when Vector quits", () =>
    Effect.gen(function* () {
      const app = yield* Scope.make()
      const { map, ref, state } = yield* fixture.pipe(Scope.provide(app))
      yield* PtyHold.whileRunning(map as never, ref, PtyID.make("pty_quit")).pipe(Effect.provide(map.get(ref)))
      PtyHold.carry(ref)
      yield* RcMap.invalidate(map.rcMap, ref)
      expect(state).toEqual({ built: 1, ended: 0 })
      yield* Scope.close(app, Exit.void)
      expect(state).toEqual({ built: 1, ended: 1 })
      expect(PtyHold.carried(map as never, ref)).toEqual([])
    }),
  )

  it.effect("the failed command of a terminal from before a reload is asked of the services that run it", () =>
    Effect.gen(function* () {
      const { map, ref } = yield* fixture
      const [before, after] = [PtyID.make("pty_failed_before"), PtyID.make("pty_failed_after")]
      yield* PtyHold.whileRunning(map as never, ref, before).pipe(Effect.provide(map.get(ref)))
      PtyHold.carry(ref)
      yield* RcMap.invalidate(map.rcMap, ref)
      yield* Effect.gen(function* () {
        const terminals = PtyHold.over(map as never, ref, yield* Pty.Service)
        expect((yield* terminals.failure(before)).id).toBe(1)
        expect((yield* terminals.failure(after)).id).toBe(2)
      }).pipe(Effect.provide(map.get(ref)))
    }),
  )
})
