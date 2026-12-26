import { afterAll, afterEach, describe, expect } from "bun:test"
import { rm } from "node:fs/promises"
import path from "node:path"
import { Effect, Layer } from "effect"
import { eq } from "drizzle-orm"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Database } from "@vectordevai/core/database/database"
import { Global } from "@vectordevai/core/global"
import { PublicSessionShare } from "@vectordevai/core/public-session-share"
import { ReviewSessionAdmission } from "@vectordevai/core/review/session-admission"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { SessionInputTable } from "@vectordevai/core/session/sql"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { InstanceBootstrap as InstanceBootstrapService } from "../../src/project/bootstrap-service"
import { InstanceStore } from "../../src/project/instance-store"
import { Project } from "../../src/project/project"
import { AppRuntime } from "../../src/effect/app-runtime"
import { Config } from "../../src/config/config"
import { Workspace } from "../../src/control-plane/workspace"
import { Session } from "@/session/session"
import { SessionShare } from "@/share/session"
import { SessionID } from "../../src/session/schema"
import { ZdrState } from "../../src/zdr/state"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, provideInstanceEffect, tmpdirScoped } from "../fixture/fixture"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { pollWithTimeout, testEffect } from "../lib/effect"
import { setZdr } from "../lib/zdr"
import { httpApiLayer, request } from "./httpapi-layer"

// Zero data retention on the routes that would send a conversation where it cannot hold: the V2 session API, whose
// runner sends through @vectordevai/llm, which no route rule holds, and sharing, which stores the conversation on
// Vector's servers. While zero data retention is on, V2 refuses every session with 403 before anything is stored or sent;
// after it is turned off, a session that has sent under it (its ZdrState.METADATA mark) stays refused. Sharing refuses
// both, and automatic sharing skips them. The engine server gives the V2 routes the port these answers come from
// (ReviewSessionAdmission), so the refusals below also show that it does. Zero data retention and the user config files
// it is set in are process-global, so both are put back once the file is done.

const noopBootstrapLayer = Layer.succeed(
  InstanceBootstrapService.Service,
  InstanceBootstrapService.Service.of({ run: Effect.void }),
)
const appLayer = AppNodeBuilder.build(
  LayerNode.group([
    InstanceStore.node,
    Project.node,
    Session.node,
    Workspace.node,
    Database.node,
    Ripgrep.node,
    SpendGuard.node,
  ]),
  [[InstanceStore.bootstrapNode, noopBootstrapLayer]],
)
const it = testEffect(Layer.mergeAll(appLayer, httpApiLayer))

// Automatic sharing with a public sharing service that only records what it was asked to share.
const autoShared: string[] = []
const sharing = testEffect(
  AppNodeBuilder.build(LayerNode.group([SessionShare.node, Session.node, SessionProjector.node, Database.node]), [
    [
      PublicSessionShare.node,
      Layer.mock(PublicSessionShare.Service)({
        auto: (input) => Effect.sync(() => void autoShared.push(input.sessionID)),
      }),
    ],
  ]),
)

const globalFiles = ["vector.jsonc", "vector.json", "config.json"].map((name) => path.join(Global.Path.config, name))
const readGlobalFiles = () =>
  Promise.all(
    globalFiles.map(async (file) => ((await Bun.file(file).exists()) ? await Bun.file(file).text() : undefined)),
  )
const originals = await readGlobalFiles()
afterEach(async () => {
  setZdr()
  autoShared.length = 0
  await disposeAllInstances()
  await resetDatabase()
})
afterAll(async () => {
  await Promise.all(
    globalFiles.map((file, index) => {
      const original = originals[index]
      return original === undefined ? rm(file, { force: true }) : Bun.write(file, original)
    }),
  )
  ZdrState.refresh()
  await AppRuntime.runPromise(Config.use.invalidate())
  expect(await readGlobalFiles()).toEqual(originals)
  expect(ZdrState.current().enabled).toBe(false)
})

