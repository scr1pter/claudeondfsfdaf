import { describe, expect, test } from "bun:test"
import { PlaybookCheck } from "@vectordevai/core/playbooks/check"
import { CODIUM_ROLE } from "@vectordevai/core/playbooks/codium-role"

// WP A36 and B07: the saved-workflow part of the playbook check. A playbook runs on the plan of whoever installs it, so
// it names a model only as a Codium role (`codium:floor`, `codium:default` or `codium:ceiling`, which the engine
// resolves per plan) or leaves the model to the runner, and it nests only other Vector Playbooks.

const verify = (extra: Record<string, unknown> = {}) => ({
  prompt: "Check the producer's result.",
  output: {
    schema: {
      type: "object",
      properties: { approved: { type: "boolean" } },
      required: ["approved"],
      additionalProperties: false,
    },
  },
  until: { path: "approved", equals: true },
  ...extra,
})
const playbook = (stage: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
  version: 1,
  title: "Flaky test hunt",
  stages: [{ id: "hunt", prompt: "Run `bun test`.", ...stage }],
  ...extra,
})
const issues = (value: unknown) => {
  const result = PlaybookCheck.validate({
    name: "vector-flaky-tests",
    bytes: new TextEncoder().encode(JSON.stringify(value)),
    env: {},
  })
  return result.ok ? [] : result.issues
}

describe("the saved-workflow check", () => {
  test("a playbook names a model only as a Codium role, or leaves it to the runner", () => {
    expect(issues(playbook())).toEqual([])
    expect(issues(playbook({ verify: verify() }))).toEqual([])
    for (const model of ["codium:floor", "codium:default", "codium:ceiling"]) {
      expect(issues(playbook({ model }))).toEqual([])
      expect(issues(playbook({}, { defaults: { model } }))).toEqual([])
      expect(issues(playbook({ verify: verify({ model }) }))).toEqual([])
    }
  })

  test("any other model is refused where it is named", () => {
    const message = expect.stringContaining("only as a Codium role")
    for (const model of [
      "lmstudio/test-model",
      "vector-plan/some-model",
      "codium:max",
      "codium:",
      "Codium:default",
      "codium:default ",
      "codium:floor:x",
      "{{inputs.model}}",
    ]) {
      expect({ model, issues: issues(playbook({ model })) }).toEqual({
        model,
        issues: [{ path: "/stages/0/model", message }],
      })
      expect({ model, issues: issues(playbook({}, { defaults: { model } })) }).toEqual({
        model,
        issues: [{ path: "/defaults/model", message }],
      })
      expect({ model, issues: issues(playbook({ verify: verify({ model }) })) }).toEqual({
        model,
        issues: [{ path: "/stages/0/verify/model", message }],
      })
    }
    expect(
      issues(
        playbook(
          { model: "lmstudio/test-model", verify: verify({ model: "codium:max" }) },
          { defaults: { model: "vector-plan/some-model" } },
        ),
      ).map((issue) => issue.path),
    ).toEqual(["/defaults/model", "/stages/0/model", "/stages/0/verify/model"])
  })

  test("a playbook nests only other Vector Playbooks", () => {
    const nested = (workflow: string) => ({
      version: 1,
      title: "Docs pass",
      stages: [
        { id: "hunt", prompt: "Run `bun test`." },
        { id: "docs", workflow, after: ["hunt"] },
      ],
    })
    expect(issues(nested("vector-docs-drift"))).toEqual([])
    expect(issues(nested("my-own-flow"))).toEqual([
      { path: "/stages", message: "A Vector Playbook may nest only other personal Vector Playbooks." },
    ])
  })
})

describe("the Codium role pattern", () => {
  test("CODIUM_ROLE takes the three roles and nothing else, and answers the role", () => {
    for (const role of ["floor", "default", "ceiling"]) {
      expect(CODIUM_ROLE.test(`codium:${role}`)).toBe(true)
      expect(CODIUM_ROLE.exec(`codium:${role}`)?.[1]).toBe(role)
    }
    for (const model of [
      "codium:max",
      "codium:",
      "codium:floor ",
      " codium:floor",
      "Codium:default",
      "codium:ceiling:x",
      "codium:Floor",
      "lmstudio/test-model",
    ])
      expect({ model, role: CODIUM_ROLE.test(model) }).toEqual({ model, role: false })
    // Shared by the check and the engine's runner, so it keeps no state between calls.
    expect(CODIUM_ROLE.global || CODIUM_ROLE.sticky).toBe(false)
  })

  test("the playbook check and the engine's runner use the one constant, with no copy of the pattern", async () => {
    const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text()
    const runs = await read("../../../engine/src/orchestration/runs.ts")
    const check = await read("../../src/playbooks/check.ts")
    expect(runs).toContain('from "@vectordevai/core/playbooks/codium-role"')
    expect(runs).toContain("CODIUM_ROLE.exec(")
    expect(check).toContain('from "./codium-role"')
    for (const [file, source] of [
      ["runs.ts", runs],
      ["check.ts", check],
    ])
      expect({ file, copies: source.match(/codium:\((\?:)?floor/g) ?? [] }).toEqual({ file, copies: [] })
  })
})
