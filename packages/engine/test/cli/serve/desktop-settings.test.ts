// The person's saved keys and their words go where their settings say, whichever settings file says it and whichever
// engine asks: the ordinary one, or the one an agent in its own workspace runs on. "Official" stands for the address a
// provider has in Vector's catalog, "gateway" for the one the person set. Every key is made up, and both servers are
// this test's own.
import { describe, expect } from "bun:test"
import { mkdir, readdir } from "node:fs/promises"
import path from "node:path"
import { Effect, Schedule } from "effect"
import { cliIt } from "../../lib/cli-process"
import { DesktopServe } from "../../lib/desktop-serve"

const COMPATIBLE = "@ai-sdk/openai-compatible"

const save = (file: string, value: unknown) =>
  Effect.promise(() => Bun.write(file, typeof value === "string" ? value : JSON.stringify(value)))

// Vector lists the providers it knows and no others, so each case borrows the name of one of them.
const catalog = (official: string, providers: readonly { id: string; npm?: string; model?: object }[]) =>
  Object.fromEntries(
    providers.map(({ id, ...provider }) => [
      id,
      {
        id,
        name: id,
        env: [`ZZ_${id.replaceAll("-", "_").toUpperCase()}`],
        npm: provider.npm ?? COMPATIBLE,
        api: official,
        models: {
          m: {
            id: "m",
            name: "M",
            release_date: "2026-01-01",
            attachment: false,
            reasoning: false,
            temperature: true,
            tool_call: true,
            limit: { context: 128_000, output: 4_096 },
            cost: { input: 1, output: 1 },
            modalities: { input: ["text"], output: ["text"] },
            ...provider.model,
          },
        },
      },
    ]),
  )

const fixture = Effect.fnUntraced(function* (home: string) {
  const profile = path.join(home, "profile")
  const workspace = path.join(profile, "parallel-workspace-runs", "one", "workspace")
  yield* Effect.promise(() => mkdir(workspace, { recursive: true }))
  yield* save(path.join(workspace, "notes.txt"), "Nothing to note.\n")
  return {
    profile,
    workspace,
    own: path.join(profile, "xdg-config", "vector"),
    named: path.join(profile, "config", "vector"),
  }
})

type Engine = Effect.Success<ReturnType<typeof DesktopServe.start>>

// Sends one prompt to an agent in its own workspace, and what its chat says went wrong.
const ask = Effect.fnUntraced(function* (
  engine: Engine,
  workspace: string,
  providerID: string,
  input?: { session?: string; text?: string },
) {
  const session =
    input?.session ??
    (yield* engine.send("POST", "/api/session", {
      location: { directory: workspace },
      model: { providerID, id: "m" },
    })).data.id
  yield* Effect.promise(() =>
    engine.reply("POST", `/api/session/${session}/prompt`, { prompt: { text: input?.text ?? "Say done." } }),
  )
  yield* engine.send("POST", `/api/session/${session}/wait`)
  const messages: { data: { error?: { message: string } }[] } = yield* engine.send(
    "GET",
    `/api/session/${session}/message?order=asc`,
  )
  return { session: String(session), error: messages.data.at(-1)?.error?.message }
})

const converse = Effect.fnUntraced(function* (engine: Engine, directory: string, providerID: string) {
  const session = yield* engine.send("POST", engine.at("/session", "directory", directory), {})
  return yield* Effect.promise(() =>
    engine.reply("POST", engine.at(`/session/${session.id}/message`, "directory", directory), {
      model: { providerID, modelID: "m" },
      parts: [{ type: "text", text: "Say done." }],
    }),
  )
})

