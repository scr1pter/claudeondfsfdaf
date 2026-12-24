import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { parse } from "jsonc-parser"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { Flag } from "@vectordevai/core/flag/flag"
import { Global } from "@vectordevai/core/global"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { Config } from "../../src/config/config"
import { AppRuntime } from "../../src/effect/app-runtime"
import { ServerAuth } from "../../src/server/auth"
import { Server } from "../../src/server/server"
import { ZdrState } from "../../src/zdr/state"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { useManagedPolicyFixture } from "../fixture/managed-policy"
import { NetworkGuard } from "../../../core/test/lib/network-guard"
import { testProviderConfig } from "../lib/test-provider"

// The zero data retention API over a real listener with an owner and an invited guest: every /zdr route is the owner's,
// GET answers while it is off with what each model would do, a change that loosens it needs `confirm` and writes nothing
// without it, a held change applies only as the owner saw it, a Vector the agent started cannot loosen it, and a company
// lock refuses every change. No model is called: the routes only decide. Each test starts with it off and no `zdr` key.

NetworkGuard.use()

const keys = [
  "VECTOR_SERVER_USERNAME",
  "VECTOR_SERVER_PASSWORD",
  "VECTOR_SERVER_GUEST_USERNAME",
  "VECTOR_SERVER_GUEST_PASSWORD",
  "VECTOR_SERVER_GUEST_WORKSPACES",
  "VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES",
  "VECTOR_DISABLE_DEFAULT_PLUGINS",
  ChildEnvironment.AGENT_MARKER,
] as const
const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
const previousWorkspaceID = Flag.VECTOR_WORKSPACE_ID
const basic = (username: string, password: string) => ServerAuth.header({ username, password }) ?? ""
const owner = { authorization: basic("vector", "owner-secret") }
const guest = { authorization: basic("guest", "guest-secret") }
const GLOBAL_FILES = ["config.json", "vector.json", "vector.jsonc"].map((file) => path.join(Global.Path.config, file))
const originals = GLOBAL_FILES.map((file) => (existsSync(file) ? readFileSync(file, "utf8") : undefined))
const confirmedBefore = ZdrState.confirmedFiles().map((file) =>
  existsSync(file) ? readFileSync(file, "utf8") : undefined,
)
const today = new Date().toLocaleDateString("en-CA")

let listener: Awaited<ReturnType<typeof Server.listen>>
let shared: Awaited<ReturnType<typeof tmpdir>>

beforeAll(async () => {
  // A model server on this computer, which zero data retention keeps, and Anthropic's API, which needs an agreement.
  const base = testProviderConfig("http://127.0.0.1:9/v1")
  shared = await tmpdir({
    git: true,
    trusted: true,
    config: {
      ...base,
      provider: { ...base.provider, anthropic: { options: { apiKey: "sk-ant-synthetic-not-a-key" } } },
    },
  })
  Object.assign(process.env, {
    VECTOR_SERVER_USERNAME: "vector",
    VECTOR_SERVER_PASSWORD: "owner-secret",
    VECTOR_SERVER_GUEST_USERNAME: "guest",
    VECTOR_SERVER_GUEST_PASSWORD: "guest-secret",
    VECTOR_SERVER_GUEST_WORKSPACES: "wrk_allowed",
    VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES: JSON.stringify({ wrk_allowed: shared.path }),
    VECTOR_DISABLE_DEFAULT_PLUGINS: "1",
  })
  Flag.VECTOR_WORKSPACE_ID = "wrk_allowed"
  listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
})

// Off, with no `zdr` key in the user's config, and not under the agent marker: the owner's own server.
afterEach(async () => {
  delete process.env[ChildEnvironment.AGENT_MARKER]
  GLOBAL_FILES.filter((file) => existsSync(file)).forEach((file) => {
    const value = (parse(readFileSync(file, "utf8")) ?? {}) as Record<string, unknown>
    delete value.zdr
    delete value.review
    writeFileSync(file, JSON.stringify(value, null, 2))
  })
  ZdrState.refresh()
  expect(ZdrState.confirm()).toEqual({ policy: { enabled: false, web: false, attested: [] } })
  await AppRuntime.runPromise(Config.use.invalidate())
  await disposeAllInstances()
})

