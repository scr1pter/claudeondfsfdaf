// The shortcut of a side panel pane (build/features/shared.md 2): the same digit on every computer.
const MAC = typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)

/** ⌥⌘N on macOS, Ctrl+Shift+N elsewhere (Ctrl+Alt types characters on many keyboards). */
export function panelKey(digit: 0 | 1 | 2 | 3 | 4 | 5, mac = MAC) {
  return mac ? `mod+alt+${digit}` : `mod+shift+${digit}`
}
