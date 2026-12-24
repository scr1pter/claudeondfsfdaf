import { afterEach, describe, expect, test } from "bun:test"
import type { PermissionConfig } from "@vectordevai/sdk/v2/client"
import { ServerScope } from "@/utils/server-scope"
import { modeKey, ownSettingsAllow } from "./permission-mode"

describe("whether the person's own settings leave Manual nothing to ask", () => {
  test.each<[string, PermissionConfig | undefined, boolean]>([
    ["no rules", undefined, false],
    ["allow, for everything", "allow", true],
    ["the same as the engine sends it back", { "*": "allow" }, true],
    ["ask, for everything", "ask", false],
    ["edits and commands", { edit: "allow", bash: "allow" }, true],
    ["edits alone", { edit: "allow" }, false],
    ["one command", { bash: { "git status*": "allow" }, edit: "allow" }, false],
    ["everything but one command", { "*": "allow", bash: { "*": "allow", "rm *": "ask" } }, false],
    ["a deny that a later allow lifts", { bash: { "rm *": "deny", "*": "allow" }, edit: "allow" }, true],
    ["everything, with an ask for other tools", { "*": "allow", webfetch: "ask" }, true],
  ])("%s", (_name, permission, expected) => {
    expect(ownSettingsAllow(permission)).toBe(expected)
  })
})

describe("the key a window proves itself with", () => {
  afterEach(() => localStorage.clear())
  const web = { platform: "web" as const }

  test("is made once, kept, and another one for each server", async () => {
    const [first, together] = await Promise.all([modeKey(ServerScope.local, web), modeKey(ServerScope.local, web)])
    expect(first).toMatch(/^[0-9a-f]{64}$/)
    expect(together).toBe(first)
    expect(await modeKey(ServerScope.local, web)).toBe(first)
    expect(await modeKey("https://other.example" as ServerScope, web)).not.toBe(first)
  })

  test("is the desktop app's own where it has a storage", async () => {
    const kept = new Map<string, string>()
    const storage = () => ({
      getItem: async (key: string) => kept.get(key) ?? null,
      setItem: async (key: string, value: string) => void kept.set(key, value),
      removeItem: async (key: string) => void kept.delete(key),
    })
    const key = await modeKey(ServerScope.local, { platform: "desktop", storage })
    expect([...kept.values()]).toEqual([key])
    expect(await modeKey(ServerScope.local, { platform: "desktop", storage })).toBe(key)
  })
})
