import { afterEach, describe, expect } from "bun:test"
import { Server } from "../../src/server/server"
import { Effect, Fiber } from "effect"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { it, pollWithTimeout } from "../lib/effect"
import { AppRuntime, type AppServices } from "@/effect/app-runtime"
import { Permission } from "@/permission"
import { InstanceStore } from "@/project/instance-store"
import { SessionID } from "@/session/schema"

// Settings › Permissions lists the folder's Allow always answers and forgets one on request, so it asks again.

const inFolder = <A, E>(directory: string, effect: Effect.Effect<A, E, AppServices>) =>
  Effect.promise(() =>
    AppRuntime.runPromiseExit(InstanceStore.Service.use((store) => store.provide({ directory }, effect))),
  )

const requestIn =
  (directory: string) =>
  (route: string, init: RequestInit = {}) =>
    Effect.promise(async () => {
      const response = await Server.Default().app.request(route, {
        ...init,
        headers: { "content-type": "application/json", "x-vector-directory": directory },
      })
      return { status: response.status, body: await response.json() }
    })

const ask = (directory: string, sessionID: string) =>
  inFolder(
    directory,
    Permission.Service.use((permission) =>
      permission.ask({
        sessionID: SessionID.make(sessionID),
        permission: "bash",
        patterns: ["ls"],
        always: ["ls"],
        metadata: {},
        ruleset: [],
      }),
    ),
  )

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

describe("permission approvals HttpApi", () => {
  it.live(
    "lists an Allow always answer and forgets it, so the folder asks again",
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir({ git: true })),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const request = requestIn(tmp.path)
      expect(yield* request("/permission/approved")).toEqual({ status: 200, body: [] })

      const first = yield* ask(tmp.path, "ses_approved_first").pipe(Effect.forkScoped({ startImmediately: true }))
      const pending = yield* pollWithTimeout(
        request("/permission").pipe(Effect.map((listed) => (listed.body.length === 1 ? listed.body : undefined))),
        "the ask never reached the folder",
      )
      expect(
        yield* request(`/permission/${pending[0].id}/reply`, {
          method: "POST",
          body: JSON.stringify({ reply: "always" }),
        }),
      ).toMatchObject({ status: 200 })
      yield* Fiber.join(first)
      expect((yield* request("/permission/approved")).body).toEqual([
        { permission: "bash", pattern: "ls", action: "allow" },
      ])

      const forget = (body: unknown) =>
        request("/permission/approved/forget", { method: "POST", body: JSON.stringify(body) })
      expect(yield* forget({ permission: "bash", pattern: "ls" })).toEqual({ status: 200, body: true })
      expect(yield* forget({ permission: "bash", pattern: "ls" })).toEqual({ status: 200, body: false })
      expect((yield* request("/permission/approved")).body).toEqual([])

      // Forgotten, the same command asks again.
      const second = yield* ask(tmp.path, "ses_approved_second").pipe(Effect.forkScoped({ startImmediately: true }))
      const asked = yield* pollWithTimeout(
        request("/permission").pipe(Effect.map((listed) => (listed.body.length === 1 ? listed.body : undefined))),
        "the forgotten answer did not ask again",
      )
      yield* request(`/permission/${asked[0].id}/reply`, {
        method: "POST",
        body: JSON.stringify({ reply: "reject" }),
      })
      yield* Fiber.await(second)
    }),
  )

  it.live(
    "lists every waiting request when a tool left a metadata field undefined",
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir({ git: true })),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      const request = requestIn(tmp.path)
      // As webfetch asks when the agent names no time limit.
      const fetched = yield* inFolder(
        tmp.path,
        Permission.Service.use((permission) =>
          permission.ask({
            sessionID: SessionID.make("ses_undefined_metadata"),
            permission: "webfetch",
            patterns: ["https://example.invalid/"],
            always: [],
            metadata: { url: "https://example.invalid/", timeout: undefined },
            ruleset: [],
          }),
        ),
      ).pipe(Effect.forkScoped({ startImmediately: true }))
      const listed = yield* pollWithTimeout(
        request("/permission").pipe(
          Effect.map((answer) => (answer.status !== 200 || answer.body.length === 1 ? answer : undefined)),
        ),
        "the ask never reached the folder",
      )
      expect(listed).toMatchObject({ status: 200, body: [{ metadata: { url: "https://example.invalid/" } }] })
      yield* request(`/permission/${listed.body[0].id}/reply`, {
        method: "POST",
        body: JSON.stringify({ reply: "reject" }),
      })
      yield* Fiber.await(fetched)
    }),
  )
})