afterAll(async () => {
  await listener.stop(true)
  Flag.VECTOR_WORKSPACE_ID = previousWorkspaceID
  for (const key of keys) {
    const value = previous[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  GLOBAL_FILES.forEach((file, index) => {
    const original = originals[index]
    if (original === undefined) rmSync(file, { force: true })
    else writeFileSync(file, original)
  })
  ZdrState.confirmedFiles().forEach((file, index) => {
    const before = confirmedBefore[index]
    if (before === undefined) rmSync(file, { force: true })
    else writeFileSync(file, before)
  })
  ZdrState.refresh()
  await shared[Symbol.asyncDispose]()
  expect(ZdrState.current().enabled).toBe(false)
})

const at = (route: string) => {
  const url = new URL(route, listener.url)
  url.searchParams.set("directory", shared.path)
  return url
}
// A listener reused across tests: a pooled keep-alive socket could carry one test's request into another's.
const send = (method: string, route: string, body?: unknown, headers: Record<string, string> = owner) =>
  fetch(at(route), {
    method,
    headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    keepalive: false,
  })

type Model = {
  readonly providerID: string
  readonly modelID: string
  readonly name: string
  readonly status: string
  readonly refusal?: string
  readonly agreement?: string
  readonly short?: string
  readonly why?: string
  readonly fix?: string
}
type Status = {
  readonly enabled: boolean
  readonly web: boolean
  readonly attested: readonly Record<string, unknown>[]
  readonly forced: boolean
  readonly locked: boolean
  readonly held: readonly string[]
  readonly problems: readonly string[]
  readonly unreadable: readonly string[]
  readonly legacy: readonly Record<string, unknown>[]
  readonly review: { readonly privacy: string; readonly attested: readonly unknown[] }
  readonly models: readonly Model[]
}
type Refusal = {
  readonly name: string
  readonly data: { readonly code?: string; readonly message: string; readonly changes?: readonly string[] }
}

const json = async <T>(response: Response) => (await response.json()) as T
const answer = async <T>(response: Response) => [response.status, await json<T>(response)] as const
const status = async () => json<Status>(await send("GET", "/zdr"))
const model = (body: Status, id: string) => body.models.find((item) => `${item.providerID}/${item.modelID}` === id)
// The user's `zdr` block as the global config file holds it.
const written = () =>
  GLOBAL_FILES.filter((file) => existsSync(file))
    .map((file) => (parse(readFileSync(file, "utf8")) as { zdr?: Record<string, unknown> }).zdr)
    .find((block) => block !== undefined)
// An edit to the `zdr` block by hand, or by a program the agent ran, in the file that holds it, as the config watcher
// would read it.
const edit = (zdr: Record<string, unknown>) => {
  const file =
    GLOBAL_FILES.find((item) => existsSync(item) && (parse(readFileSync(item, "utf8")) ?? {}).zdr !== undefined) ??
    path.join(Global.Path.config, "vector.json")
  const value = existsSync(file) ? ((parse(readFileSync(file, "utf8")) ?? {}) as Record<string, unknown>) : {}
  writeFileSync(file, JSON.stringify({ ...value, zdr }))
  ZdrState.refresh()
}
const ANTHROPIC = { id: "anthropic", operator: "Anthropic" }

describe("the zero data retention API", () => {
  test("every /zdr route is the owner's own: an invited guest gets 403 on each", async () => {
    // The guest may use this workspace (a session list answers), so each 403 below is the owner-only gate itself.
    expect((await send("GET", "/session", undefined, guest)).status).toBe(200)
    const routes: readonly (readonly [string, string, unknown?])[] = [
      ["GET", "/zdr"],
      ["GET", "/global/zdr"],
      ["PUT", "/zdr", { enabled: true }],
      ["POST", "/zdr/attestations", { attestations: [ANTHROPIC], confirm: true }],
      ["DELETE", "/zdr/attestations/anthropic"],
      ["POST", "/zdr/confirm", { changes: [] }],
      ["POST", "/zdr/discard"],
    ]
    for (const [method, route, body] of routes) {
      const response = await send(method, route, body, guest)
      expect([method, route, response.status]).toEqual([method, route, 403])
    }
    // Nothing the guest sent changed it.
    expect(ZdrState.current()).toEqual({ enabled: false, web: false, attested: [] })
    expect(written()).toBeUndefined()
    expect((await send("GET", "/zdr")).status).toBe(200)
  })

  test("an invited guest reads whether it is on in the config answers, and none of the agreements", async () => {
    const agreement = {
      id: "google-vertex",
      operator: "Google",
      project: "acme-private-project",
      attestedAt: "2026-12-01",
    }
    // As the owner records them: for every call, and for reviews alone.
    expect((await send("PUT", "/zdr", { enabled: true })).status).toBe(200)
    expect((await send("POST", "/zdr/attestations", { attestations: [agreement], confirm: true })).status).toBe(200)
    const review = { privacy: "zdr", zdrAttested: [agreement] }
    expect((await send("PATCH", "/global/config", { review })).status).toBe(200)
    for (const route of ["/global/config", "/config"]) {
      const response = await send("GET", route, undefined, guest)
      expect([route, response.status]).toEqual([route, 200])
      const text = await response.text()
      expect(text).not.toContain("acme-private-project")
      expect(text).not.toContain("google-vertex")
      expect(JSON.parse(text).zdr).toEqual({ enabled: true, web: false })
    }
    const read = await json<{ review: unknown }>(await send("GET", "/global/config", undefined, guest))
    expect(read.review).toEqual({ privacy: "zdr" })
    // The owner still reads the whole of them.
    const own = await json<{ zdr: unknown }>(await send("GET", "/global/config"))
    expect(own.zdr).toEqual({ enabled: true, web: false, attested: [agreement] })
  })

  test("a guest is told that it is on while a change that would turn it off waits for the owner", async () => {
    expect((await send("PUT", "/zdr", { enabled: true })).status).toBe(200)
    edit({ enabled: false })
    await AppRuntime.runPromise(Config.use.invalidate())
    const read = async () => (await json<{ zdr: unknown }>(await send("GET", "/global/config", undefined, guest))).zdr
    expect(await read()).toEqual({ enabled: true, web: false })
    expect((await send("PUT", "/zdr", { enabled: false, confirm: true })).status).toBe(200)
    expect(await read()).toEqual({ enabled: false, web: false })
  })

  test("GET /global/zdr says whether it is on without loading a project, and says nothing else", async () => {
    // A project whose config does not load answers no route that reads it.
    await using broken = await tmpdir({ git: true, trusted: true })
    writeFileSync(path.join(broken.path, "vector.json"), "{ not json")
    const read = async (route: string) => {
      const url = new URL(route, listener.url)
      url.searchParams.set("directory", broken.path)
      return fetch(url, { headers: owner, keepalive: false })
    }
    expect((await read("/zdr")).ok).toBe(false)
    expect(await answer(await read("/global/zdr"))).toEqual([200, { enabled: false }])
    // On as soon as the owner's file says so.
    edit({ enabled: true })
    expect(await answer(await read("/global/zdr"))).toEqual([200, { enabled: true }])
    // A change that would turn it off waits for the owner, so it is still on.
    edit({ enabled: false })
    expect(await answer(await read("/global/zdr"))).toEqual([200, { enabled: true }])
  })

  test("while it is off, GET says what turning it on would keep, and why each other model is refused", async () => {
    const body = await status()
    expect(body).toMatchObject({
      enabled: false,
      web: false,
      attested: [],
      forced: false,
      locked: false,
      held: [],
      legacy: [],
      review: { privacy: "standard", attested: [] },
    })
    expect(model(body, "lmstudio/test-model")).toEqual({
      providerID: "lmstudio",
      modelID: "test-model",
      name: "Test Model",
      status: "ready",
    })
    expect(model(body, "anthropic/claude-haiku-4-5")).toEqual({
      providerID: "anthropic",
      modelID: "claude-haiku-4-5",
      name: expect.any(String),
      status: "needs-agreement",
      refusal: "unattested-provider",
      short: "Needs your agreement",
      why: "Vector has no record that your agreement with Anthropic covers zero data retention.",
      fix: ZdrCopy.COPY["unattested-provider"].fix,
    })
    // Reading it changed nothing.
    expect(written()).toBeUndefined()
  })

  test("turning it on applies at once; turning it off, or web on, needs the owner's confirm and writes nothing without it", async () => {
    const [onStatus, on] = await answer<Status>(await send("PUT", "/zdr", { enabled: true }))
    expect([onStatus, on.enabled, on.web]).toEqual([200, true, false])
    expect(written()).toEqual({ enabled: true, web: false, attested: [] })
    // The model that needs an agreement is still listed, now withheld for that reason.
    expect(model(on, "anthropic/claude-haiku-4-5")?.status).toBe("needs-agreement")
    expect(model(on, "lmstudio/test-model")?.status).toBe("ready")

    for (const [change, line] of [
      [{ enabled: false }, "Turn off zero data retention"],
      [{ web: true }, "Let the agent use the web"],
    ] as const) {
      const [code, refusal] = await answer<Refusal>(await send("PUT", "/zdr", change))
      expect([code, refusal.name, refusal.data.changes]).toEqual([409, "ZdrConfirmError", [line]])
      expect(written()).toEqual({ enabled: true, web: false, attested: [] })
      expect(ZdrState.current()).toEqual({ enabled: true, web: false, attested: [] })
    }

    const [webStatus, web] = await answer<Status>(await send("PUT", "/zdr", { web: true, confirm: true }))
    expect([webStatus, web.enabled, web.web]).toEqual([200, true, true])
    const [offStatus, off] = await answer<Status>(await send("PUT", "/zdr", { enabled: false, confirm: true }))
    expect([offStatus, off.enabled, off.held]).toEqual([200, false, []])
    expect(written()).toMatchObject({ enabled: false })
  })

  test("an agreement is added only with the owner's confirm, dated today, and removing one applies at once", async () => {
    await send("PUT", "/zdr", { enabled: true })
    const [code, refusal] = await answer<Refusal>(
      await send("POST", "/zdr/attestations", { attestations: [ANTHROPIC] }),
    )
    expect([code, refusal.data.changes]).toEqual([409, ["Add agreement with Anthropic"]])
    expect(written()?.attested).toEqual([])

    const [added, body] = await answer<Status>(
      await send("POST", "/zdr/attestations", { attestations: [ANTHROPIC], confirm: true }),
    )
    expect(added).toBe(200)
    expect(body.attested).toEqual([{ ...ANTHROPIC, attestedAt: today }])
    expect(written()?.attested).toEqual([{ ...ANTHROPIC, attestedAt: today }])
    // Ready by that agreement, which the settings tab's Remove takes away.
    expect(model(body, "anthropic/claude-haiku-4-5")).toMatchObject({ status: "ready", agreement: "anthropic" })

    // The same agreement again, from another day, covers nothing new: it needs no confirm and keeps the first day.
    const [again, kept] = await answer<Status>(
      await send("POST", "/zdr/attestations", { attestations: [{ ...ANTHROPIC, attestedAt: "2026-01-02" }] }),
    )
    expect([again, kept.attested]).toEqual([200, [{ ...ANTHROPIC, attestedAt: today }]])
    expect(written()?.attested).toEqual([{ ...ANTHROPIC, attestedAt: today }])

    // An agreement Vector can't read adds nothing: Google Vertex's must name the project it covers.
    const [badCode, bad] = await answer<Refusal>(
      await send("POST", "/zdr/attestations", {
        attestations: [{ id: "google-vertex", operator: "Google Cloud" }],
        confirm: true,
      }),
    )
    expect([badCode, bad.name, bad.data.code]).toEqual([400, "ZdrError", "invalid"])
    expect(bad.data.message).toContain('has no "project"')
    // Nor does one with a region Vector can't check, which would cover nothing without saying so.
    const [regionCode, region] = await answer<Refusal>(
      await send("POST", "/zdr/attestations", {
        attestations: [{ id: "groq", operator: "Groq", region: "eu" }],
        confirm: true,
      }),
    )
    expect([regionCode, region.data.code]).toEqual([400, "invalid"])
    expect(region.data.message).toContain(
      "The agreement with groq names a region, which Vector can check only on OpenRouter",
    )
    expect(written()?.attested).toEqual([{ ...ANTHROPIC, attestedAt: today }])

    const [removed, after] = await answer<Status>(await send("DELETE", "/zdr/attestations/Anthropic"))
    expect([removed, after.attested]).toEqual([200, []])
    expect(written()?.attested).toEqual([])
    expect(model(after, "anthropic/claude-haiku-4-5")?.status).toBe("needs-agreement")
  })

  test("a change held from a hand edit applies only as the owner saw it, and discard writes the policy in effect back", async () => {
    await send("PUT", "/zdr", { enabled: true })
    edit({ enabled: false })
    const held = await status()
    expect([held.enabled, held.held]).toEqual([true, ["Turn off zero data retention"]])

    // A confirm for another list is refused with the list held now, and changes nothing.
    const [code, refusal] = await answer<Refusal>(await send("POST", "/zdr/confirm", { changes: [] }))
    expect([code, refusal.data.changes]).toEqual([409, ["Turn off zero data retention"]])
    expect(ZdrState.current().enabled).toBe(true)
    const [confirmed, off] = await answer<Status>(
      await send("POST", "/zdr/confirm", { changes: ["Turn off zero data retention"] }),
    )
    expect([confirmed, off.enabled, off.held]).toEqual([200, false, []])

    await send("PUT", "/zdr", { enabled: true })
    edit({ enabled: false })
    const [discarded, kept] = await answer<Status>(await send("POST", "/zdr/discard"))
    expect([discarded, kept.enabled, kept.held]).toEqual([200, true, []])
    expect(written()).toMatchObject({ enabled: true })
  })

  test("a Vector the agent started can tighten it but never loosen it", async () => {
    process.env[ChildEnvironment.AGENT_MARKER] = "0"
    expect((await send("PUT", "/zdr", { enabled: true })).status).toBe(200)
    const [code, refusal] = await answer<Refusal>(await send("PUT", "/zdr", { enabled: false, confirm: true }))
    expect([code, refusal.data.code, refusal.data.message]).toEqual([400, "agent", ZdrState.AGENT_REFUSAL])
    const [addCode, add] = await answer<Refusal>(
      await send("POST", "/zdr/attestations", { attestations: [ANTHROPIC], confirm: true }),
    )
    expect([addCode, add.data.code]).toEqual([400, "agent"])
    edit({ enabled: false })
    const [confirmCode, confirm] = await answer<Refusal>(
      await send("POST", "/zdr/confirm", { changes: ["Turn off zero data retention"] }),
    )
    expect([confirmCode, confirm.data.code]).toEqual([400, "agent"])
    expect(ZdrState.current()).toEqual({ enabled: true, web: false, attested: [] })
  })

  test("a config file Vector can't read keeps the policy in effect and is never written over", async () => {
    await send("PUT", "/zdr", { enabled: true })
    const file = GLOBAL_FILES.find((item) => existsSync(item))!
    writeFileSync(file, '{ "zdr": { "enabled": false, } oops')
    ZdrState.refresh()
    const body = await status()
    expect([body.enabled, body.unreadable]).toEqual([true, [file]])
    const [code, refusal] = await answer<Refusal>(await send("PUT", "/zdr", { web: false }))
    expect([code, refusal.data.code]).toEqual([400, "unreadable"])
    expect((await answer<Refusal>(await send("POST", "/zdr/discard")))[1].data.code).toBe("unreadable")
    expect(readFileSync(file, "utf8")).toBe('{ "zdr": { "enabled": false, } oops')
  })

  test("the review settings' agreements are offered for copying until zero data retention lists them", async () => {
    // As the app's review settings write them.
    expect((await send("PATCH", "/global/config", { review: { zdrAttested: [ANTHROPIC] } })).status).toBe(200)
    expect((await status()).legacy).toEqual([ANTHROPIC])
    // One that covers nothing is not offered, since copying it is refused.
    const region = { id: "groq", operator: "Groq", region: "eu" }
    const unpinned = { id: "azure", operator: "Microsoft" }
    await send("PATCH", "/global/config", { review: { zdrAttested: [ANTHROPIC, region, unpinned] } })
    expect((await status()).legacy).toEqual([ANTHROPIC])
    await send("PATCH", "/global/config", { review: { zdrAttested: [ANTHROPIC] } })
    await send("POST", "/zdr/attestations", { attestations: [ANTHROPIC], confirm: true })
    const body = await status()
    expect([body.legacy, body.review.privacy]).toEqual([[], "standard"])
    // While it is on, reviews run under zero data retention with both lists.
    await send("PUT", "/zdr", { enabled: true })
    const on = await status()
    expect(on.review).toEqual({ privacy: "zdr", attested: [ANTHROPIC, { ...ANTHROPIC, attestedAt: today }] })
  })

  test("under a company lock that names zdr, GET says so and every change is refused with 403", async () => {
    const managed = process.env.VECTOR_TEST_MANAGED_CONFIG_DIR!
    mkdirSync(managed, { recursive: true })
    writeFileSync(
      path.join(managed, "vector.json"),
      JSON.stringify({ local: { lock: true, enabled: false, locked_keys: ["zdr"] } }),
    )
    const restore = useManagedPolicyFixture(managed)
    try {
      expect(Config.refreshLocal().lock).toBe(true)
      expect((await status()).locked).toBe(true)
      const changes: readonly (readonly [string, string, unknown?])[] = [
        ["PUT", "/zdr", { enabled: true }],
        ["POST", "/zdr/attestations", { attestations: [ANTHROPIC], confirm: true }],
        ["DELETE", "/zdr/attestations/anthropic"],
        ["POST", "/zdr/confirm", { changes: [] }],
        ["POST", "/zdr/discard"],
      ]
      for (const [method, route, body] of changes) {
        const [code, refusal] = await answer<Refusal>(await send(method, route, body))
        expect([method, route, code, refusal.name]).toEqual([method, route, 403, "ZdrLockedError"])
      }
      expect(written()).toBeUndefined()
    } finally {
      rmSync(managed, { recursive: true, force: true })
      restore()
      Config.refreshLocal()
    }
  })
})
