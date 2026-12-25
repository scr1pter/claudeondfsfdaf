import { describe, expect } from "bun:test"
import { Effect, Layer, LayerMap, RcMap } from "effect"
import { TestClock } from "effect/testing"
import { Config } from "@vectordevai/core/config"
import { Location } from "@vectordevai/core/location"
import { LocationServiceMap } from "@vectordevai/core/location-service-map"
import { AbsolutePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { GlobalLifecycle } from "@/server/global-lifecycle"
import { it } from "../lib/effect"

const ref = Location.Ref.make({ directory: AbsolutePath.make("/tmp/vector-reload-locations") })

// One folder with a session running in it, and its settings' approval as the test sets it.
const fixture = Effect.gen(function* () {
  const state = { outdated: false, running: true }
  const map = yield* LayerMap.make(
    (_: Location.Ref) =>
      Layer.succeed(
        Config.Service,
        Config.Service.of({ outdated: () => Effect.sync(() => state.outdated) } as unknown as Config.Interface),
      ),
    { idleTimeToLive: "60 minutes" },
  )
  yield* Effect.scoped(RcMap.get(map.rcMap, ref))
  const reload = (every = false) =>
    GlobalLifecycle.reloadOutdatedLocations(every).pipe(
      Effect.provideService(LocationServiceMap.Service, map as never),
      Effect.provideService(SessionV2.Service, {
        active: Effect.sync(() => (state.running ? new Set(["ses_running"]) : new Set())),
        get: () => Effect.succeed({ location: ref }),
      } as never),
    )
  return { state, reload, open: RcMap.has(map.rcMap, ref) }
})

describe("folders of the V2 runner after an approval changed", () => {
  it.effect("closes at once when nothing runs there, and stays when nothing changed", () =>
    Effect.gen(function* () {
      const { state, reload, open } = yield* fixture
      state.running = false
      yield* reload()
      expect(yield* open).toBe(true)
      state.outdated = true
      yield* reload()
      expect(yield* open).toBe(false)
    }),
  )

  it.effect("a session that runs there keeps it, unless the approval is back when it ends", () =>
    Effect.gen(function* () {
      const { state, reload, open } = yield* fixture
      state.outdated = true
      yield* reload()
      yield* TestClock.adjust("5 seconds")
      expect(yield* open).toBe(true)
      state.outdated = false
      state.running = false
      yield* TestClock.adjust("2 seconds")
      expect(yield* open).toBe(true)
      state.outdated = true
      state.running = true
      yield* reload()
      state.running = false
      yield* TestClock.adjust("2 seconds")
      expect(yield* open).toBe(false)
    }),
  )

  it.effect("an approval that counts in every folder also closes one that waits for another reason", () =>
    Effect.gen(function* () {
      const { state, reload, open } = yield* fixture
      state.outdated = true
      yield* reload()
      yield* reload(true)
      state.outdated = false
      state.running = false
      yield* TestClock.adjust("2 seconds")
      expect(yield* open).toBe(false)
    }),
  )
})
