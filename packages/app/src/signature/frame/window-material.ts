// The see-through sidebar in the desktop app (specs/1-concept.md 8.1 and 8.2): the page tells its window whether the new
// design is on and whether the person wants a translucent sidebar, and the window answers with the material it has. The
// web build has no such window and keeps the frame's own fill and blur (tokens.css).
import { createEffect, createSignal, onCleanup } from "solid-js"
import { usePlatform, type WindowMaterial } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useSignature } from "../flag"
import { useShellAppearance, useShellSidebar } from "./stores"

const [material, setMaterial] = createSignal<WindowMaterial>()

/** Mount once, in app.tsx beside SignatureStores. */
export function SignatureWindowMaterial() {
  const window = usePlatform().windowMaterial
  if (!window) return null
  const settings = useSettings()
  const signature = useSignature()
  const appearance = useShellAppearance()
  const sidebar = useShellSidebar()

  // Solid until the window has answered: it changes first, so the page never lets through what is not there yet.
  setMaterial("solid")
  onCleanup(window.onChange(setMaterial))
  onCleanup(() => setMaterial(undefined))

  createEffect(() => {
    // Both stores load late. Their defaults, said first, would take the material from a window that opened with it.
    if (!settings.ready() || !sidebar.ready()) return
    void window.set({ signature: signature(), translucent: appearance.translucent() })
  })

  return null
}

/**
 * html[data-vxs-material], for as long as the frame stands. The launch screen, the error page and today's shell never
 * have it, so whatever they leave unpainted stays opaque (window-material.css).
 */
export function useWindowMaterialAttribute() {
  createEffect(() => {
    const now = material()
    if (now) document.documentElement.dataset.vxsMaterial = now
    if (!now) delete document.documentElement.dataset.vxsMaterial
  })
  onCleanup(() => delete document.documentElement.dataset.vxsMaterial)
}
