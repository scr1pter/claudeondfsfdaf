import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { Location } from "@vectordevai/core/location"
import { SkillPlugin } from "@vectordevai/core/plugin/skill"
import { SkillV2 } from "@vectordevai/core/skill"
import { tempLocationLayer } from "../fixture/location"
import { testEffect } from "../lib/effect"
import { host } from "./host"

const it = testEffect(AppNodeBuilder.build(SkillV2.node, [[Location.node, tempLocationLayer]]))

describe("SkillPlugin.Plugin", () => {
  it.effect("registers the built-in customize-vector skill", () =>
    Effect.gen(function* () {
      const skill = yield* SkillV2.Service
      yield* SkillPlugin.Plugin.effect(host({ skill: { ...skill, reload: skill.reload } }))

      expect(yield* skill.list()).toContainEqual(
        expect.objectContaining({
          name: "customize-vector",
          description: expect.stringContaining("Vector engine configuration"),
        }),
      )
    }),
  )
})
