// What works for a conversation that sent under zero data retention, once that is off again, through the real engine:
// one process that is stopped, and a second one on the same home folder that knows only what the first one wrote down.
// The model server is on this computer, a route zero data retention allows; `acme` is a provider on the internet that
// nothing attests, at a name that does not exist.
import { describe, expect } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { ReviewSessionAdmission } from "@vectordevai/core/review/session-admission"
import { cliIt, testModelID } from "../../lib/cli-process"
import { pollWithTimeout } from "../../lib/effect"
import { testProviderConfig } from "../../lib/test-provider"

const ACME = "acme/coder"
const parts = [{ type: "text", text: "Update the release notes from our changelog page." }]
const ref = (model: string) => ({ providerID: model.split("/")[0], modelID: model.split("/")[1] })

describe("work for a conversation that sent under zero data retention", () => {
  cliIt.live(
    "stays held after it is turned off, and after the engine is started again",
    ({ home, llm, vector }) =>
      Effect.gen(function* () {
        const base = testProviderConfig(llm.url)
        const lab = base.provider.lmstudio
        // In the user's own file, where turning zero data retention on and off is written too.
        const config = path.join(home, ".config", "vector", "vector.json")
        mkdirSync(path.dirname(config), { recursive: true })
        writeFileSync(
          config,
          JSON.stringify({
            ...base,
            model: testModelID,
            share: "disabled",
            permission: "allow",
            sizing: { subagents: { models: [ACME] } },
            provider: {
              ...base.provider,
              acme: {
                ...lab,
                id: "acme",
                name: "Acme",
                models: { coder: { ...lab.models["test-model"], id: "coder", name: "Coder" } },
                options: { apiKey: "test-key", baseURL: "https://models.invalid/v1" },
              },
            },
          }),
        )
        // The database is on disk, where the tests otherwise keep it in memory: the second engine reads what the first
        // one wrote.
        const env = { VECTOR_CONFIG_CONTENT: "{}", VECTOR_AGENT_DB: path.join(home, "vector.db") }
        const start = Effect.gen(function* () {
          const server = yield* vector.serve({ env })
          const call = (route: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
            Effect.promise(async () => {
              const url = new URL(route, server.url)
              url.searchParams.set("directory", home)
              const response = await fetch(url, {
                method,
                headers: { "content-type": "application/json" },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
              })
              return { status: response.status, body: await response.json().catch(() => undefined) }
            })
          return { server, call }
        })
        type Call = Effect.Success<typeof start>["call"]
        const sent = llm.inputs.pipe(Effect.map((inputs) => inputs.map((input) => JSON.stringify(input))))

        const chat = (call: Call, body: Record<string, unknown> = { title: "Chat" }) =>
          call("/session", body).pipe(Effect.map((answer) => answer.body.id as string))
        const planner = (call: Call, parentID: string) =>
          call("/api/session", {
            location: { directory: home },
            title: "Swarm planner",
            internal: "swarm.planner",
            parentID,
          }).pipe(Effect.map((answer) => answer.body.data.id as string))
        const agent = (call: Call, parentSessionId?: string) =>
          chat(call, {
            title: "Agent",
            metadata: { vector: { kind: "parallel-agent", workspaceId: "w1", sourcePath: home, parentSessionId } },
          })
        // On the V2 API, which sends nothing of a held session at all.
        const refused = (call: Call, sessionID: string) =>
          Effect.gen(function* () {
            const before = yield* llm.calls
            expect(yield* call(`/api/session/${sessionID}/prompt`, { prompt: { text: "Plan it." } })).toEqual({
              status: 403,
              body: { _tag: "ForbiddenError", message: ReviewSessionAdmission.STICKY_REFUSAL },
            })
            expect(yield* llm.calls).toBe(before)
          })
        // On the V1 API: a model nothing attests is refused, one on this computer answers without the web.
        const holds = (call: Call, sessionID: string) =>
          Effect.gen(function* () {
            expect(yield* call(`/session/${sessionID}/message`, { model: ref(ACME), parts })).toMatchObject({
              status: 400,
              body: { kind: "ZeroDataRetention" },
            })
            yield* llm.text("Done.")
            expect((yield* call(`/session/${sessionID}/message`, { model: ref(testModelID), parts })).status).toBe(200)
            const tools = (yield* sent).findLast((input) => input.includes('"tools"'))
            expect(tools).toContain('"read"')
            expect(tools).not.toContain('"webfetch"')
          })
        // Two lanes of a race, which are children of the conversation: one on a model nothing attests.
        const race = (call: Call, sessionID: string) =>
          Effect.gen(function* () {
            const lane = (id: string, model: string) => ({
              id,
              agent: "general",
              model,
              prompt: "Write one lane.",
              on_error: "skip",
            })
            yield* llm.text("Written.")
            const route = `/experimental/session/${sessionID}/workflow`
            const started = yield* call(route, {
              quiet: true,
              spec: JSON.stringify({
                version: 1,
                title: "Model race",
                stages: [lane("here", testModelID), lane("away", ACME)],
              }),
            })
            expect(started.status).toBe(200)
            const run = yield* pollWithTimeout(
              call(`${route}/${started.body.runID}`).pipe(
                Effect.map(({ body }) => (body.task.status === "completed" ? body.task : undefined)),
              ),
              "The race never ended.",
              "20 seconds",
            )
            expect(run.workflow.stages).toMatchObject([
              { id: "here", done: 1, failed: 0 },
              { id: "away", done: 0, failed: 1 },
            ])
            const lanes = (yield* sent).filter((input) => input.includes("Write one lane."))
            expect(lanes).toHaveLength(1)
            expect(lanes[0]).toContain('"read"')
            expect(lanes[0]).not.toContain('"webfetch"')
          })

        const first = yield* start
        const held = yield* chat(first.call)
        const early = yield* planner(first.call, held)
        expect((yield* first.call("/zdr", { enabled: true }, "PUT")).status).toBe(200)
        yield* llm.text("Noted.")
        expect((yield* first.call(`/session/${held}/message`, { model: ref(testModelID), parts })).status).toBe(200)
        expect((yield* first.call("/zdr", { enabled: false, confirm: true }, "PUT")).body).toMatchObject({
          enabled: false,
        })

        const work = [early, yield* planner(first.call, held), yield* agent(first.call, held)]
        for (const sessionID of work) yield* refused(first.call, sessionID)
        yield* holds(first.call, held)
        yield* race(first.call, held)
        first.server.kill()
        yield* Effect.promise(() => first.server.exited)

        const second = yield* start
        for (const sessionID of [...work, yield* planner(second.call, held), yield* agent(second.call, held)])
          yield* refused(second.call, sessionID)
        yield* holds(second.call, held)

        // An agent that belongs to no conversation runs as before.
        const own = yield* agent(second.call)
        const calls = yield* llm.calls
        yield* llm.text("Hello.")
        expect((yield* second.call(`/api/session/${own}/prompt`, { prompt: { text: "Hello." } })).status).toBe(200)
        yield* llm.wait(calls + 1).pipe(Effect.timeout("20 seconds"))
      }),
    120_000,
  )
})
