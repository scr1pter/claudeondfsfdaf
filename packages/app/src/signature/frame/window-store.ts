// How the window is framed (Settings › Appearance › Frame): "flush", the default, changes nothing; "inset" lifts the
// stage into a card (settings/pages/u37.css). Read once at start and applied as html[data-vxs-window], which only the
// Signature shell's styles match, so it needs no provider and is there before the first screen.
import { createSignal } from "solid-js"

export type WindowFrame = "flush" | "inset"

export const WINDOW_FRAME_KEY = "vector.shell.window-frame.v1"

export const readWindowFrame = (stored: string | null | undefined): WindowFrame =>
  stored === "inset" ? "inset" : "flush"

function load() {
  try {
    return readWindowFrame(globalThis.localStorage?.getItem(WINDOW_FRAME_KEY))
  } catch {
    return "flush" as const
  }
}

function apply(value: WindowFrame) {
  const root = globalThis.document?.documentElement
  if (!root) return
  if (value === "inset") root.dataset.vxsWindow = value
  else delete root.dataset.vxsWindow
}

const [frame, setFrame] = createSignal(load())
apply(frame())

export function useShellWindowFrame() {
  return {
    frame,
    setFrame: (value: WindowFrame) => {
      setFrame(value)
      apply(value)
      try {
        globalThis.localStorage?.setItem(WINDOW_FRAME_KEY, value)
      } catch {}
    },
  }
}
