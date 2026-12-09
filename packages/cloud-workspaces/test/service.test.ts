import { afterEach, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createWorkspaceService, type WorkspaceRuntime } from "../src/service"
import { snapshotDigest } from "../src/docker"
import { WorkspacePublishError, type publishWorkspaceChanges } from "../src/github"
import { parsePublicWorkspace, type CloudWorkspace } from "../src/protocol"
import { signWorkspaceRequest } from "../src/signing"
import { WorkspaceStore } from "../src/store"

const owner = "69b887b6-2893-471c-a8fc-23cb58756c7d"
const other = "1d2cc251-0663-493d-b78a-c592683d2129"
const secret = "host-secret-".repeat(5)
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function fixture(input: { modelLimit?: number; maxActive?: number; publish?: typeof publishWorkspaceChanges } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "vector-workspace-service-"))
  let clock = 1780000000000
  const state = {
    createFailure: false,
    stopFailure: false,
    modelFailure: false,
    calls: 0,
    starts: 0,
    stops: 0,
    requests: [] as { id: string; password: string; path: string; init: RequestInit }[],
    creation: undefined as unknown,
    saved: [] as unknown[],
    containers: new Map<string, "running" | "stopped">(),
    modelHeaders: "",
    snapshotText: "new content",
    publications: [] as unknown[],
    connectOff: false,
  }
  const failedStops = new Set<string>()
  const runtime: WorkspaceRuntime = {
    async create(value) {
      state.creation = value
      if (state.createFailure) throw new Error("PRIVATE-CREDENTIAL")
      state.containers.set(value.id, "running")
      return { state: "running", port: 12345, baseCommit: "a".repeat(40) }
    },
    async start(id) {
      state.starts++
      state.containers.set(id, "running")
      return { state: "running", port: 12345 }
    },
    async inspect(id) {
      return { state: state.containers.get(id) ?? "missing" }
    },
    async stop(id) {
      state.stops++
      if (state.stopFailure || failedStops.has(id)) throw new Error("PRIVATE-CREDENTIAL")
      if (state.containers.has(id)) state.containers.set(id, "stopped")
    },
    async remove(id) {
      state.containers.delete(id)
    },
    async health() {
      return true
    },
    async snapshot(id, input) {
      if (state.containers.get(id) !== "stopped") throw new Error("Snapshot requires pause.")
      const snapshot = {
        baseCommit: input.baseCommit,
        changes: [
          { path: "README.md", mode: "100644" as const, content: Buffer.from(state.snapshotText).toString("base64") },
        ],
        diff: `--- README.md\n+++ README.md\n+${state.snapshotText}\n`,
      }
      return { ...snapshot, digest: snapshotDigest(snapshot) }
    },
    async request(id, password, path, init = {}) {
      state.requests.push({ id, password, path, init })
      if (state.connectOff && path.startsWith("/experimental/"))
        return Response.json({ code: "disabled", message: "ENGINE-CONNECT-DETAIL" }, { status: 400 })
      if (path.includes("prompt_async")) {
        state.saved.push(JSON.parse(String(init.body)))
        return new Response(null, { status: 204 })
      }
      const message = /\/message\/(msg_[A-Za-z0-9]+)/.exec(path)?.[1]
      if (message) {
        const saved = state.saved.find(
          (item) => typeof item === "object" && item !== null && "messageID" in item && item.messageID === message,
        )
        return saved
          ? Response.json({ info: { id: message, role: "user" }, parts: [] })
          : new Response(null, { status: 404 })
      }
      return Response.json(state.saved)
    },
  }
  const upstream: typeof fetch = Object.assign(
    async (_request: string | URL | Request, init?: RequestInit) => {
      state.calls++
      state.modelHeaders = new Headers(init?.headers).get("authorization") ?? ""
      if (state.modelFailure) throw new Error("PRIVATE-UPSTREAM-KEY")
      return Response.json({ choices: [{ message: { role: "assistant", content: "Cloud reply" } }] })
    },
    { preconnect: fetch.preconnect },
  )
  let store = new WorkspaceStore({
    path: join(directory, "workspaces.sqlite"),
    maxActivePerAccount: input.maxActive ?? 1,
    now: () => clock,
  })
  const make = () =>
    createWorkspaceService({
      store,
      runtime,
      secret,
      nonceDatabase: join(directory, "requests.sqlite"),
      relayOrigin: "http://host.docker.internal:4097",
      model: { id: "example", name: "Example", origin: "https://models.example/v1", key: "PRIVATE-UPSTREAM-KEY" },
      maxModelCalls: input.modelLimit ?? 5,
      maxRunMs: 60000,
      now: () => clock,
      fetch: upstream,
      publish:
        input.publish ??
        (async (input) => {
          state.publications.push(input)
          return {
            url: `https://github.com/${input.repository}/pull/1`,
            branch: `vector/${input.workspaceId}`,
            commit: "b".repeat(40),
          }
        }),
    })
  let service = make()
  const signed = (accountId: string, path: string, body?: unknown, nonce = randomUUID()) => {
    const raw = body === undefined ? "" : JSON.stringify(body)
    const method = body === undefined ? "GET" : "POST"
    return new Request(`http://service${path}`, {
      method,
      headers: signWorkspaceRequest({ secret, accountId, method, path, body: raw, now: clock, nonce }),
      ...(body === undefined ? {} : { body: raw }),
    })
  }
  const call = (path: string, body?: unknown, accountId = owner) => service.fetch(signed(accountId, path, body))
  async function turn(id: string, text: string) {
    const result = (await (
      await call(`/workspaces/${id}/engine`, {
        path: "/session/ses_saved/message_id",
        method: "POST",
        body: { requestID: randomUUID() },
      })
    ).json()) as { messageID: string }
    return { messageID: result.messageID, parts: [{ type: "text", text }] }
  }
  async function create() {
    const response = await call("/workspaces", {
      repository: "fixture/repository",
      idempotencyKey: randomUUID(),
      githubToken: "github_fixture_credential_only_init",
    })
    const value = (await response.json()) as { workspace: { id: string } }
    await service.settle()
    return value.workspace.id
  }
  const model = (
    id: string,
    body: NonNullable<RequestInit["body"]> = JSON.stringify({
      model: "example",
      messages: [{ role: "user", content: "hello" }],
      max_tokens: 20,
    }),
  ) => {
    const password = store.get(owner, id)!.enginePassword
    return service.fetch(
      new Request(`http://service/model/${id}/v1/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${password}` },
        body,
      }),
    )
  }
  cleanups.push(async () => {
    await service.close()
    store.close()
    rmSync(directory, { recursive: true, force: true })
  })
  return {
    state,
    failedStops,
    runtime,
    signed,
    call,
    create,
    model,
    turn,
    get service() {
      return service
    },
    get store() {
      return store
    },
    directory,
    advance: (milliseconds: number) => {
      clock += milliseconds
    },
    async restart() {
      await service.close()
      store.close()
      store = new WorkspaceStore({
        path: join(directory, "workspaces.sqlite"),
        maxActivePerAccount: input.maxActive ?? 1,
        now: () => clock,
      })
      service = make()
      await service.recover()
    },
  }
}

