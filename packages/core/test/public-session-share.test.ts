import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import path from "node:path"
import { Context, DateTime, Deferred, Effect, Exit, Fiber, Layer, Option, Schema } from "effect"
import { eq } from "drizzle-orm"
import { PublicSession } from "@vectordevai/schema/public-session"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { LayerNode } from "../src/effect/layer-node"
import { makeGlobalNode } from "../src/effect/app-node"
import { Database } from "../src/database/database"
import { EventV2 } from "../src/event"
import { EventTable } from "../src/event/sql"
import { FreeModels } from "../src/free-models"
import { PublicSessionShare } from "../src/public-session-share"
import { SessionArchive } from "../src/share/archive"
import { PublicSessionShareTable } from "../src/share/public.sql"
import { makeShareTransport, shareID } from "../src/share/transport"
import { SessionV1 } from "../src/v1/session"
import { SessionEvent } from "../src/session/event"
import { ModelV2 } from "../src/model"
import { ProviderV2 } from "../src/provider"
import { SessionMessage } from "../src/session/message"
import { SessionSchema } from "../src/session/schema"
import { SessionAudience } from "../src/session/audience"
import { SessionTable, SessionInputTable, SessionMessageTable, MessageTable, PartTable } from "../src/session/sql"
import { BrainSchema } from "../src/brain/schema"
import { AbsolutePath } from "../src/schema"
import { testEffect } from "./lib/effect"
import { tmpdir } from "./fixture/tmpdir"
import { adjust } from "effect/testing/TestClock"
import { ComputerScreenshots } from "../src/util/computer-screenshots"
import { ReviewSessionAdmission } from "../src/review/session-admission"
import { ZdrCopy } from "../src/zdr/copy"

const token = `vct_${Buffer.from(JSON.stringify({ sub: "synthetic-owner" })).toString("base64url")}.synthetic`
const source: PublicSession.Archive = {
  version: 1,
  engine: "v2",
  title: "Imported history",
  messages: [
    { id: "source-user", role: "user", createdAt: 1, parts: [{ type: "text", text: "Visible question" }] },
    {
      id: "source-assistant",
      role: "assistant",
      createdAt: 2,
      parts: [
        {
          type: "tool",
          name: "bash",
          callID: "source-call",
          status: "interrupted",
          input: "touch NEVER_EXECUTE",
          output: "Visible output",
        },
      ],
    },
  ],
}

function remoteFixture() {
  const snapshots = new Map<string, PublicSession.Snapshot>()
  const tombstones = new Set<string>()
  const requests: { method: string; id: string; body?: unknown }[] = []
  const state = {
    loseCreate: false,
    // A faulty service: it says a one-time copy follows the conversation.
    claimUpdates: false,
    rejectCreate: false,
    rejectDelete: false,
    loseDelete: false,
    rejectUpdate: false,
    holdCreate: undefined as Promise<void> | undefined,
    createStarted: undefined as (() => void) | undefined,
    holdUpdate: undefined as Promise<void> | undefined,
    updateStarted: undefined as (() => void) | undefined,
  }
  const request = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      const method = init?.method ?? "GET"
      const value = init?.body ? JSON.parse(String(init.body)) : undefined
      const id = url.pathname.split("/").at(-1) === "shares" ? value.id : url.pathname.split("/").at(-1)!
      requests.push({ method, id, body: value })
      if (method === "DELETE") {
        if (state.rejectDelete) return new Response("unavailable", { status: 503 })
        snapshots.delete(id)
        tombstones.add(id)
        if (state.loseDelete) {
          state.loseDelete = false
          throw new Error("synthetic lost response")
        }
        return new Response(null, { status: 204 })
      }
      if (tombstones.has(id)) return new Response("removed", { status: method === "GET" ? 404 : 409 })
      if (method === "GET")
        return snapshots.has(id) ? Response.json(snapshots.get(id)) : new Response("missing", { status: 404 })
      if (method === "POST") {
        if (state.rejectCreate) return new Response("unavailable", { status: 503 })
        const archive = Schema.decodeUnknownSync(PublicSession.Create)(value)
        const existing = snapshots.get(id)
        const saved = existing ?? {
          id,
          url: `https://vectordev.ai/s/${id}`,
          expiresAt: archive.expiresAt,
          updatedAt: Date.now(),
          revision: 0,
          updates: archive.consent.updates || state.claimUpdates,
          archive: archive.archive,
        }
        snapshots.set(id, saved)
        state.createStarted?.()
        await state.holdCreate
        if (state.loseCreate) {
          state.loseCreate = false
          throw new Error("synthetic lost response")
        }
        const { archive: _, ...info } = saved
        return Response.json(info)
      }
      if (state.rejectUpdate) return new Response("unavailable", { status: 503 })
      const update = Schema.decodeUnknownSync(PublicSession.Update)(value)
      const current = snapshots.get(id)
      if (!current || update.revision !== current.revision) return new Response("conflict", { status: 409 })
      const saved = { ...current, revision: current.revision + 1, updatedAt: Date.now(), archive: update.archive }
      snapshots.set(id, saved)
      state.updateStarted?.()
      await state.holdUpdate
      const { archive: _, ...info } = saved
      return Response.json(info)
    },
    { preconnect: fetch.preconnect },
  )
  return { snapshots, tombstones, requests, state, fetch: request }
}
class Remote extends Context.Service<Remote, ReturnType<typeof remoteFixture>>()("test/PublicShareRemote") {}
const remoteLayer = Layer.sync(Remote, remoteFixture)
const remoteNode = makeGlobalNode({ service: Remote, layer: remoteLayer, deps: [] })
const sharing = Layer.unwrap(Effect.map(Remote, (remote) => PublicSessionShare.layerWith({ fetch: remote.fetch })))
const sharingNode = makeGlobalNode({
  service: PublicSessionShare.Service,
  layer: sharing,
  deps: [Database.node, SessionArchive.node, EventV2.node, FreeModels.credentialsNode, remoteNode],
})
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      PublicSessionShare.node,
      SessionArchive.node,
      Database.node,
      EventV2.node,
      FreeModels.credentialsNode,
      remoteNode,
    ]),
    [
      [PublicSessionShare.node, sharingNode],
      [FreeModels.credentialsNode, Layer.succeed(FreeModels.CredentialsService, { get: () => Effect.succeed(token) })],
    ],
  ),
)
const restarted = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([SessionArchive.node, Database.node, EventV2.node, FreeModels.credentialsNode, remoteNode]),
    [[FreeModels.credentialsNode, Layer.succeed(FreeModels.CredentialsService, { get: () => Effect.succeed(token) })]],
  ),
)

const setup = Effect.gen(function* () {
  const archives = yield* SessionArchive.Service
  return yield* archives.import({ archive: source, location: { directory: AbsolutePath.make("/tmp") } })
})
const ownerSetup = (engine: "v1" | "v2" = "v2") =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const id = SessionSchema.ID.create()
    const info = {
      id,
      projectID: "global",
      title: "Owner history",
      time: { created: 1, updated: 2 },
    }
    const messages = ["Owner question", "Owner follow-up"].map((text, index) => ({
      id: SessionMessage.ID.create(),
      text,
      time: { created: index + 1 },
    }))
    return yield* archives.import({
      archive:
        engine === "v2"
          ? {
              format: "vector-session",
              version: 1,
              engine,
              info: {
                ...info,
                cost: 0,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                location: { directory: "/tmp" },
              },
              messages: messages.map((message) => ({ ...message, type: "user" })),
            }
          : {
              info: { ...info, slug: "owner-fixture", directory: "/tmp", version: "fixture" },
              messages: messages.map((message) => ({
                info: {
                  id: message.id,
                  sessionID: id,
                  role: "user",
                  time: message.time,
                  agent: "build",
                  model: { providerID: "vector", modelID: "fixture" },
                },
                parts: [
                  {
                    id: SessionV1.PartID.ascending(),
                    messageID: message.id,
                    sessionID: id,
                    type: "text",
                    text: message.text,
                  },
                ],
              })),
            },
      location: { directory: AbsolutePath.make("/tmp") },
    })
  })
const consent = { version: 1, public: true, updates: true } as const
const reviewHash = (archive: PublicSession.Archive) =>
  createHash("sha256").update(JSON.stringify(archive)).digest("hex")
const shareRow = (sessionID: SessionSchema.ID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    return yield* db
      .select()
      .from(PublicSessionShareTable)
      .where(eq(PublicSessionShareTable.session_id, sessionID))
      .get()
      .pipe(Effect.orDie)
  })
const publish = (sessionID: SessionSchema.ID, updates = true) => ({
  sessionID,
  consent: { ...consent, updates },
  expiresAt: Date.now() + 60_000,
})
const edit = (sessionID: SessionSchema.ID, text = "New visible question") =>
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    yield* events.publish(SessionEvent.MessageImported, {
      sessionID,
      timestamp: DateTime.makeUnsafe(3),
      message: SessionMessage.User.make({
        id: SessionMessage.ID.create(),
        type: "user",
        text,
        time: { created: DateTime.makeUnsafe(3) },
      }),
    })
  })

// Waits for background work driven by real promises (the fake service) after the test clock moved.
const until = <R>(done: Effect.Effect<boolean, never, R>) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 500 && !(yield* done); attempt++)
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 1)))
    expect(yield* done).toBe(true)
  })
// Runs an armed effect just before the next UPDATE statement built through this database executes, so another
// writer can land between a reader's SELECT and its guarded UPDATE, as a second process can.
function beforeNextUpdate(db: Database.Interface["db"]) {
  const hook: { before?: Effect.Effect<void> } = {}
  const delayed = (builder: object): object =>
    new Proxy(builder, {
      get(target, key) {
        const member: unknown = Reflect.get(target, key, target)
        if (typeof member !== "function") return member
        return (...args: unknown[]) => {
          const result: unknown = member.apply(target, args)
          const before = hook.before
          if (key === "get" && before && Effect.isEffect(result)) {
            hook.before = undefined
            return Effect.andThen(before, result)
          }
          return typeof result === "object" && result !== null ? delayed(result) : result
        }
      },
    })
  return {
    db: new Proxy(db, {
      get(target, key) {
        const member: unknown = Reflect.get(target, key, target)
        if (typeof member !== "function") return member
        if (key !== "update") return member.bind(target)
        return (...args: unknown[]) => {
          const builder: unknown = member.apply(target, args)
          return typeof builder === "object" && builder !== null ? delayed(builder) : builder
        }
      },
    }),
    arm: (before: Effect.Effect<void>) => {
      hook.before = before
    },
  }
}

const screenshot =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="
const ordinaryAttachment = "data:text/plain;base64,b3JkaW5hcnktYXR0YWNobWVudA=="
const screenshotSession = Effect.fn("PublicShareTest.screenshotSession")(function* (engine: "v1" | "v2") {
  const archives = yield* SessionArchive.Service
  const session = yield* archives.import({
    archive: source,
    targetEngine: engine,
    location: { directory: AbsolutePath.make("/tmp") },
  })
  const original = yield* archives.export(session)
  if ("engine" in original) {
    const local: SessionArchive.Native = {
      ...original,
      messages: original.messages.map((message) =>
        message.type !== "assistant"
          ? message
          : {
              ...message,
              content: [
                ...message.content,
                ...["computer", "read"].map((name) => {
                  const file = {
                    uri: name === "computer" ? screenshot : ordinaryAttachment,
                    mime: name === "computer" ? "image/png" : "text/plain",
                    name: name === "computer" ? "screen.png" : "ordinary.txt",
                  }
                  return SessionMessage.AssistantTool.make({
                    type: "tool",
                    id: `${name}-screenshot-fixture`,
                    name,
                    time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
                    state: {
                      status: "completed",
                      input: { action: "read_ui" },
                      structured: { action: "read_ui" },
                      attachments: [file],
                      content: [
                        { type: "text", text: `${name} completed` },
                        { type: "file", ...file },
                      ],
                    },
                  })
                }),
              ],
            },
      ),
    }
    return yield* archives.import({
      archive: Schema.encodeSync(SessionArchive.Native)(local),
      location: { directory: AbsolutePath.make("/tmp") },
    })
  }
  const local: SessionArchive.Legacy = {
    ...original,
    messages: original.messages.map((message) =>
      message.info.role !== "assistant"
        ? message
        : {
            ...message,
            parts: [
              ...message.parts,
              ...["computer", "read"].map((tool): SessionV1.ToolPart => {
                const base = { sessionID: session.sessionID, messageID: message.info.id }
                return {
                  ...base,
                  id: SessionV1.PartID.ascending(),
                  type: "tool",
                  tool,
                  callID: `${tool}-screenshot-fixture`,
                  state: {
                    status: "completed",
                    input: { action: "read_ui" },
                    output: `${tool} completed`,
                    title: tool,
                    metadata: { action: "read_ui" },
                    time: { start: 1, end: 2 },
                    attachments: [
                      {
                        ...base,
                        id: SessionV1.PartID.ascending(),
                        type: "file",
                        mime: tool === "computer" ? "image/png" : "text/plain",
                        filename: tool === "computer" ? "screen.png" : "ordinary.txt",
                        url: tool === "computer" ? screenshot : ordinaryAttachment,
                      },
                    ],
                  },
                }
              }),
            ],
          },
    ),
  }
  return yield* archives.import({ archive: local, location: { directory: AbsolutePath.make("/tmp") } })
})

