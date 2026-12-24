import { afterEach, describe, expect, test } from "bun:test"
import { rmSync } from "fs"
import path from "path"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { Global } from "@vectordevai/core/global"
import { hostedServer, roleModels } from "../../../app/src/features/local/local-model"
import { capLabel, hasResearch, modesFor } from "../../../app/src/features/research/research-model"
import { Config } from "../../src/config/config"
import { PromptTrust } from "../../src/config/prompt-trust"
import { Server } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { NetworkGuard } from "../../../core/test/lib/network-guard"
import { LocalServers } from "../../../core/test/fixture/local-servers/serve"

// The app's view of a model server added in Vector, end to end: Add server through the Local API against a fake Ollama
// server, then GET /provider as the app reads it, fed to the app's own code for the composer's Mode menu, its research
// cap and Settings > Vector Local's Roles. A provider Add server writes has a base URL and no model address, so only
// the engine can say where its requests go.

const guard = NetworkGuard.use()

const globalFiles = ["vector.jsonc", "vector.json", "config.json"].map((name) => path.join(Global.Path.config, name))

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
  globalFiles.forEach((file) => rmSync(file, { force: true }))
  Config.localConfirmedFiles().forEach((copy) => rmSync(copy, { force: true }))
  Config.refreshLocal()
  Config.confirmLocal()
  expect(guard.outside()).toEqual([])
})

function client(directory: string) {
  return createVectorClient({
    baseUrl: "http://vector.test",
    directory,
    fetch: Object.assign(
      async (source: RequestInfo | URL, init?: RequestInit) =>
        Server.Default().app.fetch(source instanceof Request ? source : new Request(source, init)),
      { preconnect() {} },
    ),
  })
}

// GET /provider once it lists `provider`: Add server reloads the engine's instances just after it answers, as
// PATCH /global/config does, and the app reads its provider list again when it hears global.disposed.
async function listing(sdk: ReturnType<typeof client>, directory: string, provider: string) {
  const deadline = Date.now() + 10_000
  while (true) {
    const list = (await sdk.provider.list({ directory }, { throwOnError: true })).data
    if (list.connected.includes(provider) || Date.now() > deadline) return list
    await Bun.sleep(50)
  }
}

