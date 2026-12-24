import { describe, expect, test } from "bun:test"
import path from "node:path"
import { DESKTOP_MENU } from "./desktop-menu"
import { normalizeKeybind, type CommandDefinition } from "./signature/registry/commands"

describe("desktop menu", () => {
  test("exports logs through the desktop command registry", () => {
    const items = DESKTOP_MENU.flatMap((menu) => menu.items ?? []).filter(
      (item) => item.type === "item" && item.label === "Export Logs...",
    )

    expect(items).toHaveLength(2)
    expect(items.every((item) => item.type === "item" && item.command === "logs.export" && !item.action)).toBe(true)
  })

  test("Open from GitHub sits right after Open Repository and runs through the command registry", () => {
    const items = DESKTOP_MENU.find((menu) => menu.id === "file")?.items ?? []
    const open = items.findIndex((item) => item.type === "item" && item.label === "Open Repository...")
    expect(open).toBeGreaterThanOrEqual(0)
    expect(items[open + 1]).toEqual({
      type: "item",
      label: "Open from GitHub...",
      command: "project.openGithub",
      accelerator: { macos: "Shift+Cmd+O" },
    })
  })

  test("in the new design the Mac's menu shows the keys Settings lists", async () => {
    const files = await Array.fromAsync(new Bun.Glob("signature/commands/*.command.ts").scan({ cwd: import.meta.dir }))
    const commands = (
      await Promise.all(files.map((file) => import(path.join(import.meta.dir, file)) as Promise<{ default: unknown }>))
    ).flatMap((file) => file.default as CommandDefinition | CommandDefinition[])
    const items = DESKTOP_MENU.flatMap((menu) => menu.items ?? []).flatMap((item) => {
      if (item.type !== "item" || !item.command) return []
      const command = commands.find((def) => def.id === item.command || def.replaces === item.command)
      const shown = item.signatureAccelerator?.macos ?? item.accelerator?.macos
      if (!command?.keybind || !shown) return []
      return [{ id: item.command, listed: normalizeKeybind(command.keybind)[0], shown: shown.replace("Cmd", "mod") }]
    })
    expect(items.map((item) => item.id)).toContain("session.new")
    for (const item of items) expect(normalizeKeybind(item.shown), item.id).toEqual([item.listed])
  })

  test("Help reports and feedback use the public Vector support form", () => {
    const help = DESKTOP_MENU.find((menu) => menu.id === "help")
    const reports = help?.items
      ?.filter((item) => item.type === "item")
      .filter((item) => item.label === "Report a Bug" || item.label === "Share Feedback")
    expect(reports).toHaveLength(2)
    expect(reports?.every((item) => item.href === "https://vectordev.ai/support/report")).toBe(true)
  })

  test("every menu command is registered by code the app mounts, not only by the legacy layout", async () => {
    // pages/layout.tsx is the legacy layout: it mounts only for /:dir routes that redirect at once, so a command
    // only it registers never runs from the menu.
    const legacy = path.join("pages", "layout.tsx")
    const sources = await Array.fromAsync(new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: import.meta.dir }))
    const registered = new Set(
      (
        await Promise.all(
          sources
            .filter((file) => !file.endsWith(".test.ts") && !file.endsWith(".test.tsx"))
            .filter((file) => file !== "desktop-menu.ts" && path.normalize(file) !== legacy)
            .map((file) => Bun.file(path.join(import.meta.dir, file)).text()),
        )
      ).flatMap((text) => [...text.matchAll(/\bid: "([\w.-]+)"/g)].map((match) => match[1])),
    )
    const commands = DESKTOP_MENU.flatMap((menu) => menu.items ?? []).flatMap((item) =>
      item.type === "item" && item.command ? [item.command] : [],
    )
    expect(commands.filter((command) => !registered.has(command))).toEqual([])
  })
})