it.effect("default exports remove computer screenshots while retaining ordinary tool attachments", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    for (const engine of ["v1", "v2"] as const) {
      const session = yield* screenshotSession(engine)
      const exported = yield* archives.export(session)
      expect(JSON.stringify(exported)).not.toContain(screenshot)
      expect(JSON.stringify(exported)).toContain(ordinaryAttachment)
      expect(JSON.stringify(exported)).toContain("computer completed")
      expect(JSON.stringify(exported)).toContain("read_ui")
      const preview = yield* archives.preview(session)
      expect(JSON.stringify(preview)).not.toContain(screenshot)
      expect(JSON.stringify(preview)).not.toContain(ordinaryAttachment)
      expect(JSON.stringify(preview)).toContain("computer completed")
    }
  }),
)

it.effect("an imported plan keeps its steps and not the file the original was copied to", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const source = yield* screenshotSession("v1")
    const exported = JSON.parse(JSON.stringify(yield* archives.export(source)))
    const metadata = { plan: { version: "plan_1" }, file: ".vector/plans/2026-12-24-a-plan.md" }
    const parts = exported.messages.flatMap((message: { parts: { type: string; tool?: string }[] }) => message.parts)
    const tools = parts.filter((part: { type: string }) => part.type === "tool")
    tools[0].tool = "plan_write"
    tools[0].state.metadata = metadata
    tools[1].state.metadata = metadata
    const copy = yield* archives.import({
      archive: exported,
      location: { directory: AbsolutePath.make("/tmp") },
    })
    const again = JSON.parse(JSON.stringify(yield* archives.export(copy)))
    const read = again.messages
      .flatMap((message: { parts: { type: string; tool?: string; state?: { metadata: unknown } }[] }) => message.parts)
      .filter((part: { type: string }) => part.type === "tool")
      .map((part: { tool: string; state: { metadata: unknown } }) => [part.tool, part.state.metadata])
    expect(read).toEqual([
      ["plan_write", { plan: metadata.plan }],
      ["read", metadata],
    ])
  }),
)

it.effect("an export and a public share hold no words of memory, also of a session an earlier version saved", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const old = JSON.parse(JSON.stringify(yield* archives.export(yield* screenshotSession("v1"))))
    const tools = old.messages
      .flatMap((message: { parts: { type: string }[] }) => message.parts)
      .filter((part: { type: string }) => part.type === "tool")
    tools[0].tool = "memory"
    tools[0].state = {
      ...tools[0].state,
      input: { action: "search", text: "invoices" },
      output: "[m3k2a7] lesson: The kestrel service numbers invoices.",
      metadata: { action: "search", result: "1" },
    }
    tools[1].tool = "memory"
    tools[1].state = {
      ...tools[1].state,
      input: { action: "add", text: "Ask kestrel first." },
      output: "Saved as m9b8c7, in use from the next request.",
      metadata: {
        action: "add",
        result: "added",
        id: "m9b8c7",
        learned: { scope: "repository", text: "Ask kestrel first." },
      },
    }
    const session = yield* archives.import({ archive: old, location: { directory: AbsolutePath.make("/tmp") } })
    const sent = JSON.stringify([yield* archives.export(session), yield* archives.preview(session)])
    expect(sent).not.toContain("kestrel")
    expect(sent.split("[m3k2a7] (repository memory)")).toHaveLength(3)
    expect(sent).toContain("[m9b8c7] (repository memory)")
  }),
)

it.effect("explicit screenshot export and manual publication include only completed computer images", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    for (const engine of ["v1", "v2"] as const) {
      const session = yield* screenshotSession(engine)
      const exported = yield* archives.export({ ...session, includeScreenshots: true })
      expect(JSON.stringify(exported)).toContain(screenshot)
      expect(JSON.stringify(exported)).toContain(ordinaryAttachment)
      const preview = yield* shares.preview({ ...session, includeScreenshots: true })
      const computer = preview.messages
        .flatMap((message) => message.parts)
        .find((part) => part.type === "tool" && part.name === "computer")
      expect(computer).toMatchObject({
        type: "tool",
        name: "computer",
        screenshots: [{ name: "screen.png", mediaType: "image/png", url: screenshot }],
      })
      if (computer?.type !== "tool") return yield* Effect.die("Missing completed computer tool")
      expect(computer.screenshots).toHaveLength(1)
      expect(JSON.stringify(preview)).not.toContain(ordinaryAttachment)
      const info = yield* shares.publish({
        ...publish(session.sessionID, false),
        includeScreenshots: true,
        previewHash: createHash("sha256").update(JSON.stringify(preview)).digest("hex"),
      })
      expect(JSON.stringify(remote.snapshots.get(info.id)?.archive)).toContain(screenshot)
      expect(remote.requests.filter((request) => request.id === info.id).map((request) => request.method)).toEqual([
        "POST",
      ])
      // Exporting an opted-in copy must not change future defaults or remove the original local screenshot.
      expect(JSON.stringify(yield* archives.export(session))).not.toContain(screenshot)
      expect(JSON.stringify(yield* archives.export({ ...session, includeScreenshots: true }))).toContain(screenshot)
      expect(JSON.stringify(SessionArchive.publicArchive(exported))).not.toContain(screenshot)
      expect(JSON.stringify(SessionArchive.publicArchive(exported, { includeScreenshots: true }))).toContain(screenshot)
    }
  }),
)

it.effect("manual publication omits computer screenshots unless that share explicitly opts in", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    for (const engine of ["v1", "v2"] as const) {
      const session = yield* screenshotSession(engine)
      const preview = yield* shares.preview(session)
      const info = yield* shares.publish({
        ...publish(session.sessionID, false),
        previewHash: createHash("sha256").update(JSON.stringify(preview)).digest("hex"),
      })
      expect(JSON.stringify(remote.snapshots.get(info.id)?.archive)).not.toContain(screenshot)
      expect(JSON.stringify(remote.requests.filter((request) => request.id === info.id))).not.toContain(screenshot)
    }
  }),
)

it.effect("auto-shares and live updates strip computer screenshots; includeScreenshots is honoured", () =>
  Effect.gen(function* () {
    const session = yield* screenshotSession("v2")
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const manual = yield* shares.publish({
      ...publish(session.sessionID),
      includeScreenshots: true,
      previewHash: reviewHash(yield* shares.preview({ ...session, includeScreenshots: true })),
      remember: true,
    })
    expect(JSON.stringify(remote.snapshots.get(manual.id)?.archive)).toContain(screenshot)
    expect(remote.requests.filter((request) => request.id === manual.id).map((request) => request.method)).toEqual([
      "POST",
    ])
    yield* edit(session.sessionID)
    yield* shares.flush(session.sessionID)
    expect(JSON.stringify(remote.snapshots.get(manual.id)?.archive)).not.toContain(screenshot)
    expect(JSON.stringify(remote.snapshots.get(manual.id)?.archive)).toContain("computer completed")
    const updates = remote.requests.filter((request) => request.id === manual.id && request.method === "PUT")
    expect(updates).toHaveLength(1)
    expect(JSON.stringify(updates)).not.toContain(screenshot)

    const next = yield* screenshotSession("v2")
    const automatic = yield* shares.auto({ ...next, includeScreenshots: true })
    expect(automatic).toBeDefined()
    if (!automatic) return yield* Effect.die("Expected remembered automatic share consent")
    expect(JSON.stringify(remote.snapshots.get(automatic.id)?.archive)).not.toContain(screenshot)
    expect(JSON.stringify(remote.requests.filter((request) => request.id === automatic.id))).not.toContain(screenshot)
    // A prior manual selection is neither remembered for a new share nor used by a later live update.
    const later = yield* screenshotSession("v2")
    const ordinary = yield* shares.publish(publish(later.sessionID))
    expect(JSON.stringify(remote.snapshots.get(ordinary.id)?.archive)).not.toContain(screenshot)
  }),
)

it.effect(
  "a manual retry withdraws an unconfirmed creation instead of resending its archive or screenshot choice",
  () =>
    Effect.gen(function* () {
      const shares = yield* PublicSessionShare.Service
      const remote = yield* Remote
      const { db } = yield* Database.Service
      const published = () => JSON.stringify([...remote.snapshots.values()])

      // An opted-in publication the service never stored, retried without screenshots.
      const rejected = yield* screenshotSession("v2")
      const withScreens = yield* shares.preview({ ...rejected, includeScreenshots: true })
      const without = yield* shares.preview(rejected)
      remote.state.rejectCreate = true
      const failed = yield* shares
        .publish({
          ...publish(rejected.sessionID, false),
          includeScreenshots: true,
          previewHash: reviewHash(withScreens),
        })
        .pipe(Effect.flip)
      expect(failed.code).toBe("UNAVAILABLE")
      const first = yield* shareRow(rejected.sessionID)
      expect(first?.state).toBe("creating")
      remote.state.rejectCreate = false
      const sent = remote.requests.length
      // The opted-in review cannot publish a request without screenshots, and the earlier archive is never resent.
      const stale = yield* shares
        .publish({ ...publish(rejected.sessionID, false), previewHash: reviewHash(withScreens) })
        .pipe(Effect.flip)
      expect(stale.code).toBe("CONFLICT")
      expect(remote.requests.slice(sent).map((request) => [request.method, request.id])).toEqual([
        ["DELETE", first!.id],
      ])
      expect(yield* shareRow(rejected.sessionID)).toBeUndefined()
      const text = yield* shares.publish({ ...publish(rejected.sessionID, false), previewHash: reviewHash(without) })
      expect(text.id).not.toBe(first!.id)
      expect(remote.snapshots.get(text.id)?.archive).toEqual(without)
      expect(JSON.stringify(remote.requests.slice(sent))).not.toContain(screenshot)
      expect(JSON.stringify((yield* shareRow(rejected.sessionID))?.initial_archive ?? null)).not.toContain(screenshot)

      // An opted-in copy the service stored although its acknowledgement was lost: a retry without screenshots removes
      // it rather than reporting a text-only share while the screenshots stay public.
      const lost = yield* screenshotSession("v2")
      remote.state.loseCreate = true
      yield* shares
        .publish({
          ...publish(lost.sessionID, false),
          includeScreenshots: true,
          previewHash: reviewHash(yield* shares.preview({ ...lost, includeScreenshots: true })),
        })
        .pipe(Effect.flip)
      const stored = yield* shareRow(lost.sessionID)
      expect(JSON.stringify(remote.snapshots.get(stored!.id)?.archive)).toContain(screenshot)
      // The local record is the only way to remove that copy, so it stays until the service confirms the removal.
      remote.state.rejectDelete = true
      const refused = yield* shares
        .publish({ ...publish(lost.sessionID, false), previewHash: reviewHash(yield* shares.preview(lost)) })
        .pipe(Effect.flip)
      expect(refused.code).toBe("UNAVAILABLE")
      expect(yield* shareRow(lost.sessionID)).toMatchObject({
        id: stored!.id,
        secret: stored!.secret,
        state: "deleting",
      })
      expect(JSON.stringify(remote.snapshots.get(stored!.id)?.archive)).toContain(screenshot)
      remote.state.rejectDelete = false
      const retried = yield* shares.publish({
        ...publish(lost.sessionID, false),
        previewHash: reviewHash(yield* shares.preview(lost)),
      })
      expect(retried.id).not.toBe(stored!.id)
      expect(remote.snapshots.has(stored!.id)).toBe(false)
      expect(remote.tombstones.has(stored!.id)).toBe(true)
      expect(published()).not.toContain(screenshot)

      // The reverse: a text-only attempt, now past its expiry, then an explicit opt-in publishes the reviewed images.
      const plain = yield* screenshotSession("v1")
      remote.state.rejectCreate = true
      yield* shares
        .publish({ ...publish(plain.sessionID, false), previewHash: reviewHash(yield* shares.preview(plain)) })
        .pipe(Effect.flip)
      remote.state.rejectCreate = false
      yield* db
        .update(PublicSessionShareTable)
        .set({ expires_at: Date.now() - 1 })
        .where(eq(PublicSessionShareTable.session_id, plain.sessionID))
        .run()
        .pipe(Effect.orDie)
      const reviewed = yield* shares.preview({ ...plain, includeScreenshots: true })
      expect(JSON.stringify(reviewed)).toContain(screenshot)
      const images = yield* shares.publish({
        ...publish(plain.sessionID, false),
        includeScreenshots: true,
        previewHash: reviewHash(reviewed),
      })
      expect(remote.snapshots.get(images.id)?.archive).toEqual(reviewed)
    }),
)

