import { describe, expect, test } from "bun:test"
import { flatten, resolveTemplate, translator } from "@solid-primitives/i18n"
import type { Agent } from "@vectordevai/sdk/v2/client"
import { dict as en } from "@/i18n/en"
import { PERMISSION_TOOLS, permissionAgent, permissionTitle, toolDefaults } from "./permissions-model"

const agent = (name: string, mode: Agent["mode"], hidden?: boolean): Agent => ({
  name,
  mode,
  hidden,
  permission: [],
  options: {},
})

describe("permissionAgent", () => {
  test("shows Build's rules, else the first agent a person can pick", () => {
    expect(permissionAgent([agent("plan", "primary"), agent("build", "primary")])?.name).toBe("build")
    expect(
      permissionAgent([agent("general", "subagent"), agent("secret", "primary", true), agent("plan", "primary")])?.name,
    ).toBe("plan")
    expect(permissionAgent([agent("general", "subagent")])).toBeUndefined()
  })
})

describe("permissionTitle", () => {
  // The translator the app builds (context/language.tsx), which answers a key with no string with undefined.
  const translate = translator(() => flatten(en), resolveTemplate) as (key: string) => string | undefined

  test("names a tool by its title, and a permission with no title by its own name", () => {
    expect(permissionTitle("bash", translate)).toBe(en["settings.permissions.tool.bash.title"])
    for (const permission of ["github_create_issue", "terminal", "terminal_input", "workflow"])
      expect(permissionTitle(permission, translate)).toBe(permission)
  })
})

describe("toolDefaults", () => {
  test("the last matching rule decides each tool, and a tool with no rule asks", () => {
    const rows = toolDefaults([
      { permission: "*", pattern: "*", action: "allow" },
      { permission: "bash", pattern: "*", action: "ask" },
      { permission: "edit", pattern: "*", action: "deny" },
      { permission: "edit", pattern: "*", action: "allow" },
    ])
    expect(rows.map((row) => row.tool)).toEqual([...PERMISSION_TOOLS])
    const action = (tool: string) => rows.find((row) => row.tool === tool)?.action
    expect(action("bash")).toBe("ask")
    expect(action("edit")).toBe("allow")
    expect(action("read")).toBe("allow")
    expect(toolDefaults([]).every((row) => row.action === "ask")).toBe(true)
  })

  test("lists the narrower rules that decide otherwise, the last one for each input winning", () => {
    const read = toolDefaults([
      { permission: "read", pattern: "*.env", action: "deny" },
      { permission: "*", pattern: "*", action: "allow" },
      { permission: "read", pattern: "*.env", action: "ask" },
      { permission: "read", pattern: "*.env.example", action: "allow" },
      { permission: "read", pattern: "secrets/*", action: "deny" },
      { permission: "read", pattern: "secrets/*", action: "ask" },
    ]).find((row) => row.tool === "read")
    // The deny before the deciding rule is overridden, and a rule that agrees with the default adds nothing.
    expect(read).toEqual({
      tool: "read",
      action: "allow",
      rules: [
        { pattern: "*.env", action: "ask" },
        { pattern: "secrets/*", action: "ask" },
      ],
    })
  })
})
