// The Help button and its menu (FRAME 3.9, B14): Take the tour, then Docs, Best practices, Changelog, Send feedback,
// then Diagnostics and Open debug tools. The menu sits 104 px from the sidebar's left edge and 4 px above the account
// row, where the boards draw it, whatever the Help button's own place in the row.
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { Show } from "solid-js"
import { usePlatform } from "@/context/platform"
import { openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { HelpGlyph } from "../glyphs"

const DOCS = "https://vectordev.ai/docs"
const MENU_LEFT = 104
const MENU_WIDTH = 220

export function SidebarHelpMenu(props: { footer: () => HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  // The anchor is the account row itself, shifted to the menu's own left edge.
  const anchor = () => {
    const rect = props.footer()?.getBoundingClientRect()
    if (!rect) return undefined
    return { x: rect.left + MENU_LEFT, y: rect.top, width: MENU_WIDTH, height: rect.height }
  }

  return (
    <VxsMenu placement="top-start" gutter={4} shift={0} flip={false} getAnchorRect={anchor}>
      <VxsMenuTrigger
        as={VxsIconButton}
        size={28}
        tone="quiet"
        label={ctx.t("vxs.sidebar.help")}
        title={ctx.t("vxs.sidebar.help")}
        data-tour="nav-getting-started"
      >
        <HelpGlyph />
      </VxsMenuTrigger>
      <VxsMenuContent width={MENU_WIDTH} label={ctx.t("vxs.sidebar.help")} data-vxs-sidebar-menu="help">
        <VxsMenuItem title={ctx.t("vxs.sidebar.help.tourTip")} onSelect={() => ctx.bridge.open.tour()}>
          {ctx.t("vxs.sidebar.help.tour")}
        </VxsMenuItem>
        <VxsMenuSeparator />
        <VxsMenuItem onSelect={() => openDoor("help-drawer", {}, () => platform.openLink(DOCS))}>
          {ctx.t("vxs.sidebar.help.docs")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => platform.openLink(DOCS)}>{ctx.t("vxs.sidebar.help.bestPractices")}</VxsMenuItem>
        <VxsMenuItem
          title={ctx.t("vxs.sidebar.help.changelogTip")}
          onSelect={() => platform.openLink(`${DOCS}/changelog`)}
        >
          {ctx.t("vxs.sidebar.help.changelog")}
        </VxsMenuItem>
        <VxsMenuItem onSelect={() => ctx.bridge.open.reportBug()}>{ctx.t("vxs.sidebar.help.feedback")}</VxsMenuItem>
        <VxsMenuSeparator />
        <VxsMenuItem
          onSelect={() => {
            if (platform.exportDebugLogs) {
              void platform.exportDebugLogs()
              return
            }
            ctx.bridge.open.help()
          }}
        >
          {ctx.t("vxs.sidebar.help.diagnostics")}
        </VxsMenuItem>
        <Show when={platform.platform === "desktop"}>
          <VxsMenuItem onSelect={() => void platform.runDesktopMenuAction?.("view.toggleDevTools")}>
            {ctx.t("vxs.sidebar.help.debugTools")}
          </VxsMenuItem>
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}
