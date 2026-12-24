import { afterEach, describe, expect } from "bun:test"
import { Server } from "../../src/server/server"
import { Effect, Exit, Fiber } from "effect"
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

const ask = (directory: string, sessionID: string, metadata: Record<string, unknown> = {}) =>
  inFolder(
    directory,
    Permission.Service.use((permission) =>
      permission.ask({
        sessionID: SessionID.make(sessionID),
        permission: "bash",
        patterns: ["ls"],
        always: ["ls"],
        metadata,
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
    "lists every waiting question, also one whose tool left a detail undefined",
    Effect.gen(function* () {
      const tmp = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir({ git: true })),
        (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
      )
      yield* ask(tmp.path, "ses_waiting", { url: "https://vectordev.ai", timeout: undefined }).pipe(
        Effect.forkScoped({ startImmediately: true }),
      )
      const listed = yield* pollWithTimeout(
        requestIn(tmp.path)("/permission").pipe(
          Effect.map((listed) => (listed.status !== 200 || listed.body.length > 0 ? listed : undefined)),
        ),
        "the ask never reached the folder",
      )
      expect(listed).toMatchObject({ status: 200, body: [{ metadata: { url: "https://vectordev.ai" } }] })
    }),
  )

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
    "a site set to ask in Settings asks at once, also in a run that keeps its earlier rules and after Allow always",
    Effect.gen(function* () {
      const folders = yield* Effect.forEach([0, 1], () =>
        Effect.acquireRelease(
          Effect.promise(() => tmpdir({ git: true })),
          (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
        ),
      )
      const open = (directory: string, url: string) =>
        inFolder(
          directory,
          Permission.Service.use((permission) =>
            permission.ask({
              sessionID: SessionID.make("ses_site"),
              permission: "browser_external",
              patterns: [new URL(url).origin],
              always: [new URL(url).origin],
              metadata: {},
              // What a run that started before the choice still holds: new sites are allowed, and one is refused.
              ruleset: [
                { permission: "browser_external", pattern: "*", action: "allow" },
                { permission: "browser_external", pattern: "https://never.imported.test", action: "deny" },
              ],
            }),
          ),
        )
      const answered = (directory: string, url: string, reply: "always" | "once") =>
        Effect.gen(function* () {
          const asking = yield* open(directory, url).pipe(Effect.forkScoped({ startImmediately: true }))
          const [asked] = yield* pollWithTimeout(
            requestIn(directory)("/permission").pipe(
              Effect.map((listed) => (listed.body.length === 1 ? listed.body : undefined)),
            ),
            `${url} did not ask`,
          )
          yield* requestIn(directory)(`/permission/${asked.id}/reply`, {
            method: "POST",
            body: JSON.stringify({ reply }),
          })
          return yield* Fiber.join(asking)
        })
      const save = (permission: Record<string, unknown>) =>
        requestIn(folders[0]!.path)("/global/config", { method: "PATCH", body: JSON.stringify({ permission }) })
      yield* Effect.addFinalizer(() => save({ browser_external: { "*": "ask" } }))

      const [first, second] = folders.map((folder) => folder.path) as [string, string]
      expect(Exit.isSuccess(yield* open(first, "https://imported.test/"))).toBe(true)

      const site = { "https://imported.test": "ask", "https://*.imported.test": "ask" }
      expect(yield* save({ browser_external: { "*": "allow", ...site } })).toMatchObject({
        status: 200,
        body: { permission: { browser_external: { "*": "allow", ...site } } },
      })
      expect(yield* answered(first, "https://imported.test/", "always")).toEqual(Exit.succeed("always"))
      expect(yield* answered(second, "https://mail.imported.test/", "always")).toEqual(Exit.succeed("always"))
      expect(yield* open(first, "https://imported.test/")).toEqual(Exit.succeed(undefined))
      expect(yield* open(first, "https://other.test/")).toEqual(Exit.succeed(undefined))
      expect(Exit.isFailure(yield* open(first, "https://never.imported.test/"))).toBe(true)

      // Imported again: what was answered before no longer counts, in any folder.
      yield* save({ browser_external: site })
      expect(yield* answered(first, "https://imported.test/", "once")).toEqual(Exit.succeed("once"))
      expect(yield* answered(second, "https://mail.imported.test/", "once")).toEqual(Exit.succeed("once"))

      // Allowed in Settings, the run's own rules decide again.
      yield* save({ browser_external: { "https://imported.test": "allow" } })
      expect(yield* open(first, "https://imported.test/")).toEqual(Exit.succeed(undefined))

      // An import's rules taken back leave the run's own rules to decide, and one that was changed since stays.
      const forget = (rules: Record<string, string>) =>
        requestIn(folders[0]!.path)("/global/config/forget", {
          method: "POST",
          body: JSON.stringify({ permission: { browser_external: rules } }),
        })
      expect(yield* forget({ "https://imported.test": "ask", "https://*.imported.test": "ask" })).toMatchObject({
        status: 200,
        body: true,
      })
      expect(yield* open(second, "https://news.imported.test/")).toEqual(Exit.succeed(undefined))
      const kept = yield* requestIn(folders[0]!.path)("/global/config")
      expect(kept.body.permission.browser_external).toEqual({ "*": "allow", "https://imported.test": "allow" })
      expect(yield* forget({ "https://imported.test": "ask" })).toMatchObject({ status: 200, body: false })

      // The file's order decides, not the change's: a refusal further down goes on holding.
      yield* save({ browser_external: { "*https://imported.test": "deny" } })
      yield* save({ browser_external: { "https://imported.test": "allow" } })
      expect(Exit.isFailure(yield* open(first, "https://imported.test/"))).toBe(true)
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