const send = (route: string, body: unknown) =>
  request(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

const publish = { consent: { version: 1, public: true, updates: true }, expiresAt: Date.now() + 60_000 }

// A project with the fake model server, its sessions, and the V2 routes that would run one.
const project = Effect.gen(function* () {
  const llm = yield* TestLLMServer
  // Sharing off in the project, so nothing here could reach Vector's servers: zero data retention refuses first.
  const directory = yield* tmpdirScoped({
    trusted: true,
    git: true,
    config: { ...testProviderConfig(llm.url), model: "lmstudio/test-model", share: "disabled" },
  })
  const at = (route: string) => `${route}?directory=${encodeURIComponent(directory)}`
  const create = (body: Record<string, unknown> = { title: "Mine" }) =>
    send(at("/session"), body).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((info) => SessionID.make((info as { id: string }).id)),
    )
  // Marks a session as one that has sent under zero data retention, as its first held send does.
  const mark = (sessionID: SessionID) =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      yield* sessions.setMetadata({ sessionID, metadata: { [ZdrState.METADATA]: { since: Date.now() } } })
    }).pipe(provideInstanceEffect(directory))
  // Every V2 route that would store or send, each answered.
  const runs = (sessionID: SessionID) =>
    Effect.forEach(
      [
        ["prompt", { prompt: { text: "hello" }, resume: false }],
        ["free-models/resume", { messageID: "msg_zdr", modelID: "test-model" }],
        ["compact", {}],
      ] as const,
      ([route, body]) =>
        send(at(`/api/session/${sessionID}/${route}`), body).pipe(
          Effect.flatMap((response) =>
            response.json.pipe(Effect.map((json) => ({ route, status: response.status, json }))),
          ),
        ),
    )
  const inputs = (sessionID: SessionID) =>
    Effect.gen(function* () {
      const database = yield* Database.Service
      return yield* database.db
        .select({ id: SessionInputTable.id })
        .from(SessionInputTable)
        .where(eq(SessionInputTable.session_id, sessionID))
        .all()
    })
  return { llm, directory, at, create, mark, runs, inputs }
})

