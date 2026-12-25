// The desktop starts its engine with two config folders: XDG_CONFIG_HOME, where the app's settings are saved, and
// VECTOR_AGENT_CONFIG_DIR, a folder of the desktop's own that is mostly empty. An agent in its own workspace runs on
// the second engine, which has to know the same settings.
import { describe, expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { Effect, Schedule } from "effect"
import { PermissionV2 } from "@vectordevai/core/permission"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import { Permission } from "../../../src/permission"
import { cliIt } from "../../lib/cli-process"

// As packages/desktop/src/main/sidecar.ts names them, in the profile folder.
const folders = (profile: string) => ({
  VECTOR_AGENT_CONFIG_DIR: path.join(profile, "config", "vector"),
  XDG_DATA_HOME: path.join(profile, "xdg-data"),
  XDG_CONFIG_HOME: path.join(profile, "xdg-config"),
  XDG_CACHE_HOME: path.join(profile, "xdg-cache"),
  XDG_STATE_HOME: path.join(profile, "xdg-state"),
})

describe("vector serve with the desktop's folders", () => {
  cliIt.live(
    "an agent in its own workspace gets the providers and permissions saved in the app",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const profile = path.join(home, "profile")
        const workspace = path.join(profile, "parallel-workspace-runs", "one", "workspace")
        const env = folders(profile)
        yield* Effect.promise(() =>
          Promise.all([...Object.values(env), workspace].map((folder) => mkdir(folder, { recursive: true }))),
        )
        const server = yield* vector.serve({ env: { ...env, VECTOR_CONFIG_CONTENT: "{}" }, readyTimeoutMs: 60_000 })
        const send = (route: string, init?: RequestInit) =>
          Effect.promise(async () => {
            const response = await fetch(new URL(route, server.url), init)
            const body = await response.text()
            expect({ route, status: response.status, body: response.ok ? "" : body }).toEqual({
              route,
              status: 200,
              body: "",
            })
            return JSON.parse(body)
          })
        const at = (route: string, key: string) =>
          send(`${route}?${new URLSearchParams({ [key]: workspace }).toString()}`)

        // What the app's dialog for an own provider and its permission settings send.
        yield* send("/global/config", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            provider: {
              hosted: {
                npm: "@ai-sdk/openai-compatible",
                name: "Hosted",
                options: { baseURL: "http://127.0.0.1:9/v1" },
                models: { "hosted-model": { name: "Hosted model" } },
              },
            },
            permission: {
              bash: { "*": "ask", "git status*": "allow", "rm *": "deny" },
              edit: "ask",
              webfetch: "deny",
            },
          }),
        })
        expect(
          yield* Effect.promise(() => Bun.file(path.join(env.VECTOR_AGENT_CONFIG_DIR, "vector.jsonc")).exists()),
        ).toBe(false)

        // The catalog fills in the background while the workspace opens.
        const listed = at("/api/model", "location[directory]").pipe(
          Effect.map((body: { data: { providerID: string; id: string }[] }) =>
            body.data.map((model) => `${model.providerID}/${model.id}`),
          ),
          Effect.filterOrFail((models) => models.length > 0),
          Effect.retry(Schedule.spaced("200 millis").pipe(Schedule.both(Schedule.recurs(50)))),
        )
        expect(yield* listed).toContain("hosted/hosted-model")

        // Both engines answer alike for the agent that works, so nothing is looser than in an ordinary conversation.
        const own: { permissions: PermissionV2.Ruleset } = (yield* at("/api/agent", "location[directory]")).data.find(
          (agent: { id: string }) => agent.id === "build",
        )
        const ordinary: { permission: PermissionV1.Ruleset } = (yield* at("/agent", "directory")).find(
          (agent: { name: string }) => agent.name === "build",
        )
        const asked = [
          ["bash", "git status", "allow"],
          ["bash", "bun test", "ask"],
          ["bash", "rm -rf build", "deny"],
          ["edit", "README.md", "ask"],
          ["webfetch", "https://example.com", "deny"],
          ["read", "README.md", "allow"],
          ["read", ".env", "ask"],
          ["read", "deploy/tls.key", "ask"],
        ] as const
        expect(
          asked.map(([action, resource]) => [
            action,
            resource,
            PermissionV2.evaluate(action, resource, own.permissions).effect,
          ]),
        ).toEqual(asked.map((item) => [...item]))
        expect(
          asked.map(([action, resource]) => [
            action,
            resource,
            Permission.evaluate(action, resource, ordinary.permission).action,
          ]),
        ).toEqual(asked.map((item) => [...item]))
      }),
    120_000,
  )
})
