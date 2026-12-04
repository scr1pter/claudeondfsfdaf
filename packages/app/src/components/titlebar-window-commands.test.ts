import { describe, expect, test } from "bun:test"
import { commandKeymap, keydownCommand, parseKeybind } from "@/context/command"
import type { DesktopMenuAction } from "@/desktop-menu"
import type { Platform } from "@/context/platform"
import { desktopWindowCommands } from "./titlebar-window-commands"

const t = (key: string) => key

function desktop(os: "windows" | "linux" | "macos", actions: DesktopMenuAction[]) {
  return {
    platform: "desktop",
    os,
    openLink: () => {},
    restart: async () => {},
    back: () => {},
    forward: () => {},
    notify: async () => {},
    openDirectoryPickerDialog: async () => null,
    runDesktopMenuAction: (action: DesktopMenuAction) => {
      actions.push(action)
    },
  } satisfies Platform
}

/** What the window runs for Ctrl+Shift+N (Cmd on a Mac), through the same keymap the command context builds. */
function press(options: ReturnType<typeof desktopWindowCommands>) {
  const mod = parseKeybind("mod+n")[0]
  const event = new KeyboardEvent("keydown", { key: "N", ctrlKey: mod.ctrl, metaKey: mod.meta, shiftKey: true })
  const target = keydownCommand(event, { palette: new Set(), keymap: commandKeymap(options) })
  if (target && target !== "palette") target.onSelect?.("keybind")
  return target
}

describe("New window and Restart on Windows and Linux", () => {
  for (const os of ["windows", "linux"] as const) {
    test(`Ctrl+Shift+N opens a new window on ${os}, and Restart Vector is in the command list`, () => {
      const actions: DesktopMenuAction[] = []
      const options = desktopWindowCommands(desktop(os, actions), t)
      expect(press(options)).toMatchObject({ id: "window.new" })
      expect(actions).toEqual(["window.new"])
      const restart = options.find((option) => option.id === "app.relaunch")
      expect(restart?.title).toBe("command.app.restart")
      restart?.onSelect?.("palette")
      expect(actions).toEqual(["window.new", "app.relaunch"])
    })
  }

  test("macOS registers neither, because its native menu already has both", () => {
    const actions: DesktopMenuAction[] = []
    const options = desktopWindowCommands(desktop("macos", actions), t)
    expect(options).toEqual([])
    expect(press(options)).toBeUndefined()
    expect(actions).toEqual([])
  })

  test("the web app has no windows to open", () => {
    expect(
      desktopWindowCommands(
        {
          platform: "web",
          openLink: () => {},
          restart: async () => {},
          back: () => {},
          forward: () => {},
          notify: async () => {},
        },
        t,
      ),
    ).toEqual([])
  })
})
