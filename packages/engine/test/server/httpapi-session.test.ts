import { PermissionV1 } from "@vectordevai/core/v1/permission"
import { afterEach, describe, expect } from "bun:test"
import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { Cause, Config, Effect, Exit, Layer } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse, HttpRouter, HttpServer } from "effect/unstable/http"
import { layerWebSocketConstructorGlobal } from "effect/unstable/socket/Socket"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Flag } from "@vectordevai/core/flag/flag"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { registerAdapter } from "../../src/control-plane/adapters"
import type { WorkspaceAdapter } from "../../src/control-plane/types"
import { Workspace } from "../../src/control-plane/workspace"

import { InstanceBootstrap as InstanceBootstrapService } from "../../src/project/bootstrap-service"
import { InstanceStore } from "../../src/project/instance-store"
import { Project } from "../../src/project/project"
import { HttpApiApp } from "../../src/server/routes/instance/httpapi/server"
import * as HttpSessionError from "../../src/server/routes/instance/httpapi/handlers/session-errors"
import { ExperimentalPaths } from "../../src/server/routes/instance/httpapi/groups/experimental"
import { SessionPaths } from "../../src/server/routes/instance/httpapi/groups/session"
import { Session } from "@/session/session"
import { Snapshot } from "@/snapshot"
import { MessageID, PartID, SessionID, type SessionID as SessionIDType } from "../../src/session/schema"
import { Database } from "@vectordevai/core/database/database"
import { SessionInputTable, SessionMessageTable, SessionTable } from "@vectordevai/core/session/sql"
import { SessionMessage } from "@vectordevai/core/session/message"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { ResearchPlan } from "@vectordevai/core/research/plan"
import { RunBudget } from "@vectordevai/schema/run-budget"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import * as DateTime from "effect/DateTime"
import { eq } from "drizzle-orm"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, provideInstanceEffect, TestInstance, tmpdirScoped } from "../fixture/fixture"
import { TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"
import { pollWithTimeout, testEffect } from "../lib/effect"

const originalWorkspaces = Flag.VECTOR_EXPERIMENTAL_WORKSPACES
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
    Snapshot.node,
  ]),
  [[InstanceStore.bootstrapNode, noopBootstrapLayer]],
)
const servedRoutes: Layer.Layer<never, Config.ConfigError, HttpServer.HttpServer> = HttpRouter.serve(
  HttpApiApp.routes,
  {
    disableListenLog: true,
    disableLogger: true,
  },
)
const httpApiLayer = servedRoutes.pipe(
  Layer.provide(layerWebSocketConstructorGlobal),
  Layer.provideMerge(NodeHttpServer.layerTest),
  Layer.provideMerge(NodeServices.layer),
)
const it = testEffect(Layer.mergeAll(appLayer, httpApiLayer))

function pathFor(path: string, params: Record<string, string>) {
  return Object.entries(params).reduce((result, [key, value]) => result.replace(`:${key}`, value), path)
}

function createSession(input?: Session.CreateInput) {
  return Session.use.create(input)
}

function createTextMessage(sessionID: SessionIDType, text: string) {
  return Effect.gen(function* () {
    const svc = yield* Session.Service
    const info = yield* svc.updateMessage({
      id: MessageID.ascending(),
      role: "user",
      sessionID,
      agent: "build",
      model: { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("test") },
      time: { created: Date.now() },
    })
    const part = yield* svc.updatePart({
      id: PartID.ascending(),
      sessionID,
      messageID: info.id,
      type: "text",
      text,
    })
    return { info, part }
  })
}

const localAdapter = (directory: string): WorkspaceAdapter => ({
  name: "Local Test",
  description: "Create a local test workspace",
  configure: (info) => ({ ...info, name: "local-test", directory }),
  create: async () => {
    await mkdir(directory, { recursive: true })
  },
  async remove() {},
  target: () => ({ type: "local" as const, directory }),
})

const createLocalWorkspace = (input: { projectID: Project.Info["id"]; type: string; directory: string }) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      registerAdapter(input.projectID, input.type, localAdapter(input.directory))
      return yield* Workspace.Service.use((svc) =>
        svc.create({
          type: input.type,
          branch: null,
          extra: null,
          projectID: input.projectID,
        }),
      )
    }),
    (info) => Workspace.use.remove(info.id).pipe(Effect.ignore),
  )

const insertLegacyAssistantMessage = (sessionID: SessionIDType, seq = 1, time = seq) =>
  Effect.gen(function* () {
    const message = SessionMessage.Assistant.make({
      id: SessionMessage.ID.create(),
      type: "assistant",
      agent: "build",
      model: {
        id: ModelV2.ID.make("model"),
        providerID: ProviderV2.ID.make("provider"),
        variant: ModelV2.VariantID.make("default"),
      },
      time: { created: DateTime.makeUnsafe(time) },
      content: [],
    })
    const { db } = yield* Database.Service
    yield* db
      .insert(SessionMessageTable)
      .values([
        {
          id: message.id,
          session_id: sessionID,
          type: message.type,
          seq,
          time_created: time,
          data: {
            time: { created: time },
            agent: message.agent,
            model: message.model,
            content: message.content,
          } as NonNullable<(typeof SessionMessageTable.$inferInsert)["data"]>,
        },
      ])
      .run()
      .pipe(Effect.orDie)
    return message
  })

const insertCorruptV2Message = (sessionID: SessionIDType, time = 1) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db
      .insert(SessionMessageTable)
      .values([
        {
          id: SessionMessage.ID.create(),
          session_id: sessionID,
          type: "assistant",
          seq: time,
          time_created: time,
          data: {} as NonNullable<(typeof SessionMessageTable.$inferInsert)["data"]>,
        },
      ])
      .run()
      .pipe(Effect.orDie)
  })

const setLegacySummaryDiff = (sessionID: SessionIDType) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db
      .update(SessionTable)
      .set({
        summary_additions: 1,
        summary_deletions: 0,
        summary_files: 1,
        summary_diffs: [{ additions: 1, deletions: 0 }],
      })
      .where(eq(SessionTable.id, sessionID))
      .run()
      .pipe(Effect.orDie)
  })

const getWorkspaceID = (sessionID: SessionIDType) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    return yield* db
      .select({ workspaceID: SessionTable.workspace_id })
      .from(SessionTable)
      .where(eq(SessionTable.id, sessionID))
      .get()
      .pipe(Effect.orDie)
  })

