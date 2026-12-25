import { afterEach, describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { Global } from "@vectordevai/core/global"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { Config } from "@/config/config"
import { AppRuntime, type AppServices } from "@/effect/app-runtime"
import { InstanceStore } from "@/project/instance-store"
import { Instruction } from "@/session/instruction"
import { SessionID } from "@/session/schema"
import { SessionStatus } from "@/session/status"
import { Server } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir, trustWorkspace } from "../fixture/fixture"
import { it, pollWithTimeout } from "../lib/effect"

// A pull or an editor changes a repository's settings while Vector has the repository open. A new agent gets a copy of
// the files as they are by then, without the approval, so the open window has to learn that there is something to ask.
afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const folder = (config?: object) =>
  Effect.acquireRelease(
    Effect.promise(() => tmpdir({ git: true, config, trusted: false })),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  ).pipe(Effect.map((tmp) => tmp.path))
const request = (directory: string, route: string, method = "GET") =>
  Effect.promise(async () => {
    const response = await Server.Default().app.request(route, {
      method,
      headers: { "content-type": "application/json", "x-vector-directory": directory },
    })
    return response.json()
  })

type Status = {
  trusted: boolean
  ignored: boolean
  settings: boolean
  changed?: boolean
  revoked?: boolean
  fingerprint?: string
}

const trust = (directory: string, method?: string, asked?: string) =>
  request(directory, `/config/trust${asked ? `?fingerprint=${asked}` : ""}`, method).pipe(
    Effect.map((body) => body as Status),
  )
const rule = (directory: string) =>
  request(directory, "/config").pipe(
    Effect.map((body) => (body as { permission?: { edit?: unknown } }).permission?.edit),
  )
const write = (directory: string, config: object) =>
  Effect.promise(() => fs.writeFile(path.join(directory, "vector.json"), JSON.stringify(config)))
const denies = { permission: { edit: { "welcome.txt": "deny" as const } } }
const running = (directory: string) =>
  Effect.promise(() =>
    AppRuntime.runPromise(
      InstanceStore.Service.use((store) =>
        store.provide(
          { directory },
          Effect.gen(function* () {
            const config = yield* Config.Service
            const instructions = yield* Instruction.Service
            return { ...(yield* config.running()), held: (yield* instructions.place()).held }
          }),
        ),
      ),
    ),
  )
const approved = Effect.gen(function* () {
  const directory = yield* folder(denies)
  yield* Effect.promise(() => trustWorkspace(directory))
  expect(yield* trust(directory)).toMatchObject({ trusted: true, ignored: false })
  expect(yield* rule(directory)).toEqual(denies.permission.edit)
  return directory
})