test("account ownership, replay rejection and fixed engine routing hold across the control plane", async () => {
  const value = fixture()
  const nonce = randomUUID()
  const first = await value.service.fetch(value.signed(owner, "/workspaces", undefined, nonce))
  expect(first.status).toBe(200)
  expect((await value.service.fetch(value.signed(owner, "/workspaces", undefined, nonce))).status).toBe(409)
  const id = await value.create()
  const list = await (await value.call("/workspaces")).text()
  expect(list).not.toContain("enginePassword")
  expect(list).not.toContain("PRIVATE")
  expect(JSON.parse(list).workspaces[0].state).toBe("running")
  expect((await value.call(`/workspaces/${id}/engine`, { path: "/session", method: "GET" }, other)).status).toBe(404)
  expect(
    (await value.call(`/workspaces/${id}/engine`, { path: "/session?directory=/other", method: "GET" })).status,
  ).toBe(400)
  expect((await value.call(`/workspaces/${id}/engine`, { path: "/session?limit=50", method: "GET" })).status).toBe(200)
  expect(value.state.requests[0]!.path).toContain("directory=%2Fdata%2Frepository")
  expect(new Headers(value.state.requests[0]!.init.headers).get("x-vector-directory")).toBe("/data/repository")
  expect(value.state.creation).toMatchObject({
    credential: "github_fixture_credential_only_init",
    model: { maxOutputTokens: 4096 },
  })
  expect(JSON.stringify(value.state.creation)).not.toContain("PRIVATE-UPSTREAM-KEY")
})