it.effect("a publication never reports a share confirmed meanwhile as its own", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const session = yield* screenshotSession("v2")
    remote.state.rejectCreate = true
    const failed = yield* shares
      .publish({
        ...publish(session.sessionID),
        includeScreenshots: true,
        previewHash: reviewHash(yield* shares.preview({ ...session, includeScreenshots: true })),
      })
      .pipe(Effect.flip)
    expect(failed.code).toBe("UNAVAILABLE")
    remote.state.rejectCreate = false
    // An explicit flush through the share routes (another process, for example) completes this attempt.
    const confirmed = yield* shares.flush(session.sessionID)
    expect(JSON.stringify(remote.snapshots.get(confirmed.id)?.archive)).toContain(screenshot)
    const sent = remote.requests.length
    // A text-only request reviewed meanwhile must not be told that the copy with screenshots is its new share.
    const text = yield* shares
      .publish({ ...publish(session.sessionID, false), previewHash: reviewHash(yield* shares.preview(session)) })
      .pipe(Effect.flip)
    expect(text.code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(sent)
    expect(yield* shareRow(session.sessionID)).toMatchObject({ id: confirmed.id, state: "active" })

    // The live-update queue completes a failed text-only attempt with future updates in the background.
    const plain = yield* screenshotSession("v2")
    remote.state.rejectCreate = true
    yield* shares
      .publish({ ...publish(plain.sessionID), previewHash: reviewHash(yield* shares.preview(plain)) })
      .pipe(Effect.flip)
    remote.state.rejectCreate = false
    yield* edit(plain.sessionID)
    yield* adjust("1 second")
    yield* until(shareRow(plain.sessionID).pipe(Effect.map((row) => row?.state === "active")))
    const background = yield* shareRow(plain.sessionID)
    expect(JSON.stringify(remote.snapshots.get(background!.id)?.archive)).not.toContain(screenshot)
    // A session update written from a stale read can clear the session's share field, which the dialogs' refresh reads.
    const { db } = yield* Database.Service
    const sessionShare = () =>
      db
        .select()
        .from(SessionTable)
        .where(eq(SessionTable.id, plain.sessionID))
        .get()
        .pipe(
          Effect.orDie,
          Effect.map((row) => row?.share_info?.id),
        )
    yield* db
      .update(SessionTable)
      .set({ share_info: null })
      .where(eq(SessionTable.id, plain.sessionID))
      .run()
      .pipe(Effect.orDie)
    expect(yield* sessionShare()).toBeUndefined()
    const before = remote.requests.length
    const images = yield* shares
      .publish({
        ...publish(plain.sessionID),
        includeScreenshots: true,
        previewHash: reviewHash(yield* shares.preview({ ...plain, includeScreenshots: true })),
      })
      .pipe(Effect.flip)
    expect(images.code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(before)
    // The refusal restates the share, so the promised refresh shows its link and Unshare instead of looping.
    expect(yield* sessionShare()).toBe(background!.id)
  }),
)

it.effect("the live-update queue withdraws an unconfirmed opted-in attempt instead of publishing its screenshots", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    // A create the service refused, and one it stored although its acknowledgement was lost. Either way the dialog said
    // the publication failed, so a later background step must not make the screenshots public.
    for (const failure of ["rejectCreate", "loseCreate"] as const) {
      const session = yield* screenshotSession("v2")
      remote.state[failure] = true
      const failed = yield* shares
        .publish({
          ...publish(session.sessionID),
          includeScreenshots: true,
          previewHash: reviewHash(yield* shares.preview({ ...session, includeScreenshots: true })),
        })
        .pipe(Effect.flip)
      expect(failed.code).toBe("UNAVAILABLE")
      remote.state.rejectCreate = false
      const attempt = yield* shareRow(session.sessionID)
      expect(JSON.stringify(attempt?.initial_archive)).toContain(screenshot)
      const sent = remote.requests.length
      yield* edit(session.sessionID)
      yield* adjust("1 second")
      yield* until(shareRow(session.sessionID).pipe(Effect.map((row) => row === undefined)))
      expect(remote.requests.slice(sent).map((request) => [request.method, request.id])).toEqual([
        ["DELETE", attempt!.id],
      ])
      expect(remote.snapshots.has(attempt!.id)).toBe(false)
      expect(remote.tombstones.has(attempt!.id)).toBe(true)
    }
    expect(JSON.stringify([...remote.snapshots.values()])).not.toContain(screenshot)
  }),
)

it.effect("an attempt another service instance withdraws cannot be confirmed by its delayed create", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const first = yield* PublicSessionShare.Service
    const second = Context.get(
      yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
      PublicSessionShare.Service,
    )
    const review = () => first.preview(session).pipe(Effect.map(reviewHash))
    remote.state.rejectCreate = true
    yield* first.publish({ ...publish(session.sessionID), previewHash: yield* review() }).pipe(Effect.flip)
    remote.state.rejectCreate = false
    const attempt = yield* shareRow(session.sessionID)
    // The first instance (for example the desktop engine) resends the attempt, and its create is held in flight.
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    remote.state.createStarted = started.resolve
    remote.state.holdCreate = release.promise
    const pending = yield* first.flush(session.sessionID).pipe(Effect.flip, Effect.forkChild)
    yield* Effect.promise(() => started.promise)
    remote.state.createStarted = undefined
    remote.state.holdCreate = undefined
    // Another instance (for example a CLI) publishes meanwhile: it withdraws the attempt and publishes afresh.
    const fresh = yield* second.publish({ ...publish(session.sessionID), previewHash: yield* review() })
    release.resolve()
    expect((yield* Fiber.join(pending)).code).toBe("CONFLICT")
    expect(fresh.id).not.toBe(attempt!.id)
    expect(remote.tombstones.has(attempt!.id)).toBe(true)
    expect(remote.snapshots.has(attempt!.id)).toBe(false)
    expect(yield* db.select().from(PublicSessionShareTable).all().pipe(Effect.orDie)).toMatchObject([
      { id: fresh.id, state: "active" },
    ])
  }),
)

it.effect("a share another service instance confirms after a publication read it is never withdrawn", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const remote = yield* Remote
    const database = yield* Database.Service
    const first = yield* PublicSessionShare.Service
    const review = () => first.preview(session).pipe(Effect.map(reviewHash))
    remote.state.rejectCreate = true
    yield* first.publish({ ...publish(session.sessionID), previewHash: yield* review() }).pipe(Effect.flip)
    remote.state.rejectCreate = false
    const attempt = yield* shareRow(session.sessionID)
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    remote.state.createStarted = started.resolve
    remote.state.holdCreate = release.promise
    const pending = yield* first.flush(session.sessionID).pipe(Effect.forkChild)
    yield* Effect.promise(() => started.promise)
    remote.state.createStarted = undefined
    remote.state.holdCreate = undefined
    // The second instance reads the attempt as unconfirmed; the first confirms it before the second marks it, as a
    // second process can between those two statements.
    const raced = beforeNextUpdate(database.db)
    const second = Context.get(
      yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })).pipe(
        Effect.provideService(Database.Service, { db: raced.db }),
      ),
      PublicSessionShare.Service,
    )
    raced.arm(
      Effect.sync(() => release.resolve()).pipe(Effect.andThen(Fiber.join(pending)), Effect.asVoid, Effect.orDie),
    )
    const sent = remote.requests.length
    const refused = yield* second
      .publish({ ...publish(session.sessionID), previewHash: yield* review() })
      .pipe(Effect.flip)
    expect(refused.code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(sent)
    expect(yield* shareRow(session.sessionID)).toMatchObject({ id: attempt!.id, state: "active" })
    expect(remote.snapshots.has(attempt!.id)).toBe(true)
    expect(remote.tombstones.has(attempt!.id)).toBe(false)
  }),
)

it.effect("an unreviewed publication of a shared session keeps receiving that share", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    // `vector run --share` publishes without a review, then again for `--continue` or `--session`.
    const first = yield* setup
    const shared = yield* shares.publish({ ...publish(first.sessionID), remember: true })
    expect(yield* shares.publish(publish(first.sessionID))).toMatchObject({ id: shared.id })
    yield* edit(first.sessionID)
    expect(yield* shares.publish(publish(first.sessionID))).toMatchObject({ id: shared.id, revision: 1 })
    expect(remote.requests.map((request) => request.method)).toEqual(["POST", "PUT"])

    // With remembered consent, creating the session already shares it before `--share` publishes.
    const next = yield* setup
    const automatic = yield* shares.auto(next)
    if (!automatic) return yield* Effect.die("Expected remembered automatic share consent")
    expect(yield* shares.publish(publish(next.sessionID))).toMatchObject({ id: automatic.id })
    expect(remote.requests.map((request) => request.method)).toEqual(["POST", "PUT", "POST"])
    // A dialog's reviewed request still never reports that share as its own.
    const reviewed = yield* shares
      .publish({ ...publish(next.sessionID), previewHash: reviewHash(yield* shares.preview(next)) })
      .pipe(Effect.flip)
    expect(reviewed.code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(3)
  }),
)

it.effect("a withdrawal whose removal answer is lost never re-creates the attempt", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const session = yield* setup
    const review = () => shares.preview(session).pipe(Effect.map(reviewHash))
    remote.state.rejectCreate = true
    yield* shares.publish({ ...publish(session.sessionID), previewHash: yield* review() }).pipe(Effect.flip)
    remote.state.rejectCreate = false
    const attempt = yield* shareRow(session.sessionID)
    expect(attempt?.state).toBe("creating")
    // The service applies the removal, but its answer never arrives.
    remote.state.loseDelete = true
    const lost = yield* shares
      .publish({ ...publish(session.sessionID), previewHash: yield* review() })
      .pipe(Effect.flip)
    expect(lost.code).toBe("UNAVAILABLE")
    expect(remote.tombstones.has(attempt!.id)).toBe(true)
    expect(yield* shareRow(session.sessionID)).toMatchObject({ id: attempt!.id, state: "deleting" })
    // Later transcript events must not resend the withdrawn attempt (each create would spend the daily quota).
    const sent = remote.requests.length
    yield* edit(session.sessionID)
    yield* adjust("10 seconds")
    expect(remote.requests).toHaveLength(sent)
    expect((yield* shares.flush(session.sessionID).pipe(Effect.flip)).code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(sent)
    // The next publication completes the removal and publishes under a new identity.
    const fresh = yield* shares.publish({ ...publish(session.sessionID), previewHash: yield* review() })
    expect(remote.requests.slice(sent).map((request) => [request.method, request.id])).toEqual([
      ["DELETE", attempt!.id],
      ["POST", fresh.id],
    ])
    expect(fresh.id).not.toBe(attempt!.id)
    expect(yield* shareRow(session.sessionID)).toMatchObject({ id: fresh.id, state: "active" })
  }),
)

it.effect("an opted-in publication with future updates must still match its review", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const session = yield* screenshotSession("v2")
    const reviewed = yield* shares.preview({ ...session, includeScreenshots: true })
    const plain = yield* shares.preview(session)
    yield* edit(session.sessionID)
    // The transcript changed after the review, so its capture may hold screenshots nobody reviewed.
    for (const previewHash of [reviewHash(reviewed), undefined]) {
      const error = yield* shares
        .publish({ ...publish(session.sessionID), includeScreenshots: true, previewHash })
        .pipe(Effect.flip)
      expect(error.code).toBe("CONFLICT")
    }
    expect(remote.requests).toHaveLength(0)
    expect(yield* shareRow(session.sessionID)).toBeUndefined()
    // Without screenshots, consent to future updates still covers text added after the review.
    const text = yield* shares.publish({ ...publish(session.sessionID), previewHash: reviewHash(plain) })
    expect(JSON.stringify(remote.snapshots.get(text.id)?.archive)).toContain("New visible question")
    expect(JSON.stringify(remote.snapshots.get(text.id)?.archive)).not.toContain(screenshot)
  }),
)

it.effect("the share review refuses an opted-in copy too large to publish; local preview does not", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const archives = yield* SessionArchive.Service
    const local = yield* archives.export({ ...(yield* screenshotSession("v2")), includeScreenshots: true })
    if (!("engine" in local)) return yield* Effect.die("Expected a native archive")
    // One retained screenshot within the per-image limit, but larger than a public copy may be.
    const large = `data:image/png;base64,${"A".repeat(PublicSession.MAX_BYTES - 100)}`
    const session = yield* archives.import({
      archive: Schema.encodeSync(SessionArchive.Native)({
        ...local,
        messages: local.messages.map((message) =>
          message.type !== "assistant"
            ? message
            : {
                ...message,
                content: message.content.map((part) =>
                  part.type !== "tool" || part.name !== "computer" || part.state.status !== "completed"
                    ? part
                    : {
                        ...part,
                        state: {
                          ...part.state,
                          attachments: part.state.attachments?.map((file) => ({ ...file, uri: large })),
                          content: part.state.content.map((item) =>
                            item.type === "file" ? { ...item, uri: large } : item,
                          ),
                        },
                      },
                ),
              },
        ),
      }),
      location: { directory: AbsolutePath.make("/tmp") },
    })
    expect(JSON.stringify(yield* shares.preview({ ...session, includeScreenshots: true }))).toContain(large)
    const refused = yield* shares.review({ ...session, includeScreenshots: true }).pipe(Effect.flip)
    expect(refused.code).toBe("TOO_LARGE")
    expect(JSON.stringify(yield* shares.review(session))).toContain("computer completed")
  }),
)

// These are the two storage changes a prune makes that share publication reads. The engine's prune tests cover
// tombstones, historical event copies and VACUUM; these races exercise the public share's reservation boundary.
const pruneShareSnapshot = (sessionID: SessionSchema.ID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db.transaction(
      () =>
        Effect.gen(function* () {
          const messages = yield* db
            .select()
            .from(SessionMessageTable)
            .where(eq(SessionMessageTable.session_id, sessionID))
            .all()
          for (const message of messages)
            yield* db
              .update(SessionMessageTable)
              .set({ data: ComputerScreenshots.stripPayload(message.data) })
              .where(eq(SessionMessageTable.id, message.id))
              .run()
          const row = yield* db
            .select()
            .from(PublicSessionShareTable)
            .where(eq(PublicSessionShareTable.session_id, sessionID))
            .get()
          if (!row?.initial_archive) return
          const clean = ComputerScreenshots.stripPublic(row.initial_archive)
          yield* db
            .update(PublicSessionShareTable)
            .set({
              initial_archive: clean,
              content_hash: createHash("sha256").update(JSON.stringify(clean)).digest("hex"),
              dirty: true,
            })
            .where(eq(PublicSessionShareTable.session_id, sessionID))
            .run()
        }),
      { behavior: "immediate" },
    )
  })

