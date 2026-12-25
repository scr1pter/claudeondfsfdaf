import { beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { parse } from "jsonc-parser"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import type { LocalMode } from "@vectordevai/schema/local-mode"
import { HELD, NEEDS_TERMINAL, NOT_COVERED, NOT_LOGGED, SURFACE, surface } from "../../src/cli/cmd/zdr"
import { AGENT_REFUSAL } from "../../src/zdr/state"
import { cliIt } from "../lib/cli-process"
import { testProviderConfig } from "../lib/test-provider"

// `vector zdr` as a person runs it: the real CLI in a home folder of its own, with no model called. With no `zdr` key
// and nothing confirmed it is off and writes nothing. What makes it stricter applies at once; what would loosen it is
// refused under the agent marker with ZdrState's own words, and without a terminal, and the config stays as it was. A
// hand edit that loosens it waits for `vector zdr confirm`, and `vector zdr discard` writes the setting back.

const AGENT = { VECTOR_AGENT_SESSION: "ses_agent" }

// The CLI runs as the owner runs it in their own terminal: without the agent marker, which every child of a process
// that resolved Vector Local otherwise inherits. The agent's own runs pass it themselves.
beforeEach(() => {
  ChildEnvironment.inherit({ agent: false })
})

const configFile = (home: string) => path.join(home, ".config", "vector", "vector.json")
const writeConfig = (home: string, text: string) => {
  mkdirSync(path.dirname(configFile(home)), { recursive: true })
  writeFileSync(configFile(home), text)
}
// The user's config as Vector writes it: into the first of these that exists, or a new vector.jsonc.
const readConfig = (home: string) => {
  const file = ["vector.jsonc", "vector.json", "config.json"]
    .map((name) => path.join(home, ".config", "vector", name))
    .find((item) => existsSync(item))
  return file ? (parse(readFileSync(file, "utf8")) as Record<string, any>) : {}
}
// The confirmed copies zero data retention keeps in Vector's state folder.
const confirmed = (home: string) => {
  const folder = path.join(home, ".local", "state", "vector")
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.startsWith("zdr-confirmed-")) : []
}