describe("a model server added in Vector, as the app reads it", () => {
  test("says it cannot know the need while an instruction URL a session would send is unread", async () => {
    const ollama = await LocalServers.serve("ollama")
    ollama.route("GET /rules.md", () => new Response("Answer in French.\n".repeat(1_000)))
    await using tmp = await tmpdir({ git: true })
    try {
      // The user's own config, written by hand and approved. This test runs first: a hand edit after another test's
      // config is held until it is approved.
      await Bun.write(globalFiles[1]!, JSON.stringify({ instructions: [`${ollama.origin}/rules.md`] }))
      PromptTrust.accept([globalFiles[1]!])
      const sdk = client(tmp.path)
      const added = await sdk.local.servers.add({ url: `${ollama.origin}/v1` }, { throwOnError: true })
      await listing(sdk, tmp.path, added.data.provider)
      const modelID = added.data.models[0]!
      const measure = () => sdk.local.requirement({ directory: tmp.path, model: `${added.data.provider}/${modelID}` })
      const fetched = () => ollama.hits().filter((hit) => hit.path === "/rules.md")
      const unread = await measure()
      expect(unread.data).toBeUndefined()
      expect(JSON.stringify(unread.error)).toContain(`${ollama.origin}/rules.md`)
      expect(fetched()).toEqual([])

      const session = (await sdk.session.create({ directory: tmp.path }, { throwOnError: true })).data
      await sdk.session.prompt(
        {
          directory: tmp.path,
          sessionID: session.id,
          model: { providerID: added.data.provider, modelID },
          parts: [{ type: "text", text: "Fix the failing test in src/app.ts." }],
        },
        { throwOnError: true },
      )
      expect(fetched().length).toBeGreaterThan(0)
      expect((await measure()).data?.tokens).toBeGreaterThan(0)
    } finally {
      await ollama.close()
    }
  })

  test("hides Fast, fills Roles and caps research in steps, though the model's own address is empty", async () => {
    await using tmp = await tmpdir({ git: true })
    const ollama = await LocalServers.serve("ollama")
    try {
      const sdk = client(tmp.path)
      const added = await sdk.local.servers.add({ url: `${ollama.origin}/v1` }, { throwOnError: true })
      const list = await listing(sdk, tmp.path, added.data.provider)
      const provider = list.all.find((item) => item.id === added.data.provider)!
      // What the app is sent: the provider's base URL, and models with no address of their own.
      expect(provider.options.baseURL).toBe(`${ollama.origin}/v1`)
      expect(Object.values(provider.models).map((model) => model.api.url)).toEqual(added.data.models.map(() => ""))
      expect(list.hosted).toEqual(
        added.data.models.map((modelID) => ({
          providerID: added.data.provider,
          modelID,
          origin: ollama.origin,
          local: true,
        })),
      )

      const model = { providerID: added.data.provider, modelID: added.data.models[0]! }
      const research = hasResearch((await sdk.app.agents({}, { throwOnError: true })).data)
      expect(research).toBe(true)
      expect(modesFor(hostedServer(list.hosted, model) !== undefined, research).map((mode) => mode.id)).toEqual([
        "normal",
        "quick",
        "research",
      ])
      expect(capLabel({ depth: "focused", local: hostedServer(list.hosted, model)?.local === true })).toBe(
        "Local · 80 steps",
      )
      expect(
        roleModels({ providers: list.all, connected: list.connected, hosted: list.hosted }).map((item) => item.key),
      ).toEqual(added.data.models.map((id) => `${added.data.provider}/${id}`))
    } finally {
      await ollama.close()
    }
  })

  test("says what context Vector's agent needs on a model, counting what the repository adds to every request", async () => {
    await using plain = await tmpdir({ git: true })
    await using instructed = await tmpdir({
      git: true,
      init: (dir) => Bun.write(path.join(dir, "AGENTS.md"), "Keep every change small and tested.\n".repeat(1_000)),
    })
    const ollama = await LocalServers.serve("ollama")
    try {
      const sdk = client(plain.path)
      const added = await sdk.local.servers.add({ url: `${ollama.origin}/v1` }, { throwOnError: true })
      await listing(sdk, plain.path, added.data.provider)
      const model = `${added.data.provider}/${added.data.models[0]}`
      const needs = async (directory: string) =>
        (await client(directory).local.requirement({ directory, model }, { throwOnError: true })).data.tokens
      const bare = await needs(plain.path)
      expect(bare).toBeGreaterThan(8_000)
      // 36,000 characters of instructions are about 9,000 tokens, and the room kept beside them grows with them.
      expect(await needs(instructed.path)).toBeGreaterThan(bare + 8_000)
      const unknown = await sdk.local.requirement({ directory: plain.path, model: "nobody/none" })
      expect(unknown.error).toMatchObject({ data: { code: "not-found" } })
    } finally {
      await ollama.close()
    }
  })

  test("the context it names is what a session's own first request is refused under, MCP tools and rules included", async () => {
    await using tmp = await tmpdir({
      git: true,
      init: async (dir) => {
        await Bun.write(path.join(dir, "AGENTS.md"), "Keep every change small and tested.\n".repeat(200))
        await Bun.write(path.join(dir, ".vector/RULES.md"), "- Always run the tests before you say work is done.\n")
      },
    })
    const ollama = await LocalServers.serve("ollama")
    ollama.route("POST /v1/chat/completions", () => {
      const chunk = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      return new Response(
        `${chunk({ role: "assistant", content: "Done." }, null)}${chunk({}, "stop")}data: [DONE]\n\n`,
        {
          headers: { "content-type": "text/event-stream", connection: "close" },
        },
      )
    })
    try {
      const sdk = client(tmp.path)
      const added = await sdk.local.servers.add({ url: `${ollama.origin}/v1` }, { throwOnError: true })
      const list = await listing(sdk, tmp.path, added.data.provider)
      const provider = list.all.find((item) => item.id === added.data.provider)!
      const modelID = added.data.models.find((id) => provider.models[id]!.capabilities.toolcall)!
      const model = `${added.data.provider}/${modelID}`
      await sdk.global.config.update(
        {
          config: {
            mcp: {
              notes: {
                type: "local",
                command: [process.execPath, path.join(import.meta.dir, "../fixture/mcp-stdio-server.ts")],
              },
            },
          },
        },
        { throwOnError: true },
      )
      await listing(sdk, tmp.path, added.data.provider)
      const measure = () => sdk.local.requirement({ directory: tmp.path, model })
      // A read starts no MCP server: until the directory's are connected the need cannot be known.
      expect((await measure()).data).toBeUndefined()
      await sdk.mcp.status({ directory: tmp.path }, { throwOnError: true })
      const measured = (await measure()).data!
      expect(measured).toMatchObject({ model, hosted: true, tools: true })

      const send = async (context: number) => {
        await sdk.global.config.update(
          {
            config: {
              provider: { [added.data.provider]: { models: { [modelID]: { limit: { context, output: 1_024 } } } } },
            },
          },
          { throwOnError: true },
        )
        await listing(sdk, tmp.path, added.data.provider)
        await sdk.mcp.status({ directory: tmp.path }, { throwOnError: true })
        const session = (await sdk.session.create({ directory: tmp.path }, { throwOnError: true })).data
        const reply = await sdk.session.prompt(
          {
            directory: tmp.path,
            sessionID: session.id,
            model: { providerID: added.data.provider, modelID },
            parts: [{ type: "text", text: "Fix the failing test in src/app.ts and run the test suite." }],
          },
          { throwOnError: true },
        )
        return JSON.stringify(reply.data.info.role === "assistant" ? reply.data.info.error : undefined)
      }
      expect(await send(measured.tokens - 1)).toContain("ContextTooSmall")
      expect((await send(measured.tokens)) ?? "").not.toContain("ContextTooSmall")
    } finally {
      await ollama.close()
    }
  }, 60_000)

  test("without a chosen or configured model, the need of the main agent cannot be known", async () => {
    await using tmp = await tmpdir({ git: true })
    const sdk = client(tmp.path)
    const unknown = await sdk.local.requirement({ directory: tmp.path })
    expect(unknown.error).toMatchObject({ data: { code: "not-found" } })
  })

  test("a listed company endpoint on the internet, or a priced model on this computer, keeps its dollar cap", async () => {
    await using tmp = await tmpdir({ git: true })
    const sdk = client(tmp.path)
    await sdk.global.config.update(
      {
        config: {
          local: { endpoints: ["https://llm.example.com"] },
          provider: {
            company: {
              npm: "@ai-sdk/openai-compatible",
              name: "Company models",
              options: { baseURL: "https://llm.example.com/v1" },
              models: { kimi: { name: "Kimi", tool_call: true } },
            },
            priced: {
              npm: "@ai-sdk/openai-compatible",
              name: "Priced server",
              options: { baseURL: "http://127.0.0.1:8000/v1" },
              models: { large: { name: "Large", tool_call: true, cost: { input: 1, output: 2 } } },
            },
            elsewhere: {
              npm: "@ai-sdk/openai-compatible",
              name: "Unlisted endpoint",
              options: { baseURL: "https://other.example.com/v1" },
              models: { small: { name: "Small", tool_call: true } },
            },
          },
        },
      },
      { throwOnError: true },
    )
    const list = (await sdk.provider.list({ directory: tmp.path }, { throwOnError: true })).data
    const company = hostedServer(list.hosted, { providerID: "company", modelID: "kimi" })
    const priced = hostedServer(list.hosted, { providerID: "priced", modelID: "large" })
    expect(company).toEqual({ providerID: "company", modelID: "kimi", origin: "https://llm.example.com", local: false })
    expect(priced).toEqual({ providerID: "priced", modelID: "large", origin: "http://127.0.0.1:8000", local: false })
    // Both are servers someone hosts, so Fast is hidden, but the run guard prices their steps, so the cap is in dollars.
    const research = hasResearch((await sdk.app.agents({}, { throwOnError: true })).data)
    expect(modesFor(company !== undefined, research).some((mode) => mode.id === "fast")).toBe(false)
    expect(capLabel({ depth: "focused", local: company?.local === true })).toBe("Cap $1.00")
    expect(capLabel({ depth: "focused", local: priced?.local === true })).toBe("Cap $1.00")
    // An endpoint on the internet that is not on the list is a cloud API: Fast stays, and Roles does not offer it.
    expect(hostedServer(list.hosted, { providerID: "elsewhere", modelID: "small" })).toBeUndefined()
    expect(
      roleModels({ providers: list.all, connected: list.connected, hosted: list.hosted }).map((item) => item.key),
    ).toEqual(["company/kimi", "priced/large"])
  })
})
