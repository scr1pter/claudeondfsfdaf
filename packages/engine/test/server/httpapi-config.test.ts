import { afterEach, describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Server } from "../../src/server/server"
import { Effect, Fiber } from "effect"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, resetPromptTrust, tmpdir, trustWorkspace } from "../fixture/fixture"
import { it, pollWithTimeout } from "../lib/effect"
import { testProviderConfig } from "../lib/test-provider"
import { Global } from "@vectordevai/core/global"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { GlobalBus, type GlobalEvent } from "@/bus/global"
import { AppRuntime, type AppServices } from "@/effect/app-runtime"
import { registerDisposer } from "@/effect/instance-registry"
import { Permission } from "@/permission"
import { InstanceStore } from "@/project/instance-store"
import { SessionID } from "@/session/schema"
import { SessionStatus } from "@/session/status"
import { waitGlobalBusEvent } from "./global-bus"

function app() {
  return Server.Default().app
}

function waitDisposed(directory: string) {
  return waitGlobalBusEvent({
    message: "timed out waiting for instance disposal",
    predicate: (event) => event.payload.type === "server.instance.disposed" && event.directory === directory,
  })
}

/** Runs in the server's own instance of `directory`, the one its routes use. */
const inFolder = <A, E>(directory: string, effect: Effect.Effect<A, E, AppServices>) =>
  Effect.promise(() =>
    AppRuntime.runPromiseExit(InstanceStore.Service.use((store) => store.provide({ directory }, effect))),
  )

const tmpdirEffect = (options: Parameters<typeof tmpdir>[0]) =>
  Effect.acquireRelease(
    Effect.promise(() => tmpdir(options)),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  )

const requestIn =
  (directory: string) =>
  (route: string, init: RequestInit = {}) =>
    Effect.promise(async () => {
      const response = await app().request(route, {
        ...init,
        headers: { "content-type": "application/json", "x-vector-directory": directory },
      })
      return { status: response.status, body: await response.json() }
    })

/** A busy session in the folder with an ask waiting for an answer, as a running turn has; `idle` ends its work. */
const busyWithAsk = Effect.fnUntraced(function* (directory: string, request: ReturnType<typeof requestIn>) {
  const session = SessionID.make("ses_trust_while_busy")
  yield* inFolder(
    directory,
    SessionStatus.Service.use((statuses) => statuses.set(session, { type: "busy" })),
  )
  const asked = yield* inFolder(
    directory,
    Permission.Service.use((permission) =>
      permission.ask({
        sessionID: session,
        permission: "bash",
        patterns: ["ls"],
        always: ["ls"],
        metadata: {},
        ruleset: [],
      }),
    ),
  ).pipe(Effect.forkScoped({ startImmediately: true }))
  yield* pollWithTimeout(
    request("/permission").pipe(Effect.map((listed) => (listed.body.length === 1 ? true : undefined))),
    "the ask never reached the folder",
  )
  return {
    asked,
    idle: inFolder(
      directory,
      SessionStatus.Service.use((statuses) => statuses.set(session, { type: "idle" })),
    ),
  }
})

const edit = (directory: string, model = "test/edited-model") =>
  Effect.promise(() =>
    Bun.write(
      path.join(directory, "vector.json"),
      JSON.stringify({ $schema: "https://vectordev.ai/config.json", model, formatter: false }),
    ),
  )

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

/** Two open folders, the first of which takes until `release` to close, with the user's `username` setting saved. */
const openFolders = Effect.fnUntraced(function* () {
  // Another file of this run may have left settings, or a record of approved ones, that a save here would differ from.
  yield* Effect.promise(() =>
    Promise.all(
      ["vector.jsonc", "vector.json", "config.json"].map((name) =>
        fs.rm(path.join(Global.Path.config, name), { force: true }),
      ),
    ),
  )
  resetPromptTrust()
  const slow = yield* tmpdirEffect({ config: { formatter: false } })
  // A prompt needs a model, and a machine without a provider of its own has none. The prompts here ask for no answer.
  const tmp = yield* tmpdirEffect({ trusted: true, config: testProviderConfig("http://127.0.0.1:9/v1") })
  const request = requestIn(tmp.path)
  const save = (username: string) =>
    request("/global/config", { method: "PATCH", body: JSON.stringify({ username }) }).pipe(
      Effect.tap((saved) => Effect.sync(() => expect(saved.status).toBe(200))),
    )
  yield* save("before")
  yield* Effect.addFinalizer(() => save("restored").pipe(Effect.ignore))
  expect((yield* requestIn(slow.path)("/config")).body.username).toBe("before")
  expect((yield* request("/config")).body.username).toBe("before")
  const gate = Promise.withResolvers<void>()
  const unregister = registerDisposer((directory) => (directory === slow.path ? gate.promise : Promise.resolve()))
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      gate.resolve()
      unregister()
    }),
  )
  const session: string = (yield* request("/session", { method: "POST", body: "{}" })).body.id
  return {
    request,
    save,
    directory: tmp.path,
    username: request("/config").pipe(Effect.map((config) => config.body.username)),
    prompt: request(`/session/${session}/message`, {
      method: "POST",
      body: JSON.stringify({ noReply: true, parts: [{ type: "text", text: "hello" }] }),
    }).pipe(Effect.tap((sent) => Effect.sync(() => expect(sent.status).toBe(200)))),
  }
})

