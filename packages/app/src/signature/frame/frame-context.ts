// Builds the FrameContext every registry callback receives. Call inside the router (the frame, places, the header).
import { useLocation, useNavigate } from "@solidjs/router"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { panelCommand } from "../registry/panels"
import { placeHref } from "../registry/places"
import type { FrameContext } from "../registry/context"
import { cycleTarget, navOrder, requestLive } from "./nav-order"
import { closeSignatureOverlay, openSignatureOverlay } from "./overlays"
import { useShellBridge } from "./shell-bridge"
import { useShellSidebar } from "./stores"

export function useFrameContext(): FrameContext {
  const navigate = useNavigate()
  const location = useLocation()
  const command = useCommand()
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()
  const sidebar = useShellSidebar()

  const has = (id: string) => command.options.some((option) => option.id === id && !option.disabled)

  return {
    navigate: (href) => navigate(href),
    openPlace: (id, rest) => navigate(placeHref(id, rest)),
    trigger: (id) => command.trigger(id),
    has,
    openPanel: (id) => {
      if (!has(panelCommand(id))) return false
      command.trigger(panelCommand(id))
      return true
    },
    sidebar: { mode: sidebar.mode, setMode: sidebar.setMode, toggle: sidebar.toggle },
    overlays: { open: openSignatureOverlay, close: closeSignatureOverlay },
    get bridge() {
      return useShellBridge()
    },
    platform: {
      desktop: platform.platform === "desktop",
      os: platform.os,
      channel: import.meta.env.VITE_VECTOR_CHANNEL ?? "dev",
    },
    signature: { on: () => settings.shell.signature(), set: (on) => settings.shell.setSignature(on) },
    requestLive,
    cycle: (kind, direction) => {
      const target = cycleTarget(navOrder(kind), direction)
      if (target) navigate(target.href)
    },
    pathname: () => location.pathname,
    t: (key, params) => language.t(key, params),
  }
}