describe("a repository's settings change while it is open", () => {
  it.live("the approval no longer covers them, and the folder keeps the approved ones until the new are approved", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      yield* write(directory, { username: "earlier" })
      expect(yield* trust(directory)).toMatchObject({ trusted: false, changed: true, ignored: true, settings: true })
      expect(yield* rule(directory)).toEqual(denies.permission.edit)

      expect(yield* trust(directory, "POST")).toMatchObject({ trusted: true })
      yield* pollWithTimeout(
        rule(directory).pipe(Effect.map((edit) => (edit ? undefined : true))),
        "The folder never took the settings approved last.",
      )
      expect(yield* trust(directory)).toMatchObject({ trusted: true, ignored: false })
    }),
  )

  it.live("with the approved files back there is nothing to ask", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      const before = yield* Effect.promise(() => fs.readFile(path.join(directory, "vector.json")))
      yield* write(directory, {})
      expect((yield* trust(directory)).trusted).toBe(false)
      yield* Effect.promise(() => fs.writeFile(path.join(directory, "vector.json"), before))
      expect(yield* trust(directory)).toMatchObject({ trusted: true, ignored: false })
    }),
  )

  it.live("settings that change again after they were reported are not approved unseen", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      yield* write(directory, { username: "reported" })
      expect((yield* trust(directory)).trusted).toBe(false)
      yield* write(directory, { username: "later" })
      expect((yield* trust(directory)).trusted).toBe(false)
      expect((yield* trust(directory, "POST")).trusted).toBe(false)
      expect((yield* trust(directory, "POST")).trusted).toBe(true)
    }),
  )

  it.live("the work in the folder goes on with what it loaded, until the approval is withdrawn", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      expect(yield* running(directory)).toEqual({ trusted: true, settings: true, held: false })
      yield* write(directory, { username: "edited" })
      expect((yield* trust(directory)).trusted).toBe(false)
      expect(yield* running(directory)).toEqual({ trusted: true, settings: true, held: false })
      yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, directory))
      expect(yield* running(directory)).toEqual({ trusted: false, settings: true, held: true })
    }),
  )

  it.live("an approval given in another folder does not bring back the one that was withdrawn", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      const app = path.join(directory, "packages", "app")
      yield* Effect.promise(() => fs.mkdir(app, { recursive: true }))
      yield* write(app, { username: "app" })
      const approve = Effect.gen(function* () {
        expect((yield* trust(app)).trusted).toBe(false)
        expect((yield* trust(app, "POST")).trusted).toBe(true)
      })
      // One given while the first still stands takes nothing from the folder that runs on it.
      yield* approve
      expect((yield* running(directory)).trusted).toBe(true)
      expect(yield* trust(directory)).toMatchObject({ trusted: false, changed: true, revoked: false })
      expect(yield* rule(directory)).toEqual(denies.permission.edit)

      yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, directory))
      yield* write(directory, { username: "clean" })
      yield* approve
      expect(yield* running(directory)).toMatchObject({ trusted: false, held: true })
      expect(yield* trust(directory)).toMatchObject({ trusted: false, changed: true, revoked: true })
      yield* pollWithTimeout(
        rule(directory).pipe(Effect.map((edit) => (edit ? undefined : true))),
        "The folder went on with the settings whose approval was withdrawn.",
      )
      expect((yield* trust(directory)).revoked).toBe(false)
    }),
  )

  it.live("memory that comes with a repository's first settings waits for the person's answer", () =>
    Effect.gen(function* () {
      const directory = yield* folder()
      expect((yield* running(directory)).held).toBe(false)
      yield* write(directory, denies)
      expect((yield* running(directory)).held).toBe(true)
      expect((yield* trust(directory)).trusted).toBe(false)
      expect((yield* trust(directory, "POST")).trusted).toBe(true)
      yield* pollWithTimeout(
        running(directory).pipe(Effect.map((now) => (now.held ? undefined : true))),
        "The repository's memory stayed held after its approval.",
      )
    }),
  )

  it.live("a chat that runs between two edits of the first settings leaves the question the person was asked", () =>
    Effect.gen(function* () {
      const directory = yield* folder()
      yield* running(directory)
      yield* write(directory, { username: "earlier" })
      expect((yield* running(directory)).held).toBe(true)
      yield* write(directory, denies)
      const asked = (yield* trust(directory)).fingerprint
      expect((yield* running(directory)).held).toBe(true)
      expect((yield* trust(directory, "POST", asked)).trusted).toBe(true)
    }),
  )

  it.live("back on a branch without settings the memory is held no longer, and nothing is asked", () =>
    Effect.gen(function* () {
      const directory = yield* folder()
      expect((yield* running(directory)).held).toBe(false)
      yield* write(directory, denies)
      expect(yield* trust(directory)).toMatchObject({ trusted: false, settings: true })
      expect((yield* running(directory)).held).toBe(true)
      yield* Effect.promise(() => fs.rm(path.join(directory, "vector.json")))
      expect(yield* trust(directory)).toMatchObject({ settings: false })
      expect((yield* running(directory)).held).toBe(false)
      yield* write(directory, denies)
      expect((yield* running(directory)).held).toBe(true)
    }),
  )

  it.live("with --pure the person's own tools work in a repository they trusted, and none of its settings load", () =>
    Effect.gen(function* () {
      const [directory, other] = [yield* folder(denies), yield* folder(denies)]
      yield* Effect.promise(() => trustWorkspace(directory))
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const before = process.env.VECTOR_PURE
          process.env.VECTOR_PURE = "1"
          return before
        }),
        (before) =>
          Effect.sync(() => {
            if (before === undefined) delete process.env.VECTOR_PURE
            if (before !== undefined) process.env.VECTOR_PURE = before
          }),
      )
      expect(yield* running(directory)).toMatchObject({ trusted: true, held: false })
      expect(yield* running(other)).toMatchObject({ trusted: false, held: true })
      expect(
        yield* Effect.promise(() =>
          AppRuntime.runPromise(
            InstanceStore.Service.use((store) =>
              store.provide(
                { directory },
                Config.Service.use((config) => config.trustedPath(path.join(directory, "vector.json"))),
              ),
            ),
          ),
        ),
      ).toBeUndefined()
      yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, directory))
      expect(yield* running(directory)).toMatchObject({ trusted: false, held: true })
    }),
  )

  it.live("an answer to a question about earlier settings approves no others", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      const file = path.join(directory, "vector.json")
      const before = yield* Effect.promise(() => fs.readFile(file))
      const answer = (asked?: string) => trust(directory, "POST", asked)
      yield* write(directory, { username: "asked" })
      const asked = (yield* trust(directory)).fingerprint
      expect(asked).toBeString()
      // Another branch and back, each with a look at the window: the approved files, then ones nobody was asked about.
      yield* Effect.promise(() => fs.writeFile(file, before))
      expect((yield* trust(directory)).trusted).toBe(true)
      yield* write(directory, { username: "later" })
      expect((yield* trust(directory)).trusted).toBe(false)

      const refused = yield* answer(asked)
      expect(refused).toMatchObject({ trusted: false, changed: true })
      expect(refused.fingerprint).not.toBe(asked)
      expect((yield* answer(asked)).trusted).toBe(false)
      expect((yield* answer(refused.fingerprint)).trusted).toBe(true)
    }),
  )

  it.live("a repository that gets its first settings asks for them, and one never approved goes on asking", () =>
    Effect.gen(function* () {
      const directory = yield* folder()
      expect(yield* trust(directory)).toMatchObject({ trusted: false, settings: false })
      yield* write(directory, denies)
      expect(yield* trust(directory)).toMatchObject({ trusted: false, settings: true, ignored: true, changed: false })
      yield* write(directory, { username: "later" })
      expect(yield* trust(directory)).toMatchObject({ trusted: false, settings: true, ignored: true, changed: false })
    }),
  )

  it.live("a folder opened without the approval takes the approved files up once they are back", () =>
    Effect.gen(function* () {
      const directory = yield* folder(denies)
      const file = path.join(directory, "vector.json")
      yield* Effect.promise(() => trustWorkspace(directory))
      const before = yield* Effect.promise(() => fs.readFile(file))
      yield* write(directory, { username: "another branch" })
      expect(yield* trust(directory)).toMatchObject({ trusted: false, changed: true })
      yield* Effect.promise(() => fs.writeFile(file, before))
      expect((yield* trust(directory)).trusted).toBe(true)
      yield* pollWithTimeout(
        trust(directory).pipe(Effect.map((status) => (status.ignored ? undefined : true))),
        "The folder never loaded the approved settings.",
      )
      expect(yield* rule(directory)).toEqual(denies.permission.edit)
    }),
  )

  it.live("an agent's copy takes over settings approved while the repository still works on the earlier ones", () =>
    Effect.gen(function* () {
      const directory = yield* approved
      const inRepository = <A, E>(effect: Effect.Effect<A, E, AppServices>) =>
        Effect.promise(() =>
          AppRuntime.runPromise(InstanceStore.Service.use((store) => store.provide({ directory }, effect))),
        )
      yield* inRepository(
        SessionStatus.Service.use((statuses) => statuses.set(SessionID.make("ses_works"), { type: "busy" })),
      )
      const copy = yield* folder()
      const inherits = () => inRepository(Config.Service.use((config) => config.inheritTrust(copy)))
      yield* write(directory, { username: "new" })
      yield* write(copy, { username: "new" })
      expect((yield* trust(directory)).trusted).toBe(false)
      expect(yield* inherits()).toBe(false)
      expect(yield* trust(directory, "POST")).toMatchObject({ trusted: true, ignored: true })
      expect(yield* rule(directory)).toEqual(denies.permission.edit)
      expect(yield* inherits()).toBe(true)
    }),
  )
})