it.effect("a delayed share creation does not restore a concurrently pruned local snapshot", () =>
  Effect.gen(function* () {
    const session = yield* screenshotSession("v2")
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    remote.state.createStarted = started.resolve
    remote.state.holdCreate = release.promise
    const previewHash = reviewHash(yield* shares.preview({ ...session, includeScreenshots: true }))
    const pending = yield* shares
      .publish({ ...publish(session.sessionID), includeScreenshots: true, previewHash })
      .pipe(Effect.forkChild)
    yield* Effect.promise(() => started.promise)
    const before = yield* db.select().from(PublicSessionShareTable).get()
    expect(JSON.stringify(before?.initial_archive)).toContain(screenshot)
    yield* pruneShareSnapshot(session.sessionID)
    release.resolve()
    yield* Fiber.join(pending)
    const after = yield* db.select().from(PublicSessionShareTable).get()
    expect(after?.state).toBe("active")
    expect(JSON.stringify(after?.initial_archive)).not.toContain(screenshot)
  }),
)

it.effect("snapshot capture and storage serialize with a concurrent screenshot prune", () =>
  Effect.gen(function* () {
    const session = yield* screenshotSession("v2")
    const archive = yield* SessionArchive.Service
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const captured = yield* Deferred.make<boolean>()
    const release = yield* Deferred.make<void>()
    const pruneRequested = yield* Deferred.make<void>()
    const shares = Context.get(
      yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })).pipe(
        Effect.provideService(SessionArchive.Service, {
          ...archive,
          export: (input) =>
            Effect.gen(function* () {
              const snapshot = yield* archive.export(input)
              if (input.includeScreenshots) {
                const transaction = yield* Effect.serviceOption(db.$client.transactionService)
                yield* Deferred.succeed(captured, Option.isSome(transaction))
                yield* Deferred.await(release)
              }
              return snapshot
            }),
        }),
      ),
      PublicSessionShare.Service,
    )
    const previewHash = reviewHash(yield* archive.preview({ ...session, includeScreenshots: true }))
    const pending = yield* shares
      .publish({ ...publish(session.sessionID), includeScreenshots: true, previewHash })
      .pipe(Effect.forkChild)
    // The captured bytes must remain protected by the same database writer reservation as their later INSERT.
    expect(yield* Deferred.await(captured)).toBe(true)
    const pruning = yield* Deferred.succeed(pruneRequested, undefined).pipe(
      Effect.andThen(pruneShareSnapshot(session.sessionID)),
      Effect.forkChild,
    )
    yield* Deferred.await(pruneRequested)
    yield* Deferred.succeed(release, undefined)
    yield* Fiber.join(pruning)
    yield* Fiber.join(pending)
    const row = yield* db.select().from(PublicSessionShareTable).get()
    expect(row?.state).toBe("active")
    expect(JSON.stringify(row?.initial_archive)).not.toContain(screenshot)
    expect(JSON.stringify(yield* archive.export({ ...session, includeScreenshots: true }))).not.toContain(screenshot)
  }),
)

test("public computer screenshots accept only embedded supported image data", () => {
  const tool = {
    type: "tool",
    name: "computer",
    callID: "screen",
    status: "completed",
    input: "{}",
    output: "Computer action completed",
  }
  const image = { name: "screen.png", mediaType: "image/png", url: screenshot }
  expect(Schema.is(PublicSession.Part)({ ...tool, screenshots: [image] })).toBe(true)
  for (const url of [
    "https://example.com/screen.png",
    "file:///tmp/screen.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
  ]) {
    expect(Schema.is(PublicSession.Part)({ ...tool, screenshots: [{ ...image, url }] })).toBe(false)
  }
  expect(Schema.is(PublicSession.Part)({ ...tool, screenshots: [{ ...image, mediaType: "text/html" }] })).toBe(false)
  expect(Schema.is(PublicSession.Part)({ ...tool, screenshots: [{ ...image, mediaType: "image/jpeg" }] })).toBe(false)
  expect(Schema.is(PublicSession.Part)({ ...tool, name: "read", screenshots: [image] })).toBe(false)
  expect(Schema.is(PublicSession.Part)({ ...tool, status: "error", screenshots: [image] })).toBe(false)
})

it.effect("private conversations keep owner-local archives but cannot be published", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const database = yield* Database.Service
    const audience = SessionAudience.make(database)
    yield* audience.fenceIsolation({ sessionID: session.sessionID, actor: "owner" })
    const local = yield* shares.export(session)
    expect(local.privacy).toBe("owner-only")
    expect(() => SessionArchive.publicArchive(local)).toThrow(
      "Private conversations cannot be published or publicly exported.",
    )
    for (const operation of [shares.preview(session), shares.review({ ...session, includeScreenshots: true })]) {
      const refusal = yield* operation.pipe(Effect.flip)
      expect(refusal.code).toBe("INVALID")
      expect(refusal.message).toContain("Private conversations")
    }
    expect((yield* shares.publish(publish(session.sessionID)).pipe(Effect.flip)).code).toBe("INVALID")
    expect(remote.requests).toEqual([])
  }),
)

for (const engine of ["v1", "v2"] as const) {
  it.effect(`${engine} local exports preserve private history through known and unknown-source imports`, () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const shares = yield* PublicSessionShare.Service
      const remote = yield* Remote
      const database = yield* Database.Service
      const audience = SessionAudience.make(database)
      const original = yield* ownerSetup(engine)
      yield* audience.fenceIsolation({ sessionID: original.sessionID, actor: "owner" })
      const exported = yield* archives.export(original)
      expect(exported.privacy).toBe("owner-only")
      const events = yield* EventV2.Service
      const observed: boolean[] = []
      const off = yield* events.listen((event) => {
        if (event.type !== SessionV1.Event.Created.type) return Effect.void
        const data = event.data as typeof SessionV1.Event.Created.data.Type
        return audience.isPrivate(data.sessionID).pipe(
          Effect.tap((value) => Effect.sync(() => observed.push(value))),
          Effect.asVoid,
        )
      })
      yield* Effect.addFinalizer(() => off)
      const encoded =
        "engine" in exported
          ? Schema.encodeSync(SessionArchive.Native)(exported)
          : Schema.encodeSync(SessionArchive.Legacy)(exported)
      const known = yield* archives.import({
        archive: { ...encoded, privacy: undefined },
        location: { directory: AbsolutePath.make("/tmp") },
      })
      expect(yield* audience.isPrivate(known.sessionID)).toBe(true)
      const foreignID = SessionSchema.ID.create()
      expect(yield* audience.knows(foreignID)).toBe(false)
      const portable = structuredClone(encoded)
      // The decoded archive type is readonly; edit the cloned wire object through a plain record view.
      const info: Record<string, unknown> = portable.info
      info.id = foreignID
      delete info.parentID
      delete info.metadata
      const imported = yield* archives.import({ archive: portable, location: { directory: AbsolutePath.make("/tmp") } })
      expect(yield* audience.isPrivate(imported.sessionID)).toBe(true)
      expect(observed).toEqual([true, true])
      const retained = yield* shares.export(imported)
      expect(retained.messages).toHaveLength(2)
      expect(retained.privacy).toBe("owner-only")
      expect((yield* shares.preview(imported).pipe(Effect.flip)).code).toBe("INVALID")
      expect((yield* shares.publish(publish(imported.sessionID)).pipe(Effect.flip)).code).toBe("INVALID")
      expect(remote.requests).toEqual([])
    }),
  )

  it.effect(
    `${engine} local exports preserve guest provenance before known and unknown-source import notifications`,
    () =>
      Effect.gen(function* () {
        const archives = yield* SessionArchive.Service
        const database = yield* Database.Service
        const audience = SessionAudience.make(database)
        const original = yield* ownerSetup(engine)
        yield* audience.markGuest(original.sessionID)
        const exported = yield* archives.export(original)
        expect(exported.guestInput).toBe(true)
        const encoded =
          "engine" in exported
            ? Schema.encodeSync(SessionArchive.Native)(exported)
            : Schema.encodeSync(SessionArchive.Legacy)(exported)
        const events = yield* EventV2.Service
        const observed: boolean[] = []
        const off = yield* events.listen((event) => {
          if (event.type !== SessionV1.Event.Created.type) return Effect.void
          const data = event.data as typeof SessionV1.Event.Created.data.Type
          return audience.hasGuestInput(data.sessionID).pipe(
            Effect.tap((value) => Effect.sync(() => observed.push(value))),
            Effect.asVoid,
          )
        })
        yield* Effect.addFinalizer(() => off)
        const known = { ...encoded }
        delete known.guestInput
        const adopted = yield* archives.import({ archive: known, location: { directory: AbsolutePath.make("/tmp") } })
        const portable = structuredClone(encoded)
        const info: Record<string, unknown> = portable.info
        info.id = SessionSchema.ID.create()
        delete info.parentID
        delete info.metadata
        expect(yield* audience.knows(portable.info.id)).toBe(false)
        const imported = yield* archives.import({
          archive: portable,
          location: { directory: AbsolutePath.make("/tmp") },
        })
        expect(observed).toEqual([true, true])
        for (const session of [adopted, imported]) {
          expect(yield* audience.hasGuestInput(session.sessionID)).toBe(true)
          expect(yield* audience.canIsolate(session.sessionID, "owner")).toBe(false)
          expect((yield* archives.export(session)).guestInput).toBe(true)
        }
      }),
  )
}

// A terminal export beside the desktop app's engine: the export only reads, so it never waits on, or holds back, that
// engine's writes (a write lock would make each side wait for SQLite's busy timeout and then fail). It runs outside the
// file's shared layer so that its archive service reads this database file.
test("a local export reads beside another engine's open write transaction", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.acquireRelease(Effect.promise(tmpdir), (value) =>
      Effect.promise(() => value[Symbol.asyncDispose]()),
    )
    const file = path.join(directory.path, "vector.db")
    yield* Effect.gen(function* () {
      const session = yield* ownerSetup("v1")
      const archives = yield* SessionArchive.Service
      // A second connection, as another engine on the same data folder has.
      const sqlite = yield* Effect.promise(() => import("bun:sqlite"))
      const other = yield* Effect.acquireRelease(
        Effect.sync(() => new sqlite.Database(file)),
        (connection) => Effect.sync(() => connection.close()),
      )
      other.exec("BEGIN IMMEDIATE")
      const exported = yield* archives.export(session).pipe(Effect.timeout("3 seconds"))
      other.exec("ROLLBACK")
      expect(exported.messages).toHaveLength(2)
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([SessionArchive.node, Database.node, EventV2.node]), [
          [Database.node, makeGlobalNode({ service: Database.Service, layer: Database.layerFromPath(file), deps: [] })],
        ]),
      ),
    )
  }).pipe(Effect.scoped, Effect.runPromise))

// A live share keeps updating while the desktop app's engine writes beside it. Its capture reads the history and its
// privacy flag in one snapshot and builds, encodes and scans the archive after that, so it takes no write lock: it never
// waits on another engine's write transaction (which, once SQLite's busy timeout ran out, failed the update), and never
// holds that engine's writes back for a whole archive build.
test("a live share captures its update beside another engine's open write transaction", () =>
  Effect.gen(function* () {
    const directory = yield* Effect.acquireRelease(Effect.promise(tmpdir), (value) =>
      Effect.promise(() => value[Symbol.asyncDispose]()),
    )
    const file = path.join(directory.path, "vector.db")
    yield* Effect.gen(function* () {
      const session = yield* ownerSetup()
      const shares = yield* PublicSessionShare.Service
      const remote = yield* Remote
      yield* shares.publish(publish(session.sessionID))
      yield* edit(session.sessionID, "LIVE_UPDATE_BESIDE_ANOTHER_WRITER")
      const started = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve()))
      remote.state.updateStarted = started.resolve
      remote.state.holdUpdate = release.promise
      // A second connection, as another engine on the same data folder has.
      const sqlite = yield* Effect.promise(() => import("bun:sqlite"))
      const other = yield* Effect.acquireRelease(
        Effect.sync(() => new sqlite.Database(file)),
        (connection) => Effect.sync(() => connection.close()),
      )
      other.exec("BEGIN IMMEDIATE")
      const sending = yield* shares.flush(session.sessionID).pipe(Effect.forkChild)
      // The update is on the network while the other engine still holds its write transaction.
      yield* Effect.promise(() => started.promise).pipe(Effect.timeout("3 seconds"))
      other.exec("ROLLBACK")
      release.resolve()
      yield* Fiber.join(sending)
      expect(JSON.stringify(remote.requests)).toContain("LIVE_UPDATE_BESIDE_ANOTHER_WRITER")
    }).pipe(
      Effect.provide(
        AppNodeBuilder.build(
          LayerNode.group([
            PublicSessionShare.node,
            SessionArchive.node,
            Database.node,
            EventV2.node,
            FreeModels.credentialsNode,
            remoteNode,
          ]),
          [
            [PublicSessionShare.node, sharingNode],
            [
              FreeModels.credentialsNode,
              Layer.succeed(FreeModels.CredentialsService, { get: () => Effect.succeed(token) }),
            ],
            [
              Database.node,
              makeGlobalNode({ service: Database.Service, layer: Database.layerFromPath(file), deps: [] }),
            ],
          ],
        ),
      ),
    )
  }).pipe(Effect.scoped, Effect.runPromise))

it.effect("public transcripts without local provenance are permanently guest-bearing on import", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const database = yield* Database.Service
    const audience = SessionAudience.make(database)
    expect(yield* audience.hasGuestInput(session.sessionID)).toBe(true)
    expect(yield* audience.canIsolate(session.sessionID, "owner")).toBe(false)
  }),
)