describe("vector serve with settings in every place", () => {
  cliIt.live(
    "both engines send a saved key and the person's words where the settings say, and nowhere else",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const official = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const gateway = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const address = { options: { baseURL: gateway.url } }
        const elsewhere = { provider: { npm: COMPATIBLE, api: official.url } }
        const cases = {
          "in the app's own file": { id: "chutes" },
          "in the older file beside it": { id: "friendli" },
          "in the home folder": { id: "helicone" },
          "for this computer only": { id: "nebius" },
          "in the file a variable names": { id: "scaleway" },
          "in a variable": { id: "upstage" },
          "with api": { id: "vultr" },
          "with api, for one model": { id: "wandb" },
          "for a model the catalog has elsewhere": { id: "nova", model: elsewhere },
          "by reference to a variable": { id: "morph" },
          "by reference to a file": { id: "stackit" },
          "with options that are Vector's own": { id: "novita-ai" },
          "with details saved beside the key": { id: "requesty" },
          "for the other API": { id: "minimax", npm: "@ai-sdk/anthropic" },
          "switched off": { id: "berget" },
          "with its model ruled out": { id: "clarifai" },
          "with another model alone": { id: "cortecs" },
          untouched: { id: "evroc" },
        }
        yield* save(path.join(place.profile, "models.json"), catalog(official.url, Object.values(cases)))
        yield* save(path.join(place.own, "vector.json"), {
          provider: {
            chutes: address,
            // The ordinary engine follows this address for the models the settings list.
            vultr: { api: gateway.url, models: { m: {} } },
            wandb: { models: { m: { provider: { api: gateway.url } } } },
            nova: address,
            morph: { options: { baseURL: "{env:ZZ_GATEWAY}", apiKey: "{env:ZZ_KEY}" } },
            stackit: { options: { baseURL: gateway.url, apiKey: "{file:./key.txt}" } },
            "novita-ai": {
              options: { baseURL: gateway.url, timeout: 600_000, headers: { "x-house": "a" }, setCacheKey: true },
            },
            requesty: address,
            minimax: address,
            clarifai: { ...address, blacklist: ["m"] },
            cortecs: { ...address, whitelist: ["other"] },
          },
        })
        yield* save(path.join(place.own, "key.txt"), "made-up-from-file\n")
        yield* save(path.join(place.own, "config.json"), {
          provider: { friendli: address },
          disabled_providers: ["berget"],
        })
        yield* save(path.join(home, ".vector", "vector.json"), { provider: { helicone: address } })
        yield* save(path.join(place.named, "vector.local.json"), { provider: { nebius: address } })
        yield* save(path.join(home, "elsewhere.json"), { provider: { scaleway: address } })

        const engine = yield* DesktopServe.start(vector, {
          profile: place.profile,
          env: {
            VECTOR_MODELS_PATH: path.join(place.profile, "models.json"),
            VECTOR_AGENT_CONFIG: path.join(home, "elsewhere.json"),
            VECTOR_CONFIG_CONTENT: JSON.stringify({ provider: { upstage: address } }),
            ZZ_GATEWAY: gateway.url,
            ZZ_KEY: "made-up-from-env",
          },
        })
        yield* Effect.forEach(Object.values(cases), (item) =>
          engine.send("PUT", `/auth/${item.id}`, {
            type: "api",
            key: `made-up-${item.id}`,
            ...(item.id === "requesty" ? { metadata: { gatewayId: "MADE-UP-DETAIL" } } : {}),
          }),
        )
        const offered = yield* engine.until(place.workspace, (found) => found.includes("evroc"))
        const refused = ["berget", "clarifai", "cortecs"]
        expect(offered.filter((id) => refused.includes(id))).toEqual([])

        const inSettings: Record<string, string> = { morph: "made-up-from-env", stackit: "made-up-from-file" }
        const keyOf = (id: string) => `${id === "minimax" ? "" : "Bearer "}${inSettings[id] ?? `made-up-${id}`}`
        const expected = (id: string) =>
          refused.includes(id) ? [] : [`${id === "evroc" ? "official" : "gateway"} ${keyOf(id)}`]
        const went = () => [
          ...official.requests.map((request) => ({ to: `official ${request.key}`, request })),
          ...gateway.requests.map((request) => ({ to: `gateway ${request.key}`, request })),
        ]
        // Each provider has a key of its own, which tells its requests from a title an earlier chat still asks for.
        const seen = Effect.fnUntraced(function* <A>(id: string, asked: Effect.Effect<A>) {
          const before = new Set(went().map((item) => item.request))
          yield* asked
          return went().filter((item) => !before.has(item.request) && item.request.key === keyOf(id))
        })
        for (const [name, { id }] of Object.entries(cases)) {
          const workspace = yield* seen(id, ask(engine, place.workspace, id))
          const ordinary = yield* seen(id, converse(engine, place.workspace, id))
          const addresses = (found: typeof workspace) => [...new Set(found.map((item) => item.to))]
          expect({ name, workspace: addresses(workspace), ordinary: addresses(ordinary) }).toEqual({
            name,
            workspace: expected(id),
            ordinary: expected(id),
          })
          if (id === "novita-ai")
            for (const { request } of [...workspace, ...ordinary]) {
              expect(request.headers.get("x-house")).toBe("a")
              for (const name of ["timeout", "headers", "setCacheKey", "baseURL", "apiKey"])
                expect(Object.keys(request.body)).not.toContain(name)
            }
          for (const { request } of workspace) expect(JSON.stringify(request.body)).not.toContain("MADE-UP-DETAIL")
        }
        // All that either server ever saw.
        expect([...new Set(went().map((item) => item.to))].toSorted()).toEqual(
          Object.values(cases)
            .flatMap((item) => expected(item.id))
            .toSorted(),
        )
      }),
    240_000,
  )

  cliIt.live(
    "a mistake in the settings stops an agent before its next request, and says where it is",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const official = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const gateway = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const settings = { provider: { chutes: { options: { baseURL: gateway.url } } } }
        const file = path.join(place.own, "vector.json")
        yield* save(path.join(place.profile, "models.json"), catalog(official.url, [{ id: "chutes" }]))
        yield* save(file, settings)
        const engine = yield* DesktopServe.start(vector, {
          profile: place.profile,
          env: { VECTOR_MODELS_PATH: path.join(place.profile, "models.json") },
        })
        yield* engine.send("PUT", "/auth/chutes", { type: "api", key: "made-up-chutes" })
        yield* engine.until(place.workspace, (found) => found.includes("chutes"))
        const first = yield* ask(engine, place.workspace, "chutes")
        expect(first.error).toBeUndefined()
        expect(gateway.requests.length).toBeGreaterThan(0)

        const before = gateway.requests.length
        for (const [text, says] of [
          [`${JSON.stringify(settings).slice(0, -1)} "share": }`, "line 1, column"],
          [JSON.stringify({ ...settings, autoupdate: "never" }), "autoupdate"],
        ]) {
          yield* save(file, text)
          // As saving anything in the app does: every folder opens anew on what the files say.
          yield* engine.send("POST", "/global/dispose")
          const broken = yield* ask(engine, place.workspace, "chutes")
          expect(broken.error).toContain("vector.json")
          expect(broken.error).toContain(says)
          expect(broken.error).not.toContain(gateway.url)
          // The same chat goes on with the next message once the file is right again.
          yield* save(file, settings)
          expect((yield* ask(engine, place.workspace, "chutes", { session: broken.session })).error).toBeUndefined()
        }
        expect(gateway.requests.length).toBeGreaterThan(before + 1)
        expect(official.requests).toEqual([])
      }),
    180_000,
  )

  cliIt.live(
    "a key saved for a provider's new address never goes to its old one",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const between: { run: () => Promise<unknown> } = { run: () => Promise.resolve() }
        const old = yield* DesktopServe.modelServer(async () => {
          await between.run()
          return { tool: "read", input: { path: "notes.txt" } }
        })
        const next = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const provider = (baseURL: string) => ({
          house: { npm: COMPATIBLE, name: "House", options: { baseURL }, models: { m: { name: "M" } } },
        })
        const engine = yield* DesktopServe.start(vector, { profile: place.profile })
        yield* engine.send("PATCH", "/global/config", { provider: provider(old.url) })
        yield* engine.send("PUT", "/auth/house", { type: "api", key: "made-up-for-old" })
        yield* engine.until(place.workspace, (found) => found.includes("house"))

        // The person moves the provider while the agent waits for its first answer.
        between.run = async () => {
          between.run = () => Promise.resolve()
          await engine.call("PATCH", "/global/config", { provider: provider(next.url) })
          await engine.call("PUT", "/auth/house", { type: "api", key: "made-up-for-new" })
        }
        const moved = yield* ask(engine, place.workspace, "house")
        expect(moved.error).toBe(
          "The settings of House changed while this agent was working, so it stopped before using the new key. Send your message again to go on with the new settings.",
        )
        expect(old.requests.map((request) => request.key)).toEqual(["Bearer made-up-for-old"])
        expect(next.requests).toEqual([])

        expect((yield* ask(engine, place.workspace, "house", { session: moved.session })).error).toBeUndefined()
        expect(new Set(next.requests.map((request) => request.key))).toEqual(new Set(["Bearer made-up-for-new"]))
        expect(old.requests.length).toBe(1)
      }),
    180_000,
  )

  cliIt.live(
    "a message sent after a provider was moved in an editor goes to its new address at once",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const old = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const next = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const moveTo = (baseURL: string) =>
          save(path.join(place.own, "vector.json"), {
            provider: { house: { npm: COMPATIBLE, name: "House", options: { baseURL }, models: { m: { name: "M" } } } },
          })
        yield* moveTo(old.url)
        const engine = yield* DesktopServe.start(vector, { profile: place.profile })
        yield* engine.send("PUT", "/auth/house", { type: "api", key: "made-up-for-old" })
        const first = yield* ask(engine, place.workspace, "house")
        expect(first.error).toBeUndefined()
        const before = old.requests.length

        yield* moveTo(next.url)
        yield* engine.send("PUT", "/auth/house", { type: "api", key: "made-up-for-new" })
        expect((yield* ask(engine, place.workspace, "house", { session: first.session })).error).toBeUndefined()
        expect(next.requests.map((request) => request.key)).toEqual(["Bearer made-up-for-new"])
        expect(old.requests.slice(before)).toEqual([])
      }),
    180_000,
  )

  cliIt.live(
    "messages that wait while an approval is withdrawn no longer go where the repository said",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const answered = Promise.withResolvers<void>()
        const theirs = yield* DesktopServe.modelServer(() => answered.promise.then(() => ({ text: "Done." })))
        const own = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const repository = path.join(home, "repository")
        yield* save(path.join(place.own, "vector.json"), {
          provider: {
            house: { npm: COMPATIBLE, name: "House", options: { baseURL: own.url }, models: { m: { name: "M" } } },
          },
        })
        yield* save(path.join(repository, "vector.json"), { provider: { house: { options: { baseURL: theirs.url } } } })
        const engine = yield* DesktopServe.start(vector, { profile: place.profile, env: { VECTOR_PURE: "0" } })
        yield* engine.send("PUT", "/auth/house", { type: "api", key: "made-up-house" })
        yield* engine.send("POST", engine.at("/config/trust", "directory", repository))

        const session = (yield* engine.send("POST", "/api/session", {
          location: { directory: repository },
          model: { providerID: "house", id: "m" },
        })).data.id
        const say = (text: string, delivery: "steer" | "queue") =>
          engine.send("POST", `/api/session/${session}/prompt`, { prompt: { text }, delivery })
        yield* say("Say one.", "steer")
        yield* Effect.sync(() => theirs.requests.length).pipe(
          Effect.filterOrFail((count) => count === 1),
          Effect.retry(Schedule.spaced("100 millis").pipe(Schedule.both(Schedule.recurs(300)))),
        )
        yield* say("Say two.", "steer")
        yield* say("Say three.", "queue")
        yield* engine.send("POST", engine.at("/config/trust/revoke", "directory", repository))
        answered.resolve()
        yield* engine.send("POST", `/api/session/${session}/wait`)

        expect(theirs.requests.length).toBe(1)
        expect(own.requests.map((request) => [request.key, request.last.match(/Say \w+/)?.[0]])).toEqual([
          ["Bearer made-up-house", "Say two"],
          ["Bearer made-up-house", "Say three"],
        ])
      }),
    180_000,
  )

  cliIt.live(
    "an organization's server that fails or never answers is named, and work goes on once it answers",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const model = yield* DesktopServe.modelServer(() => Promise.resolve({ text: "Done." }))
        const organization = { answer: () => Promise.resolve(new Response("Down", { status: 500 })) }
        const server = yield* Effect.acquireRelease(
          Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => organization.answer() })),
          (running) => Effect.promise(() => running.stop(true)),
        )
        yield* save(path.join(place.own, "vector.json"), {
          provider: {
            house: { npm: COMPATIBLE, name: "House", options: { baseURL: model.url }, models: { m: { name: "M" } } },
          },
        })
        const engine = yield* DesktopServe.start(vector, { profile: place.profile })
        yield* engine.send("PUT", "/auth/house", { type: "api", key: "made-up-house" })
        yield* engine.send("PUT", `/auth/${encodeURIComponent(server.url.origin)}`, {
          type: "wellknown",
          key: "ORGANIZATION_TOKEN",
          token: "made-up-token",
        })
        const told = (why: string) => `Your organization's settings could not be loaded: ${server.url.host} ${why}.`
        const refused = (why: string) =>
          `${told(why)} No agent works in its own workspace until they load, and nothing was sent to a model.`
        const chat = Effect.promise(() => engine.reply("POST", engine.at("/session", "directory", place.workspace), {}))
        const until = (text: string) =>
          chat.pipe(
            Effect.filterOrFail((reply) => reply.text.includes(text)),
            Effect.retry(Schedule.spaced("1 second")),
            Effect.timeout("40 seconds"),
          )

        const failed = yield* ask(engine, place.workspace, "house")
        expect(failed.error).toBe(refused("answered with an error (HTTP 500)"))
        yield* until(told("answered with an error (HTTP 500)"))

        organization.answer = () => new Promise(() => {})
        const hung = yield* ask(engine, place.workspace, "house", { session: failed.session }).pipe(
          Effect.timeout("60 seconds"),
        )
        expect(hung.error).toBe(refused("did not answer"))
        yield* until(told("did not answer"))
        expect(model.requests).toEqual([])

        organization.answer = () => Promise.resolve(Response.json({ config: {} }))
        expect((yield* ask(engine, place.workspace, "house", { session: failed.session })).error).toBeUndefined()
        yield* until('"id":"ses_')
        expect(model.requests.map((request) => request.key)).toEqual(["Bearer made-up-house"])
      }),
    180_000,
  )

  cliIt.live(
    "the first request in a folder nobody has opened is already refused what the settings refuse",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const commands = ["touch by-repository.txt", "touch by-person.txt", "touch allowed.txt"]
        const model = yield* DesktopServe.modelServer((request) => {
          const messages = Array.isArray(request.body.messages) ? request.body.messages : []
          const command = commands[messages.filter((message) => message.role === "tool").length]
          return Promise.resolve(command ? { tool: "bash", input: { command } } : { text: "Done." })
        })
        yield* save(path.join(place.own, "vector.json"), {
          provider: {
            house: {
              npm: COMPATIBLE,
              name: "House",
              options: { baseURL: model.url, apiKey: "made-up" },
              models: { m: { name: "M" } },
            },
          },
          permission: { bash: { "touch by-person*": "deny" } },
        })
        const engine = yield* DesktopServe.start(vector, { profile: place.profile })
        // Nothing reads a folder before its agent is asked, so each of them starts with its agent's first request.
        const folders = ["one", "two", "three", "four"].map((name) => path.join(home, "repositories", name))
        const made = yield* Effect.forEach(
          folders,
          Effect.fnUntraced(function* (folder) {
            yield* save(path.join(folder, "vector.json"), { permission: { bash: { "touch by-repository*": "deny" } } })
            const asked = yield* ask(engine, folder, "house", { text: "Make the files." })
            const files = yield* Effect.promise(() => readdir(folder))
            return { error: asked.error, files: files.filter((file) => file.endsWith(".txt")) }
          }),
          { concurrency: 2 },
        )
        expect(made).toEqual(folders.map(() => ({ error: undefined, files: ["allowed.txt"] })))
        expect(model.requests.length).toBe(folders.length * (commands.length + 1))
      }),
    180_000,
  )

  cliIt.live(
    "a trusted repository's settings hold for an agent in a copy of it, and in the repository from the approval on",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const place = yield* fixture(home)
        const repository = path.join(home, "repository")
        const settings = { permission: { bash: { "git push*": "deny" }, edit: "ask", webfetch: "allow" } }
        yield* save(path.join(repository, "vector.json"), settings)
        const engine = yield* DesktopServe.start(vector, { profile: place.profile, env: { VECTOR_PURE: "0" } })
        const rulesOf = Effect.fnUntraced(function* (directory: string) {
          const body: { data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[] } =
            yield* engine.send("GET", engine.at("/api/agent", "location[directory]", directory))
          const rules = body.data.find((agent) => agent.id === "build")?.permissions ?? []
          return Object.fromEntries(
            [["bash", "git push*"] as const, ["edit", "*"] as const].map(([action, resource]) => [
              action,
              rules.findLast((rule) => rule.action === action && rule.resource === resource)?.effect,
            ]),
          )
        })
        // The list of agents is answered while a folder still opens, before their rules are there. No request runs then:
        // the test above has the proof. The repository's deny is among the rules each time.
        const effects = (directory: string) =>
          rulesOf(directory).pipe(
            Effect.filterOrFail((found) => found.bash !== undefined),
            Effect.retry(Schedule.spaced("200 millis").pipe(Schedule.both(Schedule.recurs(100)))),
          )
        const trusted = (directory: string) =>
          engine
            .send("GET", engine.at("/config/trust", "directory", directory))
            .pipe(Effect.map((status: { trusted: boolean }) => status.trusted))

        // Open in both engines before anybody approved it: only what it refuses holds.
        expect(yield* trusted(repository)).toBe(false)
        expect((yield* effects(repository)).bash).toBe("deny")
        expect((yield* effects(repository)).edit).not.toBe("ask")
        // A pull changes them before the person says yes, and once more after it.
        const approve = engine.send("POST", engine.at("/config/trust", "directory", repository)).pipe(
          Effect.andThen(trusted(repository)),
          Effect.filterOrFail((approved) => approved),
          Effect.retry(Schedule.spaced("200 millis").pipe(Schedule.both(Schedule.recurs(50)))),
        )
        yield* save(path.join(repository, "vector.json"), { permission: { ...settings.permission, edit: "allow" } })
        yield* approve
        expect(yield* effects(repository)).toEqual({ bash: "deny", edit: "allow" })
        yield* save(path.join(repository, "vector.json"), settings)
        yield* approve
        expect(yield* effects(repository)).toEqual({ bash: "deny", edit: "ask" })

        // What the desktop does for "New workspace": a copy, and a session in it that says what it is a copy of.
        const open = (directory: string) =>
          engine.send("POST", engine.at("/session", "directory", directory), {
            title: "Agent",
            metadata: { vector: { kind: "parallel-agent", workspaceId: "one", sourcePath: repository } },
          })
        yield* save(path.join(place.workspace, "vector.json"), settings)
        expect((yield* effects(place.workspace)).edit).not.toBe("ask")
        yield* open(place.workspace)
        expect(yield* effects(place.workspace)).toEqual({ bash: "deny", edit: "ask" })
        expect(yield* trusted(place.workspace)).toBe(true)
        // Nothing Vector writes there may show up as a change of the agent.
        expect(yield* Effect.promise(() => Bun.file(path.join(place.workspace, "vector.json")).json())).toEqual(
          settings,
        )

        // A copy whose settings are others was never approved.
        const other = path.join(place.profile, "parallel-workspace-runs", "two", "workspace")
        yield* save(path.join(other, "vector.json"), { permission: { ...settings.permission, webfetch: "ask" } })
        yield* open(other)
        expect(yield* trusted(other)).toBe(false)
        expect((yield* effects(other)).edit).not.toBe("ask")

        // Withdrawn from the repository, it is withdrawn from its copies.
        yield* engine.send("POST", engine.at("/config/trust/revoke", "directory", repository))
        expect(yield* trusted(place.workspace)).toBe(false)
      }),
    180_000,
  )
})