describe("the V2 session API under zero data retention", () => {
  it.live("while it is on, every session is refused with 403 before anything is stored or sent", () =>
    Effect.gen(function* () {
      const desktop = yield* project
      const plain = yield* desktop.create()
      const review = yield* desktop.create({
        title: "Vectorscope review · #7 · review",
        internal: "vectorscope.review",
      })
      setZdr({ enabled: true })
      yield* desktop.llm.reset

      for (const sessionID of [plain, review]) {
        for (const answer of yield* desktop.runs(sessionID)) {
          expect(answer).toEqual({
            route: answer.route,
            status: 403,
            json: { _tag: "ForbiddenError", message: ReviewSessionAdmission.GLOBAL_REFUSAL },
          })
        }
        expect(yield* desktop.inputs(sessionID)).toEqual([])
      }
      expect(yield* desktop.llm.calls).toBe(0)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  it.live("after it is turned off, a session that sent under it stays refused, and the others are admitted", () =>
    Effect.gen(function* () {
      const desktop = yield* project
      const held = yield* desktop.create()
      const plain = yield* desktop.create()
      yield* desktop.mark(held)
      setZdr({ enabled: false })
      yield* desktop.llm.reset

      for (const answer of yield* desktop.runs(held)) {
        expect(answer).toEqual({
          route: answer.route,
          status: 403,
          json: { _tag: "ForbiddenError", message: ReviewSessionAdmission.STICKY_REFUSAL },
        })
      }
      expect(yield* desktop.inputs(held)).toEqual([])

      const admitted = yield* send(desktop.at(`/api/session/${plain}/prompt`), {
        prompt: { text: "hello" },
        resume: false,
      })
      expect(admitted.status).toBe(200)
      expect(yield* desktop.inputs(plain)).toHaveLength(1)
      expect(yield* desktop.llm.calls).toBe(0)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  it.live("what works for a conversation that sent under it is held as that one is, once it is turned off", () =>
    Effect.gen(function* () {
      const desktop = yield* project
      const chat = yield* desktop.create()
      // A coordinated run's planner, as the desktop creates it: on the V2 API, as a child of the chat.
      const planner = (parentID?: SessionID) =>
        send(desktop.at("/api/session"), {
          location: { directory: desktop.directory },
          title: "Swarm planner",
          internal: "swarm.planner",
          ...(parentID ? { parentID } : {}),
        }).pipe(
          Effect.flatMap((response) => response.json),
          Effect.map((json) => SessionID.make((json as { data: { id: string } }).data.id)),
        )
      // An agent in a workspace of its own, as the desktop creates it: no child, but it names the chat it works for.
      const lane = (parentSessionId?: SessionID) =>
        desktop.create({
          title: "Agent",
          metadata: {
            vector: { kind: "parallel-agent", workspaceId: "w1", sourcePath: desktop.directory, parentSessionId },
          },
        })
      const before = yield* planner(chat)
      yield* desktop.mark(chat)
      setZdr({ enabled: false })
      yield* desktop.llm.reset

      const held = {
        "a planner made after it was marked": yield* planner(chat),
        "a planner made before": before,
        "an agent started from it": yield* lane(chat),
        "an agent started from a helper of it": yield* lane(before),
      }
      for (const [name, sessionID] of Object.entries(held)) {
        for (const answer of yield* desktop.runs(sessionID)) {
          expect({ name, ...answer }).toEqual({
            name,
            route: answer.route,
            status: 403,
            json: { _tag: "ForbiddenError", message: ReviewSessionAdmission.STICKY_REFUSAL },
          })
        }
        expect(yield* desktop.inputs(sessionID)).toEqual([])
      }

      // One that belongs to no conversation, or to another, is not.
      const other = yield* desktop.create()
      for (const sessionID of [yield* planner(), yield* planner(other), yield* lane(), yield* lane(other)]) {
        const admitted = yield* send(desktop.at(`/api/session/${sessionID}/prompt`), {
          prompt: { text: "hello" },
          resume: false,
        })
        expect(admitted.status).toBe(200)
      }
      expect(yield* desktop.llm.calls).toBe(0)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  it.live("turning it on stops a drain already running", () =>
    Effect.gen(function* () {
      const desktop = yield* project
      const plain = yield* desktop.create()
      yield* desktop.llm.hang
      expect((yield* send(desktop.at(`/api/session/${plain}/prompt`), { prompt: { text: "hello" } })).status).toBe(200)
      yield* pollWithTimeout(
        desktop.llm.calls.pipe(Effect.map((calls) => (calls > 0 ? calls : undefined))),
        "The drain never reached the model.",
      )
      // A free-models resume answers that the session is busy while its drain runs. Each try sends a new request.
      const resume = Effect.suspend(() =>
        send(desktop.at(`/api/session/${plain}/free-models/resume`), { messageID: "msg_zdr", modelID: "test-model" }),
      ).pipe(Effect.flatMap((response) => response.json))
      const busy = {
        _tag: "InvalidRequestError",
        message: "This session is busy. Wait for the current turn to finish.",
      }
      expect(yield* resume).toMatchObject(busy)

      setZdr({ enabled: true })
      // Turned off again at once, so the resume is admitted and can say whether the drain still runs.
      setZdr({ enabled: false })
      yield* pollWithTimeout(
        resume.pipe(Effect.map((json) => (JSON.stringify(json).includes(busy.message) ? undefined : json))),
        "The drain kept running after zero data retention was turned on.",
      )
      expect(yield* desktop.llm.calls).toBe(1)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )
})

describe("sharing under zero data retention", () => {
  // Every share route that would upload the conversation, each refused before anything is uploaded. A flush takes no
  // body.
  const refusesSharing = (at: (route: string) => string, sessionID: SessionID) =>
    Effect.gen(function* () {
      const shared = yield* send(at(`/session/${sessionID}/share`), publish)
      expect(shared.status).toBe(400)
      expect(yield* shared.json).toEqual({
        _tag: "InvalidRequestError",
        message: ZdrCopy.SHARE,
        kind: "SharingUnavailable",
      })
      const flushed = yield* request(at(`/session/${sessionID}/share/flush`), { method: "POST" })
      expect(flushed.status).toBe(400)
      expect(yield* flushed.json).toEqual({ _tag: "PublicSessionError", code: "INVALID", message: ZdrCopy.SHARE })
      for (const answer of [
        yield* send(at(`/api/session/${sessionID}/share`), publish),
        yield* request(at(`/api/session/${sessionID}/share/flush`), { method: "POST" }),
      ]) {
        expect(answer.status).toBe(403)
        expect(yield* answer.json).toEqual({ _tag: "ForbiddenError", message: ZdrCopy.SHARE })
      }
    })

  it.live("while it is on, no session is shared, on either session API", () =>
    Effect.gen(function* () {
      const desktop = yield* project
      const plain = yield* desktop.create()
      setZdr({ enabled: true })
      yield* refusesSharing(desktop.at, plain)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  it.live("after it is turned off, a session that sent under it is not shared, on either session API", () =>
    Effect.gen(function* () {
      const desktop = yield* project
      const held = yield* desktop.create()
      yield* desktop.mark(held)
      yield* refusesSharing(desktop.at, held)
      // A review session's own policy leaves sharing as it was, but not once it has sent under zero data retention.
      const review = yield* desktop.create({
        title: "Vectorscope review · #7 · review",
        internal: "vectorscope.review",
      })
      yield* desktop.mark(review)
      yield* refusesSharing(desktop.at, review)
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  sharing.instance(
    "automatic sharing skips every session while it is on, and a child of a session that sent under it",
    Effect.gen(function* () {
      const share = yield* SessionShare.Service
      const sessions = yield* Session.Service
      const previous = process.env.VECTOR_AUTO_SHARE
      process.env.VECTOR_AUTO_SHARE = "1"
      yield* Effect.gen(function* () {
        setZdr({ enabled: true })
        yield* share.create({ title: "While on" })
        expect(autoShared).toEqual([])

        setZdr({ enabled: false })
        const parent = yield* share.create({ title: "Shared as before" })
        expect(autoShared).toEqual([parent.id])
        yield* sessions.setMetadata({ sessionID: parent.id, metadata: { [ZdrState.METADATA]: { since: Date.now() } } })
        const child = yield* share.create({ parentID: parent.id, title: "Child" })
        expect(ZdrState.sticky(child.metadata)).toBe(true)
        expect(autoShared).toEqual([parent.id])
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (previous === undefined) delete process.env.VECTOR_AUTO_SHARE
            else process.env.VECTOR_AUTO_SHARE = previous
          }),
        ),
      )
    }),
    { config: { formatter: false, lsp: false } },
  )
})