restarted.effect("private ancestors are never uploaded by auto update, restart retry or finalizer", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const remote = yield* Remote
    const database = yield* Database.Service
    const audience = SessionAudience.make(database)
    const requests = yield* Effect.gen(function* () {
      const shares = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      yield* shares.publish({ ...publish(session.sessionID), remember: true })
      const count = remote.requests.length
      yield* audience.register({ sessionID: "ses_private_shared_child", parentID: session.sessionID })
      yield* audience.fenceIsolation({ sessionID: "ses_private_shared_child", actor: "owner" })
      yield* edit(session.sessionID, "PRIVATE_ANCESTOR_AFTER_ISOLATION")
      yield* adjust("2 seconds")
      expect((yield* shares.flush(session.sessionID).pipe(Effect.flip)).code).toBe("INVALID")
      expect(remote.requests).toHaveLength(count)
      return count
    }).pipe(Effect.scoped)
    expect(remote.requests).toHaveLength(requests)
    yield* Effect.gen(function* () {
      const shares = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      yield* adjust("2 seconds")
      expect((yield* shares.auto(session).pipe(Effect.flip))?.code).toBe("INVALID")
    }).pipe(Effect.scoped)
    expect(remote.requests).toHaveLength(requests)
    expect(JSON.stringify(remote.requests)).not.toContain("PRIVATE_ANCESTOR_AFTER_ISOLATION")
  }),
)

it.live("an in-flight public send releases SQLite and can only send its captured pre-fence body", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const database = yield* Database.Service
    const audience = SessionAudience.make(database)
    yield* shares.publish(publish(session.sessionID))
    yield* edit(session.sessionID, "PUBLIC_BEFORE_FENCE")
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    yield* Effect.addFinalizer(() => Effect.sync(() => release.resolve()))
    remote.state.updateStarted = started.resolve
    remote.state.holdUpdate = release.promise
    const sending = yield* shares.flush(session.sessionID).pipe(Effect.forkChild)
    yield* Effect.promise(() => started.promise)
    // Holding a slow network response must not hold the SQLite writer lock or block isolation/Stop.
    yield* audience.fenceIsolation({ sessionID: session.sessionID, actor: "owner" }).pipe(Effect.timeout("2 seconds"))
    yield* edit(session.sessionID, "PRIVATE_AFTER_FENCE")
    release.resolve()
    yield* Fiber.join(sending)
    expect(JSON.stringify(remote.requests)).toContain("PUBLIC_BEFORE_FENCE")
    expect(JSON.stringify(remote.requests)).not.toContain("PRIVATE_AFTER_FENCE")
    expect((yield* shares.flush(session.sessionID).pipe(Effect.flip)).code).toBe("INVALID")
  }),
)

it.effect("public body capture refuses another family's private directory in ordinary tool output", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const database = yield* Database.Service
    const audience = SessionAudience.make(database)
    const directory = path.join(path.parse(process.cwd()).root, "private-vector-task", "ses_other")
    yield* audience.fenceIsolation({ sessionID: "ses_other", actor: "owner", directory })
    yield* edit(session.sessionID, `git worktree list output: ${directory}`)
    expect(yield* audience.isPrivate(session.sessionID)).toBe(false)
    expect((yield* shares.publish(publish(session.sessionID)).pipe(Effect.flip)).code).toBe("INVALID")
    expect(remote.requests).toEqual([])
  }),
)

it.effect("native import is passive, remapped, complete, and notifications see the complete commit", () =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    const observed: number[] = []
    yield* events.listen((event) =>
      event.type === SessionEvent.MessageImported.type
        ? db
            .select()
            .from(SessionMessageTable)
            .all()
            .pipe(
              Effect.orDie,
              Effect.map((rows) => {
                observed.push(rows.length)
              }),
            )
        : Effect.void,
    )
    const result = yield* setup
    const archives = yield* SessionArchive.Service
    const exported = yield* archives.export(result)
    expect("engine" in exported && exported.engine).toBe("v2")
    expect(exported.messages).toHaveLength(2)
    expect(JSON.stringify(exported)).not.toContain("source-user")
    expect(JSON.stringify(exported)).toContain("NEVER_EXECUTE")
    expect(yield* db.select().from(SessionInputTable).all().pipe(Effect.orDie)).toHaveLength(0)
    expect(observed).toEqual([2, 2])
    const storedEvents = yield* db.select().from(EventTable).all().pipe(Effect.orDie)
    expect(storedEvents.some((event) => event.type.includes("prompt.admitted"))).toBe(false)
    const converted = yield* archives.import({
      archive: source,
      targetEngine: "v1",
      location: { directory: AbsolutePath.make("/tmp") },
    })
    expect(converted.engine).toBe("v1")
    expect(
      yield* db
        .select()
        .from(MessageTable)
        .where(eq(MessageTable.session_id, converted.sessionID))
        .all()
        .pipe(Effect.orDie),
    ).toHaveLength(2)
    // The transcript's "user" is whoever published it, so its text is marked as outside content: memory never takes
    // it as the words of the user who continues the session.
    const parts = (yield* db
      .select()
      .from(PartTable)
      .where(eq(PartTable.session_id, converted.sessionID))
      .all()
      .pipe(Effect.orDie)).map((row) =>
      Schema.decodeUnknownSync(SessionV1.Part)({
        ...row.data,
        id: row.id,
        sessionID: row.session_id,
        messageID: row.message_id,
      }),
    )
    expect(parts.length).toBeGreaterThan(0)
    expect(parts.every((part) => part.type === "text" && part.metadata?.[BrainSchema.OUTSIDE] === "import")).toBe(true)
  }),
)

it.effect("invalid imports and failed projection roll back without notifications", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    expect(
      Exit.isFailure(
        yield* archives
          .import({
            archive: { ...source, messages: [source.messages[0], source.messages[0]] },
            location: { directory: AbsolutePath.make("/tmp") },
          })
          .pipe(Effect.exit),
      ),
    ).toBe(true)
    const calls: string[] = []
    yield* events.listen((event) =>
      Effect.sync(() => {
        calls.push(event.type)
      }),
    )
    yield* events.project(SessionEvent.MessageImported, (event) =>
      event.data.message.type === "assistant" ? Effect.die("synthetic projection failure") : Effect.void,
    )
    expect(Exit.isFailure(yield* setup.pipe(Effect.exit))).toBe(true)
    expect(yield* db.select().from(SessionTable).all().pipe(Effect.orDie)).toHaveLength(0)
    expect(yield* db.select().from(SessionMessageTable).all().pipe(Effect.orDie)).toHaveLength(0)
    expect(yield* db.select().from(EventTable).all().pipe(Effect.orDie)).toHaveLength(0)
    expect(calls).toEqual([])
  }),
)

it.effect("local V1 archives retain completed attachments while public previews omit hidden prompt parts", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const session = yield* archives.import({
      archive: source,
      targetEngine: "v1",
      location: { directory: AbsolutePath.make("/tmp") },
    })
    const original = yield* archives.export(session)
    if ("engine" in original) return yield* Effect.die("Expected a legacy archive")
    const user = original.messages[0]!
    const assistant = original.messages[1]!
    const base = { sessionID: session.sessionID, messageID: assistant.info.id, id: SessionV1.PartID.ascending() }
    const completed: SessionV1.Part = {
      ...base,
      type: "tool",
      tool: "read",
      callID: "original-call",
      state: {
        status: "completed",
        input: { path: "local.txt" },
        output: "Preserved output",
        title: "read",
        metadata: {},
        time: { start: 1, end: 2 },
        attachments: [
          {
            ...base,
            id: SessionV1.PartID.ascending(),
            type: "file",
            mime: "text/plain",
            filename: "local.txt",
            url: "data:text/plain,content",
          },
        ],
      },
    }
    const local = {
      ...original,
      messages: [
        {
          ...user,
          parts: [
            ...user.parts,
            {
              ...base,
              id: SessionV1.PartID.ascending(),
              messageID: user.info.id,
              type: "text" as const,
              synthetic: true,
              text: "HIDDEN_SYSTEM_CONTEXT",
            },
            {
              ...base,
              id: SessionV1.PartID.ascending(),
              messageID: user.info.id,
              type: "text" as const,
              ignored: true,
              text: "IGNORED_PROMPT",
            },
          ],
        },
        { ...assistant, parts: [...assistant.parts, completed] },
      ],
    }
    const preview = SessionArchive.publicArchive(local)
    expect(JSON.stringify(preview)).not.toContain("HIDDEN_SYSTEM_CONTEXT")
    expect(JSON.stringify(preview)).not.toContain("IGNORED_PROMPT")
    expect(JSON.stringify(preview)).toContain("Visible question")
    const imported = yield* archives.import({ archive: local, location: { directory: AbsolutePath.make("/tmp") } })
    const roundtrip = yield* archives.export(imported)
    if ("engine" in roundtrip) return yield* Effect.die("Expected a legacy roundtrip")
    const tool = roundtrip.messages[1]!.parts.find((part) => part.type === "tool")
    expect(tool?.type === "tool" && tool.state.status).toBe("completed")
    if (tool?.type !== "tool" || tool.state.status !== "completed") return yield* Effect.die("Missing completed tool")
    expect(tool.state.output).toBe("Preserved output")
    expect(tool.state.attachments?.[0]?.sessionID).toBe(imported.sessionID)
    expect(tool.state.attachments?.[0]?.messageID).toBe(roundtrip.messages[1]!.info.id)
    expect(tool.state.attachments?.[0]?.url).toBe("data:text/plain,content")
    expect(tool.callID).not.toBe("original-call")
    // A local archive may come from anyone too: its text is the archive's, not words typed in this session.
    const texts = roundtrip.messages.flatMap((message) => message.parts.filter((part) => part.type === "text"))
    expect(texts.length).toBeGreaterThan(0)
    expect(texts.every((part) => part.type === "text" && part.metadata?.[BrainSchema.OUTSIDE] === "import")).toBe(true)
  }),
)

it.effect("full native archives preserve completed structured tools and settle pending operations", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const session = yield* setup
    const original = yield* archives.export(session)
    if (!("engine" in original)) return yield* Effect.die("Expected a native archive")
    const local = {
      ...original,
      messages: original.messages.map((message) =>
        message.type !== "assistant"
          ? message
          : {
              ...message,
              content: [
                ...message.content,
                SessionMessage.AssistantTool.make({
                  type: "tool",
                  id: "completed-call",
                  name: "read",
                  time: { created: DateTime.makeUnsafe(1), completed: DateTime.makeUnsafe(2) },
                  state: {
                    status: "completed",
                    input: { path: "file.txt" },
                    structured: { preserved: true },
                    content: [{ type: "text", text: "Complete output" }],
                  },
                }),
                SessionMessage.AssistantTool.make({
                  type: "tool",
                  id: "pending-call",
                  name: "bash",
                  time: { created: DateTime.makeUnsafe(2) },
                  state: { status: "pending", input: "touch NEVER_EXECUTE" },
                }),
              ],
            },
      ),
    }
    const imported = yield* archives.import({
      archive: Schema.encodeSync(SessionArchive.Native)(local),
      location: { directory: AbsolutePath.make("/tmp") },
    })
    const exported = yield* archives.export(imported)
    if (!("engine" in exported)) return yield* Effect.die("Expected a native roundtrip")
    const tools = exported.messages.flatMap((message) =>
      message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : [],
    )
    expect(tools.map((tool) => tool.state.status)).toEqual(["completed", "error"])
    expect(tools[0]?.state).toMatchObject({
      structured: { preserved: true },
      content: [{ type: "text", text: "Complete output" }],
    })
    expect(tools[1]?.id).not.toBe("pending-call")
    const { db } = yield* Database.Service
    expect(yield* db.select().from(SessionInputTable).all().pipe(Effect.orDie)).toHaveLength(0)
  }),
)

it.effect("a native import counts its assistant usage in the session totals", () =>
  Effect.gen(function* () {
    const archives = yield* SessionArchive.Service
    const original = yield* archives.export(yield* setup)
    if (!("engine" in original)) return yield* Effect.die("Expected a native archive")
    const priced = {
      ...original,
      messages: original.messages.map((message) =>
        message.type !== "assistant"
          ? message
          : {
              ...message,
              cost: 1.2,
              tokens: { input: 1_000, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
            },
      ),
    }
    const assistants = priced.messages.filter((message) => message.type === "assistant").length
    const imported = yield* archives.import({
      archive: Schema.encodeSync(SessionArchive.Native)(priced),
      location: { directory: AbsolutePath.make("/tmp") },
    })
    const { db } = yield* Database.Service
    const row = yield* db
      .select()
      .from(SessionTable)
      .where(eq(SessionTable.id, imported.sessionID))
      .get()
      .pipe(Effect.orDie)
    expect(assistants).toBeGreaterThan(0)
    expect(row?.cost).toBeCloseTo(1.2 * assistants)
    expect(row?.tokens_input).toBe(1_000 * assistants)
  }),
)

it.effect("lost create acknowledgement retains the original snapshot then reconciles consented updates", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const remote = yield* Remote
    const shares = yield* PublicSessionShare.Service
    remote.state.loseCreate = true
    expect(Exit.isFailure(yield* shares.publish(publish(session.sessionID)).pipe(Effect.exit))).toBe(true)
    yield* edit(session.sessionID)
    const info = yield* shares.flush(session.sessionID)
    expect(remote.snapshots.get(info.id)?.archive.messages).toHaveLength(3)
    expect(remote.requests.map((request) => request.method)).toEqual(["POST", "POST", "PUT"])
    expect(info.revision).toBe(1)
    yield* shares.flush(session.sessionID)
    expect(remote.requests).toHaveLength(3)
  }),
)