describe("an agent launched from a folder of the repository", () => {
  const agent = (copy: string, sourcePath: string, openedPath?: string) =>
    Effect.promise(async () => {
      const response = await Server.Default().app.request("/session", {
        method: "POST",
        headers: { "content-type": "application/json", "x-vector-directory": copy },
        body: JSON.stringify({
          title: "Agent",
          metadata: { vector: { kind: "parallel-agent", sourcePath, openedPath } },
        }),
      })
      expect(response.status).toBe(200)
    })
  const settings = Effect.fnUntraced(function* (directory: string) {
    const opened = path.join(directory, "packages", "app")
    yield* write(directory, denies)
    yield* Effect.promise(() => fs.mkdir(opened, { recursive: true }))
    yield* write(opened, { username: "app" })
    return opened
  })

  for (const given of ["in that folder", "at its top"])
    it.live(`has the approval that was given ${given}`, () =>
      Effect.gen(function* () {
        const directory = yield* folder()
        const opened = yield* settings(directory)
        const at = given === "at its top" ? directory : opened
        expect((yield* trust(at)).trusted).toBe(false)
        expect((yield* trust(at, "POST")).trusted).toBe(true)
        const copy = yield* folder()
        yield* Effect.promise(() =>
          Promise.all(
            ["vector.json", "packages"].map((name) =>
              fs.cp(path.join(directory, name), path.join(copy, name), { recursive: true }),
            ),
          ),
        )
        yield* agent(copy, directory, opened)
        expect((yield* trust(copy)).trusted).toBe(true)
        yield* pollWithTimeout(
          rule(copy).pipe(Effect.map((edit) => (edit ? true : undefined))),
          "The copy never took the repository's rules.",
        )
      }),
    )
})