test("connected tools reach only the caller's own workspace engine, with its credential and fixed folder (CW-24b)", async () => {
  const value = fixture()
  const id = await value.create()
  const engine = (command: unknown, accountId = owner) => value.call(`/workspaces/${id}/engine`, command, accountId)
  const run = "cr_0123456789abABCDEFGHIJKLMN"
  const start = "/experimental/session/ses_saved/connect"
  const review = { to: "vectorscope", target: { kind: "branch", base: "main" }, background: true }
  for (const item of [
    {
      command: { path: "/experimental/connect?sessionID=ses_saved", method: "GET" },
      forwarded: "/experimental/connect?sessionID=ses_saved&directory=%2Fdata%2Frepository",
    },
    {
      command: { path: "/experimental/connect/runs?sessionID=ses_saved", method: "GET" },
      forwarded: "/experimental/connect/runs?sessionID=ses_saved&directory=%2Fdata%2Frepository",
    },
    {
      command: { path: `/experimental/connect/runs/${run}`, method: "GET" },
      forwarded: `/experimental/connect/runs/${run}?directory=%2Fdata%2Frepository`,
    },
    {
      command: { path: `/experimental/connect/runs/${run}/cancel`, method: "POST", body: {} },
      forwarded: `/experimental/connect/runs/${run}/cancel?directory=%2Fdata%2Frepository`,
    },
    {
      command: { path: start, method: "POST", body: review },
      forwarded: `${start}?directory=%2Fdata%2Frepository`,
    },
  ]) {
    expect((await engine(item.command)).status).toBe(200)
    const sent = value.state.requests.at(-1)!
    expect(sent.id).toBe(id)
    expect(sent.password).toBe(value.store.get(owner, id)!.enginePassword)
    expect(sent.path).toBe(item.forwarded)
    expect(sent.init.method).toBe(item.command.method)
    // No forwarding or guest header goes to the engine, so its owner-only connect rules see the workspace's owner.
    expect([...new Headers(sent.init.headers).keys()]).toEqual(["content-type", "x-vector-directory"])
    expect(sent.init.body).toBe("body" in item.command ? JSON.stringify(item.command.body) : undefined)
  }
  const count = value.state.requests.length
  for (const command of [
    { path: "/experimental/connect?sessionID=ses_saved", method: "GET" },
    { path: "/experimental/connect/runs?sessionID=ses_saved", method: "GET" },
    { path: `/experimental/connect/runs/${run}`, method: "GET" },
    { path: `/experimental/connect/runs/${run}/cancel`, method: "POST" },
    { path: start, method: "POST", body: review },
  ])
    expect((await engine(command, other)).status).toBe(404)
  for (const command of [
    { path: "/experimental/connect/review", method: "POST", body: { ...review, requestKey: randomUUID() } },
    { path: "/experimental/connect/findings", method: "POST", body: {} },
    { path: `/experimental/connect/runs/${run}/dismiss`, method: "POST", body: {} },
    { path: start, method: "POST", body: { ...review, action: "fix" } },
    { path: start, method: "POST", body: { ...review, background: false } },
    { path: "/experimental/connect/runs", method: "GET" },
    { path: "/experimental/connect?sessionID=ses_saved&directory=/other", method: "GET" },
  ])
    expect((await engine(command)).status).toBe(400)
  expect(value.state.requests).toHaveLength(count)
})

