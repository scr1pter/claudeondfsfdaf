import type { CommandOption } from "@/context/command"
import type { Platform } from "@/context/platform"

type Key = "command.category.app" | "command.window.new" | "command.app.restart"

/**
 * Windows and Linux have no app menu (desktop menu.ts builds one on macOS only), so the shortcut that menu declares
 * for New window, and Restart, come from the command list there. macOS gets none, so its menu's own Cmd+Shift+N does
 * not open two windows.
 */
export function desktopWindowCommands(platform: Platform, t: (key: Key) => string): CommandOption[] {
  if (platform.platform !== "desktop" || platform.os === "macos" || !platform.runDesktopMenuAction) return []
  const run = platform.runDesktopMenuAction
  return [
    {
      id: "window.new",
      title: t("command.window.new"),
      category: t("command.category.app"),
      keybind: "mod+shift+n",
      onSelect: () => void run("window.new"),
    },
    {
      id: "app.relaunch",
      title: t("command.app.restart"),
      category: t("command.category.app"),
      onSelect: () => void run("app.relaunch"),
    },
  ]
}
