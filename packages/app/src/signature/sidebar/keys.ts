// The keys the sidebar's tooltips and menus name: the person's own, or none when the command has none. A command that
// still has its default keys shows them as the boards write them, the Mac's signs on a Mac ("⌘B") and words elsewhere
// ("Ctrl+B"). A web build has no platform.os, so there the browser says which it is.
import { formatKeybind } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useFrameContext } from "../frame/frame-context"
import { useOwnKeys } from "../screens/getting-started/own-keys"

const MAC_BROWSER = typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)

/** The command as Settings › Shortcuts saves it, its default keys, and how the boards write those. */
const KEYS = {
  sidebar: ["sidebar.toggle", "mod+b", "⌘B", "Ctrl+B"],
  back: ["common.goBack", "mod+[", "⌘[", "Ctrl+["],
  forward: ["common.goForward", "mod+]", "⌘]", "Ctrl+]"],
  mode: ["workspace.mode.toggle", "mod+shift+e", "⌘⇧E", "Ctrl+Shift+E"],
  newSession: ["session.new", "mod+n", "⌘N", "Ctrl+N"],
  launcher: ["workspace.new", "mod+shift+w", "⇧⌘W", "Ctrl+Shift+W"],
  search: ["file.open", "mod+k", "⌘K", "Ctrl+K"],
  live: ["live.open", "mod+shift+l", "⌘⇧L", "Ctrl+Shift+L"],
  settings: ["settings.open", "mod+comma", "⌘,", "Ctrl+,"],
} as const

export type KeysFor = keyof typeof KEYS

export function useShortcuts() {
  const ctx = useFrameContext()
  const language = useLanguage()
  const ownKeys = useOwnKeys()
  const keys = (name: KeysFor) => {
    const [command, standard, mac, other] = KEYS[name]
    const own = ownKeys(command, standard)
    if (own !== formatKeybind(standard, language.t)) return own
    return (ctx.platform.os ? ctx.platform.os === "macos" : MAC_BROWSER) ? mac : other
  }
  return {
    keys,
    /** What a control does and the keys that do it too: "Search  ⌘K". */
    tip: (does: string, name: KeysFor) => [does, keys(name)].filter(Boolean).join("  "),
  }
}