test("the engine's connect refusal stays generic, and a retiring engine starts no connect review (CW-24b)", async () => {
  const value = fixture()
  const id = await value.create()
  value.state.connectOff = true
  const refused = await value.call(`/workspaces/${id}/engine`, {
    path: "/experimental/connect/runs?sessionID=ses_saved",
    method: "GET",
  })
  expect(refused.status).toBe(409)
  const text = await refused.text()
  expect(JSON.parse(text)).toMatchObject({ error: { code: "ENGINE_REQUEST_FAILED" } })
  expect(text).not.toContain("ENGINE-CONNECT-DETAIL")
  expect(value.state.requests).toHaveLength(1)
  value.state.stopFailure = true
  expect((await value.call(`/workspaces/${id}/stop`, {})).status).toBe(503)
  const retiring = await value.call(`/workspaces/${id}/engine`, {
    path: "/experimental/session/ses_saved/connect",
    method: "POST",
    body: { to: "vectorscope", target: { kind: "uncommitted" }, background: true },
  })
  expect(retiring.status).toBe(409)
  expect(await retiring.json()).toMatchObject({ error: { code: "WORKSPACE_RETIRING" } })
  expect(value.state.requests).toHaveLength(1)
  value.state.stopFailure = false
  await value.service.reap()
  expect(value.store.get(owner, id)!.state).toBe("stopped")
})

test("saved chats survive pause, service restart and explicit resume without replaying a turn", async () => {
  const value = fixture()
  const id = await value.create()
  const turn = await value.turn(id, "Keep this saved")
  expect(
    (
      await value.call(`/workspaces/${id}/engine`, {
        path: "/session/ses_saved/prompt_async",
        method: "POST",
        body: turn,
      })
    ).status,
  ).toBe(200)
  const count = value.state.requests.length
  await value.restart()
  expect(value.store.get(owner, id)!.state).toBe("stopped")
  expect(value.state.starts).toBe(0)
  expect(value.state.requests).toHaveLength(count)
  expect((await value.call(`/workspaces/${id}/start`, {})).status).toBe(202)
  await value.service.settle()
  const saved = await value.call(`/workspaces/${id}/engine`, { path: "/session/ses_saved/message", method: "GET" })
  expect(await saved.json()).toEqual([turn])
  expect(value.state.requests.filter((item) => item.path.includes("prompt_async"))).toHaveLength(1)
  expect((await value.model(id)).status).toBe(422) // Recovery block needs a new explicit turn, not engine retry.
})

test("primary model keys stay server-side and durable limits do not reset on restart", async () => {
  const value = fixture({ modelLimit: 1 })
  const id = await value.create()
  const result = await value.model(id)
  expect(result.status).toBe(200)
  expect(await result.text()).toContain("Cloud reply")
  expect(value.state.modelHeaders).toBe("Bearer PRIVATE-UPSTREAM-KEY")
  expect(value.store.get(owner, id)!.modelCalls).toBe(1)
  expect((await value.model(id)).status).toBe(422)
  expect(value.state.calls).toBe(1)
  await value.restart()
  expect(value.store.get(owner, id)!.modelCalls).toBe(1)
})

test("unknown model outcomes block automatic paid retries until a new explicit user turn", async () => {
  const value = fixture()
  const id = await value.create()
  value.state.modelFailure = true
  const result = await value.model(id)
  expect(result.status).toBe(422)
  expect(await result.text()).not.toContain("PRIVATE-UPSTREAM-KEY")
  value.state.modelFailure = false
  expect((await value.model(id)).status).toBe(422)
  expect(value.state.calls).toBe(1)
  await value.call(`/workspaces/${id}/engine`, {
    path: "/session/ses_saved/prompt_async",
    method: "POST",
    body: await value.turn(id, "Continue after review"),
  })
  expect(await (await value.model(id)).text()).toContain("Cloud reply")
  expect(value.state.calls).toBe(2)
})