it.effect("snapshot-only lost acknowledgement never publishes later messages", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const remote = yield* Remote
    const shares = yield* PublicSessionShare.Service
    remote.state.loseCreate = true
    const preview = yield* shares.preview(session)
    yield* shares
      .publish({
        ...publish(session.sessionID, false),
        previewHash: createHash("sha256").update(JSON.stringify(preview)).digest("hex"),
      })
      .pipe(Effect.ignore)
    yield* edit(session.sessionID)
    const info = yield* shares.flush(session.sessionID)
    expect(remote.snapshots.get(info.id)?.archive.messages).toHaveLength(2)
    expect(remote.requests.map((request) => request.method)).toEqual(["POST", "POST"])
  }),
)

const AFTER = "AFTER_THE_CHOSEN_MESSAGE"
// Everything a conversation can gain after a share: a prompt, an answer still being written, a compaction and a rename.
const goOn = (sessionID: SessionSchema.ID) =>
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    const { db } = yield* Database.Service
    yield* edit(sessionID, `${AFTER}_PROMPT`)
    yield* events.publish(SessionEvent.MessageImported, {
      sessionID,
      timestamp: DateTime.makeUnsafe(4),
      message: SessionMessage.Compaction.make({
        id: SessionMessage.ID.create(),
        type: "compaction",
        reason: "manual",
        summary: `${AFTER}_SUMMARY`,
        recent: "",
        time: { created: DateTime.makeUnsafe(4) },
      }),
    })
    yield* db
      .update(SessionTable)
      .set({ title: `${AFTER}_TITLE` })
      .where(eq(SessionTable.id, sessionID))
      .run()
      .pipe(Effect.orDie)
  })
const endingAt = (sessionID: SessionSchema.ID, preview: PublicSession.Archive, untilMessageID: string) => ({
  ...publish(sessionID, false),
  previewHash: reviewHash(preview),
  untilMessageID,
})

restarted.effect("a share that ends at a message sends nothing after it, on retry, restart or shutdown", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const remote = yield* Remote
    const archives = yield* SessionArchive.Service
    const service = Effect.gen(function* () {
      return Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
    })
    const chosen = (yield* archives.preview(session)).messages[0]!.id
    yield* goOn(session.sessionID)
    yield* Effect.gen(function* () {
      const shares = yield* service
      const preview = yield* shares.review({ ...session, untilMessageID: chosen })
      expect(preview.messages.map((message) => message.id)).toEqual([chosen, PublicSession.END_ID])
      expect(preview.title).toBe("Owner question")
      remote.state.loseCreate = true
      yield* shares.publish(endingAt(session.sessionID, preview, chosen)).pipe(Effect.flip)
      yield* goOn(session.sessionID)
      yield* adjust("5 seconds")
    }).pipe(Effect.scoped)
    yield* Effect.gen(function* () {
      const shares = yield* service
      yield* adjust("5 seconds")
      const info = yield* shares.flush(session.sessionID)
      expect(info.updates).toBe(false)
      yield* goOn(session.sessionID)
      yield* adjust("5 seconds")
      yield* shares.flush(session.sessionID)
    }).pipe(Effect.scoped)
    yield* Effect.gen(function* () {
      yield* service
      yield* adjust("5 seconds")
    }).pipe(Effect.scoped)
    // The lost creation and its one retry; both carry the same reviewed copy.
    expect(remote.requests.map((request) => request.method)).toEqual(["POST", "POST"])
    expect(remote.requests[1]?.body).toEqual(remote.requests[0]?.body)
    expect(JSON.stringify(remote.requests)).not.toContain(AFTER)
    expect(JSON.stringify(remote.requests)).not.toContain("Owner follow-up")
    expect(JSON.stringify(yield* shareRow(session.sessionID))).not.toContain(AFTER)
  }),
)

it.effect("a share that ends at a message is refused with future updates, and once that message is gone", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const chosen = (yield* shares.preview(session)).messages[1]!.id
    const preview = yield* shares.review({ ...session, untilMessageID: chosen })
    const updating = yield* shares
      .publish({ ...endingAt(session.sessionID, preview, chosen), consent })
      .pipe(Effect.flip)
    expect(updating.code).toBe("INVALID")
    // As a revert does between the review and the publication.
    yield* db
      .delete(SessionMessageTable)
      .where(eq(SessionMessageTable.id, SessionMessage.ID.make(chosen)))
      .run()
      .pipe(Effect.orDie)
    expect((yield* shares.publish(endingAt(session.sessionID, preview, chosen)).pipe(Effect.flip)).code).toBe(
      "NOT_FOUND",
    )
    expect((yield* shares.review({ ...session, untilMessageID: chosen }).pipe(Effect.flip)).code).toBe("NOT_FOUND")
    expect(remote.requests).toHaveLength(0)
    expect(yield* shareRow(session.sessionID)).toBeUndefined()
  }),
)

it.effect("a share that ends at a message never publishes the whole conversation instead", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const chosen = (yield* shares.preview(session)).messages[0]!.id
    const preview = yield* shares.review({ ...session, untilMessageID: chosen })
    // The end left out of the request, as an app that lost it would send: the reviewed copy no longer matches.
    const { untilMessageID: _, ...whole } = endingAt(session.sessionID, preview, chosen)
    expect((yield* shares.publish(whole).pipe(Effect.flip)).code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(0)
    // A stored attempt that lost its reviewed copy is not filled in from the conversation.
    remote.state.rejectCreate = true
    yield* shares.publish(endingAt(session.sessionID, preview, chosen)).pipe(Effect.flip)
    remote.state.rejectCreate = false
    yield* db.update(PublicSessionShareTable).set({ initial_archive: null }).run().pipe(Effect.orDie)
    const sent = remote.requests.length
    expect((yield* shares.flush(session.sessionID).pipe(Effect.flip)).code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(sent)
    // With the whole session already public, a request that ends at a message is not answered with that link.
    yield* shares.unshare(session.sessionID)
    yield* shares.publish(publish(session.sessionID))
    const { previewHash: __, ...unreviewed } = endingAt(session.sessionID, preview, chosen)
    expect((yield* shares.publish(unreviewed).pipe(Effect.flip)).code).toBe("CONFLICT")
  }),
)

for (const [what, text] of [
  ["more text than a share can hold", "x".repeat(1_900_000)],
  ["a private directory's name", undefined],
] as const) {
  it.effect(`a share that ends at a message is not held back by ${what} after it`, () =>
    Effect.gen(function* () {
      const session = yield* ownerSetup()
      const shares = yield* PublicSessionShare.Service
      const remote = yield* Remote
      const chosen = (yield* shares.preview(session)).messages[0]!.id
      const preview = yield* shares.review({ ...session, untilMessageID: chosen })
      if (text) yield* Effect.forEach([1, 2, 3], () => edit(session.sessionID, text), { discard: true })
      const directory = path.join(path.parse(process.cwd()).root, "private-vector-task", "ses_other")
      const database = yield* Database.Service
      const audience = SessionAudience.make(database)
      yield* audience.fenceIsolation({ sessionID: "ses_other", actor: "owner", directory })
      if (!text) yield* edit(session.sessionID, directory)
      // The whole session cannot be shared any more.
      expect(Exit.isFailure(yield* shares.publish(publish(session.sessionID)).pipe(Effect.exit))).toBe(true)
      expect(remote.requests).toHaveLength(0)
      const info = yield* shares.publish(endingAt(session.sessionID, preview, chosen))
      expect(remote.requests.map((request) => request.method)).toEqual(["POST"])
      expect(remote.snapshots.get(info.id)?.archive).toEqual(preview)
      expect((yield* shareRow(session.sessionID))?.state).toBe("active")
    }),
  )
}

it.effect("a one-time copy stays one whatever the service answers", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const chosen = (yield* shares.preview(session)).messages[0]!.id
    const preview = yield* shares.review({ ...session, untilMessageID: chosen })
    remote.state.claimUpdates = true
    const info = yield* shares.publish(endingAt(session.sessionID, preview, chosen))
    expect(info.updates).toBe(false)
    yield* goOn(session.sessionID)
    yield* adjust("5 seconds")
    yield* shares.flush(session.sessionID)
    expect(remote.requests.map((request) => request.method)).toEqual(["POST"])
  }),
)

it.effect("importing a copy that ends at a message leaves its closing notice out", () =>
  Effect.gen(function* () {
    const session = yield* ownerSetup()
    const archives = yield* SessionArchive.Service
    const chosen = (yield* archives.preview(session)).messages[1]!.id
    const archive = yield* archives.preview({ ...session, untilMessageID: chosen })
    expect(archive.messages).toHaveLength(3)
    for (const targetEngine of ["v1", "v2"] as const) {
      const imported = yield* archives.import({
        archive,
        targetEngine,
        location: { directory: AbsolutePath.make("/tmp") },
      })
      const copy = yield* archives.preview(imported)
      expect(copy.messages).toHaveLength(2)
      expect(JSON.stringify(copy)).not.toContain("This shared session ends here")
    }
  }),
)

it.effect(
  "30 days by a clock a few minutes ahead of this one is a share for 30 days, and a longer one is refused",
  () =>
    Effect.gen(function* () {
      const shares = yield* PublicSessionShare.Service
      const remote = yield* Remote
      const session = yield* ownerSetup()
      const limit = () => Date.now() + PublicSession.MAX_AGE_MS
      const longer = { ...publish(session.sessionID), expiresAt: limit() + 3_600_000 }
      expect((yield* shares.publish(longer).pipe(Effect.flip)).code).toBe("INVALID")
      expect(remote.requests).toEqual([])
      const info = yield* shares.publish({ ...publish(session.sessionID), expiresAt: limit() + 120_000 })
      // The service refuses one over the limit too.
      expect(info.expiresAt).toBeLessThanOrEqual(limit())
      expect(info.expiresAt).toBeGreaterThan(limit() - 60_000)
    }),
)

it.effect("preview changes reject publication before storage or network writes", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const preview = yield* shares.preview(session)
    yield* edit(session.sessionID)
    const error = yield* shares
      .publish({
        ...publish(session.sessionID, false),
        previewHash: createHash("sha256").update(JSON.stringify(preview)).digest("hex"),
      })
      .pipe(Effect.flip)
    expect(error.code).toBe("CONFLICT")
    expect(remote.requests).toHaveLength(0)
    const { db } = yield* Database.Service
    expect(yield* db.select().from(PublicSessionShareTable).all().pipe(Effect.orDie)).toHaveLength(0)
  }),
)

it.effect("failed unshare preserves secrets and legacy URL; success retains the legacy URL", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const { db } = yield* Database.Service
    const remote = yield* Remote
    const shares = yield* PublicSessionShare.Service
    yield* db
      .update(SessionTable)
      .set({ share_url: "https://historical.invalid/session" })
      .where(eq(SessionTable.id, session.sessionID))
      .run()
      .pipe(Effect.orDie)
    const first = yield* shares.publish(publish(session.sessionID))
    remote.state.rejectDelete = true
    yield* shares.unshare(session.sessionID).pipe(Effect.ignore)
    const retained = yield* db.select().from(PublicSessionShareTable).get().pipe(Effect.orDie)
    expect(retained?.state).toBe("deleting")
    expect(retained?.secret).toHaveLength(64)
    remote.state.rejectDelete = false
    yield* shares.unshare(session.sessionID)
    expect(remote.tombstones.has(first.id)).toBe(true)
    const row = yield* db
      .select()
      .from(SessionTable)
      .where(eq(SessionTable.id, session.sessionID))
      .get()
      .pipe(Effect.orDie)
    expect(row?.share_url).toBe("https://historical.invalid/session")
    expect(row?.share_info).toBeNull()
    expect(yield* db.select().from(PublicSessionShareTable).all().pipe(Effect.orDie)).toHaveLength(0)
  }),
)

it.effect("a delayed writer from another service instance cannot overwrite a republished share", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const remote = yield* Remote
    const first = yield* PublicSessionShare.Service
    const second = Context.get(
      yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
      PublicSessionShare.Service,
    )
    const old = yield* first.publish(publish(session.sessionID))
    yield* edit(session.sessionID)
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    remote.state.updateStarted = started.resolve
    remote.state.holdUpdate = release.promise
    const pending = yield* first.flush(session.sessionID).pipe(Effect.exit, Effect.forkChild)
    yield* Effect.promise(() => started.promise)
    yield* second.unshare(session.sessionID)
    const fresh = yield* second.publish(publish(session.sessionID))
    release.resolve()
    const outcome = yield* Fiber.join(pending)
    expect(Exit.isFailure(outcome)).toBe(true)
    expect(fresh.id).not.toBe(old.id)
    const { db } = yield* Database.Service
    expect((yield* db.select().from(PublicSessionShareTable).get().pipe(Effect.orDie))?.id).toBe(fresh.id)
    expect(
      (yield* db.select().from(SessionTable).where(eq(SessionTable.id, session.sessionID)).get().pipe(Effect.orDie))
        ?.share_info?.id,
    ).toBe(fresh.id)
  }),
)

