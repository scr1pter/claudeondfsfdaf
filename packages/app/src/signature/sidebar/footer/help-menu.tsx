// The Help button and menu (FRAME 3.9, More 306-326, B14): Take the tour, then today's Docs, Best practices,
// Changelog, Send feedback, Diagnostics and Open debug tools. The menu sits 104 px from the sidebar's left edge and
// 54 px above its bottom, 220 wide, whatever the footer holds.
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { Show, createSignal } from "solid-js"
import { usePlatform } from "@/context/platform"
import { useFrameContext } from "../../frame/frame-context"
import { HelpGlyph } from "../glyphs"

const DOCS = "https://vectordev.ai/docs"
const CHANGELOG = "https://vectordev.ai/docs/changelog"
const MENU_LEFT = 104
const MENU_BOTTOM = 54

export function HelpMenu() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const t = ctx.t
  const [open, setOpen] = createSignal(false)
  const link = (href: string) => platform.openLink(href)

  return (
    <VxsMenu
      open={open()}
      onOpenChange={setOpen}
      placement="top-start"
      gutter={0}
      flip={false}
      getAnchorRect={(anchor) => {
        const sidebar = anchor?.closest("[data-vxs-sidebar]")?.getBoundingClientRect()
        if (!sidebar) return
        return { x: sidebar.left + MENU_LEFT, y: sidebar.bottom - MENU_BOTTOM, width: 0, height: 0 }
      }}
    >
      <VxsMenuTrigger
        as="button"
        type="button"
        data-component="vxs-sb-quiet"
        data-tour="nav-getting-started"
        data-open={open() ? "" : undefined}
        aria-label={t("vxs.sidebar.help")}
        title={t("vxs.sidebar.help")}
      >
        <HelpGlyph />
      </VxsMenuTrigger>
      <VxsMenuContent width={220} label={t("vxs.sidebar.help")} data-vxs-sb-menu="help">
        <VxsMenuItem title={t("vxs.sidebar.help.tour.tip")} onSelect={() => ctx.bridge.open.tour()}>
          {t("vxs.sidebar.help.tour")}
        </VxsMenuItem>
        <VxsMenuSeparator />
        <VxsMenuItem onSelect={() => link(DOCS)}>{t("vxs.sidebar.help.docs")}</VxsMenuItem>
        <VxsMenuItem onSelect={() => link(DOCS)}>{t("vxs.sidebar.help.bestPractices")}</VxsMenuItem>
        <VxsMenuItem title={t("vxs.sidebar.help.changelog.tip")} onSelect={() => link(CHANGELOG)}>
          {t("vxs.sidebar.help.changelog")}
        </VxsMenuItem>
        <VxsMenuItem data-vector-report-bug onSelect={() => ctx.bridge.open.reportBug()}>
          {t("vxs.sidebar.help.feedback")}
        </VxsMenuItem>
        <VxsMenuSeparator />
        <VxsMenuItem
          onSelect={() => {
            if (platform.exportDebugLogs) void platform.exportDebugLogs()
            else ctx.bridge.open.help()
          }}
        >
          {t("vxs.sidebar.help.diagnostics")}
        </VxsMenuItem>
        <Show when={platform.platform === "desktop"}>
          <VxsMenuItem onSelect={() => void platform.runDesktopMenuAction?.("view.toggleDevTools")}>
            {t("vxs.sidebar.help.debugTools")}
          </VxsMenuItem>
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}