test("slow request bodies cannot bypass one in-flight model admission", async () => {
  const value = fixture()
  const id = await value.create()
  const controllers: ReadableStreamDefaultController<Uint8Array>[] = []
  const body = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controllers.push(controller)
      },
    })
  const a = value.model(id, body())
  const b = value.model(id, body())
  const bytes = new TextEncoder().encode(
    JSON.stringify({ model: "example", messages: [{ role: "user", content: "hello" }] }),
  )
  controllers.forEach((controller) => {
    controller.enqueue(bytes)
    controller.close()
  })
  const results = await Promise.all([a, b])
  expect(results.map((item) => item.status).sort()).toEqual([200, 429])
  await Promise.all(results.map((item) => item.text()))
  expect(value.state.calls).toBe(1)
})

test("hard lifetime and uncertain cleanup refuse more paid work without releasing its slot", async () => {
  const value = fixture()
  const id = await value.create()
  value.advance(60001)
  expect((await value.model(id)).status).toBe(422)
  expect(value.state.calls).toBe(0)
  value.state.stopFailure = true
  expect((await value.call(`/workspaces/${id}/stop`, {})).status).toBe(503)
  expect(value.store.get(owner, id)!.state).toBe("running")
  await value.restart()
  expect(value.store.get(owner, id)!.state).toBe("running")
  expect((await value.model(id)).status).toBe(422)
  value.state.stopFailure = false
  await value.service.reap()
  expect(value.store.get(owner, id)!.state).toBe("stopped")
})

test("failed initialization retains quota until cleanup succeeds and never leaks its exception", async () => {
  const value = fixture()
  value.state.createFailure = true
  value.state.stopFailure = true
  const id = await value.create()
  expect(value.store.get(owner, id)!.state).toBe("creating")
  value.state.stopFailure = false
  await value.service.recover()
  expect(value.store.get(owner, id)!.state).toBe("error")
  const response = await value.call(`/workspaces/${id}/delete`, {})
  expect(response.status).toBe(200)
  expect(value.store.get(owner, id)).toBeUndefined()
})

test("account closure durably blocks the workspace and removes its saved data without relying on browser access", async () => {
  const value = fixture()
  const id = await value.create()
  const password = value.store.get(owner, id)!.enginePassword
  expect((await value.call("/accounts/close", {})).status).toBe(202)
  expect((await value.call("/workspaces")).status).toBe(403)
  await value.service.settle()
  expect(value.store.list(owner)).toEqual([])
  expect(value.state.containers.size).toBe(0)
  const request = new Request(`http://service/model/${id}/v1/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${password}` },
    body: JSON.stringify({ model: "example", messages: [{ role: "user", content: "hello" }] }),
  })
  expect((await value.service.fetch(request)).status).toBe(401)
  expect(value.state.calls).toBe(0)
  await value.restart()
  expect((await value.call("/workspaces")).status).toBe(403)
})

test("account closure answers how many workspaces are still to erase, and the reaper reports any it leaves behind", async () => {
  const value = fixture({ maxActive: 2 })
  const kept = await value.create()
  await value.create()
  value.failedStops.add(kept)
  const first = await value.call("/accounts/close", {})
  expect(first.status).toBe(202)
  expect(await first.json()).toEqual({ closed: true, remaining: 2 })
  await value.service.settle()
  // One container keeps refusing to stop: its workspace and data stay, the answer says so, and the reaper fails loudly
  // (main.ts logs it) instead of retrying in silence.
  expect(await (await value.call("/accounts/close", {})).json()).toEqual({ closed: true, remaining: 1 })
  await expect(value.service.reap()).rejects.toThrow("still need cleanup")
  expect(value.store.list(owner).map((workspace) => workspace.id)).toEqual([kept])
  value.failedStops.clear()
  await value.service.reap()
  expect(value.store.list(owner)).toEqual([])
  expect(await (await value.call("/accounts/close", {})).json()).toEqual({ closed: true, remaining: 0 })
})