restarted.effect("unchanged screenshot opt-ins survive flush, shutdown and startup reconciliation", () =>
  Effect.gen(function* () {
    const session = yield* screenshotSession("v2")
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const info = yield* Effect.gen(function* () {
      const service = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      const created = yield* service.publish({
        ...publish(session.sessionID),
        includeScreenshots: true,
        previewHash: reviewHash(yield* service.preview({ ...session, includeScreenshots: true })),
      })
      const flushed = yield* service.flush(session.sessionID)
      expect(flushed.revision).toBe(created.revision)
      expect(remote.requests.map((request) => request.method)).toEqual(["POST"])
      expect(JSON.stringify(remote.snapshots.get(created.id)?.archive)).toContain(screenshot)
      return created
    }).pipe(Effect.scoped)
    // Closing the first service runs its final flush against the persisted opted-in snapshot.
    expect(remote.requests.map((request) => request.method)).toEqual(["POST"])
    expect(JSON.stringify(remote.snapshots.get(info.id)?.archive)).toContain(screenshot)
    yield* Effect.gen(function* () {
      const service = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      // Startup queues every live share, including clean rows, to recover missing dirty notifications.
      yield* adjust("1 second")
      expect((yield* service.flush(session.sessionID)).revision).toBe(info.revision)
      expect(remote.requests.map((request) => request.method)).toEqual(["POST"])
      expect(JSON.stringify(remote.snapshots.get(info.id)?.archive)).toContain(screenshot)
      const row = yield* db.select().from(PublicSessionShareTable).get().pipe(Effect.orDie)
      expect(row?.revision).toBe(info.revision)
      expect(row?.dirty).toBe(false)
      expect(JSON.stringify(row?.initial_archive)).toContain(screenshot)

      // A real transcript change must still publish a live update without the manual snapshot's screenshots.
      yield* edit(session.sessionID)
      const updated = yield* service.flush(session.sessionID)
      expect(updated.revision).toBe(info.revision + 1)
      expect(remote.requests.map((request) => request.method)).toEqual(["POST", "PUT"])
      expect(JSON.stringify(remote.requests.filter((request) => request.method === "PUT"))).not.toContain(screenshot)
      expect(JSON.stringify(remote.snapshots.get(info.id)?.archive)).toContain("New visible question")
      expect(JSON.stringify(remote.snapshots.get(info.id)?.archive)).not.toContain(screenshot)
      expect((yield* db.select().from(PublicSessionShareTable).get().pipe(Effect.orDie))?.initial_archive).toBeNull()
    }).pipe(Effect.scoped)
    expect(remote.requests.map((request) => request.method)).toEqual(["POST", "PUT"])
  }),
)

restarted.effect("failed updates survive service restart and deleted shares never resume", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const info = yield* Effect.gen(function* () {
      const service = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      const created = yield* service.publish(publish(session.sessionID))
      remote.state.rejectUpdate = true
      yield* edit(session.sessionID)
      expect((yield* service.flush(session.sessionID).pipe(Effect.flip)).code).toBe("UNAVAILABLE")
      return created
    }).pipe(Effect.scoped)
    expect((yield* db.select().from(PublicSessionShareTable).get().pipe(Effect.orDie))?.dirty).toBe(true)
    expect(remote.snapshots.get(info.id)?.archive.messages).toHaveLength(2)
    remote.state.rejectUpdate = false
    yield* Effect.gen(function* () {
      const service = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      yield* adjust("1 second")
      expect(remote.snapshots.get(info.id)?.archive.messages).toHaveLength(3)
      expect((yield* db.select().from(PublicSessionShareTable).get().pipe(Effect.orDie))?.dirty).toBe(false)
      yield* service.unshare(session.sessionID)
    }).pipe(Effect.scoped)
    const count = remote.requests.length
    yield* Effect.gen(function* () {
      yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch }))
      yield* adjust("10 seconds")
    }).pipe(Effect.scoped)
    expect(remote.requests).toHaveLength(count)
    expect(remote.snapshots.has(info.id)).toBe(false)
  }),
)

it.effect("automatic publication requires account consent for future updates", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const service = yield* PublicSessionShare.Service
    const remote = yield* Remote
    expect(yield* service.auto(session)).toBeUndefined()
    expect(remote.requests).toHaveLength(0)
    const preview = yield* service.preview(session)
    yield* service.publish({
      ...publish(session.sessionID, false),
      previewHash: createHash("sha256").update(JSON.stringify(preview)).digest("hex"),
      remember: true,
    })
    const next = yield* setup
    expect(yield* service.auto(next)).toBeUndefined()
    expect(remote.requests).toHaveLength(1)
    yield* service.unshare(session.sessionID)
    yield* service.publish({ ...publish(session.sessionID), remember: true })
    expect((yield* service.auto(next))?.url).toMatch(/^https:\/\/vectordev.ai\/s\//)
  }),
)

it.effect("the consent to share future sessions automatically can be read and taken back", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const service = yield* PublicSessionShare.Service
    const remote = yield* Remote
    expect(yield* service.automatic()).toEqual({ agreed: false })
    const info = yield* service.publish({ ...publish(session.sessionID), remember: true })
    expect(yield* service.automatic()).toEqual({ agreed: true })
    // Another publication without it, and removing the copy it was given with, leave it as it is.
    yield* service.unshare(session.sessionID)
    yield* service.publish(publish(session.sessionID))
    expect(yield* service.automatic()).toEqual({ agreed: true })

    expect(yield* service.stopAutomatic()).toEqual({ agreed: false })
    expect(yield* service.automatic()).toEqual({ agreed: false })
    const sent = remote.requests.length
    expect(yield* service.auto(yield* setup)).toBeUndefined()
    expect(remote.requests).toHaveLength(sent)
    // What is public already stays until it is removed.
    expect(remote.snapshots.size).toBe(1)
    expect(remote.snapshots.has(info.id)).toBe(false)
    // It can be given again.
    yield* service.unshare(session.sessionID)
    yield* service.publish({ ...publish(session.sessionID), remember: true })
    expect(yield* service.automatic()).toEqual({ agreed: true })
  }),
)

it.effect("taking the consent back also withdraws an automatic copy that never went through", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const service = yield* PublicSessionShare.Service
    const remote = yield* Remote
    yield* service.publish({ ...publish(session.sessionID), remember: true })
    const next = yield* setup
    const asked = yield* setup
    remote.state.rejectCreate = true
    expect((yield* service.auto(next).pipe(Effect.flip)).code).toBe("UNAVAILABLE")
    // This one the person asked for themselves, with future updates.
    expect((yield* service.publish(publish(asked.sessionID)).pipe(Effect.flip)).code).toBe("UNAVAILABLE")
    remote.state.rejectCreate = false
    const attempt = (yield* shareRow(next.sessionID))!

    // A removal the service does not answer is taken up again with the next message.
    remote.state.rejectDelete = true
    expect(yield* service.stopAutomatic()).toEqual({ agreed: false })
    yield* until(Effect.sync(() => remote.requests.at(-1)?.method === "DELETE"))
    expect((yield* shareRow(next.sessionID))?.state).toBe("deleting")
    remote.state.rejectDelete = false
    yield* edit(next.sessionID, "Written after the consent was taken back")
    yield* adjust("1 second")
    yield* until(shareRow(next.sessionID).pipe(Effect.map((row) => row === undefined)))
    expect(remote.tombstones.has(attempt.id)).toBe(true)
    yield* edit(next.sessionID, "Written after the consent was taken back")
    yield* adjust("1 second")

    yield* edit(asked.sessionID)
    yield* adjust("1 second")
    yield* until(shareRow(asked.sessionID).pipe(Effect.map((row) => row?.state === "active")))
    expect(JSON.stringify(remote.requests)).not.toContain("Written after the consent was taken back")
  }),
)

it.effect("taking the consent back leaves a public automatic copy as it is, with nothing added later", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const service = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const { db } = yield* Database.Service
    // The person asked for this one themselves, with its future updates.
    yield* service.publish({ ...publish(session.sessionID), remember: true })
    const automatic = yield* setup
    const info = yield* service.auto(automatic)
    expect(info?.updates).toBe(true)
    const underway = yield* setup
    yield* service.auto(underway)
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    remote.state.updateStarted = started.resolve
    remote.state.holdUpdate = release.promise
    yield* edit(underway.sessionID, "Written before")
    const sending = yield* service.flush(underway.sessionID).pipe(Effect.forkChild)
    yield* Effect.promise(() => started.promise)

    expect(yield* service.stopAutomatic()).toEqual({ agreed: false })
    release.resolve()
    // An update on its way when the consent is taken back does not switch the later ones on again.
    expect((yield* Fiber.join(sending)).updates).toBe(false)
    const shown = yield* db
      .select()
      .from(SessionTable)
      .where(eq(SessionTable.id, automatic.sessionID))
      .get()
      .pipe(Effect.orDie)
    expect(shown?.share_info).toMatchObject({ id: info!.id, updates: false })

    yield* edit(automatic.sessionID, "Written after")
    yield* edit(underway.sessionID, "Written after")
    yield* edit(session.sessionID, "Asked for")
    yield* adjust("1 second")
    yield* until(Effect.sync(() => JSON.stringify(remote.requests).includes("Asked for")))
    yield* service.flush(automatic.sessionID)
    yield* service.flush(underway.sessionID)
    expect(JSON.stringify(remote.requests)).not.toContain("Written after")
    expect(remote.snapshots.size).toBe(3)
    yield* service.unshare(automatic.sessionID)
    expect(remote.snapshots.has(info!.id)).toBe(false)
  }),
)

restarted.effect("an automatic copy withdrawn with the consent is not published at the next start", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const next = yield* setup
    const earlier = yield* setup
    const remote = yield* Remote
    const { db } = yield* Database.Service
    const start = Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })).pipe(
      Effect.map((context) => Context.get(context, PublicSessionShare.Service)),
    )
    yield* Effect.gen(function* () {
      const service = yield* start
      yield* service.publish({ ...publish(session.sessionID), remember: true })
      remote.state.rejectCreate = true
      remote.state.rejectDelete = true
      yield* service.auto(next).pipe(Effect.flip)
      yield* service.auto(earlier).pipe(Effect.flip)
      // Rows stored before Vector recorded who made them count as automatic here.
      yield* db
        .update(PublicSessionShareTable)
        .set({ automatic: null })
        .where(eq(PublicSessionShareTable.session_id, earlier.sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* service.stopAutomatic()
    }).pipe(Effect.scoped)
    remote.state.rejectCreate = false
    remote.state.rejectDelete = false
    const attempts = [(yield* shareRow(next.sessionID))!, (yield* shareRow(earlier.sessionID))!]
    const sent = remote.requests.length
    yield* Effect.gen(function* () {
      yield* start
      yield* adjust("1 second")
      yield* until(Effect.sync(() => attempts.every((row) => remote.tombstones.has(row.id))))
    }).pipe(Effect.scoped)
    expect(remote.requests.slice(sent).map((request) => request.method)).toEqual(["DELETE", "DELETE"])
  }),
)

it.effect("an automatic copy under way when the consent is taken back does not stay public", () =>
  Effect.gen(function* () {
    const session = yield* setup
    const service = yield* PublicSessionShare.Service
    const remote = yield* Remote
    yield* service.publish({ ...publish(session.sessionID), remember: true })
    const next = yield* setup
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    remote.state.createStarted = started.resolve
    remote.state.holdCreate = release.promise
    const sharing = yield* service.auto(next).pipe(Effect.exit, Effect.forkChild)
    yield* Effect.promise(() => started.promise)
    const attempt = (yield* shareRow(next.sessionID))!
    expect(yield* service.stopAutomatic()).toEqual({ agreed: false })
    release.resolve()
    expect(Exit.isFailure(yield* Fiber.join(sharing))).toBe(true)
    yield* until(Effect.sync(() => remote.tombstones.has(attempt.id)))
    expect(remote.snapshots.has(attempt.id)).toBe(false)
    yield* until(shareRow(next.sessionID).pipe(Effect.map((row) => row === undefined)))
  }),
)

test("an automatic copy asks for the consent again as it is stored", () =>
  Effect.gen(function* () {
    const remote = remoteFixture()
    const credentials = { held: 0, asked: Promise.withResolvers<void>(), release: Promise.withResolvers<void>() }
    const layer = AppNodeBuilder.build(
      LayerNode.group([SessionArchive.node, Database.node, EventV2.node, FreeModels.credentialsNode]),
      [
        [
          FreeModels.credentialsNode,
          Layer.succeed(FreeModels.CredentialsService, {
            get: () =>
              Effect.promise(async () => {
                if (credentials.held > 0 && --credentials.held === 0) {
                  credentials.asked.resolve()
                  await credentials.release.promise
                }
                return token
              }),
          }),
        ],
      ],
    )
    yield* Effect.gen(function* () {
      const session = yield* setup
      const next = yield* setup
      const service = Context.get(
        yield* Layer.build(PublicSessionShare.layerWith({ fetch: remote.fetch })),
        PublicSessionShare.Service,
      )
      yield* service.publish({ ...publish(session.sessionID), remember: true })
      const sent = remote.requests.length
      // The second read of the sign-in comes after the consent was found and before the copy is stored.
      credentials.held = 2
      const sharing = yield* service.auto(next).pipe(Effect.forkChild)
      yield* Effect.promise(() => credentials.asked.promise)
      yield* service.stopAutomatic()
      credentials.release.resolve()
      expect(yield* Fiber.join(sharing)).toBeUndefined()
      expect(remote.requests).toHaveLength(sent)
      expect(yield* shareRow(next.sessionID)).toBeUndefined()
    }).pipe(Effect.scoped, Effect.provide(layer))
  }).pipe(Effect.runPromise))

