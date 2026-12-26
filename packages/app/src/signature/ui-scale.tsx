// Settings › Accessibility › UI scaling in the new design. The desktop app has one zoom for it: the window's own, so
// menus, dialogs and the native browser view stay together. The slider, Zoom in and out and the pinch all move that one
// value, and it is kept. A browser scales the page (page-scale.ts). Today's design scales its text only
// (context/settings.tsx).
import { createEffect, on, onCleanup, type Accessor } from "solid-js"
import { usePlatform, type Platform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { signatureZoom } from "./default.js"
import { useSignature } from "./flag"
import { scalePage } from "./page-scale"

/** A pinch changes the zoom many times a second: it is kept once it rests. */
const RESTS_MS = 250

export function SignatureScale() {
  const platform = usePlatform()
  const settings = useSettings()
  const signature = useSignature()
  const scale = settings.accessibility.uiScale

  const window = windowScale(platform)
  if (!window) {
    createEffect(() => scalePage(signature() ? scale() : 1))
    onCleanup(() => scalePage(1))
    return null
  }

  keepWindowScale({
    on: signature,
    scale,
    setScale: settings.accessibility.setUIScale,
    zoom: window.scale,
    setZoom: window.setZoom,
    // All of Vector's windows have one zoom, and each has its own copy of the settings: only the window the person is in
    // saves, or another would write its older copy over what was just changed here.
    saves: () => document.hasFocus(),
  })
  return null
}

/** The desktop window's zoom as UI scaling counts it: 1 is the size Vector normally has there. */
export function windowScale(platform: Pick<Platform, "webviewZoom" | "setWebviewZoom">) {
  const zoom = platform.webviewZoom
  const set = platform.setWebviewZoom
  if (!zoom || !set) return undefined
  return {
    scale: () => zoom() / signatureZoom,
    setZoom: (scale: number | undefined) => set(scale === undefined ? undefined : scale * signatureZoom),
  }
}

/** Keeps the stored scale and the window's zoom the same value, whichever of them changes. */
export function keepWindowScale(input: {
  on: Accessor<boolean>
  scale: Accessor<number>
  setScale(value: number): void
  zoom: Accessor<number>
  setZoom(value: number | undefined): void
  saves(): boolean
}) {
  // The value that came from the window itself: sending it back would undo a pinch that has moved on.
  let own: number | undefined
  let resting: ReturnType<typeof setTimeout> | undefined
  createEffect(
    on([input.on, input.scale], ([on, value], before) => {
      if (!on) {
        clearTimeout(resting)
        own = undefined
        if (before?.[0]) input.setZoom(undefined)
        return
      }
      if (value === own) return
      clearTimeout(resting)
      own = value
      input.setZoom(value)
    }),
  )
  createEffect(
    on(
      input.zoom,
      (value) => {
        clearTimeout(resting)
        if (!input.on() || !input.saves()) return
        resting = setTimeout(() => {
          const next = Math.round(value * 100) / 100
          if (next === input.scale()) return
          own = next
          input.setScale(next)
        }, RESTS_MS)
      },
      { defer: true },
    ),
  )
  onCleanup(() => clearTimeout(resting))
}