test("account ids are fenced lower-case, whatever case the close was signed in", async () => {
  const value = fixture()
  const id = await value.create()
  const closed = await value.call("/accounts/close", {}, owner.toUpperCase())
  expect(await closed.json()).toEqual({ closed: true, remaining: 1 })
  expect((await value.call("/workspaces")).status).toBe(403)
  expect((await value.call(`/workspaces/${id}/start`, {})).status).toBe(403)
  await value.service.settle()
  expect(value.store.list(owner)).toEqual([])
  // A fence an earlier version stored in the signed case moves to lower case when the service starts.
  expect((await value.call("/workspaces", undefined, other)).status).toBe(200)
  const database = new Database(join(value.directory, "requests.sqlite"))
  database.query("INSERT INTO closed_account(account,closed_at) VALUES (?,?)").run(other.toUpperCase(), 1)
  database.close()
  await value.restart()
  expect((await value.call("/workspaces", undefined, other)).status).toBe(403)
  expect((await value.call("/workspaces", undefined, other.toUpperCase())).status).toBe(403)
})

test("closed accounts keep their paid-work fence even when cleanup needs a retry", async () => {
  const value = fixture()
  const id = await value.create()
  value.state.stopFailure = true
  expect((await value.call("/accounts/close", {})).status).toBe(202)
  await value.service.settle()
  expect(value.store.active()).toHaveLength(1)
  expect((await value.model(id)).status).toBe(401)
  value.state.stopFailure = false
  await value.service.reap()
  await value.service.settle()
  expect(value.store.list(owner)).toEqual([])
})

test("publication requires a paused, unchanged reviewed snapshot and persists its receipt for an ambiguous retry", async () => {
  const value = fixture()
  const id = await value.create()
  const initial = await value.call(`/workspaces/${id}/publish`, {
    digest: "a".repeat(64),
    githubToken: "github_fixture_credential_only_publish",
    title: "Update the README",
  })
  expect(initial.status).toBe(409)
  const review = (await (await value.call(`/workspaces/${id}/changes`, {})).json()) as {
    workspace: { state: string }
    changes: { digest: string; diff: string }
  }
  expect(review.workspace.state).toBe("stopped")
  expect(review.changes.diff).toContain("new content")
  value.state.snapshotText = "changed after review"
  expect(
    (
      await value.call(`/workspaces/${id}/publish`, {
        digest: review.changes.digest,
        githubToken: "github_fixture_credential_only_publish",
        title: "Update the README",
      })
    ).status,
  ).toBe(409)
  expect(value.state.publications).toHaveLength(0)
  value.state.snapshotText = "new content"
  const publish = () =>
    value.call(`/workspaces/${id}/publish`, {
      digest: review.changes.digest,
      githubToken: "github_fixture_credential_only_publish",
      title: "Update the README",
    })
  const result = await publish()
  expect(result.status).toBe(200)
  expect(await result.text()).not.toContain("github_fixture_credential")
  expect(value.state.publications).toHaveLength(1)
  expect(value.state.publications[0]).toMatchObject({
    baseCommit: "a".repeat(40),
    token: "github_fixture_credential_only_publish",
  })
  await value.restart()
  expect((await publish()).status).toBe(200)
  expect(value.state.publications).toHaveLength(1)
})

test("account closure cancels a publication already awaiting GitHub before cleanup retries", async () => {
  let began: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    began = resolve
  })
  let cancelled = false
  const value = fixture({
    publish: async (input) => {
      began!()
      await new Promise<void>((_resolve, reject) => {
        input.signal!.addEventListener(
          "abort",
          () => {
            cancelled = true
            reject(new WorkspacePublishError("github_unavailable"))
          },
          { once: true },
        )
      })
      throw new Error("Publication must not continue after account closure.")
    },
  })
  const id = await value.create()
  const review = (await (await value.call(`/workspaces/${id}/changes`, {})).json()) as { changes: { digest: string } }
  const publishing = value.call(`/workspaces/${id}/publish`, {
    digest: review.changes.digest,
    githubToken: "github_fixture_credential_only_publish",
    title: "Update the README",
  })
  await started
  expect((await value.call("/accounts/close", {})).status).toBe(202)
  expect((await publishing).status).toBe(409)
  expect(cancelled).toBe(true)
  await value.service.settle()
  await value.service.reap()
  await value.service.settle()
  expect(value.store.list(owner)).toEqual([])
})