it.effect("zero data retention keeps a held conversation off Vector's servers, live updates included", () =>
  Effect.gen(function* () {
    const shares = yield* PublicSessionShare.Service
    const remote = yield* Remote
    const { db } = yield* Database.Service
    // Background work runs on real promises once the test clock moves; this gives an upload time to start.
    const settle = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)))
    const session = yield* setup
    yield* shares.publish({ ...publish(session.sessionID), remember: true })
    const sent = remote.requests.length

    // While it is on for this computer, a live update uploads nothing, nor does a flush or an automatic share.
    yield* Effect.acquireUseRelease(
      Effect.sync(() => ReviewSessionAdmission.holdEverySession(true)),
      () =>
        Effect.gen(function* () {
          yield* edit(session.sessionID, "Question while held")
          yield* adjust("1 second")
          yield* settle
          expect(remote.requests).toHaveLength(sent)
          expect(yield* shares.flush(session.sessionID).pipe(Effect.flip)).toMatchObject({
            code: "INVALID",
            message: ZdrCopy.SHARE,
          })
          expect(yield* shares.auto(yield* setup)).toBeUndefined()
          expect(remote.requests).toHaveLength(sent)
        }),
      () => Effect.sync(() => ReviewSessionAdmission.holdEverySession(false)),
    )
    // Once it is off, the share's live updates go on.
    yield* edit(session.sessionID)
    yield* adjust("1 second")
    yield* until(Effect.sync(() => remote.requests.length > sent))

    // A session that has sent under it carries its mark, which holds it after it is turned off.
    yield* db
      .update(SessionTable)
      .set({ metadata: { [ReviewSessionAdmission.ZDR_STICKY_METADATA]: { since: 1 } } })
      .where(eq(SessionTable.id, session.sessionID))
      .run()
      .pipe(Effect.orDie)
    const updated = remote.requests.length
    yield* edit(session.sessionID, "Question after it sent under it")
    yield* adjust("1 second")
    yield* settle
    expect(remote.requests).toHaveLength(updated)
    expect(yield* shares.flush(session.sessionID).pipe(Effect.flip)).toMatchObject({ message: ZdrCopy.SHARE })
    expect(yield* shares.publish(publish(session.sessionID)).pipe(Effect.flip)).toMatchObject({
      message: ZdrCopy.SHARE,
    })
    expect(remote.requests).toHaveLength(updated)
    expect(JSON.stringify([...remote.snapshots.values()])).not.toContain("Question after it sent under it")
  }),
)

test("public URL validation is exact and public transport rejects identity and extra data", async () => {
  for (const url of [
    "https://vectordev.ai.evil/s/" + "a".repeat(32),
    "https://vectordev.ai:443/s/" + "a".repeat(32),
    "https://vectordev.ai/s/" + "a".repeat(32) + "?secret=x",
    "http://vectordev.ai/s/" + "a".repeat(32),
  ])
    expect(() => shareID(url)).toThrow()
  const fixture = remoteFixture()
  const id = "a".repeat(32)
  fixture.snapshots.set(id, {
    id,
    url: `https://vectordev.ai/s/${id}`,
    expiresAt: Date.now() + 60000,
    updatedAt: 1,
    revision: 0,
    updates: false,
    archive: source,
  })
  const client = makeShareTransport({ token: async () => undefined, fetch: fixture.fetch })
  expect((await client.read(`https://vectordev.ai/s/${id}`)).archive).toEqual(source)
  fixture.snapshots.set(id, { ...fixture.snapshots.get(id)!, id: "b".repeat(32) })
  await expect(client.read(`https://vectordev.ai/s/${id}`)).rejects.toThrow("different share identity")
  fixture.snapshots.set(id, { ...fixture.snapshots.get(id)!, id, expiresAt: Date.now() - 1 })
  await expect(client.read(`https://vectordev.ai/s/${id}`)).rejects.toThrow("expired")
  fixture.snapshots.set(id, { ...fixture.snapshots.get(id)!, expiresAt: Date.now() + 60_000 })
  const extra = makeShareTransport({
    token: async () => undefined,
    fetch: Object.assign(async () => Response.json({ ...fixture.snapshots.get(id)!, secret: "forbidden" }), {
      preconnect: fetch.preconnect,
    }),
  })
  await expect(extra.read(`https://vectordev.ai/s/${id}`)).rejects.toThrow()
})

test("failed and DELETE requests cancel response bodies and reject redirects", async () => {
  const canceled: string[] = []
  const client = makeShareTransport({
    token: async () => token,
    fetch: Object.assign(
      async (_: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.redirect).toBe("error")
        const body = new ReadableStream({ cancel: () => void canceled.push(init?.method ?? "unknown") })
        return new Response(body, { status: init?.method === "DELETE" ? 200 : 503 })
      },
      { preconnect: fetch.preconnect },
    ),
  })
  await expect(client.read(`https://vectordev.ai/s/${"a".repeat(32)}`)).rejects.toThrow()
  await client.remove("a".repeat(32), "b".repeat(64))
  expect(canceled).toEqual(["GET", "DELETE"])
})

for (const engine of ["v1", "v2"] as const) {
  it.effect(`${engine} local archives preserve ancillary attempt identity and spend, public transcripts omit it`, () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const events = yield* EventV2.Service
      const database = yield* Database.Service
      const original = yield* archives.import({
        archive: source,
        targetEngine: engine,
        location: { directory: AbsolutePath.make("/tmp") },
      })
      const usageID = EventV2.ID.create()
      yield* events.publish(
        SessionEvent.AncillaryUsage,
        {
          sessionID: original.sessionID,
          timestamp: DateTime.makeUnsafe(3),
          usageID,
          purpose: "title",
          model: { id: ModelV2.ID.make("title-model"), providerID: ProviderV2.ID.make("title-provider") },
          cost: 0.125,
          incomplete: true,
          tokens: { input: 25, output: 0, reasoning: 0, cache: { read: 5, write: 0 } },
        },
        { id: usageID },
      )
      const exported = yield* archives.export(original)
      expect(exported.ancillaryUsage).toHaveLength(1)
      expect(exported.ancillaryUsage?.[0]?.usageID).toBe(usageID)
      expect(JSON.stringify(SessionArchive.publicArchive(exported))).not.toContain("ancillaryUsage")
      const encoded =
        "engine" in exported
          ? Schema.encodeSync(SessionArchive.Native)(exported)
          : Schema.encodeSync(SessionArchive.Legacy)(exported)
      const imported = yield* archives.import({ archive: encoded, location: { directory: AbsolutePath.make("/tmp") } })
      const roundtrip = yield* archives.export(imported)
      expect(roundtrip.ancillaryUsage?.[0]).toMatchObject({
        usageID,
        sessionID: imported.sessionID,
        cost: 0.125,
        incomplete: true,
      })
      const row = yield* database.db.select().from(SessionTable).where(eq(SessionTable.id, imported.sessionID)).get()
      expect(row?.cost).toBe(0.125)
      expect(row?.unpriced_steps).toBe(1)
      expect(row?.tokens_input).toBe(25)
      // What `vector export` once wrote for a session of today's engine: the same with the time as text.
      if (!("engine" in exported)) {
        const older = yield* archives.import({
          archive: JSON.parse(JSON.stringify(exported)),
          location: { directory: AbsolutePath.make("/tmp") },
        })
        expect((yield* archives.export(older)).ancillaryUsage?.[0]?.timestamp).toEqual(DateTime.makeUnsafe(3))
        // No other text is taken for a time.
        for (const timestamp of ["3", "", "Dec 24", "1970-01-01T00:00:00"]) {
          const guessed = yield* archives
            .import({
              archive: { ...encoded, ancillaryUsage: [{ ...encoded.ancillaryUsage![0], timestamp }] },
              location: { directory: AbsolutePath.make("/tmp") },
            })
            .pipe(Effect.exit)
          expect([timestamp, Exit.isFailure(guessed)]).toEqual([timestamp, true])
        }
      }
      const duplicate = yield* archives
        .import({
          archive: { ...encoded, ancillaryUsage: [encoded.ancillaryUsage![0], encoded.ancillaryUsage![0]] },
          location: { directory: AbsolutePath.make("/tmp") },
        })
        .pipe(Effect.exit)
      expect(Exit.isFailure(duplicate)).toBe(true)
    }),
  )

  it.effect(`${engine} local archives keep Codium records and counts, and public transcripts carry neither`, () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const events = yield* EventV2.Service
      const database = yield* Database.Service
      const original = yield* archives.import({
        archive: source,
        targetEngine: engine,
        location: { directory: AbsolutePath.make("/tmp") },
      })
      const codium = { id: ModelV2.ID.make("deepseek"), providerID: ProviderV2.ID.make("vector-plan") }
      const tokens = { input: 25, output: 3, reasoning: 0, cache: { read: 5, write: 0 } }
      const usageID = EventV2.ID.create()
      yield* events.publish(
        SessionEvent.AncillaryUsage,
        {
          sessionID: original.sessionID,
          timestamp: DateTime.makeUnsafe(3),
          usageID,
          purpose: "title",
          model: codium,
          cost: 0,
          unpriced: true,
          billing: "codium",
          tokens,
        },
        { id: usageID },
      )
      const exported = yield* archives.export(original)
      expect(exported.info).toMatchObject({ unpricedSteps: 1, codiumSteps: 1 })
      // The archive's steps ran on Codium too: the assistant message, and for V1 its step-finish part, carry the flag.
      const stamped =
        "engine" in exported
          ? Schema.encodeSync(SessionArchive.Native)({
              ...exported,
              messages: exported.messages.map((message) =>
                message.type === "assistant"
                  ? { ...message, model: codium, cost: 0, unpriced: true, billing: "codium" as const, tokens }
                  : message,
              ),
            })
          : Schema.encodeSync(SessionArchive.Legacy)({
              ...exported,
              messages: exported.messages.map((message) =>
                message.info.role === "assistant"
                  ? {
                      info: {
                        ...message.info,
                        providerID: codium.providerID,
                        cost: 0,
                        unpriced: true,
                        billing: "codium" as const,
                        tokens,
                      },
                      parts: [
                        ...message.parts,
                        {
                          id: SessionV1.PartID.ascending(),
                          sessionID: message.info.sessionID,
                          messageID: message.info.id,
                          type: "step-finish" as const,
                          reason: "stop",
                          cost: 0,
                          unpriced: true,
                          billing: "codium" as const,
                          tokens,
                        },
                      ],
                    }
                  : message,
              ),
            })
      const imported = yield* archives.import({ archive: stamped, location: { directory: AbsolutePath.make("/tmp") } })
      const row = yield* database.db.select().from(SessionTable).where(eq(SessionTable.id, imported.sessionID)).get()
      // One Codium step from the transcript and one from the title, and no tokens or dollars from either.
      expect(row).toMatchObject({
        cost: 0,
        unpriced_steps: 2,
        codium_steps: 2,
        tokens_input: 0,
        tokens_output: 0,
        tokens_cache_read: 0,
      })
      const roundtrip = yield* archives.export(imported)
      expect(roundtrip.info).toMatchObject({ unpricedSteps: 2, codiumSteps: 2 })
      expect(roundtrip.ancillaryUsage?.[0]).toMatchObject({ usageID, billing: "codium", tokens })
      // The local archive keeps each step's flag beside its own tokens (label plan D-2).
      expect(
        "engine" in roundtrip
          ? roundtrip.messages.flatMap((message) =>
              message.type === "assistant" ? [{ billing: message.billing, tokens: message.tokens }] : [],
            )
          : roundtrip.messages.flatMap((message) =>
              message.parts.flatMap((part) =>
                part.type === "step-finish" ? [{ billing: part.billing, tokens: part.tokens }] : [],
              ),
            ),
      ).toMatchObject([{ billing: "codium", tokens }])
      const shared = JSON.stringify(SessionArchive.publicArchive(roundtrip))
      for (const key of ["billing", "codiumSteps", "subagentCodiumSteps", "unpriced", "cost", "tokens"])
        expect(shared).not.toContain(`"${key}"`)
    }),
  )

  it.effect(`${engine} local archives keep the usage an older build wrote beside the model learner's`, () =>
    Effect.gen(function* () {
      const archives = yield* SessionArchive.Service
      const events = yield* EventV2.Service
      const original = yield* archives.import({
        archive: source,
        targetEngine: engine,
        location: { directory: AbsolutePath.make("/tmp") },
      })
      const usage = {
        sessionID: original.sessionID,
        timestamp: DateTime.makeUnsafe(3),
        model: { id: ModelV2.ID.make("small-model"), providerID: ProviderV2.ID.make("small-provider") },
        tokens: { input: 4, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
      }
      // A title's usage as builds before the model learner wrote it, version 1, and the learner's, version 2.
      const older = { ...usage, usageID: EventV2.ID.create(), purpose: "title" as const, cost: 0.25 }
      yield* events.publish(SessionEvent.AncillaryUsageV1, older, { id: older.usageID })
      const learner = { ...usage, usageID: EventV2.ID.create(), purpose: "memory" as const, cost: 0.5 }
      yield* events.publish(SessionEvent.AncillaryUsage, learner, { id: learner.usageID })
      const exported = yield* archives.export(original)
      expect(exported.ancillaryUsage?.map((item) => [item.purpose, item.cost])).toEqual([
        ["title", 0.25],
        ["memory", 0.5],
      ])
      // An older build decodes version 1 alone, so it skips the learner's usage rather than failing on it.
      const encoded = Schema.encodeSync(SessionEvent.AncillaryUsage.data)(
        SessionEvent.AncillaryUsage.data.make(learner),
      )
      expect(Option.isNone(Schema.decodeUnknownOption(SessionEvent.AncillaryUsageV1.data)(encoded))).toBe(true)
    }),
  )
}

test("run credentials are refused before an authenticated sharing request", async () => {
  let sent = 0
  const client = makeShareTransport({
    token: async () => "vrt_e30.c2ln",
    fetch: Object.assign(
      async () => {
        sent++
        throw new Error("A run token must never reach sharing")
      },
      { preconnect: fetch.preconnect },
    ),
  })
  await expect(client.remove("a".repeat(32), "b".repeat(64))).rejects.toThrow("Sign in to your Vector account")
  expect(sent).toBe(0)
})
