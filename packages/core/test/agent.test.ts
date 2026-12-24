import { describe, expect } from "bun:test"
import { Effect, Exit, Scope } from "effect"
import { AgentV2 } from "@vectordevai/core/agent"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { Location } from "@vectordevai/core/location"
import { PermissionV2 } from "@vectordevai/core/permission"
import { AgentPlugin } from "@vectordevai/core/plugin/agent"
import { heldReason } from "@vectordevai/core/review/holdback"
import { CREDENTIAL_FILES, ENV_FILES, SECRET_FILES } from "@vectordevai/core/review/permission"
import { AbsolutePath } from "@vectordevai/core/schema"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { agentHost, host } from "./plugin/host"

const it = testEffect(AppNodeBuilder.build(AgentV2.node))

describe("AgentV2", () => {
  it.effect("starts without agents", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service

      expect(yield* agent.all()).toEqual([])
      expect(yield* agent.get(AgentV2.ID.make("build"))).toBeUndefined()
    }),
  )

  it.effect("materializes replayable agent transforms", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      const id = AgentV2.ID.make("reviewer")
      yield* agent.transform((editor) =>
        editor.update(id, (info) => {
          info.description = "Reviews code"
          info.mode = "subagent"
        }),
      )

      expect(yield* agent.get(id)).toMatchObject({ id, description: "Reviews code", mode: "subagent" })
      expect((yield* agent.all()).map((info) => info.id)).toEqual([id])
    }),
  )

  it.effect("rebuilds state when a transform is replaced", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      const id = AgentV2.ID.make("reviewer")
      let description = "Old description"
      let hidden = true
      yield* agent.transform((editor) =>
        editor.update(id, (info) => {
          info.description = description
          info.hidden = hidden
        }),
      )
      description = "New description"
      hidden = false
      yield* agent.reload()

      expect(yield* agent.get(id)).toMatchObject({ description: "New description", hidden: false })
    }),
  )

  it.effect("removes a transform when its scope closes", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      const id = AgentV2.ID.make("scoped")
      const scope = yield* Scope.make()
      yield* agent.transform((editor) => editor.update(id, () => {})).pipe(Scope.provide(scope))
      expect(yield* agent.get(id)).toBeDefined()

      yield* Scope.close(scope, Exit.void)
      expect(yield* agent.get(id)).toBeUndefined()
    }),
  )

  it.effect("applies direct agent updates", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      const id = AgentV2.ID.make("build")

      yield* agent.transform((editor) =>
        editor.update(id, (info) => {
          info.mode = "primary"
          info.hidden = true
        }),
      )

      expect(yield* agent.get(id)).toMatchObject({ id, mode: "primary", hidden: true })
    }),
  )

  it.effect("creates agents with runtime defaults and supports direct removal", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      const id = AgentV2.ID.make("custom")

      yield* agent.transform((editor) => editor.update(id, () => {}))
      expect(yield* agent.get(id)).toEqual(AgentV2.Info.empty(id))

      yield* agent.transform((editor) => editor.remove(id))
      expect(yield* agent.get(id)).toBeUndefined()
    }),
  )

  it.effect("does not ambiently opt built-in agents into bash", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      yield* AgentPlugin.Plugin.effect(
        host({
          agent: agentHost(agent),
        }),
      ).pipe(
        Effect.provideService(
          Location.Service,
          Location.Service.of(location({ directory: AbsolutePath.make("/project") })),
        ),
      )

      const agents = yield* agent.all()
      expect(agents.map((item) => String(item.id)).sort()).toEqual([
        "build",
        "compaction",
        "explore",
        "general",
        "plan",
        "research",
        "summary",
        "title",
      ])
      for (const item of agents) {
        expect(item.permissions.some((rule) => rule.action === "bash" && rule.effect !== "deny")).toBe(false)
      }
    }),
  )

  it.effect("every built-in agent that reads files asks before one that holds credentials", () =>
    Effect.gen(function* () {
      const agent = yield* AgentV2.Service
      yield* AgentPlugin.Plugin.effect(host({ agent: agentHost(agent) })).pipe(
        Effect.provideService(
          Location.Service,
          Location.Service.of(location({ directory: AbsolutePath.make("/project") })),
        ),
      )
      const held = [...ENV_FILES, ...SECRET_FILES, ...CREDENTIAL_FILES]
        .map((pattern) => pattern.replaceAll("*", "a"))
        .flatMap((file) => [file, file.toUpperCase()])
        .concat(".env", "config/server.pem", "deploy/tls.key", "/home/you/.ssh/config", "/home/you/.aws/credentials")
      expect(held.filter((file) => !heldReason(file))).toEqual([])
      // The first engine asks for these too, which hold a registry's and a cluster's logins.
      held.push(".docker/config.json", "/srv/you/.docker/config.json", ".kube/config", "/srv/you/.kube/config")
      const plain = ["src/key.ts", "docs/env.md", ".env.example", "keys/README.md", "src/credentials.ts", ".gitignore"]
      const effects = (id: string, files: string[]) =>
        agent
          .get(AgentV2.ID.make(id))
          .pipe(
            Effect.map((info) =>
              files.map((file) => `${id} ${file} ${PermissionV2.evaluate("read", file, info!.permissions).effect}`),
            ),
          )
      for (const id of ["build", "plan", "general", "explore", "research"]) {
        expect(yield* effects(id, held)).toEqual(held.map((file) => `${id} ${file} ask`))
        expect(yield* effects(id, plain)).toEqual(plain.map((file) => `${id} ${file} allow`))
      }

      // The user's own rule answers for these files as it does for `.env`.
      yield* agent.transform((editor) =>
        editor.update(AgentV2.defaultID, (info) => {
          info.permissions.push({ action: "read", resource: "*", effect: "allow" })
        }),
      )
      expect(yield* effects("build", held)).toEqual(held.map((file) => `build ${file} allow`))
    }),
  )
})