test("a new prompt cannot unblock an engine whose retirement is still uncertain", async () => {
  const value = fixture()
  const id = await value.create()
  const turn = await value.turn(id, "A new turn")
  value.state.stopFailure = true
  expect((await value.call(`/workspaces/${id}/stop`, {})).status).toBe(503)
  expect(
    (
      await value.call(`/workspaces/${id}/engine`, {
        path: "/session/ses_saved/prompt_async",
        method: "POST",
        body: turn,
      })
    ).status,
  ).toBe(409)
  expect((await value.model(id)).status).toBe(422)
  expect(value.state.requests).toHaveLength(0)
  value.state.stopFailure = false
  await value.service.reap()
  expect(value.store.get(owner, id)!.state).toBe("stopped")
  await value.call(`/workspaces/${id}/start`, {})
  await value.service.settle()
  expect(
    (
      await value.call(`/workspaces/${id}/engine`, {
        path: "/session/ses_saved/prompt_async",
        method: "POST",
        body: turn,
      })
    ).status,
  ).toBe(200)
})

test("an unavailable container does not starve another workspace's account erasure", async () => {
  const value = fixture({ maxActive: 2 })
  const first = await value.create()
  const second = await value.create()
  value.failedStops.add(first)
  await value.call("/accounts/close", {})
  await value.service.settle()
  expect(value.store.get(owner, first)).toBeDefined()
  expect(value.store.get(owner, second)).toBeUndefined()
  value.failedStops.clear()
  await value.service.reap()
  await value.service.settle()
  expect(value.store.list(owner)).toEqual([])
})

test("allocated turns are durably confirmed and an explicit retry cannot dispatch or modify them twice", async () => {
  const value = fixture()
  const id = await value.create()
  const turn = await value.turn(id, "Keep this exact turn")
  const send = (body: unknown) =>
    value.call(`/workspaces/${id}/engine`, { path: "/session/ses_saved/prompt_async", method: "POST", body })
  expect((await send(turn)).status).toBe(200)
  expect((await send(turn)).status).toBe(200)
  expect(value.state.saved).toHaveLength(1)
  expect(value.state.requests.filter((request) => request.path.includes("prompt_async"))).toHaveLength(1)
  expect((await send({ ...turn, parts: [{ type: "text", text: "Changed intent" }] })).status).toBe(409)
  expect((await send({ ...turn, messageID: "msg_0123456789abABCDEFGHIJKLMN" })).status).toBe(400)
})

test("workspace answers carry the model allowance and the running lifetime only as whole percentages, rounded down", async () => {
  const value = fixture({ modelLimit: 4 })
  const id = await value.create()
  const usage = async () =>
    ((await (await value.call("/workspaces")).json()) as { workspaces: { usage: unknown }[] }).workspaces[0]!.usage
  const admit = async () => {
    const result = await value.model(id)
    expect(result.status).toBe(200)
    await result.text()
  }
  expect(await usage()).toEqual({ model: 0, time: 0 })
  // A clock behind the stored running start reads 0, never a negative share that the gateway's parser would refuse.
  value.advance(-1000)
  const behind = (await (await value.call("/workspaces")).json()) as { workspaces: unknown[] }
  expect(parsePublicWorkspace(behind.workspaces[0]).usage).toEqual({ model: 0, time: 0 })
  value.advance(1000)
  await admit()
  expect(await usage()).toEqual({ model: 25, time: 0 })
  value.advance(30_000)
  expect(await usage()).toEqual({ model: 25, time: 50 })
  value.advance(29_700)
  await admit()
  await admit()
  await admit()
  expect((await value.model(id)).status).toBe(422)
  expect(value.state.calls).toBe(4)
  // 99.5% of the running lifetime still reads 99, so 100 appears only once a limit is reached.
  expect(await usage()).toEqual({ model: 100, time: 99 })
  value.advance(1000)
  expect(await usage()).toEqual({ model: 100, time: 100 })
  const stopped = await (await value.call(`/workspaces/${id}/stop`, {})).text()
  expect(JSON.parse(stopped).workspace.usage).toEqual({ model: 100, time: 0 })
  const list = await (await value.call("/workspaces")).text()
  expect(JSON.parse(list).workspaces[0].usage).toEqual({ model: 100, time: 0 })
  for (const text of [stopped, list])
    for (const key of ["modelCalls", "runningSince", "maxModelCalls", "maxCalls", "maxRunMs"])
      expect(text).not.toContain(key)
  await value.restart()
  expect(await usage()).toEqual({ model: 100, time: 0 })
})