const clearSessionPath = (sessionID: SessionIDType) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db.update(SessionTable).set({ path: null }).where(eq(SessionTable.id, sessionID)).run().pipe(Effect.orDie)
  })

function request(path: string, init?: RequestInit) {
  const url = new URL(path, "http://localhost")
  return HttpClientRequest.fromWeb(new Request(url, init)).pipe(
    HttpClientRequest.setUrl(url.pathname),
    HttpClient.execute,
  )
}

function json<T>(response: HttpClientResponse.HttpClientResponse) {
  if (response.status !== 200) return response.text.pipe(Effect.flatMap((text) => Effect.die(new Error(text))))
  return response.json.pipe(Effect.map((value) => value as T))
}

function responseJson(response: HttpClientResponse.HttpClientResponse) {
  return response.json
}

function requestJson<T>(path: string, init?: RequestInit) {
  return request(path, init).pipe(Effect.flatMap(json<T>))
}

afterEach(async () => {
  Flag.VECTOR_EXPERIMENTAL_WORKSPACES = originalWorkspaces
  await disposeAllInstances()
  await resetDatabase()
})

describe("session HttpApi", () => {
  it.effect("maps busy sessions to public session busy errors", () =>
    Effect.gen(function* () {
      const sessionID = SessionID.descending()
      const exit = yield* HttpSessionError.mapBusy(Effect.fail(new Session.BusyError({ sessionID }))).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        expect(Cause.squash(exit.cause)).toMatchObject({
          _tag: "SessionBusyError",
          sessionID,
          message: `Session is busy: ${sessionID}`,
        })
      }
    }),
  )

  it.instance(
    "returns declared not found errors for read routes",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const missingSession = SessionID.descending()
        const missingSessionBody = {
          name: "NotFoundError",
          data: { message: `Session not found: ${missingSession}` },
        }

        const get = yield* request(pathFor(SessionPaths.get, { sessionID: missingSession }), { headers })
        expect(get.status).toBe(404)
        expect(yield* responseJson(get)).toEqual(missingSessionBody)

        const children = yield* request(pathFor(SessionPaths.children, { sessionID: missingSession }), { headers })
        expect(children.status).toBe(404)
        expect(yield* responseJson(children)).toEqual(missingSessionBody)

        const todo = yield* request(pathFor(SessionPaths.todo, { sessionID: missingSession }), { headers })
        expect(todo.status).toBe(404)
        expect(yield* responseJson(todo)).toEqual(missingSessionBody)

        const messages = yield* request(pathFor(SessionPaths.messages, { sessionID: missingSession }), { headers })
        expect(messages.status).toBe(404)
        expect(yield* responseJson(messages)).toEqual(missingSessionBody)

        const remove = yield* request(pathFor(SessionPaths.remove, { sessionID: missingSession }), {
          headers,
          method: "DELETE",
        })
        expect(remove.status).toBe(404)
        expect(yield* responseJson(remove)).toEqual(missingSessionBody)

        const prompt = yield* request(pathFor(SessionPaths.prompt, { sessionID: missingSession }), {
          headers: { ...headers, "content-type": "application/json" },
          method: "POST",
          body: JSON.stringify({ agent: "build", noReply: true, parts: [{ type: "text", text: "hello" }] }),
        })
        expect(prompt.status).toBe(404)
        expect(yield* responseJson(prompt)).toEqual(missingSessionBody)

        const abort = yield* request(pathFor(SessionPaths.abort, { sessionID: missingSession }), {
          headers,
          method: "POST",
        })
        expect(abort.status).toBe(200)
        expect(yield* responseJson(abort)).toBe(true)

        const session = yield* createSession({ title: "missing message" })
        const missingMessage = MessageID.ascending()
        const message = yield* request(
          pathFor(SessionPaths.message, { sessionID: session.id, messageID: missingMessage }),
          { headers },
        )
        expect(message.status).toBe(404)
        expect(yield* responseJson(message)).toEqual({
          name: "NotFoundError",
          data: { message: `Message not found: ${missingMessage}` },
        })
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "serves read routes",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const parent = yield* createSession({ title: "parent" })
        const child = yield* createSession({ title: "child", parentID: parent.id })
        const message = yield* createTextMessage(parent.id, "hello")
        yield* createTextMessage(parent.id, "world")

        const listed = yield* requestJson<Session.Info[]>(`${SessionPaths.list}?roots=true`, { headers })
        expect(listed.map((item) => item.id)).toContain(parent.id)
        expect(Object.hasOwn(listed[0]!, "parentID")).toBe(false)

        expect(yield* requestJson<Record<string, unknown>>(SessionPaths.status, { headers })).toEqual({})

        expect(
          yield* requestJson<Session.Info>(pathFor(SessionPaths.get, { sessionID: parent.id }), { headers }),
        ).toMatchObject({ id: parent.id, title: "parent" })

        expect(
          (yield* requestJson<Session.Info[]>(pathFor(SessionPaths.children, { sessionID: parent.id }), {
            headers,
          })).map((item) => item.id),
        ).toEqual([child.id])

        expect(
          yield* requestJson<unknown[]>(pathFor(SessionPaths.todo, { sessionID: parent.id }), { headers }),
        ).toEqual([])

        expect(
          yield* requestJson<unknown[]>(pathFor(SessionPaths.diff, { sessionID: parent.id }), { headers }),
        ).toEqual([])

        const messages = yield* request(`${pathFor(SessionPaths.messages, { sessionID: parent.id })}?limit=1`, {
          headers,
        })
        const messagePage = yield* json<SessionV1.WithParts[]>(messages)
        const nextCursor = messages.headers["x-next-cursor"]
        expect(nextCursor).toBeTruthy()
        expect(messagePage[0]?.parts[0]).toMatchObject({ type: "text" })

        expect(
          (yield* request(`${pathFor(SessionPaths.messages, { sessionID: parent.id })}?before=${nextCursor}`, {
            headers,
          })).status,
        ).toBe(400)
        expect(
          (yield* request(`${pathFor(SessionPaths.messages, { sessionID: parent.id })}?limit=1&before=invalid`, {
            headers,
          })).status,
        ).toBe(400)

        expect(
          yield* requestJson<SessionV1.WithParts>(
            pathFor(SessionPaths.message, { sessionID: parent.id, messageID: message.info.id }),
            { headers },
          ),
        ).toMatchObject({ info: { id: message.info.id } })

        yield* insertLegacyAssistantMessage(parent.id)

        expect(
          (yield* requestJson<{ data: SessionMessage.Message[] }>(`/api/session/${parent.id}/message`, {
            headers,
          })).data,
        ).toMatchObject([{ type: "assistant" }])
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  // Vectorscope's reviewers prompt with a JSON schema. The stored message comes back from the database as plain JSON,
  // and the response encoder refused it, so the app could not read what a review spent.
  it.instance(
    "serves the messages of a session prompted with an output schema",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const svc = yield* Session.Service
        const session = yield* createSession({ title: "structured", internal: "vectorscope.review" })
        const schema = { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] }
        const info = yield* svc.updateMessage({
          id: MessageID.ascending(),
          role: "user",
          sessionID: session.id,
          agent: "review",
          model: { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("test") },
          format: new SessionV1.OutputFormatJsonSchema({ type: "json_schema", schema, retryCount: 0 }),
          time: { created: Date.now() },
        })
        yield* svc.updatePart({
          id: PartID.ascending(),
          sessionID: session.id,
          messageID: info.id,
          type: "text",
          text: "review",
        })
        const plain = yield* createTextMessage(session.id, "plain")
        yield* svc.updateMessage({ ...plain.info, format: new SessionV1.OutputFormatText({ type: "text" }) })

        const messages = yield* requestJson<SessionV1.WithParts[]>(
          pathFor(SessionPaths.messages, { sessionID: session.id }),
          { headers },
        )
        expect(messages.map((message) => (message.info.role === "user" ? message.info.format : undefined))).toEqual([
          { type: "json_schema", schema, retryCount: 0 },
          { type: "text" },
        ])
        expect(
          yield* requestJson<SessionV1.WithParts>(
            pathFor(SessionPaths.message, { sessionID: session.id, messageID: info.id }),
            { headers },
          ),
        ).toMatchObject({ info: { id: info.id, format: { type: "json_schema", schema, retryCount: 0 } } })
        const page = yield* requestJson<SessionV1.WithParts[]>(
          `${pathFor(SessionPaths.messages, { sessionID: session.id })}?limit=1`,
          { headers },
        )
        expect(page).toHaveLength(1)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "a turn that an earlier engine left open reads as stopped, and keeps what was stored",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "killed" })
        const created = Math.floor(performance.timeOrigin) - 1_000
        const sessions = yield* Session.Service
        const id = MessageID.ascending()
        yield* sessions.updateMessage({
          id,
          sessionID: session.id,
          parentID: MessageID.ascending(),
          role: "assistant",
          mode: "build",
          agent: "build",
          path: { cwd: test.directory, root: test.directory },
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          modelID: ModelV2.ID.make("test"),
          providerID: ProviderV2.ID.make("test"),
          time: { created },
        })
        yield* sessions.updatePart({
          id: PartID.ascending(),
          sessionID: session.id,
          messageID: id,
          type: "text",
          text: "What was stored",
          time: { start: created, end: created + 5 },
        })
        const stopped = {
          info: { id, error: { name: "MessageAbortedError" }, time: { created, completed: created + 5 } },
          parts: [{ type: "text", text: "What was stored" }],
        }
        const path = pathFor(SessionPaths.messages, { sessionID: session.id })
        for (const url of [path, `${path}?limit=1`, `${path}?limit=20`]) {
          expect((yield* requestJson<SessionV1.WithParts[]>(url, { headers })).at(-1)).toMatchObject(stopped)
        }
        expect(
          yield* requestJson<SessionV1.WithParts>(
            pathFor(SessionPaths.message, { sessionID: session.id, messageID: id }),
            { headers },
          ),
        ).toMatchObject(stopped)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.live("uses the persisted session directory for prompt requests", () =>
    Effect.gen(function* () {
      const llm = yield* TestLLMServer
      yield* llm.text("ok", { usage: { input: 1, output: 1 } })

      const config = testProviderConfig(llm.url)
      const sessionDirectory = yield* tmpdirScoped({ trusted: true, git: true, config })
      const requestDirectory = yield* tmpdirScoped({ trusted: true, git: true, config })
      const session = yield* createSession({ title: "directory regression" }).pipe(
        provideInstanceEffect(sessionDirectory),
      )

      const response = yield* request(
        `${pathFor(SessionPaths.prompt, { sessionID: session.id })}?directory=${encodeURIComponent(requestDirectory)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            agent: "build",
            model: { providerID: "lmstudio", modelID: "test-model" },
            parts: [{ type: "text", text: "which directory?" }],
          }),
        },
      )

      expect(response.status).toBe(200)
      yield* responseJson(response)

      const messages = yield* Session.use
        .messages({ sessionID: session.id })
        .pipe(provideInstanceEffect(sessionDirectory), Effect.orDie)
      const assistant = messages.find((message) => message.info.role === "assistant")
      expect(assistant?.info.role === "assistant" ? assistant.info.path : undefined).toEqual({
        cwd: sessionDirectory,
        root: sessionDirectory,
      })
    }).pipe(Effect.provide(TestLLMServer.layer), Effect.provide(AppNodeBuilder.build(CrossSpawnSpawner.node))),
  )

  it.instance(
    "returns v2 public request errors for cursor and workspace query failures",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "v2 cursor" })
        const firstMessage = yield* insertLegacyAssistantMessage(session.id, 1, 2)
        const secondMessage = yield* insertLegacyAssistantMessage(session.id, 2, 1)

        const sessionPage = yield* request(
          `/api/session?${new URLSearchParams({
            limit: "1",
            order: "asc",
            directory: test.directory,
            search: "v2",
          })}`,
          { headers },
        )
        const sessionCursor = (yield* json<{ data: Session.Info[]; cursor: { next?: string } }>(sessionPage)).cursor
          .next
        expect(sessionCursor).toBeTruthy()
        expect(JSON.parse(Buffer.from(sessionCursor!, "base64url").toString("utf8"))).toMatchObject({
          order: "asc",
          directory: test.directory,
          search: "v2",
          anchor: { id: session.id, direction: "next" },
        })

        const sessionNextPage = yield* request(`/api/session?cursor=${sessionCursor}`, { headers })
        expect(sessionNextPage.status).toBe(200)

        const invalidSessionCursor = yield* request(`/api/session?cursor=invalid`, { headers })
        expect(invalidSessionCursor.status).toBe(400)
        expect(yield* responseJson(invalidSessionCursor)).toMatchObject({
          _tag: "InvalidCursorError",
          message: "Invalid cursor",
        })

        const invalidWorkspace = yield* request(`/api/session?workspace=bad`, { headers })
        expect(invalidWorkspace.status).toBe(400)
        expect(yield* responseJson(invalidWorkspace)).toMatchObject({
          _tag: "InvalidRequestError",
          kind: "Query",
        })

        const messagePage = yield* request(`/api/session/${session.id}/message?limit=1`, { headers })
        const messageBody = yield* json<{ data: SessionMessage.Message[]; cursor: { next?: string } }>(messagePage)
        const messageCursor = messageBody.cursor.next
        expect(messageCursor).toBeTruthy()
        expect(messageBody.data.map((message) => message.id)).toEqual([secondMessage.id])
        expect(JSON.parse(Buffer.from(messageCursor!, "base64url").toString("utf8"))).toEqual({
          id: secondMessage.id,
          order: "desc",
          direction: "next",
        })

        const nextMessagePage = yield* request(`/api/session/${session.id}/message?cursor=${messageCursor}`, {
          headers,
        })
        expect(
          (yield* json<{ data: SessionMessage.Message[] }>(nextMessagePage)).data.map((message) => message.id),
        ).toEqual([firstMessage.id])

        const legacyMessageCursor = Buffer.from(
          JSON.stringify({ id: secondMessage.id, time: 1, order: "desc", direction: "next" }),
        ).toString("base64url")
        const legacyMessagePage = yield* request(`/api/session/${session.id}/message?cursor=${legacyMessageCursor}`, {
          headers,
        })
        expect(
          (yield* json<{ data: SessionMessage.Message[] }>(legacyMessagePage)).data.map((message) => message.id),
        ).toEqual([firstMessage.id])

        const messageCursorWithOrder = yield* request(
          `/api/session/${session.id}/message?cursor=${messageCursor}&order=asc`,
          { headers },
        )
        expect(messageCursorWithOrder.status).toBe(400)
        expect(yield* responseJson(messageCursorWithOrder)).toMatchObject({
          _tag: "InvalidCursorError",
          message: "Cursor cannot be combined with order",
        })

        const invalidMessageCursor = yield* request(`/api/session/${session.id}/message?cursor=invalid`, { headers })
        expect(invalidMessageCursor.status).toBe(400)
        expect(yield* responseJson(invalidMessageCursor)).toMatchObject({
          _tag: "InvalidCursorError",
          message: "Invalid cursor",
        })
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "returns v2 public not found errors for missing sessions",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const missing = SessionID.descending()
        const expected = {
          _tag: "SessionNotFoundError",
          sessionID: missing,
          message: `Session not found: ${missing}`,
        }

        const messages = yield* request(`/api/session/${missing}/message`, { headers })
        expect(messages.status).toBe(404)
        expect(yield* responseJson(messages)).toEqual(expected)

        const context = yield* request(`/api/session/${missing}/context`, { headers })
        expect(context.status).toBe(404)
        expect(yield* responseJson(context)).toEqual(expected)

        const compact = yield* request(`/api/session/${missing}/compact`, { method: "POST", headers })
        expect(compact.status).toBe(404)
        expect(yield* responseJson(compact)).toEqual(expected)

        const wait = yield* request(`/api/session/${missing}/wait`, { method: "POST", headers })
        expect(wait.status).toBe(404)
        expect(yield* responseJson(wait)).toEqual(expected)

        const prompt = yield* request(`/api/session/${missing}/prompt`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ prompt: { text: "hello" } }),
        })
        expect(prompt.status).toBe(404)
        expect(yield* responseJson(prompt)).toEqual(expected)

        const spend = yield* request(`/api/session/${missing}/spend`, { headers })
        expect(spend.status).toBe(404)
        expect(yield* responseJson(spend)).toEqual(expected)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "reports no spend for an idle session and accepts a v2 prompt budget",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "v2 spend" })

        expect(yield* requestJson(`/api/session/${session.id}/spend`, { headers })).toEqual({})

        const budgeted = yield* request(`/api/session/${session.id}/prompt`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ prompt: { text: "hello" }, budget: { usd: 2, steps: 10 }, resume: false }),
        })
        expect(budgeted.status).toBe(200)
        // Arming holds the budget for the next run; nothing has spent yet.
        expect(yield* requestJson(`/api/session/${session.id}/spend`, { headers })).toEqual({})
        // Beginning the run through the test's guard picks up the budget the prompt armed, which proves the prompt
        // handler and the spend route share one guard.
        const guard = yield* SpendGuard.Service
        yield* guard.begin(session.id)
        expect(yield* requestJson(`/api/session/${session.id}/spend`, { headers })).toEqual({
          data: {
            sessionID: session.id,
            state: "ok",
            budget: { usd: 2, steps: 10 },
            spentUsd: 0,
            steps: 0,
            unpricedSteps: 0,
            codiumSteps: 0,
          },
        })
        yield* guard.end(session.id)

        const invalid = yield* request(`/api/session/${session.id}/prompt`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ prompt: { text: "hello" }, budget: { usd: -1 }, resume: false }),
        })
        expect(invalid.status).toBe(400)
      }),
    { git: true, config: { formatter: false, lsp: false } },
  )

  // A Codium scheduled run sends its dollar headroom as a fence with tightenBudget. On a research session the fence
  // must narrow research's default caps, never replace them.
  it.instance(
    "a v2 prompt budget sent with tightenBudget keeps research's default caps and takes the stricter of each",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const guard = yield* SpendGuard.Service
        // The caps the V2 runner moves a research root run to on its research turn (core/session/runner/llm.ts).
        const focused = ResearchPlan.budget(ResearchPlan.LIMITS.focused)
        expect(focused).toEqual({ usd: 1, steps: 80 })
        const researched = (budget: RunBudget.Info, tightenBudget?: boolean) =>
          Effect.gen(function* () {
            const session = yield* createSession({ title: "fenced research" })
            const admitted = yield* request(`/api/session/${session.id}/prompt`, {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify({
                prompt: { text: "Research heat pumps.", agent: "research" },
                budget,
                tightenBudget,
                resume: false,
              }),
            })
            expect(admitted.status).toBe(200)
            // These two calls stand in for the drain and its research turn, only to read what the route armed: tighten()
            // leaves the fallback movable and arm() does not. research-v2.test.ts in packages/core drives the real runner.
            yield* guard.begin(session.id)
            yield* guard.replaceFallback(session.id, focused)
            const spend = yield* requestJson<{ data: RunBudget.Snapshot }>(`/api/session/${session.id}/spend`, {
              headers,
            })
            yield* guard.end(session.id)
            return spend.data.budget
          })

        // A fence wider than research's $1 keeps research's $1 and 80 steps.
        expect(yield* researched({ usd: 5 }, true)).toEqual({ usd: 1, steps: 80 })
        // A fence tighter than $1 wins for dollars, and the 80 steps stay.
        expect(yield* researched({ usd: 0.5 }, true)).toEqual({ usd: 0.5, steps: 80 })
        // The owner's own budget, sent without it, still replaces research's caps.
        expect(yield* researched({ usd: 5 })).toEqual({ usd: 5 })
      }),
    { git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "reports a run's spend as it warns and stops",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "v2 spend states" })
        const guard = yield* SpendGuard.Service
        const step = {
          costKind: "priced" as const,
          contextTokens: 0,
          cachedTokens: 0,
          continues: false,
          tools: [],
          patched: false,
        }
        const spend = () => requestJson<{ data: RunBudget.Snapshot }>(`/api/session/${session.id}/spend`, { headers })

        yield* guard.arm(session.id, { usd: 1 })
        yield* guard.begin(session.id)
        yield* guard.record(session.id, { ...step, costUsd: 0.25 })
        const ok = yield* spend()
        expect(ok).toEqual({
          data: {
            sessionID: session.id,
            state: "ok",
            budget: { usd: 1 },
            spentUsd: 0.25,
            steps: 1,
            unpricedSteps: 0,
            codiumSteps: 0,
            costKind: "priced",
          },
        })
        expect("reason" in ok.data).toBe(false)
        expect("message" in ok.data).toBe(false)

        yield* guard.record(session.id, { ...step, costUsd: 0.6 })
        expect(yield* spend()).toEqual({
          data: {
            sessionID: session.id,
            state: "warn",
            message: "Approaching the spend cap: $0.85 of $1.00 spent on this run.",
            budget: { usd: 1 },
            spentUsd: 0.85,
            steps: 2,
            unpricedSteps: 0,
            codiumSteps: 0,
            costKind: "priced",
          },
        })

        yield* guard.record(session.id, { ...step, costUsd: 0.3 })
        const stopped = {
          data: {
            sessionID: session.id,
            state: "stopped",
            reason: "cap",
            message:
              "Spend cap reached: $1.15 spent against a $1.00 cap for this run, on a step that ended its turn. Its answer stands, and Vector starts no further step under this cap.",
            budget: { usd: 1 },
            spentUsd: 1.15,
            steps: 3,
            unpricedSteps: 0,
            codiumSteps: 0,
            costKind: "priced",
          },
        } as const
        expect(yield* spend()).toEqual(stopped)

        // A finished run stays readable until the next one begins.
        yield* guard.end(session.id)
        expect(yield* spend()).toEqual(stopped)
      }),
    { git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "arms the spend guard from a v1 prompt budget",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* createSession({ title: "v1 spend" })

        const budgeted = yield* request(pathFor(SessionPaths.prompt, { sessionID: session.id }), {
          method: "POST",
          headers,
          body: JSON.stringify({
            agent: "build",
            model: { providerID: "lmstudio", modelID: "test-model" },
            noReply: true,
            budget: { usd: 2 },
            parts: [{ type: "text", text: "hello" }],
          }),
        })
        expect(budgeted.status).toBe(200)

        const guard = yield* SpendGuard.Service
        yield* guard.begin(session.id)
        expect(yield* guard.snapshot(session.id)).toMatchObject({ rootID: session.id, budget: { usd: 2 } })
        yield* guard.end(session.id)

        const invalid = yield* request(pathFor(SessionPaths.prompt, { sessionID: session.id }), {
          method: "POST",
          headers,
          body: JSON.stringify({
            agent: "build",
            model: { providerID: "lmstudio", modelID: "test-model" },
            noReply: true,
            budget: { usd: 0 },
            parts: [{ type: "text", text: "hello" }],
          }),
        })
        expect(invalid.status).toBe(400)
        expect(yield* responseJson(invalid)).toMatchObject({
          name: "BadRequest",
          data: { message: expect.stringContaining('["budget"]["usd"]') },
        })
      }),
    // noReply never calls the provider, so its URL is never dialed.
    { git: true, config: testProviderConfig("http://127.0.0.1:9/v1") },
  )

  it.instance(
    "durably records one v2 prompt for exact message-ID retries",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "v2 prompt recording" })

        const recordPrompt = () =>
          request(`/api/session/${session.id}/prompt`, {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ id: "msg_http_prompt", prompt: { text: "hello" }, resume: false }),
          })
        const first = yield* recordPrompt()
        const retried = yield* recordPrompt()
        type PromptBody = { id: string; prompt: { text: string }; delivery: string; promotedSeq?: number }
        const firstBody = yield* json<{ data: PromptBody }>(first)
        const retriedBody = yield* json<{ data: PromptBody }>(retried)
        expect(first.status).toBe(200)
        expect(retried.status).toBe(200)
        expect(retriedBody).toEqual(firstBody)
        expect(firstBody).toMatchObject({
          data: { id: "msg_http_prompt", prompt: { text: "hello" }, delivery: "steer" },
        })

        const messages = yield* requestJson<{ data: PromptBody[] }>(`/api/session/${session.id}/message`, {
          headers,
        })
        expect(messages.data).toHaveLength(0)
        const admitted = yield* Database.Service.use(({ db }) =>
          db
            .select()
            .from(SessionInputTable)
            .where(eq(SessionInputTable.id, SessionMessage.ID.make("msg_http_prompt")))
            .get()
            .pipe(Effect.orDie),
        )
        expect(admitted).toMatchObject({
          id: "msg_http_prompt",
          session_id: session.id,
          delivery: "steer",
          promoted_seq: null,
        })
        const conflict = yield* request(`/api/session/${session.id}/prompt`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ id: "msg_http_prompt", prompt: { text: "goodbye" } }),
        })
        expect(conflict.status).toBe(409)
        expect(yield* responseJson(conflict)).toEqual({
          _tag: "ConflictError",
          message: "Prompt message ID conflicts with an existing durable record: msg_http_prompt",
          resource: "msg_http_prompt",
        })

        const wakeID = SessionMessage.ID.make("msg_http_wake")
        const wake = yield* request(`/api/session/${session.id}/prompt`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ id: wakeID, prompt: { text: "hello again" } }),
        })
        expect(wake.status).toBe(200)
        const message = yield* pollWithTimeout(
          requestJson<{ data: SessionMessage.Message[] }>(`/api/session/${session.id}/message`, { headers }).pipe(
            Effect.map(({ data }) => data.find((message) => message.id === wakeID)),
          ),
          "V2 prompt was not promoted after wake",
          "10 seconds",
        )
        expect(message).toMatchObject({ id: wakeID, type: "user" })
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "returns v2 public unavailable errors for unfinished session mutations",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "v2 unavailable" })

        const compact = yield* request(`/api/session/${session.id}/compact`, { method: "POST", headers })
        expect(compact.status).toBe(503)
        expect(yield* responseJson(compact)).toEqual({
          _tag: "ServiceUnavailableError",
          message: "Session compact is not available yet",
          service: "session.compact",
        })
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "waits for an idle v2 session and returns no content",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "v2 wait" })

        const wait = yield* request(`/api/session/${session.id}/wait`, { method: "POST", headers })
        expect(wait.status).toBe(204)
        expect(yield* wait.text).toBe("")
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "returns safe v2 unknown errors for corrupt projected messages",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const session = yield* createSession({ title: "v2 corrupt message" })
        yield* insertCorruptV2Message(session.id)

        const messages = yield* request(`/api/session/${session.id}/message`, {
          headers: { "x-vector-directory": test.directory },
        })
        const messagesBody = yield* responseJson(messages)
        expect(messages.status).toBe(500)
        expect(messagesBody).toMatchObject({
          _tag: "UnknownError",
          message: "Unexpected server error. Check server logs for details.",
        })
        expect((messagesBody as { ref?: unknown }).ref).toMatch(/^err_[0-9a-f-]{8}$/)
        expect(JSON.stringify(messagesBody)).not.toContain("assistant")

        const context = yield* request(`/api/session/${session.id}/context`, {
          headers: { "x-vector-directory": test.directory },
        })
        const contextBody = yield* responseJson(context)
        expect(context.status).toBe(500)
        expect(contextBody).toMatchObject({
          _tag: "UnknownError",
          message: "Unexpected server error. Check server logs for details.",
        })
        expect((contextBody as { ref?: unknown }).ref).toMatch(/^err_[0-9a-f-]{8}$/)
        expect(JSON.stringify(contextBody)).not.toContain("assistant")
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "serves sessions with migrated summary diffs missing file details",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const session = yield* createSession({ title: "legacy diff" })
        yield* setLegacySummaryDiff(session.id)

        const response = yield* request(pathFor(SessionPaths.get, { sessionID: session.id }), {
          headers: { "x-vector-directory": test.directory },
        })

        expect(response.status).toBe(200)
        expect((yield* json<Session.Info>(response)).summary?.diffs).toEqual([{ additions: 1, deletions: 0 }])
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "serves lifecycle mutation routes",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }

        const createdEmpty = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
        })
        expect(createdEmpty.id).toBeTruthy()

        const created = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
          body: JSON.stringify({ title: "created" }),
        })
        expect(created.title).toBe("created")

        const updated = yield* requestJson<Session.Info>(pathFor(SessionPaths.update, { sessionID: created.id }), {
          method: "PATCH",
          headers,
          body: JSON.stringify({ title: "updated", time: { archived: 1 } }),
        })
        expect(updated).toMatchObject({ id: created.id, title: "updated", time: { archived: 1 } })

        const forked = yield* requestJson<Session.Info>(pathFor(SessionPaths.fork, { sessionID: created.id }), {
          method: "POST",
          headers,
        })
        expect(forked.id).not.toBe(created.id)

        const forkedWithoutContentType = yield* requestJson<Session.Info>(
          pathFor(SessionPaths.fork, { sessionID: created.id }),
          {
            method: "POST",
            headers: { "x-vector-directory": test.directory },
          },
        )
        expect(forkedWithoutContentType.id).not.toBe(created.id)

        const invalidFork = yield* request(pathFor(SessionPaths.fork, { sessionID: created.id }), {
          method: "POST",
          headers,
          body: "{",
        })
        expect(invalidFork.status).toBe(400)

        const forkedWhitespace = yield* requestJson<Session.Info>(
          pathFor(SessionPaths.fork, { sessionID: created.id }),
          {
            method: "POST",
            headers,
            body: "  \n",
          },
        )
        expect(forkedWhitespace.id).not.toBe(created.id)

        expect(
          yield* requestJson<boolean>(pathFor(SessionPaths.abort, { sessionID: created.id }), {
            method: "POST",
            headers,
          }),
        ).toBe(true)

        expect(
          yield* requestJson<boolean>(pathFor(SessionPaths.remove, { sessionID: created.id }), {
            method: "DELETE",
            headers,
          }),
        ).toBe(true)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false, share: "disabled" } },
  )

  it.instance(
    "persists selected workspace id when creating a session",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        Flag.VECTOR_EXPERIMENTAL_WORKSPACES = true
        const project = yield* Project.use.fromDirectory(test.directory)
        const workspace = yield* createLocalWorkspace({
          projectID: project.project.id,
          type: "session-create-workspace",
          directory: path.join(test.directory, ".workspace-local"),
        })

        const created = yield* requestJson<Session.Info>(`${SessionPaths.create}?workspace=${workspace.id}`, {
          method: "POST",
          headers: { "x-vector-directory": test.directory, "content-type": "application/json" },
          body: JSON.stringify({ title: "workspace session" }),
        })
        const messages = yield* request(
          `${pathFor(SessionPaths.messages, { sessionID: created.id })}?workspace=${workspace.id}`,
          {
            headers: { "x-vector-directory": test.directory },
          },
        )

        expect(created).toMatchObject({ id: created.id, workspaceID: workspace.id })
        expect(messages.status).toBe(200)
        expect(yield* getWorkspaceID(created.id)).toEqual({ workspaceID: workspace.id })
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false, share: "disabled" } },
  )

  it.instance(
    "validates archived timestamp values",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* createSession({ title: "archived" })
        const body = JSON.stringify({ time: { archived: -1 } })

        const response = yield* request(pathFor(SessionPaths.update, { sessionID: session.id }), {
          method: "PATCH",
          headers,
          body,
        })
        expect(response.status).toBe(200)
        expect((yield* json<Session.Info>(response)).time.archived).toBe(-1)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "unarchives a session only when the archive time is set to null",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* createSession({ title: "archived" })
        const update = (body: unknown) =>
          requestJson<Session.Info>(pathFor(SessionPaths.update, { sessionID: session.id }), {
            method: "PATCH",
            headers,
            body: JSON.stringify(body),
          })
        const listed = Effect.map(
          requestJson<Session.Info[]>(
            `${ExperimentalPaths.session}?${new URLSearchParams({ directory: test.directory, archived: "false" })}`,
            { headers },
          ),
          (sessions) => sessions.map((item) => item.id),
        )

        expect((yield* update({ time: { archived: 5 } })).time.archived).toBe(5)
        expect(yield* listed).not.toContain(session.id)
        // Leaving the archive time out, or changing something else, keeps the session archived.
        expect((yield* update({ title: "renamed" })).time.archived).toBe(5)
        expect((yield* update({ time: {} })).time.archived).toBe(5)

        const unarchived = yield* update({ time: { archived: null } })
        expect(unarchived.title).toBe("renamed")
        expect(unarchived.time.archived).toBeUndefined()
        expect(
          (yield* requestJson<Session.Info>(pathFor(SessionPaths.get, { sessionID: session.id }), { headers })).time
            .archived,
        ).toBeUndefined()
        expect(yield* listed).toContain(session.id)
        // A later update that leaves the archive time out does not bring it back.
        expect((yield* update({ title: "renamed again" })).time.archived).toBeUndefined()
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "uses project-scoped path and directory precedence",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const currentDir = path.join(test.directory, "packages", "engine", "src")
        yield* Effect.promise(() => mkdir(currentDir, { recursive: true }))

        const store = yield* InstanceStore.Service
        const { pathSession, pathlessSession } = yield* store.provide(
          { directory: currentDir },
          Effect.gen(function* () {
            return {
              pathSession: yield* createSession(),
              pathlessSession: yield* createSession(),
            }
          }).pipe(Effect.provideService(TestInstance, { directory: currentDir })),
        )
        yield* clearSessionPath(pathlessSession.id)

        const query = new URLSearchParams({
          scope: "project",
          path: "packages/engine/src",
          directory: currentDir,
        })
        const headers = { "x-vector-directory": test.directory }
        const sessions = (yield* json<Session.Info[]>(
          yield* request(`${SessionPaths.list}?${query}`, { headers }),
        )).map((item) => item.id)

        expect(sessions).toContain(pathSession.id)
        expect(sessions).not.toContain(pathlessSession.id)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "lists sessions created through an equivalent directory hint",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const hint = test.directory + path.sep
        const headers = { "x-vector-directory": hint, "content-type": "application/json" }
        const created = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
          body: JSON.stringify({ title: "hinted" }),
        })

        const query = new URLSearchParams({ directory: hint, roots: "true" })
        const listed = yield* requestJson<Session.Info[]>(`${SessionPaths.list}?${query}`, { headers })
        expect(listed.map((item) => item.id)).toContain(created.id)

        const globalQuery = new URLSearchParams({ directory: hint })
        const global = yield* requestJson<Session.Info[]>(`${ExperimentalPaths.session}?${globalQuery}`, { headers })
        expect(global.map((item) => item.id)).toContain(created.id)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false, share: "disabled" } },
  )

  it.instance(
    "creates helper sessions over HTTP and lists them only when asked",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const launcher = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
          body: JSON.stringify({ title: "launcher" }),
        })
        const helper = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
          body: JSON.stringify({
            title: "Vectorscope review · uncommitted changes · review",
            parentID: launcher.id,
            internal: "vectorscope.review",
          }),
        })
        expect(helper).toMatchObject({ internal: "vectorscope.review", parentID: launcher.id })

        const ids = (query: Record<string, string>, route: string = SessionPaths.list) =>
          requestJson<Session.Info[]>(`${route}?${new URLSearchParams({ directory: test.directory, ...query })}`, {
            headers,
          }).pipe(Effect.map((list) => list.map((item) => item.id)))
        expect(yield* ids({})).not.toContain(helper.id)
        expect(yield* ids({ roots: "true" })).toEqual([launcher.id])
        expect(yield* ids({ search: "Vectorscope" })).toEqual([])
        expect(yield* ids({ search: "Vectorscope" }, ExperimentalPaths.session)).toEqual([])
        expect(yield* ids({ limit: "1" })).toEqual([launcher.id])
        expect(yield* ids({ limit: "1" }, ExperimentalPaths.session)).toEqual([launcher.id])
        expect(yield* ids({ internal: "true" })).toContain(helper.id)
        expect(yield* ids({}, ExperimentalPaths.session)).not.toContain(helper.id)
        expect(yield* ids({ internal: "true" }, ExperimentalPaths.session)).toContain(helper.id)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false, share: "disabled" } },
  )

  it.instance(
    "lists Windows sessions for equivalent directory spellings",
    () =>
      Effect.gen(function* () {
        if (process.platform !== "win32") return
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const created = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
          body: JSON.stringify({ title: "windows spelling" }),
        })

        const forwardSlashes = test.directory.replaceAll("\\", "/")
        const lowercaseDrive = test.directory.replace(/^[A-Z]:/, (drive) => drive.toLowerCase())
        const trailingSeparator = `${test.directory}\\`
        for (const spelling of [forwardSlashes, lowercaseDrive, trailingSeparator]) {
          const query = new URLSearchParams({ directory: spelling, roots: "true" })
          const listed = yield* requestJson<Session.Info[]>(`${SessionPaths.list}?${query}`, { headers })
          expect({ spelling, ids: listed.map((item) => item.id) }).toEqual({ spelling, ids: [created.id] })
        }
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false, share: "disabled" } },
    { timeout: 15000 },
  )

  it.instance(
    "lists Windows sessions created through the global worktree sentinel",
    () =>
      Effect.gen(function* () {
        if (process.platform !== "win32") return
        const globalWorktreeSentinel = "/"
        const headers = { "x-vector-directory": globalWorktreeSentinel, "content-type": "application/json" }
        const driveRootSession = yield* requestJson<Session.Info>(SessionPaths.create, {
          method: "POST",
          headers,
          body: JSON.stringify({ title: "created at drive root" }),
        })
        expect(driveRootSession.directory).toMatch(/^[A-Za-z]:\\$/)

        const query = new URLSearchParams({ directory: globalWorktreeSentinel, roots: "true" })
        const listed = yield* requestJson<Session.Info[]>(`${SessionPaths.list}?${query}`, { headers })
        expect(listed.map((item) => item.id)).toContain(driveRootSession.id)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false, share: "disabled" } },
    { timeout: 15000 },
  )

  it.instance(
    "serves paginated message link headers",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory }
        const session = yield* createSession({ title: "messages" })
        yield* createTextMessage(session.id, "first")
        yield* createTextMessage(session.id, "second")
        const route = `${pathFor(SessionPaths.messages, { sessionID: session.id })}?limit=1`

        const response = yield* request(route, { headers })

        expect(response.headers["x-next-cursor"]).toBeTruthy()
        expect(response.headers["link"]).toContain("limit=1")
        expect(response.headers["access-control-expose-headers"]?.toLowerCase()).toContain("x-next-cursor")
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "serves message mutation routes",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* createSession({ title: "messages" })
        const first = yield* createTextMessage(session.id, "first")
        const second = yield* createTextMessage(session.id, "second")

        const updated = yield* requestJson<SessionV1.Part>(
          pathFor(SessionPaths.updatePart, {
            sessionID: session.id,
            messageID: first.info.id,
            partID: first.part.id,
          }),
          {
            method: "PATCH",
            headers,
            body: JSON.stringify({ ...first.part, text: "updated" }),
          },
        )
        expect(updated).toMatchObject({ id: first.part.id, type: "text", text: "updated" })

        expect(
          yield* requestJson<boolean>(
            pathFor(SessionPaths.deletePart, {
              sessionID: session.id,
              messageID: first.info.id,
              partID: first.part.id,
            }),
            { method: "DELETE", headers },
          ),
        ).toBe(true)

        expect(
          yield* requestJson<boolean>(
            pathFor(SessionPaths.deleteMessage, { sessionID: session.id, messageID: second.info.id }),
            { method: "DELETE", headers },
          ),
        ).toBe(true)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "rejects part updates whose path and body ids disagree",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* createSession({ title: "part mismatch" })
        const message = yield* createTextMessage(session.id, "first")
        const response = yield* request(
          pathFor(SessionPaths.updatePart, {
            sessionID: session.id,
            messageID: message.info.id,
            partID: message.part.id,
          }),
          {
            method: "PATCH",
            headers,
            body: JSON.stringify({ ...message.part, id: PartID.ascending() }),
          },
        )

        expect(response.status).toBe(400)
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "names the files changed since an undo, and overwrites only the ones a request lists",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* Session.Service
        const snapshot = yield* Snapshot.Service
        const info = yield* createSession({ title: "undo" })
        const at = (name: string) => path.join(test.directory, name)
        const put = (files: Record<string, string>) =>
          Effect.promise(() => Promise.all(Object.entries(files).map((file) => Bun.write(at(file[0]), file[1]))))
        const texts = Effect.promise(() => Promise.all(["a.txt", "b.txt"].map((name) => Bun.file(at(name)).text())))
        const turn = Effect.fnUntraced(function* (files: Record<string, string>) {
          const message = yield* createTextMessage(info.id, "do it")
          const before = yield* snapshot.track()
          yield* put(files)
          yield* session.updatePart({
            id: PartID.ascending(),
            sessionID: info.id,
            messageID: message.info.id,
            type: "patch",
            ...(yield* snapshot.patch(before!)),
          })
          return message.info.id
        })
        const post = (route: string, body?: unknown) =>
          request(pathFor(route, { sessionID: info.id }), {
            method: "POST",
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          })
        const changed = (query = "") =>
          HttpClient.get(`${pathFor(SessionPaths.revertChanged, { sessionID: info.id })}${query}`, { headers }).pipe(
            Effect.flatMap(json<{ files: unknown[]; uncovered: boolean }>),
          )

        yield* put({ "a.txt": "a0", "b.txt": "b0" })
        const first = yield* turn({ "a.txt": "a1", "b.txt": "b1" })
        const second = yield* turn({ "a.txt": "a2", "b.txt": "b2" })
        expect(yield* changed()).toEqual({ files: [], uncovered: false })
        expect((yield* post(SessionPaths.revert, { messageID: second })).status).toBe(200)
        yield* put({ "a.txt": "by hand", "b.txt": "by hand" })
        const files = [
          { file: "a.txt", removed: false },
          { file: "b.txt", removed: false },
        ]
        expect(yield* changed()).toEqual({ files, uncovered: false })
        expect(yield* changed(`?messageID=${first}`)).toEqual({ files, uncovered: false })
        expect((yield* post(SessionPaths.revert, { messageID: first, overwrite: ["b.txt"] })).status).toBe(200)
        expect(yield* texts).toEqual(["by hand", "b0"])

        // A list that is none changes nothing, and neither does one that names other files.
        expect((yield* post(SessionPaths.unrevert, { overwrite: "b.txt" })).status).toBe(400)
        expect((yield* session.get(info.id)).revert?.messageID).toBe(first)
        yield* put({ "b.txt": "by hand" })
        const restored = yield* post(SessionPaths.unrevert, { overwrite: ["../b.txt", at("b.txt")] })
        expect(yield* json<Session.Info>(restored)).not.toHaveProperty("revert")
        expect(yield* texts).toEqual(["by hand", "by hand"])
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )

  it.instance(
    "serves remaining non-LLM session mutation routes",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const headers = { "x-vector-directory": test.directory, "content-type": "application/json" }
        const session = yield* createSession({ title: "remaining" })

        expect(
          yield* requestJson<Session.Info>(pathFor(SessionPaths.revert, { sessionID: session.id }), {
            method: "POST",
            headers,
            body: JSON.stringify({ messageID: MessageID.ascending() }),
          }),
        ).toMatchObject({ id: session.id })

        expect(
          yield* requestJson<Session.Info>(pathFor(SessionPaths.unrevert, { sessionID: session.id }), {
            method: "POST",
            headers,
          }),
        ).toMatchObject({ id: session.id })

        const permissionID = String(PermissionV1.ID.ascending())
        const permission = yield* request(
          pathFor(SessionPaths.permissions, {
            sessionID: session.id,
            permissionID,
          }),
          {
            method: "POST",
            headers,
            body: JSON.stringify({ response: "once" }),
          },
        )
        expect(permission.status).toBe(404)
        expect(yield* responseJson(permission)).toEqual({
          _tag: "PermissionNotFoundError",
          requestID: permissionID,
          message: `Permission request not found: ${permissionID}`,
        })
      }),
    { trusted: true, git: true, config: { formatter: false, lsp: false } },
  )
})