describe("a global settings change", () => {
  // The save answers before every open folder has reloaded, and they reload one after another. A prompt sent right after
  // it ran on the settings its folder had loaded, for as long as the folders before it took.
  it.live(
    "is in effect for the next prompt, though a folder before it is slow to reload",
    Effect.gen(function* () {
      const open = yield* openFolders()
      yield* open.save("after")
      // The other folder still holds the reload up, so this one has not been reached.
      expect(yield* open.username).toBe("before")
      yield* open.prompt
      expect(yield* open.username).toBe("after")
    }),
  )

  it.live(
    "leaves the folder's running work alone when another prompt is sent there",
    Effect.gen(function* () {
      const open = yield* openFolders()
      const work = yield* busyWithAsk(open.directory, open.request)
      yield* open.save("after")
      yield* open.prompt
      expect((yield* open.request("/permission")).body).toHaveLength(1)
      expect(yield* open.username).toBe("before")
      yield* work.idle
      yield* open.prompt
      expect(yield* open.username).toBe("after")
      yield* Fiber.join(work.asked)
    }),
  )
})

describe("config HttpApi", () => {
  it.live(
    "reports ignored project config and loads it once the project is trusted",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { model: "test/project-model", formatter: false }, trusted: false })
      const request = (route: string, init: RequestInit = {}) =>
        Effect.promise(async () => {
          const response = await app().request(route, {
            ...init,
            headers: { "content-type": "application/json", "x-vector-directory": tmp.path },
          })
          return { status: response.status, body: await response.json() }
        })
      const notice = yield* waitGlobalBusEvent({
        message: "timed out waiting for the ignored-config notice",
        predicate: (event) => event.payload.type === "tui.toast.show",
      }).pipe(Effect.forkScoped({ startImmediately: true }))

      // The project's settings are not loaded, and clients can see why.
      expect((yield* request("/config")).body.model).not.toBe("test/project-model")
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true, settings: true })
      const ignored = (yield* Fiber.join(notice)).payload.properties
      expect(ignored).toMatchObject({ title: "Repository settings ignored" })
      expect(`${ignored.title} ${ignored.message}`).not.toMatch(/project/i)

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const approved = yield* request("/config/trust", { method: "POST" })
      expect(approved).toMatchObject({ status: 200, body: { trusted: true, ignored: false } })
      yield* Fiber.join(disposed)
      expect((yield* request("/config")).body.model).toBe("test/project-model")
    }),
  )

  // Approving reloads the folder so the trusted settings apply. Reloading under a running session stopped its turn and
  // failed its pending ask as if the user had rejected it. While the reload waits, the status said nothing was ignored.
  it.live(
    "approving trust while a session works keeps its pending ask and reloads once the session is idle",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { model: "test/project-model", formatter: false }, trusted: false })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      const work = yield* busyWithAsk(tmp.path, request)

      const approved = yield* request("/config/trust", { method: "POST" })
      // Trusted, but the settings the folder loaded stay ignored until it reloads.
      expect(approved).toMatchObject({ status: 200, body: { trusted: true, ignored: true } })
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: true })
      // The same instance still holds the session's ask: nothing was torn down under it.
      expect((yield* request("/permission")).body).toHaveLength(1)

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* work.idle
      yield* Fiber.join(disposed)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      expect((yield* request("/config")).body.model).toBe("test/project-model")
      yield* Fiber.join(work.asked)
    }),
  )

  // Approval covers what the folder reported. When vector.json changed since, the reply said trusted while the reload
  // read the new file, found it unapproved and ignored it again.
  it.live(
    "does not report trust for settings that changed after the folder loaded them",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { model: "test/project-model", formatter: false }, trusted: false })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      yield* edit(tmp.path)

      const refused = yield* request("/config/trust", { method: "POST" })
      expect(refused).toMatchObject({ status: 200, body: { trusted: false, ignored: true } })
      // Nothing was approved, so the folder keeps ignoring its settings, edited or not.
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      expect((yield* request("/config")).body.model).not.toBe("test/edited-model")

      // The refusal reported the edited settings, so the next approval covers them.
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const approved = yield* request("/config/trust", { method: "POST" })
      expect(approved).toMatchObject({ status: 200, body: { trusted: true, ignored: false } })
      yield* Fiber.join(disposed)
      expect((yield* request("/config")).body.model).toBe("test/edited-model")
    }),
  )

  // The folder loaded settings nobody approved, then the disk went back to settings approved earlier, as when switching
  // back to a trusted branch. The approval was refused for the change, but its reply said trusted and nothing reloaded
  // the folder, so the approved settings stayed ignored while every client stopped offering the approval.
  it.live(
    "reloads the folder when the settings on disk changed back to approved ones",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { model: "test/project-model", formatter: false }, trusted: true })
      const request = requestIn(tmp.path)
      const file = Bun.file(path.join(tmp.path, "vector.json"))
      const approved = yield* Effect.promise(() => file.bytes())
      yield* edit(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      expect((yield* request("/config")).body.model).not.toBe("test/edited-model")
      yield* Effect.promise(() => Bun.write(file, approved))

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const reply = yield* request("/config/trust", { method: "POST" })
      expect(reply).toMatchObject({ status: 200, body: { trusted: true, ignored: false } })
      yield* Fiber.join(disposed)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      expect((yield* request("/config")).body.model).toBe("test/project-model")
    }),
  )

  // A session in a subfolder shares its repository's approval but loads its own instance. Approving from the repository
  // reloaded only the repository's, so the subfolder said trusted but ignored with no reload coming and no client
  // offering the approval that would have reloaded it.
  it.live(
    "approving trust reloads the other loaded folders of the same repository",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({
        git: true,
        config: { model: "test/project-model", formatter: false },
        trusted: false,
        init: (dir) => fs.mkdir(path.join(dir, "sub")),
      })
      const request = requestIn(tmp.path)
      const sub = requestIn(path.join(tmp.path, "sub"))
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      // Trust names a workspace by its folded path on Windows (workspace-trust.ts, canonicalize).
      const workspace = process.platform === "win32" ? tmp.path.toLowerCase() : tmp.path
      expect((yield* sub("/config/trust")).body).toMatchObject({ workspace, trusted: false, ignored: true })
      expect((yield* sub("/config")).body.model).not.toBe("test/project-model")

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const subDisposed = yield* waitDisposed(path.join(tmp.path, "sub")).pipe(
        Effect.forkScoped({ startImmediately: true }),
      )
      expect(yield* request("/config/trust", { method: "POST" })).toMatchObject({
        status: 200,
        body: { trusted: true, ignored: false },
      })
      yield* Fiber.join(disposed)
      yield* Fiber.join(subDisposed)
      expect((yield* request("/config")).body.model).toBe("test/project-model")
      expect((yield* sub("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      expect((yield* sub("/config")).body.model).toBe("test/project-model")
    }),
  )

  // Trust could not be withdrawn: the repository's settings kept loading until its own files changed. A revoke reloads
  // every loaded folder of the repository without them, each once no work runs there, as an approval reloads them.
  it.live(
    "revoking trust ignores the repository's settings again in every loaded folder once its work ends",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({
        git: true,
        config: { model: "test/project-model", formatter: false },
        trusted: true,
        init: (dir) => fs.mkdir(path.join(dir, "sub")),
      })
      const request = requestIn(tmp.path)
      const sub = requestIn(path.join(tmp.path, "sub"))
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      // Trust names a workspace by its folded path on Windows (workspace-trust.ts, canonicalize).
      const workspace = process.platform === "win32" ? tmp.path.toLowerCase() : tmp.path
      expect((yield* sub("/config/trust")).body).toMatchObject({ workspace, trusted: true, ignored: false })
      expect((yield* request("/config")).body.model).toBe("test/project-model")
      expect((yield* sub("/config")).body.model).toBe("test/project-model")
      const work = yield* busyWithAsk(tmp.path, request)

      const subDisposed = yield* waitDisposed(path.join(tmp.path, "sub")).pipe(
        Effect.forkScoped({ startImmediately: true }),
      )
      const revoked = yield* request("/config/trust/revoke", { method: "POST" })
      // The session's work keeps the settings it started with, and the status says they are on their way out.
      expect(revoked).toMatchObject({ status: 200, body: { trusted: false, ignored: true, revoked: true } })
      expect((yield* request("/config")).body.model).toBe("test/project-model")
      expect((yield* request("/permission")).body).toHaveLength(1)

      // The idle subfolder reloads at once, without them.
      yield* Fiber.join(subDisposed)
      expect((yield* sub("/config")).body.model).not.toBe("test/project-model")
      expect((yield* sub("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      expect((yield* sub("/config/trust")).body.revoked).not.toBe(true)

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* work.idle
      yield* Fiber.join(disposed)
      expect((yield* request("/config")).body.model).not.toBe("test/project-model")
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      expect((yield* request("/config/trust")).body.revoked).not.toBe(true)
      yield* Fiber.join(work.asked)
    }),
  )

  // An isolated task's checkout gets a copy of the repository's approval. Stopping trusting the repository kept that
  // copy, so the checkout went on loading the repository's settings while Settings said they were ignored.
  it.live(
    "revoking trust also reloads a checkout that copied the repository's approval",
    Effect.gen(function* () {
      const config = { model: "test/project-model", formatter: false }
      const repository = yield* tmpdirEffect({ git: true, config, trusted: true })
      const copy = yield* tmpdirEffect({ git: true, config })
      const inputs = (directory: string) =>
        ["vector.json", "vector.jsonc", "tui.json", "tui.jsonc", ".vector"].map((file) => path.join(directory, file))
      expect(
        yield* Effect.promise(async () =>
          WorkspaceTrust.inherit(
            Global.Path.state,
            await WorkspaceTrust.snapshot(repository.path, inputs(repository.path)),
            await WorkspaceTrust.snapshot(copy.path, inputs(copy.path)),
          ),
        ),
      ).toBe(true)
      const request = requestIn(repository.path)
      const checkout = requestIn(copy.path)
      expect((yield* checkout("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      expect((yield* checkout("/config")).body.model).toBe("test/project-model")

      const disposed = yield* waitDisposed(copy.path).pipe(Effect.forkScoped({ startImmediately: true }))
      expect(yield* request("/config/trust/revoke", { method: "POST" })).toMatchObject({
        status: 200,
        body: { trusted: false },
      })
      yield* Fiber.join(disposed)
      expect((yield* checkout("/config")).body.model).not.toBe("test/project-model")
      expect((yield* checkout("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
    }),
  )

  // An older Vector stored a task checkout's copied approval without the repository it came from, so revoking that
  // repository left the checkout trusted. Its own record says where it came from.
  it.live(
    "revoking trust withdraws the approval an older Vector copied to a task checkout, and no other repository's",
    Effect.gen(function* () {
      const config = { model: "test/project-model", formatter: false }
      const repository = yield* tmpdirEffect({ git: true, config, trusted: true })
      const other = yield* tmpdirEffect({ git: true, config, trusted: true })
      const inputs = (directory: string) =>
        ["vector.json", "vector.jsonc", "tui.json", "tui.jsonc", ".vector"].map((file) => path.join(directory, file))
      const project = `prj_${path.basename(repository.path)}`
      const task = (id: string, parent: string) =>
        Effect.acquireRelease(
          Effect.promise(async () => {
            const directory = path.join(Global.Path.data, "task-worktree", project, id)
            const registry = path.join(Global.Path.data, "task-isolation", project, id)
            await fs.cp(parent, directory, { recursive: true })
            await fs.mkdir(registry, { recursive: true })
            await fs.writeFile(path.join(registry, "record.json"), JSON.stringify({ parentDirectory: parent }))
            await WorkspaceTrust.inherit(
              Global.Path.state,
              await WorkspaceTrust.snapshot(parent, inputs(parent)),
              await WorkspaceTrust.snapshot(directory, inputs(directory)),
            )
            return directory
          }),
          () =>
            Effect.promise(async () => {
              for (const folder of ["task-worktree", "task-isolation"])
                await fs.rm(path.join(Global.Path.data, folder, project), { recursive: true, force: true })
            }),
        )
      const own = yield* task("ses_own", repository.path)
      const nested = yield* task("ses_nested", own)
      const theirs = yield* task("ses_theirs", other.path)
      // As main's inherit stored them.
      yield* Effect.promise(async () => {
        const file = path.join(Global.Path.state, "workspace-trust.json")
        const store = JSON.parse(await fs.readFile(file, "utf8")) as { workspaces: Record<string, { from?: string }> }
        for (const entry of Object.values(store.workspaces)) delete entry.from
        await fs.writeFile(file, JSON.stringify(store))
      })
      const trusted = (directory: string) =>
        requestIn(directory)("/config/trust").pipe(Effect.map((response) => response.body.trusted))
      for (const directory of [own, nested, theirs]) expect(yield* trusted(directory)).toBe(true)

      expect(yield* requestIn(repository.path)("/config/trust/revoke", { method: "POST" })).toMatchObject({
        status: 200,
        body: { trusted: false },
      })
      for (const directory of [own, nested]) expect(yield* trusted(directory)).toBe(false)
      for (const directory of [theirs, other.path]) expect(yield* trusted(directory)).toBe(true)
    }),
  )

  // `vector trust revoke` in a terminal tells no running server. A folder whose approval is gone reported revoked, and
  // Settings said it would stop using the settings once its work ended, but nothing reloaded it.
  it.live(
    "a folder whose approval was withdrawn elsewhere reloads without the settings once its status is read",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({
        git: true,
        config: { model: "test/project-model", formatter: false },
        trusted: true,
      })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      expect((yield* request("/config")).body.model).toBe("test/project-model")

      expect(yield* Effect.promise(() => WorkspaceTrust.forget(Global.Path.state, tmp.path))).toBe(true)
      expect((yield* request("/config")).body.model).toBe("test/project-model")
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true, revoked: true })
      yield* Fiber.join(disposed)

      expect((yield* request("/config")).body.model).not.toBe("test/project-model")
      const status = (yield* request("/config/trust")).body
      // Nothing of the settings changed, so the app must not ask about new ones.
      expect(status).toMatchObject({ trusted: false, ignored: true, changed: false })
      expect(status.revoked).not.toBe(true)
    }),
  )

  it.live(
    "settings changed after their approval are reported as changed, and never approved ones are not",
    Effect.gen(function* () {
      const config = { model: "test/project-model", formatter: false }
      const tmp = yield* tmpdirEffect({ git: true, config, trusted: true })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, changed: false })
      yield* edit(tmp.path)
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* request("/instance/dispose", { method: "POST" })
      yield* Fiber.join(disposed)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true, changed: true })

      const fresh = yield* tmpdirEffect({ git: true, config })
      expect((yield* requestIn(fresh.path)("/config/trust")).body).toMatchObject({ trusted: false, changed: false })
    }),
  )

  // Approving the repository's settings as they are now, from another folder of it or in a terminal, replaces the
  // approval this folder loaded with. Nobody withdrew anything, so the folder is not told it will stop using them.
  it.live(
    "a folder whose workspace approved newer settings meanwhile is not reported revoked",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({
        git: true,
        config: { model: "test/project-model", formatter: false },
        trusted: true,
      })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      yield* edit(tmp.path)
      yield* Effect.promise(() => trustWorkspace(tmp.path))

      // The files there are approved, so nobody is asked, and nothing was withdrawn: the folder takes them up.
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const status = (yield* request("/config/trust")).body
      expect(status).toMatchObject({ trusted: true, ignored: true })
      expect(status.revoked).not.toBe(true)
      yield* Fiber.join(disposed)
      expect((yield* request("/config")).body.model).toBe("test/edited-model")
    }),
  )

  // A refused approval reloaded the folder only once its work ended, and every approval until then compared the disk
  // with what the folder had loaded, so each retry was refused again while a session ran.
  it.live(
    "approving settings that changed while a session works succeeds on the next try",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { model: "test/project-model", formatter: false }, trusted: false })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: false, ignored: true })
      const work = yield* busyWithAsk(tmp.path, request)
      yield* edit(tmp.path)

      const refused = yield* request("/config/trust", { method: "POST" })
      expect(refused).toMatchObject({ status: 200, body: { trusted: false, ignored: true } })
      const approved = yield* request("/config/trust", { method: "POST" })
      expect(approved).toMatchObject({ status: 200, body: { trusted: true, ignored: true } })
      expect((yield* request("/permission")).body).toHaveLength(1)

      // Edited again after it was reported: refused again, and the reload already waiting is left as it is.
      yield* edit(tmp.path, "test/edited-again-model")
      expect(yield* request("/config/trust", { method: "POST" })).toMatchObject({
        status: 200,
        body: { trusted: false, ignored: true },
      })
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      expect(yield* request("/config/trust", { method: "POST" })).toMatchObject({
        status: 200,
        body: { trusted: true, ignored: true },
      })

      yield* work.idle
      yield* Fiber.join(disposed)
      expect((yield* request("/config/trust")).body).toMatchObject({ trusted: true, ignored: false })
      expect((yield* request("/config")).body.model).toBe("test/edited-again-model")
      yield* Fiber.join(work.asked)
    }),
  )

  // Approving held prompt files reloads the folder too, with the same wait for the work running there.
  it.live(
    "approving held prompt files while a session works keeps its pending ask and reloads once the session is idle",
    Effect.gen(function* () {
      resetPromptTrust()
      const tmp = yield* tmpdirEffect({ config: { formatter: false }, trusted: true })
      const request = requestIn(tmp.path)
      expect((yield* request("/config/prompt-trust")).body).toEqual({ held: [], files: [] })
      const work = yield* busyWithAsk(tmp.path, request)

      const approved = yield* request("/config/prompt-trust/approve", {
        method: "POST",
        body: JSON.stringify({ files: [] }),
      })
      expect(approved).toMatchObject({ status: 200, body: { approved: 0 } })
      expect((yield* request("/permission")).body).toHaveLength(1)

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      yield* work.idle
      yield* Fiber.join(disposed)
      yield* Fiber.join(work.asked)
    }),
  )

  it.live(
    "reports the user's language servers held back in an untrusted project without its own config",
    Effect.gen(function* () {
      const plain = yield* tmpdirEffect({})
      const tmp = yield* tmpdirEffect({})
      const request = (directory: string, route: string, init: RequestInit = {}) =>
        Effect.promise(async () => {
          const response = await app().request(route, {
            ...init,
            headers: { "content-type": "application/json", "x-vector-directory": directory },
          })
          return { status: response.status, body: await response.json() }
        })
      // Nothing is held back without project config or user tooling, so no notice.
      expect((yield* request(plain.path, "/config/trust")).body).toMatchObject({ trusted: false, ignored: false })

      const original = process.env.VECTOR_CONFIG_CONTENT
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (original === undefined) delete process.env.VECTOR_CONFIG_CONTENT
          else process.env.VECTOR_CONFIG_CONTENT = original
        }),
      )
      process.env.VECTOR_CONFIG_CONTENT = JSON.stringify({ lsp: true })
      const notice = yield* waitGlobalBusEvent({
        message: "timed out waiting for the held-back notice",
        predicate: (event) => event.payload.type === "tui.toast.show",
      }).pipe(Effect.forkScoped({ startImmediately: true }))

      // The project has no settings of its own, so the notice says it is untrusted rather than that settings are ignored.
      expect((yield* request(tmp.path, "/config/trust")).body).toMatchObject({
        trusted: false,
        ignored: true,
        settings: false,
      })
      const held = (yield* Fiber.join(notice)).payload.properties
      expect(held).toMatchObject({ title: "Repository not trusted" })
      expect(`${held.title} ${held.message}`).not.toMatch(/project/i)
      expect(held.message).toContain("language servers")
      expect(held.message).not.toContain("vector.json")
      expect(held.message).toContain("vector trust approve")

      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))
      const approved = yield* request(tmp.path, "/config/trust", { method: "POST" })
      expect(approved).toMatchObject({ status: 200, body: { trusted: true, ignored: false } })
      yield* Fiber.join(disposed)
    }),
  )

  it.live(
    "points the desktop engine's held-back notice at Settings, Repository trust only",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({})
      const original = { config: process.env.VECTOR_CONFIG_CONTENT, client: process.env.VECTOR_CLIENT }
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (original.config === undefined) delete process.env.VECTOR_CONFIG_CONTENT
          else process.env.VECTOR_CONFIG_CONTENT = original.config
          if (original.client === undefined) delete process.env.VECTOR_CLIENT
          else process.env.VECTOR_CLIENT = original.client
        }),
      )
      process.env.VECTOR_CONFIG_CONTENT = JSON.stringify({ lsp: true })
      process.env.VECTOR_CLIENT = "desktop"
      const notice = yield* waitGlobalBusEvent({
        message: "timed out waiting for the held-back notice",
        predicate: (event) => event.payload.type === "tui.toast.show",
      }).pipe(Effect.forkScoped({ startImmediately: true }))

      yield* Effect.promise(() =>
        Promise.resolve(app().request("/config/trust", { headers: { "x-vector-directory": tmp.path } })),
      )
      const held = (yield* Fiber.join(notice)).payload.properties
      // The app never asks about a repository without settings of its own, so the notice says where trust lives.
      expect(held).toMatchObject({ title: "Repository not trusted" })
      expect(held.message).toContain("Trust it in Settings, under Repository trust.")
      expect(held.message).not.toContain("session header")
      expect(held.message).not.toContain("vector trust")
      expect(held.message).not.toContain("/trust")
    }),
  )

  it.live(
    "leaves a desktop repository's ignored settings to the app's one-time question",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ config: { model: "test/project-model", formatter: false }, trusted: false })
      const original = process.env.VECTOR_CLIENT
      const toasts: unknown[] = []
      const listener = (event: GlobalEvent) => {
        if (event.payload.type === "tui.toast.show") toasts.push(event.payload.properties)
      }
      GlobalBus.on("event", listener)
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          GlobalBus.off("event", listener)
          if (original === undefined) delete process.env.VECTOR_CLIENT
          else process.env.VECTOR_CLIENT = original
        }),
      )
      process.env.VECTOR_CLIENT = "desktop"

      // Reading the status loads the config, which is where the notice would be sent.
      const response = yield* Effect.promise(() =>
        Promise.resolve(app().request("/config/trust", { headers: { "x-vector-directory": tmp.path } })),
      )
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        trusted: false,
        ignored: true,
        settings: true,
      })
      // The app asks once and remembers "Not now"; a warning on every load would undo that answer.
      expect(toasts).toEqual([])
    }),
  )

  it.live(
    "serves config update through the default server app",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({ trusted: true, config: { formatter: false, lsp: false } })
      const disposed = yield* waitDisposed(tmp.path).pipe(Effect.forkScoped({ startImmediately: true }))

      const response = yield* Effect.promise(() =>
        Promise.resolve(
          app().request("/config", {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              "x-vector-directory": tmp.path,
            },
            body: JSON.stringify({ username: "patched-user", formatter: false, lsp: false }),
          }),
        ),
      )

      expect(response.status).toBe(200)
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        username: "patched-user",
        formatter: false,
        lsp: false,
      })
      yield* Fiber.join(disposed)
      expect(yield* Effect.promise(() => Bun.file(path.join(tmp.path, "vector.json")).json())).toMatchObject({
        username: "patched-user",
        formatter: false,
        lsp: false,
      })
    }),
  )

  it.live(
    "serves config with active provider model status",
    Effect.gen(function* () {
      const tmp = yield* tmpdirEffect({
        trusted: true,
        config: {
          formatter: false,
          lsp: false,
          provider: {
            omniroute: {
              models: {
                "gpt-4o": {
                  status: "active",
                },
              },
            },
          },
        },
      })

      const response = yield* Effect.promise(() =>
        Promise.resolve(
          app().request("/config", {
            headers: {
              "x-vector-directory": tmp.path,
            },
          }),
        ),
      )

      expect(response.status).toBe(200)
      expect(yield* Effect.promise(() => response.json())).toMatchObject({
        provider: {
          omniroute: {
            models: {
              "gpt-4o": {
                status: "active",
              },
            },
          },
        },
      })
    }),
  )

  it.live("serves references written as objects", () =>
    Effect.gen(function* () {
      const references = {
        docs: { path: "~/docs", description: "Docs" },
        sdk: { repository: "Effect-TS/effect", branch: "main", hidden: true },
        plain: "./notes",
      }
      const tmp = yield* tmpdirEffect({ trusted: true, config: { formatter: false, lsp: false, references } })
      const answer = yield* requestIn(tmp.path)("/config")
      expect(answer).toMatchObject({ status: 200, body: { references } })
    }),
  )
})
