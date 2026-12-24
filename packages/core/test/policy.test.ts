import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { Location } from "@vectordevai/core/location"
import { Policy } from "@vectordevai/core/policy"
import { AbsolutePath } from "@vectordevai/core/schema"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(Policy.node, [
    [
      Location.node,
      Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make("test") }))),
    ],
  ]),
)

describe("Policy", () => {
  it.effect("returns the caller's fallback when no statement matches", () =>
    Effect.gen(function* () {
      const policy = yield* Policy.Service

      expect(yield* policy.evaluate("provider.use", "anthropic", "allow")).toBe("allow")
      expect(yield* policy.evaluate("provider.use", "anthropic", "deny")).toBe("deny")
    }),
  )

  it.effect("evaluates wildcard provider rules in written order", () =>
    Effect.gen(function* () {
      const policy = yield* Policy.Service
      yield* policy.load([
        new Policy.Info({
          effect: "deny",
          action: "provider.*",
          resource: "*",
        }),
        new Policy.Info({
          effect: "allow",
          action: "provider.use",
          resource: "anthropic",
        }),
      ])

      expect(yield* policy.evaluate("provider.use", "anthropic", "allow")).toBe("allow")
      expect(yield* policy.evaluate("provider.use", "openai", "allow")).toBe("deny")
    }),
  )

  it.effect("matches action and resource independently", () =>
    Effect.gen(function* () {
      const policy = yield* Policy.Service
      yield* policy.load([
        new Policy.Info({
          effect: "deny",
          action: "provider.*",
          resource: "company-*",
        }),
      ])

      expect(yield* policy.evaluate("provider.use", "company-stable", "allow")).toBe("deny")
      expect(yield* policy.evaluate("plugin.load", "company-stable", "allow")).toBe("allow")
    }),
  )

  it.effect("uses the last matching loaded statement", () =>
    Effect.gen(function* () {
      const policy = yield* Policy.Service
      yield* policy.load([
        new Policy.Info({
          effect: "allow",
          action: "provider.use",
          resource: "openai",
        }),
        new Policy.Info({
          effect: "deny",
          action: "provider.use",
          resource: "openai",
        }),
      ])

      expect(yield* policy.evaluate("provider.use", "openai", "allow")).toBe("deny")
    }),
  )

  it.effect("keeps to the providers the settings list, whatever a statement allows", () =>
    Effect.gen(function* () {
      const policy = yield* Policy.Service
      const allow = [new Policy.Info({ effect: "allow", action: "provider.use", resource: "*" })]
      const used = (providers?: Policy.Providers) =>
        policy
          .load(allow, providers)
          .pipe(
            Effect.andThen(
              Effect.filter(["openai", "anthropic", "groq"], (id) =>
                policy.evaluate("provider.use", id, "allow").pipe(Effect.map((effect) => effect === "allow")),
              ),
            ),
          )

      expect(yield* used()).toEqual(["openai", "anthropic", "groq"])
      expect(yield* used({ disabled: ["groq"] })).toEqual(["openai", "anthropic"])
      expect(yield* used({ enabled: ["openai", "groq"], disabled: ["groq"] })).toEqual(["openai"])
      expect(yield* used({ enabled: [] })).toEqual([])
      expect(yield* policy.evaluate("plugin.load", "openai", "allow")).toBe("allow")

      yield* policy.load([], { disabled: ["groq"] })
      expect(policy.hasStatements()).toBe(true)
      yield* policy.load([])
      expect(policy.hasStatements()).toBe(false)
    }),
  )
})
