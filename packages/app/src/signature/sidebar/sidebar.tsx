// The Signature sidebar container (FRAME 3, 3.11, 3.12): 264 expanded, 52 rail, nothing when hidden. Fixed to the
// window's left edge; NewLayout pads the stage by the same column (useShellSidebar().column()). The slots are filled
// by their own files: top/index.tsx (chrome row, verbs, Live), tree/index.tsx (Pinned, host groups), footer/index.tsx
// (account row), rail.tsx (the collapsed rail).
import { Match, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useShellSidebar } from "../frame/stores"
import { SidebarFooter } from "./footer"
import { SidebarRail } from "./rail"
import { SidebarTop } from "./top"
import { SidebarTree } from "./tree"

export function SignatureSidebar() {
  const sidebar = useShellSidebar()
  const language = useLanguage()

  return (
    <Switch>
      <Match when={sidebar.mode() === "expanded"}>
        <nav
          data-vxs-sidebar
          data-mode="expanded"
          aria-label={language.t("vxs.frame.sidebar")}
          style={{ width: `${sidebar.column()}px` }}
        >
          <SidebarTop />
          <SidebarTree />
          <SidebarFooter />
        </nav>
      </Match>
      <Match when={sidebar.mode() === "rail"}>
        <nav data-vxs-sidebar data-mode="rail" aria-label={language.t("vxs.frame.sidebarCollapsed")}>
          <SidebarRail />
        </nav>
      </Match>
    </Switch>
  )
}