test("every workspace answer carries usage in the form the gateway's shared parser accepts", async () => {
  const value = fixture()
  const check = async (response: Response, usage: { model: number; time: number }) => {
    const body = (await response.json()) as { workspace: CloudWorkspace; changes?: { digest: string } }
    expect(body.workspace.usage).toEqual(usage)
    expect(parsePublicWorkspace(body.workspace)).toEqual(body.workspace)
    return body
  }
  const created = await value.call("/workspaces", { repository: "fixture/repository", idempotencyKey: randomUUID() })
  expect(created.status).toBe(202)
  const id = (await check(created, { model: 0, time: 0 })).workspace.id
  await value.service.settle()
  const admitted = await value.model(id)
  expect(admitted.status).toBe(200)
  await admitted.text()
  value.advance(6000)
  const running = await value.call(`/workspaces/${id}/start`, {})
  expect(running.status).toBe(200)
  await check(running, { model: 20, time: 10 })
  const listed = (await (await value.call("/workspaces")).json()) as { workspaces: CloudWorkspace[] }
  expect(listed.workspaces[0]!.usage).toEqual({ model: 20, time: 10 })
  expect(parsePublicWorkspace(listed.workspaces[0])).toEqual(listed.workspaces[0]!)
  await check(await value.call(`/workspaces/${id}/stop`, {}), { model: 20, time: 0 })
  const started = await value.call(`/workspaces/${id}/start`, {})
  expect(started.status).toBe(202)
  await check(started, { model: 20, time: 0 })
  await value.service.settle()
  const review = await check(await value.call(`/workspaces/${id}/changes`, {}), { model: 20, time: 0 })
  const publish = () =>
    value.call(`/workspaces/${id}/publish`, {
      digest: review.changes!.digest,
      githubToken: "github_fixture_credential_only_publish",
      title: "Update the README",
    })
  await check(await publish(), { model: 20, time: 0 })
  await check(await publish(), { model: 20, time: 0 })
  expect(value.state.publications).toHaveLength(1)
})

// Each publication failure says what went wrong. A token that cannot push used to read as "could not be confirmed",
// which sent people to review unchanged files again instead of to their token.
test("a refused publication says why, without the token", async () => {
  const expected = {
    repository_access_denied:
      "GitHub refused this token. Use a token that can push a branch and open a pull request in this repository.",
    base_branch_changed:
      "The base branch changed on GitHub after this workspace started. Vector does not publish over a changed base branch.",
    publication_conflict:
      "GitHub reported a conflict with an existing branch or pull request. Review the changes again before retrying; Vector will not force-push or merge them.",
    no_changes: "There are no changes to publish.",
    invalid_publication: "The reviewed changes could not be published. Review them again before retrying.",
    github_unavailable:
      "GitHub publication could not be confirmed. Review the changes again before retrying; Vector will not force-push or merge them.",
  } as const
  for (const [code, message] of Object.entries(expected)) {
    const value = fixture({
      publish: async () => {
        throw new WorkspacePublishError(code as keyof typeof expected)
      },
    })
    const id = await value.create()
    const review = (await (await value.call(`/workspaces/${id}/changes`, {})).json()) as {
      changes: { digest: string }
    }
    const result = await value.call(`/workspaces/${id}/publish`, {
      digest: review.changes.digest,
      githubToken: "github_fixture_credential_refused",
      title: "Update the README",
    })
    const text = await result.text()
    expect({ code, status: result.status, body: JSON.parse(text) }).toEqual({
      code,
      status: 409,
      body: { error: { code: "GITHUB_PUBLICATION_FAILED", message } },
    })
    expect(text).not.toContain("github_fixture_credential")
  }
})