describe("vector zdr", () => {
  // A Vector the desktop app starts (its built-in terminal, its agents' commands) reads and changes the app's own
  // setting, so the terminal's note would be wrong there.
  test("says the settings are the terminal's own only outside the desktop app", () => {
    expect(surface("cli")).toBe(SURFACE)
    expect(surface("desktop")).toBeUndefined()
  })

  cliIt.live(
    "a zdr block in ~/.vector/vector.json turns it on, and its agreements are reported as not used",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const shared = path.join(home, ".vector", "vector.json")
        mkdirSync(path.dirname(shared), { recursive: true })
        writeFileSync(
          shared,
          JSON.stringify({
            zdr: { enabled: true, attested: [{ id: "anthropic", operator: "Anthropic", attestedAt: "2026-12-01" }] },
          }),
        )
        const json = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(json, 0)
        expect(JSON.parse(json.stdout)).toMatchObject({ policy: { enabled: true, attested: [] }, held: [] })
        const text = yield* vector.spawn(["zdr", "status"])
        vector.expectExit(text, 0)
        expect(text.stderr).toContain("Zero data retention is on.")
        expect(text.stderr).toContain(`${shared} can only make zero data retention stricter`)
        expect(text.stderr).toContain(SURFACE)
      }),
    60_000,
  )

  cliIt.live(
    "status counts the models it keeps and gives each provider a row, as the settings tab does",
    ({ vector, home }) =>
      Effect.gen(function* () {
        // A model server on this computer, which it keeps, and Anthropic's API, which needs an agreement.
        const local = testProviderConfig("http://127.0.0.1:9/v1")
        writeConfig(
          home,
          JSON.stringify({
            ...local,
            provider: { ...local.provider, anthropic: { options: { apiKey: "sk-ant-synthetic-not-a-key" } } },
          }),
        )
        const json = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(json, 0)
        const models = (
          JSON.parse(json.stdout) as { models: { providerID: string; modelID: string; status: string }[] }
        ).models
        expect(models.find((model) => model.providerID === "lmstudio" && model.modelID === "test-model")?.status).toBe(
          "ready",
        )
        const ready = models.filter((model) => model.status === "ready").length
        const text = yield* vector.spawn(["zdr", "status"])
        vector.expectExit(text, 0)
        expect(text.stderr).toContain(`Models it would keep: ${ready} of ${models.length}`)
        expect(text.stderr).toContain("  lmstudio: Ready")
        expect(text.stderr).toContain(
          '  anthropic: Needs your agreement (vector zdr attest anthropic --operator "<who processes the data>")',
        )
      }),
    60_000,
  )

  cliIt.live(
    "is off with no zdr key and nothing confirmed, writes nothing, and an unreadable config keeps it off",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const json = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(json, 0)
        expect(JSON.parse(json.stdout)).toMatchObject({
          policy: { enabled: false, web: false, attested: [] },
          held: [],
          unreadable: [],
          forced: false,
          locked: false,
        })
        const text = yield* vector.spawn(["zdr", "status"])
        vector.expectExit(text, 0)
        expect(text.stderr).toContain("Zero data retention is off. Turn it on with vector zdr on.")
        expect(confirmed(home)).toEqual([])
        expect(readConfig(home).zdr).toBeUndefined()

        // Zero data retention was never on here, so a config Vector cannot parse keeps it off.
        writeConfig(home, "{ not json")
        const unreadable = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(unreadable, 0)
        expect(JSON.parse(unreadable.stdout)).toMatchObject({
          policy: { enabled: false },
          unreadable: [configFile(home)],
        })
        expect(confirmed(home)).toEqual([])
      }),
    60_000,
  )

  cliIt.live(
    "turns on at once, refuses to turn off or let the web in under the agent marker or without a terminal, and an unreadable config keeps it on",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const on = yield* vector.spawn(["zdr", "on"])
        vector.expectExit(on, 0)
        expect(on.stderr).toContain("Zero data retention is on.")
        expect(on.stderr).toContain(NOT_COVERED)
        expect(readConfig(home).zdr).toEqual({ enabled: true, web: false, attested: [] })
        expect(confirmed(home)).toHaveLength(1)

        const off = yield* vector.spawn(["zdr", "off"], { env: AGENT })
        vector.expectExit(off, 1)
        expect(off.stderr).toContain(AGENT_REFUSAL)
        const web = yield* vector.spawn(["zdr", "web", "on"], { env: AGENT })
        vector.expectExit(web, 1)
        expect(web.stderr).toContain(AGENT_REFUSAL)
        const asked = yield* vector.spawn(["zdr", "off"])
        vector.expectExit(asked, 1)
        expect(asked.stderr).toContain(`${NEEDS_TERMINAL} The change: Turn off zero data retention.`)
        expect(readConfig(home).zdr).toEqual({ enabled: true, web: false, attested: [] })

        // Once zero data retention was confirmed on, a config Vector cannot parse keeps it on, and nothing is written.
        writeConfig(home, "{ not json")
        const unreadable = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(unreadable, 0)
        expect(JSON.parse(unreadable.stdout)).toMatchObject({
          policy: { enabled: true },
          unreadable: [configFile(home)],
        })
        const blocked = yield* vector.spawn(["zdr", "off"])
        vector.expectExit(blocked, 1)
        expect(blocked.stderr).toContain(`Vector can't read ${configFile(home)}.`)
        expect(readFileSync(configFile(home), "utf8")).toBe("{ not json")
      }),
    60_000,
  )

  cliIt.live(
    "holds a hand edit that turns it off until confirmed, refuses the agent's confirm, and discards it",
    ({ vector, home }) =>
      Effect.gen(function* () {
        writeConfig(home, JSON.stringify({ zdr: { enabled: true } }))
        const on = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(on, 0)
        expect(JSON.parse(on.stdout).policy.enabled).toBe(true)

        writeConfig(home, JSON.stringify({ zdr: { enabled: false } }))
        const held = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(held, 0)
        expect(JSON.parse(held.stdout)).toMatchObject({
          policy: { enabled: true },
          held: ["Turn off zero data retention"],
        })
        const text = yield* vector.spawn(["zdr", "status"])
        vector.expectExit(text, 0)
        expect(text.stderr).toContain(`${HELD} Waiting: Turn off zero data retention.`)

        const agent = yield* vector.spawn(["zdr", "confirm"], { env: AGENT })
        vector.expectExit(agent, 1)
        expect(agent.stderr).toContain(AGENT_REFUSAL)
        const asked = yield* vector.spawn(["zdr", "confirm"])
        vector.expectExit(asked, 1)
        expect(asked.stderr).toContain(`${NEEDS_TERMINAL} The change: Turn off zero data retention.`)
        expect(readConfig(home).zdr).toEqual({ enabled: false })

        const discard = yield* vector.spawn(["zdr", "discard"])
        vector.expectExit(discard, 0)
        expect(readConfig(home).zdr).toEqual({ enabled: true, web: false, attested: [] })
        const after = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(after, 0)
        expect(JSON.parse(after.stdout)).toMatchObject({ policy: { enabled: true }, held: [] })
      }),
    60_000,
  )

  cliIt.live(
    "the network log lists a model call, and no request of its own for the connection opened ahead of it",
    ({ vector, llm }) =>
      Effect.gen(function* () {
        // With Vector Local on the CLI runs under the guard itself, not the test's; Bun opens no connection ahead
        // while a proxy is set.
        const env = {
          VECTOR_CONFIG_CONTENT: JSON.stringify(testProviderConfig(llm.url)),
          VECTOR_LOCAL: "1",
          VECTOR_LOCAL_POLICY: JSON.stringify({ endpoints: [new URL(llm.url).origin] }),
          ...Object.fromEntries(
            ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"].map((name) => [
              name,
              "",
            ]),
          ),
        }
        yield* llm.text("ok", { usage: { input: 1, output: 1 } })
        vector.expectExit(yield* vector.run("hello", { env }), 0)

        const log = yield* vector.spawn(["local", "log", "--json"])
        vector.expectExit(log, 0)
        const sent = (JSON.parse(log.stdout) as LocalMode.Event[]).filter(
          (event) => event.origin === new URL(llm.url).origin,
        )
        expect(sent.length).toBeGreaterThan(0)
        expect(sent.filter((event) => event.source === "unlabelled")).toEqual([])
      }),
    120_000,
  )

  cliIt.live(
    "vector zdr log lists what it sent and refused, and says what the log can't",
    ({ vector, home, llm }) =>
      Effect.gen(function* () {
        const base = testProviderConfig(llm.url)
        const acme = {
          name: "Acme",
          npm: "@ai-sdk/openai-compatible",
          env: [],
          models: { coder: { name: "Coder", limit: { context: 100_000, output: 10_000 } } },
          options: { apiKey: "test-key", baseURL: "https://models.invalid/v1" },
        }
        const env = {
          VECTOR_CONFIG_CONTENT: JSON.stringify({ ...base, provider: { ...base.provider, acme } }),
        }
        // Nothing is listed while it is off.
        yield* llm.text("ok", { usage: { input: 1, output: 1 } })
        vector.expectExit(yield* vector.run("hello", { env }), 0)
        const off = yield* vector.spawn(["zdr", "log", "--json"])
        vector.expectExit(off, 0)
        expect(JSON.parse(off.stdout)).toEqual([])

        vector.expectExit(yield* vector.spawn(["zdr", "on"]), 0)
        yield* llm.text("ok", { usage: { input: 1, output: 1 } })
        vector.expectExit(yield* vector.run("hello", { env }), 0)
        const refused = yield* vector.run("hello", { env, model: "acme/coder" })
        expect(refused.exitCode).not.toBe(0)
        expect(refused.stderr).toContain(
          "Vector has no record that your agreement with Acme covers zero data retention",
        )

        const log = yield* vector.spawn(["zdr", "log", "--json"])
        vector.expectExit(log, 0)
        const events = JSON.parse(log.stdout) as LocalMode.Event[]
        expect(events).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              origin: new URL(llm.url).origin,
              decision: "allow",
              agent: expect.any(String),
              settings: ["zdr"],
              zdr: expect.objectContaining({ decision: "allow", rule: "this-computer" }),
            }),
          ]),
        )
        expect(events.find((event) => event.decision === "block")).toMatchObject({
          origin: "https://models.invalid",
          provider: "Acme",
          zdr: { rule: "refused", refusal: "unattested-provider" },
        })
        const text = yield* vector.spawn(["zdr", "log", "--blocked"])
        vector.expectExit(text, 0)
        expect(text.stderr).toMatch(/https:\/\/models\.invalid .*Acme · \S+ · Vector has no record/)
        expect(text.stderr).toContain("Vector has no record that your agreement with Acme covers zero data retention")
        expect(text.stderr).not.toContain(new URL(llm.url).origin)
        expect(text.stderr).toContain(NOT_LOGGED)
        // Vector Local was never on, so its log has none of these.
        const local = yield* vector.spawn(["local", "log", "--json"])
        vector.expectExit(local, 0)
        expect(JSON.parse(local.stdout)).toEqual([])
      }),
    60_000,
  )

  cliIt.live(
    "records an agreement only with a yes at a terminal, refuses one that is incomplete, and removes one at once",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const vertex = yield* vector.spawn(["zdr", "attest", "google-vertex", "--operator", "Google Cloud"])
        vector.expectExit(vertex, 1)
        // It names the flag that fixes it, not the config file's key.
        expect(vertex.stderr).toContain(
          "The agreement with google-vertex has no --project, the Google Cloud project ID",
        )
        expect(vertex.stderr).toContain("so nothing was added.")
        const attest = ["zdr", "attest", "anthropic", "--operator", "Anthropic"]
        const region = yield* vector.spawn([...attest, "--region", "eu"])
        vector.expectExit(region, 1)
        expect(region.stderr).toContain(
          "The agreement with anthropic names a region, which Vector can check only on OpenRouter, so it covers no request to another provider. Nothing was added.",
        )
        const unnamed = yield* vector.spawn(["zdr", "attest", "anthropic"])
        vector.expectExit(unnamed, 1)
        expect(unnamed.stderr).toContain("Say who processes the data with --operator")

        const agent = yield* vector.spawn(["zdr", "attest", "anthropic", "--operator", "Anthropic"], { env: AGENT })
        vector.expectExit(agent, 1)
        expect(agent.stderr).toContain(AGENT_REFUSAL)
        const asked = yield* vector.spawn(["zdr", "attest", "anthropic", "--operator", "Anthropic"])
        vector.expectExit(asked, 1)
        expect(asked.stderr).toContain(`${NEEDS_TERMINAL} The change: Add agreement with Anthropic`)
        expect(readConfig(home).zdr).toBeUndefined()

        // An agreement added to the config by hand waits for the owner; taking it back is stricter, so it applies at
        // once, also under the agent marker.
        writeConfig(
          home,
          JSON.stringify({
            zdr: { enabled: true, attested: [{ id: "anthropic", operator: "Anthropic", attestedAt: "2026-12-01" }] },
          }),
        )
        const waiting = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(waiting, 0)
        expect(JSON.parse(waiting.stdout)).toMatchObject({ policy: { attested: [] }, held: [expect.any(String)] })
        const removed = yield* vector.spawn(["zdr", "attest", "Anthropic", "--remove"], { env: AGENT })
        vector.expectExit(removed, 0)
        expect(readConfig(home).zdr).toEqual({ enabled: true, web: false, attested: [] })
        const after = yield* vector.spawn(["zdr", "status", "--json"])
        vector.expectExit(after, 0)
        expect(JSON.parse(after.stdout)).toMatchObject({ policy: { enabled: true, attested: [] }, held: [] })
      }),
    60_000,
  )
})
